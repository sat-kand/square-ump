-- Each association's own address, such as pdcua.squareump.com.au. Safe to run more than once.
--
-- The platform owner sets it, once the address has been added in Cloudflare (README, "Association addresses"):
--   update associations set site = 'pdcua' where id = 'pdca';

alter table associations add column if not exists site text;
create unique index if not exists associations_site on associations (site);
alter table associations drop constraint if exists associations_site_ok;
alter table associations add constraint associations_site_ok check (
  site ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$' and site !~ '-(staging|dev)$'
  and site not in ('www', 'staging', 'dev', 'app', 'api', 'admin', 'mail', 'send', 'support', 'help', 'status', 'login'));

-- What the public page of that address shows, and nothing else: the only thing in the database a signed-out visitor can
-- read. The contact and office bearers are what the association typed in Settings for that page.
create or replace function association_site(p_site text) returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'logo', coalesce(a.config ->> 'logo', ''),
    'contact', jsonb_build_object('name', coalesce(a.config #>> '{contact,name}', ''), 'email', coalesce(a.config #>> '{contact,email}', '')),
    'bearers', (select coalesce(jsonb_agg(jsonb_build_object('role', b ->> 'role', 'name', b ->> 'name')), '[]')
                from jsonb_array_elements(case when jsonb_typeof(a.config -> 'bearers') = 'array' then a.config -> 'bearers' else '[]' end) b),
    'joining', jsonb_build_object('open', coalesce(a.config #>> '{joining,open}', 'true') <> 'false'))
  from associations a where a.site = lower(p_site) and a.plan in ('trial', 'active');
$$;
revoke execute on function association_site(text) from public;
grant usage on schema public to anon;
grant execute on function association_site(text) to anon, authenticated;

-- Only the platform owner changes the address (the same rules as 0006, with it added).
create or replace function guard_assoc() returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if current_user = 'authenticated' and not is_platform_admin() and (
       new.plan <> old.plan or new.created_by is distinct from old.created_by or new.id <> old.id
       or new.playhq_org_id is distinct from old.playhq_org_id or new.site is distinct from old.site) then
    raise exception 'Only the platform owner can change the plan, the PlayHQ organisation or the address';
  end if;
  return new;
end $$;

-- What the public page shows is a Full Admin setting. (The same rules as 0024, with 'contact' and 'bearers' added.)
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
      when k in ('timezone', 'playerUmpire', 'termsAccepted', 'fixtureSource', 'logo', 'contact', 'bearers') then 'full'
      when k in ('joining', 'membership', 'memberImport') then 'members'
      when k = 'reportForm' then 'reports'
      else null end;
    if need = 'full' or (need is not null and not officer_can(old.id, need)) then
      raise exception 'You do not have permission to change %', k;
    end if;
  end loop;
  return new;
end $$;
