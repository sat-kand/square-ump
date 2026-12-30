-- 0077: agreement asked once (and again only for a version marked so), and the details a new person gives. Run before the app that uses it.

-- A version with must_agree is one everyone is asked to agree to again. Others are written down quietly.
alter table terms_versions add column if not exists must_agree boolean not null default false;
insert into terms_versions (version) values ('2026-12-31') on conflict (version) do nothing;
update terms_versions set must_agree = true where version = '2026-12-31';

-- What a person types about themselves. Names: letters of any language, with spaces, hyphens, apostrophes and full stops between.
-- The collation is named so that é or ế count as letters whatever the database's own locale is. The ranges are the marks
-- that sit on letters in scripts that write vowels that way.
create or replace function name_ok(n text, most int) returns boolean language sql immutable set search_path = public
as $$
  select char_length(n) <= most
     and n collate "und-x-icu" ~ '^[[:alpha:]]'
     and n collate "und-x-icu" !~ '[[:digit:]]'
     and n = btrim(regexp_replace(n, '\s+', ' ', 'g'))
     and translate(n, ' .-''’', '') collate "und-x-icu"
         ~ U&'^[[:alpha:]\0300-\036F\0591-\05C7\0610-\061A\064B-\065F\06D6-\06ED\0900-\0DFF\0E00-\0FFF\1000-\109F\1780-\17FF\1AB0-\1AFF\1DC0-\1DFF]+$'
$$;

-- Checked only for the person's own record, and only what this save changes, so an old odd value never blocks another edit.
-- What an admin adds or imports for someone else is as before. Once given, these cannot be taken off again.
create or replace function check_own_details() returns trigger language plpgsql set search_path = public as $$
declare was people;
begin
  if to_regprocedure('auth.jwt()') is null then return new; end if;          -- an opened backup has no sign-in: nobody is signed in
  if coalesce(jwt_email(), '') = '' or new.email <> jwt_email() then return new; end if;
  if current_setting('su.admin_entry', true) = 'on' then return new; end if;          -- officer_add_person, an admin who is on their own sheet
  if tg_op = 'UPDATE' then was := old;
  else select * into was from people where email = new.email;          -- an upsert comes here first, with the row already there
  end if;
  if (coalesce(was.first_name, '') <> '' and coalesce(new.first_name, '') = '') or (coalesce(was.last_name, '') <> '' and coalesce(new.last_name, '') = '')
     or (coalesce(was.phone, '') <> '' and coalesce(new.phone, '') = '') or (was.dob is not null and new.dob is null) then
    raise exception 'Your name, mobile and date of birth cannot be left blank';
  end if;
  if (coalesce(new.first_name, '') <> '' and new.first_name is distinct from was.first_name and not name_ok(new.first_name, 50))
     or (coalesce(new.last_name, '') <> '' and new.last_name is distinct from was.last_name and not name_ok(new.last_name, 50))
     or (coalesce(new.name, '') <> '' and new.name is distinct from was.name and not name_ok(new.name, 101)) then
    raise exception 'A name can have letters, spaces, hyphens, apostrophes and full stops only';
  end if;
  if coalesce(new.phone, '') <> '' and new.phone is distinct from was.phone and new.phone !~ '^04[0-9]{8}$' then
    raise exception 'Enter an Australian mobile number, like 0412 345 678';
  end if;
  if new.dob is not null and new.dob is distinct from was.dob and (new.dob > current_date - interval '5 years' or new.dob < current_date - interval '100 years') then
    raise exception 'Check the date of birth';
  end if;
  return new;
end $$;
drop trigger if exists trg_own_details on people;
create trigger trg_own_details before insert or update on people for each row execute function check_own_details();

-- Where the signed-in person stands: 'new' (never agreed), 'updated' (agreed before a version that must be agreed), or 'ok'.
create or replace function my_terms() returns text language sql stable security definer set search_path = public
as $$
  select case
    when coalesce(jwt_email(), '') = '' then null
    when not exists (select 1 from terms_acceptances where email = jwt_email()) then 'new'
    when exists (select 1 from terms_acceptances where email = jwt_email()
                  and version >= coalesce((select max(version) from terms_versions where must_agree), '')) then 'ok'
    else 'updated' end
$$;
revoke execute on function my_terms() from public, anon;
grant execute on function my_terms() to authenticated;

-- Agreeing. The first time, the person's name, date of birth and mobile must already be on their record (register gives them).
create or replace function accept_terms(v text) returns void language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(jwt_email(), '') = '' then raise exception 'sign in first'; end if;
  if not exists (select 1 from terms_versions where version = v) then raise exception 'not a version'; end if;
  if not exists (select 1 from terms_acceptances where email = jwt_email())
     and not exists (select 1 from people where email = jwt_email() and coalesce(first_name, '') <> '' and coalesce(last_name, '') <> ''
                      and coalesce(phone, '') <> '' and dob is not null) then
    raise exception 'Give your name, date of birth and mobile first';
  end if;
  insert into terms_acceptances (email, version) values (jwt_email(), v) on conflict do nothing;
end $$;

-- The first time someone comes in: their details and their agreement, together or not at all.
create or replace function register(v text, first text, last text, born date, mobile text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := jwt_email();
begin
  if coalesce(e, '') = '' then raise exception 'sign in first'; end if;
  if coalesce(first, '') = '' or coalesce(last, '') = '' or born is null or coalesce(mobile, '') = '' then
    raise exception 'First name, last name, date of birth and mobile are all needed';
  end if;
  insert into people (email, first_name, last_name, name, dob, phone) values (e, first, last, first || ' ' || last, born, mobile)
  on conflict (email) do update set first_name = excluded.first_name, last_name = excluded.last_name, name = excluded.name,
    dob = excluded.dob, phone = excluded.phone, updated_at = now();
  perform accept_terms(v);
end $$;
revoke execute on function register(text, text, text, date, text) from public, anon;
grant execute on function register(text, text, text, date, text) to authenticated;
revoke execute on function name_ok(text, int), check_own_details() from public, anon;
grant execute on function name_ok(text, int), check_own_details() to authenticated;

-- The same function as 0063, marking what it writes as an admin's entry: the checks above are for what a person types
-- about themselves, so an admin whose own row is on a spreadsheet does not stop the import.
create or replace function officer_add_person(aid text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(p->>'email');
begin
  if not (officer_can(aid, 'members') or officer_can(aid, 'availability')) then raise exception 'Only an admin of this association can add members'; end if;
  if not assoc_open(aid) then raise exception 'This association is read-only, so changes cannot be saved.'; end if;
  perform set_config('su.admin_entry', 'on', true);
  if exists (select 1 from people where email = e) then
    if not officer_can(aid, 'members')
       or not exists (select 1 from memberships where association_id = aid and email = e and details_shared and invite is null) then return; end if;
    update people set
      first_name = coalesce(first_name, nullif(p->>'first_name', '')),
      last_name = coalesce(last_name, nullif(p->>'last_name', '')),
      name = coalesce(name, nullif(p->>'name', '')),
      dob = coalesce(dob, nullif(p->>'dob', '')::date),
      address = coalesce(address, nullif(p->>'address', '')),
      phone = coalesce(phone, nullif(p->>'phone', '')),
      accreditation = coalesce(accreditation, nullif(p->>'accreditation', '')),
      accreditation_provider = coalesce(accreditation_provider, nullif(p->>'accreditation_provider', '')),
      updated_at = now()
    where email = e;
    perform set_config('su.admin_entry', '', true);
    return;
  end if;
  insert into people (email, first_name, last_name, name)
  values (e, nullif(p->>'first_name', ''), nullif(p->>'last_name', ''), nullif(p->>'name', ''))
  on conflict (email) do nothing;
  perform set_config('su.admin_entry', '', true);
end $$;
