-- Permission matrix ALC-6: a round locked a week after its last day is locked in full for what umpires see too. Publishing,
-- unpublishing and the published copy change only while a Full Admin has opened the round, like its allocations (0030, 0040).
-- Everything else about a round saves as before. Works with the app that is live now. Safe to run more than once.
create or replace function guard_locked_rounds() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 or is_platform_admin() then return coalesce(new, old); end if;
  perform keep_locks(old.association_id, old.id, null);          -- first, so new dates in the same save do not open it
  if tg_op = 'DELETE' then
    if not round_editable(old.association_id, old.id) then
      raise exception 'This round is locked, so it stays.' using errcode = 'P0001', hint = 'round_locked';
    end if;
  elsif (new.published is distinct from old.published
         or (new.data -> 'publishedAlloc') is distinct from (old.data -> 'publishedAlloc')
         or (new.data -> 'publishedAt') is distinct from (old.data -> 'publishedAt'))
        and not round_editable(old.association_id, old.id) then
    raise exception 'This round is locked: it can be published again only while a Full Admin has opened it, for 24 hours.'
      using errcode = 'P0001', hint = 'round_locked';
  end if;
  return coalesce(new, old);
end $$;
revoke execute on function guard_locked_rounds() from public, anon, authenticated;
