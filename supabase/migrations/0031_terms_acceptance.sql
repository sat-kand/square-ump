-- Who ticked the Terms of use and Privacy policy box at sign-in, which version and when (js/legal.js). Safe to run more than once.
-- One row per person per version, the first time. The app calls accept_terms(version) once the person is signed in; nobody can
-- read or change the table through the app. The platform owner reads it in the SQL editor.
create table if not exists terms_acceptances (
  email       text not null,
  version     text not null check (version ~ '^\d{4}-\d{2}-\d{2}$'),     -- the version of the text, e.g. 2026-12-23
  accepted_at timestamptz not null default now(),
  primary key (email, version)
);
alter table terms_acceptances enable row level security;
revoke all on terms_acceptances from anon, authenticated;

create or replace function accept_terms(v text) returns void language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(jwt_email(), '') = '' then raise exception 'sign in first'; end if;
  if v is null or v !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'not a version'; end if;
  insert into terms_acceptances (email, version) values (jwt_email(), v) on conflict do nothing;
end $$;
revoke execute on function accept_terms(text) from public, anon;
grant execute on function accept_terms(text) to authenticated;
