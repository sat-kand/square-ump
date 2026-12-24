-- Tighter access for signed-in people, from the security review of 24 December 2026. The app already behaved this way on
-- screen; the database now refuses it too, for someone who skips the app and asks the database directly.
-- Run it before the app that comes with it is deployed. Safe to run more than once.
--
--   1. Someone's private details stay hidden from an association that added them until they share them.
--   2. Nobody puts themselves on a members list: a request to join carries no decision of the association's.
--   3. Rounds, games and allocations need the Allocate permission; dates need Allocate or Availabilities.
--   4. Fixtures and appointments are for current members. Anyone else keeps the games they were given.
--   5. Date of birth and address: admins with Members only. Mobile and accreditation: also Allocate and Availabilities.
--   6. Members read published rounds only (an unpublished one said how many games each umpire had).
--   7. Usage counts: at most 2,000 a day from one account.

-- ----- 1 and 5: a member's details -----
-- true: the association may see their mobile, date of birth, address and accreditation. Everyone here today, everyone who
-- asks to join, and a new person an admin adds. false: an admin added someone who already uses Square Ump.
alter table memberships add column if not exists details_shared boolean not null default true;

create or replace function guard_details_shared() returns trigger language plpgsql security definer set search_path = public as $$
declare own boolean := jwt_email() in ('', new.email);             -- the person themselves, or the platform owner in the SQL editor
begin
  if tg_op = 'UPDATE' then
    if not own then new.details_shared := old.details_shared; end if;
  elsif not own then
    new.details_shared := not (exists (select 1 from memberships m where m.email = new.email and m.association_id <> new.association_id)
      or exists (select 1 from auth.users u where lower(u.email) = new.email and u.last_sign_in_at is not null));
  end if;
  return new;
end $$;
revoke execute on function guard_details_shared() from public, anon;
drop trigger if exists trg_guard_details_shared on memberships;
create trigger trg_guard_details_shared before insert or update on memberships for each row execute function guard_details_shared();

-- The person on a membership, with only what the one asking may see. Read together with memberships (people:member_card(*)).
-- The membership is looked up again: the one passed in could have been made up.
create or replace function member_card(m memberships) returns setof people rows 1 language plpgsql stable security definer set search_path = public
as $$
declare r memberships; p people; o officers; own boolean; sees_all boolean; contact boolean;
begin
  select * into r from memberships x where x.association_id = m.association_id and x.email = m.email;
  own := r.email = jwt_email();
  if not own then select * into o from officers x where x.association_id = r.association_id and x.email = jwt_email(); end if;
  if own is null or (not own and o.email is null) then return; end if;
  sees_all := own or (r.details_shared and (o.perms is null or 'members' = any (o.perms)));
  contact := own or (r.details_shared and (o.perms is null or o.perms && array['members','allocate','availability']));
  select * into p from people x where x.email = r.email;
  if not sees_all then p.dob := null; p.address := null; end if;
  if not contact then p.phone := null; p.accreditation := null; p.accreditation_provider := null; end if;
  return next p;
end $$;
revoke execute on function member_card(memberships) from public, anon;
grant execute on function member_card(memberships) to authenticated;

-- An admin with Members, in an association this person shares their details with. The people table itself, and their
-- memberships elsewhere, follow this.
create or replace function officer_of_person(p text) returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from memberships m join officers o on o.association_id = m.association_id
                     where m.email = p and m.details_shared and o.email = jwt_email() and (o.perms is null or 'members' = any(o.perms))) $$;

-- An admin fills in blanks only for someone who shares their details with them.
create or replace function officer_add_person(aid text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(p->>'email');
begin
  if not (officer_can(aid, 'members') or officer_can(aid, 'availability')) then raise exception 'Only an admin of this association can add members'; end if;
  if exists (select 1 from people where email = e) then
    if not exists (select 1 from memberships where association_id = aid and email = e and details_shared) then return; end if;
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
    return;
  end if;
  insert into people (email, first_name, last_name, name, dob, address, phone, accreditation, accreditation_provider)
  values (e, nullif(p->>'first_name', ''), nullif(p->>'last_name', ''), nullif(p->>'name', ''),
          nullif(p->>'dob', '')::date, nullif(p->>'address', ''), nullif(p->>'phone', ''),
          nullif(p->>'accreditation', ''), nullif(p->>'accreditation_provider', ''))
  on conflict (email) do nothing;
end $$;

-- ----- 2: asking to join -----
create or replace function joining_open(aid text) returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from associations where id = aid and coalesce(config #>> '{joining,open}', 'true') <> 'false') $$;
revoke execute on function joining_open(text) from public, anon;
grant execute on function joining_open(text) to authenticated;

drop policy if exists mem_insert on memberships;
create policy mem_insert on memberships for insert to authenticated with check (assoc_open(association_id) and (
  officer_can(association_id, 'members')
  or (officer_can(association_id, 'availability') and coalesce(non_member, false) and not active)       -- someone found in an availability sheet
  or (email = jwt_email() and joining_open(association_id) and not active
      and not coalesce(approved, false) and not coalesce(deactivated, false) and not coalesce(non_member, false)
      and not coalesce(rejected, false) and not coalesce(suspended, false)
      and coalesce(membership, '') = '' and renewed_year is null and joined_year is null)));

-- What the association decides is changed by admins with Members only: a limited admin's own membership is like anyone's.
create or replace function guard_membership() returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if current_user not in ('authenticated', 'anon') and coalesce(jwt_email(), '') = '' then return new; end if;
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

-- ----- 4 and 6: who reads fixtures and appointments -----
-- Worked out once for each request, not once for each row.
create or replace function officer_assocs() returns text[] language sql stable security definer set search_path = public
as $$ select coalesce(array_agg(association_id), '{}') from officers where email = jwt_email() $$;
-- Where they are an admin, a current member, or waiting in an association that needs no approval to umpire.
create or replace function reader_assocs() returns text[] language sql stable security definer set search_path = public
as $$
  select officer_assocs() || coalesce(array_agg(m.association_id), '{}') from memberships m join associations a on a.id = m.association_id
   where m.email = jwt_email() and not coalesce(m.rejected, false) and not coalesce(m.suspended, false)
     and (coalesce(m.approved, false) or m.active or coalesce(m.deactivated, false)
          or (not coalesce(m.non_member, false) and coalesce((a.config #>> '{joining,membershipRequired}')::boolean, true) = false))
$$;
-- The published games they were given, as association|game, and those games' rounds, as association|round.
create or replace function own_games() returns text[] language sql stable security definer set search_path = public
as $$
  select coalesce(array_agg(distinct x.association_id || '|' || x.game_id), '{}')
    from memberships m join appointments x on x.association_id = m.association_id and x.pid = m.pid
    join games g on g.association_id = x.association_id and g.id = x.game_id
    join rounds r on r.association_id = g.association_id and r.id = g.round_id and r.published
   where m.email = jwt_email()
$$;
create or replace function own_rounds() returns text[] language sql stable security definer set search_path = public
as $$
  select coalesce(array_agg(distinct r.association_id || '|' || r.id), '{}')
    from memberships m join appointments x on x.association_id = m.association_id and x.pid = m.pid
    join games g on g.association_id = x.association_id and g.id = x.game_id
    join rounds r on r.association_id = g.association_id and r.id = g.round_id and r.published
   where m.email = jwt_email()
$$;
revoke execute on function officer_assocs(), reader_assocs(), own_games(), own_rounds() from public, anon;
grant execute on function officer_assocs(), reader_assocs(), own_games(), own_rounds() to authenticated;

drop policy if exists rounds_read on rounds;
create policy rounds_read on rounds for select to authenticated using (
  association_id = any ((select officer_assocs())::text[])
  or (published and association_id = any ((select reader_assocs())::text[]))
  or (published and association_id || '|' || id = any ((select own_rounds())::text[])));
drop policy if exists games_read on games;
create policy games_read on games for select to authenticated using (
  association_id = any ((select reader_assocs())::text[]) or association_id || '|' || id = any ((select own_games())::text[]));
drop policy if exists game_days_read on game_days;
create policy game_days_read on game_days for select to authenticated using (
  association_id = any ((select reader_assocs())::text[]) or association_id || '|' || game_id = any ((select own_games())::text[]));
drop policy if exists app_read on appointments;
create policy app_read on appointments for select to authenticated using (
  association_id = any ((select officer_assocs())::text[])
  or (association_id = any ((select reader_assocs())::text[]) and game_round_published(association_id, game_id))
  or association_id || '|' || game_id = any ((select own_games())::text[]));

-- The rounds of the fixture list a player umpire chooses from, published or not, without anything about who is on them.
create or replace function fixture_rounds(aid text, since date) returns table (id text, comp text, title text, start_date date, end_date date, data jsonb)
language sql stable security definer set search_path = public
as $$
  select r.id, r.comp, r.title, r.start_date, r.end_date, jsonb_build_object('dates', r.data -> 'dates')
    from rounds r where r.association_id = aid and aid = any (reader_assocs()) and (since is null or r.end_date >= since)
$$;
revoke execute on function fixture_rounds(text, date) from public, anon;
grant execute on function fixture_rounds(text, date) to authenticated;

-- ----- 3: who changes them -----
do $$ declare t text; begin
  foreach t in array array['rounds','games','game_days','grades','appointments'] loop
    execute format('drop policy if exists %1$s_ins on %2$I', case t when 'appointments' then 'app' else t end, t);
    execute format('drop policy if exists %1$s_upd on %2$I', case t when 'appointments' then 'app' else t end, t);
    execute format('drop policy if exists %1$s_del on %2$I', case t when 'appointments' then 'app' else t end, t);
    execute format('create policy %1$s_ins on %2$I for insert to authenticated with check (officer_can(association_id, ''allocate'') and assoc_open(association_id))', case t when 'appointments' then 'app' else t end, t);
    execute format('create policy %1$s_upd on %2$I for update to authenticated using (officer_can(association_id, ''allocate'') and assoc_open(association_id)) with check (officer_can(association_id, ''allocate'') and assoc_open(association_id))', case t when 'appointments' then 'app' else t end, t);
    execute format('create policy %1$s_del on %2$I for delete to authenticated using (officer_can(association_id, ''allocate'') and assoc_open(association_id)%3$s)', case t when 'appointments' then 'app' else t end, t,
      case t when 'rounds' then ' and (not published or officer_can(association_id, ''publish''))' else '' end);
  end loop;
  -- the season's dates and groups: Add dates is on Availabilities as well
  foreach t in array array['groups','seasons'] loop
    execute format('drop policy if exists %1$s_ins on %1$I', t);
    execute format('drop policy if exists %1$s_upd on %1$I', t);
    execute format('drop policy if exists %1$s_del on %1$I', t);
    execute format('create policy %1$s_ins on %1$I for insert to authenticated with check ((officer_can(association_id, ''allocate'') or officer_can(association_id, ''availability'')) and assoc_open(association_id))', t);
    execute format('create policy %1$s_upd on %1$I for update to authenticated using ((officer_can(association_id, ''allocate'') or officer_can(association_id, ''availability'')) and assoc_open(association_id)) with check ((officer_can(association_id, ''allocate'') or officer_can(association_id, ''availability'')) and assoc_open(association_id))', t);
    execute format('create policy %1$s_del on %1$I for delete to authenticated using ((officer_can(association_id, ''allocate'') or officer_can(association_id, ''availability'')) and assoc_open(association_id))', t);
  end loop;
end $$;

-- An umpire's answers: their own, or an admin with Availabilities, Allocate (games they chose) or Members (the profile).
create or replace function edits_availability(aid text) returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from officers where association_id = aid and email = jwt_email() and (perms is null or perms && array['availability','allocate','members'])) $$;
revoke execute on function edits_availability(text) from public, anon;
grant execute on function edits_availability(text) to authenticated;
drop policy if exists av_write on availability;
create policy av_write on availability for insert to authenticated with check (
  assoc_open(association_id) and (edits_availability(association_id) or (email = jwt_email() and can_give_availability(association_id))));
drop policy if exists av_upd on availability;
create policy av_upd on availability for update to authenticated
  using (assoc_open(association_id) and (edits_availability(association_id) or (email = jwt_email() and can_give_availability(association_id))))
  with check (edits_availability(association_id) or (email = jwt_email() and can_give_availability(association_id)));

-- Pull-outs and the allocation settings.
drop policy if exists wd_upd on withdrawals;
create policy wd_upd on withdrawals for update to authenticated using (officer_can(association_id, 'allocate') and assoc_open(association_id)) with check (officer_can(association_id, 'allocate'));
drop policy if exists wd_del on withdrawals;
create policy wd_del on withdrawals for delete to authenticated using (officer_can(association_id, 'allocate') and assoc_open(association_id));
drop policy if exists set_all on association_settings;
drop policy if exists set_read on association_settings;
drop policy if exists set_write on association_settings;
create policy set_read on association_settings for select to authenticated using (is_officer(association_id));
create policy set_write on association_settings for all to authenticated using (officer_can(association_id, 'allocate')) with check (officer_can(association_id, 'allocate') and assoc_open(association_id));

-- ----- 7: usage counts -----
create index if not exists events_who_idx on events (who, at desc);
create or replace function events_today() returns int language sql stable security definer set search_path = public
as $$ select count(*)::int from events where who = auth.uid() and at > now() - interval '24 hours' $$;
revoke execute on function events_today() from public, anon;
grant execute on function events_today() to authenticated;
drop policy if exists ev_insert on events;
create policy ev_insert on events for insert to authenticated with check (
  who = auth.uid() and events_today() < 2000 and (association_id is null or in_assoc(association_id)));
