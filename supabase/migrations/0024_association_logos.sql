-- An association's logo (Settings, Association). The app saves a small picture (about 5 to 20 KB) in file storage, and the
-- file's name on the association (config.logo). Safe to run more than once.

-- Where the pictures are kept. Anyone may see a logo; only small WebP and PNG pictures are accepted.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('association-logos', 'association-logos', true, 204800, array['image/webp', 'image/png'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Each association has a folder named after it, and only its Full Admins add or remove files there. A file is never
-- changed: a new logo is a new file, so phones can keep the old one for good without ever showing a stale picture.
drop policy if exists association_logos_add on storage.objects;
create policy association_logos_add on storage.objects for insert to authenticated with check (
  bucket_id = 'association-logos' and public.is_full_officer((storage.foldername(name))[1]) and public.assoc_open((storage.foldername(name))[1]));
drop policy if exists association_logos_list on storage.objects;
create policy association_logos_list on storage.objects for select to authenticated using (
  bucket_id = 'association-logos' and public.is_full_officer((storage.foldername(name))[1]));
drop policy if exists association_logos_remove on storage.objects;
create policy association_logos_remove on storage.objects for delete to authenticated using (
  bucket_id = 'association-logos' and public.is_full_officer((storage.foldername(name))[1]));

-- Which logo an association uses is a Full Admin setting, like its name. (The same rules as 0021, with 'logo' added.)
create or replace function guard_assoc_perms() returns trigger language plpgsql set search_path = public as $$
declare k text; need text;
begin
  if is_platform_admin() or is_full_officer(old.id) then return new; end if;
  if new.name is distinct from old.name or new.notify_email is distinct from old.notify_email
     or new.week_start is distinct from old.week_start or new.playhq_org_id is distinct from old.playhq_org_id
     or new.timezone is distinct from old.timezone then
    raise exception 'Only a Full Admin can change the association''s settings';
  end if;
  for k in select jsonb_object_keys(coalesce(old.config, '{}') || coalesce(new.config, '{}')) loop
    continue when (new.config -> k) is not distinct from (old.config -> k);
    need := case
      when k in ('timezone', 'playerUmpire', 'termsAccepted', 'fixtureSource', 'logo') then 'full'
      when k in ('joining', 'membership', 'memberImport') then 'members'
      when k = 'reportForm' then 'reports'
      else null end;
    if need = 'full' or (need is not null and not officer_can(old.id, need)) then
      raise exception 'You do not have permission to change %', k;
    end if;
  end loop;
  return new;
end $$;
