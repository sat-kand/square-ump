-- Every genuine pull-out gets its email: no number a day for a person, an association or everybody (NOT-2, the owner, 2 January 2027). Run it after 0083; the app
-- does not change with it. Safe to run more than once. Nothing is sent because of it: the three switches of docs/PULL-OUT-EMAIL.md stay as they are.
-- Also: when a round was published and when a pull-out was made are the database's to say; switching off, taking the address out or suspending stops what
-- waits at once; nothing queued before sending was last switched on is sent; and an email waits for as long as its game is still ahead.

-- ===== the database says when =====
alter table rounds add column if not exists published_stamp timestamptz;
create or replace function stamp_publication() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    -- a signed-in person never chooses it; the owner putting a copy back keeps what was there
    new.published_stamp := case when public.jwt_email() = '' and new.published_stamp is not null then new.published_stamp when new.published then clock_timestamp() end;
  elsif new.published and (old.published is distinct from true or new.data -> 'publishedAlloc' is distinct from old.data -> 'publishedAlloc'
                            or new.data ->> 'publishedAt' is distinct from old.data ->> 'publishedAt') then new.published_stamp := clock_timestamp();
  else new.published_stamp := old.published_stamp;
  end if;
  return new;
end $$;
revoke execute on function stamp_publication() from public, anon;
grant execute on function stamp_publication() to authenticated;
drop trigger if exists stamp_publication on rounds;
create trigger stamp_publication before insert or update on rounds for each row execute function stamp_publication();

create or replace function stamp_pull_out() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then new.created_at := now(); end if;
  return new;
end $$;
revoke execute on function stamp_pull_out() from public, anon;
grant execute on function stamp_pull_out() to authenticated;
drop trigger if exists stamp_pull_out on withdrawals;
create trigger stamp_pull_out before insert on withdrawals for each row execute function stamp_pull_out();

-- ===== the queue =====
-- stopped: switched off while a try was already on its way. unsure_at: since when an answer has been lost. refused: how often Resend turned it away unread.
alter table mail_queue add column if not exists stopped text, add column if not exists unsure_at timestamptz, add column if not exists refused int not null default 0;
alter table mail_queue drop constraint if exists mail_queue_state;
alter table mail_queue add constraint mail_queue_state check (state in ('old', 'waiting', 'asked', 'accepted', 'failed', 'expired', 'test') and (state = 'old' or withdrawal_id is not null));

create or replace function mail_by_hand() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.withdrawal_id := null; new.state := 'old'; new.tries := 0; new.next_at := null; new.asked_at := null; new.request := null; new.reason := null; new.sent_at := null;
    new.stopped := null; new.unsure_at := null; new.refused := 0;
  end if;
  return new;
end $$;

-- The 50 a day from one person (0037) is for what a person adds by themselves. A line the database writes for a pull-out comes from inside a trigger
-- (depth 2), which a person's own request never does: it is not counted, refused or given their address.
create or replace function limit_mail() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if jwt_email() = '' or pg_trigger_depth() > 1 then return new; end if;
  new.sender := jwt_email();
  if new.to_email = '' then new.to_email := coalesce((select a.notify_email from associations a where a.id = new.association_id), ''); end if;   -- someone who may not see the address
  new.created_at := now();
  if (select count(*) from mail_queue where sender = new.sender and created_at > now() - interval '24 hours') >= 50 then
    raise exception 'Too many emails today.' using errcode = 'check_violation';
  end if;
  return new;
end $$;

-- ===== one pull-out, one email =====
create or replace function mail_pull_out() returns trigger language plpgsql security definer set search_path = '' as $$
declare box text; theirs jsonb;
begin
  if not public.assoc_feature(new.association_id, 'pull_out_email') then return null; end if;
  select a.notify_email into box from public.associations a where a.id = new.association_id;
  if coalesce(box, '') = '' or not public.mail_address_ok(box) then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('pull-out ' || new.association_id || ' ' || new.pid, 0));      -- two at the same moment: one after the other
  select jsonb_agg(distinct jsonb_build_object('gameId', g.id, 'date', x ->> 'date')) into theirs
    from jsonb_array_elements(case when jsonb_typeof(new.data -> 'games') = 'array' then new.data -> 'games' else '[]' end) x
    join public.rounds r on r.association_id = new.association_id and r.id = x ->> 'roundId' and r.published
    join public.games g on g.association_id = r.association_id and g.round_id = r.id and g.id = x ->> 'gameId' and not coalesce(g.removed, false)
   where case when jsonb_typeof(r.data -> 'publishedAlloc') = 'object'
              then jsonb_path_exists(r.data -> 'publishedAlloc' -> g.id -> (x ->> 'date'), '$[*] ? (@.p == $p)', jsonb_build_object('p', new.pid))
              else exists (select 1 from public.appointments a where a.association_id = g.association_id and a.game_id = g.id and a.date::text = x ->> 'date' and a.pid = new.pid) end
     -- not one they already pulled out of since the round was last published (a second try, another device): that has had its email
     and not exists (select 1 from public.withdrawals w, jsonb_array_elements(case when jsonb_typeof(w.data -> 'games') = 'array' then w.data -> 'games' else '[]' end) y
           where w.association_id = new.association_id and w.pid = new.pid and w.id <> new.id and y ->> 'gameId' = g.id and y ->> 'date' = x ->> 'date'
             and case when r.published_stamp is not null then w.created_at >= r.published_stamp
                      else to_char(w.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') >= coalesce(r.data ->> 'publishedAt', '') end)
     and not exists (select 1 from public.mail_queue q, jsonb_array_elements(case when jsonb_typeof(q.message -> 'games') = 'array' then q.message -> 'games' else '[]' end) z
           where q.association_id = new.association_id and q.withdrawal_id is not null and q.message ->> 'pid' = new.pid and z ->> 'gameId' = g.id and z ->> 'date' = x ->> 'date'
             and q.created_at >= r.published_stamp);
  if theirs is null then return null; end if;
  insert into public.mail_queue (association_id, to_email, message, withdrawal_id, state, next_at)
    values (new.association_id, box, jsonb_build_object('games', theirs, 'pid', new.pid), new.id, 'waiting', now()) on conflict do nothing;
  return null;
exception when others then
  raise warning 'pull-out email not queued (%)', sqlstate;
  begin      -- so that it can be seen and counted; if even this can't be written, the pull-out still stands
    insert into public.mail_queue (association_id, to_email, message, withdrawal_id, state, reason)
      values (new.association_id, coalesce(box, ''), jsonb_build_object('games', '[]'::jsonb, 'pid', new.pid), new.id, 'failed', 'could not be written (' || sqlstate || ')') on conflict do nothing;
  exception when others then raise warning 'pull-out email not recorded (%)', sqlstate; end;
  return null;
end $$;

-- ===== what the email says =====
-- Null: nothing to say any more. A game day is over three hours after it starts, or at the end of the day where no time is known.
create or replace function pull_out_email(mail bigint, site text) returns jsonb language sql stable security definer set search_path = '' as $$
  with q as (select m.*, a.name as org, public.assoc_today(a.id) as today, public.assoc_zone(a.id) as zone,
                    coalesce((select nullif(btrim(p.name), '') from public.memberships s join public.people p on p.email = s.email where s.association_id = m.association_id and s.pid = m.message ->> 'pid' limit 1), 'An umpire') as who
               from public.mail_queue m join public.associations a on a.id = m.association_id where m.id = mail),
  g as (select (x ->> 'date')::date as day, gm.grade, gm.home_name, gm.away_name, d.start_time, d.ground, (x ->> 'date')::date - q.today as away
          from q cross join jsonb_array_elements(q.message -> 'games') x join public.games gm on gm.association_id = q.association_id and gm.id = x ->> 'gameId' and not coalesce(gm.removed, false)
          left join public.game_days d on d.association_id = gm.association_id and d.game_id = gm.id and d.date = (x ->> 'date')::date
         where x ->> 'date' >= q.today::text
           and case when x ->> 'date' = q.today::text and d.start_time ~ '^([01]\d|2[0-3]):[0-5]\d'
                    then (now() at time zone q.zone) < q.today + left(d.start_time, 5)::time + interval '3 hours' else true end)
  select case when (select count(*) from g) = 0 then null else jsonb_build_object(
    'subject', left(case when (select min(away) from g) <= 2 then 'Soon: ' else '' end || q.who || ' has pulled out of ' || case when (select count(*) from g) = 1 then 'a game on ' else (select count(*) from g) || ' games from ' end || (select to_char(min(day), 'FMDy FMDD FMMon') from g), 180),
    'html', '<div style="font-family:Inter,Arial,sans-serif;color:#1E293B;font-size:16px;line-height:1.5;max-width:560px">'
      || '<p><strong>' || public.html_text(q.who) || '</strong> can’t umpire ' || case when (select count(*) from g) = 1 then 'this game' else 'these games' end || ' for ' || public.html_text(q.org) || ', and has been marked not available:</p><ul>'
      || (select string_agg('<li>' || public.html_text(concat_ws(' · ', to_char(day, 'FMDy FMDD FMMon'), case when start_time ~ '^([01]\d|2[0-3]):[0-5]\d' then to_char(date '2000-01-01' + left(start_time, 5)::time, 'FMHH12:MIam') end, grade, coalesce(home_name, '?') || ' v ' || coalesce(away_name, '?'), ground)) || '</li>', '' order by day, start_time) from g)
      || '</ul><p>Pulled out ' || to_char(q.created_at at time zone q.zone, 'FMDy FMDD FMMon, FMHH12:MIam') || '. Open Allocate to see whether the place still needs someone.</p><p><a href="' || public.html_text(site) || '/allocate">Open Allocate</a></p>'
      || '<p style="font-size:13px;color:#52607A">Sent because this address is set for pull-outs in Square Ump, under Settings, Association. A Full Admin can change it or take it out there.</p></div>') end
    from q $$;

-- ===== switched off, no address, suspended: what waits is stopped there and then =====
-- Not at the next run: switched on again a minute later, it must not go.
create or replace function stop_pull_out_mail() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  with why as (
    select a.id, case when not public.assoc_feature(a.id, 'pull_out_email') then 'switched off' when coalesce(a.notify_email, '') = '' then 'no address'
                      when not public.assoc_open(a.id) then 'switched off: the association is suspended' end as w
      from public.associations a where a.id in (select q.association_id from public.mail_queue q where q.state in ('waiting', 'asked') and q.withdrawal_id is not null))
  update public.mail_queue q set state = case when q.state = 'waiting' then 'failed' else q.state end,
      reason = case when q.state = 'waiting' then why.w else q.reason end, stopped = why.w
    from why where why.w is not null and q.association_id = why.id and q.state in ('waiting', 'asked') and q.withdrawal_id is not null;
  return null;
end $$;
revoke execute on function stop_pull_out_mail() from public, anon, authenticated;
drop trigger if exists stop_pull_out_mail on association_flags;
create trigger stop_pull_out_mail after insert or update or delete on association_flags for each statement execute function stop_pull_out_mail();
drop trigger if exists stop_pull_out_mail on feature_flags;
create trigger stop_pull_out_mail after update on feature_flags for each statement execute function stop_pull_out_mail();
drop trigger if exists stop_pull_out_mail on associations;
create trigger stop_pull_out_mail after update of notify_email, plan on associations for each statement execute function stop_pull_out_mail();

-- ===== sending =====
-- Every minute: what Resend answered, then up to 5 that are due, the soonest game of each association first and the associations in turn. The 5 is pace, not a
-- limit: Resend takes only so many a second, and sign-in codes use the same account. What does not go now waits, for as long as its game is ahead.
create or replace function send_pull_out_emails() returns text language plpgsql security definer set search_path = '' as $$
declare m record; r record; k text; sender text; site text; mail jsonb; since timestamptz; req bigint; took int := 0; gone int := 0; back int := 0; tried int := 0; over int := 0;
  why text; lost boolean; batch int := 5; held text; last record;
  waits constant interval[] := array[interval '5 minutes', interval '15 minutes', interval '1 hour', interval '3 hours', interval '6 hours'];
begin
  if not pg_try_advisory_xact_lock(hashtextextended('pull-out emails', 0)) then return 'already running'; end if;
  for m in select * from public.mail_queue where state = 'asked' order by id limit 200 for update skip locked loop begin
    select * into r from net._http_response where id = m.request;
    if not found then
      if m.asked_at > now() - interval '15 minutes' then continue; end if;
      why := 'no answer';
    elsif r.status_code between 200 and 299 or (r.status_code = 409 and coalesce(r.content, '') not ilike '%concurrent%') then      -- 409: this one was taken before
      update public.mail_queue set state = 'accepted', sent_at = now(), request = null, reason = null, unsure_at = null where id = m.id; took := took + 1; continue;
    else why := case when r.status_code is null then 'no answer'
                     when r.status_code = 429 and coalesce(r.content, '') like '%daily_quota%' then 'Resend: the daily limit is used up'
                     when r.status_code = 429 and coalesce(r.content, '') like '%monthly_quota%' then 'Resend: the monthly limit is used up'
                     when r.status_code = 429 and coalesce(r.content, '') like '%rate_limit%' then 'Resend: too many a second'
                     else 'Resend said ' || r.status_code end; end if;
    lost := why = 'no answer';
    if r.status_code between 400 and 499 and r.status_code not in (401, 403, 408, 409, 425, 429) then      -- refused for good: a wrong address, say
      update public.mail_queue set state = 'failed', request = null, reason = why where id = m.id; gone := gone + 1;
    elsif m.stopped is not null then
      update public.mail_queue set state = 'failed', request = null, reason = m.stopped where id = m.id; gone := gone + 1;
    elsif lost and coalesce(m.unsure_at, m.asked_at) < now() - interval '23 hours' then      -- Resend remembers a key for a day: asked later, it could go twice
      update public.mail_queue set state = 'failed', request = null, reason = 'may have been sent: no answer for a day' where id = m.id; gone := gone + 1;
    else
      update public.mail_queue set state = 'waiting', request = null, reason = why, refused = refused + case when r.status_code = 429 then 1 else 0 end,
          unsure_at = case when lost then coalesce(unsure_at, asked_at) else unsure_at end,
          next_at = now() + case when why like '%daily limit%' or why = 'Resend said 429' then interval '1 hour' when why like '%monthly limit%' then interval '6 hours'
                                 when why like '%a second' then interval '2 minutes' else waits[least(greatest(m.tries, 1), 5)] end
       where id = m.id; back := back + 1;
    end if;
  exception when others then raise warning 'pull-out email % not settled (%)', m.id, sqlstate; end; end loop;

  if exists (select 1 from public.mail_queue where state = 'waiting') then
    -- When the word in the Vault was given: gone or changed, what waits from before it is never sent.
    select updated_at into since from vault.decrypted_secrets where name = 'pull_out_email_live' and decrypted_secret = 'yes';
    update public.mail_queue set state = 'test', reason = case when since is null then 'sending is not switched on' else 'from before sending was switched on' end, sent_at = null
     where state = 'waiting' and (since is null or created_at < since);
    -- Switched off, no address or suspended is stopped as it happens (above); this is the second look.
    update public.mail_queue q set state = 'failed', reason = case when not public.assoc_feature(q.association_id, 'pull_out_email') then 'switched off' when coalesce(a.notify_email, '') = '' then 'no address' else 'switched off: the association is suspended' end
      from public.associations a where a.id = q.association_id and q.state = 'waiting' and (not public.assoc_feature(q.association_id, 'pull_out_email') or coalesce(a.notify_email, '') = '' or not public.assoc_open(q.association_id));
    -- The game is over or gone: not worth an email, and never sent late.
    update public.mail_queue set state = 'expired', reason = case when tries > 0 or reason like 'Resend%' then 'the game is over or gone, and it was never accepted: ' || coalesce(reason, '') else 'the game is over or gone' end
     where state = 'waiting' and public.pull_out_email(id, '') is null; get diagnostics over = row_count;

    k := public.feedback_secret('resend_api_key'); sender := public.feedback_secret('feedback_from'); site := coalesce(public.feedback_secret('feedback_site'), 'https://www.squareump.com.au');
    if k is null or sender is null then update public.mail_queue set reason = 'email is not set up' where state = 'waiting' and reason is distinct from 'email is not set up';
    else
      -- Resend said it has too many: nothing for a while, then one to see, so a used-up day is not asked hundreds of times.
      select reason, asked_at into last from public.mail_queue where withdrawal_id is not null and asked_at is not null and state in ('waiting', 'accepted', 'failed') order by asked_at desc, reason nulls last limit 1;      -- of one run, a refusal counts first
      if last.reason like 'Resend: %limit%' or last.reason in ('Resend said 429', 'Resend: too many a second') then
        batch := case when exists (select 1 from public.mail_queue where state = 'asked') then 0 else 1 end;      -- one at a time until an answer is yes
        if last.asked_at > now() - (case when last.reason like '%monthly%' then interval '6 hours' when last.reason like '%a second' then interval '2 minutes' else interval '1 hour' end) then
          held := case when last.reason = 'Resend said 429' then 'Resend has too many' else last.reason end;
          update public.mail_queue set reason = held where state = 'waiting' and tries = 0 and reason is distinct from held; batch := 0;
        end if;
      end if;
      for m in select q.*, a.notify_email as box from public.mail_queue q join public.associations a on a.id = q.association_id
                 join (select id, soonest, row_number() over (partition by association_id order by soonest, created_at, id) as turn
                         from (select id, association_id, created_at, (select min(z ->> 'date') from jsonb_array_elements(message -> 'games') z) as soonest
                                 from public.mail_queue where state = 'waiting' and next_at <= now()) due) n on n.id = q.id
                where q.state = 'waiting' order by n.turn, n.soonest, q.created_at, q.id limit batch for update of q skip locked loop begin
        mail := public.pull_out_email(m.id, site);
        -- The key makes Resend take one pull-out once. A new one after it turned the last try away unread (429), so that a changed email is not mistaken for the old one.
        select net.http_post(url := 'https://api.resend.com/emails', timeout_milliseconds := 15000,
          headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json', 'Idempotency-Key', 'pull-out-' || m.id || '-' || left(md5(m.box), 8) || case when m.refused > 0 then '-' || m.refused else '' end),
          body := mail || jsonb_build_object('from', sender, 'to', jsonb_build_array(m.box))) into req;
        update public.mail_queue set state = 'asked', request = req, asked_at = now(), tries = m.tries + 1, to_email = m.box where id = m.id; tried := tried + 1;
      exception when others then raise warning 'pull-out email % not sent (%)', m.id, sqlstate; end; end loop;
    end if;
  end if;

  -- Seen where bug reports are (and in the daily email about those), once a day for an association and each kind. No name of anyone in it.
  insert into public.feedback (kind, message, email, association_id, page)
    select 'bug', 'Pull-out emails to this association could not be sent: ' || count(*) || ' in the last day and a half. Last reason: ' || (array_agg(q.reason order by q.id desc))[1] || '. The pull-outs themselves are safe and show on Allocate.', 'pull-out-emails', q.association_id, '/allocate'
      from public.mail_queue q where q.state in ('failed', 'expired') and q.withdrawal_id is not null and q.created_at > now() - interval '36 hours' and q.reason <> 'the game is over or gone' and q.reason not like 'switched off%'
       and not exists (select 1 from public.feedback f where f.email = 'pull-out-emails' and f.association_id = q.association_id and f.at > now() - interval '24 hours') group by q.association_id;
  insert into public.feedback (kind, message, email, association_id, page)
    select 'bug', 'Pull-out emails to this association are waiting more than an hour: ' || count(*) || '. Last reason: ' || (array_agg(q.reason order by q.id desc))[1] || '. They go when they can, while the games are ahead. The pull-outs show on Allocate.', 'pull-out-waiting', q.association_id, '/allocate'
      from public.mail_queue q where q.state = 'waiting' and q.withdrawal_id is not null and q.created_at < now() - interval '1 hour' and q.reason is not null
       and not exists (select 1 from public.feedback f where f.email = 'pull-out-waiting' and f.association_id = q.association_id and f.at > now() - interval '24 hours') group by q.association_id;
  -- Done with, and a month old. What is 'old' is the owner's to remove.
  delete from public.mail_queue where withdrawal_id is not null and state in ('accepted', 'failed', 'expired', 'test') and created_at < now() - interval '30 days';
  -- The scheduler writes a line for every run: two days of this job's own is enough.
  begin delete from cron.job_run_details d using cron.job j where j.jobid = d.jobid and j.jobname = 'pull-out-email' and d.end_time < now() - interval '2 days'; exception when others then null; end;
  return took || ' accepted, ' || tried || ' asked, ' || back || ' to try again, ' || (gone + over) || ' given up';
end $$;
revoke execute on function send_pull_out_emails() from public, anon, authenticated;
select cron.schedule('pull-out-email', '* * * * *', $$select public.send_pull_out_emails()$$);
