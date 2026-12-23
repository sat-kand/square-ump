-- "About" on an association's public page: a few lines the association writes in Settings. Safe to run more than once.
-- Kept in the association's settings (config ->> 'about'), like the contact and office bearers; at most 1,000 characters
-- are shown.

-- What the public page of that address shows, and nothing else (as 0029, with 'about' added).
create or replace function association_site(p_site text) returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'logo', coalesce(a.config ->> 'logo', ''),
    'about', left(coalesce(a.config ->> 'about', ''), 1000),
    'contact', jsonb_build_object('name', coalesce(a.config #>> '{contact,name}', ''), 'email', coalesce(a.config #>> '{contact,email}', '')),
    'bearers', (select coalesce(jsonb_agg(jsonb_build_object('role', b ->> 'role', 'name', b ->> 'name')), '[]')
                from jsonb_array_elements(case when jsonb_typeof(a.config -> 'bearers') = 'array' then a.config -> 'bearers' else '[]' end) b),
    'joining', jsonb_build_object('open', coalesce(a.config #>> '{joining,open}', 'true') <> 'false'))
  from associations a where a.site = lower(p_site) and a.plan in ('trial', 'active');
$$;
revoke execute on function association_site(text) from public;
grant execute on function association_site(text) to anon, authenticated;

-- What the public page shows is a Full Admin setting (as 0029, with 'about' added).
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
      when k in ('timezone', 'playerUmpire', 'termsAccepted', 'fixtureSource', 'logo', 'contact', 'bearers', 'about') then 'full'
      when k in ('joining', 'membership', 'memberImport') then 'members'
      when k = 'reportForm' then 'reports'
      else null end;
    if need = 'full' or (need is not null and not officer_can(old.id, need)) then
      raise exception 'You do not have permission to change %', k;
    end if;
  end loop;
  return new;
end $$;
