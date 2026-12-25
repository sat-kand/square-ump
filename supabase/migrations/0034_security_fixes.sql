-- Fixes from the security scan of 25 December 2026. Run it before the app that comes with it. Safe to run more than once.
--
--   1. A membership stays in its association: nobody moves one to another.
--   2. An admin no longer reads another association's membership row (its join answers), only what a profile shows.
--   3. A joining setting that is not true or false breaks nothing for anyone else.
--   4. A pull-out comes from someone who reads the fixtures or was given a game, and has the shape the app writes.
--   5. A member id cannot be a word the app's own objects already use.
--   6. The 10-a-day feedback limit also counts the rows of one bulk insert.

-- ----- 1 -----
create or replace function guard_membership() returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if current_user not in ('authenticated', 'anon') and coalesce(jwt_email(), '') = '' then return new; end if;
  if new.association_id <> old.association_id then raise exception 'A membership cannot be moved to another association'; end if;
  if officer_can(old.association_id, 'members') then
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

-- ----- 2 -----
-- One person's memberships, for their profile: all of their own; for an admin, the admin's associations, and (Members
-- admins the person shares their details with) the others they currently belong to. Never the answers to a join form.
create or replace function membership_lines(p text) returns table (association_id text, active boolean, approved boolean,
  deactivated boolean, non_member boolean, rejected boolean, suspended boolean, membership text, renewed_year int,
  name text, types jsonb, timezone text)
language sql stable security definer set search_path = public
as $$
  select m.association_id, m.active, m.approved, m.deactivated, m.non_member, m.rejected, m.suspended, m.membership,
         m.renewed_year, a.name, a.config -> 'membership', a.config ->> 'timezone'
    from memberships m join associations a on a.id = m.association_id
   where m.email = p and (p = jwt_email() or is_officer(m.association_id)
     or (officer_of_person(p) and (coalesce(m.approved, false) or m.active) and not coalesce(m.rejected, false)
         and not coalesce(m.suspended, false) and not coalesce(m.deactivated, false) and not coalesce(m.non_member, false)))
$$;
revoke execute on function membership_lines(text) from public, anon;
grant execute on function membership_lines(text) to authenticated;
drop policy if exists mem_read on memberships;
create policy mem_read on memberships for select to authenticated using (email = jwt_email() or is_officer(association_id));

-- ----- 3 -----
create or replace function reader_assocs() returns text[] language sql stable security definer set search_path = public
as $$
  select officer_assocs() || coalesce(array_agg(m.association_id), '{}') from memberships m join associations a on a.id = m.association_id
   where m.email = jwt_email() and not coalesce(m.rejected, false) and not coalesce(m.suspended, false)
     and (coalesce(m.approved, false) or m.active or coalesce(m.deactivated, false)
          or (not coalesce(m.non_member, false) and a.config #>> '{joining,membershipRequired}' = 'false'))
$$;
create or replace function can_give_availability(aid text) returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
      from memberships m
      join associations a on a.id = m.association_id
     where m.association_id = aid and m.email = jwt_email()
       and not coalesce(m.rejected, false) and not coalesce(m.suspended, false)
       and (coalesce(m.approved, false) or coalesce(m.active, false) or coalesce(m.deactivated, false)
            or a.config #>> '{joining,membershipRequired}' = 'false'));
$$;

-- ----- 4 -----
create or replace function pull_out_ok(d jsonb) returns boolean language sql immutable set search_path = public
as $$
  select case when jsonb_typeof(d -> 'games') is distinct from 'array' or pg_column_size(d) > 20000 then false else
    not exists (select 1 from jsonb_array_elements(d -> 'games') g
                 where jsonb_typeof(g) <> 'object' or jsonb_typeof(g -> 'roundId') is distinct from 'string'
                    or jsonb_typeof(g -> 'gameId') is distinct from 'string' or coalesce(g ->> 'date', '') !~ '^\d{4}-\d{2}-\d{2}$') end
$$;
revoke execute on function pull_out_ok(jsonb) from public, anon;
grant execute on function pull_out_ok(jsonb) to authenticated;
drop policy if exists wd_ins on withdrawals;
create policy wd_ins on withdrawals for insert to authenticated with check (assoc_open(association_id)
  and email = jwt_email() and handled = false
  and pid = (select m.pid from memberships m where m.association_id = withdrawals.association_id and m.email = jwt_email())
  and (association_id = any ((select reader_assocs())::text[])
       or exists (select 1 from unnest((select own_games())::text[]) k where starts_with(k, association_id || '|')))
  and pull_out_ok(data));

-- ----- 5 -----
alter table memberships drop constraint if exists memberships_pid_word;
alter table memberships add constraint memberships_pid_word check (pid <> all (array['constructor', 'prototype', '__proto__',
  'toString', 'toLocaleString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable',
  '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__'])) not valid;

-- ----- 6 -----
-- A row trigger sees the rows already added by the same statement, which the policy's count does not. The lock makes
-- requests sent side by side wait for each other.
create or replace function feedback_limit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if jwt_email() = '' then return new; end if;
  perform pg_advisory_xact_lock(hashtext('feedback:' || new.email));
  if (select count(*) from feedback where email = new.email and at > now() - interval '24 hours') >= 10 then
    raise exception 'Up to 10 reports a day' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function feedback_limit() from public, anon, authenticated;
drop trigger if exists trg_feedback_limit on feedback;
create trigger trg_feedback_limit before insert on feedback for each row execute function feedback_limit();
