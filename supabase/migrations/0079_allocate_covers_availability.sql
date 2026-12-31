-- Allocate and Availabilities are one permission (the owner's decision, 31 December 2026). The app shows one tick,
-- Allocate; the database stores both names together, so every rule that asks for either is met by it, and a page
-- still open with two ticks cannot split them.

-- No one gains Publish from this: it counted only with Allocate, so it is dropped where Allocate was not ticked.
update officers set perms = array_remove(perms, 'publish') where 'publish' = any(perms) and not 'allocate' = any(perms);

create or replace function officers_one_allocate() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.perms && array['allocate', 'availability'] then
    if not 'allocate' = any(new.perms) then new.perms := new.perms || 'allocate'::text; end if;
    if not 'availability' = any(new.perms) then new.perms := new.perms || 'availability'::text; end if;
  end if;
  return new;
end $$;
revoke execute on function officers_one_allocate() from public, anon, authenticated;
-- Named to run after trg_guard_officers, which looks at the change as it was asked for.
drop trigger if exists trg_officers_one_allocate on officers;
create trigger trg_officers_one_allocate before insert or update on officers for each row execute function officers_one_allocate();

-- Admins there now.
update officers set perms = perms where perms && array['allocate', 'availability'];
