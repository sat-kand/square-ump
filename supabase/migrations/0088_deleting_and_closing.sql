-- Deleting a person (PRO-9), and the export and closing of an association (ASC-7), for Oxley Tech alone, in the SQL editor. Run it after 0087; the app does not change with it.
-- Safe to run more than once. Running it deletes and closes nobody: each step is a call of its own, and the last ones do nothing until the owner has opened them for 24 hours:
--     select vault.create_secret('yes', 'lifecycle_open', 'Deleting and closing, for 24 hours');      -- a day later: docs/LEAVING.md, section 2
-- What stays is the cricket: games, who umpired them, pull-outs, match reports, and the names on them. Everything else about the person or the association goes.
-- Who reads what does not widen: nothing here can be called by anyone using the app, nor by the app's server key.

-- ===== shared =====
create or replace function lifecycle_allowed() returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.audit_actor() <> '(SQL editor)' or coalesce(current_setting('request.jwt.claims', true), '') not in ('', '{}') then raise exception 'Only Oxley Tech can do that, in the SQL editor.' using errcode = '42501'; end if;
  if not exists (select 1 from vault.decrypted_secrets s where s.name = 'lifecycle_open' and s.decrypted_secret = 'yes' and s.updated_at > now() - interval '24 hours') then
    raise exception 'Deleting and closing are switched off. They are opened for 24 hours at a time (docs/LEAVING.md, section 2).'; end if;
end $$;
-- An address as a whole word, in a row written out as text. Not a longer address that ends or begins with it.
create or replace function names_address(row_text text, e text) returns boolean language sql immutable set search_path = '' as $$
  select row_text ~* ('(^|[^[:alnum:]._%+-])' || regexp_replace(e, '([^[:alnum:]@])', '\\\1', 'g') || '($|[^[:alnum:].-]|\.($|[^[:alnum:]]))') $$;
-- Takes an address out of what an association keeps about itself (who chose which game, who saved what), and leaves the rest as it is.
create or replace function without_address(j jsonb, e text, instead text) returns jsonb language sql immutable set search_path = '' as $$
  select case when j is null or not public.names_address(j::text, e) then j
              else regexp_replace(j::text, '(^|[^[:alnum:]._%+-])' || regexp_replace(e, '([^[:alnum:]@])', '\\\1', 'g') || '(?=$|[^[:alnum:].-])', '\1' || instead, 'gi')::jsonb end $$;
-- Every place that still holds an address. by_hand: text a person wrote, and the change history, which goes by itself after 400 days.
create or replace function address_places(e text) returns table (place text, n bigint, by_hand boolean) language plpgsql stable security definer set search_path = '' as $$
declare t record;
begin
  for t in select c.relname::text as name from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1 loop
    execute format('select count(*) from public.%I t where public.names_address(t::text, $1)', t.name) into n using e;
    if n > 0 then place := t.name; by_hand := t.name in ('audit_log', 'match_reports', 'meetings', 'meeting_minutes', 'feedback'); return next; end if;
  end loop;
  select count(*) into n from auth.users u where lower(u.email) = e;
  if n > 0 then place := 'the sign-in account'; by_hand := false; return next; end if;
end $$;
-- A line for the owner's own list, kept outside the database: random numbers only. The check catches a line that was copied badly.
create or replace function lifecycle_line(l public.lifecycle) returns text language sql stable security definer set search_path = '' as $$
  select (x.j || jsonb_build_object('check', left(md5(x.j::text), 10)))::text from (select jsonb_build_object('v', 1, 'kind', l.kind, 'on', coalesce(l.steps ->> 'cut', to_char(l.done_at, 'YYYY-MM-DD')))
      || case l.kind when 'person' then jsonb_build_object('uid', l.uid, 'links', l.links, 'as', l.placeholder) else jsonb_build_object('id', l.target, 'made', l.steps ->> 'made') end as j) x $$;
create or replace function platform_lines() returns table (done timestamptz, line text) language sql stable security definer set search_path = '' as $$ select l.done_at, public.lifecycle_line(l) from public.lifecycle l where l.state = 'done' order by l.id $$;

-- ===== a person =====
-- What there is of them in each association. past: what has to keep their name. to_come: published games from that day on.
create or replace function person_places(e text, cut date default null) returns table (aid text, pid text, name text, games bigint, reports bigint, pull_outs bigint, drafts bigint, to_come bigint, only_admin boolean, past boolean, standing text) language sql stable security definer set search_path = '' as $$
  select m.association_id, m.pid, a.name, g.n, r.n, w.n, d.n, f.n, false, g.n + o.n + r.n + w.n + p.n > 0,
         case when coalesce(m.suspended, false) then 'suspended' when coalesce(m.rejected, false) then 'turned down' when public.on_members_list(m) then 'member' when m.invite = 'pending' then 'invited' when coalesce(m.non_member, false) then 'former or not a member' else 'waiting' end
    from public.memberships m join public.associations a on a.id = m.association_id cross join lateral (select coalesce(cut, public.assoc_today(a.id)) as today) t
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
-- Two different states of the same person give two different codes, so a preview that is out of date can't be used.
create or replace function person_code(e text) returns text language sql stable security definer set search_path = '' as $$
  select left(md5(concat_ws('|', e, (select string_agg(u.id::text, ',' order by u.id) from auth.users u where lower(u.email) = e), (select md5(p::text) from public.people p where p.email = e),
    (select md5(string_agg(x::text, ',' order by x.aid, x.pid)) from public.person_places(e) x), (select md5(string_agg(m::text, ',' order by m.association_id)) from public.memberships m where m.email = e))), 8) $$;
-- Reads only. What is this, whose is it, what stays, what goes, what is in the way; and the code that says this preview was seen.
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
  for x in select * from public.person_places(e) order by aid, pid nulls first loop
    return query values ('Where', x.name, x.standing, 1::bigint);
    if x.only_admin then stop := stop + 1; return query values ('IN THE WAY', x.name, 'The only Full Admin: another one is named first', 1::bigint); end if;
    if x.to_come > 0 then stop := stop + 1; return query values ('IN THE WAY', x.name, 'Published games to come: they pull out, or the association takes them off', x.to_come); end if;
    if x.past then return query values ('Stays', x.name, 'Games umpired, with the name', x.games), ('Stays', x.name, 'Match reports, with the name', x.reports), ('Stays', x.name, 'Pull-outs, without the reason', x.pull_outs); end if;
    if x.pid is not null and not x.past then return query values ('Goes', x.name, 'The membership, name and all: no game, report or pull-out needs it', 1::bigint); end if;
    if x.drafts > 0 then return query values ('Goes', x.name, 'Places on games to come that were never published', x.drafts); end if;
  end loop;
  if exists (select 1 from public.platform_admins a where a.email = e) then stop := stop + 1; return query values ('IN THE WAY', null::text, 'This is the platform owner', 1::bigint); end if;
  if accounts > 1 then stop := stop + 1; return query values ('IN THE WAY', null::text, 'More than one sign-in account has this address', accounts::bigint); end if;
  return query
    select 'Stays', null::text, 'Attendance in published minutes, with the name', count(*) from public.meeting_attendance t join public.meeting_minutes n on n.association_id = t.association_id and n.meeting_id = t.meeting_id and n.published_at is not null where t.email = e having count(*) > 0
    union all select 'Stays', null, 'That a parent or guardian agreed, without name or address (to be settled with a lawyer)', count(*) from public.terms_acceptances t where t.email = e and t.guardian having count(*) > 0
    union all select 'Goes', null, 'Email, mobile, date of birth, address, accreditation, sign-in', 1
    union all select 'Goes', null, 'Availability, and replies to meetings without published minutes', (select count(*) from public.availability t where t.email = e) + (select count(*) from public.meeting_attendance t where t.email = e)
    union all select 'Goes', null, 'Reports and suggestions sent to Oxley Tech: read the open ones first', count(*) from public.feedback t where t.email = e having count(*) > 0
    union all select 'Goes', null, 'Admin rights', count(*) from public.officers t where t.email = e having count(*) > 0
    union all select 'Goes', a.name, 'The association''s own contact or alert address: ask it for another', 1 from public.associations a where lower(a.notify_email) = e or lower(a.config #>> '{contact,email}') = e
    union all select 'Goes', a.name, 'A place on its list of office bearers', 1 from public.associations a join public.memberships m on m.association_id = a.id and m.email = e
         where jsonb_path_exists(a.config, '$.bearers[*] ? (@.pid == $p)', jsonb_build_object('p', m.pid))
    union all select 'To look at by hand', null, t.place || case when t.place = 'audit_log' then ': the change history, which goes by itself after about 400 days' else ': the address is in text somebody wrote' end, t.n from public.address_places(e) t where t.by_hand
         and not (t.place = 'match_reports' and not exists (select 1 from public.match_reports r where r.email <> e and public.names_address(r::text, e))) and not (t.place = 'feedback' and not exists (select 1 from public.feedback r where r.email <> e and public.names_address(r::text, e)))
    union all select 'To look at by hand', null, 'The name in reports that others wrote, or in minutes', (select count(*) from public.match_reports r where r.email <> e and position(lower(me.name) in lower((r.data -> 'answers')::text)) > 0)
         + (select count(*) from public.meeting_minutes r where position(lower(me.name) in lower(r.items::text)) > 0) where length(btrim(coalesce(me.name, ''))) > 3
    union all select 'To look at by hand', a.name, 'The name among its office bearers, not linked to the account: its Full Admin takes it off', 1 from public.associations a join public.memberships m on m.association_id = a.id and m.email = e
         where exists (select 1 from jsonb_array_elements(case when jsonb_typeof(a.config -> 'bearers') = 'array' then a.config -> 'bearers' else '[]' end) b where lower(btrim(b ->> 'name')) = lower(btrim(me.name)) and b ->> 'pid' is distinct from m.pid);
  return query values ('CODE', null::text, case when stop > 0 then 'None: see what is in the way' else public.person_code(e) end, stop::bigint);
end $$;

-- The deletion itself. Called only by the two functions below it, which have looked at everything first.
create or replace function erase_person(e text, ph text, account uuid, cut date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare x record; keep_name boolean := false; told jsonb := '{}'; n bigint; who text; t record; conf jsonb;
begin
  select nullif(btrim(p.name), '') into who from public.people p where p.email = e;
  create temp table if not exists erasing (aid text, pid text, past boolean) on commit drop; delete from pg_temp.erasing;
  insert into pg_temp.erasing select p.aid, p.pid, p.past from public.person_places(e, cut) p where p.pid is not null;
  keep_name := exists (select 1 from pg_temp.erasing z where z.past)
    or exists (select 1 from public.meeting_attendance a join public.meeting_minutes m on m.association_id = a.association_id and m.meeting_id = a.meeting_id and m.published_at is not null where a.email = e);
  if keep_name then insert into public.people (email, first_name, last_name, name) select ph, p.first_name, p.last_name, p.name from public.people p where p.email = e on conflict do nothing; end if;

  -- what is waiting to be sent, and what is not yet published
  for t in select q.id, q.request from public.mail_queue q where q.to_email = e or q.sender = e or exists (select 1 from pg_temp.erasing z where z.aid = q.association_id and z.pid = q.message ->> 'pid') loop
    if t.request is not null then perform public.take_back_request(t.request); end if; delete from public.mail_queue q where q.id = t.id; end loop;
  delete from public.appointments a using pg_temp.erasing z where a.association_id = z.aid and a.pid = z.pid and a.date >= cut and a.status <> 'published'; get diagnostics n = row_count; told := told || jsonb_build_object('drafts', n);
  -- the membership: gone, or the name on the past and nothing more
  delete from public.member_answers a where a.email = e; delete from public.invite_details a where a.email = e;
  delete from public.memberships m using pg_temp.erasing z where m.association_id = z.aid and m.pid = z.pid and m.email = e and not z.past;
  update public.memberships m set email = ph, active = false, approved = false, non_member = true, membership = null, member_since = null, wants_to_umpire = null, deactivated = null, rejected = null, suspended = null,
      answers = null, renewed_year = null, joined_year = null, details_shared = false, invite = null from pg_temp.erasing z where m.association_id = z.aid and m.pid = z.pid and m.email = e; get diagnostics n = row_count; told := told || jsonb_build_object('memberships_kept', n);
  update public.match_reports r set email = ph, data = r.data - 'email' where r.email = e; get diagnostics n = row_count; told := told || jsonb_build_object('reports_kept', n);
  update public.withdrawals w set email = ph, data = (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(w.data) d(k, v) where k in ('games', 'name', 'createdAt', 'handledAt', 'dismissed', 'freed')) where w.email = e; get diagnostics n = row_count; told := told || jsonb_build_object('pull_outs_kept', n);
  -- of their answers only which games they pulled out of stays: the statistics count them
  for t in select v.association_id, v.season_id, (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('roundId', c -> 'roundId', 'gameId', c -> 'gameId', 'comp', c -> 'comp', 'date', c -> 'date', 'at', c -> 'at')) order by i)
        from jsonb_array_elements(case when jsonb_typeof(v.data -> 'declined') = 'array' then v.data -> 'declined' else '[]' end) with ordinality y(c, i) where jsonb_typeof(c) = 'object' and c ->> 'date' < cut::text) as past, z.past as keeps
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
  if account is not null then
    update public.events v set who = null where v.who = account; delete from public.usage_sessions v where v.who = account; delete from public.usage_days v where v.who = account; delete from public.usage_people v where v.who = account; delete from public.usage_features v where v.who = account;
  end if;
  update public.terms_acceptances a set email = ph where a.email = e and a.guardian; delete from public.terms_acceptances a where a.email = e;
  delete from public.people p where p.email = e;                             -- the lists of past years go with it
  -- the sign-in, its open sessions, and Supabase's own log of them. What only a hosted project has is looked for first.
  if account is not null then
    if to_regclass('auth.flow_state') is not null then execute 'delete from auth.flow_state where user_id = $1' using account; end if;
    if to_regclass('auth.audit_log_entries') is not null then execute 'delete from auth.audit_log_entries where payload ->> ''actor_id'' = $1 or lower(payload ->> ''actor_username'') = $2' using account::text, e; end if;
    if exists (select 1 from information_schema.columns c where c.table_schema = 'storage' and c.table_name = 'objects' and c.column_name = 'owner_id') then execute 'update storage.objects set owner = null, owner_id = null where owner_id = $1' using account::text; end if;
    delete from auth.users u where u.id = account;
  end if;
  return told || jsonb_build_object('name_kept', keep_name);
end $$;
-- Shared by a first deletion and one that is repeated after a restore: one transaction, all of it or none.
create or replace function do_erase(e text, accounts uuid[], ph text, cut date, ref text) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle; told jsonb; x record;
begin
  insert into public.lifecycle (kind, uid, placeholder, links, state, steps, tx) values ('person', accounts[1], ph, (select coalesce(jsonb_agg(p.aid || '|' || p.pid order by p.aid), '[]') from public.person_places(e) p where p.pid is not null), 'running',
    jsonb_build_object('ref', ref, 'cut', cut), pg_current_xact_id()::text) returning * into l;
  perform set_config('su.lifecycle', l.id::text, true);
  create temp table if not exists erased_in on commit drop as select p.aid, count(*) filter (where p.past) as kept from public.person_places(e, cut) p group by 1;
  told := public.erase_person(e, ph, accounts[1], cut);
  select string_agg(a.place, ', ') into x from public.address_places(e) a where not a.by_hand;
  if x.string_agg is not null then raise exception 'Nothing was deleted: the address would be left in %. This needs looking at.', x.string_agg; end if;
  for x in select * from pg_temp.erased_in loop perform public.note_action(x.aid, 'ERASE', 'memberships', l.id::text, jsonb_build_object('outcome', 'done', 'reason', ref)); end loop;
  update public.lifecycle set state = 'done', done_at = now(), counts = told, tx = null where id = l.id returning * into l;
  perform set_config('su.lifecycle', '', true); drop table pg_temp.erased_in; drop table pg_temp.erasing;
  return public.lifecycle_line(l);
end $$;
create or replace function platform_delete_person(address text, code text, ref text) returns text language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(address)); ids uuid[]; x record;
begin
  perform public.lifecycle_allowed();
  if length(btrim(coalesce(ref, ''))) not between 3 and 60 or ref ~ '@' then raise exception 'Give the number of the request, without an address.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('lifecycle', 0)); perform set_config('lock_timeout', '5s', true);
  -- From here on nobody else changes this person. Whoever is doing so now is waited for, and then the code no longer fits.
  perform 1 from public.people p where p.email = e for update; perform 1 from public.memberships m where m.email = e order by m.association_id for update; perform 1 from public.officers o where o.email = e for update;
  select array_agg(z.id) into ids from (select u.id from auth.users u where lower(u.email) = e for update) z;
  if ids is null and not exists (select 1 from public.address_places(e) t where not t.by_hand) then return 'Nothing to do: there is nothing with this address.'; end if;
  select string_agg(p.what || coalesce(' (' || p.association || ')', ''), '; ') as why into x from public.platform_person_preview(e) p where p.part = 'IN THE WAY';
  if x.why is not null then raise exception 'Nothing was deleted. %', x.why; end if;
  if code is distinct from public.person_code(e) then raise exception 'Nothing was deleted: the preview is out of date, or it is of somebody else. Make it again and read it.'; end if;
  return public.do_erase(e, ids, 'deleted-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20) || '@deleted.invalid', (now() at time zone 'Australia/Sydney')::date, ref);
end $$;

-- ===== an association: the copy it gets =====
-- One row of one list. Members' details as its Full Admin sees them (only once the person shares them, or what the association entered itself); nothing of other associations,
-- of sign-in, of Oxley Tech's own notes or of keys. scripts/lifecycle/export.mjs turns it into files, on the owner's computer, from an opened backup.
create or replace function association_export(aid text) returns table (list text, n bigint, line jsonb) language sql stable security definer set search_path = '' as $$
  with a as (select x.*, public.assoc_zone(x.id) as zone from public.associations x where x.id = aid),
  who as (select m.pid, m.email, coalesce(nullif(btrim(p.name), ''), nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), '') as name, m.email like '%@deleted.invalid' as gone from public.memberships m left join public.people p on p.email = m.email where m.association_id = aid),
  rows(list, k, line) as (
    select 'association', '', jsonb_build_object('association_id', a.id, 'name', a.name, 'time_zone', a.zone, 'about', a.config ->> 'about', 'contact_name', a.config #>> '{contact,name}', 'contact_email', a.config #>> '{contact,email}', 'web_address', a.site, 'started_on', (a.created_at at time zone a.zone)::date) from a
    union all select 'office_bearers', lpad(i::text, 4, '0'), jsonb_build_object('role', b ->> 'role', 'name', b ->> 'name') from a, jsonb_array_elements(case when jsonb_typeof(a.config -> 'bearers') = 'array' then a.config -> 'bearers' else '[]' end) with ordinality y(b, i)
    union all select 'admins', o.email, jsonb_build_object('email', o.email, 'permissions', coalesce(array_to_string(o.perms, ', '), 'Full Admin'), 'added_on', (o.added_at at time zone a.zone)::date) from public.officers o, a where o.association_id = aid
    union all select 'members', w.name || m.pid, jsonb_build_object('person_id', m.pid, 'name', w.name, 'email', case when not w.gone then m.email end, 'status', case when w.gone then 'Account deleted' when coalesce(m.suspended, false) then 'Suspended' when coalesce(m.rejected, false) then 'Turned down' when public.on_members_list(m) then 'Member' when m.invite = 'pending' then 'Invited' when coalesce(m.non_member, false) then 'Not a member' else 'Waiting' end,
        'membership_type', case when public.on_members_list(m) then coalesce((select t ->> 'name' from jsonb_array_elements(case when jsonb_typeof(a.config #> '{membership,types}') = 'array' then a.config #> '{membership,types}' else '[]' end) t where t ->> 'key' = m.membership limit 1), nullif(a.config #>> '{membership,default}', ''), 'Member') end, 'member_since', m.member_since, 'renewed_year', m.renewed_year, 'mobile', case when m.details_shared then p.phone else d.data ->> 'phone' end, 'date_of_birth', case when m.details_shared then p.dob::text else d.data ->> 'dob' end,
        'address', case when m.details_shared then p.address else d.data ->> 'address' end, 'accreditation', case when m.details_shared then p.accreditation else d.data ->> 'accreditation' end, 'accreditation_provider', case when m.details_shared then p.accreditation_provider else d.data ->> 'accreditation_provider' end, 'answers', (select jsonb_object_agg(coalesce((select c ->> 'label' from jsonb_array_elements(case when jsonb_typeof(a.config #> '{joining,custom}') = 'array' then a.config #> '{joining,custom}' else '[]' end || case when jsonb_typeof(a.config #> '{joining,bank}') = 'array' then a.config #> '{joining,bank}' else '[]' end) c where c ->> 'key' = k.key limit 1), k.key), k.value)
          from jsonb_each(case when jsonb_typeof(n.data) = 'object' then n.data else '{}' end) k))
      from public.memberships m cross join a join who w on w.pid = m.pid left join public.people p on p.email = m.email left join public.invite_details d on d.association_id = aid and d.email = m.email left join public.member_answers n on n.association_id = aid and n.email = m.email where m.association_id = aid
    union all select 'membership_years', y.year || y.last_name || y.pid, jsonb_build_object('year_starting', y.year, 'person_id', y.pid, 'first_name', y.first_name, 'last_name', y.last_name, 'membership_type', y.type_name) from public.membership_years y where y.association_id = aid
    union all select 'seasons', s.id, jsonb_build_object('season_id', s.id, 'name', coalesce(s.name, s.data ->> 'name')) from public.seasons s where s.association_id = aid
    union all select 'games', to_char(d.date, 'YYYYMMDD') || g.id || d.day_no, jsonb_build_object('game_id', g.id, 'season', r.data #>> '{season,name}', 'round', coalesce(nullif(r.title, ''), g.round_name), 'competition', g.comp, 'grade', g.grade, 'format', g.format, 'home', g.home_name, 'away', g.away_name, 'day', d.day_no, 'date', d.date,
        'start_time', d.start_time, 'ground', d.ground, 'status', g.status, 'taken_off', coalesce(g.removed, false), 'round_published', r.published) from public.games g join public.rounds r on r.association_id = aid and r.id = g.round_id left join public.game_days d on d.association_id = aid and d.game_id = g.id where g.association_id = aid
    union all select 'appointments', to_char(x.date, 'YYYYMMDD') || x.game_id || x.slot_index, jsonb_build_object('game_id', x.game_id, 'date', x.date, 'place', x.slot_index + 1, 'role', 'Umpire ' || x.slot_index + 1, 'person_id', x.pid, 'umpire', x.name, 'chose_it_themselves', x.player_umpire, 'status', x.status) from public.appointments x where x.association_id = aid
    union all select 'pull_outs', w.created_at || w.id, jsonb_build_object('person_id', w.pid, 'umpire', h.name, 'pulled_out_at', to_char(w.created_at at time zone a.zone, 'YYYY-MM-DD HH24:MI'), 'games', (select jsonb_agg(jsonb_build_object('game_id', c -> 'gameId', 'date', c -> 'date')) from jsonb_array_elements(case when jsonb_typeof(w.data -> 'games') = 'array' then w.data -> 'games' else '[]' end) c))
      from public.withdrawals w cross join a left join who h on h.pid = w.pid where w.association_id = aid
    union all select 'match_reports', to_char(t.game_date, 'YYYYMMDD') || t.game_id || t.pid, jsonb_build_object('game_id', t.game_id, 'game_date', t.game_date, 'person_id', t.pid, 'umpire', coalesce(t.data ->> 'name', h.name), 'sent_at', to_char(t.submitted_at at time zone a.zone, 'YYYY-MM-DD HH24:MI'), 'answers', (select jsonb_object_agg(coalesce(q.label, k.key), k.value)
        from jsonb_each(case when jsonb_typeof(t.data -> 'answers') = 'object' then t.data -> 'answers' else '{}' end) k left join lateral (select z ->> 'label' as label from jsonb_array_elements(case when jsonb_typeof(t.data -> 'questions') = 'array' then t.data -> 'questions' else '[]' end || case when jsonb_typeof(a.config #> '{reportForm,questions}') = 'array' then a.config #> '{reportForm,questions}' else '[]' end) z where z ->> 'id' = k.key limit 1) q on true))
      from public.match_reports t cross join a left join who h on h.pid = t.pid where t.association_id = aid
    union all select 'availability', v.season_id || h.name || v.email || k.key, jsonb_build_object('season_id', v.season_id, 'person_id', h.pid, 'name', h.name, 'group', case when k.key like '%:%' then regexp_replace(k.key, ':[^:]*$', '') end, 'date', right(k.key, 10), 'answer', k.value #>> '{}') from public.availability v join who h on h.email = v.email
        cross join lateral jsonb_each(case when jsonb_typeof(v.data -> 'days') = 'object' then v.data -> 'days' else '{}' end) k where v.association_id = aid
    union all select 'meetings', m.meeting_date || m.id, jsonb_build_object('meeting_id', m.id, 'title', m.title, 'date', m.meeting_date, 'start_time', to_char(m.start_time, 'HH24:MI'), 'for', case m.audience when 'bearers' then 'Office bearers' else 'All members' end, 'venue', m.venue, 'agenda', m.agenda, 'minutes', n.items, 'minutes_published', n.published_at is not null) from public.meetings m
        left join public.meeting_minutes n on n.association_id = aid and n.meeting_id = m.id where m.association_id = aid
    union all select 'meeting_attendance', t.meeting_id || coalesce(h.name, '') || t.email, jsonb_build_object('meeting_id', t.meeting_id, 'person_id', h.pid, 'name', coalesce(h.name, (select p.name from public.people p where p.email = t.email)), 'reply', t.reply, 'attended', t.attended, 'corrected_to', t.officer_status) from public.meeting_attendance t left join who h on h.email = t.email where t.association_id = aid
    union all select 'umpire_statistics', h.name || h.pid, jsonb_build_object('person_id', h.pid, 'umpire', h.name, 'games', c.games, 'days', c.days, 'pulled_out_of', c.pulled, 'match_reports', c.sent) from who h cross join lateral (select
         (select count(distinct x.game_id) from public.appointments x where x.association_id = aid and x.pid = h.pid and x.status = 'published' and x.date < public.assoc_today(aid)) as games, (select count(*) from public.appointments x where x.association_id = aid and x.pid = h.pid and x.status = 'published' and x.date < public.assoc_today(aid)) as days,
         (select count(*) from public.withdrawals w, jsonb_array_elements(case when jsonb_typeof(w.data -> 'games') = 'array' then w.data -> 'games' else '[]' end) z where w.association_id = aid and w.pid = h.pid) as pulled, (select count(*) from public.match_reports t where t.association_id = aid and t.pid = h.pid) as sent) c where c.games + c.pulled + c.sent > 0)
  select r.list, row_number() over (partition by r.list order by r.k collate "C"), r.line from rows r $$;
-- How many lines each list has, and a fingerprint of all of them: written into the copy, and compared with the database when the copy is written down and again at the closing.
-- Not the statistics: they are worked out from the other lists, and grow as days pass.
create or replace function association_counts(aid text) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(x.list, x.n), '{}') || jsonb_build_object('fingerprint', md5(string_agg(x.sum, ',' order by x.list))) from (select e.list, count(*) as n, md5(string_agg(e.line::text, chr(10) order by e.n)) as sum from public.association_export(aid) e where e.list <> 'umpire_statistics' group by 1) x $$;

-- ===== an association: closing =====
create or replace function closing_of(aid text) returns public.lifecycle language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle;
begin
  select * into l from public.lifecycle x where x.kind = 'association' and x.target = aid and x.state = 'asked' for update;
  if l.id is null then raise exception 'No closing has been asked for here: platform_closing comes first.'; end if;
  return l;
end $$;
-- 1. Written down, and read-only from now on. first: who asked; second: another person of the association who confirmed it. Roles, never names.
create or replace function platform_closing(aid text, asked_on date, first text, confirmed_on date, second text, ref text) returns text language plpgsql security definer set search_path = '' as $$
declare a public.associations;
begin
  select * into a from public.associations x where x.id = aid for update;
  if a.id is null then raise exception 'There is no association %.', aid; end if;
  if a.plan = 'closed' then raise exception '% is closed already.', a.name; end if;
  if first is distinct from 'Full Admin' then raise exception 'A Full Admin asks, in writing.'; end if;
  if length(btrim(coalesce(second, ''))) < 3 or concat(second, ref) ~ '@' or length(btrim(coalesce(ref, ''))) not between 3 and 60 then raise exception 'Say who confirmed it (their role), and the number of the request. No names or addresses.'; end if;
  if asked_on is null or confirmed_on is null or confirmed_on < asked_on or confirmed_on > public.assoc_today(aid) then raise exception 'Check the two days: asked, then confirmed.'; end if;
  insert into public.lifecycle (kind, target, steps) values ('association', aid, jsonb_build_object('asked', asked_on, 'by', first, 'confirmed', confirmed_on, 'confirmed_by', second, 'ref', ref, 'plan_before', a.plan, 'made', a.created_at));
  update public.associations x set plan = 'suspended' where x.id = aid and x.plan <> 'suspended';
  return format('%s is read-only. It can be closed from %s. Until then: platform_closing_stop.', a.name, public.assoc_today(aid) + 14);
end $$;
create or replace function platform_closing_stop(aid text, why text) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle := public.closing_of(aid);
begin
  update public.lifecycle set state = 'stopped', done_at = now(), steps = steps || jsonb_build_object('stopped', left(why, 200)) where id = l.id;
  update public.associations a set plan = l.steps ->> 'plan_before' where a.id = aid;
  return format('%s goes on, as "%s".', aid, l.steps ->> 'plan_before');
end $$;
-- The 14 days are ours, not a promise to anyone: the owner can agree to fewer, and it is written down why.
create or replace function platform_closing_sooner(aid text, why text) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle := public.closing_of(aid);
begin
  if length(btrim(coalesce(why, ''))) < 10 or why ~ '@' then raise exception 'Say why, in a few words.'; end if;
  update public.lifecycle set steps = steps || jsonb_build_object('sooner', left(why, 200)) where id = l.id;
  return 'The 14 days no longer hold it back.';
end $$;
-- 2. The copy: how many lines its lists had (its own count, in manifest.json), and when it was handed over. It has to be all of what is there now.
create or replace function platform_export_given(aid text, counts jsonb, given_on date, sum text) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle := public.closing_of(aid); now_ jsonb := public.association_counts(aid); diff text;
begin
  counts := counts - 'umpire_statistics';
  select string_agg(format('%s: %s in the copy, %s here', k, coalesce(counts ->> k, 'none'), coalesce(now_ ->> k, 'none')), '; ') into diff from (select jsonb_object_keys(counts) union select jsonb_object_keys(now_)) z(k) where counts -> k is distinct from now_ -> k;
  if diff is not null then raise exception 'This copy is not all of it. %', diff; end if;
  if given_on is null or given_on > public.assoc_today(aid) or sum !~ '^[0-9a-f]{64}$' then raise exception 'When was it handed over, and what is the file''s SHA-256?'; end if;
  update public.lifecycle set steps = (steps - 'no_export') || jsonb_build_object('export', given_on, 'export_sum', platform_export_given.sum, 'export_counts', platform_export_given.counts) where id = l.id;
  perform public.note_action(aid, 'DOWNLOAD', 'associations', aid, jsonb_build_object('outcome', 'allowed', 'format', 'zip', 'records', (select sum(v::bigint) from jsonb_each_text(counts - 'fingerprint') c(k, v))));
  return 'The copy is complete and written down.';
end $$;
create or replace function platform_export_not_wanted(aid text, why text) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle := public.closing_of(aid);
begin
  if length(btrim(coalesce(why, ''))) < 10 or why ~ '@' then raise exception 'Say who said so and when, in a few words.'; end if;
  update public.lifecycle set steps = (steps - 'export') || jsonb_build_object('no_export', left(why, 200)) where id = l.id;
  return 'Written down: they want no copy.';
end $$;
-- 3. The backup to go back to, by its file name, which says when it was made (Sydney time).
create or replace function platform_closing_backup(aid text, file text) returns text language plpgsql security definer set search_path = '' as $$
declare l public.lifecycle := public.closing_of(aid); made timestamptz;
begin
  if file !~ '^\d{4}-\d{2}-\d{2}-\d{4}\.tar\.age$' then raise exception 'The name of the backup file, like 2027-01-31-0230.tar.age'; end if;
  made := to_timestamp(left(file, 15), 'YYYY-MM-DD-HH24MI')::timestamp at time zone 'Australia/Sydney';
  if made > now() + interval '5 minutes' or made < now() - interval '36 hours' or made < l.asked_at then raise exception 'That backup is not of the last 36 hours, or from before the association was read-only.'; end if;
  update public.lifecycle set steps = steps || jsonb_build_object('backup', file, 'backup_at', made) where id = l.id;
  return 'Written down.';
end $$;
create or replace function closing_code(aid text) returns text language sql stable security definer set search_path = '' as $$
  select left(md5(concat_ws('|', a::text, public.association_counts(aid)::text, (select l.steps::text from public.lifecycle l where l.kind = 'association' and l.target = aid and l.state = 'asked'))), 8) from public.associations a where a.id = aid $$;
-- Reads only. 4. What stays, what goes, what is in the way.
create or replace function platform_closing_preview(aid text) returns table (part text, what text, n bigint) language plpgsql stable security definer set search_path = '' as $$
declare a public.associations; l public.lifecycle; today date; stop int := 0; w text; c bigint;
begin
  select * into a from public.associations x where x.id = aid;
  if a.id is null then return query values ('Nothing', 'There is no such association', 0::bigint); return; end if;
  if a.plan = 'closed' then return query select 'Closed'::text, 'Nothing left to do in the database'::text, 0::bigint union all select 'By hand', 'Logo files to remove in the dashboard, under Storage', count(*) from storage.objects o where o.bucket_id = 'association-logos' and o.name like aid || '/%'; return; end if;
  today := public.assoc_today(aid); select * into l from public.lifecycle x where x.kind = 'association' and x.target = aid and x.state = 'asked';
  foreach w in array array[case when l.id is null then 'No closing has been asked for: platform_closing' end, case when a.plan <> 'suspended' then 'It is still open: it is suspended first' end,
      case when l.id is not null and not l.steps ? 'sooner' and (l.asked_at at time zone public.assoc_zone(aid))::date + 14 > today then 'The 14 days to think it over end on ' || ((l.asked_at at time zone public.assoc_zone(aid))::date + 14) end,
      case when l.id is not null and not l.steps ?| array['export', 'no_export'] then 'The copy has not been handed over, nor turned down' end, case when l.steps ? 'export' and l.steps -> 'export_counts' is distinct from public.association_counts(aid) then 'The copy is no longer all of it: something changed since' end,
      case when l.id is not null and coalesce((l.steps ->> 'backup_at')::timestamptz, '-infinity') < now() - interval '36 hours' then 'No backup of the last 36 hours has been named' end] loop
    if w is not null then stop := stop + 1; return query values ('IN THE WAY', w, 1::bigint); end if; end loop;
  select count(*) into c from public.rounds r where r.association_id = aid and r.published and exists (select 1 from public.games g join public.game_days d on d.association_id = aid and d.game_id = g.id where g.association_id = aid and g.round_id = r.id and not coalesce(g.removed, false) and d.date >= today and g.slots > 0);
  if c > 0 then stop := stop + 1; return query values ('IN THE WAY', 'Published rounds with games to come: umpires count on them. Wait until they are over, or the association takes them back first', c); end if;
  return query
    select 'Stays', 'Games already played', count(distinct d.game_id) from public.game_days d where d.association_id = aid and d.date < today
    union all select 'Stays', 'Appointments on them, with the names', count(*) from public.appointments x where x.association_id = aid and x.date < today
    union all select 'Stays', 'Match reports', count(*) from public.match_reports x where x.association_id = aid
    union all select 'Stays', 'Pull-outs, without the reasons', count(*) from public.withdrawals x where x.association_id = aid
    union all select 'Stays', 'Meetings with published minutes. Nobody reads them in the app any more', count(*) from public.meeting_minutes x where x.association_id = aid and x.published_at is not null
    union all select 'Stays', 'Invoices', count(*) from public.invoices x where x.association_id = aid
    union all select 'Stays', 'People''s own accounts', count(*) from public.memberships m join auth.users u on lower(u.email) = m.email where m.association_id = aid
    union all select 'Goes', 'Games to come', count(*) from public.games g where g.association_id = aid and not exists (select 1 from public.game_days d where d.association_id = aid and d.game_id = g.id and d.date < today)
    union all select 'Goes', 'Details of people who never had an account and are in no other association', count(*) from public.only_here(aid) o
    union all select 'Goes', 'Membership details, years and join answers', (select count(*) from public.memberships x where x.association_id = aid) + (select count(*) from public.membership_years x where x.association_id = aid) + (select count(*) from public.member_answers x where x.association_id = aid)
    union all select 'Goes', 'Admins', count(*) from public.officers x where x.association_id = aid
    union all select 'Goes', 'Availability', count(*) from public.availability x where x.association_id = aid
    union all select 'Goes', 'Meetings without published minutes', count(*) from public.meetings x where x.association_id = aid and not exists (select 1 from public.meeting_minutes n where n.association_id = aid and n.meeting_id = x.id and n.published_at is not null)
    union all select 'Goes', 'PlayHQ connection, with its key', count(*) from public.playhq_links x where x.association_id = aid
    union all select 'Goes', 'Contact, web address, office bearers, settings, switches', 1
    union all select 'By hand', 'Logo files to remove in the dashboard afterwards, under Storage', count(*) from storage.objects o where o.bucket_id = 'association-logos' and o.name like aid || '/%'
    union all select 'By hand', 'Its web address in Cloudflare', count(*) from (select 1 where a.site is not null) s
    union all select 'By hand', 'Open invoices: settle or cancel them', count(*) from public.invoices x where x.association_id = aid and x.paid_on is null and x.void_on is null;
  return query values ('CODE', case when stop > 0 then 'None: see what is in the way' else public.closing_code(aid) end, stop::bigint);
end $$;
-- People this association entered who never signed in and are nowhere else: what it held about them goes with it.
create or replace function only_here(aid text) returns table (email text) language sql stable security definer set search_path = '' as $$
  select m.email from public.memberships m where m.association_id = aid and m.email not like '%@deleted.invalid' and not exists (select 1 from auth.users u where lower(u.email) = m.email)
     and not exists (select 1 from public.memberships x where x.email = m.email and x.association_id <> aid) and not exists (select 1 from public.officers o where o.email = m.email and o.association_id <> aid) and not exists (select 1 from public.platform_admins p where p.email = m.email)
     and not exists (select 1 from public.terms_acceptances t where t.email = m.email) $$;

create or replace function erase_association(aid text, cut date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare told jsonb := '{}'; n bigint; x record; c jsonb; last_season text;
begin
  select s.id into last_season from public.seasons s where s.association_id = aid order by s.updated_at desc limit 1;      -- the one My statistics counts pull-outs in
  for x in select o.email from public.only_here(aid) o loop perform public.erase_person(x.email, 'deleted-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20) || '@deleted.invalid', null, cut); told := jsonb_set(told, '{people}', to_jsonb(coalesce((told ->> 'people')::int, 0) + 1)); end loop;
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
create or replace function do_close(l public.lifecycle, cut date, ref text) returns text language plpgsql security definer set search_path = '' as $$
declare told jsonb; past text; still text;
  facts constant text := $q$select md5(concat_ws('|', (select string_agg(concat_ws(',', x.game_id, x.date, x.slot_index, x.pid, x.name, x.status), ';' order by x.game_id, x.date, x.slot_index) from public.appointments x where x.association_id = $1 and x.date < $2),
    (select string_agg(concat_ws(',', x.game_id, x.pid, x.data::text), ';' order by x.game_id, x.pid) from public.match_reports x where x.association_id = $1), (select string_agg(x.id || (x.data -> 'publishedAlloc')::text, ';' order by x.id) from public.rounds x where x.association_id = $1 and x.published and x.end_date < $2),
    (select count(*) from public.game_days d where d.association_id = $1 and d.date < $2)))$q$;
begin
  update public.lifecycle set state = 'running', tx = pg_current_xact_id()::text where id = l.id; perform set_config('su.lifecycle', l.id::text, true);
  execute facts into past using l.target, cut;
  told := public.erase_association(l.target, cut);
  execute facts into still using l.target, cut;                              -- the past, read again: the same to the letter, or nothing of this happened
  if past is distinct from still then raise exception 'Nothing was closed: past games or reports would have changed. This needs looking at.'; end if;
  perform public.note_action(l.target, 'CLOSE', 'associations', l.target, jsonb_build_object('outcome', 'done', 'reason', ref));
  update public.lifecycle set state = 'done', done_at = now(), tx = null, counts = told, steps = steps || jsonb_build_object('cut', cut) where id = l.id returning * into l;
  perform set_config('su.lifecycle', '', true); drop table if exists pg_temp.erasing;
  return public.lifecycle_line(l);
end $$;
-- 5. For good. its_name: typed out, so that it is not another one's id by mistake.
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
  return public.do_close(l, public.assoc_today(aid), l.steps ->> 'ref');
end $$;

-- ===== after a restore =====
-- One line of the owner's list, done again in a database that comes from before it. It goes by random numbers alone, so whoever has registered since, with the same
-- address or the same name, is never touched. Done already: nothing happens.
create or replace function platform_repeat(line text) returns text language plpgsql security definer set search_path = '' as $$
declare j jsonb := line::jsonb; l public.lifecycle; es text[]; e text; ids uuid[]; x record; cut date;
begin
  perform public.lifecycle_allowed();
  if (j ->> 'v') is distinct from '1' or (j ->> 'check') is distinct from left(md5((j - 'check')::text), 10) then raise exception 'This line is not whole. Copy it again.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('lifecycle', 0)); perform set_config('lock_timeout', '5s', true); cut := (j ->> 'on')::date;
  if j ->> 'kind' = 'association' then
    select * into x from public.associations a where a.id = j ->> 'id' for update;
    if x.id is null then return 'Nothing to do: it is not in this database.'; end if;
    if x.plan = 'closed' then return 'Nothing to do: it is closed already.'; end if;
    if x.created_at is distinct from (j ->> 'made')::timestamptz then raise exception 'Another association has this id. Nothing was changed.'; end if;
    update public.associations a set plan = 'suspended' where a.id = x.id and a.plan <> 'suspended';
    update public.lifecycle y set state = 'stopped', done_at = now() where y.kind = 'association' and y.target = x.id and y.state = 'asked';
    insert into public.lifecycle (kind, target, steps) values ('association', x.id, jsonb_build_object('ref', 'repeated after a restore', 'made', x.created_at)) returning * into l;
    return public.do_close(l, cut, 'repeated after a restore');
  end if;
  select array_agg(distinct z.e) into es from (select lower(u.email) as e from auth.users u where u.id = (j ->> 'uid')::uuid
    union select m.email from jsonb_array_elements_text(j -> 'links') k(v) join public.memberships m on m.association_id = split_part(k.v, '|', 1) and m.pid = split_part(k.v, '|', 2) where m.email not like '%@deleted.invalid') z;
  if es is null then return 'Nothing to do: this account is not in this database.'; end if;
  if cardinality(es) > 1 then raise exception 'These numbers lead to more than one address. Nothing was changed: this needs looking at.'; end if;
  e := es[1]; perform 1 from public.people p where p.email = e for update; perform 1 from public.memberships m where m.email = e for update;
  select array_agg(u.id) into ids from auth.users u where lower(u.email) = e;
  if cardinality(ids) > 1 or (ids is not null and j ->> 'uid' is not null and ids[1] is distinct from (j ->> 'uid')::uuid) then raise exception 'Another account has this address now. Nothing was changed: this needs looking at.'; end if;
  select string_agg(p.name || case when p.only_admin then ': the only Full Admin, name another one first' else ': on published games to come, take them off first' end, '; ') as why into x from public.person_places(e, cut) p where p.only_admin or p.to_come > 0;
  if x.why is not null then raise exception 'Nothing was deleted. %', x.why; end if;
  return public.do_erase(e, ids, j ->> 'as', cut, 'repeated after a restore');
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure::text as name from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('lifecycle_allowed', 'names_address', 'without_address', 'address_places', 'lifecycle_line', 'platform_lines', 'person_places', 'person_code', 'platform_person_preview', 'erase_person', 'do_erase',
      'platform_delete_person', 'association_export', 'association_counts', 'closing_of', 'platform_closing', 'platform_closing_stop', 'platform_closing_sooner', 'platform_export_given', 'platform_export_not_wanted', 'platform_closing_backup', 'closing_code', 'platform_closing_preview', 'only_here', 'erase_association', 'do_close', 'platform_close', 'platform_repeat') loop
    execute 'revoke execute on function ' || f.name || ' from public, anon, authenticated, service_role'; end loop;
end $$;
