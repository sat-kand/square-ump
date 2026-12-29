-- Batch 5: one way to record an action, Oxley Tech's own access, downloads, and a change history that holds only changes
-- (docs/security/AUDIT-LOGGING.md; R-8; matrix EXP-2, PLT-2, AUD-1, AUD-2). Everything stays in audit_log, with its one retention.
-- Run before the app that comes with it. Safe to run more than once.

-- ===== Who did it, when nobody is signed in =====
-- A person is their sign-in's address, set by the database. Without one: the SQL editor, a nightly job, or the PlayHQ function.
create or replace function audit_actor() returns text language sql stable set search_path = ''
as $$ select case when public.jwt_email() <> '' then public.jwt_email()
  when current_setting('request.jwt.claims', true) like '%"service_role"%' then '(server)'
  when current_setting('application_name', true) ilike '%cron%' then '(nightly job)'
  when session_user in ('postgres', 'supabase_admin') then '(SQL editor)' else '(server)' end $$;
revoke execute on function audit_actor() from public, anon, authenticated;

-- ===== The change history: only what changed =====
-- Of one side of a change: the parts that differ from the other, and what says which row it is. A setting inside a setting likewise.
create or replace function audit_part(mine jsonb, theirs jsonb) returns jsonb language sql immutable set search_path = ''
as $$ select coalesce(jsonb_object_agg(e.k, case when jsonb_typeof(e.v) = 'object' and jsonb_typeof(theirs -> e.k) = 'object'
             then (select coalesce(jsonb_object_agg(i.k, i.v), '{}'::jsonb) from jsonb_each(e.v) i(k, v) where i.v is distinct from theirs -> e.k -> i.k) else e.v end), '{}'::jsonb)
        from jsonb_each(mine) e(k, v)
       where e.k <> 'updated_at' and (e.v is distinct from theirs -> e.k
          or e.k in ('id', 'association_id', 'email', 'pid', 'game_id', 'round_id', 'meeting_id', 'date', 'slot_index', 'day_no', 'key')) $$;
revoke execute on function audit_part(jsonb, jsonb) from public, anon, authenticated;

-- As 0003, and: a save that changed nothing is not a change; an update keeps only what changed, before and after (what was added or
-- removed is still kept whole); and a row without an id of its own says which it is.
create or replace function write_audit() returns trigger language plpgsql security definer set search_path = ''
as $$
declare r jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end; o jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end; w jsonb := coalesce(r, o);
begin
  -- (A member's save is still counted: limit_own_changes reads this, and their answers go to a table that is not copied here.)
  if tg_op = 'UPDATE' and o - 'updated_at' = r - 'updated_at' and (public.jwt_email() = '' or public.is_officer(w ->> 'association_id') or public.is_platform_admin()) then return null; end if;
  insert into public.audit_log (association_id, actor, table_name, action, row_key, old_row, new_row)
  values (coalesce(w ->> 'association_id', case when tg_table_name = 'associations' then w ->> 'id' end), public.audit_actor(), tg_table_name, tg_op,
    coalesce(w ->> 'id', w ->> 'pid', w ->> 'key', w ->> 'game_id', w ->> 'round_id', w ->> 'email'),
    case when tg_op = 'UPDATE' then public.audit_part(o, r) else o end, case when tg_op = 'UPDATE' then public.audit_part(r, o) else r end);
  return null;
end $$;
revoke execute on function write_audit() from public, anon, authenticated;

-- What only the platform owner changes was not in it: features, for one association and for all, and who the platform owner is.
do $$ declare t text; begin
  foreach t in array array['association_flags', 'feature_flags', 'platform_admins', 'playhq_limits', 'seasons', 'groups'] loop
    execute format('drop trigger if exists audit_%1$s on public.%1$I', t);
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I for each row execute function public.write_audit()', t);
  end loop;
end $$;

-- ===== One way to record an action that changes no row =====
-- Only the functions below call it; nobody signed in can. Who, their role now, when and which association are the database's own.
-- details: only these, all short. Never what was downloaded, nor anyone's details: an address is refused.
create or replace function note_action(aid text, what text, about text, ref text, details jsonb default '{}', who text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare me text := coalesce(who, public.audit_actor()); extra text;
begin
  if what not in ('DOWNLOAD', 'ACCESS', 'IMPORT', 'SYNC', 'CONNECT', 'DISCONNECT') then raise exception 'Unknown kind of record: %', what; end if;
  select k into extra from jsonb_object_keys(details) k where k not in ('outcome', 'records', 'format', 'category', 'reason', 'token', 'started') limit 1;
  if extra is not null or octet_length(details::text) > 600 or length(coalesce(ref, '')) > 120 or details::text || coalesce(ref, '') ~ '[^\s"@]+@[^\s"@]+' then
    raise exception 'That can’t be recorded.' using errcode = 'check_violation'; end if;
  insert into public.audit_log (association_id, actor, table_name, action, row_key, new_row)
  values (aid, me, about, what, ref, jsonb_strip_nulls(details) || jsonb_build_object('role', case
    when me like '(%' then 'Oxley Tech' when who is null and public.is_platform_admin() and not public.is_officer(aid) then 'platform owner'
    when exists (select 1 from public.officers o where o.association_id = aid and o.email = me and o.perms is null) then 'Full Admin'
    when exists (select 1 from public.officers o where o.association_id = aid and o.email = me) then 'admin' else 'none' end));
end $$;
revoke execute on function note_action(text, text, text, text, jsonb, text) from public, anon, authenticated;

-- ===== EXP-2: downloads =====
-- Asked before the file is made, and it says yes by not refusing: what is recorded is that the list was handed over to be downloaded.
-- Whether the file was then saved, the browser can't tell us, so nothing claims it. Asked again with the same token (the same press
-- of the button): one record. how_many is what the page said it was about to write.
create or replace function record_export(aid text, list text, ref text, how_many integer, format text, token text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare me text := public.jwt_email();
begin
  if me = '' or not coalesce(case list when 'members' then public.is_full_officer(aid) when 'attendance' then public.officer_can(aid, 'meetings') when 'allocations' then public.officer_can(aid, 'allocate') end, false) then
    raise exception 'You don’t have the permission to download this. A Full Admin can give it to you.' using errcode = '42501'; end if;
  if (list = 'members' and length(coalesce(ref, '')) not between 1 and 100)
     or (list = 'attendance' and not exists (select 1 from public.meetings m where m.association_id = aid and m.id = ref))
     or (list = 'allocations' and not exists (select 1 from public.rounds r where r.association_id = aid and r.id = ref)) then raise exception 'Which list?' using errcode = 'check_violation'; end if;
  if coalesce(how_many, -1) not between 0 and 100000 or format is null or format not in ('csv', 'pdf') or length(token) not between 8 and 60 then raise exception 'That can’t be recorded.' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtext('export:' || me));
  if token is not null and exists (select 1 from public.audit_log l where l.association_id = aid and l.at > now() - interval '1 hour' and l.action = 'DOWNLOAD' and l.actor = me and l.new_row ->> 'token' = record_export.token) then return; end if;
  if (select count(*) from public.audit_log l where l.association_id = aid and l.actor = me and l.action = 'DOWNLOAD' and l.at > now() - interval '24 hours') >= 200 then
    raise exception 'Too many downloads today. Try again tomorrow.' using errcode = 'check_violation'; end if;
  perform public.note_action(aid, 'DOWNLOAD', case list when 'members' then 'memberships' when 'attendance' then 'meetings' else 'rounds' end, ref,
    jsonb_build_object('outcome', 'allowed', 'records', how_many, 'format', format, 'token', token));
end $$;
revoke execute on function record_export(text, text, text, integer, text, text) from public, anon, authenticated;
grant execute on function record_export(text, text, text, integer, text, text) to authenticated;
-- The app that is live until the merge asks this one.
create or replace function record_download(aid text, list text, people integer) returns void language sql security definer set search_path = ''
as $$ select public.record_export(aid, 'members', list, people, 'csv') $$;

-- ===== PLT-2: Oxley Tech looks at an association's data =====
-- Said before looking, with why: for an hour, and only then, the platform owner's own sign-in can read that association's settings.
-- In the SQL editor nothing can make us ask it, so there it is a rule we keep (AUDIT-LOGGING.md, section 5):
--   select owner_access('pdca', 'support', 'Ticket 12');
create or replace function owner_access(aid text, category text, reason text) returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare me text := public.audit_actor(); said text := btrim(coalesce(reason, '')); since timestamptz;
begin
  if not (public.is_platform_admin() or (me = '(SQL editor)' and coalesce(current_setting('request.jwt.claims', true), '') = '')) then raise exception 'Only Oxley Tech can do that.' using errcode = '42501'; end if;
  if not exists (select 1 from public.associations a where a.id = aid) then raise exception 'There is no such association.' using errcode = 'check_violation'; end if;
  if category is null or category not in ('support', 'security', 'law') then raise exception 'Say what it is for: support, security or law.' using errcode = 'check_violation'; end if;
  if length(said) not between 3 and 200 then raise exception 'Say why, in 3 to 200 letters: a ticket number is best.' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtext('access:' || me || aid));
  select max(l.at) into since from public.audit_log l where l.association_id = aid and l.at > now() - interval '1 hour' and l.action = 'ACCESS' and l.actor = me
     and l.new_row ->> 'category' = owner_access.category and l.new_row ->> 'reason' = said;
  if since is null then                                                              -- the same reason within the hour is the same visit
    perform public.note_action(aid, 'ACCESS', 'associations', aid, jsonb_build_object('outcome', 'opened', 'category', category, 'reason', said)); since := now();
  end if;
  return since + interval '1 hour';
end $$;
revoke execute on function owner_access(text, text, text) from public, anon, authenticated;
grant execute on function owner_access(text, text, text) to authenticated;
-- Reads the record itself: no record, no reading.
create or replace function owner_reads(aid text) returns boolean language sql stable security definer set search_path = ''
as $$ select public.is_platform_admin() and exists (select 1 from public.audit_log l where l.association_id = aid and l.at > now() - interval '1 hour' and l.action = 'ACCESS' and l.actor = public.jwt_email()) $$;
revoke execute on function owner_reads(text) from public, anon, authenticated;
grant execute on function owner_reads(text) to authenticated;                       -- the policies ask it

-- An association's settings, dates, groups and grades: the platform owner no longer reads them just by being signed in.
do $$ declare t text; c text; begin
  foreach t in array array['associations', 'seasons', 'groups', 'grades'] loop
    c := case t when 'associations' then 'id' else 'association_id' end;
    execute format('drop policy if exists %I on public.%I', case t when 'associations' then 'assoc_read' else t || '_read' end, t);
    execute format('create policy %I on public.%I for select to authenticated using (%3$I = any ((select public.reader_assocs())::text[]) or ((select public.is_platform_admin()) and public.owner_reads(%3$I)))',
      case t when 'associations' then 'assoc_read' else t || '_read' end, t, c);
  end loop;
end $$;
create or replace function own_associations(ids text[] default null) returns setof jsonb language sql stable security definer set search_path = ''
as $$
  select case when a.id = any (r.readers) or public.owner_reads(a.id) then to_jsonb(a)
              when m.email is not null and not coalesce(m.rejected, false) and (coalesce(m.suspended, false) or m.renewed_year is not null)
                then jsonb_set(public.assoc_card(a), '{config}', (public.assoc_card(a) -> 'config') || coalesce((select jsonb_object_agg(k, v) from jsonb_each(a.config) c(k, v)
                       where k in ('groups', 'gradeGroups', 'gradeComps', 'reportForm')), '{}'::jsonb) || jsonb_build_object('alerts', coalesce(a.notify_email, '') <> ''))
              else public.assoc_card(a) end
    from (select public.reader_assocs() as readers) r cross join public.associations a
    left join public.memberships m on m.association_id = a.id and m.email = public.jwt_email() and m.email <> ''
   where (ids is null or a.id = any (ids)) and (m.email is not null or a.id = any (r.readers) or (ids is not null and public.owner_reads(a.id)))
$$;

-- ===== Imports and PlayHQ updates: one line for each, beside the changes themselves =====
-- How many: counted from the change history, so it is not the browser's word. How it ended is the app's word; one that never said is 'not finished'.
create or replace function note_turn(aid text, who text, what text, about text, started timestamptz, ended timestamptz, how text) returns void language plpgsql security definer set search_path = ''
as $$
declare tables text := case about when 'members' then 'memberships' when 'availability' then null else 'games' end; n integer;
begin
  if tables is not null then
    select count(distinct coalesce(l.new_row ->> 'pid', l.row_key)) into n from public.audit_log l
     where l.association_id = aid and l.at between started and ended and l.actor = who and l.table_name = tables and l.action in ('INSERT', 'UPDATE');
  end if;
  if what = 'SYNC' and how = 'finished' and n = 0 then return; end if;                -- an update that found nothing new
  perform public.note_action(aid, what, about, null, jsonb_build_object('outcome', how, 'records', n, 'started', to_char(started at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')), who);
end $$;
revoke execute on function note_turn(text, text, text, text, timestamptz, timestamptz, text) from public, anon, authenticated;

alter table playhq_turns add column if not exists started_at timestamptz not null default now();
-- An import's turn now says for which association and what, so it can be written down when it ends. Turns last minutes: none is kept.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'import_turns' and column_name = 'association_id') then
    drop table public.import_turns;
    create table public.import_turns (
      association_id text not null references public.associations(id) on delete cascade, email text not null unique, kind text not null, token text not null,
      started_at timestamptz not null default now(), seen_at timestamptz not null default now(), primary key (association_id, email));
  end if;
end $$;
alter table import_turns enable row level security;
alter table import_turns force row level security;
revoke all on import_turns from public, anon, authenticated;

-- As 0059, and how it ended: finished, stopped (by the person) or failed. The app live until the merge does not say, and is taken at its word that it is done.
drop function if exists import_turn(text, text, text, boolean);
create or replace function import_turn(aid text, kind text, token text, done boolean default false, how text default 'finished') returns void language plpgsql security definer set search_path = ''
as $$
declare me text := public.jwt_email(); need text := case kind when 'members' then 'members' when 'availability' then 'availability' when 'fixtures' then 'allocate' end; t public.import_turns;
begin
  if me = '' or need is null or not public.officer_can(aid, need) then raise exception 'You don’t have the permission this import needs. A Full Admin can give it to you.' using errcode = '42501'; end if;
  if length(coalesce(token, '')) not between 8 and 60 then raise exception 'Start the import again.' using errcode = 'check_violation'; end if;
  if done then
    delete from public.import_turns i where i.email = me and i.token = import_turn.token returning * into t;
    if found then perform public.note_turn(t.association_id, me, 'IMPORT', t.kind, t.started_at, now(), case when how in ('stopped', 'failed') then how else 'finished' end); end if;
    return;
  end if;
  if not public.assoc_open(aid) then raise exception 'This association is read-only, so nothing can be brought in.' using errcode = '42501'; end if;
  delete from public.import_turns i where i.email = me and i.token <> import_turn.token and i.seen_at < now() - interval '3 minutes' returning * into t;
  if found then perform public.note_turn(t.association_id, me, 'IMPORT', t.kind, t.started_at, t.seen_at, 'not finished'); end if;
  insert into public.import_turns as i (association_id, email, kind, token) values (aid, me, import_turn.kind, import_turn.token)
    on conflict (email) do update set seen_at = now() where i.token = excluded.token;
  if not found then raise exception 'Another import of yours is still running. Wait for it to finish, then try again.' using errcode = 'P0001', hint = 'import_running'; end if;
end $$;
revoke execute on function import_turn(text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function import_turn(text, text, text, boolean, text) to authenticated;

-- As 0060, and: an update is written down when it ends (done, failed, or never said), and so is asking to remove the connection.
create or replace function ask_playhq(aid text, what text, token text default null) returns void language plpgsql security definer set search_path = ''
as $$
declare me text := public.jwt_email(); lim public.playhq_limits; whose text; u public.playhq_use; t public.playhq_turns;
begin
  if me = '' then raise exception 'Sign in first.' using errcode = '42501', hint = 'playhq_signin'; end if;
  if what is null or what not in ('status', 'connect', 'remove', 'look', 'games', 'turn', 'done', 'failed') then raise exception 'Unknown request.' using errcode = '42501', hint = 'playhq_unknown'; end if;
  if not public.is_officer(aid) then raise exception 'Only an admin of this association can do that.' using errcode = '42501', hint = 'playhq_permission'; end if;
  if what in ('connect', 'remove') and not public.is_full_officer(aid) then
    raise exception 'Only a Full Admin can change how fixtures come in.' using errcode = '42501', hint = 'playhq_permission'; end if;
  if what in ('look', 'games', 'turn', 'done', 'failed') and not public.officer_can(aid, 'allocate') then
    raise exception 'Bringing in fixtures needs the Allocate permission.' using errcode = '42501', hint = 'playhq_permission'; end if;
  if what = 'remove' and exists (select 1 from public.playhq_links l where l.association_id = aid) then
    perform public.note_action(aid, 'DISCONNECT', 'playhq_links', aid, jsonb_build_object('outcome', 'asked')); end if;
  if what in ('status', 'remove') then return; end if;                                -- removing a key is always possible (PHQ-2)
  if what in ('done', 'failed') then
    delete from public.playhq_turns x where x.association_id = aid and x.email = me and x.token = ask_playhq.token returning * into t;
    if found then perform public.note_turn(aid, me, 'SYNC', 'games', t.started_at, now(), case what when 'done' then 'finished' else 'failed' end); end if;
    return;
  end if;
  if not public.assoc_open(aid) then raise exception 'This association is read-only.' using errcode = '42501', hint = 'playhq_closed'; end if;
  if not public.assoc_feature(aid, 'playhq') then raise exception 'PlayHQ isn’t switched on for this association.' using errcode = '42501', hint = 'playhq_off'; end if;

  if what = 'turn' then
    if length(coalesce(token, '')) not between 8 and 60 then raise exception 'Start the update again.' using errcode = 'check_violation', hint = 'playhq_unknown'; end if;
    delete from public.playhq_turns x where x.association_id = aid and x.token is distinct from ask_playhq.token and x.seen_at < now() - interval '3 minutes' returning * into t;
    if found then perform public.note_turn(aid, t.email, 'SYNC', 'games', t.started_at, t.seen_at, 'not finished'); end if;
    insert into public.playhq_turns as x (association_id, email, token, seen_at, started_at) values (aid, me, ask_playhq.token, now(), now())
      on conflict (association_id) do update set seen_at = now() where x.token = excluded.token and x.email = excluded.email;
    if not found then raise exception 'The fixtures are being updated already. Try again in a minute.' using errcode = 'P0001', hint = 'playhq_running'; end if;
    return;
  end if;
  if what = 'games' and exists (select 1 from public.playhq_turns x where x.association_id = aid and x.seen_at >= now() - interval '3 minutes'
                                  and (x.token is distinct from ask_playhq.token or x.email <> me)) then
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

-- Who connected PlayHQ (the function passes on who it checked). Not the key, nor any of it.
create or replace function note_connection() returns trigger language plpgsql security definer set search_path = ''
as $$ begin perform public.note_action(new.association_id, 'CONNECT', 'playhq_links', new.association_id, jsonb_build_object('outcome', 'connected'), new.added_by); return null; end $$;
revoke execute on function note_connection() from public, anon, authenticated;
drop trigger if exists note_connection on playhq_links;
create trigger note_connection after insert or update on playhq_links for each row execute function note_connection();

-- ===== Kept for as long as before, and turns that were never given back are written down first =====
create or replace function trim_audit_log(keep_days int) returns bigint language plpgsql security definer set search_path = ''
as $$
declare total bigint := 0; n bigint; i public.import_turns; p public.playhq_turns;
begin
  if keep_days is null or keep_days < 7 then raise exception 'Keep at least 7 days'; end if;
  for i in delete from public.import_turns where seen_at < now() - interval '1 hour' returning * loop perform public.note_turn(i.association_id, i.email, 'IMPORT', i.kind, i.started_at, i.seen_at, 'not finished'); end loop;
  for p in delete from public.playhq_turns where seen_at < now() - interval '1 hour' returning * loop perform public.note_turn(p.association_id, p.email, 'SYNC', 'games', p.started_at, p.seen_at, 'not finished'); end loop;
  loop
    delete from public.audit_log where id in (select id from public.audit_log where at < now() - make_interval(days => keep_days) limit 5000);
    get diagnostics n = row_count;
    total := total + n;
    exit when n < 5000;
  end loop;
  return total;
end $$;
revoke execute on function trim_audit_log(int) from public, anon, authenticated;

-- As 0060, and: a day or an umpire that is already so is left alone. Every save of a board used to take all of them off and put them in
-- again, which was half of the change history and said nothing.
create or replace function save_games(aid text, rid text, items jsonb) returns int language plpgsql set search_path = public as $$
declare it jsonb; gid text; was text; pub boolean; mine boolean; want text; n int := 0;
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

    -- Only the days that are not already so are taken off and put in: a day nobody changed is no change, here or in the history.
    delete from game_days g where g.association_id = aid and g.game_id = gid and not exists (
      select 1 from jsonb_to_recordset(coalesce(it -> 'days', '[]'::jsonb)) as d(day_no int, date date, start_time text, ground text, address text, lat double precision, lng double precision)
       where (d.day_no, d.date, d.start_time, d.ground, d.address, d.lat, d.lng) is not distinct from (g.day_no, g.date, g.start_time, g.ground, g.address, g.lat, g.lng));
    insert into game_days (association_id, game_id, day_no, date, start_time, ground, address, lat, lng)
    select aid, gid, d.day_no, d.date, d.start_time, d.ground, d.address, d.lat, d.lng
      from jsonb_to_recordset(coalesce(it -> 'days', '[]'::jsonb)) as d(day_no int, date date, start_time text, ground text, address text, lat double precision, lng double precision)
     where not exists (select 1 from game_days g where g.association_id = aid and g.game_id = gid
       and (d.day_no, d.date, d.start_time, d.ground, d.address, d.lat, d.lng) is not distinct from (g.day_no, g.date, g.start_time, g.ground, g.address, g.lat, g.lng));

    n := n + 1;
    continue when mine;
    want := case when pub then 'published' else 'draft' end;                          -- the same for the umpires on it
    delete from appointments x where x.association_id = aid and x.game_id = gid and not exists (
      select 1 from jsonb_to_recordset(coalesce(it -> 'appts', '[]'::jsonb)) as a(date date, slot_index int, pid text, name text, player_umpire boolean)
       where (a.date, a.slot_index, a.pid, a.name, coalesce(a.player_umpire, false), want) is not distinct from (x.date, x.slot_index, x.pid, x.name, x.player_umpire, x.status));
    insert into appointments (association_id, game_id, date, slot_index, pid, name, player_umpire, status)
    select aid, gid, a.date, a.slot_index, a.pid, a.name, coalesce(a.player_umpire, false), want
      from jsonb_to_recordset(coalesce(it -> 'appts', '[]'::jsonb)) as a(date date, slot_index int, pid text, name text, player_umpire boolean)
     where not exists (select 1 from appointments x where x.association_id = aid and x.game_id = gid
       and (a.date, a.slot_index, a.pid, a.name, coalesce(a.player_umpire, false), want) is not distinct from (x.date, x.slot_index, x.pid, x.name, x.player_umpire, x.status));
  end loop;
  return n;
end $$;
