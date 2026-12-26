-- A suspended association is read-only (SUB-1): adding a person, or filling in a member's blank details, is a change too.
-- The same function as 0039 with that one refusal added. No app change. Safe to run more than once.
create or replace function officer_add_person(aid text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(p->>'email');
begin
  if not (officer_can(aid, 'members') or officer_can(aid, 'availability')) then raise exception 'Only an admin of this association can add members'; end if;
  if not assoc_open(aid) then raise exception 'This association is read-only, so changes cannot be saved.'; end if;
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
