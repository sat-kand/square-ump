-- Membership years. Each association's members list runs for a year (1 July by default: Settings, Membership Form). When a
-- new year starts nobody is moved: whoever has not renewed for it shows as Renewal Pending, worked out from the year they
-- last renewed for (memberships.renewed_year). membership_years keeps each year's list as it was, with the type each member
-- had. Safe to run more than once.

alter table memberships add column if not exists renewed_year integer;      -- 2026 is the year that starts in 2026
alter table memberships add column if not exists joined_year integer;       -- the year they first joined (New in the list); empty for whoever was here before this

create table if not exists membership_years (
  association_id text not null references associations(id) on delete cascade,
  year           integer not null,
  email          text not null references people(email) on update cascade on delete cascade,
  pid            text not null,
  first_name     text, last_name text,                 -- as it was, for someone no longer on the list
  membership     text not null default '',            -- the type's key ('' the default type)
  type_name      text not null,                        -- and its name, for a type removed since
  primary key (association_id, year, email)
);
alter table membership_years enable row level security;
alter table membership_years force row level security;
drop policy if exists my_read on membership_years;
create policy my_read on membership_years for select to authenticated using (email = jwt_email() or is_officer(association_id));
grant select on membership_years to authenticated;      -- only the triggers below write to it
grant all on membership_years to service_role;

-- The year in progress for an association with these settings, on its own date.
create or replace function membership_year_of(config jsonb) returns integer language plpgsql stable set search_path = public as $$
declare d date := (now() at time zone coalesce(nullif(config ->> 'timezone', ''), 'Australia/Sydney'))::date;
        s integer := case when config #>> '{membership,yearStart}' ~ '^([1-9]|1[0-2])$' then (config #>> '{membership,yearStart}')::integer else 7 end;
begin
  return extract(year from d)::integer - case when extract(month from d) < s then 1 else 0 end;
end $$;

-- On the members list: the same test as membershipOf in the app (a suspended member is still on it).
create or replace function on_members_list(m memberships) returns boolean language sql immutable as $$
  select not coalesce(m.rejected, false) and (coalesce(m.approved, false)
    or (not coalesce(m.non_member, false) and (coalesce(m.active, false) or coalesce(m.deactivated, false))));
$$;

-- Only the database's own triggers and nightly job use these two.
revoke all on function membership_year_of(jsonb), on_members_list(memberships) from public, anon, authenticated;

-- Joining (or coming back) counts as renewed for the year in progress. Named to run after the guards.
create or replace function stamp_membership_year() returns trigger language plpgsql security definer set search_path = public as $$
declare cur integer := (select membership_year_of(config) from associations where id = new.association_id);
begin
  if not on_members_list(new) then
    if tg_op = 'INSERT' then new.renewed_year := null; new.joined_year := null; end if;
  elsif new.renewed_year is null or new.renewed_year > cur then new.renewed_year := cur;
  elsif tg_op = 'UPDATE' and not on_members_list(old) then new.renewed_year := cur;
  end if;
  return new;
end $$;
drop trigger if exists trg_stamp_membership_year on memberships;
create trigger trg_stamp_membership_year before insert or update on memberships for each row execute function stamp_membership_year();

-- The year's list follows the members: only the year in progress is ever written, so past years stay as they were.
create or replace function keep_membership_year() returns trigger language plpgsql security definer set search_path = public as $$
declare aid text := coalesce(new.association_id, old.association_id); c jsonb; cur integer;
begin
  if tg_op = 'UPDATE' and new.renewed_year is not distinct from old.renewed_year and new.membership is not distinct from old.membership
     and on_members_list(new) = on_members_list(old) then return null; end if;
  select config into c from associations where id = aid;
  if c is null then return null; end if;                                      -- the association itself is being deleted
  cur := membership_year_of(c);
  if tg_op = 'DELETE' then
    delete from membership_years where association_id = aid and email = old.email and year = cur;
  elsif not on_members_list(new) then
    delete from membership_years where association_id = aid and email = new.email and year = cur;
  elsif new.renewed_year = cur then
    insert into membership_years (association_id, year, email, pid, first_name, last_name, membership, type_name)
    select aid, cur, new.email, new.pid, coalesce(p.first_name, p.name), p.last_name, coalesce(ty.key, ''),      -- text from before types had keys is the default type
      coalesce(ty.name, nullif(trim(c #>> '{membership,default}'), ''), 'Member')
    from people p left join lateral (
      select t ->> 'key' as key, t ->> 'name' as name from jsonb_array_elements(case when jsonb_typeof(c #> '{membership,types}') = 'array' then c #> '{membership,types}' else '[]' end) t
      where t ->> 'key' = new.membership limit 1) ty on true
    where p.email = new.email
    on conflict (association_id, year, email) do update set membership = excluded.membership, type_name = excluded.type_name,
      first_name = excluded.first_name, last_name = excluded.last_name, pid = excluded.pid;
  end if;
  return null;
end $$;
drop trigger if exists trg_keep_membership_year on memberships;
create trigger trg_keep_membership_year after insert or update or delete on memberships for each row execute function keep_membership_year();

-- Members cannot renew themselves by changing their own row: only an admin (and, later, a payment) does. Someone who dropped
-- off the list may ask to join again, and take that back. The nightly job (nobody signed in) may do what an admin may.
create or replace function guard_membership() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if current_user not in ('authenticated', 'anon') and coalesce(jwt_email(), '') = '' then return new; end if;
  if is_officer(old.association_id) then
    if new.pid <> old.pid or new.email <> old.email then raise exception 'pid and email are fixed'; end if;
    return new;
  end if;
  if new.active <> old.active or new.pid <> old.pid or new.email <> old.email
     or new.approved is distinct from old.approved or new.deactivated is distinct from old.deactivated
     or (new.non_member is distinct from old.non_member and (coalesce(old.approved, false) or old.renewed_year is null))
     or new.rejected is distinct from old.rejected
     or new.suspended is distinct from old.suspended or new.membership is distinct from old.membership
     or ((new.renewed_year is distinct from old.renewed_year or new.joined_year is distinct from old.joined_year) and current_user in ('authenticated', 'anon')) then
    raise exception 'Members may change only their own member-since date and umpiring wish';
  end if;
  return new;
end $$;

-- The association moves its year's start: the year in progress keeps its members, under its new name.
create or replace function move_membership_year() returns trigger language plpgsql security definer set search_path = public as $$
declare was integer := membership_year_of(old.config); cur integer := membership_year_of(new.config);
begin
  if was = cur then return null; end if;
  update memberships set renewed_year = renewed_year + cur - was, joined_year = joined_year + cur - was where association_id = new.id and renewed_year is not null;
  delete from membership_years where association_id = new.id and year = was;
  return null;
end $$;
drop trigger if exists trg_move_membership_year on associations;
create trigger trg_move_membership_year after update on associations for each row
  when (old.config #> '{membership,yearStart}' is distinct from new.config #> '{membership,yearStart}') execute function move_membership_year();

-- Types that renew by themselves (Life Member): the app shows them as renewed at once; this puts them on the new year's list.
-- Not someone suspended: they do not carry over.
create or replace function renew_automatic_members() returns void language sql security definer set search_path = public as $$
  update memberships m set renewed_year = membership_year_of(a.config)
  from associations a
  where a.id = m.association_id and on_members_list(m) and not coalesce(m.suspended, false) and m.renewed_year < membership_year_of(a.config)
    and a.config #> '{membership,types}' @> jsonb_build_array(jsonb_build_object('key', m.membership, 'auto', true));
$$;
-- A whole year without renewing (renewed for 2026/27, pending all of 2027/28): off the list when 2028/29 starts. Their row stays,
-- so their games and past years are kept, and asking to join again brings them back. Someone suspended is already off it, and stays suspended.
create or replace function drop_lapsed_members() returns void language sql security definer set search_path = public as $$
  update memberships m set approved = false, active = false, deactivated = false, non_member = true
  from associations a
  where a.id = m.association_id and on_members_list(m) and not coalesce(m.suspended, false) and m.renewed_year < membership_year_of(a.config) - 1;
$$;
revoke all on function renew_automatic_members(), drop_lapsed_members() from public, anon, authenticated;
create extension if not exists pg_cron;
select cron.schedule('renew-automatic-members', '7 14 * * *', $$select public.renew_automatic_members(); select public.drop_lapsed_members()$$);

-- How many members each year has, for the year button (one small read, only when it is opened).
create or replace function membership_year_counts(aid text) returns table (year integer, members bigint) language sql stable set search_path = public as $$
  select y.year, count(*) from membership_years y where y.association_id = aid group by y.year order by y.year desc;
$$;
revoke all on function membership_year_counts(text) from public, anon;
grant execute on function membership_year_counts(text) to authenticated;

-- Everyone on a list today is a member for the year in progress.
update memberships m set renewed_year = (select membership_year_of(a.config) from associations a where a.id = m.association_id)
where renewed_year is null and on_members_list(m);

select association_id, year, count(*) as members from membership_years group by 1, 2 order by 1, 2;
