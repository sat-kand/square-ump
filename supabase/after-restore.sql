-- Run once in the SQL editor after a backup has been restored into a new project (README, "Backups"). It puts back only
-- what a backup does not hold: the nightly jobs, the logo storage and the backup's account. It defines no table,
-- function or rule of the app's own: those come from the backup. Running old migrations again would bring old rules back.
-- A new migration that adds a job or a storage rule adds it here too. Safe to run more than once.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- The nightly jobs (0020, 0026, 0028, 0071, 0083, 0084, 0087). Scheduling again under the same name replaces the job.
select cron.schedule('trim-audit-log', '17 16 * * *', $$select public.trim_audit_log(400)$$);
select cron.schedule('feedback-email', '0 20,21 * * *', $$select public.send_feedback_email()$$);
select cron.schedule('feedback-email-check', '10 20,21 * * *', $$select public.check_feedback_email()$$);
select cron.schedule('renew-automatic-members', '7 14 * * *', $$select public.renew_automatic_members(); select public.drop_lapsed_members()$$);
select cron.schedule('tidy-usage', '37 16 * * *', $$select public.tidy_usage()$$);
select cron.schedule('tidy-old-records', '47 16 * * *', $$select public.tidy_old_records()$$);
select cron.schedule('pull-out-email', '* * * * *', $$select public.send_pull_out_emails()$$);      -- sends nothing until the Vault says so (docs/PULL-OUT-EMAIL.md)

-- The logo storage (0024). A suspended association is read-only, so nothing is removed from it either.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('association-logos', 'association-logos', true, 204800, array['image/webp', 'image/png'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists association_logos_add on storage.objects;
create policy association_logos_add on storage.objects for insert to authenticated with check (
  bucket_id = 'association-logos' and name ~ '^[^/]+/[0-9a-f-]{36}\.(webp|png)$'
  and public.is_full_officer((storage.foldername(name))[1]) and public.assoc_open((storage.foldername(name))[1]));
drop policy if exists association_logos_list on storage.objects;
create policy association_logos_list on storage.objects for select to authenticated using (
  bucket_id = 'association-logos' and public.is_full_officer((storage.foldername(name))[1]));
drop policy if exists association_logos_remove on storage.objects;
create policy association_logos_remove on storage.objects for delete to authenticated using (
  bucket_id = 'association-logos' and public.is_full_officer((storage.foldername(name))[1]) and public.assoc_open((storage.foldername(name))[1]));

-- New tables start closed to the app (0048): a new project has Supabase's own defaults again.
alter default privileges in schema public revoke all on tables from anon, authenticated;

-- The account the nightly backup reads with (0027). Its password is set by the owner, never kept here.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'backup_reader') then create role backup_reader; end if;
end $$;
alter role backup_reader with login bypassrls connection limit 5;
grant pg_read_all_data to backup_reader;
alter role backup_reader set default_transaction_read_only = on;
alter role backup_reader set statement_timeout = '10min';
