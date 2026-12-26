-- Permission matrix FIX-5, ALC-6: a round locked a week after its last day keeps its games as they were played: ground, times,
-- dates, teams, grade and places, with none added or taken off, until a Full Admin opens it. Other rounds, the PlayHQ sync and
-- uploads save as before. Works with the app that is live now. Run after 0050. Safe to run more than once.

-- Is the lock written down (keep_locks, 0040) and not opened? A save takes a game's old days out before the new ones go in,
-- so the dates themselves mean nothing half way through; the record is made before the first change.
create or replace function round_shut(aid text, rid text) returns boolean language sql stable security definer set search_path = ''
as $$
  select (public.is_officer(aid) or public.is_platform_admin())
     and exists (select 1 from public.round_locked l where l.association_id = aid and l.round_id = rid)
     and not exists (select 1 from public.round_reopens o where o.association_id = aid and o.round_id = rid and o.until > now())
$$;
revoke execute on function round_shut(text, text) from public, anon, authenticated;
grant execute on function round_shut(text, text) to authenticated;

create or replace function guard_locked_games() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 or is_platform_admin() then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    perform keep_locks(new.association_id, new.round_id, new.id);
    -- A save of a game already there comes through here first, then as an update below.
    if round_shut(new.association_id, new.round_id) and not exists (select 1 from games where association_id = new.association_id and id = new.id) then
      raise exception 'This round is locked, so no game is added to it. A Full Admin can open it for 24 hours.' using errcode = 'P0001', hint = 'round_locked';
    end if;
    return new;
  end if;
  perform keep_locks(old.association_id, old.round_id, old.id);
  if old.round_id is not null and not round_editable(old.association_id, old.round_id) then
    if tg_op = 'DELETE' then raise exception 'This round is locked, so its games stay.' using errcode = 'P0001', hint = 'round_locked'; end if;
    new.round_id := old.round_id;                                       -- a game does not leave a locked round
  end if;
  if tg_op = 'UPDATE' then
    if round_shut(old.association_id, old.round_id)
       and (coalesce(new.home_name, ''), coalesce(new.away_name, ''), coalesce(new.grade, ''), coalesce(new.format, ''), new.slots, new.removed)
           is distinct from (coalesce(old.home_name, ''), coalesce(old.away_name, ''), coalesce(old.grade, ''), coalesce(old.format, ''), old.slots, old.removed) then
      raise exception 'This round is locked, so its games stay as they are. A Full Admin can open it for 24 hours.' using errcode = 'P0001', hint = 'round_locked';
    end if;
    if new.round_id is distinct from old.round_id then
      perform keep_locks(new.association_id, new.round_id, null);
      if round_shut(new.association_id, new.round_id) then
        raise exception 'This round is locked, so no game is added to it. A Full Admin can open it for 24 hours.' using errcode = 'P0001', hint = 'round_locked';
      end if;
    end if;
  end if;
  return coalesce(new, old);
end $$;
revoke execute on function guard_locked_games() from public, anon, authenticated;

create or replace function keep_day_locks() returns trigger language plpgsql set search_path = public as $$
declare aid text; gid text; rid text;
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 or is_platform_admin() then return coalesce(new, old); end if;
  for aid, gid in select old.association_id, old.game_id where tg_op <> 'INSERT'
                  union select new.association_id, new.game_id where tg_op <> 'DELETE' loop
    select round_id into rid from games where association_id = aid and id = gid;
    perform keep_locks(aid, rid, gid);
    if round_shut(aid, rid) then
      raise exception 'This round is locked: grounds, dates and times stay as they are. A Full Admin can open it for 24 hours.'
        using errcode = 'P0001', hint = 'round_locked';
    end if;
  end loop;
  return coalesce(new, old);
end $$;
revoke execute on function keep_day_locks() from public, anon, authenticated;

-- save_games as in 0004, 0017, with one difference: a game PlayHQ now lists in another week stays in its locked round, and the
-- rest of the save goes on (it used to stop the whole fixture update). The answer is how many were saved, so the app can tell.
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
      continue when round_shut(aid, was);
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
