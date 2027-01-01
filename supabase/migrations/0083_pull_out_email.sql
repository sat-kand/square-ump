-- An email to the association when an umpire pulls out of a game they were given (NOT-2, ASC-4). Run it before the app that comes with it: the app
-- from before goes on as it did. Safe to run more than once.
--
-- NOTHING IS SENT AFTER THIS. It takes three things, each the owner's (docs/PULL-OUT-EMAIL.md has the steps and the way back):
--   1. the feature for an association:   select platform_set_flag('<association>', 'pull_out_email', true);
--   2. an address, set by a Full Admin of that association in Settings
--   3. the Vault secret pull_out_email_live, with the word yes. Without it every email is written and then put away as a try-out ('test').
-- What was in mail_queue before this, and what an app from before still puts there, is 'old': it is never sent, whatever is switched on.
-- What was put away as a try-out is never sent later either.
insert into feature_flags (key, description, enabled_by_default) values
  ('pull_out_email', 'Emails the association when an umpire pulls out of a game', false) on conflict (key) do nothing;

-- ===== the queue =====
-- state: old (never sent) · waiting · asked (given to Resend, no answer yet) · accepted (Resend took it: not that it was delivered) · failed (given up) · test
alter table mail_queue add column if not exists withdrawal_id text, add column if not exists state text not null default 'old', add column if not exists tries int not null default 0,
  add column if not exists next_at timestamptz, add column if not exists asked_at timestamptz, add column if not exists request bigint, add column if not exists reason text;
alter table mail_queue drop constraint if exists mail_queue_state;
alter table mail_queue add constraint mail_queue_state check (state in ('old', 'waiting', 'asked', 'accepted', 'failed', 'test') and (state = 'old' or withdrawal_id is not null));
create unique index if not exists mail_queue_pull_out on mail_queue (association_id, withdrawal_id) where withdrawal_id is not null;      -- one pull-out, one email
create index if not exists mail_queue_open on mail_queue (state, next_at) where state in ('waiting', 'asked');

-- What a signed-in person adds by themselves (the app from before this) is never one the database sends.
create or replace function mail_by_hand() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.withdrawal_id := null; new.state := 'old'; new.tries := 0; new.next_at := null; new.asked_at := null; new.request := null; new.reason := null; new.sent_at := null;
  end if;
  return new;
end $$;
revoke execute on function mail_by_hand() from public, anon, authenticated;
drop trigger if exists mail_by_hand on mail_queue;
create trigger mail_by_hand before insert on mail_queue for each row execute function mail_by_hand();

-- ===== the address =====
create or replace function mail_address_ok(a text) returns boolean language sql immutable set search_path = ''
as $$ select length(a) <= 120 and a ~ '^[A-Za-z0-9._%+-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$' $$;
revoke execute on function mail_address_ok(text) from public, anon, authenticated;
-- One address, and a whole one. Only when it changes: an odd one from before never stops another setting being saved. Who may change it: guard_association.
create or replace function check_notify_email() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.notify_email is not distinct from old.notify_email then return new; end if;
  if coalesce(new.notify_email, '') <> '' and not public.mail_address_ok(new.notify_email) then
    raise exception 'That email address is not right. Enter one address, such as allocations@yourclub.org.au.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function check_notify_email() from public, anon, authenticated;
drop trigger if exists check_notify_email on associations;
create trigger check_notify_email before insert or update on associations for each row execute function check_notify_email();

-- ===== one pull-out, one email =====
-- Turning down an appointment and answering "Not available" after publication both end in a row of withdrawals, and this runs on that row: what the
-- app says about the games, the umpire or the address is never used. Counted are the games this person really has in the published copy, and not
-- one they already pulled out of since that round was published (a second try, another device). Whatever goes wrong here, the pull-out stands.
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
     and not exists (select 1 from public.withdrawals w, jsonb_array_elements(case when jsonb_typeof(w.data -> 'games') = 'array' then w.data -> 'games' else '[]' end) y
           where w.association_id = new.association_id and w.pid = new.pid and w.id <> new.id and y ->> 'gameId' = g.id and y ->> 'date' = x ->> 'date'
             and to_char(w.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') >= coalesce(r.data ->> 'publishedAt', ''));
  if theirs is null then return null; end if;
  -- At most 5 a day from one person: more than that still shows on Allocate.
  insert into public.mail_queue (association_id, to_email, message, withdrawal_id, state, next_at, reason)
    select new.association_id, box, jsonb_build_object('games', theirs, 'pid', new.pid), new.id, case when n < 5 then 'waiting' else 'failed' end, now(), case when n >= 5 then 'too many from one person today' end
      from (select count(*) as n from public.mail_queue q where q.association_id = new.association_id and q.withdrawal_id is not null and q.message ->> 'pid' = new.pid and q.created_at > now() - interval '24 hours') c
    on conflict do nothing;
  return null;
exception when others then
  raise warning 'pull-out email not queued (%)', sqlstate;
  return null;
end $$;
revoke execute on function mail_pull_out() from public, anon, authenticated;
drop trigger if exists mail_pull_out on withdrawals;
create trigger mail_pull_out after insert on withdrawals for each row execute function mail_pull_out();

-- ===== what the email says =====
-- The umpire's name, the games and where to go. No email address, phone number or anything else about them. Null: nothing to say any more (the games
-- are over or gone). Written at the moment it goes, so the queue itself holds no name.
create or replace function pull_out_email(mail bigint, site text) returns jsonb language sql stable security definer set search_path = '' as $$
  with q as (select m.*, a.name as org, public.assoc_today(a.id) as today,
                    coalesce((select nullif(btrim(p.name), '') from public.memberships s join public.people p on p.email = s.email where s.association_id = m.association_id and s.pid = m.message ->> 'pid' limit 1), 'An umpire') as who
               from public.mail_queue m join public.associations a on a.id = m.association_id where m.id = mail),
  g as (select (x ->> 'date')::date as day, gm.grade, gm.home_name, gm.away_name, d.start_time, d.ground, (x ->> 'date')::date - q.today as away
          from q cross join jsonb_array_elements(q.message -> 'games') x join public.games gm on gm.association_id = q.association_id and gm.id = x ->> 'gameId' and not coalesce(gm.removed, false)
          left join public.game_days d on d.association_id = gm.association_id and d.game_id = gm.id and d.date = (x ->> 'date')::date
         where x ->> 'date' >= q.today::text)
  select case when (select count(*) from g) = 0 then null else jsonb_build_object(
    'subject', left(case when (select min(away) from g) <= 2 then 'Soon: ' else '' end || q.who || ' has pulled out of ' || case when (select count(*) from g) = 1 then 'a game on ' else (select count(*) from g) || ' games from ' end || (select to_char(min(day), 'FMDy FMDD FMMon') from g), 180),
    'html', '<div style="font-family:Inter,Arial,sans-serif;color:#1E293B;font-size:16px;line-height:1.5;max-width:560px">'
      || '<p><strong>' || public.html_text(q.who) || '</strong> can’t umpire ' || case when (select count(*) from g) = 1 then 'this game' else 'these games' end || ' for ' || public.html_text(q.org) || ', and has been marked not available:</p><ul>'
      || (select string_agg('<li>' || public.html_text(concat_ws(' · ', to_char(day, 'FMDy FMDD FMMon'), case when start_time ~ '^([01]\d|2[0-3]):[0-5]\d' then to_char(date '2000-01-01' + left(start_time, 5)::time, 'FMHH12:MIam') end, grade, coalesce(home_name, '?') || ' v ' || coalesce(away_name, '?'), ground)) || '</li>', '' order by day, start_time) from g)
      || '</ul><p>The place is free again. Open Allocate to give it to someone else.</p><p><a href="' || public.html_text(site) || '/allocate">Open Allocate</a></p>'
      || '<p style="font-size:13px;color:#52607A">Sent because this address is set for pull-outs in Square Ump, under Settings, Association. A Full Admin can change it or take it out there.</p></div>') end
    from q $$;
revoke execute on function pull_out_email(bigint, text) from public, anon, authenticated;

-- ===== sending =====
-- Every 5 minutes: first what Resend answered, then what is due. Says what it did.
-- Sign-in codes go through the same Resend account (100 a day, 3,000 a month on the free plan), so they always come first: at most 30 of these a day for all
-- associations together and 15 for one, and none for an hour after Resend said it had too many. What can't go within a day is given up; Allocate has it all along.
create or replace function send_pull_out_emails() returns text language plpgsql security definer set search_path = '' as $$
declare m record; r record; k text; sender text; site text; mail jsonb; live boolean; req bigint; took int := 0; gone int := 0; back int := 0; tried int := 0; why text; left_today int;
  waits constant interval[] := array[interval '5 minutes', interval '15 minutes', interval '1 hour', interval '3 hours', interval '6 hours'];
begin
  if not pg_try_advisory_xact_lock(hashtextextended('pull-out emails', 0)) then return 'already running'; end if;
  for m in select * from public.mail_queue where state = 'asked' order by id limit 200 loop begin
    select * into r from net._http_response where id = m.request;
    if not found then
      if m.asked_at > now() - interval '15 minutes' then continue; end if;
      why := 'no answer';
    elsif r.status_code between 200 and 299 or (r.status_code = 409 and coalesce(r.content, '') not ilike '%concurrent%') then      -- 409: this one was taken before
      update public.mail_queue set state = 'accepted', sent_at = now(), request = null, reason = null where id = m.id; took := took + 1; continue;
    else why := case when r.status_code is null then 'no answer' else 'Resend said ' || r.status_code end; end if;
    if m.tries > array_length(waits, 1) or m.created_at < now() - interval '24 hours' or (r.status_code between 400 and 499 and r.status_code not in (401, 403, 408, 409, 425, 429)) then
      update public.mail_queue set state = 'failed', request = null, reason = why where id = m.id; gone := gone + 1;
    else
      update public.mail_queue set state = 'waiting', request = null, reason = why, next_at = now() + case when why = 'Resend said 429' then greatest(waits[m.tries], interval '1 hour') else waits[m.tries] end where id = m.id; back := back + 1;
    end if;
  exception when others then raise warning 'pull-out email % not settled (%)', m.id, sqlstate; end; end loop;

  if exists (select 1 from public.mail_queue where state = 'waiting') then
    live := coalesce(public.feedback_secret('pull_out_email_live') = 'yes', false);
    k := public.feedback_secret('resend_api_key'); sender := public.feedback_secret('feedback_from'); site := coalesce(public.feedback_secret('feedback_site'), 'https://www.squareump.com.au');
    select 30 - count(*) into left_today from public.mail_queue where withdrawal_id is not null and state in ('asked', 'accepted') and asked_at > now() - interval '24 hours';
    for m in select q.*, a.notify_email as box, a.plan, public.assoc_feature(q.association_id, 'pull_out_email') as is_on,
                    (select count(*) from public.mail_queue o where o.association_id = q.association_id and o.withdrawal_id is not null and o.state in ('asked', 'accepted') and o.asked_at > now() - interval '24 hours') as today
               from public.mail_queue q join public.associations a on a.id = q.association_id where q.state = 'waiting' and q.next_at <= now() order by q.created_at limit 50 for update of q skip locked loop begin
      why := case when not m.is_on then 'switched off' when coalesce(m.box, '') = '' then 'no address' when m.created_at < now() - interval '24 hours' then coalesce(m.reason, 'not sent within a day') end;
      mail := case when why is null then public.pull_out_email(m.id, site) end;
      if why is null and mail is null then why := 'the game is over or gone'; end if;
      if why is not null then update public.mail_queue set state = 'failed', reason = why where id = m.id; gone := gone + 1; continue; end if;
      if not live then update public.mail_queue set state = 'test', reason = 'sending is not switched on', sent_at = null where id = m.id; continue; end if;
      if k is null or sender is null then update public.mail_queue set reason = 'email is not set up' where id = m.id; continue; end if;
      if left_today <= 0 or m.today >= 15 then update public.mail_queue set reason = 'the limit for today' where id = m.id; continue; end if;
      if exists (select 1 from public.mail_queue o where o.reason = 'Resend said 429' and o.asked_at > now() - interval '1 hour') then update public.mail_queue set reason = 'Resend has too many' where id = m.id; continue; end if;
      -- The key makes Resend take one pull-out once, however often it is asked (within a day, which is as long as it is tried). The address is the one set now.
      select net.http_post(url := 'https://api.resend.com/emails', timeout_milliseconds := 15000,
        headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json', 'Idempotency-Key', 'pull-out-' || m.id || '-' || left(md5(m.box), 8)),
        body := mail || jsonb_build_object('from', sender, 'to', jsonb_build_array(m.box))) into req;
      update public.mail_queue set state = 'asked', request = req, asked_at = now(), tries = m.tries + 1, to_email = m.box where id = m.id; tried := tried + 1; left_today := left_today - 1;
    exception when others then raise warning 'pull-out email % not sent (%)', m.id, sqlstate; end; end loop;
  end if;

  -- Given up: the owner sees it where bug reports are (and in the daily email about those), once a day for an association. No name of anyone in it.
  insert into public.feedback (kind, message, email, association_id, page)
    select 'bug', 'Pull-out emails to this association could not be sent: ' || count(*) || ' today. Last reason: ' || (array_agg(q.reason order by q.id desc))[1] || '. The pull-outs themselves are safe and show on Allocate.', 'pull-out-emails', q.association_id, '/allocate'
      from public.mail_queue q where q.state = 'failed' and q.withdrawal_id is not null and q.created_at > now() - interval '36 hours' and q.reason not in ('switched off', 'the game is over or gone')
       and not exists (select 1 from public.feedback f where f.email = 'pull-out-emails' and f.association_id = q.association_id and f.at > now() - interval '24 hours') group by q.association_id;
  -- Done with, and a month old. What is 'old' is the owner's to remove.
  delete from public.mail_queue where withdrawal_id is not null and state in ('accepted', 'failed', 'test') and created_at < now() - interval '30 days';
  -- The scheduler writes a line for every run: a week of this job's own is enough.
  begin delete from cron.job_run_details d using cron.job j where j.jobid = d.jobid and j.jobname = 'pull-out-email' and d.end_time < now() - interval '7 days'; exception when others then null; end;
  return took || ' accepted, ' || tried || ' asked, ' || back || ' to try again, ' || gone || ' given up';
end $$;
revoke execute on function send_pull_out_emails() from public, anon, authenticated;
select cron.schedule('pull-out-email', '*/5 * * * *', $$select public.send_pull_out_emails()$$);
