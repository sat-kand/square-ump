-- Low findings F31 and F35: one signed-in account cannot fill the shared database. Safe to run more than once.

-- F31: a usage count takes its time and account from the database, and the daily limit counts every row as it is added
-- (volatile: it sees the rows already added by the same request).
create or replace function events_today() returns int language sql volatile security definer set search_path = public
as $$ select count(*)::int from events where who = auth.uid() and at > now() - interval '24 hours' $$;
revoke insert on events from anon, authenticated;
grant insert (name, association_id, device) on events to authenticated;

-- F35: only a version of the Terms that was really published can be recorded. A change to LEGAL_VERSION in js/legal.js
-- needs a migration adding it here (tests/legal-version.test.mjs checks).
create table if not exists terms_versions (version text primary key);
alter table terms_versions enable row level security;
revoke all on terms_versions from anon, authenticated;
insert into terms_versions (version) values ('2026-12-07'), ('2026-12-23') on conflict do nothing;

create or replace function accept_terms(v text) returns void language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(jwt_email(), '') = '' then raise exception 'sign in first'; end if;
  if not exists (select 1 from terms_versions where version = v) then raise exception 'not a version'; end if;
  insert into terms_acceptances (email, version) values (jwt_email(), v) on conflict do nothing;
end $$;
