-- Past allocations lock a week after the round's last day. A Full Admin can open a round again for 24 hours (as a
-- match report can be). Safe to run more than once. The last day is the latest day of the round's games, else the
-- round's own end date, counted in the association's time zone (Australia/Sydney for one that has not set it).

create table if not exists round_reopens (
  association_id text not null references associations(id) on delete cascade,
  round_id       text not null,
  until          timestamptz not null,                    -- editing is open until then
  by_email       text,
  created_at     timestamptz not null default now(),
  primary key (association_id, round_id)
);
alter table round_reopens enable row level security;

create or replace function round_editable(aid text, rid text) returns boolean language sql stable security definer set search_path = public
as $$
  with last as (
    select coalesce((select max(d.date) from game_days d join games g on g.association_id = d.association_id and g.id = d.game_id
                     where g.association_id = aid and g.round_id = rid),
                    (select end_date from rounds where association_id = aid and id = rid)) as day),
  tz as (select coalesce(nullif(config ->> 'timezone', ''), nullif(timezone, ''), 'Australia/Sydney') as zone from associations where id = aid)
  select exists (select 1 from round_reopens where association_id = aid and round_id = rid and until > now())
      or exists (select 1 from last, tz where last.day is null or (now() at time zone tz.zone)::date <= last.day + 7)
$$;
revoke execute on function round_editable(text, text) from public, anon;
grant execute on function round_editable(text, text) to authenticated;

drop policy if exists rr2_read on round_reopens;
drop policy if exists rr2_ins on round_reopens;
drop policy if exists rr2_upd on round_reopens;
drop policy if exists rr2_del on round_reopens;
create policy rr2_read on round_reopens for select to authenticated using (is_officer(association_id));
create policy rr2_ins on round_reopens for insert to authenticated with check ((is_full_officer(association_id) or is_platform_admin()) and assoc_open(association_id) and until <= now() + interval '25 hours');
create policy rr2_upd on round_reopens for update to authenticated using ((is_full_officer(association_id) or is_platform_admin()) and assoc_open(association_id))
  with check ((is_full_officer(association_id) or is_platform_admin()) and until <= now() + interval '25 hours');
create policy rr2_del on round_reopens for delete to authenticated using ((is_full_officer(association_id) or is_platform_admin()) and assoc_open(association_id));
grant select, insert, update, delete on round_reopens to authenticated;
grant all on round_reopens to service_role;
drop trigger if exists audit_round_reopens on round_reopens;
create trigger audit_round_reopens after insert or update or delete on round_reopens for each row execute function write_audit();

-- An admin's change to a locked round's umpires is refused. The database's own work (an umpire pulling out, the platform
-- owner, an association being deleted) is not an admin's change, so it goes through.
create or replace function guard_round_lock() returns trigger language plpgsql set search_path = public as $$
declare r record; rid text;
begin
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 or is_platform_admin() then return coalesce(new, old); end if;
  r := coalesce(new, old);
  select round_id into rid from games where association_id = r.association_id and id = r.game_id;
  if rid is not null and not round_editable(r.association_id, rid) then
    raise exception 'This round is locked: allocations can be changed for a week after its last game. A Full Admin can open it for 24 hours.'
      using errcode = 'P0001', hint = 'round_locked';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists round_lock on appointments;
create trigger round_lock before insert or update or delete on appointments for each row execute function guard_round_lock();
