-- The nightly clean-up that 0087 brought (old usage counts) does nothing until the owner switches it on (the owner, 2 January 2027). Run it with 0087, on the same day.
-- The app does not change with it. Safe to run more than once. It removes nothing, and nor does putting any of these migrations on a database.
--   Look first, it only reads:    select * from platform_cleanup();
--   On:                           select vault.create_secret('yes', 'old_counts_cleanup', 'Nightly removal of old usage counts');
--   Off again, at once:           delete from vault.secrets where name = 'old_counts_cleanup';
-- What it removed does not come back, but from a backup. A restored database starts with it off, as backups hold nothing of the Vault. docs/LEAVING.md, section 8.
-- The clean-ups from before (change history after 400 days, telemetry, emails, answers of Resend) have been agreed and go on as they were.
create or replace function old_counts_cleanup() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets s where s.name = 'old_counts_cleanup' and s.decrypted_secret = 'yes') $$;
-- Reads only: what the next night would take, one line for each rule.
create or replace function platform_cleanup() returns table (what text, rows_now bigint, oldest timestamptz, newest timestamptz, switched text) language sql stable security definer set search_path = '' as $$
  select 'Usage counts (events) older than 13 months: removed'::text, count(*), min(e.at), max(e.at), case when public.old_counts_cleanup() then 'on: the next night takes them' else 'off: nothing is removed' end from public.events e where e.at < now() - interval '13 months'
  union all select 'Usage counts of accounts that are gone: the count stays, the account''s number goes', count(*), min(e.at), max(e.at), case when public.old_counts_cleanup() then 'on: the next night takes them' else 'off: nothing is removed' end
    from public.events e where e.who is not null and not exists (select 1 from auth.users u where u.id = e.who) $$;
create or replace function tidy_old_records() returns bigint language plpgsql security definer set search_path = '' as $$
declare total bigint := 0; n bigint;
begin
  if not public.old_counts_cleanup() then return 0; end if;
  loop
    delete from public.events where id in (select id from public.events where at < now() - interval '13 months' order by at limit 5000);
    get diagnostics n = row_count; total := total + n; exit when n < 5000;
  end loop;
  if exists (select 1 from auth.users) then update public.events v set who = null where v.who is not null and not exists (select 1 from auth.users u where u.id = v.who); end if;      -- a database whose accounts are not there (yet) is left alone
  return total;
end $$;
-- (0087 also took the account's number off the lines of old deletions after 40 days. Not any more: the line has to stay the same as on the owner's own list.)
revoke execute on function old_counts_cleanup(), platform_cleanup(), tidy_old_records() from public, anon, authenticated, service_role;
