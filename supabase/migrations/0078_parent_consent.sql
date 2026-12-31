-- 0078: someone under 18 registers only with a parent's or guardian's agreement. Run after 0077, before the app that uses it.

alter table terms_acceptances add column if not exists guardian boolean not null default false;   -- a parent or guardian agreed

-- Agreeing without the form. The first time, someone under 18 cannot: the form is where the parent's agreement is given.
create or replace function accept_terms(v text) returns void language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(jwt_email(), '') = '' then raise exception 'sign in first'; end if;
  if not exists (select 1 from terms_versions where version = v) then raise exception 'not a version'; end if;
  if not exists (select 1 from terms_acceptances where email = jwt_email()) then
    if not exists (select 1 from people where email = jwt_email() and coalesce(first_name, '') <> '' and coalesce(last_name, '') <> ''
                     and coalesce(phone, '') <> '' and dob is not null) then
      raise exception 'Give your name, date of birth and mobile first';
    end if;
    if known_minor(jwt_email()) then raise exception 'A parent or guardian needs to agree'; end if;
  end if;
  insert into terms_acceptances (email, version) values (jwt_email(), v) on conflict do nothing;
end $$;

-- The first time someone comes in: their details and their agreement, together or not at all. The five-value one goes, so
-- there is one way in; an app that sends five values gets the same answer, with no parent's agreement.
drop function if exists register(text, text, text, date, text);
create or replace function register(v text, first text, last text, born date, mobile text, guardian boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare e text := jwt_email(); child boolean;
begin
  if coalesce(e, '') = '' then raise exception 'sign in first'; end if;
  if not exists (select 1 from terms_versions where version = v) then raise exception 'not a version'; end if;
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
revoke execute on function register(text, text, text, date, text, boolean) from public, anon;
grant execute on function register(text, text, text, date, text, boolean) to authenticated;
