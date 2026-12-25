-- Low findings F27, F40, F44, F46, F56, F58, F60, F65, F67-F70 and F74 of the security scan: an admin does only what
-- their permissions cover, and a suspended association is read-only everywhere. Safe to run more than once.

-- Member lists, availability answers and pull-outs: for admins who allocate, look after availability or members.
create or replace function officer_sees_members(aid text) returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from officers where association_id = aid and email = jwt_email()
  and (perms is null or perms && array['members','allocate','availability'])) $$;
revoke execute on function officer_sees_members(text) from public, anon;
grant execute on function officer_sees_members(text) to authenticated;
drop policy if exists av_read on availability;
create policy av_read on availability for select to authenticated using (email = jwt_email() or officer_sees_members(association_id));
drop policy if exists wd_read on withdrawals;
create policy wd_read on withdrawals for select to authenticated using (officer_sees_members(association_id));
drop policy if exists my_read on membership_years;
create policy my_read on membership_years for select to authenticated using (email = jwt_email() or officer_sees_members(association_id));

-- F27: someone found in an availability sheet is added as a non-member and nothing more.
drop policy if exists mem_insert on memberships;
create policy mem_insert on memberships for insert to authenticated with check (assoc_open(association_id) and (
  officer_can(association_id, 'members')
  or (officer_can(association_id, 'availability') and coalesce(non_member, false) and not active
      and not coalesce(approved, false) and not coalesce(deactivated, false) and not coalesce(rejected, false)
      and not coalesce(suspended, false) and coalesce(membership, '') = '' and renewed_year is null and joined_year is null)
  or (email = jwt_email() and joining_open(association_id) and not active
      and not coalesce(approved, false) and not coalesce(deactivated, false) and not coalesce(non_member, false)
      and not coalesce(rejected, false) and not coalesce(suspended, false)
      and coalesce(membership, '') = '' and renewed_year is null and joined_year is null)));

-- F44: a decision about an admin's own membership is not theirs to delete.
drop policy if exists mem_delete on memberships;
create policy mem_delete on memberships for delete to authenticated using (
  assoc_open(association_id) and active = false
  and coalesce(deactivated, false) = false and coalesce(approved, false) = false
  and (officer_can(association_id, 'members') or (email = jwt_email() and not coalesce(rejected, false) and not coalesce(suspended, false))));
drop policy if exists mem_officer_delete on memberships;
create policy mem_officer_delete on memberships for delete to authenticated using (assoc_open(association_id) and (
  officer_can(association_id, 'members')
  or (email = jwt_email() and is_officer(association_id) and not coalesce(rejected, false) and not coalesce(suspended, false))));

-- F56: people are added through officer_add_person, which checks the permission.
drop policy if exists ppl_officer_insert on people;

-- F58: the games of a published round are removed only by someone who may publish.
drop policy if exists games_del on games;
create policy games_del on games for delete to authenticated using (officer_can(association_id, 'allocate') and assoc_open(association_id)
  and (officer_can(association_id, 'publish')
       or not exists (select 1 from rounds r where r.association_id = games.association_id and r.id = games.round_id and r.published)));

-- F65: only a Members admin fills in blanks on someone's profile.
create or replace function officer_add_person(aid text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(p->>'email');
begin
  if not (officer_can(aid, 'members') or officer_can(aid, 'availability')) then raise exception 'Only an admin of this association can add members'; end if;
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
    return;
  end if;
  insert into people (email, first_name, last_name, name)
  values (e, nullif(p->>'first_name', ''), nullif(p->>'last_name', ''), nullif(p->>'name', ''))
  on conflict (email) do nothing;
end $$;

-- F46, F68, F69, F70: a suspended association is read-only.
drop policy if exists assoc_update on associations;
create policy assoc_update on associations for update to authenticated
  using (is_platform_admin() or (is_officer(id) and assoc_open(id))) with check (is_platform_admin() or is_officer(id));
drop policy if exists off_add on officers;
create policy off_add on officers for insert to authenticated with check (is_platform_admin() or (is_full_officer(association_id) and assoc_open(association_id)));
drop policy if exists off_upd on officers;
create policy off_upd on officers for update to authenticated
  using (is_platform_admin() or (is_full_officer(association_id) and assoc_open(association_id))) with check (is_platform_admin() or is_full_officer(association_id));
drop policy if exists off_del on officers;
create policy off_del on officers for delete to authenticated using (is_platform_admin() or (is_full_officer(association_id) and email <> jwt_email() and assoc_open(association_id)));
drop policy if exists set_write on association_settings;
create policy set_write on association_settings for all to authenticated using (officer_can(association_id, 'allocate') and assoc_open(association_id))
  with check (officer_can(association_id, 'allocate') and assoc_open(association_id));
drop policy if exists ma_del on meeting_attendance;
create policy ma_del on meeting_attendance for delete to authenticated using (officer_can(association_id, 'meetings') and assoc_open(association_id));
drop policy if exists association_logos_remove on storage.objects;
create policy association_logos_remove on storage.objects for delete to authenticated using (
  bucket_id = 'association-logos' and public.is_full_officer((storage.foldername(name))[1]) and public.assoc_open((storage.foldername(name))[1]));

-- F60: see the first lines of the function.
create or replace function guard_meeting_attendance() returns trigger language plpgsql set search_path = public as $$
begin
  if not assoc_open(new.association_id) then raise exception 'This association is read-only'; end if;
  -- A line stays with its meeting and its person, whoever changes it.
  if tg_op = 'UPDATE' and (new.association_id <> old.association_id or new.meeting_id <> old.meeting_id or new.email <> old.email) then
    raise exception 'An attendance line cannot be moved';
  end if;
  if officer_can(new.association_id, 'meetings') or current_setting('app.meeting_checkin', true) = '1' then return new; end if;
  if tg_op = 'INSERT' then
    if new.attended is not null or new.officer_status is not null then raise exception 'Attendance is recorded by checking in'; end if;
  else
    if new.attended is distinct from old.attended or new.officer_status is distinct from old.officer_status
       or new.email <> old.email or new.meeting_id <> old.meeting_id or new.association_id <> old.association_id then
      raise exception 'Attendance is recorded by checking in';
    end if;
  end if;
  if now() > (select closes from meeting_window(new.association_id, new.meeting_id)) then raise exception 'This meeting is over'; end if;
  return new;
end $$;
