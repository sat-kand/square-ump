-- What an admin may write is limited too (standards RC-1, RC-2), and imports take turns. Members' own writes have been limited since
-- 0037. Every limit is far above real use (the largest of each on staging, 26 December 2026, is beside it), looks only at what a save
-- changes, and never touches what is stored: a row already larger can still be read, and changed as long as it does not grow.
-- Run before the app that comes with it. Safe to run more than once.

-- As 0045, and: a row over its limit already may be saved again if it is no larger than before.
create or replace function limit_size() returns trigger language plpgsql set search_path = ''
as $$
declare v jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
begin
  if tg_argv[0] <> '' then v := v -> tg_argv[0]; o := o -> tg_argv[0]; end if;
  if v is distinct from o and octet_length(v::text) > tg_argv[1]::int and (o is null or octet_length(v::text) > octet_length(o::text)) then
    raise exception 'That is too much to save. Shorten or remove some text.' using errcode = 'check_violation';
  end if;
  return new;
end $$;

-- The whole row, in bytes of text. limit_row runs beside limit_size where a table already has that for one column.
do $$
declare t record;
begin
  for t in select * from (values
    ('association_settings', 100000),      --  8,558
    ('associations',         130000),      -- 10,103 of settings (100,000 at most, check_association)
    ('seasons',              500000),      -- 10,327: a calendar and when each date was first seen
    ('rounds',               500000),      --  2,489: what was published, for every game of the round
    ('games',                 10000),      --    300
    ('game_days',              4000),      --    200
    ('game_notes',            10000),      --    300
    ('groups',                 2000), ('grades', 2000), ('appointments', 2000), ('officers', 2000), ('report_reopens', 2000), ('round_reopens', 2000), ('meeting_attendance', 2000),
    ('meetings',              10000),      -- its texts have limits of their own (0018)
    ('memberships',           60000),      -- 50,000 of answers (0037)
    ('withdrawals',           25000),      -- 20,000 of data (0037)
    ('availability',         105000),      -- 100,000 of data (0037)
    ('match_reports',        105000),      -- 100,000 of data (0037)
    ('invite_details',        20000)) v(name, bytes) loop
    execute format('drop trigger if exists limit_row on public.%I', t.name);
    execute format('create trigger limit_row before insert or update on public.%I for each row execute function public.limit_size('''', %L)', t.name, t.bytes);
  end loop;
end $$;

-- How many of each an admin can add in a day. Counted in one small row for each person and kind, so a long import costs no more
-- at its end than at its start; that row also makes two saves of the same person wait for each other. Yesterday's go when they next add.
create table if not exists daily_adds (
  email text not null, association_id text not null references associations(id) on delete cascade, kind text not null, day date not null, n integer not null default 0,
  primary key (email, association_id, kind));
alter table daily_adds enable row level security;
alter table daily_adds force row level security;
revoke all on daily_adds from public, anon, authenticated;

create or replace function limit_adds() returns trigger language plpgsql security definer set search_path = ''
as $$
declare me text := public.jwt_email(); so_far integer;
begin
  if me = '' or public.is_platform_admin() then return new; end if;                 -- the nightly jobs and the owner's own work
  if tg_table_name = 'memberships' and to_jsonb(new) ->> 'email' = me then return new; end if;      -- joining: limit_own_changes
  insert into public.daily_adds as d (email, association_id, kind, day, n) values (me, new.association_id, tg_table_name, current_date, 1)
    on conflict (email, association_id, kind) do update set n = case when d.day = excluded.day then d.n + 1 else 1 end, day = excluded.day returning n into so_far;
  if so_far > tg_argv[0]::int then
    raise exception 'That is as many as one person can add in a day. Try again tomorrow, or write to support@squareump.com.au.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function limit_adds() from public, anon, authenticated;

-- After the row is in: a save of something already there ("insert or update") adds nothing and is not counted.
do $$
declare t record;
begin
  for t in select * from (values
    ('memberships', 15000),                -- three of the largest imports
    ('games',       20000),                --  891 in a day
    ('rounds',       5000), ('seasons', 200), ('groups', 500), ('grades', 2000), ('officers', 200), ('meetings', 1000)) v(name, most) loop
    execute format('drop trigger if exists limit_adds on public.%I', t.name);
    execute format('create trigger limit_adds after insert on public.%I for each row execute function public.limit_adds(%L)', t.name, t.most);
  end loop;
end $$;

-- One import at a time for each person. Asked before the first row is saved, so someone without the permission, or in a suspended
-- association, is told before anything is written. Renewed while it runs; a turn not renewed for three minutes has lapsed.
-- Every row an import saves is still checked by its own table's rules: this gives no right to anything.
create table if not exists import_turns (
  email text primary key, token text not null, seen_at timestamptz not null default now());
alter table import_turns enable row level security;
alter table import_turns force row level security;
revoke all on import_turns from public, anon, authenticated;

create or replace function import_turn(aid text, kind text, token text, done boolean default false) returns void language plpgsql security definer set search_path = ''
as $$
declare me text := public.jwt_email(); need text := case kind when 'members' then 'members' when 'availability' then 'availability' when 'fixtures' then 'allocate' end;
begin
  if me = '' or need is null or not public.officer_can(aid, need) then raise exception 'You don’t have the permission this import needs. A Full Admin can give it to you.' using errcode = '42501'; end if;
  if length(coalesce(token, '')) not between 8 and 60 then raise exception 'Start the import again.' using errcode = 'check_violation'; end if;
  if done then delete from public.import_turns i where i.email = me and i.token = import_turn.token; return; end if;
  if not public.assoc_open(aid) then raise exception 'This association is read-only, so nothing can be brought in.' using errcode = '42501'; end if;
  insert into public.import_turns as i (email, token, seen_at) values (me, import_turn.token, now())
    on conflict (email) do update set token = excluded.token, seen_at = now()
      where i.token = excluded.token or i.seen_at < now() - interval '3 minutes';
  if not found then raise exception 'Another import of yours is still running. Wait for it to finish, then try again.' using errcode = 'P0001', hint = 'import_running'; end if;
end $$;
revoke execute on function import_turn(text, text, text, boolean) from public, anon, authenticated;
grant execute on function import_turn(text, text, text, boolean) to authenticated;

-- Lists inside the settings, and how many games one request may save (the app sends 100).
create or replace function check_lists() returns trigger language plpgsql set search_path = ''
as $$
declare c record; v jsonb;
begin
  for c in select * from (values ('{groups}', 200), ('{bearers}', 100), ('{reportForm,questions}', 200), ('{joining,custom}', 200), ('{joining,bank}', 200), ('{membership,types}', 100)) x(path, most) loop
    v := new.config #> c.path::text[];
    if jsonb_typeof(v) = 'array' and jsonb_array_length(v) > c.most and (tg_op = 'INSERT' or jsonb_typeof(old.config #> c.path::text[]) is distinct from 'array'
         or jsonb_array_length(v) > jsonb_array_length(old.config #> c.path::text[])) then
      raise exception 'There are too many in this list (% at most). Remove some, then save again.', c.most using errcode = 'check_violation';
    end if;
  end loop;
  return new;
end $$;
revoke execute on function check_lists() from public, anon, authenticated;
drop trigger if exists check_lists on associations;
create trigger check_lists before insert or update of config on associations for each row execute function check_lists();

-- As 0052, with a limit on how much one request may hold.
create or replace function save_games(aid text, rid text, items jsonb) returns int language plpgsql set search_path = public as $$
declare it jsonb; gid text; was text; pub boolean; n int := 0;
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
