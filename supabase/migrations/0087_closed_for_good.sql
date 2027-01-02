-- An association is never deleted, a deleted account is out at once, and both leave one line without personal details (ASC-7, PRO-9, S8-11). Run it before 0088.
-- The app that is live works with it. Safe to run more than once. It deletes, closes and changes nobody: it only makes the ground ready.
--   1. `delete from associations` is always refused, also in a restored database, where the order of the links used to let it through.
--   2. 'closed' is a plan of its own. Only the closing of 0088 sets it, and nothing takes it off again.
--   3. lifecycle: one line for each deletion and closing. Random numbers and counts, no name and no address.
--   4. Someone whose account was deleted is nobody from that moment, though the pass on their phone is good for up to an hour more.
--   5. Old usage counts ("events") go after 13 months, and lose the account's number when the account is gone.

create table if not exists lifecycle (
  id bigint generated always as identity primary key, kind text not null check (kind in ('person', 'association')),
  target text,                                                              -- the association's id; of a person nothing that names them
  uid uuid, placeholder text, links jsonb not null default '[]',             -- the account's random number, what stands in place of the address, and their random number in each association
  state text not null default 'asked' check (state in ('asked', 'running', 'done', 'stopped')), steps jsonb not null default '{}', counts jsonb not null default '{}',
  tx text, asked_at timestamptz not null default now(), done_at timestamptz);
create index if not exists lifecycle_uid on lifecycle (uid) where uid is not null;
create unique index if not exists lifecycle_one_closing on lifecycle (target) where kind = 'association' and state in ('asked', 'running', 'done');
alter table lifecycle enable row level security; alter table lifecycle force row level security;
revoke all on lifecycle from public, anon, authenticated, service_role;

-- Whether this very transaction is a deletion or closing of 0088. The setting only says where to look: a line that is running, of this transaction, decides.
-- Nobody using the app can write one, and no line stays running: it ends with its transaction.
create or replace function lifecycle_running() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(current_setting('su.lifecycle', true), '') ~ '^[0-9]{1,18}$' and exists (select 1 from public.lifecycle l where l.id = nullif(current_setting('su.lifecycle', true), '')::bigint and l.state = 'running' and l.tx = pg_current_xact_id()::text) $$;
revoke execute on function lifecycle_running() from public, anon;
grant execute on function lifecycle_running() to authenticated;              -- guards that run as the caller ask it; it says nothing about anyone

-- ===== 1 and 2 =====
create or replace function keep_association() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'An association is never deleted: its games and reports are the record of what was umpired. Close it instead (docs/LEAVING.md).'; end $$;
revoke execute on function keep_association() from public, anon, authenticated, service_role;
drop trigger if exists keep_association on associations;
create trigger keep_association before delete on associations for each row execute function keep_association();
drop trigger if exists keep_associations on associations;
create trigger keep_associations before truncate on associations for each statement execute function keep_association();

alter table associations drop constraint if exists associations_plan_check;
alter table associations add constraint associations_plan_check check (plan in ('trial', 'active', 'suspended', 'closed'));
create or replace function guard_closed() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.plan = 'closed' or (tg_op = 'UPDATE' and old.plan = 'closed')) and not public.lifecycle_running() then
    raise exception 'Closing is for good, and has its own steps (docs/LEAVING.md). To stop an association for a while, suspend it.'; end if;
  return new;
end $$;
revoke execute on function guard_closed() from public, anon, service_role;
grant execute on function guard_closed() to authenticated;
drop trigger if exists guard_closed on associations;
create trigger guard_closed before insert or update on associations for each row execute function guard_closed();
-- Nobody runs a closed association, whoever adds them.
create or replace function no_admin_when_closed() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.associations a where a.id = new.association_id and a.plan = 'closed') then raise exception 'This association is closed for good.'; end if;
  return new;
end $$;
revoke execute on function no_admin_when_closed() from public, anon, authenticated, service_role;
drop trigger if exists no_admin_when_closed on officers;
create trigger no_admin_when_closed before insert or update on officers for each row execute function no_admin_when_closed();

-- What stands in place of a deleted person is a name on past games and nothing else: nobody using the app changes it, brings it back or signs in as it.
create or replace function keep_erased() returns trigger language plpgsql set search_path = '' as $$
begin
  if (case when tg_op = 'DELETE' then '' else new.email end) like '%@deleted.invalid' or (case when tg_op = 'INSERT' then '' else old.email end) like '%@deleted.invalid' then
    if public.jwt_email() <> '' then raise exception 'This account was deleted. Only the name stays, on the games and reports of that time.'; end if;
  end if;
  return coalesce(new, old);
end $$;
revoke execute on function keep_erased() from public, anon, service_role;
grant execute on function keep_erased() to authenticated;
drop trigger if exists keep_erased on memberships;
create trigger keep_erased before insert or update or delete on memberships for each row execute function keep_erased();
drop trigger if exists keep_erased on people;
create trigger keep_erased before insert or update or delete on people for each row execute function keep_erased();
drop trigger if exists keep_erased on officers;
create trigger keep_erased before insert or update or delete on officers for each row execute function keep_erased();

-- ===== 4 =====
-- Who is asking, from the pass. '' is nobody: a password session that does not count, and an account that was deleted.
-- In plpgsql, as every rule asks this and its plan is then kept: faster than before, though it looks in one table more.
create or replace function jwt_email() returns text language plpgsql stable security definer set search_path = '' as $$
declare j jsonb := auth.jwt(); e text := lower(coalesce(j ->> 'email', ''));
begin
  if e not like '%@thirdumpire.test' and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(j -> 'amr') = 'array' then j -> 'amr' else '[]'::jsonb end) m
       where coalesce(m ->> 'method', m #>> '{}') = 'password') then return ''; end if;
  if exists (select 1 from public.lifecycle l where l.uid = nullif(j ->> 'sub', '')::uuid) then return ''; end if;
  return e;
end $$;

-- ===== 3: the change history, and the guards that a deletion or closing has to pass =====
create or replace function write_audit() returns trigger language plpgsql security definer set search_path = '' as $$declare r jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end; o jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end; w jsonb := coalesce(r, o);
begin
  -- A deletion or closing writes one line of its own (lifecycle), so that what it takes away is not copied here once more.
  if coalesce(current_setting('su.lifecycle', true), '') <> '' and public.lifecycle_running() then return null; end if;
  -- (A member's save is still counted: limit_own_changes reads this, and their answers go to a table that is not copied here.)
  if tg_op = 'UPDATE' and o - 'updated_at' = r - 'updated_at' and (public.jwt_email() = '' or public.is_officer(w ->> 'association_id') or public.is_platform_admin()) then return null; end if;
  insert into public.audit_log (association_id, actor, table_name, action, row_key, old_row, new_row)
  values (coalesce(w ->> 'association_id', case when tg_table_name = 'associations' then w ->> 'id' end), public.audit_actor(), tg_table_name, tg_op,
    coalesce(w ->> 'id', w ->> 'pid', w ->> 'key', w ->> 'game_id', w ->> 'round_id', w ->> 'email'),
    case when tg_op = 'UPDATE' then public.audit_part(o, r) else o end, case when tg_op = 'UPDATE' then public.audit_part(r, o) else r end);
  return null;
end $$;
create or replace function audit_minutes() returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.meeting_minutes := case when tg_op = 'DELETE' then old else new end;
begin
  if public.lifecycle_running() then return null; end if;      -- nobody saved minutes: a deletion took an address off them
  insert into public.audit_log (association_id, actor, table_name, action, row_key, new_row)
    values (r.association_id, public.audit_actor(), 'meeting_minutes', tg_op, r.meeting_id, jsonb_build_object('version', r.version, 'published', r.published_at is not null));
  return null;
end $$;
create or replace function note_action(aid text, what text, about text, ref text, details jsonb default '{}', who text default null) returns void language plpgsql security definer set search_path = '' as $$declare me text := coalesce(who, public.audit_actor()); extra text;
begin
  if what not in ('DOWNLOAD', 'EMAIL', 'COPY', 'ACCESS', 'IMPORT', 'SYNC', 'CONNECT', 'DISCONNECT', 'ERASE', 'CLOSE') then raise exception 'Unknown kind of record: %', what; end if;
  select k into extra from jsonb_object_keys(details) k where k not in ('outcome', 'records', 'format', 'category', 'reason', 'token', 'started') limit 1;
  if extra is not null or octet_length(details::text) > 600 or length(coalesce(ref, '')) > 120 or details::text || coalesce(ref, '') ~ '[^\s"@]+@[^\s"@]+' then
    raise exception 'That can’t be recorded.' using errcode = 'check_violation'; end if;
  insert into public.audit_log (association_id, actor, table_name, action, row_key, new_row)
  values (aid, me, about, what, ref, jsonb_strip_nulls(details) || jsonb_build_object('role', case
    when me like '(%' then 'Oxley Tech' when who is null and public.is_platform_admin() and not public.is_officer(aid) then 'platform owner'
    when exists (select 1 from public.officers o where o.association_id = aid and o.email = me and o.perms is null) then 'Full Admin'
    when exists (select 1 from public.officers o where o.association_id = aid and o.email = me) then 'admin' else 'none' end));
end $$;
create or replace function guard_assoc_perms() returns trigger language plpgsql set search_path = 'public' as $$declare k text; need text;
begin
  if is_platform_admin() or is_full_officer(old.id) or lifecycle_running() then return new; end if;
  if new.name is distinct from old.name or new.notify_email is distinct from old.notify_email
     or new.week_start is distinct from old.week_start or new.playhq_org_id is distinct from old.playhq_org_id
     or new.timezone is distinct from old.timezone then
    raise exception 'Only a Full Admin can change the association''s settings';
  end if;
  -- When the membership year starts moves everyone's renewal, so it is not part of how people join (ASC-4, ASC-9).
  if coalesce(new.config #>> '{membership,yearStart}', '7') <> coalesce(old.config #>> '{membership,yearStart}', '7') then             -- 7: July, when it was never set
    raise exception 'Only a Full Admin can change when the membership year starts';
  end if;
  for k in select jsonb_object_keys(coalesce(old.config, '{}') || coalesce(new.config, '{}')) loop
    continue when (new.config -> k) is not distinct from (old.config -> k);
    -- Groups decide how rounds are built, so they belong to whoever allocates or looks after availability.
    -- A key not listed here is Full Admin only, so a new setting is closed until someone opens it.
    need := case
      when k = 'updatedAt' then null
      when k in ('groups', 'gradeGroups', 'gradeComps', 'groupChoices') then 'allocation'
      when k = 'availImport' then 'availability'
      when k in ('joining', 'membership', 'memberImport') then 'members'
      when k = 'reportForm' then 'reports'
      else 'full' end;
    if need = 'full'
       or (need = 'allocation' and not (officer_can(old.id, 'allocate') or officer_can(old.id, 'availability')))
       or (need not in ('full', 'allocation') and not officer_can(old.id, need)) then
      raise exception 'You do not have permission to change %', k;
    end if;
  end loop;
  return new;
end $$;
create or replace function guard_officers() returns trigger language plpgsql security definer set search_path = 'public' as $$begin
  if tg_op = 'DELETE' and lifecycle_running() then return old; end if;      -- a closing takes every admin; a deletion has looked for the only Full Admin before
  if tg_op = 'UPDATE' then
    if new.email <> old.email or new.association_id <> old.association_id then raise exception 'An admin''s email cannot be changed'; end if;
    if old.email = jwt_email() and new.perms is distinct from old.perms and not is_platform_admin() then
      raise exception 'You cannot change your own permissions';
    end if;
  end if;
  if old.perms is null and (tg_op = 'DELETE' or new.perms is not null)
     and not exists (select 1 from officers where association_id = old.association_id and email <> old.email and perms is null)
     and exists (select 1 from associations where id = old.association_id) then
    raise exception 'An association needs at least one Full Admin';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create or replace function guard_meeting_attendance() returns trigger language plpgsql set search_path = 'public' as $$begin
  if lifecycle_running() then return new; end if;              -- a deletion takes the address off published minutes, in a suspended association too
  if not assoc_open(new.association_id) then raise exception 'This association is read-only'; end if;
  -- A line stays with its meeting and its person, whoever changes it.
  if tg_op = 'UPDATE' and (new.association_id <> old.association_id or new.meeting_id <> old.meeting_id or new.email <> old.email) then
    raise exception 'An attendance line cannot be moved';
  end if;
  if officer_can(new.association_id, 'meetings') or current_setting('app.meeting_checkin', true) = '1' then return new; end if;
  if tg_op = 'INSERT' then
    if new.attended is not null or new.officer_status is not null then raise exception 'Attendance is recorded by checking in'; end if;
  else
    if new.attended is distinct from old.attended or new.officer_status is distinct from old.officer_status
       or new.email <> old.email or new.meeting_id <> old.meeting_id or new.association_id <> old.association_id then
      raise exception 'Attendance is recorded by checking in';
    end if;
  end if;
  if now() > (select closes from meeting_window(new.association_id, new.meeting_id)) then raise exception 'This meeting is over'; end if;
  return new;
end $$;
create or replace function my_past_associations() returns table (association_id text, name text, how text, until date) language sql stable security definer set search_path = '' as $$  with mine as (
    select y.association_id from public.membership_years y where y.email = public.jwt_email()
    union select e.association_id from public.membership_ends e where e.email = public.jwt_email()
    union select m.association_id from public.memberships m where m.email = public.jwt_email() and m.renewed_year is not null and m.invite is distinct from 'declined')
  select a.id, a.name, case when a.plan = 'closed' then 'closed' when coalesce(m.suspended, false) then 'suspended' when e.how is not null then e.how
      when m.renewed_year < public.membership_year_of(a.config) - 1 then 'lapsed' else 'ended' end, case when not coalesce(m.suspended, false) then e.until end
    from mine join public.associations a on a.id = mine.association_id
    left join public.memberships m on m.association_id = a.id and m.email = public.jwt_email()
    left join lateral (select x.how, x.until from public.membership_ends x where x.association_id = a.id and x.email = public.jwt_email() and x.how <> 'suspended'
                        and x.until > date '1900-01-01' and x.year >= coalesce(m.renewed_year, 0) order by x.year desc limit 1) e on true
   where public.jwt_email() <> '' and (a.plan = 'closed' or m.email is null or not public.on_members_list(m) or coalesce(m.suspended, false))
   order by a.name $$;

-- ===== 5 =====
-- Each night: usage counts older than 13 months, the number of an account that is gone, and the account numbers of deletions that no pass and no backup can still hold.
create or replace function tidy_old_records() returns bigint language plpgsql security definer set search_path = '' as $$
declare total bigint := 0; n bigint;
begin
  loop
    delete from public.events where id in (select id from public.events where at < now() - interval '13 months' order by at limit 5000);
    get diagnostics n = row_count; total := total + n; exit when n < 5000;
  end loop;
  if exists (select 1 from auth.users) then update public.events v set who = null where v.who is not null and not exists (select 1 from auth.users u where u.id = v.who); end if;      -- an account that is gone leaves no number behind
  update public.lifecycle set uid = null where uid is not null and done_at < now() - interval '40 days';
  return total;
end $$;
revoke execute on function tidy_old_records() from public, anon, authenticated, service_role;
select cron.schedule('tidy-old-records', '47 16 * * *', $$select public.tidy_old_records()$$);
