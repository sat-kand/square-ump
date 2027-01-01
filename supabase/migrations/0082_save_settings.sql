-- ALC-2: how many umpires each grade gets, and the player umpires' own games, saved one part at a time. Run on a database before the app that
-- comes with it, which asks for this. Safe to run more than once. It changes no table, no row and no rule: the app from before goes on as it did.

-- Parts of an association's allocation settings (association_settings), set only while each is still what was read: 'saved'. 'changed': one of them
-- is not any more, and nothing was saved. 'none': there is nothing this person may change. Parts that are not named stay as they are stored at that
-- moment; they used to be read and written back whole. It runs with the rights of the person asking, so the table's own rules decide.
create or replace function save_settings(aid text, changes jsonb, seen jsonb) returns text language plpgsql set search_path = ''
as $$
declare cur jsonb; n int;
begin
  if not public.officer_can(aid, 'allocate') or not public.assoc_open(aid) then raise exception 'You don’t have access to change these settings.' using errcode = '42501'; end if;
  if jsonb_typeof(changes) is distinct from 'object' or jsonb_typeof(seen) is distinct from 'object' or changes = '{}' then raise exception 'These settings can’t be read.' using errcode = 'check_violation'; end if;
  insert into public.association_settings (association_id, data) values (aid, '{}') on conflict (association_id) do nothing;
  select s.data into cur from public.association_settings s where s.association_id = aid for update;
  if not found then return 'none'; end if;
  if exists (select 1 from jsonb_object_keys(changes) k where cur -> k is distinct from seen -> k) then return 'changed'; end if;
  update public.association_settings s set data = coalesce(s.data, '{}') || changes where s.association_id = aid;
  get diagnostics n = row_count;
  return case when n = 1 then 'saved' else 'none' end;
end $$;
revoke execute on function save_settings(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function save_settings(text, jsonb, jsonb) to authenticated;
