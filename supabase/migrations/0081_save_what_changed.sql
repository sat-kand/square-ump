-- FIX-2, AVL-5, ALC-4, ASC-8: a save says which copy it started from, and is made only if that is still what is stored. Run on a database
-- before the app that comes with it, which asks for these. Safe to run more than once. It changes no table, no row and no rule: the app
-- from before goes on as it did. Every function here runs with the rights of the person asking, so each table's own rules decide.

-- What a game looks like now, in one short text: its teams, days, grounds and umpires. Read beside the game (select=*,game_mark). Not
-- whether it is published, nor when it was last fetched: neither is a change to it.
create or replace function game_mark(g games) returns text language sql stable set search_path = ''
as $$ select md5(jsonb_build_array(to_jsonb(g) - 'last_synced_at',
    (select jsonb_agg(jsonb_build_array(d.day_no, d.date, d.start_time, d.ground, d.address, d.lat, d.lng) order by d.day_no) from public.game_days d where d.association_id = g.association_id and d.game_id = g.id),
    (select jsonb_agg(jsonb_build_array(a.date, a.slot_index, a.pid, a.player_umpire) order by a.date, a.slot_index) from public.appointments a where a.association_id = g.association_id and a.game_id = g.id),
    (select n.change_note from public.game_notes n where n.association_id = g.association_id and n.game_id = g.id))::text) $$;
revoke execute on function game_mark(games) from public, anon, authenticated;
grant execute on function game_mark(games) to authenticated;

-- save_games, when every game with a "seen" mark still has it: {"saved": n}. One that has changed since: {"changed": [ids]}, and nothing is
-- saved. The games are held first (save_games holds each one it writes too), so nobody can come in between looking and saving.
create or replace function save_games_seen(aid text, rid text, items jsonb) returns jsonb language plpgsql set search_path = ''
as $$
declare other jsonb;
begin
  if not public.officer_can(aid, 'allocate') or not public.assoc_open(aid) then raise exception 'You don’t have access to change these games.' using errcode = '42501'; end if;
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) > 500 then raise exception 'Too many games in one go.' using errcode = 'check_violation'; end if;
  perform 1 from public.games g where g.association_id = aid and g.id in (select i #>> '{game,id}' from jsonb_array_elements(items) i) order by g.id for update;
  select jsonb_agg(i #>> '{game,id}') into other from jsonb_array_elements(items) i
   where i ->> 'seen' is not null and not exists (select 1 from public.games g where g.association_id = aid and g.id = i #>> '{game,id}' and public.game_mark(g) = i ->> 'seen');
  if other is not null then return jsonb_build_object('changed', other); end if;
  return jsonb_build_object('saved', public.save_games(aid, rid, items));
end $$;
revoke execute on function save_games_seen(text, text, jsonb) from public, anon, authenticated;
grant execute on function save_games_seen(text, text, jsonb) to authenticated;

-- The season's dates, when the season in use is still the one that was read, unchanged: true. Else false, and nothing is saved. The
-- season in use is the one saved last, so starting a new one is looked at the same way. One at a time for each association.
create or replace function save_season(aid text, sid text, content jsonb, seen_id text default null, seen_at timestamptz default null) returns boolean language plpgsql set search_path = ''
as $$
declare cur record;
begin
  if not public.officer_can(aid, 'allocate') or not public.assoc_open(aid) then raise exception 'You don’t have access to change the dates.' using errcode = '42501'; end if;
  if coalesce(sid, '') = '' or jsonb_typeof(content) is distinct from 'object' then raise exception 'These dates can’t be read.' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtextextended('season ' || aid, 0));
  select s.id, s.updated_at into cur from public.seasons s where s.association_id = aid order by s.updated_at desc limit 1 for update;
  if (cur.id, cur.updated_at) is distinct from (seen_id, seen_at) then return false; end if;
  insert into public.seasons as s (association_id, id, name, data, updated_at) values (aid, sid, content ->> 'name', content, greatest(clock_timestamp(), cur.updated_at + interval '1 millisecond'))
    on conflict (association_id, id) do update set name = excluded.name, data = excluded.data, updated_at = excluded.updated_at;
  return true;
end $$;
revoke execute on function save_season(text, text, jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function save_season(text, text, jsonb, text, timestamptz) to authenticated;

-- An association's settings, when they are still what was read: 'saved'. 'changed': someone else saved meanwhile, and nothing was.
-- 'none': there is nothing this person may change.
create or replace function save_association(aid text, changes jsonb, seen jsonb) returns text language plpgsql set search_path = ''
as $$
begin
  update public.associations a set config = changes -> 'config', name = case when changes ? 'name' then changes ->> 'name' else a.name end,
         notify_email = case when changes ? 'notify_email' then changes ->> 'notify_email' else a.notify_email end,
         week_start = case when changes ? 'week_start' then (changes ->> 'week_start')::int else a.week_start end
   where a.id = aid and jsonb_typeof(changes -> 'config') = 'object' and a.config = seen -> 'config'
     and (a.name, a.notify_email, a.week_start) is not distinct from (seen ->> 'name', seen ->> 'notify_email', (seen ->> 'week_start')::int);
  if found then return 'saved'; end if;
  return case when exists (select 1 from public.associations a where a.id = aid and (a.config is distinct from seen -> 'config'
     or (a.name, a.notify_email, a.week_start) is distinct from (seen ->> 'name', seen ->> 'notify_email', (seen ->> 'week_start')::int))) then 'changed' else 'none' end;
end $$;
revoke execute on function save_association(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function save_association(text, jsonb, jsonb) to authenticated;

-- A round's own details: the parts sent are set or taken off, and the rest stays as it is stored then. It used to be read, changed and
-- written back whole, so one saved at the same moment (a round just published, say) could be put back. False: there is no such round.
create or replace function change_round(aid text, rid text, changes jsonb, gone text[] default '{}') returns boolean language plpgsql set search_path = ''
as $$
begin
  if jsonb_typeof(changes) is distinct from 'object' or jsonb_typeof(coalesce(changes -> 'data', '{}')) <> 'object' then raise exception 'This round can’t be read.' using errcode = 'check_violation'; end if;
  update public.rounds r set comp = case when changes ? 'comp' then changes ->> 'comp' else r.comp end, title = case when changes ? 'title' then changes ->> 'title' else r.title end,
         start_date = case when changes ? 'start_date' then (changes ->> 'start_date')::date else r.start_date end, end_date = case when changes ? 'end_date' then (changes ->> 'end_date')::date else r.end_date end,
         published = case when changes ? 'published' then (changes ->> 'published')::boolean else r.published end,
         data = (coalesce(r.data, '{}') - coalesce(gone, '{}')) || coalesce(changes -> 'data', '{}')
   where r.association_id = aid and r.id = rid;
  return found;
end $$;
revoke execute on function change_round(text, text, jsonb, text[]) from public, anon, authenticated;
grant execute on function change_round(text, text, jsonb, text[]) to authenticated;

-- ALC-4: publishing a round, with one last look at the answers of everyone in it, in the same step. One of:
--   {"published": true}
--   {"changed": true}: who is on these games is not what is stored any more. Nothing is published.
--   {"unavailable": [{game, day, p}], "mark"}: someone has said no since. Nothing is published. Asked again with that mark (the admin says
--     they have checked with them) it goes through, unless who or where is different by then.
-- Who may publish can see every answer (Allocate), so the check runs with their own rights; someone whose membership can't be read stops it.
-- A player umpire chose the game themselves: their answers are for the games an admin gives them, so they are not looked at.
-- shown: what members are to see (publishedAlloc). checks: which answer to look at for each umpire, each day of each game ("senior:2027-01-09");
-- one left out, and nothing is published. No answer given is not a no. Nobody's answer is changed. That it was published all the
-- same stays on the round and in its history: when, and for how many places.
create or replace function publish_round(aid text, rid text, shown jsonb, checks jsonb, agreed text default null) returns jsonb language plpgsql set search_path = ''
as $$
declare no jsonb; lost int; unasked int;
begin
  if not public.officer_can(aid, 'publish') then raise exception 'You do not have permission to publish' using errcode = '42501'; end if;
  if jsonb_typeof(shown) is distinct from 'object' or jsonb_typeof(checks) is distinct from 'array' or octet_length(shown::text) > 2000000 or jsonb_array_length(checks) > 5000
     or jsonb_path_exists(shown, 'strict $.* ? (@.type() != "object")') or jsonb_path_exists(shown, 'strict $.*.* ? (@.type() != "array")') then
    raise exception 'This round can’t be read, so nothing was published.' using errcode = 'check_violation'; end if;
  perform 1 from public.rounds x where x.association_id = aid and x.id = rid for update;                    -- one at a time
  if not found then raise exception 'This round was not published. It may be locked or read-only now, or your access has changed. Reload the page.' using errcode = 'P0001'; end if;
  select count(*) filter (where s.pid is null), count(*) filter (where s.pid is not null and not s.pu and not exists
           (select 1 from jsonb_to_recordset(checks) c(game text, day text, p text, key text) where c.game = w.game and c.day = w.day and c.p = w.p and right(c.key, 11) = ':' || w.day)
           or s.pid is not null and not exists (select 1 from public.memberships m where m.association_id = aid and m.pid = s.pid))
    into lost, unasked
    from (select g.id as game, d.day, a.place ->> 'p' as p from jsonb_each(shown) g(id, days) cross join lateral jsonb_each(g.days) d(day, places)
            cross join lateral jsonb_array_elements(d.places) a(place) where jsonb_typeof(a.place) = 'object') w
    left join lateral (select x.pid, bool_or(x.player_umpire) as pu from public.games g join public.appointments x on x.association_id = aid and x.game_id = g.id
                 where g.association_id = aid and g.round_id = rid and not g.removed and g.id = w.game and x.date::text = w.day and x.pid = w.p group by x.pid) s on true;
  if lost > 0 then return '{"changed": true}'; end if;
  if unasked > 0 then raise exception 'The umpires’ availability could not be checked, so nothing was published. Reload the page and try again.' using errcode = 'P0001'; end if;
  select jsonb_agg(distinct jsonb_build_object('game', a.game_id, 'day', a.date, 'p', a.pid)) into no
    from jsonb_to_recordset(checks) c(game text, day text, p text, key text)
    join public.games g on g.association_id = aid and g.round_id = rid and g.id = c.game
    join public.appointments a on a.association_id = aid and a.game_id = g.id and a.date::text = c.day and a.pid = c.p and not a.player_umpire
    join public.rounds r on r.association_id = aid and r.id = rid
    join public.memberships m on m.association_id = aid and m.pid = a.pid
    join public.availability v on v.association_id = aid and v.season_id = coalesce(r.data #>> '{season,id}', 'manual') and v.email = m.email
   where right(c.key, 11) = ':' || a.date and jsonb_typeof(shown #> array[a.game_id, a.date::text]) = 'array' and v.data #>> array['days', c.key] = 'no';
  if no is not null and agreed is distinct from md5(no::text) then return jsonb_build_object('unavailable', no, 'mark', md5(no::text)); end if;
  update public.rounds x set published = true, data = (coalesce(x.data, '{}') - 'publishChecked') || jsonb_build_object('publishedAlloc', shown, 'publishedAt', greatest(to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), x.data ->> 'changedAt'))
         || case when no is null then '{}'::jsonb else jsonb_build_object('publishChecked', jsonb_build_object('at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'places', jsonb_array_length(no))) end
   where x.association_id = aid and x.id = rid;
  if not found then raise exception 'This round was not published. Reload the page.' using errcode = 'P0001'; end if;
  return '{"published": true}';
end $$;
revoke execute on function publish_round(text, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function publish_round(text, text, jsonb, jsonb, text) to authenticated;
