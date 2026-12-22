-- One email a day to the platform owner, at 7 am Sydney time, only when there are new reports (0025). Safe to run more than once.
-- It is sent by the database itself through Resend. Until the two secrets below are in the Vault, nothing is sent.
--   Supabase, Integrations, Vault, Add new secret:
--     resend_api_key   the key from Resend (API Keys, "Sending access" only)
--     feedback_from    who it is from, on the domain checked in Resend, for example: Square Ump <feedback@squareump.com.au>
--     feedback_site    the address of the site, for the button, for example: https://www.squareump.com.au
create extension if not exists pg_net;
create extension if not exists pg_cron;

create or replace function feedback_secret(p_name text) returns text language sql stable security definer set search_path = ''
as $$ select decrypted_secret from vault.decrypted_secrets where name = p_name limit 1 $$;

create or replace function html_text(t text) returns text language sql immutable set search_path = ''
as $$ select replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;') $$;

-- The email about these reports: its subject and its page.
create or replace function feedback_email(ids bigint[], site text) returns jsonb language sql stable security definer set search_path = public as $$
  with f as (select fb.*, a.name as org from feedback fb left join associations a on a.id = fb.association_id where fb.id = any(ids)),
  n as (select count(*) as total, count(*) filter (where kind = 'bug') as bugs, count(*) filter (where kind = 'idea') as ideas from f)
  select jsonb_build_object(
    'subject', 'Square Ump: ' || n.total || ' new report' || case when n.total = 1 then '' else 's' end || ' ('
      || concat_ws(', ', case when n.bugs > 0 then n.bugs || ' bug' || case when n.bugs = 1 then '' else 's' end end,
                         case when n.ideas > 0 then n.ideas || ' suggestion' || case when n.ideas = 1 then '' else 's' end end) || ')',
    'html', '<div style="background:#EEF2F8;padding:24px 12px;font-family:Inter,Arial,sans-serif;color:#1E293B"><div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #DCE3EF;border-radius:12px;padding:24px">'
      || '<h1 style="font-size:20px;margin:0 0 14px;color:#0B2A6E">New on Square Ump</h1>'
      || (select string_agg('<div style="padding:14px 0;border-top:1px solid #E6EBF3"><span style="font-size:12px;font-weight:bold;padding:3px 10px;border-radius:12px;'
           || case when kind = 'bug' then 'background:#FBE9E7;color:#A3261B">Bug' else 'background:#E3EAFB;color:#1638A8">Suggestion' end || '</span>'
           || '<p style="margin:10px 0 4px;font-size:16px;line-height:1.45;font-weight:bold">' || html_text(left(split_part(message, E'\n', 1), 200)) || '</p>'
           || '<p style="margin:0;font-size:14px;line-height:1.5;color:#52607A">' || html_text(concat_ws(' · ', coalesce(name, email), org)) || '<br>' || html_text(concat_ws(' · ', page, device)) || '</p></div>', '' order by at) from (select * from f order by at limit 50) x)
      || case when n.total > 50 then '<p style="font-size:14px">and ' || (n.total - 50) || ' more.</p>' else '' end
      || '<p style="margin:18px 0 0"><a href="' || html_text(site) || '/feedback" style="display:inline-block;background:#3EE6B0;color:#0B2A6E;font-weight:bold;font-size:15px;padding:12px 20px;border-radius:8px;text-decoration:none">Open Feedback</a></p></div>'
      || '<p style="max-width:560px;margin:14px auto 0;font-size:13px;color:#52607A">Sent once a day at 7 am, only when there is something new.</p></div>')
  from n
$$;

-- Sends what has not been in an email yet. Run by the schedule at 7 am Sydney (p_now: at once, to try it). Says what it did.
create or replace function send_feedback_email(p_now boolean default false) returns text language plpgsql security definer set search_path = public as $$
declare ids bigint[]; k text; sender text; site text; mail jsonb; req bigint; owners jsonb;
begin
  if not p_now and extract(hour from now() at time zone 'Australia/Sydney') <> 7 then return 'not 7 am'; end if;
  select array_agg(id) into ids from feedback where emailed_at is null and email_request is null;
  if ids is null then return 'nothing new'; end if;
  k := feedback_secret('resend_api_key'); sender := feedback_secret('feedback_from'); site := feedback_secret('feedback_site');
  if k is null or sender is null then return 'email is not set up'; end if;
  select jsonb_agg(email) into owners from platform_admins;
  if owners is null then return 'no owner to send to'; end if;
  mail := feedback_email(ids, coalesce(site, 'https://www.squareump.com.au'));
  select net.http_post(url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json'),
    body := mail || jsonb_build_object('from', sender, 'to', owners)) into req;
  update feedback set email_request = req where id = any(ids);
  return 'sent ' || array_length(ids, 1);
end $$;

-- A few minutes later: what Resend took is done; anything else goes into the next day's email.
create or replace function check_feedback_email() returns text language plpgsql security definer set search_path = public as $$
declare done int; again int;
begin
  update feedback f set emailed_at = now(), email_request = null from net._http_response r where r.id = f.email_request and r.status_code between 200 and 299;
  get diagnostics done = row_count;
  update feedback set email_request = null where email_request is not null;
  get diagnostics again = row_count;
  return done || ' done, ' || again || ' to try again';
end $$;

revoke execute on function feedback_secret(text), html_text(text), feedback_email(bigint[], text), send_feedback_email(boolean), check_feedback_email() from public, anon, authenticated;

-- 7 am in Sydney is 20:00 or 21:00 UTC, depending on daylight saving: asked at both, and only the right one sends.
select cron.schedule('feedback-email', '0 20,21 * * *', $$select public.send_feedback_email()$$);
select cron.schedule('feedback-email-check', '10 20,21 * * *', $$select public.check_feedback_email()$$);
