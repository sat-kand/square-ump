-- MEM-7, MEM-6 (owner, 26 December 2026): a Members admin may suspend or turn down anyone but a Full Admin, because that
-- pauses the person's admin rights (ADM-3). Only another Full Admin, or Oxley Tech, may do it or undo it. Safe to run more than once.

-- SECURITY DEFINER: a Members admin may not read who the Full Admins are (ADM-1), but the rule still has to hold for them.
create or replace function guard_full_admin_status() returns trigger language plpgsql security definer set search_path = '' as $$
declare was boolean := false; is_ boolean := false; same boolean := false; blocked boolean := false;
begin
  if public.jwt_email() = '' or public.is_platform_admin() then return coalesce(new, old); end if;
  if tg_op <> 'INSERT' then was := coalesce(old.suspended, false) or coalesce(old.rejected, false); end if;
  if tg_op <> 'DELETE' then is_ := coalesce(new.suspended, false) or coalesce(new.rejected, false); end if;
  if tg_op = 'UPDATE' then
    same := old.association_id = new.association_id and old.email = new.email
            and coalesce(old.suspended, false) = coalesce(new.suspended, false) and coalesce(old.rejected, false) = coalesce(new.rejected, false);
    if same then return new; end if;
  end if;
  -- the row as it was (lifting, removing or moving a stop) and as it will be (putting one on)
  if was then
    blocked := not public.is_full_officer(old.association_id) and exists (select 1 from public.officers o
                 where o.association_id = old.association_id and o.email = old.email and o.perms is null);
  end if;
  if is_ and not blocked then
    blocked := not public.is_full_officer(new.association_id) and exists (select 1 from public.officers o
                 where o.association_id = new.association_id and o.email = new.email and o.perms is null);
  end if;
  if blocked then
    raise exception 'Only a Full Admin can suspend or turn down a Full Admin, or undo it.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
revoke execute on function guard_full_admin_status() from public, anon, authenticated;
drop trigger if exists guard_full_admin_status on memberships;
create trigger guard_full_admin_status before insert or update or delete on memberships for each row execute function guard_full_admin_status();
