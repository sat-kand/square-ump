-- New Terms and a new Privacy Policy start on a day the owner sets, never because the app was released (AUT-3, AUT-4). Run it before the app's release.
-- The app that is live works with it. Safe to run more than once. It changes no wording: the version added here has no day, so nobody is shown it or asked about it.
--   select platform_terms('2027-01-02', '2027-02-15', false);      -- from that day; announced in the app from now on. Terms, section 15: at least 14 days ahead

alter table terms_versions add column if not exists effective_on date;
-- Every version so far was in force from its own day. Only those: one added from now on waits for its day.
update terms_versions set effective_on = left(version, 10)::date where effective_on is null and version <= '2026-12-31';
insert into terms_versions (version) values ('2027-01-02') on conflict do nothing;

create or replace function legal_today() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'Australia/Sydney')::date $$;
revoke execute on function legal_today() from public, anon, authenticated, service_role;
-- Which version is in force, and the next one once it has a day. Only these two names: the wording is in the app. Signed out too, as anyone may read the Terms.
create or replace function legal_version() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('now', (select max(version) from public.terms_versions where effective_on <= public.legal_today()),
    'next', (select jsonb_build_object('version', version, 'on', effective_on) from public.terms_versions where effective_on > public.legal_today() order by effective_on, version limit 1))) $$;
revoke execute on function legal_version() from public;
grant execute on function legal_version() to anon, authenticated;

create or replace function accept_terms(v text) returns void language plpgsql security definer set search_path = 'public' as $$
begin
  if coalesce(jwt_email(), '') = '' then raise exception 'sign in first'; end if;
  if not exists (select 1 from terms_versions where version = v and effective_on <= legal_today()) then raise exception 'not a version'; end if;
  if not exists (select 1 from terms_acceptances where email = jwt_email()) then
    if not exists (select 1 from people where email = jwt_email() and coalesce(first_name, '') <> '' and coalesce(last_name, '') <> ''
                     and coalesce(phone, '') <> '' and dob is not null) then
      raise exception 'Give your name, date of birth and mobile first';
    end if;
    if known_minor(jwt_email()) then raise exception 'A parent or guardian needs to agree'; end if;
  end if;
  insert into terms_acceptances (email, version) values (jwt_email(), v) on conflict do nothing;
end $$;
create or replace function register(v text, first text, last text, born date, mobile text, guardian boolean default false) returns void language plpgsql security definer set search_path = 'public' as $$
declare e text := jwt_email(); child boolean;
begin
  if coalesce(e, '') = '' then raise exception 'sign in first'; end if;
  if not exists (select 1 from terms_versions where version = v and effective_on <= legal_today()) then raise exception 'not a version'; end if;
  if coalesce(first, '') = '' or coalesce(last, '') = '' or born is null or coalesce(mobile, '') = '' then
    raise exception 'First name, last name, date of birth and mobile are all needed';
  end if;
  child := born > ((now() at time zone 'Australia/Sydney')::date - interval '18 years')::date;       -- the age known_minor() uses
  if child and not coalesce(register.guardian, false) and not exists (select 1 from terms_acceptances where email = e) then
    raise exception 'A parent or guardian needs to agree';
  end if;
  insert into people (email, first_name, last_name, name, dob, phone) values (e, first, last, first || ' ' || last, born, mobile)
  on conflict (email) do update set first_name = excluded.first_name, last_name = excluded.last_name, name = excluded.name,
    dob = excluded.dob, phone = excluded.phone, updated_at = now();
  insert into terms_acceptances (email, version, guardian) values (e, v, child and coalesce(register.guardian, false)) on conflict do nothing;
end $$;
create or replace function my_terms() returns text language sql stable security definer set search_path = 'public' as $$
  select case
    when coalesce(jwt_email(), '') = '' then null
    when not exists (select 1 from terms_acceptances where email = jwt_email()) then 'new'
    when exists (select 1 from terms_acceptances where email = jwt_email()
                  and version >= coalesce((select max(version) from terms_versions where must_agree and effective_on <= legal_today()), '')) then 'ok'
    else 'updated' end$$;
create or replace function start_context() returns jsonb language sql stable set search_path = 'public' as $$
  with mine as (
    select association_id from memberships where email = jwt_email()
    union
    select association_id from officers where email = jwt_email()
  )
  select jsonb_build_object(
    'memberships', coalesce((select jsonb_agg(to_jsonb(m) || jsonb_build_object('people', to_jsonb(p)))
                             from memberships m left join people p on p.email = m.email where m.email = jwt_email()), '[]'::jsonb),
    'officers',    coalesce((select jsonb_agg(jsonb_build_object('association_id', o.association_id, 'perms', to_jsonb(o.perms)))
                             from officers o where o.email = jwt_email()), '[]'::jsonb),
    'associations', coalesce((select jsonb_agg(a) from own_associations() a), '[]'::jsonb),
    'defaults',    coalesce((select jsonb_agg(jsonb_build_object('key', f.key, 'enabled_by_default', f.enabled_by_default)) from feature_flags f), '[]'::jsonb),
    'flags',       coalesce((select jsonb_agg(jsonb_build_object('association_id', af.association_id, 'key', af.key, 'enabled', af.enabled))
                             from association_flags af where af.association_id in (select association_id from mine)), '[]'::jsonb),
    'legal',       legal_version(),
    'owner',       case when is_platform_admin() then jsonb_build_object('waiting', (select count(*) from feedback where status = 'new')) end
  );$$;

-- The owner's word, in the SQL editor. again: whether everyone has to agree anew. sooner: why less than 14 days' notice is enough (the staging site, a change that takes no right away).
create or replace function platform_terms(v text, from_day date, again boolean, sooner text default null) returns text language plpgsql security definer set search_path = '' as $$
declare t public.terms_versions; today date := public.legal_today();
begin
  select * into t from public.terms_versions x where x.version = v for update;
  if t.version is null then raise exception 'There is no version %.', v; end if;
  if t.effective_on <= today then raise exception 'Version % is in force already. Changing it takes a new version.', v; end if;
  if from_day is not null and v < (select max(x.version) from public.terms_versions x where x.effective_on <= today) then raise exception 'A newer version is in force.'; end if;
  if from_day is not null and from_day < today then raise exception 'That day is past.'; end if;
  if from_day < today + 14 and length(btrim(coalesce(sooner, ''))) < 5 then raise exception 'People are told at least 14 days ahead (Terms, section 15). Say why sooner is right.'; end if;
  update public.terms_versions x set effective_on = from_day, must_agree = coalesce(again, false) where x.version = v;
  return case when from_day is null then format('Version %s has no day again. Nobody is shown it.', v) else format('Version %s applies from %s.%s', v, from_day, case when again then ' Everyone agrees anew.' else '' end) end;
end $$;
revoke execute on function platform_terms(text, date, boolean, text) from public, anon, authenticated, service_role;
