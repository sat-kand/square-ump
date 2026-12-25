-- Low findings F29, F30, F32, F43 and F54: one bad entry no longer breaks things for others. Settings and reports are
-- checked as they are saved (only what a save changes, so an old bad value never blocks an unrelated one), and the daily
-- limit on a person's own changes is 200. Safe to run more than once.

-- F32: an unknown time zone is refused, and read as Sydney where one is already stored.
create or replace function safe_zone(z text) returns text language plpgsql stable set search_path = public as $$
begin
  -- Named zones only: Postgres would also take made-up offset forms the browser can't read.
  if z !~ '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$' then return 'Australia/Sydney'; end if;
  perform now() at time zone z;
  return coalesce(nullif(z, ''), 'Australia/Sydney');
exception when others then return 'Australia/Sydney';
end $$;
create or replace function membership_year_of(config jsonb) returns integer language plpgsql stable set search_path = public as $$
declare d date := (now() at time zone safe_zone(config ->> 'timezone'))::date;
        s integer := case when config #>> '{membership,yearStart}' ~ '^([1-9]|1[0-2])$' then (config #>> '{membership,yearStart}')::integer else 7 end;
begin
  return extract(year from d)::integer - case when extract(month from d) < s then 1 else 0 end;
end $$;

-- F30: the joining settings have the shape the app writes.
create or replace function joining_ok(j jsonb) returns boolean language plpgsql immutable set search_path = public as $$
declare q jsonb; k text;
begin
  if j is null or jsonb_typeof(j) = 'null' then return true; end if;
  if jsonb_typeof(j) <> 'object' then return false; end if;
  if jsonb_typeof(coalesce(j -> 'fields', '{}')) <> 'object' or jsonb_typeof(coalesce(j -> 'order', '[]')) <> 'array'
     or jsonb_typeof(coalesce(j -> 'custom', '[]')) <> 'array' or jsonb_typeof(coalesce(j -> 'bank', '[]')) <> 'array' then return false; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(j -> 'order', '[]')) e where jsonb_typeof(e) <> 'string') then return false; end if;
  for q in select * from jsonb_array_elements(coalesce(j -> 'custom', '[]') || coalesce(j -> 'bank', '[]')) loop
    if jsonb_typeof(q) <> 'object' then return false; end if;
    foreach k in array array['key', 'label', 'type', 'level'] loop
      if jsonb_typeof(coalesce(q -> k, '""')) <> 'string' then return false; end if;
    end loop;
    if jsonb_typeof(coalesce(q -> 'options', '[]')) <> 'array'
       or exists (select 1 from jsonb_array_elements(coalesce(q -> 'options', '[]')) o where jsonb_typeof(o) <> 'string') then return false; end if;
  end loop;
  return true;
end $$;

-- F30, F32, F54. What the app shows for each message is the message itself, so they are written for people.
create or replace function check_association() returns trigger language plpgsql security definer set search_path = public as $$
declare z text;
begin
  if tg_op = 'INSERT' or new.name is distinct from old.name then
    if length(new.name) > 200 then raise exception 'The association''s name is too long (200 characters at most).' using errcode = 'check_violation'; end if;
  end if;
  if tg_op = 'INSERT' or new.config is distinct from old.config then
    if octet_length(coalesce(new.config, '{}')::text) > 100000 then
      raise exception 'These settings are too large to save. Shorten or remove some text.' using errcode = 'check_violation';
    end if;
  end if;
  if (tg_op = 'INSERT' or new.config -> 'joining' is distinct from old.config -> 'joining') and not joining_ok(new.config -> 'joining') then
    raise exception 'The joining settings are not in a form Square Ump understands.' using errcode = 'check_violation';
  end if;
  foreach z in array array[
    case when tg_op = 'INSERT' or new.timezone is distinct from old.timezone then new.timezone end,
    case when tg_op = 'INSERT' or new.config -> 'timezone' is distinct from old.config -> 'timezone' then new.config ->> 'timezone' end] loop
    if z is not null and z <> '' and safe_zone(z) <> z then
      raise exception 'That time zone is not recognised.' using errcode = 'check_violation';
    end if;
  end loop;
  return new;
end $$;
-- Helpers for the rules above, not for calling from the app.
revoke execute on function safe_zone(text), joining_ok(jsonb) from public, anon, authenticated;
drop trigger if exists check_association on associations;
create trigger check_association before insert or update on associations for each row execute function check_association();

-- F29: a report's questions and answers have the shape the admins' page reads. (Runs before stamp_report.)
create or replace function check_report() returns trigger language plpgsql set search_path = public as $$
begin
  if jsonb_typeof(new.data) <> 'object' or jsonb_typeof(coalesce(new.data -> 'answers', '{}')) <> 'object'
     or jsonb_typeof(coalesce(new.data -> 'questions', '[]')) <> 'array'
     or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(new.data -> 'questions') = 'array' then new.data -> 'questions' else '[]' end) q
                 where jsonb_typeof(q) <> 'object') then
    raise exception 'This report could not be read. Reload the page and send it again.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists check_report on match_reports;
create trigger check_report before insert or update of data on match_reports for each row execute function check_report();

-- F43: a logo is stored only under the kind of name the app makes.
drop policy if exists association_logos_add on storage.objects;
create policy association_logos_add on storage.objects for insert to authenticated with check (
  bucket_id = 'association-logos' and name ~ '^[^/]+/[0-9a-f-]{36}\.(webp|png)$'
  and public.is_full_officer((storage.foldername(name))[1]) and public.assoc_open((storage.foldername(name))[1]));

-- The daily limit on a person's own changes (F22), raised.
create or replace function limit_own_changes() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if jwt_email() <> '' and not is_officer(new.association_id) and (
    select count(*) from audit_log where association_id = new.association_id and at > now() - interval '24 hours'
       and actor = jwt_email() and table_name = tg_table_name) >= 200 then
    raise exception 'Too many changes today. Try again tomorrow.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
