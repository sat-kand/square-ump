-- Invitations. An admin who adds someone invites them: they see what they added until the person accepts, and the person's
-- own Square Ump details only afterwards. A change of name shows everywhere the name was copied. Safe to run more than once.

-- null: joined themselves, accepted, or here before invitations. unsent: added by an admin without one (found in an
-- availability sheet). pending: invited, no answer yet. declined: said no.
alter table memberships add column if not exists invite text;
alter table memberships drop constraint if exists memberships_invite;
alter table memberships add constraint memberships_invite check (invite in ('unsent', 'pending', 'declined'));

-- People an admin added as non-members before this: adding one as a member now invites them. Current members are not asked.
update memberships set invite = 'unsent'
 where invite is null and non_member and not coalesce(approved, false) and not coalesce(rejected, false) and renewed_year is null;

-- What the association uploaded about someone, kept beside the membership (not on the person, who has not agreed yet).
create table if not exists invite_details (
  association_id text not null,
  email          text not null check (email = lower(email)),
  data           jsonb not null default '{}'::jsonb check (coalesce(data ->> 'dob', '') = '' or (data ->> 'dob')::date is not null),
  primary key (association_id, email),
  foreign key (association_id, email) references memberships (association_id, email) on update cascade on delete cascade
);
alter table invite_details enable row level security;
alter table invite_details force row level security;
drop policy if exists invd_read on invite_details;
drop policy if exists invd_ins on invite_details;
drop policy if exists invd_upd on invite_details;
create policy invd_read on invite_details for select to authenticated using (email = jwt_email() or officer_can(association_id, 'members'));
create policy invd_ins on invite_details for insert to authenticated with check (assoc_open(association_id) and officer_can(association_id, 'members'));
create policy invd_upd on invite_details for update to authenticated using (assoc_open(association_id) and officer_can(association_id, 'members'))
  with check (officer_can(association_id, 'members'));
grant select, insert, update on invite_details to authenticated;
grant all on invite_details to service_role;

-- Only the person answers an invitation (answer_invitation below). An admin can send one, never take it as answered.
-- The list test is on_members_list's (0028), written out because signed-in users may not call it.
create or replace function guard_invite() returns trigger language plpgsql set search_path = public as $$
declare own boolean := new.email = jwt_email(); listed boolean; was boolean;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  listed := not coalesce(new.rejected, false) and (coalesce(new.approved, false)
    or (not coalesce(new.non_member, false) and (coalesce(new.active, false) or coalesce(new.deactivated, false))));
  if tg_op = 'INSERT' then
    new.invite := case when own then null when listed or new.invite = 'pending' then 'pending' else 'unsent' end;
  elsif own then
    new.invite := case when old.invite = 'unsent' then null else old.invite end;      -- asking to join themselves
  else
    was := not coalesce(old.rejected, false) and (coalesce(old.approved, false)
      or (not coalesce(old.non_member, false) and (coalesce(old.active, false) or coalesce(old.deactivated, false))));
    if old.invite in ('unsent', 'declined') and (new.invite = 'pending' or (listed and not was)) then new.invite := 'pending';
    else new.invite := old.invite; end if;
  end if;
  if new.invite = 'pending' and not own then new.details_shared := false; end if;
  return new;
end $$;
drop trigger if exists trg_guard_invite on memberships;
create trigger trg_guard_invite before insert or update on memberships for each row execute function guard_invite();

-- While an invitation waits, an admin sees what they uploaded in place of the person's own details.
create or replace function member_card(m memberships) returns setof people rows 1 language plpgsql stable security definer set search_path = public
as $$
declare r memberships; p people; o officers; own boolean; shown boolean; sees_all boolean; contact boolean; d jsonb;
begin
  select * into r from memberships x where x.association_id = m.association_id and x.email = m.email;
  own := r.email = jwt_email();
  if not own then select * into o from officers x where x.association_id = r.association_id and x.email = jwt_email(); end if;
  if own is null or (not own and o.email is null) then return; end if;
  shown := r.details_shared or coalesce(r.invite = 'pending', false);
  sees_all := own or (shown and (o.perms is null or 'members' = any (o.perms)));
  contact := own or (shown and (o.perms is null or o.perms && array['members','allocate','availability']));
  select * into p from people x where x.email = r.email;
  if not own and r.invite = 'pending' and not r.details_shared then
    select x.data into d from invite_details x where x.association_id = r.association_id and x.email = r.email;
    p.dob := nullif(d ->> 'dob', '')::date;
    p.address := nullif(d ->> 'address', '');
    p.phone := nullif(d ->> 'phone', '');
    p.accreditation := nullif(d ->> 'accreditation', '');
    p.accreditation_provider := nullif(d ->> 'accreditation_provider', '');
  end if;
  if not sees_all then p.dob := null; p.address := null; end if;
  if not contact then p.phone := null; p.accreditation := null; p.accreditation_provider := null; end if;
  return next p;
end $$;

-- Adding someone creates a name and email only. Blanks are filled in only for someone who shares with this association.
create or replace function officer_add_person(aid text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(p->>'email');
begin
  if not (officer_can(aid, 'members') or officer_can(aid, 'availability')) then raise exception 'Only an admin of this association can add members'; end if;
  if exists (select 1 from people where email = e) then
    if not exists (select 1 from memberships where association_id = aid and email = e and details_shared and invite is null) then return; end if;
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

-- answer_invitation changes what only an admin otherwise may; it says so for its own transaction.
create or replace function guard_membership() returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if current_user not in ('authenticated', 'anon') and (coalesce(jwt_email(), '') = '' or current_setting('su.answering', true) = 'on') then return new; end if;
  if officer_can(old.association_id, 'members') then
    if new.pid <> old.pid or new.email <> old.email or new.association_id <> old.association_id then raise exception 'pid and email are fixed'; end if;
    return new;
  end if;
  if new.active <> old.active or new.pid <> old.pid or new.email <> old.email or new.association_id <> old.association_id
     or new.approved is distinct from old.approved or new.deactivated is distinct from old.deactivated
     or (new.non_member is distinct from old.non_member and (coalesce(old.approved, false) or old.renewed_year is null))
     or new.rejected is distinct from old.rejected
     or new.suspended is distinct from old.suspended or new.membership is distinct from old.membership
     or ((new.renewed_year is distinct from old.renewed_year or new.joined_year is distinct from old.joined_year) and current_user in ('authenticated', 'anon')) then
    raise exception 'Members may change only their own member-since date and umpiring wish';
  end if;
  return new;
end $$;

-- Accept (with the details they checked, which become their profile) or decline. Their own invitation only; one they
-- declined can still be accepted, which is what asking to join again does.
create or replace function answer_invitation(aid text, accept boolean, details jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare m memberships; e text := jwt_email(); d jsonb := coalesce(details, '{}'); cur integer; listed boolean;
begin
  select * into m from memberships where association_id = aid and email = e for update;
  if m.email is null or m.invite is null or m.invite not in ('pending', 'declined') or not assoc_open(aid) then
    raise exception 'There is no invitation to answer';
  end if;
  perform set_config('su.answering', 'on', true);
  if not accept then
    update memberships set invite = 'declined', details_shared = false, approved = false, active = false, deactivated = false,
      non_member = true, rejected = true where association_id = aid and email = e;
  else
    update people set
      first_name = coalesce(nullif(d->>'first_name', ''), first_name),
      last_name = coalesce(nullif(d->>'last_name', ''), last_name),
      name = coalesce(nullif(d->>'name', ''), name),
      dob = case when d ? 'dob' then nullif(d->>'dob', '')::date else dob end,
      address = case when d ? 'address' then nullif(d->>'address', '') else address end,
      phone = case when d ? 'phone' then nullif(d->>'phone', '') else phone end,
      accreditation = case when d ? 'accreditation' then nullif(d->>'accreditation', '') else accreditation end,
      accreditation_provider = case when d ? 'accreditation_provider' then nullif(d->>'accreditation_provider', '') else accreditation_provider end,
      updated_at = now()
    where email = e;
    listed := on_members_list(m);
    select membership_year_of(config) into cur from associations where id = aid;
    update memberships set invite = null, details_shared = true,
      answers = case when jsonb_typeof(d->'answers') = 'object' then coalesce(m.answers, '{}') || (d->'answers') else m.answers end,
      rejected = false,
      approved = case when listed then m.approved else true end,
      active = case when listed then m.active else not coalesce(m.suspended, false) end,
      deactivated = case when listed then m.deactivated else false end,
      non_member = case when listed then m.non_member else false end,
      joined_year = case when not listed and m.renewed_year is null then coalesce(m.joined_year, cur) else m.joined_year end
    where association_id = aid and email = e;
    delete from invite_details where association_id = aid and email = e;
  end if;
  perform set_config('su.answering', '', true);
end $$;
revoke execute on function answer_invitation(text, boolean, jsonb) from public, anon;
grant execute on function answer_invitation(text, boolean, jsonb) to authenticated;

-- ----- a new name shows everywhere it was copied: appointments, what was published, match reports -----
create or replace function person_name(p people) returns text language sql immutable set search_path = public
as $$ select coalesce(nullif(trim(p.name), ''), nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '')) $$;
revoke execute on function person_name(people) from public, anon, authenticated;

create or replace function spread_name() returns trigger language plpgsql security definer set search_path = public as $$
declare n text := person_name(new); m record; r record;
begin
  if n is null or n is not distinct from person_name(old) then return null; end if;
  perform set_config('su.renaming', 'on', true);
  for m in select association_id, pid from memberships where email = new.email loop
    update appointments set name = n where association_id = m.association_id and pid = m.pid and name is distinct from n;
    update match_reports set data = jsonb_set(data, '{name}', to_jsonb(n))
     where association_id = m.association_id and pid = m.pid and data ? 'name';
    for r in select id, data -> 'publishedAlloc' as alloc from rounds
              where association_id = m.association_id
                and jsonb_path_exists(data, '$.publishedAlloc.*.*[*] ? (@.p == $p)', jsonb_build_object('p', m.pid)) loop
      update rounds set data = jsonb_set(data, '{publishedAlloc}', (
        select jsonb_object_agg(g.key, (select jsonb_object_agg(d.key, (
                 select jsonb_agg(case when s.v ->> 'p' = m.pid then jsonb_set(s.v, '{n}', to_jsonb(n)) else s.v end order by s.i)
                   from jsonb_array_elements(d.value) with ordinality s(v, i)))
               from jsonb_each(g.value) d))
          from jsonb_each(r.alloc) g))
       where association_id = m.association_id and id = r.id;
    end loop;
  end loop;
  perform set_config('su.renaming', '', true);
  return null;
end $$;
drop trigger if exists trg_spread_name on people;
create trigger trg_spread_name after update of name, first_name, last_name on people for each row execute function spread_name();

create or replace function guard_publish() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') and current_setting('su.renaming', true) = 'on' then return new; end if;
  if is_platform_admin() or officer_can(new.association_id, 'publish') then return new; end if;
  if tg_op = 'INSERT' then
    if new.published then raise exception 'You do not have permission to publish'; end if;
    return new;
  end if;
  if new.published is distinct from old.published
     or (new.data -> 'publishedAlloc') is distinct from (old.data -> 'publishedAlloc')
     or (new.data -> 'publishedAt') is distinct from (old.data -> 'publishedAt') then
    raise exception 'You do not have permission to publish';
  end if;
  return new;
end $$;
