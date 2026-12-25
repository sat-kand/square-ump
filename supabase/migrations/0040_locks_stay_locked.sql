-- Low findings F34, F36, F37, F38, F48 and the rest of F58: a past round and an overdue match report stay locked when
-- the dates they were worked out from are changed. Safe to run more than once.
--
-- A lock is worked out from game dates, which an Allocate admin may change. So before such an admin first touches a
-- round or game that is already past its lock, the last day it had is written down, and the lock goes on being worked
-- out from that day whatever the dates later say. A Full Admin can still open it for 24 hours.
create table if not exists round_locked (
  association_id text not null references associations(id) on delete cascade,
  round_id       text not null,
  day            date not null,
  primary key (association_id, round_id)
);
create table if not exists report_locked (
  association_id text not null references associations(id) on delete cascade,
  game_id        text not null,
  day            date not null,
  primary key (association_id, game_id)
);
-- A record goes when its round or game is really deleted, so a later one with the same id starts clean.
delete from round_locked l where not exists (select 1 from rounds r where r.association_id = l.association_id and r.id = l.round_id);
delete from report_locked l where not exists (select 1 from games g where g.association_id = l.association_id and g.id = l.game_id);
alter table round_locked drop constraint if exists round_locked_round;
alter table round_locked add constraint round_locked_round foreign key (association_id, round_id) references rounds (association_id, id) on delete cascade;
alter table report_locked drop constraint if exists report_locked_game;
alter table report_locked add constraint report_locked_game foreign key (association_id, game_id) references games (association_id, id) on delete cascade;
alter table round_locked enable row level security;
alter table report_locked enable row level security;
revoke all on round_locked, report_locked from anon, authenticated;
grant all on round_locked, report_locked to service_role;

-- A round's last day as the dates stand now: its games', else its own end date.
create or replace function round_last_day(aid text, rid text) returns date language sql stable security definer set search_path = public
as $$
  select coalesce((select max(d.date) from game_days d join games g on g.association_id = d.association_id and g.id = d.game_id
                   where g.association_id = aid and g.round_id = rid),
                  (select end_date from rounds where association_id = aid and id = rid))
$$;
revoke execute on function round_last_day(text, text) from public, anon, authenticated;

create or replace function round_editable(aid text, rid text) returns boolean language sql stable security definer set search_path = public
as $$
  with last as (
    select coalesce((select day from round_locked where association_id = aid and round_id = rid), round_last_day(aid, rid)) as day),
  tz as (select coalesce(nullif(config ->> 'timezone', ''), nullif(timezone, ''), 'Australia/Sydney') as zone from associations where id = aid)
  select exists (select 1 from round_reopens where association_id = aid and round_id = rid and until > now())
      or exists (select 1 from last, tz where last.day is null or (now() at time zone tz.zone)::date <= last.day + 7)
$$;

create or replace function report_editable(aid text, gid text, p text) returns boolean language sql stable security definer set search_path = public
as $$
  with a as (select config from associations where id = aid),
  d as (select case jsonb_typeof(config #> '{reportForm,dueDays}') when 'null' then null when 'number' then (config #>> '{reportForm,dueDays}')::numeric::int else 2 end as days,
                coalesce(nullif(config ->> 'timezone', ''), 'Australia/Sydney') as tz from a),
  g as (select coalesce((select day from report_locked where association_id = aid and game_id = gid),
                        (select max(date) from game_days where association_id = aid and game_id = gid)) as last)
  select exists (select 1 from report_reopens where association_id = aid and game_id = gid and pid = p and until > now())
      or exists (select 1 from d where days is null)
      or exists (select 1 from d, g where g.last is not null and (now() at time zone d.tz)::date <= g.last + d.days)
$$;

-- Writes down the last day of a round and a game that are past their lock. Each is looked at once in a transaction,
-- before its first change: half way through a save (old days gone, new ones not in yet) the dates mean nothing.
create or replace function keep_locks(aid text, rid text, gid text) returns void language plpgsql security definer set search_path = public as $$
declare seen text := coalesce(current_setting('squareump.seen', true), ''); key text; zone text; due text; days int; last date;
begin
  if not (is_officer(aid) or is_platform_admin()) then return; end if;
  select coalesce(nullif(config ->> 'timezone', ''), nullif(timezone, ''), 'Australia/Sydney'), jsonb_typeof(config #> '{reportForm,dueDays}'),
         case when jsonb_typeof(config #> '{reportForm,dueDays}') = 'number' then (config #>> '{reportForm,dueDays}')::numeric::int else 2 end
    into zone, due, days from associations where id = aid;
  if rid is not null then
    key := format('|r %s %s|', aid, rid);
    if position(key in seen) = 0 then
      seen := seen || key;
      last := round_last_day(aid, rid);
      if (now() at time zone zone)::date > last + 7 then
        insert into round_locked values (aid, rid, last) on conflict do nothing;
      end if;
    end if;
  end if;
  if gid is not null then
    key := format('|g %s %s|', aid, gid);
    if position(key in seen) = 0 then
      seen := seen || key;
      select max(date) into last from game_days where association_id = aid and game_id = gid;
      if due is distinct from 'null' and (now() at time zone zone)::date > last + days then
        insert into report_locked values (aid, gid, last) on conflict do nothing;
      end if;
    end if;
  end if;
  perform set_config('squareump.seen', seen, true);
end $$;
revoke execute on function keep_locks(text, text, text) from public, anon;
grant execute on function keep_locks(text, text, text) to authenticated;

-- An admin's change to a locked round's umpires is refused, for the game a line leaves as well as the one it goes to.
create or replace function guard_round_lock() returns trigger language plpgsql set search_path = public as $$
declare aid text; gid text; rid text;
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 or is_platform_admin() then return coalesce(new, old); end if;
  for aid, gid in select old.association_id, old.game_id where tg_op <> 'INSERT'
                  union select new.association_id, new.game_id where tg_op <> 'DELETE' loop
    select round_id into rid from games where association_id = aid and id = gid;
    if rid is not null and not round_editable(aid, rid) then
      raise exception 'This round is locked: allocations can be changed for a week after its last game. A Full Admin can open it for 24 hours.'
        using errcode = 'P0001', hint = 'round_locked';
    end if;
  end loop;
  return coalesce(new, old);
end $$;

create or replace function guard_locked_games() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 or is_platform_admin() then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then perform keep_locks(new.association_id, new.round_id, new.id); return new; end if;
  perform keep_locks(old.association_id, old.round_id, old.id);
  if old.round_id is not null and not round_editable(old.association_id, old.round_id) then
    if tg_op = 'DELETE' then raise exception 'This round is locked, so its games stay.' using errcode = 'P0001', hint = 'round_locked'; end if;
    new.round_id := old.round_id;                                       -- a game does not leave a locked round
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists locked_games on games;
create trigger locked_games before insert or update or delete on games for each row execute function guard_locked_games();

create or replace function keep_day_locks() returns trigger language plpgsql set search_path = public as $$
declare aid text; gid text;
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 or is_platform_admin() then return coalesce(new, old); end if;
  for aid, gid in select old.association_id, old.game_id where tg_op <> 'INSERT'
                  union select new.association_id, new.game_id where tg_op <> 'DELETE' loop
    perform keep_locks(aid, (select round_id from games where association_id = aid and id = gid), gid);
  end loop;
  return coalesce(new, old);
end $$;
drop trigger if exists locked_days on game_days;
create trigger locked_days before insert or update or delete on game_days for each row execute function keep_day_locks();

create or replace function guard_locked_rounds() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 or is_platform_admin() then return coalesce(new, old); end if;
  perform keep_locks(old.association_id, old.id, null);
  if tg_op = 'DELETE' and not round_editable(old.association_id, old.id) then
    raise exception 'This round is locked, so it stays.' using errcode = 'P0001', hint = 'round_locked';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists locked_rounds on rounds;
create trigger locked_rounds before update or delete on rounds for each row execute function guard_locked_rounds();

-- F36: when a report was sent and changed, which day and round it is for and how its questions are worded are the
-- database's to say, not the sender's.
create or replace function stamp_report() returns trigger language plpgsql security definer set search_path = public as $$
declare asked jsonb;
begin
  if jwt_email() = '' then return new; end if;
  new.updated_at := now();
  new.submitted_at := case when tg_op = 'UPDATE' then old.submitted_at else now() end;
  new.round_id := (select round_id from games where association_id = new.association_id and id = new.game_id);
  new.game_date := (select max(date) from game_days where association_id = new.association_id and game_id = new.game_id);
  select config #> '{reportForm,questions}' into asked from associations where id = new.association_id;
  if jsonb_typeof(asked) = 'array' and jsonb_array_length(asked) > 0 and jsonb_typeof(new.data -> 'questions') = 'array' then
    new.data := jsonb_set(new.data, '{questions}', coalesce(
      (select jsonb_agg(a.q order by s.n) from jsonb_array_elements(new.data -> 'questions') with ordinality s(q, n)
         join jsonb_array_elements(asked) a(q) on a.q ->> 'id' = s.q ->> 'id'), '[]'));
  end if;
  return new;
end $$;
drop trigger if exists stamp_report on match_reports;
create trigger stamp_report before insert or update on match_reports for each row execute function stamp_report();
