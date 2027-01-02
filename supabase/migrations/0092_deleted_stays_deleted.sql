-- Deleting, closing and doing both again after a restore, corrected after the owner's review (2 January 2027; PRO-9, ASC-7, S8-11). Run it after 0088, on the same day.
-- The app does not change with it. Safe to run more than once. Running it deletes and closes nobody, and the switch of 0088 stays as it is.
--   1. After a restore the whole list is done again, in one go, whatever the day or the hour of the backup: platform_repeat_list. Nobody has to work out which lines are needed.
--      Each line has a number and the exact moment; a missing one is noticed. What was in the way of a first deletion does not stop a repeated one: the personal details go first.
--   2. Files are Supabase's to change, through its own Storage pages: nothing here writes to its tables of files, and nobody is deleted while a file still belongs to their account.
--   3. That a parent agreed is kept apart from the name and the games, under a number that leads nowhere.
--   4. How somebody was shown to be the owner of the account is written down, and so is a request that was refused.
--   5. Fewer than 14 days before a closing takes the request, the reason and the owner's approval.
drop function if exists person_places(text, date); drop function if exists erase_person(text, text, uuid, date); drop function if exists do_erase(text, uuid[], text, date, text); drop function if exists erase_association(text, date);
drop function if exists do_close(public.lifecycle, date, text); drop function if exists platform_delete_person(text, text, text); drop function if exists platform_closing_sooner(text, text); drop function if exists platform_repeat(text);

-- The day it is in an association at a given moment: each one's own, whatever the clocks do.
create or replace function assoc_day(aid text, at timestamptz) returns date language sql stable security definer set search_path = '' as $$ select (at at time zone public.assoc_zone(aid))::date $$;

-- ===== 3: that a parent or guardian agreed =====
-- Which version, and the day. Nothing else, and a number that is in no other place. It is not anonymous for that: a day and a version can point to somebody, for whoever can read
-- this database and knows when they joined. That is Oxley Tech alone. Whether it is kept at all, and for how long, is for a lawyer (docs/LEAVING.md, section 9).
create table if not exists kept_agreements (id uuid primary key default gen_random_uuid(), version text not null, agreed_on date not null);
alter table kept_agreements enable row level security; alter table kept_agreements force row level security;
revoke all on kept_agreements from public, anon, authenticated, service_role;

-- ===== 2: files =====
-- Reads only: every file there is, whose it is and what it is for. whose: the account that uploaded it; nobody when it came by the dashboard.
create or replace function platform_files() returns table (bucket text, file text, association text, whose text, state text, to_do text) language plpgsql stable security definer set search_path = '' as $$
begin
  return query select x.bucket, x.file, x.association, x.whose, x.state, case
      when x.state = 'in use' then 'Keep it. If its uploader is being deleted: another Full Admin chooses the logo again in the association''s settings; or, in the dashboard, download it, delete it and upload it again under the same name'
      when x.state = 'in use by another association' then 'Keep it, and ask Claude: no association should show another one''s file'
      when x.state = 'just uploaded' then 'Wait a day: somebody may be saving it now'
      when x.state in ('not used any more', 'association closed') then 'Delete it in the dashboard, under Storage'
      else 'Find out whose it is before doing anything' end
    from (select o.bucket_id as bucket, o.name as file, a.name as association, o.owner_id as whose, case
        when o.bucket_id <> 'association-logos' then 'not a place the app uses' when a.id is null then 'no such association'
        when a.config ->> 'logo' = o.name then 'in use' when exists (select 1 from public.associations b where b.config ->> 'logo' = o.name) then 'in use by another association'
        when a.plan = 'closed' then 'association closed' when o.created_at > now() - interval '1 day' then 'just uploaded' else 'not used any more' end as state
      from storage.objects o left join public.associations a on a.id = split_part(o.name, '/', 1)) x order by 1, 2;
end $$;
-- As in 0088, and Supabase's sign-in log is counted too.
create or replace function address_places(e text) returns table (place text, n bigint, by_hand boolean) language plpgsql stable security definer set search_path = '' as $$
declare t record;
begin
  for t in select c.relname::text as name from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1 loop
    execute format('select count(*) from public.%I t where public.names_address(t::text, $1)', t.name) into n using e;
    if n > 0 then place := t.name; by_hand := t.name in ('audit_log', 'match_reports', 'meetings', 'meeting_minutes', 'feedback'); return next; end if;
  end loop;
  select count(*) into n from auth.users u where lower(u.email) = e;
  if n > 0 then place := 'the sign-in account'; by_hand := false; return next; end if;
  -- Supabase's own record of sign-ins. It is Supabase's table: read here, and changed only as Supabase says (docs/LEAVING.md, section 3).
  if to_regclass('auth.audit_log_entries') is not null then execute 'select count(*) from auth.audit_log_entries l where lower(l.payload ->> ''actor_username'') = $1 or public.names_address(l.payload::text, $1)' into n using e;
    if n > 0 then place := 'Supabase''s sign-in log'; by_hand := true; return next; end if; end if;
end $$;

-- ===== 1: the line for the owner's list =====
-- v 2: a number that counts up, and the moment to the millisecond (UTC), beside what 0088 had. A line that is done again in a restored database stays the same to the letter.
create or replace function lifecycle_line(l public.lifecycle) returns text language sql stable security definer set search_path = '' as $$
  select (x.j || jsonb_build_object('check', left(md5(x.j::text), 10)))::text from (select jsonb_build_object('v', 2, 'n', (l.steps ->> 'n')::int, 'kind', l.kind, 'at', l.steps ->> 'at', 'on', to_char((l.steps ->> 'at')::timestamptz at time zone 'Australia/Sydney', 'YYYY-MM-DD'))
      || case l.kind when 'person' then jsonb_build_object('uid', l.uid, 'links', l.links, 'as', l.placeholder) else jsonb_build_object('id', l.target, 'made', l.steps ->> 'made') end as j) x $$;
create or replace function lifecycle_next() returns int language sql stable security definer set search_path = '' as $$ select coalesce(max((l.steps ->> 'n')::int), 0) + 1 from public.lifecycle l where l.steps ? 'n' $$;
create or replace function iso_time(at timestamptz) returns text language sql immutable set search_path = '' as $$ select to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;
-- As in 0088, with each association's own day at that moment, instead of Sydney's for all.
create or replace function places_of(e text, at timestamptz default null) returns table (aid text, pid text, name text, games bigint, reports bigint, pull_outs bigint, drafts bigint, to_come bigint, only_admin boolean, past boolean, standing text) language sql stable security definer set search_path = '' as $$
  select m.association_id, m.pid, a.name, g.n, r.n, w.n, d.n, f.n, false, g.n + o.n + r.n + w.n + p.n > 0,
         case when coalesce(m.suspended, false) then 'suspended' when coalesce(m.rejected, false) then 'turned down' when public.on_members_list(m) then 'member' when m.invite = 'pending' then 'invited' when coalesce(m.non_member, false) then 'former or not a member' else 'waiting' end
    from public.memberships m join public.associations a on a.id = m.association_id cross join lateral (select public.assoc_day(a.id, coalesce(at, now())) as today) t
    cross join lateral (select count(*) as n from public.appointments x where x.association_id = a.id and x.pid = m.pid and x.status = 'published' and x.date < t.today) g
    cross join lateral (select count(*) as n from public.appointments x where x.association_id = a.id and x.pid = m.pid and x.status <> 'published' and x.date < t.today) o
    cross join lateral (select count(*) as n from public.match_reports x where x.association_id = a.id and x.pid = m.pid) r
    cross join lateral (select count(*) as n from public.withdrawals x where x.association_id = a.id and x.pid = m.pid) w
    cross join lateral (select count(*) as n from public.appointments x where x.association_id = a.id and x.pid = m.pid and x.status <> 'published' and x.date >= t.today) d
    cross join lateral (select count(*) filter (where y.day >= t.today::text) as n_to_come, count(*) filter (where y.day < t.today::text) as n from public.rounds q
        cross join lateral jsonb_each(case when jsonb_typeof(q.data -> 'publishedAlloc') = 'object' then q.data -> 'publishedAlloc' else '{}' end) k(gid, days)
        cross join lateral (select z.key as day from jsonb_each(case when jsonb_typeof(k.days) = 'object' then k.days else '{}' end) z where jsonb_path_exists(z.value, '$[*] ? (@.p == $p)', jsonb_build_object('p', m.pid))) y
       where q.association_id = a.id and q.published) p
    cross join lateral (select p.n_to_come + (select count(*) from public.appointments x join public.games v on v.association_id = x.association_id and v.id = x.game_id join public.rounds q on q.association_id = v.association_id and q.id = v.round_id and q.published
        where x.association_id = a.id and x.pid = m.pid and x.date >= t.today and x.status <> 'withdrawn' and not coalesce(v.removed, false) and jsonb_typeof(q.data -> 'publishedAlloc') is distinct from 'object') as n) f
   where m.email = e
  union all
  select a.id, null, a.name, 0, 0, 0, 0, 0, o.perms is null and not exists (select 1 from public.officers x where x.association_id = a.id and x.email <> o.email and x.perms is null), false, case when o.perms is null then 'Full Admin' else 'admin' end
    from public.officers o join public.associations a on a.id = o.association_id where o.email = e $$;
-- As in 0088, from places_of.
create or replace function person_code(e text) returns text language sql stable security definer set search_path = '' as $$
  select left(md5(concat_ws('|', e, (select string_agg(u.id::text, ',' order by u.id) from auth.users u where lower(u.email) = e), (select md5(p::text) from public.people p where p.email = e),
    (select md5(string_agg(x::text, ',' order by x.aid, x.pid)) from public.places_of(e) x), (select md5(string_agg(m::text, ',' order by m.association_id)) from public.memberships m where m.email = e))), 8) $$;
-- As in 0088. In the way as well: a file that belongs to the account.
create or replace function platform_person_preview(address text) returns table (part text, association text, what text, n bigint) language plpgsql stable security definer set search_path = '' as $$
declare e text := lower(btrim(address)); me public.people; u record; x record; accounts int; stop int := 0; c bigint;
begin
  select * into me from public.people p where p.email = e;
  select count(*), min(a.id::text) as id, max(a.last_sign_in_at) as seen into u from auth.users a where lower(a.email) = e; accounts := u.count;
  if me.email is null and accounts = 0 and not exists (select 1 from public.address_places(e) t where not t.by_hand) then
    return query select 'Nothing', null::text, 'No account and no record with this address. By hand, if it says so below'::text, 0::bigint union all select 'To look at by hand', null, t.place, t.n from public.address_places(e) t; return; end if;
  return query values ('Who', null::text, coalesce(nullif(me.name, ''), nullif(btrim(concat_ws(' ', me.first_name, me.last_name)), ''), '(no name given)') || case when accounts = 0 then ', who never signed in' else ', last signed in ' || coalesce(to_char(u.seen, 'FMDD Mon YYYY'), 'never') end, accounts::bigint);
  if me.dob is not null and public.known_minor(e) then return query values ('Who', null::text, 'Under 18: the request comes from the parent or guardian, or from a young person who understands it', 1::bigint); end if;
  select count(*) into c from public.people p where p.email <> e and lower(btrim(p.name)) = lower(btrim(me.name)) and btrim(coalesce(me.name, '')) <> '';
  if c > 0 then return query values ('Who', null::text, 'Somebody else has the same name. They are another person and stay as they are', c); end if;
  for x in select * from public.places_of(e) order by aid, pid nulls first loop
    return query values ('Where', x.name, x.standing, 1::bigint);
    if x.only_admin then stop := stop + 1; return query values ('IN THE WAY', x.name, 'The only Full Admin: another one is named first', 1::bigint); end if;
    if x.to_come > 0 then stop := stop + 1; return query values ('IN THE WAY', x.name, 'Published games to come: they pull out, or the association takes them off', x.to_come); end if;
    if x.past then return query values ('Stays', x.name, 'Games umpired, with the name', x.games), ('Stays', x.name, 'Match reports, with the name', x.reports), ('Stays', x.name, 'Pull-outs, without the reason', x.pull_outs); end if;
    if x.pid is not null and not x.past then return query values ('Goes', x.name, 'The membership, name and all: no game, report or pull-out needs it', 1::bigint); end if;
    if x.drafts > 0 then return query values ('Goes', x.name, 'Places on games to come that were never published', x.drafts); end if;
  end loop;
  for x in select f.* from public.platform_files() f join auth.users a on lower(a.email) = e and f.whose = a.id::text loop
    stop := stop + 1; return query values ('IN THE WAY', x.association, format('A file they uploaded, %s in %s (%s). %s', x.file, x.bucket, x.state, x.to_do), 1::bigint); end loop;
  if exists (select 1 from public.platform_admins a where a.email = e) then stop := stop + 1; return query values ('IN THE WAY', null::text, 'This is the platform owner', 1::bigint); end if;
  if accounts > 1 then stop := stop + 1; return query values ('IN THE WAY', null::text, 'More than one sign-in account has this address', accounts::bigint); end if;
  return query
    select 'Stays', null::text, 'Attendance in published minutes, with the name', count(*) from public.meeting_attendance t join public.meeting_minutes n on n.association_id = t.association_id and n.meeting_id = t.meeting_id and n.published_at is not null where t.email = e having count(*) > 0
    union all select 'Stays', null, 'That a parent or guardian agreed: the version and the day, apart from the name. Not anonymous (to be settled with a lawyer)', count(*) from public.terms_acceptances t where t.email = e and t.guardian having count(*) > 0
    union all select 'Goes', null, 'Email, mobile, date of birth, address, accreditation, sign-in', 1
    union all select 'Goes', null, 'Availability, and replies to meetings without published minutes', (select count(*) from public.availability t where t.email = e) + (select count(*) from public.meeting_attendance t where t.email = e)
    union all select 'Goes', null, 'Reports and suggestions sent to Oxley Tech: read the open ones first', count(*) from public.feedback t where t.email = e having count(*) > 0
    union all select 'Goes', null, 'Admin rights', count(*) from public.officers t where t.email = e having count(*) > 0
    union all select 'Goes', a.name, 'The association''s own contact or alert address: ask it for another', 1 from public.associations a where lower(a.notify_email) = e or lower(a.config #>> '{contact,email}') = e
    union all select 'Goes', a.name, 'A place on its list of office bearers', 1 from public.associations a join public.memberships m on m.association_id = a.id and m.email = e
         where jsonb_path_exists(a.config, '$.bearers[*] ? (@.pid == $p)', jsonb_build_object('p', m.pid))
    union all select 'To look at by hand', null, t.place || case when t.place = 'audit_log' then ': the change history, which goes by itself after about 400 days' when t.place like 'Supabase%' then ': not ours to change (docs/LEAVING.md, section 3)' else ': the address is in text somebody wrote' end, t.n from public.address_places(e) t where t.by_hand
         and not (t.place = 'match_reports' and not exists (select 1 from public.match_reports r where r.email <> e and public.names_address(r::text, e))) and not (t.place = 'feedback' and not exists (select 1 from public.feedback r where r.email <> e and public.names_address(r::text, e)))
    union all select 'To look at by hand', null, 'The name in reports that others wrote, or in minutes', (select count(*) from public.match_reports r where r.email <> e and position(lower(me.name) in lower((r.data -> 'answers')::text)) > 0)
         + (select count(*) from public.meeting_minutes r where position(lower(me.name) in lower(r.items::text)) > 0) where length(btrim(coalesce(me.name, ''))) > 3
    union all select 'To look at by hand', a.name, 'The name among its office bearers, not linked to the account: its Full Admin takes it off', 1 from public.associations a join public.memberships m on m.association_id = a.id and m.email = e
         where exists (select 1 from jsonb_array_elements(case when jsonb_typeof(a.config -> 'bearers') = 'array' then a.config -> 'bearers' else '[]' end) b where lower(btrim(b ->> 'name')) = lower(btrim(me.name)) and b ->> 'pid' is distinct from m.pid);
  return query values ('CODE', null::text, case when stop > 0 then 'None: see what is in the way' else public.person_code(e) end, stop::bigint);
end $$;

-- ===== a person =====
create or replace function erase_usage(account uuid) returns bigint language plpgsql security definer set search_path = '' as $$
declare total bigint := 0; n bigint;
begin
  update public.events v set who = null where v.who = account; get diagnostics n = row_count; total := total + n;
  delete from public.usage_sessions v where v.who = account; get diagnostics n = row_count; total := total + n; delete from public.usage_days v where v.who = account; get diagnostics n = row_count; total := total + n;
  delete from public.usage_people v where v.who = account; get diagnostics n = row_count; total := total + n; delete from public.usage_features v where v.who = account; get diagnostics n = row_count; total := total + n;
  return total;
end $$;
-- As in 0088, but: each association's own day, the parent's agreement apart, and nothing of Supabase's own but the account itself.
create or replace function erase_person(e text, ph text, account uuid, at timestamptz) returns jsonb language plpgsql security definer set search_path = '' as $$
declare x record; keep_name boolean := false; told jsonb := '{}'; n bigint; who text; t record; conf jsonb;
begin
  select nullif(btrim(p.name), '') into who from public.people p where p.email = e;
  create temp table if not exists erasing (aid text, pid text, past boolean, cut date) on commit drop; delete from pg_temp.erasing;
  insert into pg_temp.erasing select p.aid, p.pid, p.past, public.assoc_day(p.aid, at) from public.places_of(e, at) p where p.pid is not null;
  keep_name := exists (select 1 from pg_temp.erasing z where z.past)
    or exists (select 1 from public.meeting_attendance a join public.meeting_minutes m on m.association_id = a.association_id and m.meeting_id = a.meeting_id and m.published_at is not null where a.email = e);
  if keep_name then insert into public.people (email, first_name, last_name, name) select ph, p.first_name, p.last_name, p.name from public.people p where p.email = e on conflict do nothing; end if;

  -- what is waiting to be sent, and what is not yet published
  for t in select q.id, q.request from public.mail_queue q where q.to_email = e or q.sender = e or exists (select 1 from pg_temp.erasing z where z.aid = q.association_id and z.pid = q.message ->> 'pid') loop
    if t.request is not null then perform public.take_back_request(t.request); end if; delete from public.mail_queue q where q.id = t.id; end loop;
  delete from public.appointments a using pg_temp.erasing z where a.association_id = z.aid and a.pid = z.pid and a.date >= z.cut and a.status <> 'published'; get diagnostics n = row_count; told := told || jsonb_build_object('drafts', n);
  -- the membership: gone, or the name on the past and nothing more
  delete from public.member_answers a where a.email = e; delete from public.invite_details a where a.email = e;
  delete from public.memberships m using pg_temp.erasing z where m.association_id = z.aid and m.pid = z.pid and m.email = e and not z.past;
  update public.memberships m set email = ph, active = false, approved = false, non_member = true, membership = null, member_since = null, wants_to_umpire = null, deactivated = null, rejected = null, suspended = null,
      answers = null, renewed_year = null, joined_year = null, details_shared = false, invite = null from pg_temp.erasing z where m.association_id = z.aid and m.pid = z.pid and m.email = e; get diagnostics n = row_count; told := told || jsonb_build_object('memberships_kept', n);
  update public.match_reports r set email = ph, data = r.data - 'email' where r.email = e; get diagnostics n = row_count; told := told || jsonb_build_object('reports_kept', n);
  update public.withdrawals w set email = ph, data = (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(w.data) d(k, v) where k in ('games', 'name', 'createdAt', 'handledAt', 'dismissed', 'freed')) where w.email = e; get diagnostics n = row_count; told := told || jsonb_build_object('pull_outs_kept', n);
  -- of their answers only which games they pulled out of stays: the statistics count them
  for t in select v.association_id, v.season_id, (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('roundId', c -> 'roundId', 'gameId', c -> 'gameId', 'comp', c -> 'comp', 'date', c -> 'date', 'at', c -> 'at')) order by i)
        from jsonb_array_elements(case when jsonb_typeof(v.data -> 'declined') = 'array' then v.data -> 'declined' else '[]' end) with ordinality y(c, i) where jsonb_typeof(c) = 'object' and c ->> 'date' < public.assoc_day(v.association_id, at)::text) as past, z.past as keeps
      from public.availability v left join pg_temp.erasing z on z.aid = v.association_id where v.email = e loop
    if t.past is not null and t.keeps then update public.availability v set email = ph, data = jsonb_build_object('declined', t.past) where v.association_id = t.association_id and v.season_id = t.season_id and v.email = e; end if;
  end loop;
  delete from public.availability v where v.email = e;
  -- meetings: the names in published minutes are the record of that meeting
  update public.meeting_attendance a set email = ph from public.meeting_minutes m where m.association_id = a.association_id and m.meeting_id = a.meeting_id and m.published_at is not null and a.email = e;
  delete from public.meeting_attendance a where a.email = e;
  -- who pressed what
  delete from public.officers o where o.email = e;
  update public.game_notes g set alloc_by = case when lower(g.alloc_by ->> 'email') = e then g.alloc_by - 'email' - 'name' else g.alloc_by end, added_by = case when lower(g.added_by ->> 'email') = e then g.added_by - 'email' - 'name' else g.added_by end
   where lower(g.alloc_by ->> 'email') = e or lower(g.added_by ->> 'email') = e;
  if who is not null then update public.game_notes g set change_note = null from pg_temp.erasing z where g.association_id = z.aid and not z.past and position(who in g.change_note) > 0; end if;
  update public.report_reopens r set by_email = null where r.by_email = e; update public.round_reopens r set by_email = null where r.by_email = e;
  update public.meetings m set created_by = null where m.created_by = e; update public.meeting_minutes m set saved_by = 'deleted account' where m.saved_by = e; update public.playhq_links l set added_by = 'deleted account' where l.added_by = e;
  for t in select a.id, a.config, z.pid from public.associations a left join pg_temp.erasing z on z.aid = a.id where z.pid is not null or lower(a.notify_email) = e or lower(a.created_by) = e or public.names_address(a.config::text, e) loop
    conf := t.config;
    if lower(conf #>> '{contact,email}') = e then conf := conf - 'contact'; end if;
    if jsonb_path_exists(conf, '$.bearers[*] ? (@.pid == $p)', jsonb_build_object('p', t.pid)) then conf := jsonb_set(conf, '{bearers}', (select coalesce(jsonb_agg(b order by i), '[]') from jsonb_array_elements(conf -> 'bearers') with ordinality y(b, i) where b ->> 'pid' is distinct from t.pid)); end if;
    conf := public.without_address(conf, e, 'deleted');
    update public.associations a set config = conf, notify_email = case when lower(a.notify_email) = e then null else a.notify_email end, created_by = case when lower(a.created_by) = e then null else a.created_by end
     where a.id = t.id and (a.config is distinct from conf or lower(a.notify_email) = e or lower(a.created_by) = e);
  end loop;
  update public.association_settings s set data = public.without_address(jsonb_strip_nulls(s.data || jsonb_build_object('puApplied', case when jsonb_typeof(s.data -> 'puApplied') = 'object' then (s.data -> 'puApplied') - e else s.data -> 'puApplied' end,
      'puAppliedAt', case when jsonb_typeof(s.data -> 'puAppliedAt') = 'object' then (s.data -> 'puAppliedAt') - e else s.data -> 'puAppliedAt' end)), e, 'deleted') where public.names_address(s.data::text, e);
  update public.seasons s set data = public.without_address(s.data, e, 'deleted') where public.names_address(s.data::text, e);
  update public.rounds s set data = public.without_address(s.data, e, 'deleted') where public.names_address(s.data::text, e);
  update public.games s set extra = public.without_address(s.extra, e, 'deleted') where public.names_address(s.extra::text, e);
  -- usage, limits, what they wrote to us
  delete from public.feedback f where f.email = e; delete from public.daily_adds d where d.email = e; delete from public.import_turns d where d.email = e; delete from public.playhq_use d where d.email = e; delete from public.playhq_turns d where d.email = e;
  if account is not null then perform public.erase_usage(account); end if;
  insert into public.kept_agreements (version, agreed_on) select a.version, (a.accepted_at at time zone 'Australia/Sydney')::date from public.terms_acceptances a where a.email = e and a.guardian;
  delete from public.terms_acceptances a where a.email = e;
  delete from public.people p where p.email = e;                             -- the lists of past years go with it
  -- The sign-in, and with it its open sessions: deleting the account in SQL is a way Supabase documents. Its files (looked for before) and its own logs are left to Supabase's own pages.
  if account is not null then delete from auth.users u where u.id = account; end if;
  return told || jsonb_build_object('name_kept', keep_name);
end $$;
-- Only when a deletion is done again: games to come that an older backup still has them on. The place is emptied, in what is published too, and the board asks to be looked at.
-- Returns how many, in words for the operator.
create or replace function take_off(e text, at timestamptz) returns text language plpgsql security definer set search_path = '' as $$
declare m record; r record; d record; iso text := public.iso_time(clock_timestamp()); told text := ''; n int; alloc jsonb;
begin
  perform set_config('su.renaming', 'on', true);                            -- what is published changes without anybody publishing (guard_publish, 0047)
  for m in select x.association_id as aid, x.pid, a.name, public.assoc_day(a.id, at) as cut from public.memberships x join public.associations a on a.id = x.association_id where x.email = e loop
    n := 0;
    for r in select q.id, q.data from public.rounds q where q.association_id = m.aid and q.published order by q.id for update loop
      alloc := r.data -> 'publishedAlloc';
      for d in select k.gid, y.day, y.places from jsonb_each(case when jsonb_typeof(alloc) = 'object' then alloc else '{}' end) k(gid, days) cross join lateral jsonb_each(case when jsonb_typeof(k.days) = 'object' then k.days else '{}' end) y(day, places)
                where y.day >= m.cut::text and jsonb_path_exists(y.places, '$[*] ? (@.p == $p)', jsonb_build_object('p', m.pid)) loop
        alloc := jsonb_set(alloc, array[d.gid, d.day], (select coalesce(jsonb_agg(case when z.p ->> 'p' = m.pid then 'null'::jsonb else z.p end order by z.i), '[]') from jsonb_array_elements(d.places) with ordinality z(p, i))); n := n + 1;
      end loop;
      if alloc is distinct from r.data -> 'publishedAlloc' then update public.rounds q set data = q.data || jsonb_build_object('publishedAlloc', alloc, 'changedAt', iso, 'needsSave', true) where q.association_id = m.aid and q.id = r.id; end if;
    end loop;
    for d in select g.round_id, x.game_id, x.date from public.appointments x join public.games g on g.association_id = x.association_id and g.id = x.game_id where x.association_id = m.aid and x.pid = m.pid and x.date >= m.cut loop
      perform public.free_place(m.aid, d.round_id, d.game_id, d.date, m.pid, 'An umpire', iso); end loop;
    if n > 0 then told := told || format(' %s: %s place(s) on published games to come are empty now. The association allocates and publishes again.', m.name, n); end if;
  end loop;
  perform set_config('su.renaming', '', true);
  return told;
end $$;
-- Shared by a first deletion and one that is done again: one transaction, all of it or none. line: the one that is done again, whose number, moment and links stay.
create or replace function do_erase(e text, account uuid, ph text, at timestamptz, details jsonb, line jsonb default null) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle; told jsonb; x record; f text; off_ text;
begin
  select string_agg(format('%s in %s (%s). %s', p.file, p.bucket, p.state, p.to_do), '; ') into f from public.platform_files() p where p.whose = account::text;
  if f is not null then raise exception 'Nothing was deleted: a file still belongs to this account, and Supabase keeps an account that has files. %', f; end if;
  if line is not null then update public.lifecycle y set state = 'running', tx = pg_current_xact_id()::text where y.kind = 'person' and y.placeholder = ph and y.state = 'done' returning * into l; end if;      -- half of it was in the backup
  if l.id is null then
    insert into public.lifecycle (kind, uid, placeholder, links, state, steps, tx) values ('person', account, ph, coalesce(line -> 'links', (select coalesce(jsonb_agg(p.aid || '|' || p.pid order by p.aid), '[]') from public.places_of(e, at) p where p.pid is not null)), 'running',
      details || jsonb_build_object('at', public.iso_time(at), 'n', coalesce((line ->> 'n')::int, public.lifecycle_next())), pg_current_xact_id()::text) returning * into l;
  end if;
  perform set_config('su.lifecycle', l.id::text, true);
  create temp table if not exists erased_in on commit drop as select p.aid, count(*) filter (where p.past) as kept from public.places_of(e, at) p group by 1;
  if line is not null then off_ := public.take_off(e, at); end if;
  told := public.erase_person(e, ph, account, at);
  select string_agg(a.place, ', ') into x from public.address_places(e) a where not a.by_hand;
  if x.string_agg is not null then raise exception 'Nothing was deleted: the address would be left in %. This needs looking at.', x.string_agg; end if;
  for x in select * from pg_temp.erased_in loop perform public.note_action(x.aid, 'ERASE', 'memberships', l.id::text, jsonb_build_object('outcome', 'done', 'reason', details ->> 'ref')); end loop;
  update public.lifecycle set state = 'done', done_at = clock_timestamp(), counts = told || jsonb_strip_nulls(jsonb_build_object('taken_off', nullif(off_, ''))), tx = null where id = l.id returning * into l;
  perform set_config('su.lifecycle', '', true); drop table pg_temp.erased_in; drop table pg_temp.erasing;
  return public.lifecycle_line(l);
end $$;
-- shown: how it was made sure that this is their account (docs/LEAVING.md, section 3): 'mailbox', 'parent' or 'recovery'. Nothing else counts, and it is written down.
create or replace function platform_delete_person(address text, code text, ref text, shown text) returns text language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(address)); ids uuid[]; x record;
begin
  perform public.lifecycle_allowed();
  if length(btrim(coalesce(ref, ''))) not between 3 and 60 or ref ~ '@' then raise exception 'Give the number of the request, without an address.'; end if;
  if coalesce(shown, '') not in ('mailbox', 'parent', 'recovery') then raise exception 'Nothing was deleted. How was it made sure that it is theirs? ''mailbox'', ''parent'' or ''recovery'' (docs/LEAVING.md, section 3).'; end if;
  perform pg_advisory_xact_lock(hashtextextended('lifecycle', 0)); perform set_config('lock_timeout', '5s', true);
  -- From here on nobody else changes this person. Whoever is doing so now is waited for, and then the code no longer fits.
  perform 1 from public.people p where p.email = e for update; perform 1 from public.memberships m where m.email = e order by m.association_id for update; perform 1 from public.officers o where o.email = e for update;
  select array_agg(z.id) into ids from (select u.id from auth.users u where lower(u.email) = e for update) z;
  if ids is null and not exists (select 1 from public.address_places(e) t where not t.by_hand) then return 'Nothing to do: there is nothing with this address.'; end if;
  select string_agg(p.what || coalesce(' (' || p.association || ')', ''), '; ') as why into x from public.platform_person_preview(e) p where p.part = 'IN THE WAY';
  if x.why is not null then raise exception 'Nothing was deleted. %', x.why; end if;
  if code is distinct from public.person_code(e) then raise exception 'Nothing was deleted: the preview is out of date, or it is of somebody else. Make it again and read it.'; end if;
  return public.do_erase(e, ids[1], 'deleted-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20) || '@deleted.invalid', clock_timestamp(), jsonb_build_object('ref', ref, 'shown', shown));
end $$;
-- A request that was not carried out, so that it can be found again and nobody is asked twice: its number and why. No name, no address.
create or replace function platform_not_deleted(ref text, why text) returns text language plpgsql security definer set search_path = '' as $$
begin
  if public.audit_actor() <> '(SQL editor)' then raise exception 'Only Oxley Tech can do that, in the SQL editor.' using errcode = '42501'; end if;
  if length(btrim(coalesce(ref, ''))) not between 3 and 60 or ref ~ '@' then raise exception 'Give the number of the request, without an address.'; end if;
  if coalesce(why, '') not in ('not shown to be theirs', 'two people claim it', 'asked by somebody else', 'their mailbox may be in other hands', 'a parent has to ask', 'taken back') then
    raise exception 'Why: ''not shown to be theirs'', ''two people claim it'', ''asked by somebody else'', ''their mailbox may be in other hands'', ''a parent has to ask'' or ''taken back''.'; end if;
  insert into public.lifecycle (kind, state, steps, done_at) values ('person', 'stopped', jsonb_build_object('ref', ref, 'refused', why), now());
  return format('%s is written down as not carried out: %s. Nothing was deleted.', ref, why);
end $$;

-- ===== 5: an association =====
-- request: where the verified request to go sooner is; why: their reason; approved: the owner's own words and the day, for this one case. All three are written down.
create or replace function platform_closing_sooner(aid text, request text, why text, approved text) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle := public.closing_of(aid);
begin
  if length(btrim(coalesce(request, ''))) < 5 or length(btrim(coalesce(why, ''))) < 10 or length(btrim(coalesce(approved, ''))) < 10 or concat(request, why, approved) ~ '@' then
    raise exception 'The 14 days stay. Fewer take three things, each in a few words and without an address: where their verified request is, why, and the owner''s approval of this case.'; end if;
  update public.lifecycle set steps = steps || jsonb_build_object('sooner', jsonb_build_object('request', left(request, 200), 'why', left(why, 200), 'approved', left(approved, 200))) where id = l.id;
  return 'The 14 days no longer hold it back.';
end $$;
-- As in 0088, but the file is named when it is locked, some minutes after the moment it holds: so half an hour after the association was made read-only, not straight after.
create or replace function platform_closing_backup(aid text, file text) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle := public.closing_of(aid); made timestamptz;
begin
  if file !~ '^\d{4}-\d{2}-\d{2}-\d{4}\.tar\.age$' then raise exception 'The name of the backup file, like 2027-01-31-0230.tar.age'; end if;
  made := to_timestamp(left(file, 15), 'YYYY-MM-DD-HH24MI')::timestamp at time zone 'Australia/Sydney';
  if (made - interval '1 hour') at time zone 'Australia/Sydney' = made at time zone 'Australia/Sydney' then made := made - interval '1 hour'; end if;      -- the hour that comes twice when the clocks go back: the first one
  if made > now() + interval '5 minutes' or made < now() - interval '36 hours' then raise exception 'That backup is not of the last 36 hours.'; end if;
  if made < l.asked_at + interval '30 minutes' then raise exception 'That backup may hold the moment before the association was read-only. Name one made at least half an hour after that.'; end if;
  update public.lifecycle set steps = steps || jsonb_build_object('backup', file, 'backup_at', made) where id = l.id;
  return 'Written down.';
end $$;
-- As in 0088, from the exact moment.
create or replace function erase_association(aid text, at timestamptz) returns jsonb language plpgsql security definer set search_path = '' as $$
declare cut date := public.assoc_day(aid, at); told jsonb := '{}'; n bigint; x record; c jsonb; last_season text;
begin
  select s.id into last_season from public.seasons s where s.association_id = aid order by s.updated_at desc limit 1;      -- the one My statistics counts pull-outs in
  for x in select o.email from public.only_here(aid) o loop perform public.erase_person(x.email, 'deleted-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20) || '@deleted.invalid', null, at); told := jsonb_set(told, '{people}', to_jsonb(coalesce((told ->> 'people')::int, 0) + 1)); end loop;
  for x in select q.id, q.request from public.mail_queue q where q.association_id = aid loop if x.request is not null then perform public.take_back_request(x.request); end if; end loop;
  delete from public.mail_queue q where q.association_id = aid;
  perform public.playhq_link_remove(aid);                                    -- its key in the Vault too
  -- what was never played, and what was never published of it
  delete from public.games g where g.association_id = aid and not exists (select 1 from public.game_days d where d.association_id = aid and d.game_id = g.id and d.date < cut); get diagnostics n = row_count; told := told || jsonb_build_object('games_to_come', n);
  delete from public.rounds r where r.association_id = aid and not exists (select 1 from public.games g where g.association_id = aid and g.round_id = r.id);
  update public.rounds r set data = (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(r.data) d(k, v) where k in ('dates', 'publishedAt', 'publishedAlloc', 'formats', 'season', 'changedAt', 'starts')) where r.association_id = aid;
  delete from public.game_notes g where g.association_id = aid; delete from public.round_reopens r where r.association_id = aid; delete from public.report_reopens r where r.association_id = aid;
  -- pull-outs are counted; why, and answers to dates, are not needed for it
  update public.withdrawals w set data = (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(w.data) d(k, v) where k in ('games', 'name', 'createdAt')) where w.association_id = aid;
  for x in select v.season_id, v.email, (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('roundId', y.c -> 'roundId', 'gameId', y.c -> 'gameId', 'comp', y.c -> 'comp', 'date', y.c -> 'date', 'at', y.c -> 'at')) order by y.i)
        from jsonb_array_elements(case when jsonb_typeof(v.data -> 'declined') = 'array' then v.data -> 'declined' else '[]' end) with ordinality y(c, i) where jsonb_typeof(y.c) = 'object' and y.c ->> 'date' < cut::text) as past from public.availability v where v.association_id = aid loop
    if x.past is null then delete from public.availability v where v.association_id = aid and v.season_id = x.season_id and v.email = x.email;
    else update public.availability v set data = jsonb_build_object('declined', x.past) where v.association_id = aid and v.season_id = x.season_id and v.email = x.email; end if;
  end loop;
  delete from public.meetings m where m.association_id = aid and not exists (select 1 from public.meeting_minutes k where k.association_id = aid and k.meeting_id = m.id and k.published_at is not null);
  delete from public.meeting_links m where m.association_id = aid; delete from public.meeting_keys m where m.association_id = aid; update public.meetings m set link = null where m.association_id = aid and m.link is not null and m.mode = 'in_person';
  -- the people: whoever has a past here keeps the link to it, and nothing else of the membership
  delete from public.member_answers a where a.association_id = aid; delete from public.invite_details a where a.association_id = aid;
  delete from public.memberships m where m.association_id = aid and not exists (select 1 from public.appointments p where p.association_id = aid and p.pid = m.pid) and not exists (select 1 from public.match_reports p where p.association_id = aid and p.pid = m.pid)
     and not exists (select 1 from public.withdrawals p where p.association_id = aid and p.pid = m.pid); get diagnostics n = row_count; told := told || jsonb_build_object('memberships_gone', n);
  update public.memberships m set active = false, approved = false, non_member = true, membership = null, member_since = null, wants_to_umpire = null, deactivated = null, suspended = null, answers = null, joined_year = null, details_shared = false, invite = null where m.association_id = aid; get diagnostics n = row_count; told := told || jsonb_build_object('memberships_kept', n);
  delete from public.membership_ends m where m.association_id = aid; delete from public.membership_years m where m.association_id = aid;
  delete from public.officers o where o.association_id = aid; delete from public.association_settings s where s.association_id = aid; delete from public.association_flags s where s.association_id = aid;
  update public.seasons s set data = jsonb_strip_nulls(jsonb_build_object('id', s.data -> 'id', 'name', s.data -> 'name', 'manual', s.data -> 'manual')) where s.association_id = aid;
  delete from public.sync_runs s where s.association_id = aid; delete from public.daily_adds s where s.association_id = aid; delete from public.import_turns s where s.association_id = aid; delete from public.playhq_use s where s.association_id = aid; delete from public.playhq_turns s where s.association_id = aid;
  select a.config into c from public.associations a where a.id = aid;
  update public.associations a set plan = 'closed', notify_email = null, site = null, playhq_org_id = null, created_by = null,
    config = jsonb_strip_nulls(jsonb_build_object('timezone', c -> 'timezone', 'groups', c -> 'groups', 'gradeGroups', c -> 'gradeGroups', 'gradeComps', c -> 'gradeComps', 'reportForm', c -> 'reportForm', 'season', last_season, 'closed', cut)
      || case when c #> '{membership,yearStart}' is not null then jsonb_build_object('membership', jsonb_build_object('yearStart', c #> '{membership,yearStart}')) else '{}' end) where a.id = aid;
  return told;
end $$;
create or replace function do_close(l public.lifecycle, at timestamptz, ref text, line jsonb default null) returns text language plpgsql security definer set search_path = '' as $$
declare cut date := public.assoc_day(l.target, at); told jsonb; past text; still text;
  facts constant text := $q$select md5(concat_ws('|', (select string_agg(concat_ws(',', x.game_id, x.date, x.slot_index, x.pid, x.name, x.status), ';' order by x.game_id, x.date, x.slot_index) from public.appointments x where x.association_id = $1 and x.date < $2),
    (select string_agg(concat_ws(',', x.game_id, x.pid, x.data::text), ';' order by x.game_id, x.pid) from public.match_reports x where x.association_id = $1), (select string_agg(x.id || (x.data -> 'publishedAlloc')::text, ';' order by x.id) from public.rounds x where x.association_id = $1 and x.published and x.end_date < $2),
    (select count(*) from public.game_days d where d.association_id = $1 and d.date < $2)))$q$;
begin
  update public.lifecycle set state = 'running', tx = pg_current_xact_id()::text where id = l.id; perform set_config('su.lifecycle', l.id::text, true);
  execute facts into past using l.target, cut;
  told := public.erase_association(l.target, at);
  execute facts into still using l.target, cut;                              -- the past, read again: the same to the letter, or nothing of this happened
  if past is distinct from still then raise exception 'Nothing was closed: past games or reports would have changed. This needs looking at.'; end if;
  perform public.note_action(l.target, 'CLOSE', 'associations', l.target, jsonb_build_object('outcome', 'done', 'reason', ref));
  update public.lifecycle set state = 'done', done_at = clock_timestamp(), tx = null, counts = told, steps = steps || jsonb_build_object('cut', cut, 'at', public.iso_time(at), 'n', coalesce((line ->> 'n')::int, public.lifecycle_next())) where id = l.id returning * into l;
  perform set_config('su.lifecycle', '', true); if to_regclass('pg_temp.erasing') is not null then drop table pg_temp.erasing; end if;
  return public.lifecycle_line(l);
end $$;
create or replace function platform_close(aid text, its_name text, code text) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle; x record;
begin
  perform public.lifecycle_allowed();
  perform pg_advisory_xact_lock(hashtextextended('lifecycle', 0)); perform set_config('lock_timeout', '5s', true);
  select * into x from public.associations a where a.id = aid for update;
  if x.id is null then raise exception 'There is no association %.', aid; end if;
  if x.plan = 'closed' then return 'Nothing to do: it is closed already.'; end if;
  if x.name is distinct from its_name then raise exception 'Nothing was closed: that is not the name of %.', aid; end if;
  l := public.closing_of(aid);
  select string_agg(p.what, '; ') as why into x from public.platform_closing_preview(aid) p where p.part = 'IN THE WAY';
  if x.why is not null then raise exception 'Nothing was closed. %', x.why; end if;
  if code is distinct from public.closing_code(aid) then raise exception 'Nothing was closed: the preview is out of date. Make it again and read it.'; end if;
  return public.do_close(l, clock_timestamp(), l.steps ->> 'ref');
end $$;

-- ===== 1: after a restore =====
-- The owner's list as it was pasted, line by line: what each says, and whether it is whole. Quotes and columns that a spreadsheet or the SQL editor put around a line do no harm.
create or replace function lines_of(list text) returns table (pos int, n int, j jsonb, whole boolean) language plpgsql immutable set search_path = '' as $$
declare x record; t text;
begin
  for x in select v, i from regexp_split_to_table(coalesce(list, ''), E'\r?\n') with ordinality z(v, i) where btrim(v) <> '' loop
    pos := x.i; j := null; whole := false; t := substring(x.v from '\{.*\}');
    begin
      j := t::jsonb; exception when others then begin j := replace(t, '""', '"')::jsonb; exception when others then j := null; end; end;
    whole := coalesce(j ->> 'v' = '2' and j ->> 'check' = left(md5((j - 'check')::text), 10) and j ->> 'kind' in ('person', 'association') and (j ->> 'n') ~ '^[1-9][0-9]{0,8}$' and j ->> 'at' ~ '^\d{4}-\d\d-\d\dT[0-9:.]+Z$', false); n := case when whole then (j ->> 'n')::int end;
    return next;
  end loop;
end $$;
-- Whether what a line took away is in this database (again).
create or replace function line_is_here(j jsonb) returns boolean language sql stable security definer set search_path = '' as $$
  select case j ->> 'kind' when 'association' then exists (select 1 from public.associations a where a.id = j ->> 'id' and a.plan <> 'closed' and a.created_at = (j ->> 'made')::timestamptz)
    else exists (select 1 from auth.users u where u.id = (j ->> 'uid')::uuid) or exists (select 1 from public.events v where v.who = (j ->> 'uid')::uuid) or exists (select 1 from public.usage_people v where v.who = (j ->> 'uid')::uuid) or exists (select 1 from public.usage_days v where v.who = (j ->> 'uid')::uuid)
      or exists (select 1 from jsonb_array_elements_text(j -> 'links') k(v) join public.memberships m on m.association_id = split_part(k.v, '|', 1) and m.pid = split_part(k.v, '|', 2) where m.email not like '%@deleted.invalid') end $$;
-- One line, done again. It goes by random numbers alone, so whoever has registered since, with the same address or the same name, is never touched.
create or replace function repeat_line(j jsonb) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle; es text[]; e text; ids uuid[]; x record; told text := ''; account uuid := (j ->> 'uid')::uuid; moment timestamptz := (j ->> 'at')::timestamptz;
begin
  if j ->> 'kind' = 'association' then
    select * into x from public.associations a where a.id = j ->> 'id' for update;
    if x.id is null then return 'Nothing to do: it is not in this database.'; end if;
    if x.plan = 'closed' then return 'Nothing to do: it is closed already.'; end if;
    if x.created_at is distinct from (j ->> 'made')::timestamptz then raise exception 'Another association has this id. Nothing was changed: ask Claude.'; end if;
    update public.associations a set plan = 'suspended' where a.id = x.id and a.plan <> 'suspended';
    update public.lifecycle y set state = 'stopped', done_at = now() where y.kind = 'association' and y.target = x.id and y.state = 'asked';
    insert into public.lifecycle (kind, target, steps) values ('association', x.id, jsonb_build_object('ref', 'repeated after a restore', 'made', x.created_at)) returning * into l;
    perform public.do_close(l, moment, 'repeated after a restore', j);
    return 'Closed again.';
  end if;
  select array_agg(distinct z.e) into es from (select lower(u.email) as e from auth.users u where u.id = account
    union select m.email from jsonb_array_elements_text(j -> 'links') k(v) join public.memberships m on m.association_id = split_part(k.v, '|', 1) and m.pid = split_part(k.v, '|', 2) where m.email not like '%@deleted.invalid') z;
  if es is null then
    if account is not null and public.erase_usage(account) > 0 then return 'Deleted again: only usage counts were left.'; end if;
    return 'Nothing to do: this account is not in this database.'; end if;
  if cardinality(es) > 1 then raise exception 'These numbers lead to more than one address. Nothing was changed: ask Claude.'; end if;
  e := es[1]; perform 1 from public.people p where p.email = e for update; perform 1 from public.memberships m where m.email = e for update;
  select array_agg(u.id) into ids from auth.users u where lower(u.email) = e;
  if cardinality(ids) > 1 or (ids is not null and account is not null and ids[1] is distinct from account) then raise exception 'Another account has this address now. Nothing was changed: ask Claude.'; end if;
  -- What stops a first deletion does not stop this one: it was all settled then, and an older backup only doesn't know. It is said, so that the association can put it right.
  select coalesce(string_agg(format(' %s has no Full Admin now: one is named before it is used.', p.name), ''), '') into told from public.places_of(e, moment) p where p.only_admin;
  perform public.do_erase(e, coalesce(account, ids[1]), j ->> 'as', moment, '{"ref": "repeated after a restore"}', j);
  return 'Deleted again.' || coalesce((select y.counts ->> 'taken_off' from public.lifecycle y where y.kind = 'person' and y.placeholder = j ->> 'as' and y.state = 'done' limit 1), '') || told;
end $$;
-- The whole list, pasted as it is, every time: which backup it was, and at what hour, does not matter. Associations first, then people; each on its own, so that one that can't be
-- done does not hold up the others. What is done already stays as it is. Nobody signs in before the last line says FINISHED.
create or replace function platform_repeat_list(list text) returns table (line text, what text, answer text) language plpgsql security definer set search_path = '' as $$
declare x record; bad int := 0; missing text; told text;
begin
  perform public.lifecycle_allowed();
  if not exists (select 1 from public.lines_of(list)) then raise exception 'There is no line in this. Paste the whole list between the two quotes.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('lifecycle', 0)); perform set_config('lock_timeout', '5s', true);
  for x in select min(z.pos) as pos, z.n, z.j, z.whole from public.lines_of(list) z group by z.n, z.j, z.whole, case when z.whole then 0 else z.pos end order by z.whole, z.j ->> 'kind', z.n, 1 loop
    line := coalesce(x.n::text, 'row ' || x.pos); what := case when x.whole then x.j ->> 'kind' else '?' end;
    if not x.whole then answer := 'NOT DONE: this line is not whole. Copy it again from your list.';
    else begin answer := public.repeat_line(x.j); exception when others then answer := 'NOT DONE: ' || sqlerrm; end;
      if answer not like 'NOT DONE%' and public.line_is_here(x.j) then answer := 'NOT DONE: it is still here. Ask Claude.'; end if; end if;
    if answer like 'NOT DONE%' then bad := bad + 1; end if;
    return next;
  end loop;
  select string_agg(s.n::text, ', ' order by s.n) into missing from generate_series(1, (select max(z.n) from public.lines_of(list) z)) s(n)
   where not exists (select 1 from public.lines_of(list) z where z.n = s.n) and not exists (select 1 from public.lifecycle l where l.state = 'done' and (l.steps ->> 'n')::int = s.n);
  for x in select z.n from public.lines_of(list) z where z.whole group by 1 having count(distinct z.j) > 1 loop
    bad := bad + 1; line := x.n::text; what := '?'; answer := 'LOOK: two different lines have this number. Both were done. Ask Claude.'; return next; end loop;
  line := '';
  if missing is not null then what := 'NOT FINISHED'; answer := format('Your list has no line %s. Somebody who was deleted may be back. Look for it (docs/LEAVING.md, section 6), then paste the whole list again.', missing);
  elsif bad > 0 then what := 'NOT FINISHED'; answer := format('%s need looking at. Nobody signs in yet.', bad);
  else what := 'FINISHED'; answer := 'Everybody and everything on this list is gone from this database.'; end if;
  return next;
end $$;
-- Reads only, and needs no opening: what of the list is in this database. Before, to see what there is to do; after, to check it; and on any day.
create or replace function platform_repeat_check(list text) returns table (line text, what text, answer text) language sql stable security definer set search_path = '' as $$
  select coalesce(z.n::text, 'row ' || z.pos), case when z.whole then z.j ->> 'kind' else '?' end, case when not z.whole then 'This line is not whole' when public.line_is_here(z.j) then 'STILL HERE' else 'gone' end from public.lines_of(list) z order by z.pos $$;

-- ===== an email that was asked for but not sent =====
-- pg_net's own outbox is not a documented way in: if it ever changes, this says "not known" and the email counts as sent, instead of stopping the emails.
create or replace function take_back_request(req bigint) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  delete from net.http_request_queue where id = req;
  return found;
exception when others then return false;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure::text as name from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('assoc_day', 'platform_files', 'address_places', 'lifecycle_line', 'lifecycle_next', 'iso_time', 'places_of', 'person_code', 'platform_person_preview', 'erase_usage', 'erase_person', 'take_off', 'do_erase', 'platform_delete_person',
      'platform_not_deleted', 'platform_closing_sooner', 'platform_closing_backup', 'erase_association', 'do_close', 'platform_close', 'lines_of', 'line_is_here', 'repeat_line', 'platform_repeat_list', 'platform_repeat_check', 'take_back_request') loop
    execute 'revoke execute on function ' || f.name || ' from public, anon, authenticated, service_role'; end loop;
end $$;
