-- Permission matrix FIX-6: a game the fixtures now give a new date still to come moves to its new week by itself, also out of a
-- locked round. It starts there without umpires, as a game moved between open rounds does. Everything else in the locked
-- round stays as it was (0051). Works with the app that is live now. Run after 0051. Safe to run more than once.

-- Moves one postponed game out of its locked round to `rid`: true when it did. Only for an admin who allocates, only when every day
-- of the game is today or later, and never a game added by hand. The audit log keeps what was there.
create or replace function take_postponed(aid text, gid text, rid text, days jsonb) returns boolean language plpgsql security definer set search_path = ''
as $$
declare today date; first date; was text;
begin
  if not (public.officer_can(aid, 'allocate') or public.is_platform_admin()) or not public.assoc_open(aid) then return false; end if;
  if jsonb_typeof(days) is distinct from 'array' then return false; end if;
  select (now() at time zone coalesce(nullif(config ->> 'timezone', ''), nullif(timezone, ''), 'Australia/Sydney'))::date into today
    from public.associations where id = aid;
  select min((d ->> 'date')::date) into first from jsonb_array_elements(days) d;
  if first is null or first < today then return false; end if;
  select g.round_id into was from public.games g where g.association_id = aid and g.id = gid and coalesce(g.extra ->> 'manual', 'false') <> 'true' for update;
  if was is null or was = rid or not public.round_shut(aid, was) or public.round_shut(aid, rid)
     or not exists (select 1 from public.rounds r where r.association_id = aid and r.id = rid) then return false; end if;
  delete from public.appointments where association_id = aid and game_id = gid;
  delete from public.game_days where association_id = aid and game_id = gid;
  delete from public.report_locked where association_id = aid and game_id = gid;       -- its reports follow the new date
  update public.games set round_id = rid where association_id = aid and id = gid;
  return true;
end $$;
revoke execute on function take_postponed(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function take_postponed(text, text, text, jsonb) to authenticated;

-- save_games as in 0051, but a postponed game is taken along.
create or replace function save_games(aid text, rid text, items jsonb) returns int language plpgsql set search_path = public as $$
declare it jsonb; gid text; was text; pub boolean; n int := 0;
begin
  select published into pub from rounds where association_id = aid and id = rid;
  if pub is null then raise exception 'Round % not found', rid; end if;
  for it in select * from jsonb_array_elements(items) loop
    gid := it #>> '{game,id}';
    select round_id into was from games where association_id = aid and id = gid;
    if was <> rid then
      perform keep_locks(aid, was, null);
      continue when round_shut(aid, was) and not take_postponed(aid, gid, rid, it -> 'days');
    end if;
    insert into games (association_id, id, round_id, grade, comp, round_name, format, home_name, away_name, status, slots, removed, playhq_game_id, last_synced_at, extra)
    values (aid, gid, rid, it #>> '{game,grade}', it #>> '{game,comp}', it #>> '{game,round_name}', it #>> '{game,format}',
            it #>> '{game,home_name}', it #>> '{game,away_name}', it #>> '{game,status}', coalesce((it #>> '{game,slots}')::int, 0),
            coalesce((it #>> '{game,removed}')::boolean, false), nullif(it #>> '{game,playhq_game_id}', ''),
            nullif(it #>> '{game,last_synced_at}', '')::timestamptz, coalesce(it #> '{game,extra}', '{}'::jsonb))
    on conflict (association_id, id) do update set
      round_id = excluded.round_id, grade = excluded.grade, comp = excluded.comp, round_name = excluded.round_name,
      format = excluded.format, home_name = excluded.home_name, away_name = excluded.away_name, status = excluded.status,
      slots = excluded.slots, removed = excluded.removed, playhq_game_id = excluded.playhq_game_id,
      last_synced_at = excluded.last_synced_at, extra = excluded.extra;

    delete from game_days where association_id = aid and game_id = gid;
    insert into game_days (association_id, game_id, day_no, date, start_time, ground, address, lat, lng)
    select aid, gid, (d ->> 'day_no')::int, (d ->> 'date')::date, d ->> 'start_time', d ->> 'ground', d ->> 'address',
           (d ->> 'lat')::double precision, (d ->> 'lng')::double precision
      from jsonb_array_elements(coalesce(it -> 'days', '[]'::jsonb)) d;

    delete from appointments where association_id = aid and game_id = gid;
    insert into appointments (association_id, game_id, date, slot_index, pid, name, player_umpire, status)
    select aid, gid, (a ->> 'date')::date, (a ->> 'slot_index')::int, a ->> 'pid', a ->> 'name',
           coalesce((a ->> 'player_umpire')::boolean, false), case when pub then 'published' else 'draft' end
      from jsonb_array_elements(coalesce(it -> 'appts', '[]'::jsonb)) a;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function save_games(text, text, jsonb) from public, anon;
grant execute on function save_games(text, text, jsonb) to authenticated;
