-- PlayHQ: one place that says who may ask for what, how often, and one update of an association's fixtures at a time (R-4, R-6,
-- standards EX-1, RC-7). The Edge Function asks ask_playhq as the person signed in before it does anything, and nothing
-- else decides. Also: an update of the fixtures no longer writes umpires at all, so it can't undo what an admin just allocated.
-- Run before the Edge Function and the app that come with it. Safe to run more than once.

-- Is a feature on for this association? Its own switch, else the default; unknown is off. For the server's own functions.
create or replace function assoc_feature(aid text, feature text) returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select enabled from public.association_flags where association_id = aid and key = feature),
                       (select enabled_by_default from public.feature_flags where key = feature), false) $$;
revoke execute on function assoc_feature(text, text) from public, anon, authenticated;

-- What Settings shows of a connection: the server could not read it (0021 gave it no right to the table), so a connected association
-- was shown as not connected. Not secret_id: the key itself is only ever read through playhq_link_get.
grant select (association_id, org_end, key_end, added_by, added_at) on playhq_links to service_role;

-- How often PlayHQ may be asked. The owner changes a number in the SQL editor, with no release:
--   update playhq_limits set assoc_day = 300 where kind = 'games';
--   look: the seasons, and the grades of one (2 to 4 calls to PlayHQ)      games: every game of a season (about 40 calls)
--   connect: trying a key someone typed
create table if not exists playhq_limits (
  kind text primary key, person_day integer not null check (person_day > 0), assoc_day integer not null check (assoc_day > 0),
  burst integer not null check (burst > 0), burst_minutes integer not null check (burst_minutes between 1 and 1440));
alter table playhq_limits enable row level security;
alter table playhq_limits force row level security;
revoke all on playhq_limits from public, anon, authenticated;
-- An association updates by itself twice a day; an admin may pull to refresh every 2 minutes, and each update asks for games once.
insert into playhq_limits (kind, person_day, assoc_day, burst, burst_minutes) values
  ('look', 300, 600, 60, 10), ('games', 100, 200, 12, 10), ('connect', 20, 30, 10, 10) on conflict (kind) do nothing;

-- One small row for each person and kind, and one (email '') for the whole association. Never another association's.
create table if not exists playhq_use (
  association_id text not null references associations(id) on delete cascade, email text not null, kind text not null,
  day date not null, n integer not null, since timestamptz not null, lately integer not null,
  primary key (association_id, email, kind));
alter table playhq_use enable row level security;
alter table playhq_use force row level security;
revoke all on playhq_use from public, anon, authenticated;

-- Who is updating an association's fixtures now. Not renewed for three minutes: lapsed.
create table if not exists playhq_turns (
  association_id text primary key references associations(id) on delete cascade, email text not null, token text not null, seen_at timestamptz not null default now());
alter table playhq_turns enable row level security;
alter table playhq_turns force row level security;
revoke all on playhq_turns from public, anon, authenticated;

-- May the person signed in do this for this association, now? Says nothing if so; otherwise refuses in a sentence, with a hint
-- that starts with playhq_. what: status | connect | remove | look | games, asked by the Edge Function; turn | done, by the app:
-- an update takes the turn, renews it while it runs, and gives it back.
create or replace function ask_playhq(aid text, what text, token text default null) returns void language plpgsql security definer set search_path = ''
as $$
declare me text := public.jwt_email(); lim public.playhq_limits; whose text; u public.playhq_use;
begin
  if me = '' then raise exception 'Sign in first.' using errcode = '42501', hint = 'playhq_signin'; end if;
  if what is null or what not in ('status', 'connect', 'remove', 'look', 'games', 'turn', 'done') then raise exception 'Unknown request.' using errcode = '42501', hint = 'playhq_unknown'; end if;
  if not public.is_officer(aid) then raise exception 'Only an admin of this association can do that.' using errcode = '42501', hint = 'playhq_permission'; end if;
  if what in ('connect', 'remove') and not public.is_full_officer(aid) then
    raise exception 'Only a Full Admin can change how fixtures come in.' using errcode = '42501', hint = 'playhq_permission'; end if;
  if what in ('look', 'games', 'turn', 'done') and not public.officer_can(aid, 'allocate') then
    raise exception 'Bringing in fixtures needs the Allocate permission.' using errcode = '42501', hint = 'playhq_permission'; end if;
  if what in ('status', 'remove') then return; end if;                                -- removing a key is always possible (PHQ-2)
  if what = 'done' then delete from public.playhq_turns t where t.association_id = aid and t.email = me and t.token = ask_playhq.token; return; end if;
  if not public.assoc_open(aid) then raise exception 'This association is read-only.' using errcode = '42501', hint = 'playhq_closed'; end if;
  if not public.assoc_feature(aid, 'playhq') then raise exception 'PlayHQ isn’t switched on for this association.' using errcode = '42501', hint = 'playhq_off'; end if;

  if what = 'turn' then
    if length(coalesce(token, '')) not between 8 and 60 then raise exception 'Start the update again.' using errcode = 'check_violation', hint = 'playhq_unknown'; end if;
    insert into public.playhq_turns as t (association_id, email, token, seen_at) values (aid, me, ask_playhq.token, now())
      on conflict (association_id) do update set email = excluded.email, token = excluded.token, seen_at = now()
        where (t.token = excluded.token and t.email = excluded.email) or t.seen_at < now() - interval '3 minutes';
    if not found then raise exception 'The fixtures are being updated already. Try again in a minute.' using errcode = 'P0001', hint = 'playhq_running'; end if;
    return;
  end if;
  if what = 'games' and exists (select 1 from public.playhq_turns t where t.association_id = aid and t.seen_at >= now() - interval '3 minutes'
                                  and (t.token is distinct from ask_playhq.token or t.email <> me)) then
    raise exception 'The fixtures are being updated already. Try again in a minute.' using errcode = 'P0001', hint = 'playhq_running'; end if;

  select * into lim from public.playhq_limits l where l.kind = what;
  if not found then raise exception 'PlayHQ can’t be used just now.' using errcode = '42501', hint = 'playhq_limit'; end if;
  foreach whose in array array['', me] loop                                           -- the association first, always, so two people never wait for each other in a circle
    insert into public.playhq_use as p (association_id, email, kind, day, n, since, lately) values (aid, whose, what, current_date, 1, now(), 1)
      on conflict (association_id, email, kind) do update set
        n = case when p.day = excluded.day then p.n + 1 else 1 end, day = excluded.day,
        lately = case when p.since > now() - make_interval(mins => lim.burst_minutes) then p.lately + 1 else 1 end,
        since = case when p.since > now() - make_interval(mins => lim.burst_minutes) then p.since else now() end
      returning * into u;
    if u.n > (case when whose = '' then lim.assoc_day else lim.person_day end) then
      raise exception 'PlayHQ has been asked as often as it can be today. Try again tomorrow. The games already here are not affected.' using errcode = 'P0001', hint = 'playhq_limit'; end if;
    if whose = '' and u.lately > lim.burst then
      raise exception 'PlayHQ has been asked many times in a few minutes. Try again in % minutes. The games already here are not affected.', lim.burst_minutes using errcode = 'P0001', hint = 'playhq_limit'; end if;
  end loop;
end $$;
revoke execute on function ask_playhq(text, text, text) from public, anon, authenticated;
grant execute on function ask_playhq(text, text, text) to authenticated;

-- As 0059, and: an item with "keep": true, for a game already in this round, changes only the fixture (teams, days, ground, status).
-- Its umpires, how many it needs and its other details stay as they are at that moment, whoever changed them meanwhile.
create or replace function save_games(aid text, rid text, items jsonb) returns int language plpgsql set search_path = public as $$
declare it jsonb; gid text; was text; pub boolean; mine boolean; n int := 0;
begin
  select published into pub from rounds where association_id = aid and id = rid;
  if pub is null then raise exception 'Round % not found', rid; end if;
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) > 500 then raise exception 'Too many games in one go.' using errcode = 'check_violation'; end if;
  if exists (select 1 from jsonb_array_elements(items) i where jsonb_array_length(case when jsonb_typeof(i -> 'days') = 'array' then i -> 'days' else '[]' end) > 31
                or jsonb_array_length(case when jsonb_typeof(i -> 'appts') = 'array' then i -> 'appts' else '[]' end) > 200) then
    raise exception 'One of these games has too many days or umpires.' using errcode = 'check_violation';
  end if;
  for it in select * from jsonb_array_elements(items) loop
    gid := it #>> '{game,id}';
    select round_id into was from games where association_id = aid and id = gid;
    if was <> rid then
      perform keep_locks(aid, was, null);
      continue when round_shut(aid, was) and not take_postponed(aid, gid, rid, it -> 'days');
    end if;
    mine := it -> 'keep' = 'true' and was is not distinct from rid;                  -- only the fixture changes
    insert into games (association_id, id, round_id, grade, comp, round_name, format, home_name, away_name, status, slots, removed, playhq_game_id, last_synced_at, extra)
    values (aid, gid, rid, it #>> '{game,grade}', it #>> '{game,comp}', it #>> '{game,round_name}', it #>> '{game,format}',
            it #>> '{game,home_name}', it #>> '{game,away_name}', it #>> '{game,status}', coalesce((it #>> '{game,slots}')::int, 0),
            coalesce((it #>> '{game,removed}')::boolean, false), nullif(it #>> '{game,playhq_game_id}', ''),
            nullif(it #>> '{game,last_synced_at}', '')::timestamptz, coalesce(it #> '{game,extra}', '{}'::jsonb))
    on conflict (association_id, id) do update set
      round_id = excluded.round_id, grade = excluded.grade, comp = excluded.comp, round_name = excluded.round_name,
      format = excluded.format, home_name = excluded.home_name, away_name = excluded.away_name, status = excluded.status,
      slots = case when mine then games.slots else excluded.slots end, removed = excluded.removed, playhq_game_id = excluded.playhq_game_id,
      last_synced_at = excluded.last_synced_at, extra = case when mine then games.extra || excluded.extra else excluded.extra end;

    delete from game_days where association_id = aid and game_id = gid;
    insert into game_days (association_id, game_id, day_no, date, start_time, ground, address, lat, lng)
    select aid, gid, (d ->> 'day_no')::int, (d ->> 'date')::date, d ->> 'start_time', d ->> 'ground', d ->> 'address',
           (d ->> 'lat')::double precision, (d ->> 'lng')::double precision
      from jsonb_array_elements(coalesce(it -> 'days', '[]'::jsonb)) d;

    n := n + 1;
    continue when mine;
    delete from appointments where association_id = aid and game_id = gid;
    insert into appointments (association_id, game_id, date, slot_index, pid, name, player_umpire, status)
    select aid, gid, (a ->> 'date')::date, (a ->> 'slot_index')::int, a ->> 'pid', a ->> 'name',
           coalesce((a ->> 'player_umpire')::boolean, false), case when pub then 'published' else 'draft' end
      from jsonb_array_elements(coalesce(it -> 'appts', '[]'::jsonb)) a;
  end loop;
  return n;
end $$;
