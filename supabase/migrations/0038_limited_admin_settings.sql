-- Security finding F23: a limited admin could change any setting the guard did not name, the groups among them, which
-- regroups rounds and can drop allocations. Safe to run more than once.

create or replace function guard_assoc_perms() returns trigger language plpgsql set search_path = public as $$
declare k text; need text;
begin
  if is_platform_admin() or is_full_officer(old.id) then return new; end if;
  if new.name is distinct from old.name or new.notify_email is distinct from old.notify_email
     or new.week_start is distinct from old.week_start or new.playhq_org_id is distinct from old.playhq_org_id
     or new.timezone is distinct from old.timezone then
    raise exception 'Only a Full Admin can change the association''s settings';
  end if;
  for k in select jsonb_object_keys(coalesce(old.config, '{}') || coalesce(new.config, '{}')) loop
    continue when (new.config -> k) is not distinct from (old.config -> k);
    -- Groups decide how rounds are built, so they belong to whoever allocates or looks after availability.
    -- A key not listed here is Full Admin only, so a new setting is closed until someone opens it.
    need := case
      when k = 'updatedAt' then null
      when k in ('groups', 'gradeGroups', 'gradeComps', 'groupChoices') then 'allocation'
      when k = 'availImport' then 'availability'
      when k in ('joining', 'membership', 'memberImport') then 'members'
      when k = 'reportForm' then 'reports'
      else 'full' end;
    if need = 'full'
       or (need = 'allocation' and not (officer_can(old.id, 'allocate') or officer_can(old.id, 'availability')))
       or (need not in ('full', 'allocation') and not officer_can(old.id, need)) then
      raise exception 'You do not have permission to change %', k;
    end if;
  end loop;
  return new;
end $$;
