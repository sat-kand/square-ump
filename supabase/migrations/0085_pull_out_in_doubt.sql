-- A pull-out email whose fate is not known is never asked for again once Resend may have forgotten the first try (NOT-2, the owner, 2 January 2027). Run it after
-- 0084; the app does not change with it. Safe to run more than once. Nothing is sent because of it: the switches of docs/PULL-OUT-EMAIL.md stay as they are.
-- 0084 looked at the day when an answer was read, not when the next try went: one planned at hour 22 and held up until hour 28 could go twice. Now it is looked at
-- just before sending. And in doubt: the key never changes, another address is not written to, and a request still unsent in the database is taken back.

-- Takes back a request that the database has not sent yet. True: it is gone from the outbox, and was never sent.
create or replace function take_back_request(req bigint) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  delete from net.http_request_queue where id = req;
  return found;
exception when undefined_table or insufficient_privilege then return false;      -- not known: it counts as sent
end $$;
revoke execute on function take_back_request(bigint) from public, anon, authenticated, service_role;

create or replace function send_pull_out_emails() returns text language plpgsql security definer set search_path = '' as $$
declare m record; r record; k text; sender text; site text; mail jsonb; since timestamptz; req bigint; took int := 0; gone int := 0; back int := 0; tried int := 0; over int := 0; late int;
  why text; lost boolean; asked_first timestamptz; batch int := 5; held text; last record;
  waits constant interval[] := array[interval '5 minutes', interval '15 minutes', interval '1 hour', interval '3 hours', interval '6 hours'];
begin
  if not pg_try_advisory_xact_lock(hashtextextended('pull-out emails', 0)) then return 'already running'; end if;
  for m in select * from public.mail_queue where state = 'asked' order by id limit 200 for update skip locked loop begin
    select * into r from net._http_response where id = m.request;
    if not found then
      if m.asked_at > now() - interval '15 minutes' then continue; end if;
      -- Still lying in the database's own outbox: it was never sent. Taken back, so that it can't go hours from now, when Resend may have forgotten the first one.
      if public.take_back_request(m.request) then why := 'the database could not send it yet'; else why := 'no answer'; end if;
    elsif r.status_code between 200 and 299 or (r.status_code = 409 and coalesce(r.content, '') not ilike '%concurrent%' and not (m.unsure_at is not null and coalesce(m.reason, '') ~ '429|limit|a second')) then      -- 409: this one was taken before
      update public.mail_queue set state = 'accepted', sent_at = now(), request = null, reason = null, unsure_at = null where id = m.id; took := took + 1; continue;
    else why := case when r.status_code is null then 'no answer'
                     when r.status_code = 429 and coalesce(r.content, '') like '%daily_quota%' then 'Resend: the daily limit is used up'
                     when r.status_code = 429 and coalesce(r.content, '') like '%monthly_quota%' then 'Resend: the monthly limit is used up'
                     when r.status_code = 429 and coalesce(r.content, '') like '%rate_limit%' then 'Resend: too many a second'
                     else 'Resend said ' || r.status_code end; end if;
    -- It may have gone all the same: no answer, or an answer that doesn't say. (503: not taken, try later.)
    lost := why = 'no answer' or coalesce(r.status_code, 0) in (408, 409) or (coalesce(r.status_code, 0) >= 500 and r.status_code <> 503); asked_first := case when lost then coalesce(m.unsure_at, m.asked_at) else m.unsure_at end;
    if r.status_code between 400 and 499 and r.status_code not in (401, 403, 408, 409, 425, 429) then      -- refused for good: a wrong address, say
      update public.mail_queue set state = 'failed', request = null, reason = why where id = m.id; gone := gone + 1;
    elsif m.stopped is not null then
      update public.mail_queue set state = 'failed', request = null, reason = m.stopped where id = m.id; gone := gone + 1;
    elsif asked_first < now() - interval '23 hours' or (r.status_code = 409 and coalesce(r.content, '') not ilike '%concurrent%') then      -- Resend remembers a key for a day: asked later, it could go twice
      update public.mail_queue set state = 'failed', request = null, reason = 'may have been sent: no answer for a day', unsure_at = asked_first where id = m.id; gone := gone + 1;
    else
      update public.mail_queue set state = 'waiting', request = null, reason = why, refused = refused + case when r.status_code = 429 and asked_first is null then 1 else 0 end,      -- in doubt, the key stays the same: a new one could make it go twice
          unsure_at = asked_first,
          next_at = now() + case when why like '%daily limit%' or why = 'Resend said 429' then interval '1 hour' when why like '%monthly limit%' then interval '6 hours'
                                 when why like '%a second' then interval '2 minutes' else waits[least(greatest(m.tries, 1), 5)] end
       where id = m.id; back := back + 1;
    end if;
  exception when others then raise warning 'pull-out email % not settled (%)', m.id, sqlstate; end; end loop;

  if exists (select 1 from public.mail_queue where state = 'waiting') then
    -- In doubt, and looked at again just before sending, however long ago the next try was planned: after a day Resend has forgotten the first, and another
    -- address would be told what the one before may have been told already. Both are for the owner to look up in Resend.
    update public.mail_queue set state = 'failed', reason = 'may have been sent: no answer for a day' where state = 'waiting' and unsure_at < now() - interval '23 hours'; get diagnostics late = row_count; gone := gone + late;
    update public.mail_queue q set state = 'failed', reason = 'may have been sent, to the address before' from public.associations a
     where a.id = q.association_id and q.state = 'waiting' and q.unsure_at is not null and coalesce(a.notify_email, '') not in ('', q.to_email); get diagnostics late = row_count; gone := gone + late;
    -- When the word in the Vault was given: gone or changed, what waits from before it is never sent.
    select updated_at into since from vault.decrypted_secrets where name = 'pull_out_email_live' and decrypted_secret = 'yes';
    update public.mail_queue set state = case when unsure_at is null then 'test' else 'failed' end, reason = case when unsure_at is not null then 'may have been sent: then sending was switched off' when since is null then 'sending is not switched on' else 'from before sending was switched on' end, sent_at = null
     where state = 'waiting' and (since is null or created_at < since);
    -- Switched off, no address or suspended is stopped as it happens (above); this is the second look.
    update public.mail_queue q set state = 'failed', reason = case when not public.assoc_feature(q.association_id, 'pull_out_email') then 'switched off' when coalesce(a.notify_email, '') = '' then 'no address' else 'switched off: the association is suspended' end || case when q.unsure_at is not null then ' (may have been sent)' else '' end
      from public.associations a where a.id = q.association_id and q.state = 'waiting' and (not public.assoc_feature(q.association_id, 'pull_out_email') or coalesce(a.notify_email, '') = '' or a.plan not in ('trial', 'active'));      -- the plan, not assoc_open: an unpaid association still hears who pulled out before
    -- The game is over or gone: not worth an email, and never sent late.
    update public.mail_queue set state = 'expired', reason = case when unsure_at is not null then 'the game is over or gone, and it may have been sent' when tries > 0 or reason like 'Resend%' then 'the game is over or gone, and it was never accepted: ' || coalesce(reason, '') else 'the game is over or gone' end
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

create or replace function stop_pull_out_mail() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  with why as (
    select a.id, case when not public.assoc_feature(a.id, 'pull_out_email') then 'switched off' when coalesce(a.notify_email, '') = '' then 'no address'
                      when a.plan not in ('trial', 'active') then 'switched off: the association is suspended' end as w
      from public.associations a where a.id in (select q.association_id from public.mail_queue q where q.state in ('waiting', 'asked') and q.withdrawal_id is not null))
  update public.mail_queue q set state = case when q.state = 'waiting' then 'failed' else q.state end,
      reason = case when q.state = 'waiting' then why.w || case when q.unsure_at is not null then ' (may have been sent)' else '' end else q.reason end, stopped = why.w
    from why where why.w is not null and q.association_id = why.id and q.state in ('waiting', 'asked') and q.withdrawal_id is not null;
  return null;
end $$;
revoke execute on function stop_pull_out_mail() from public, anon, authenticated;
