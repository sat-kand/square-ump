-- The permission matrix (docs/security/PERMISSION-MATRIX.md), rule by rule: each rule is tried as every kind of person in it,
-- so a rule is proved by who may AND by everyone who may not. coverage.mjs compares the lists here with the matrix.
--
--   may(rule, what, who may, statement, [skip], [seen], [proof])
--
-- Everyone not named as "who may" must be refused, an admin of another association (O) included. "skip" leaves out people the
-- rule sets a further condition for, tested on their own. Each try is undone. A try counts as allowed only when it reaches a row and, with
-- "seen", when the change is really there. A refusal must come from a rule, never from a mistake or from nothing being there:
-- the statement has to work for someone, or for the owner, or "proof" has to find the row.
--
-- people: V visitor · N no membership · W waiting · I invited · M member · RN renewal pending · S suspended · R rejected ·
-- D declined · X former · admins with one permission LA allocate, LP publish, LV availabilities, LM members, LR match reports,
-- LT meetings · AP allocate and publish · F Full Admin · O Full Admin of another association · P platform owner (only when named)
-- groups: ADMINS = LA LP AP LV LM LR LT F · SIGNED = everyone but V · LIST = everyone with a membership line here
reset role; select as_user('');

create table pm_who (code text primary key, n int);
insert into pm_who select c, n from unnest('{V,N,W,I,M,RN,S,R,D,X,LA,LP,AP,LV,LM,LR,LT,F,O,P}'::text[]) with ordinality u(c, n);
create function pm_codes(t text) returns text[] language sql as $$
  select coalesce(array_agg(distinct w.code), '{}') from pm_who w, regexp_split_to_table(trim(t), '\s+') x
   where w.code <> 'P' and (x = w.code or x = 'ADMINS' and w.code in ('LA','LP','AP','LV','LM','LR','LT','F')
     or x = 'SIGNED' and w.code <> 'V' or x = 'LIST' and w.code in ('W','I','M','RN','S','R','D','X')) or w.code = 'P' and x = 'P' $$;
create function pm_mail(c text) returns text language sql as $$ select case c when 'V' then '' else lower(c) || '@pm.test' end $$;

-- One try as one person, undone. Rows reached; 0 when refused.
create function pm_try(c text, stmt text, seen text default null) returns int language plpgsql as $$
declare n int; ok boolean; s text := replace(replace(stmt, '{me}', pm_mail(c)), '{pid}', 'pm_' || lower(c));
begin
  begin
    perform set_config('request.jwt.claims', json_build_object('email', pm_mail(c), 'sub', '00000000-0000-4000-8000-00000000000a')::text, true);
    execute 'set local role ' || case c when 'V' then 'anon' else 'authenticated' end;
    execute s; get diagnostics n = row_count;
    if seen is not null and n > 0 then
      reset role; perform set_config('request.jwt.claims', '{}', true);
      execute replace(replace(seen, '{me}', pm_mail(c)), '{pid}', 'pm_' || lower(c)) into ok;
      if ok is not true then n := 0; end if;
    end if;
    raise exception using errcode = 'UNDO1';
  exception when sqlstate 'UNDO1' then null; when others then
    if sqlstate not in ('42501', 'P0001') and sqlstate not like '23%' then raise exception 'a mistake in the test, not a rule: % %: %', sqlstate, sqlerrm, s; end if;
    n := 0;
  end;
  return n;
end $$;
create function may(rule text, what text, yes text, stmt text, skip text default '', seen text default null, proof text default null) returns void language plpgsql as $$
declare c text; n int := 0; y text[] := pm_codes(yes); x text[] := pm_codes(skip); got boolean;
begin
  if y && x then raise exception 'FAIL: % %: someone is both named and skipped', rule, what; end if;
  if y = '{}' or proof is not null then
    if proof is not null then execute proof; get diagnostics n = row_count;
    else begin execute stmt; get diagnostics n = row_count; raise exception using errcode = 'UNDO1'; exception when sqlstate 'UNDO1' then null; end; end if;
    if n = 0 then raise exception 'FAIL: % %: there is nothing to refuse, so this proves nothing', rule, what; end if;
  end if;
  for c in select code from pm_who where (code <> 'P' or 'P' = any (y)) and code <> all (x) order by pm_who.n loop
    got := pm_try(c, stmt, seen) > 0;
    if got <> (c = any (y)) then raise exception 'FAIL: % %: % was %', rule, what, c, case when got then 'allowed' else 'refused' end; end if;
    raise notice 'PASS (%): % %: % %', case c when 'V' then 'anon' else 'authenticated' end, rule, what, c, case when got then 'may' else 'may not' end;
  end loop;
end $$;
-- Agreed in the matrix but not built yet ("to build" there): today is written down, so building it cannot be forgotten here.
-- When the rule is built this fails, and the line becomes part of the rule's may().
create function not_yet(rule text, what text, who text, today boolean, stmt text, seen text default null) returns void language plpgsql as $$
declare c text; begin
  foreach c in array string_to_array(who, ' ') loop
    if (pm_try(c, stmt, seen) > 0) <> today then raise exception 'FAIL: % %: this seems to be built now for %. Move it into may().', rule, what, c; end if;
    raise notice 'PASS (authenticated): % %: % still to build', rule, what, c;
  end loop;
end $$;

-- ===== The people and their associations =====
-- pm: the association · px: another one · pn: membership not required · ps: suspended, with the same people as pm
insert into associations (id, name, site, plan, notify_email, config) values
  ('pm','Matrix','pmatrix','active','alerts@pm.test','{"timezone":"Australia/Sydney","about":"Hello","bearers":[{"role":"President","name":"M","pid":"pm_m"},{"role":"Secretary","name":"S","pid":"pm_s"}],"membership":{"default":"Member","types":[{"key":"t1","name":"Life"},{"key":"t2","name":"Auto","auto":true}]},"reportForm":{"questions":[]}}'),
  ('px','Matrix other','pmother','active','x@pm.test','{}'),
  ('pn','Matrix open','pmopen','active','n@pm.test','{"joining":{"membershipRequired":false}}'),
  ('ps','Matrix suspended','pmsusp','active','s@pm.test','{"bearers":[{"role":"President","name":"M","pid":"pm_m"}]}');
insert into auth.users (id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, pm_mail(code) from pm_who where code <> 'V';
insert into people (email, name, first_name, last_name, phone, dob, address, accreditation)
  select pm_mail(code), 'Name ' || code, 'Name', code, '04' || n, '1990-01-01', n || ' Street', 'L1' from pm_who where code <> 'V';
insert into people (email, name) values ('new@pm.test', 'New Person'), ('free@pm.test', 'Free Member'), ('hidden@pm.test', 'Not Sharing'), ('both@pm.test', 'Both'), ('dual@pm.test', 'Dual');
update people set phone = '0499' where email = 'hidden@pm.test';
update people set dob = '1991-01-01', address = '1 Free Street' where email = 'free@pm.test';
insert into platform_admins values ('p@pm.test');
insert into officers (association_id, email, perms)
  select a, pm_mail(code), p from (values ('LA','{allocate}'::text[]),('LP','{publish}'),('AP','{allocate,publish}'),('LV','{availability}'),('LM','{members}'),('LR','{reports}'),('LT','{meetings}'),('F',null)) v(code, p), unnest('{pm,ps}'::text[]) a;
insert into officers (association_id, email, perms) values ('px','o@pm.test',null), ('pn','f@pm.test',null), ('px','dual@pm.test','{members}'), ('pm','zero@pm.test','{}');       -- zero: an admin with nothing ticked

set session_replication_role = replica;         -- the states themselves, whatever way each came about
insert into memberships (association_id, email, pid, active, approved, non_member, rejected, suspended, invite, details_shared, renewed_year, joined_year, membership)
  select a, pm_mail(code), 'pm_' || lower(code), act, app, non, rej, sus, inv, shr, membership_year_of('{}') - yr, 2000, '' from (values
    ('W',false,false,false,false,false,null,false,null), ('I',false,false,true,false,false,'pending',false,null), ('M',true,true,false,false,false,null,true,0),
    ('RN',true,true,false,false,false,null,true,1), ('S',false,true,false,false,true,null,true,0), ('R',false,false,false,true,false,null,false,null),
    ('D',false,false,true,true,false,'declined',false,null), ('X',false,false,true,false,false,null,true,2)) v(code, act, app, non, rej, sus, inv, shr, yr), unnest('{pm,pn,ps}'::text[]) a;
insert into memberships (association_id, email, pid, active, approved, details_shared, renewed_year) values
  ('pm','free@pm.test','pm_free',true,true,true,membership_year_of('{}')), ('pm','hidden@pm.test','pm_hidden',true,true,false,membership_year_of('{}')),
  ('px','m@pm.test','px_m',true,true,true,membership_year_of('{}')), ('px','both@pm.test','px_both',true,true,true,membership_year_of('{}')), ('pm','dual@pm.test','pm_dual',true,true,true,membership_year_of('{}'));
insert into member_answers select 'pm', pm_mail(code), '{"q":"private"}' from unnest(pm_codes('LIST')) code;
insert into invite_details values ('pm','i@pm.test','{"phone":"0411","dob":"1980-02-02"}');
insert into membership_years (association_id, year, email, pid, type_name) select 'pm', 2001, pm_mail(code), 'pm_' || lower(code), 'Member' from unnest(pm_codes('M RN S X')) code union all select 'pm', 2001, 'free@pm.test', 'pm_free', 'Member';
insert into rounds (association_id, id, comp, title, published, start_date, end_date, data) select a, r, 'k', r, pub, d, d, dat from unnest('{pm,pn,ps}'::text[]) a, (values
  ('up',true,current_date + 5,'{"publishedAlloc":{"g-up":{"x":[{"p":"pm_m","n":"Name M"},{"p":"pm_s","n":"Name S"},{"p":"pm_x","n":"Name X"}]}},"dates":[]}'::jsonb), ('dr',false,current_date + 6,'{"secretBoard":1}'),
  ('pa',true,current_date - 1,'{"publishedAlloc":{}}'), ('lk',true,current_date - 30,'{"publishedAlloc":{}}'), ('op',true,current_date - 40,'{"publishedAlloc":{}}')) v(r, pub, d, dat);
insert into games (association_id, id, round_id, slots, home_name, away_name, extra) select a, 'g-' || r, r, 9, 'Home', 'Away', '{}' from unnest('{pm,pn,ps}'::text[]) a, unnest('{up,dr,pa,lk,op}'::text[]) r;
insert into games (association_id, id, round_id, slots, home_name, extra) values ('pm','g-up2','up',2,'Nobody on it','{}');
insert into game_days (association_id, game_id, day_no, date, ground) select g.association_id, g.id, 1, r.start_date, 'Oval' from games g join rounds r on r.association_id = g.association_id and r.id = g.round_id where g.association_id in ('pm','pn','ps');
insert into appointments (association_id, game_id, date, slot_index, pid, name, status)
  select a, 'g-' || r, d, i, 'pm_' || lower(c), 'Name ' || c, 'published' from unnest('{pm,pn,ps}'::text[]) a, (values ('up',current_date + 5),('dr',current_date + 6),('pa',current_date - 1),('lk',current_date - 30),('op',current_date - 40)) v(r, d), unnest('{M,RN,S,X,R,D}'::text[]) with ordinality u(c, i);        -- R and D were on them before they were turned down or declined
insert into rounds (association_id, id, published, start_date, end_date) values ('px','xr',true,current_date + 5,current_date + 5);
insert into games (association_id, id, round_id, slots) values ('px','xg','xr',1);
insert into appointments (association_id, game_id, date, slot_index, pid, name) values ('px','xg',current_date + 5,0,'px_m','Name M');
insert into round_reopens (association_id, round_id, until) values ('pm','op',now() + interval '1 hour');
insert into game_notes (association_id, game_id, change_note) select a, 'g-up', 'A note' from unnest('{pm,ps}'::text[]) a;
insert into seasons (association_id, id, name) select a, 's1', 'Season' from unnest('{pm,pn,ps,px}'::text[]) a;
insert into groups (association_id, key, name) select a, 'k', 'Seniors' from unnest('{pm,ps}'::text[]) a;
insert into grades (association_id, name) select a, 'A' from unnest('{pm,ps}'::text[]) a;
insert into association_settings select a, '{}' from unnest('{pm,ps}'::text[]) a;
insert into association_flags select a, 'playhq', false from unnest('{pm,ps}'::text[]) a;
insert into daily_adds (email, association_id, kind, day, n) select 'zero@pm.test', a, 'grades', current_date, 1 from unnest('{pm,ps}'::text[]) a on conflict do nothing;
insert into subscriptions (association_id, kind, notice_on, agreed_on, agreed_by, price_cents, every, starts_on) select a, 'paid', current_date - 90, current_date - 80, 'Full Admin, letter', 2000, 'month', current_date - 50 from unnest('{pm,ps}'::text[]) a;
insert into invoices (association_id, number, issued_on, period_from, period_to, amount_cents, due_on) select a, 'INV-' || a, current_date - 40, current_date - 40, current_date - 10, 2000, current_date + 20 from unnest('{pm,ps}'::text[]) a;
insert into playhq_use (association_id, email, kind, day, n, since, lately) select a, 'zero@pm.test', 'games', current_date, 1, now(), 1 from unnest('{pm,ps}'::text[]) a;
insert into import_turns (association_id, email, kind, token, seen_at) select 'ps', 'zero@pm.test', 'members', 'old-token', now() - interval '1 day';
insert into playhq_turns (association_id, email, token, seen_at) select a, 'zero@pm.test', 'old-token', now() - interval '1 day' from unnest('{pm,ps}'::text[]) a;
insert into availability (association_id, season_id, email, data) select a, 's1', e, jsonb_build_object('days', jsonb_build_object('k:' || (current_date - 9), 'yes')) from unnest('{pm,ps}'::text[]) a, unnest('{free@pm.test,m@pm.test}'::text[]) e;
insert into withdrawals (association_id, id, email, pid, data) select a, 'w1', 'free@pm.test', 'pm_free', '{"games":[]}' from unnest('{pm,ps}'::text[]) a;
insert into match_reports (association_id, game_id, pid, email, round_id, game_date, data) select a, 'g-op', 'pm_m', 'm@pm.test', 'op', current_date - 40, '{"answers":{"a":1}}' from unnest('{pm,ps}'::text[]) a;
insert into match_reports (association_id, game_id, pid, email, round_id, game_date, data) values ('pm','g-op','pm_r','r@pm.test','op',current_date - 40,'{"answers":{"a":1}}');
insert into report_reopens (association_id, game_id, pid, until) values ('pm','g-op','pm_r',now() + interval '1 hour');
insert into match_reports (association_id, game_id, pid, email, round_id, game_date, data) values ('pm','g-up','pm_free','free@pm.test','up',current_date,'{"answers":{"a":1}}');
insert into report_reopens (association_id, game_id, pid, until) select a, 'g-op', 'pm_m', now() + interval '1 hour' from unnest('{pm,ps}'::text[]) a;
insert into round_reopens (association_id, round_id, until) values ('ps','op',now() + interval '1 hour');
insert into invite_details values ('ps','i@pm.test','{}');
insert into sync_runs (association_id) values ('ps');
insert into mail_queue (association_id, to_email, message) values ('ps', 's@pm.test', '{}');
insert into member_answers values ('ps', 'm@pm.test', '{}');
insert into membership_years (association_id, year, email, pid, type_name) values ('ps', 2001, 'm@pm.test', 'pm_m', 'Member');
insert into report_locked values ('ps', 'g-lk', current_date - 30);
insert into round_locked values ('ps', 'lk', current_date - 30);
insert into playhq_links (association_id, secret_id, org_end, key_end, added_by) values ('ps', gen_random_uuid(), 'x', 'x', 'f@pm.test');
-- "now": started just now (never later than 11 pm), so the check-in window is open whenever the tests run
insert into meetings (association_id, id, title, meeting_date, start_time, mode, audience, link)
  select a, m, m, (now() at time zone 'Australia/Sydney')::date + d, t.s, o, au, 'https://x.test/' || m from unnest('{pm,ps}'::text[]) a,
    (values ('now','both',0,'all'),('person','in_person',0,'all'),('board','both',0,'bearers'),('later','both',3,'all'),('over','both',-3,'all')) v(m, o, d, au),
    (select least((now() at time zone 'Australia/Sydney')::time, time '23:00') as s) t;
-- held in 2001, when M, RN, S and X were members (membership_years); S and X were stopped later that year
insert into meetings (association_id, id, title, meeting_date, start_time, mode, audience, agenda) select a, m, m, date '2001-10-10', '18:00', 'in_person', au, 'Agenda' from unnest('{pm,ps}'::text[]) a, (values ('old','all'),('oldb','bearers'),('oldd','all')) v(m, au);
insert into membership_ends select 'pm', 2001, pm_mail(c), date '2001-12-01', h from (values ('S','suspended'),('X','left')) v(c, h);
insert into membership_ends select 'ps', 2001, 'x@pm.test', date '2001-12-01', 'left';
insert into meeting_minutes (association_id, meeting_id, items, saved_by, published_at) select a, m, '[{"title":"One","text":"Said"}]', 'Name F', p from unnest('{pm,ps}'::text[]) a, (values ('old', now()), ('oldb', now()), ('oldd', null)) v(m, p);
insert into meeting_keys (association_id, meeting_id, token) select association_id, id, 'code-' || id from meetings where association_id in ('pm','ps');
insert into meeting_links (association_id, meeting_id, link) select association_id, id, link from meetings where association_id in ('pm','ps') and link is not null;
update meetings set link = null where association_id in ('pm','ps');
insert into meeting_attendance (association_id, meeting_id, email, reply, attended) select a, 'now', 'free@pm.test', 'in_person', 'in_person' from unnest('{pm,ps}'::text[]) a;
insert into feedback (kind, message, email) values ('bug', 'Broken here', 'm@pm.test');
insert into events (name) values ('app_open');
set session_replication_role = origin;
update associations set plan = 'suspended' where id = 'ps';

select expect('MEM the people are in the states they are named for', (select count(*) = 8 from memberships where association_id = 'pm' and pid in ('pm_w','pm_i','pm_m','pm_rn','pm_s','pm_r','pm_d','pm_x'))
  and (select count(*) from officers where association_id = 'pm') = 9 and pm_try('F', $$select 1 where round_editable('pm','lk')$$) = 0 and pm_try('F', $$select 1 where round_editable('pm','op')$$) = 1);

-- The platform owner reads an association's settings only after saying why (PLT-2, 0061): said here, once, for the rules below.
select may('PLT-2','opens an association''s settings, which is written down','P',$$select owner_access('pm', 'support', 'Permission tests')$$, seen => $$select exists (select 1 from audit_log where association_id = 'pm' and action = 'ACCESS' and actor = '{me}' and new_row ->> 'reason' = 'Permission tests' and new_row ->> 'role' = 'platform owner' and new_row ->> 'outcome' = 'opened')$$);
reset role; select as_user(pm_mail('P')); select owner_access('pm', 'support', 'Permission tests'); select as_user('');

-- ===== Signing in =====
select may('AUT-1','is the person they signed in as','SIGNED P',$$select 1 where jwt_email() = '{me}' and jwt_email() <> ''$$);
select may('AUT-2','agrees to a later version','SIGNED P',$$select accept_terms('2026-12-26')$$, seen => $$select exists (select 1 from terms_acceptances where email = '{me}' and version = '2026-12-26')$$);
select may('AUT-2','gives their details and agrees, the first time','SIGNED P',$$select register('2026-12-31','Nia','New','1990-01-01','0400000002')$$, seen => $$select exists (select 1 from terms_acceptances where email = '{me}' and version = '2026-12-31')$$);
select may('AUT-2','under 18 registers with a parent agreeing','SIGNED P',$$select register('2026-12-31','Yan','Young',current_date - 4400,'0400000002',true)$$, seen => $$select exists (select 1 from terms_acceptances where email = '{me}' and version = '2026-12-31')$$);
select may('AUT-2','is told whether they have agreed','SIGNED P',$$select 1 where my_terms() is not null$$);
select may('AUT-3','knows which Terms apply, signed in or not','V SIGNED',$$select 1 where legal_version() ->> 'now' is not null$$);
select may('AUT-3','...and writes none of it themselves','',$$update terms_versions set effective_on = current_date where version = '2027-01-02'$$);
select may('AUT-4','sets a day for new Terms','',$$select platform_terms('2027-01-02', current_date + 30, false)$$, seen => $$select exists (select 1 from terms_versions where version = '2027-01-02' and effective_on is not null)$$);

-- ===== Association and settings =====
select may('ASC-1','the public page','V SIGNED',$$select 1 where association_site('pmatrix') ->> 'name' = 'Matrix'$$);
select may('ASC-1','not of a suspended association','',$$select 1 where association_site('pmsusp') is not null$$, proof => $$select 1 from associations where site = 'pmsusp' and plan = 'suspended'$$);
select may('ASC-2','the card of an association to join','SIGNED',$$select 1 from association_cards('{pm}') c where c ->> 'name' = 'Matrix' and not c ? 'notify_email'$$);
select may('ASC-2','not of a suspended one','',$$select 1 from association_cards('{ps}')$$, proof => $$select 1 from associations where id = 'ps'$$);
select may('ASC-3','the settings','M RN ADMINS P',$$select 1 from associations where id = 'pm' and config ? 'about' and notify_email is not null$$);
select may('ASC-3','...with the association','M RN ADMINS',$$select 1 from own_associations('{pm}') a where a ? 'notify_email' and a -> 'config' ? 'about'$$);
select may('ASC-3','what showing their own past games needs, and no more','S X',$$select 1 from own_associations('{pm}') a where a -> 'config' ? 'reportForm' and not a ? 'notify_email' and not a -> 'config' ? 'about'$$);
select may('ASC-3','the card alone, where they have asked or were turned down','W I R D',$$select 1 from own_associations('{pm}') a where a ->> 'name' = 'Matrix' and not a -> 'config' ? 'reportForm' and not a ? 'notify_email'$$);
select may('ASC-3','...where membership is not required, waiting is enough','W M RN F',$$select 1 from associations where id = 'pn'$$);
select may('ASC-3','nothing of an association they have no place in','LIST ADMINS',$$select 1 from own_associations('{pm}')$$);
select may('ASC-4','the ' || k,'F P',format('update associations set %s where id = ''pm''', s), seen => format('select %s from associations where id = ''pm''', c)) from (values
  ('name', $$name = 'Changed'$$, $$name = 'Changed'$$), ('time zone', $$timezone = 'Australia/Perth'$$, $$timezone = 'Australia/Perth'$$), ('alerts address', $$notify_email = 'c@pm.test'$$, $$notify_email = 'c@pm.test'$$),
  ('logo, About, contact and office bearers', $$config = config || '{"logo":"l","about":"New","contact":{"name":"C"},"bearers":[{"name":"B","role":"r"}]}'$$, $$config ->> 'about' = 'New' and config ? 'bearers'$$),
  ('player umpire set-up', $$config = config || '{"playerUmpire":{"enabled":true}}'$$, $$config ? 'playerUmpire'$$)) v(k, s, c);
select may('ASC-5','the ' || k,'P',format('update associations set %s where id = ''pm''', s)) from (values ('plan', $$plan = 'trial'$$), ('address', $$site = 'pmnew'$$), ('PlayHQ organisation', $$playhq_org_id = 'x'$$)) v(k, s);
select may('ASC-5','the features','P',$$update association_flags set enabled = true where association_id = 'pm' and key = 'playhq'$$);
select may('ASC-6','a new association','P',$$insert into associations (id, name) values ('pmnew', 'New')$$);
create table pm_conf as select config, name, notify_email, week_start from associations where id = 'pm'; grant select on pm_conf to anon, authenticated;
select may('ASC-8','groups and how grades are grouped','LA AP LV F',$$update associations set config = config || '{"groups":[{"key":"z","name":"Z"}],"gradeGroups":{"A":"z"}}' where id = 'pm'$$);
select may('ASC-8','a group','LA AP LV F',$$insert into groups (association_id, key, name) values ('pm', 'new', 'New')$$);
select may('ASC-8','...onto the settings as they were read','LA AP LV F',$$select 1 where save_association('pm', jsonb_build_object('config', (select config from pm_conf) || '{"groups":[{"key":"z","name":"Z"}]}'), (select to_jsonb(c) from pm_conf c)) = 'saved'$$, seen => $$select config -> 'groups' = '[{"key":"z","name":"Z"}]' from associations where id = 'pm'$$);
select may('ASC-9','how people join, the form and the types','LM F',$$update associations set config = config || '{"joining":{"open":false},"membership":{"default":"Umpire","yearStart":7}}' where id = 'pm'$$);
select may('ASC-9','not when the membership year starts','F',$$update associations set config = jsonb_set(config, '{membership,yearStart}', '1') where id = 'pm'$$);
select may('ASC-10','the report questions and due days','LR F',$$update associations set config = config || '{"reportForm":{"questions":[],"dueDays":4}}' where id = 'pm'$$);

-- ===== Joining and membership =====
select may('MEM-1','asks to join','N O',$$insert into memberships (association_id, email, pid, active) values ('pm', '{me}', 'ask', false)$$, 'ADMINS', $$select not active and not coalesce(approved, false) and not coalesce(non_member, false) from memberships where association_id = 'pm' and pid = 'ask'$$);
select may('MEM-1','an admin asks like anyone else','ADMINS',$$insert into memberships (association_id, email, pid, active) values ('pm', '{me}', 'ask', false)$$, 'N O', $$select not coalesce(approved, false) from memberships where association_id = 'pm' and pid = 'ask'$$);
select may('MEM-1','asks again, waiting to be approved','X',$$update memberships set non_member = false where association_id = 'pm' and email = '{me}' and non_member$$, 'I', $$select not coalesce(approved, false) and not active from memberships where association_id = 'pm' and email = '{me}'$$);
select may('MEM-1','not already approved','LM F',$$insert into memberships (association_id, email, pid, active, approved) values ('pm', 'new@pm.test', 'ask', true, true)$$);
select may('MEM-2','takes back their own request','W I',$$delete from memberships where association_id = 'pm' and email = '{me}'$$);
select may('MEM-3','a person by hand','LV LA AP LM F',$$insert into memberships (association_id, email, pid, active, non_member) values ('pm', 'new@pm.test', 'pm_new', false, true)$$, seen => $$select not active and not coalesce(approved, false) from memberships where association_id = 'pm' and pid = 'pm_new'$$);
select may('MEM-3','...with a type: Availabilities adds a name and nothing more','LM F',$$insert into memberships (association_id, email, pid, active, non_member, membership) values ('pm', 'new@pm.test', 'pm_new', false, true, 't1')$$);
select may('MEM-3','sends an invitation','LM F',$$insert into memberships (association_id, email, pid, active, non_member, invite) values ('pm', 'new@pm.test', 'pm_new', false, true, 'pending')$$);
select may('MEM-4','a member straight away, from a list','LM F',$$insert into memberships (association_id, email, pid, active, approved) values ('pm', 'new@pm.test', 'pm_new', true, true)$$, seen => $$select approved and invite = 'pending' and not details_shared from memberships where association_id = 'pm' and pid = 'pm_new'$$);
select may('MEM-5','accepts their own invitation','I D',$$select answer_invitation('pm', true)$$, seen => $$select approved and active and details_shared from memberships where association_id = 'pm' and email = '{me}'$$);
select may('MEM-5','declines it','I D',$$select answer_invitation('pm', false)$$, seen => $$select rejected and invite = 'declined' from memberships where association_id = 'pm' and email = '{me}'$$);
select may('MEM-6','approves','LM F',$$update memberships set approved = true, active = true where association_id = 'pm' and email = 'w@pm.test'$$);
select may('MEM-6','rejects','LM F',$$update memberships set rejected = true where association_id = 'pm' and email = 'w@pm.test'$$);
select may('MEM-7','suspends','LM F',$$update memberships set suspended = true, active = false where association_id = 'pm' and email = 'free@pm.test'$$);
select may('MEM-7','lifts a suspension','LM F',$$update memberships set suspended = false, active = true where association_id = 'pm' and email = 's@pm.test'$$);
select may('MEM-8','the type','LM F',$$update memberships set membership = 't1' where association_id = 'pm' and email = 'm@pm.test'$$);
select may('MEM-8','renewed','LM F',format($$update memberships set renewed_year = %s where association_id = 'pm' and email = 'rn@pm.test'$$, membership_year_of('{}')), seen => $$select renewed_year = membership_year_of('{}') from memberships where association_id = 'pm' and email = 'rn@pm.test'$$);
select may('MEM-9','removes a member','LM F',$$delete from memberships where association_id = 'pm' and email = 'hidden@pm.test'$$);
select may('MEM-9','not one who is on a game','',$$delete from memberships where association_id = 'pm' and email = 'm@pm.test'$$, proof => $$select 1 from appointments where association_id = 'pm' and pid = 'pm_m'$$);
select may('MEM-11','a member''s line','ADMINS',$$select 1 from memberships where association_id = 'pm' and email = 'free@pm.test'$$);
select may('MEM-11','their own line','LIST',$$select 1 from memberships where association_id = 'pm' and email = '{me}'$$);
select may('MEM-12','a past year''s list','LA AP LV LM F',$$select 1 from membership_years where association_id = 'pm' and email = 'free@pm.test'$$);
select may('MEM-12','their own years','M RN S X',$$select 1 from membership_years where association_id = 'pm' and email = '{me}'$$);
select may('MEM-13','where else a member belongs','M LM F O',$$select 1 from membership_lines('m@pm.test') l where l.association_id = 'px'$$);
select may('MEM-13','not where they are only suspended','S',$$select 1 from membership_lines('s@pm.test') l where l.association_id = 'ps'$$, 'ADMINS', proof => $$select 1 from memberships where association_id = 'ps' and email = 's@pm.test'$$);
select may('MEM-14','moves a membership to another ' || k,'',format('update memberships set %s where association_id = ''pm'' and email = ''free@pm.test''', s)) from (values ('association', $$association_id = 'px'$$), ('person', $$email = 'new@pm.test'$$)) v(k, s);

-- ===== Profile and personal information =====
select may('PRO-1','their own profile','SIGNED P',$$update people set phone = '0400000001' where email = '{me}'$$, seen => $$select phone = '0400000001' from people where email = '{me}'$$);
select may('PRO-1','reads their own profile','SIGNED P',$$select 1 from people where email = '{me}' and dob is not null$$);
select may('PRO-1','not the email address','',$$update people set email = 'z' || email where email = '{me}'$$, proof => $$select 1 from people where email = 'm@pm.test'$$);
select may('PRO-2','a member''s mobile and accreditation','LA AP LV LM F',$$select 1 from memberships m, member_card(m) c where m.association_id = 'pm' and m.email = 'm@pm.test' and c.phone is not null and c.accreditation is not null$$, 'M');
select may('PRO-2','not of a member who does not share','',$$select 1 from memberships m, member_card(m) c where m.association_id = 'pm' and m.email = 'hidden@pm.test' and c.phone is not null$$, proof => $$select 1 from people where email = 'hidden@pm.test' and phone is not null$$);
select may('PRO-2','while invited, only what the association entered','LA AP LV LM F',$$select 1 from memberships m, member_card(m) c where m.association_id = 'pm' and m.email = 'i@pm.test' and c.phone = '0411'$$, 'I');
select may('PRO-3','a member''s date of birth and address','LM F',$$select 1 from memberships m, member_card(m) c where m.association_id = 'pm' and m.email = 'free@pm.test' and c.dob is not null and c.address is not null$$);
select may('PRO-3','...or straight from the profile','LM F',$$select 1 from people where email = 'free@pm.test'$$);
select may('PRO-4','a member''s name','ADMINS',$$select 1 from memberships m, member_card(m) c where m.association_id = 'pm' and m.email = 'x@pm.test' and c.name = 'Name X'$$, 'X M RN');
select may('PRO-4','members read no profile of another','LM F',$$select 1 from people where email = 'm@pm.test'$$, 'M O');
select may('PRO-4','names only, on a published round','M RN ADMINS',$$select 1 from rounds where association_id = 'pm' and id = 'up' and data::text ~ 'Name S' and data::text !~ '@'$$);
select may('PRO-5','never what is already there','',$$select officer_add_person('pm', '{"email":"m@pm.test","phone":"0000","address":"Taken"}')$$, seen => $$select phone = '0000' or address = 'Taken' from people where email = 'm@pm.test'$$, proof => $$select 1 from people where email = 'm@pm.test' and phone is not null$$);
select may('PRO-5','straight on the profile','M',$$update people set phone = '0400000001' where email = 'm@pm.test'$$);
select may('PRO-5','a blank','LM F',$$select officer_add_person('pm', '{"email":"free@pm.test","phone":"0477"}')$$, seen => $$select phone = '0477' from people where email = 'free@pm.test'$$);
select may('PRO-6','switches sharing on for themselves','LIST',$$update memberships set details_shared = true where association_id = 'pm' and email = '{me}'$$, seen => $$select details_shared from memberships where association_id = 'pm' and email = '{me}'$$);
select may('PRO-6','not for someone else','',$$update memberships set details_shared = true where association_id = 'pm' and email = 'hidden@pm.test'$$, seen => $$select details_shared from memberships where association_id = 'pm' and email = 'hidden@pm.test'$$, proof => $$select 1 from memberships where association_id = 'pm' and email = 'hidden@pm.test' and not details_shared$$);
select may('PRO-7','what was entered about them','I LM F',$$select 1 from invite_details where association_id = 'pm' and email = 'i@pm.test' and data ->> 'phone' = '0411'$$);
select may('PRO-8','a member''s join answers','LM F',$$select 1 from member_answers where association_id = 'pm' and email = 'x@pm.test'$$, 'X');
select may('PRO-8','...nor beside the member''s line','LM F',$$select 1 from memberships m where m.association_id = 'pm' and m.email = 'x@pm.test' and join_answers(m) is not null$$, 'X');
select may('PRO-8','their own','LIST',$$select 1 from member_answers where association_id = 'pm' and email = '{me}'$$);

-- ===== Admins =====
select may('ADM-1','their own permissions','ADMINS',$$select 1 from officers where association_id = 'pm' and email = '{me}'$$);
select may('ADM-1','who the other admins are','F',$$select 1 from officers where association_id = 'pm' and email = 'zero@pm.test'$$);
select may('ADM-2','adds an admin','F P',$$insert into officers (association_id, email, perms) values ('pm', 'free@pm.test', '{members}')$$);
select may('ADM-2','changes what an admin may do','F',$$update officers set perms = '{members}' where association_id = 'pm' and email = 'lp@pm.test'$$);
select may('ADM-2','removes an admin','F',$$delete from officers where association_id = 'pm' and email = 'lp@pm.test'$$);
select may('ADM-2','never their own permissions','',$$update officers set perms = '{allocate,publish,availability,members,reports,meetings}' where association_id = 'pm' and email = '{me}'$$, proof => $$select 1 from officers where association_id = 'pm'$$);
select may('ADM-2','...nor adds themselves','',$$insert into officers (association_id, email) values ('pm', '{me}')$$, proof => $$select 1$$);

-- ===== Availability =====
select may('AVL-1','their own answers','M RN',$$insert into availability (association_id, season_id, email, data) values ('pm', 's1', '{me}', '{"answers":{}}') on conflict (association_id, season_id, email) do update set data = excluded.data$$, 'ADMINS');
select may('AVL-1','...where membership is not required; a former member asks to join first','W I M RN F',$$insert into availability (association_id, season_id, email, data) values ('pn', 's1', '{me}', '{}')$$);
select may('AVL-1','a former member who has asked again, where membership is not required','X',$$with a as (update memberships set non_member = false where association_id = 'pn' and email = '{me}' and non_member and renewed_year is not null returning 1) select 1 from a$$, 'I');
select may('AVL-1','not for a season that is not there','',$$insert into availability (association_id, season_id, email, data) values ('pm', 'nope', '{me}', '{}')$$, 'ADMINS', proof => $$select 1 where not exists (select 1 from seasons where id = 'nope')$$);
select may('AVL-2','...for a day that has passed','',format($$insert into availability (association_id, season_id, email, data) values ('pm', 's1', '{me}', '{"days":{"k:%s":"no"}}') on conflict (association_id, season_id, email) do update set data = excluded.data$$, current_date - 9),
  seen => format($$select exists (select 1 from availability where association_id = 'pm' and email = '{me}' and data #>> '{days,k:%s}' = 'no')$$, current_date - 9), proof => $$select 1 from seasons where association_id = 'pm' and id = 's1'$$);
select may('AVL-2','someone else''s, for a day that has passed','',format($$update availability set data = '{"days":{"k:%s":"no"}}' where association_id = 'pm' and email = 'free@pm.test'$$, current_date - 9),
  seen => format($$select data #>> '{days,k:%s}' is distinct from 'yes' from availability where association_id = 'pm' and email = 'free@pm.test'$$, current_date - 9), proof => format($$select 1 from availability where association_id = 'pm' and email = 'free@pm.test' and data #>> '{days,k:%s}' = 'yes'$$, current_date - 9));
select may('AVL-2','the days to come in the same save go through','LA AP LV F',format($$update availability set data = '{"days":{"k:%s":"no","k:%s":"yes"},"name":"kept"}' where association_id = 'pm' and email = 'free@pm.test'$$, current_date - 9, current_date + 9),
  seen => format($$select data #>> '{days,k:%s}' = 'yes' and data #>> '{days,k:%s}' = 'yes' and data ->> 'name' = 'kept' from availability where association_id = 'pm' and email = 'free@pm.test'$$, current_date - 9, current_date + 9));
select may('AVL-3','someone else''s answers','LA AP LV LM F',$$select 1 from availability where association_id = 'pm' and email = 'free@pm.test'$$);
select may('AVL-4','someone else''s answers','LA AP LV F',$$update availability set data = '{"days":{"x":"yes"}}' where association_id = 'pm' and email = 'free@pm.test'$$);
select may('AVL-4','...or gives them for someone','LA AP LV F',$$insert into availability (association_id, season_id, email, data) values ('pm', 's1', 'hidden@pm.test', '{}')$$);
create table pm_seen as select id as seen_id, updated_at as at from seasons where association_id = 'pm' order by updated_at desc limit 1; grant select on pm_seen to anon, authenticated;
select may('AVL-5','seasons and dates','LA AP LV F',$$insert into seasons (association_id, id, name) values ('pm', 's2', 'Next')$$);
select may('AVL-5','...changing them','LA AP LV F',$$update seasons set data = '{"added":{}}' where association_id = 'pm' and id = 's1'$$);
select may('AVL-5','...onto the season as it was read','LA AP LV F',$$select 1 where save_season('pm', 's1', '{"added":{"k":["2099-01-01"]}}', (select seen_id from pm_seen), (select at from pm_seen))$$, seen => $$select data #>> '{added,k,0}' = '2099-01-01' from seasons where association_id = 'pm' and id = 's1'$$);
select may('AVL-6','the season''s dates','M RN ADMINS',$$select 1 from seasons where association_id = 'pm' and id = 's1'$$);
select may('AVL-6','...where membership is not required','W M RN F',$$select 1 from seasons where association_id = 'pn' and id = 's1'$$, 'I');

-- ===== Player umpires =====
select may('PLU-1','sets it up','F P',$$update associations set config = config || '{"playerUmpire":{"enabled":true,"title":"T"}}' where id = 'pm'$$);
select may('PLU-1','switches the feature on','P',$$insert into association_flags values ('pm', 'player_umpire', true) on conflict (association_id, key) do update set enabled = true$$);
select may('PLU-2','puts nobody on a game themselves','LA AP LV F',$$insert into appointments (association_id, game_id, date, slot_index, pid, player_umpire) values ('pm', 'g-up2', current_date + 5, 0, 'pm_free', true)$$);

-- ===== Fixtures =====
select may('FIX-1','a game they are not on','M RN ADMINS',$$select 1 from games where association_id = 'pm' and id = 'g-up2'$$);
select may('FIX-1','...its ground and time','M RN ADMINS',$$select 1 from game_days where association_id = 'pm' and game_id = 'g-up2'$$);
select may('FIX-1','a game they were given','M RN S X ADMINS',$$select 1 from games where association_id = 'pm' and id = 'g-up'$$);
select may('FIX-1','the fixture list','M RN ADMINS',$$select 1 from fixture_rounds('pm', null) where id = 'dr'$$);
select may('FIX-1','...where membership is not required','W M RN F',$$select 1 from games where association_id = 'pn' and id = 'g-up'$$, 'S X I');
create table pm_mark as select game_mark(g) as mark from games g where association_id = 'pm' and id = 'g-dr'; grant select on pm_mark to anon, authenticated;
select may('FIX-2','a round','LA AP LV F',$$insert into rounds (association_id, id, published) values ('pm', 'nw', false)$$);
select may('FIX-2','a game, saved with its days','LA AP LV F',$$select save_games('pm', 'dr', '[{"game":{"id":"nw","slots":1},"days":[{"day_no":1,"date":"2099-01-01"}],"appts":[]}]')$$, seen => $$select exists (select 1 from game_days where association_id = 'pm' and game_id = 'nw')$$);
select may('FIX-2','...onto the game as it was read','LA AP LV F',$$select 1 where save_games_seen('pm', 'dr', jsonb_build_array(jsonb_build_object('game', '{"id":"g-dr","slots":9,"home_name":"Seen"}'::jsonb, 'days', '[]'::jsonb, 'appts', '[]'::jsonb, 'seen', (select mark from pm_mark)))) ? 'saved'$$, seen => $$select home_name = 'Seen' from games where association_id = 'pm' and id = 'g-dr'$$);
select may('FIX-2','...a round''s own details','LA AP LV F',$$select 1 where change_round('pm', 'dr', '{"title":"Renamed"}')$$, seen => $$select title = 'Renamed' and data ? 'secretBoard' from rounds where association_id = 'pm' and id = 'dr'$$);
select may('FIX-2','a grade','LA AP LV F',$$insert into grades (association_id, name) values ('pm', 'B')$$);
select may('FIX-2','a game''s teams','LA AP LV F',$$update games set home_name = 'Other' where association_id = 'pm' and id = 'g-up'$$);
select may('FIX-2','never to another association','',$$update games set association_id = 'px', round_id = 'xr' where association_id = 'pm' and id = 'g-up2'$$, proof => $$select 1 from games where association_id = 'pm' and id = 'g-up2'$$);
select may('FIX-3','deletes a round not published','LA AP LV F',$$delete from rounds where association_id = 'pm' and id = 'dr'$$);
select may('FIX-3','deletes a published round','AP F',$$delete from rounds where association_id = 'pm' and id = 'up'$$);
select may('FIX-3','deletes a published game','AP F',$$delete from games where association_id = 'pm' and id = 'g-up2'$$);
select may('FIX-3','never a locked round','',$$delete from rounds where association_id = 'pm' and id = 'lk'$$);
select may('FIX-4','reads game notes','ADMINS',$$select 1 from game_notes where association_id = 'pm' and game_id = 'g-up' and change_note is not null$$);
select may('FIX-4','writes them','LA AP LV F',$$update game_notes set change_note = 'New' where association_id = 'pm' and game_id = 'g-up'$$);
select may('FIX-5','a locked game''s ' || k,'',s) from (values ('ground', $$update game_days set ground = 'X' where association_id = 'pm' and game_id = 'g-lk'$$), ('teams', $$update games set home_name = 'X' where association_id = 'pm' and id = 'g-lk'$$),
  ('place in the round', $$insert into games (association_id, id, round_id) values ('pm', 'late', 'lk')$$)) v(k, s);
select may('FIX-5','the ground once a Full Admin has opened it','LA AP LV F',$$update game_days set ground = 'X' where association_id = 'pm' and game_id = 'g-op'$$);
select may('FIX-6','a postponed game to its new week','LA AP LV F',format($$select save_games('pm', 'dr', '[{"game":{"id":"g-lk","slots":1},"days":[{"day_no":1,"date":"%s"}],"appts":[]}]')$$, current_date + 9),
  seen => $$select round_id = 'dr' and not exists (select 1 from appointments where association_id = 'pm' and game_id = 'g-lk') from games where association_id = 'pm' and id = 'g-lk'$$);

-- ===== Allocations, publishing and locking =====
select may('ALC-1','a draft round','LA LP AP LV F',$$select 1 from rounds where association_id = 'pm' and id = 'dr' and data ? 'secretBoard'$$);
select may('ALC-1','who is on a draft','LA LP AP LV F',$$select 1 from appointments where association_id = 'pm' and game_id = 'g-dr'$$);
select may('ALC-1','...or that there is one','LA LP AP LV F',$$select 1 from rounds where association_id = 'pm' and not published$$);
select may('ALC-2','allocates an umpire','LA AP LV F',$$insert into appointments (association_id, game_id, date, slot_index, pid) values ('pm', 'g-up2', current_date + 5, 0, 'pm_free')$$);
select may('ALC-2','changes one','LA AP LV F',$$update appointments set pid = 'pm_free' where association_id = 'pm' and game_id = 'g-up' and pid = 'pm_m'$$);
select may('ALC-2','takes one off','LA AP LV F',$$delete from appointments where association_id = 'pm' and game_id = 'g-up' and pid = 'pm_m'$$);
select may('ALC-2','...and remembers how many umpires a grade gets','LA AP LV F',$$select 1 where save_settings('pm', '{"slotsByGrade":{"pmGrade":3}}', '{}') = 'saved'$$, seen => $$select data #>> '{slotsByGrade,pmGrade}' = '3' from association_settings where association_id = 'pm'$$);
select may('ALC-2','not someone of another association','',$$insert into appointments (association_id, game_id, date, slot_index, pid) values ('pm', 'g-up2', current_date + 5, 0, 'px_both')$$, proof => $$select 1 from memberships where pid = 'px_both'$$);
select may('ALC-4','publishes','AP F',$$update rounds set published = true, data = data || '{"publishedAlloc":{},"publishedAt":"x"}' where association_id = 'pm' and id = 'dr'$$);
select may('ALC-4','publishes again','AP F',$$update rounds set data = data || '{"publishedAlloc":{},"publishedAt":"y"}' where association_id = 'pm' and id = 'up'$$);
select may('ALC-4','publishes with the last look at the answers','AP F',$$select 1 where publish_round('pm', 'dr', '{}', '[]') ? 'published'$$, seen => $$select published from rounds where association_id = 'pm' and id = 'dr'$$);
select may('ALC-4','...never through the details of a round','AP F',$$select 1 where change_round('pm', 'dr', '{"published":true}')$$, seen => $$select published from rounds where association_id = 'pm' and id = 'dr'$$);
select may('ALC-4','unpublishes','AP F',$$update rounds set published = false where association_id = 'pm' and id = 'up'$$);
select may('ALC-5','a published round','M RN ADMINS',$$select 1 from rounds where association_id = 'pm' and id = 'up' and published$$);
select may('ALC-5','their own game only, with nobody else''s name','M RN S X',$$select 1 from former_rounds('pm') r where r ->> 'id' = 'up' and r -> 'data' ? 'dates' and (r::text ~ '{pid}' or '{pid}' = 'pm_rn') and r::text !~ case '{pid}' when 'pm_s' then 'pm_m|pm_x' when 'pm_x' then 'pm_m|pm_s' else 'pm_s"|pm_x"' end$$);
select may('ALC-5','who else is on the games','M RN ADMINS',$$select 1 from rounds where association_id = 'pm' and id = 'up' and data #>> '{publishedAlloc,g-up,x,1,n}' = 'Name S'$$);
select may('ALC-5','not the working board, which can be ahead of what was published','LA LP AP LV F',$$select 1 from appointments where association_id = 'pm' and game_id = 'g-up' and pid = 'pm_rn'$$);
select may('ALC-5','...where membership is not required','W M RN F',$$select 1 from rounds where association_id = 'pn' and id = 'up'$$, 'I');
select may('ALC-6','a locked round''s umpires','',$$update appointments set pid = 'pm_free' where association_id = 'pm' and game_id = 'g-lk' and pid = 'pm_m'$$);
select may('ALC-6','what was published of it','',$$update rounds set published = false where association_id = 'pm' and id = 'lk'$$, proof => $$select 1 from rounds where association_id = 'pm' and id = 'lk' and published$$);
select may('ALC-6','its umpires once a Full Admin has opened it','LA AP LV F',$$update appointments set pid = 'pm_free' where association_id = 'pm' and game_id = 'g-op' and pid = 'pm_m'$$);
select may('ALC-6','publishing it once opened','AP F',$$update rounds set published = false where association_id = 'pm' and id = 'op'$$);
select may('ALC-7','opens a locked round','F P',$$insert into round_reopens (association_id, round_id, until) values ('pm', 'lk', now() + interval '24 hours')$$);
select may('ALC-7','not for longer than a day','',$$insert into round_reopens (association_id, round_id, until) values ('pm', 'lk', now() + interval '3 days')$$);

-- ===== Pulling out =====
select may('WDR-1','pulls out of their own game','M RN S X',format($$insert into withdrawals (association_id, id, email, pid, data) values ('pm', 'own', '{me}', '{pid}', '{"games":[{"roundId":"up","gameId":"g-up","date":"%s"}]}')$$, current_date + 5));
select may('WDR-1','not for someone else','',format($$insert into withdrawals (association_id, id, email, pid, data) values ('pm', 'oth', 'free@pm.test', 'pm_free', '{"games":[{"roundId":"up","gameId":"g-up","date":"%s"}]}')$$, current_date + 5));
select may('WDR-1','not of a game that is over, whichever way','',format($$select pull_out('pm', '[{"gameId":"g-pa","date":"%s"}]')$$, current_date - 2), proof => $$select 1 from games where association_id = 'pm' and id = 'g-pa'$$);
select may('WDR-1','it stands: they cannot take it back','LA AP LV F',$$delete from withdrawals where association_id = 'pm' and id = 'w1'$$);
select may('WDR-2','...once the day has passed','',format($$insert into withdrawals (association_id, id, email, pid, data) values ('pm', 'old', '{me}', '{pid}', '{"games":[{"roundId":"pa","gameId":"g-pa","date":"%s"}]}')$$, current_date - 2), proof => $$select 1 from games where association_id = 'pm' and id = 'g-pa'$$);
select may('WDR-2','...nor hidden among days to come','',format($$insert into withdrawals (association_id, id, email, pid, data) values ('pm', 'mix', '{me}', '{pid}', '{"games":[{"roundId":"up","gameId":"g-up","date":"%s"},{"roundId":"pa","gameId":"g-pa","date":"%s"}]}')$$, current_date + 5, current_date - 2), proof => $$select 1 from games where association_id = 'pm' and id = 'g-pa'$$);
select may('WDR-3','pull-outs','LA AP LV LM F',$$select 1 from withdrawals where association_id = 'pm' and id = 'w1'$$);
select may('WDR-4','marks one as dealt with','LA AP LV F',$$update withdrawals set handled = true where association_id = 'pm' and id = 'w1'$$);

-- ===== Match reports =====
select may('REP-1','sends their own report','M RN S X',$$insert into match_reports (association_id, game_id, pid, email, data) values ('pm', 'g-pa', '{pid}', '{me}', '{"answers":{}}')$$);
select may('REP-1','not after the due date','',$$insert into match_reports (association_id, game_id, pid, email, data) values ('pm', 'g-lk', '{pid}', '{me}', '{"answers":{}}')$$, proof => $$select 1 from appointments where association_id = 'pm' and game_id = 'g-lk' and pid = 'pm_m'$$);
select may('REP-1','not for a round not published','',$$insert into match_reports (association_id, game_id, pid, email, data) values ('pm', 'g-dr', '{pid}', '{me}', '{"answers":{}}')$$, proof => $$select 1 from appointments where association_id = 'pm' and game_id = 'g-dr' and pid = 'pm_m'$$);
select may('REP-1','changes it while it is open for them','M',$$update match_reports set data = '{"answers":{"a":2}}' where association_id = 'pm' and game_id = 'g-op' and email = '{me}'$$);
select may('REP-2','a report','M LR F',$$select 1 from match_reports where association_id = 'pm' and game_id = 'g-op' and email = 'm@pm.test'$$);
select may('REP-2','their own, turned down or not','M R',$$select 1 from match_reports where association_id = 'pm' and game_id = 'g-op' and email = '{me}'$$);
select may('REP-3','someone else''s report','',$$update match_reports set data = '{"answers":{"a":3}}' where association_id = 'pm' and email = 'free@pm.test'$$);
select may('REP-3','...or writes it for them','',$$insert into match_reports (association_id, game_id, pid, email, data) values ('pm', 'g-pa', 'pm_x', 'x@pm.test', '{"answers":{}}')$$, 'X');
select may('REP-4','opens a closed report','LR F',$$insert into report_reopens (association_id, game_id, pid, until) values ('pm', 'g-lk', 'pm_m', now() + interval '24 hours')$$);
select may('REP-4','not for longer than a day','',$$insert into report_reopens (association_id, game_id, pid, until) values ('pm', 'g-lk', 'pm_m', now() + interval '3 days')$$);
select may('REP-5','removes a report and says why','F',$$select remove_report('pm', 'g-op', 'pm_m', 'Sent for the wrong game')$$,
  seen => $$select not exists (select 1 from match_reports where association_id = 'pm' and game_id = 'g-op' and pid = 'pm_m')
    and exists (select 1 from audit_log where table_name = 'match_reports' and action = 'DELETE' and association_id = 'pm' and actor = '{me}' and old_row ->> 'pid' = 'pm_m' and new_row ->> 'reason' = 'Sent for the wrong game')$$);
select may('REP-5','not without a reason','',$$select remove_report('pm', 'g-op', 'pm_m', '  ')$$, proof => $$select 1 from match_reports where association_id = 'pm' and game_id = 'g-op' and pid = 'pm_m'$$);
select may('REP-5','not straight from the table','',$$delete from match_reports where association_id = 'pm' and game_id = 'g-op'$$);

-- ===== Meetings =====
select may('MTG-1','calls a meeting','LT F',$$insert into meetings (association_id, title, meeting_date, start_time) values ('pm', 'New', current_date + 9, '18:00')$$);
select may('MTG-1','changes one','LT F',$$update meetings set title = 'Moved' where association_id = 'pm' and id = 'later'$$);
select may('MTG-1','calls one that has already started','',$$insert into meetings (association_id, title, meeting_date, start_time) values ('pm', 'Gone', current_date - 2, '18:00')$$);
select may('MTG-1','moves one into the past','',$$update meetings set meeting_date = current_date - 2 where association_id = 'pm' and id = 'later'$$);
select may('MTG-1','renames one already held','LT F',$$update meetings set title = 'Renamed' where association_id = 'pm' and id = 'over'$$);
select may('MTG-1','cancels one','LT F',$$delete from meetings where association_id = 'pm' and id = 'later'$$);
select may('MTG-2','a meeting for all members','M RN ADMINS',$$select 1 from meetings where association_id = 'pm' and id = 'now'$$);
select may('MTG-2','a meeting for office bearers','M LT F',$$select 1 from meetings where association_id = 'pm' and id = 'board'$$);
select may('MTG-2','one held in another year they were a member','M RN ADMINS',$$select 1 from meetings where association_id = 'pm' and id = 'old'$$);
select may('MTG-2','their association''s past meetings','M RN S X',$$select 1 where my_association('pm') @> '{"meetings":[{"id":"old","minutes":true}]}'$$);
select may('MTG-2','the agenda of one, minutes or not','M RN S X',$$select 1 where my_meeting('pm', 'oldd') ->> 'agenda' = 'Agenda'$$);
select may('MTG-7','saves minutes for review','LT F',$$select save_minutes('pm', 'now', '[{"title":"One","text":"Said"}]', false, 0)$$);
select may('MTG-7','publishes them','LT F',$$select save_minutes('pm', 'now', '[{"title":"One","text":"Said"}]', true, 0)$$);
select may('MTG-7','reads minutes not published','LT F',$$select 1 from meeting_minutes where association_id = 'pm' and meeting_id = 'oldd'$$);
select may('MTG-7','not straight into the table','',$$insert into meeting_minutes (association_id, meeting_id, items, saved_by) values ('pm', 'now', '[]', 'x')$$);
select may('MTG-8','published minutes, and who came','M RN S X',$$select 1 where my_meeting('pm', 'old') ?& '{minutes,attended,apologies}'$$);
select may('MTG-8','an office bearers'' meeting','M',$$select 1 where my_meeting('pm', 'oldb') ? 'minutes'$$);
select may('MTG-8','not before they are published','',$$select 1 where my_meeting('pm', 'oldd') ?| '{minutes,attended,apologies}'$$, proof => $$select 1 from meeting_minutes where association_id = 'pm' and meeting_id = 'oldd' and published_at is null$$);
select may('MEM-15','an association they are no longer in','S X',$$select 1 from my_past_associations() where association_id = 'pm'$$);
select may('MTG-3','replies for themselves','M RN ADMINS',$$insert into meeting_attendance (association_id, meeting_id, email, reply) values ('pm', 'later', '{me}', 'apology')$$);
select may('MTG-3','to a meeting for office bearers','M LT F',$$insert into meeting_attendance (association_id, meeting_id, email, reply) values ('pm', 'board', '{me}', 'online')$$);
select may('MTG-3','not once it is over','',$$insert into meeting_attendance (association_id, meeting_id, email, reply) values ('pm', 'over', '{me}', 'apology')$$, 'LT F', proof => $$select 1 from meetings where association_id = 'pm' and id = 'over'$$);
select may('MTG-3','not for someone else','LT F',$$insert into meeting_attendance (association_id, meeting_id, email, reply) values ('pm', 'later', 'free@pm.test', 'apology')$$);
select may('MTG-4','checks in with the code','M RN ADMINS',$$select meeting_check_in('pm', 'now', 'code-now')$$, seen => $$select attended = 'in_person' from meeting_attendance where association_id = 'pm' and meeting_id = 'now' and email = '{me}'$$);
select may('MTG-4','joins online and gets the link','M RN ADMINS',$$select 1 where meeting_join_online('pm', 'now') = 'https://x.test/now'$$);
select may('MTG-4','to a meeting for office bearers','M',$$select meeting_check_in('pm', 'board', 'code-board')$$);
select may('MTG-4','joins an office bearers'' meeting online','M',$$select meeting_join_online('pm', 'board')$$);
select may('MTG-4','not ' || k,'',s, proof => $$select 1 from meeting_keys k join meetings m on m.association_id = k.association_id and m.id = k.meeting_id where k.association_id = 'pm' and k.token = 'code-now'$$) from (values
  ('with the wrong code', $$select meeting_check_in('pm', 'now', 'code-later')$$), ('before the window', $$select meeting_check_in('pm', 'later', 'code-later')$$), ('after it', $$select meeting_check_in('pm', 'over', 'code-over')$$),
  ('online before the window', $$select meeting_join_online('pm', 'later')$$), ('online after it', $$select meeting_join_online('pm', 'over')$$), ('online when it is in person', $$select meeting_join_online('pm', 'person')$$)) v(k, s);
select may('MTG-4','not by writing it down themselves','LT F',$$insert into meeting_attendance (association_id, meeting_id, email, attended) values ('pm', 'later', '{me}', 'in_person')$$);
select may('MTG-5','the check-in code','LT F',$$select 1 from meeting_keys where association_id = 'pm' and meeting_id = 'now'$$);
select may('MTG-5','the online link','LT F',$$select 1 from meeting_links where association_id = 'pm' and meeting_id = 'now'$$);
select may('MTG-6','who attended','LT F',$$select 1 from meeting_attendance where association_id = 'pm' and email = 'free@pm.test'$$);
select may('MTG-6','corrects it','LT F',$$update meeting_attendance set officer_status = 'absent' where association_id = 'pm' and email = 'free@pm.test'$$);

-- ===== Notifications, feedback, usage =====
select may('NOT-2','an alert email to the association, by pulling out','M RN S X',format($$with w as (insert into withdrawals (association_id, id, email, pid, data) values ('pm', 'nt', '{me}', '{pid}', '{"games":[{"roundId":"up","gameId":"g-up","date":"%s"}]}') returning 1) select 1 from w$$, current_date + 5));
select may('NOT-2','without pulling out','',$$insert into mail_queue (association_id, to_email, message) values ('pm', 'alerts@pm.test', '{}')$$);
insert into withdrawals (association_id, id, email, pid, data) select 'pm', 'nt-' || c, pm_mail(c), 'pm_' || lower(c), '{"games":[]}' from unnest('{M,S,X}'::text[]) c;
select may('NOT-2','after pulling out','M S X',$$insert into mail_queue (association_id, to_email, message) values ('pm', 'alerts@pm.test', '{}')$$);
select may('NOT-2','...without knowing the address','M S X',$$insert into mail_queue (association_id, to_email, message) values ('pm', '', '{}')$$, seen => $$select exists (select 1 from mail_queue where association_id = 'pm' and to_email = 'alerts@pm.test' and sender = '{me}')$$);
delete from withdrawals where id like 'nt-%';
select may('NOT-2','to no other address','',$$insert into mail_queue (association_id, to_email, message) values ('pm', 'someone@else.test', '{}')$$, proof => $$select 1 from associations where id = 'pm' and notify_email <> 'someone@else.test'$$);
select may('FBK-1','a suggestion in their own name','SIGNED',$$insert into feedback (kind, message) values ('idea', 'Please add')$$, seen => $$select exists (select 1 from feedback where message = 'Please add' and email = '{me}')$$);
select may('FBK-1','not in someone else''s','',$$insert into feedback (kind, message, email) values ('idea', 'Please add', 'free@pm.test')$$);
select may('FBK-2','reads feedback','P',$$select 1 from feedback where message = 'Broken here'$$);
select may('FBK-2','answers it','P',$$update feedback set status = 'fixed' where message = 'Broken here'$$);
select may('USE-1','adds a count','SIGNED',$$insert into events (name) values ('app_open')$$);
select may('USE-1','reads them','P',$$select 1 from events where name = 'app_open'$$);
reset role; update feature_flags set enabled_by_default = true where key like 'telemetry%';
insert into usage_sessions (id, who, schema, env) values ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000ee', 1, 'staging');
insert into usage_events (id, at, session_id, name) values ('00000000-0000-4000-8000-0000000000e2', now(), '00000000-0000-4000-8000-0000000000e1', 'app_open');
insert into error_groups (fingerprint, env, kind, severity) values (md5('pm'), 'staging', 'caught', 'error');
insert into error_samples (id, at, env, fingerprint, session_id) values ('00000000-0000-4000-8000-0000000000e3', now(), 'staging', md5('pm'), '00000000-0000-4000-8000-0000000000e1');
insert into usage_days values (current_date, '', '00000000-0000-4000-8000-0000000000ee', 1, 1, true, false, true, false, false, true, false);
insert into usage_features (month, association_id, who, name, times, days, admin, umpire, env) values (current_date, '', '00000000-0000-4000-8000-0000000000ee', 'round_published', 1, 1, true, false, 'staging');
insert into usage_people (month, env, association_id, who, active, admin, umpire, phone, tablet, desktop, installed, in_browser, screens, kit) values (date_trunc('month', current_date)::date, 'staging', '', '00000000-0000-4000-8000-0000000000ee', 1, 1, 0, 1, 0, 0, 1, 0, 1, 1);
insert into usage_sums (association_id, span, env, start, data) values ('', 'day', 'staging', current_date, '{"people":{"":9}}'); insert into usage_left_out values ('pm-try', 'a test');
insert into usage_metrics (day, metric, value) values (current_date, 'day_people', 9);
insert into feedback (kind, message, email, ref) values ('bug', 'Look into this', 'm@pm.test', 'SU-AAAA-BBBB-CCCC');
insert into feedback_diagnostics (feedback_id, session_id, data) select id, '00000000-0000-4000-8000-0000000000e1', '{"v":1}' from feedback where ref = 'SU-AAAA-BBBB-CCCC';
select may('USE-2','their own visit and a step','SIGNED',$$select log_usage('{"id":"00000000-0000-4000-8000-0000000000f1","env":"staging","schema":1}', '[{"id":"00000000-0000-4000-8000-0000000000f2","name":"app_open"}]')$$, seen => $$select exists (select 1 from usage_events e join usage_sessions s on s.id = e.session_id where e.id = '00000000-0000-4000-8000-0000000000f2' and s.who = '00000000-0000-4000-8000-00000000000a')$$);
select may('USE-2','not in someone else''s visit','',$$select log_usage('{"id":"00000000-0000-4000-8000-0000000000e1","schema":1}', '[]')$$, proof => $$select 1 from usage_sessions where id = '00000000-0000-4000-8000-0000000000e1'$$);
select may('USE-2','not straight into the tables','',s, proof => $$select 1$$) from (values ($$insert into usage_sessions (id, who, schema, env) values (gen_random_uuid(), gen_random_uuid(), 1, 'staging')$$), ($$insert into usage_events (id, at, session_id, name) values (gen_random_uuid(), now(), '00000000-0000-4000-8000-0000000000e1', 'app_open')$$),
  ($$insert into error_groups (fingerprint, env, kind, severity) values (md5('x'), 'staging', 'x', 'error')$$), ($$update error_groups set times = 0$$), ($$delete from error_groups$$), ($$insert into usage_metrics (day, metric, value) values (current_date, 'day_people', 1)$$)) v(s);
select may('USE-3','the totals','P',$$select 1 from usage_totals(current_date, current_date, '', 'day', 'staging') where metric = 'people' and value = 9$$);
select may('USE-3','which days are missing','P',$$select 1 from usage_coverage(current_date, current_date)$$);
select may('USE-3','who came back to a feature, in numbers','P',$$select count(*) from usage_adoption(current_date)$$);
select may('USE-3','the kinds of fault','P',$$select 1 from error_groups where fingerprint = md5('pm')$$);
select may('USE-4','reads ' || t || ', the owner''s own sign-in neither','',format('select 1 from %I', t), proof => format('select 1 from %I', t)) from unnest(array['usage_sessions', 'usage_events', 'error_samples', 'usage_days', 'usage_people', 'usage_sums', 'usage_left_out', 'usage_features', 'usage_metrics', 'feedback_diagnostics', 'event_names']) t;
select may('USE-4','runs the nightly job or its parts','',s, proof => $$select 1$$) from (values ($$select tidy_usage()$$), ($$select roll_up_usage(current_date)$$), ($$select roll_up_features(current_date)$$), ($$select snapshot_associations()$$), ($$select roll_up_periods(current_date, current_date)$$), ($$select usage_people_between(current_date, current_date, '', 'staging')$$), ($$select known_minor('x@x.test')$$)) v(s);
select may('FBK-3','with a reason, which is written down','P',$$select support_report('SU-AAAA-BBBB-CCCC', 'Ticket 12')$$, seen => $$select exists (select 1 from audit_log where action = 'ACCESS' and actor = '{me}' and new_row ->> 'reason' = 'Ticket 12')$$);
select may('FBK-3','not without one','',$$select support_report('SU-AAAA-BBBB-CCCC', '')$$, proof => $$select 1$$);
reset role; delete from usage_sessions; delete from error_groups; delete from usage_days; delete from usage_people; delete from usage_sums; delete from usage_left_out; delete from usage_features; delete from usage_metrics; delete from feedback where ref is not null; update feature_flags set enabled_by_default = false where key like 'telemetry%';
select may('EXP-2','downloads the members list, which is written down','F',$$select record_download('pm', 'members 2026/27', 40)$$, seen => $$select exists (select 1 from audit_log where association_id = 'pm' and action = 'DOWNLOAD' and actor = '{me}' and row_key = 'members 2026/27')$$);
select may('EXP-2','downloads a meeting''s attendance, which is written down','LT F',$$select record_export('pm', 'attendance', 'over', 3, 'csv')$$, seen => $$select exists (select 1 from audit_log where association_id = 'pm' and action = 'DOWNLOAD' and actor = '{me}' and table_name = 'meetings' and row_key = 'over' and new_row ->> 'records' = '3' and new_row ->> 'format' = 'csv' and new_row ->> 'outcome' = 'allowed')$$);
select may('EXP-2','downloads the allocations of a round, which is written down','LA AP LV F',$$select record_export('pm', 'allocations', 'up', 2, 'pdf')$$, seen => $$select exists (select 1 from audit_log where association_id = 'pm' and action = 'DOWNLOAD' and actor = '{me}' and table_name = 'rounds' and row_key = 'up')$$);
select may('EXP-2','downloads the members list, the new way','F',$$select record_export('pm', 'members', 'members 2026/27', 40, 'csv')$$);
select may('EXP-2','emails a list of members, or copies their addresses, which is written down','F',$$select record_export('pm', 'members', 'members 2026/27', 40, 'email')$$, seen => $$select exists (select 1 from audit_log where association_id = 'pm' and action = 'EMAIL' and actor = '{me}' and new_row ->> 'records' = '40' and new_row ->> 'outcome' = 'started')$$);
select may('EXP-2','...the umpires of a round','F',$$select record_export('pm', 'allocations', 'up', 2, 'copy')$$, seen => $$select exists (select 1 from audit_log where association_id = 'pm' and action = 'COPY' and actor = '{me}' and row_key = 'up')$$);
select may('EXP-2','...who has not answered, or not sent a report','F',s) from (values ($$select record_export('pm', 'availability', 'all', 2, 'email')$$), ($$select record_export('pm', 'reports', 'week of 2026-12-21', 2, 'email')$$)) v(s);
select may('EXP-1','starts an import of members','LM F',$$select import_turn('pm', 'members', 'token-members')$$);
select may('EXP-1','starts an import of availability','LV LA AP F',$$select import_turn('pm', 'availability', 'token-availability')$$);
select may('EXP-1','starts an import of fixtures','LA AP LV F',$$select import_turn('pm', 'fixtures', 'token-fixtures')$$);
select may('EXP-1','what an import of members saves','LM F',$$insert into invite_details (association_id, email, data) values ('pm', 'free@pm.test', '{"phone":"1"}')$$);
select may('EXP-1','what an import of availability saves','LV LA AP F',$$update associations set config = config || '{"availImport":{"by":"x"}}' where id = 'pm'$$);
select may('EXP-1','what an import of fixtures saves','LA AP LV F',$$select save_games('pm', 'dr', '[{"game":{"id":"up1","slots":0},"days":[{"day_no":1,"date":"2099-01-01"}],"appts":[]}]')$$);

-- ===== Statistics: worked out from the published games, pull-outs and years a person is shown =====
select may('STA-1','their own games, in every association together','M',$$select 1 from unnest(own_games()) g having count(distinct split_part(g, '|', 1)) = 4$$);
select may('STA-1','their own games','M RN S X',$$select 1 from unnest(own_games()) o join games g on g.association_id || '|' || g.id = o where o = 'pm|g-pa'$$);
select may('STA-2','a member''s pull-outs and answers','LA AP LV LM F',$$select 1 from withdrawals w join availability a using (association_id, email) where w.association_id = 'pm' and w.email = 'free@pm.test'$$);
select may('STA-2','not from the member''s other association','M O',$$select 1 from appointments where association_id = 'px' and pid = 'px_m'$$);

-- ===== PlayHQ, the platform, the change history =====
select may('PHQ-1','the stored connection, or its key','',s, proof => p) from (values ($$select 1 from playhq_links$$, $$select 1$$), ($$select playhq_link_get('pm')$$, $$select 1$$), ($$select playhq_link_save('pm', 'o', 'k', 'x')$$, $$select 1$$), ($$update associations set playhq_linked = true where id = 'pm'$$, $$select 1$$)) v(s, p);
select may('PHQ-2','removes it only through the server','',$$select playhq_link_remove('pm')$$, proof => $$select 1 from pg_proc where proname = 'playhq_link_remove'$$);
-- The question the PlayHQ function asks before anything else (0060), as everyone. 'pm' has the feature off here, then on; 'ps' is suspended.
select may('PHQ-2','is let through to remove it','F',$$select ask_playhq('pm', 'remove')$$);
select may('PHQ-2','...in a suspended association too','F',$$select ask_playhq('ps', 'remove')$$);
select may('PHQ-1','not while the feature is off','',$$select ask_playhq('pm', 'connect')$$, proof => $$select 1 where not assoc_feature('pm', 'playhq')$$);
select may('PHQ-3','not while the feature is off','',$$select ask_playhq('pm', 'games')$$, proof => $$select 1 where not assoc_feature('pm', 'playhq')$$);
reset role; update association_flags set enabled = true where association_id in ('pm','ps') and key = 'playhq';
select may('PHQ-1','is let through to connect it','F',$$select ask_playhq('pm', 'connect')$$);
select may('PHQ-3','is let through to the seasons','LA AP LV F',$$select ask_playhq('pm', 'look')$$);
select may('PHQ-3','is let through to the games','LA AP LV F',$$select ask_playhq('pm', 'games')$$);
select may('PHQ-3','takes the turn to update them','LA AP LV F',$$select ask_playhq('pm', 'turn', 'token-sync')$$);
select may('PHQ-3','not in a suspended association','',$$select ask_playhq('ps', 'games')$$, proof => $$select 1 from associations where id = 'ps' and plan = 'suspended'$$);
select may('PHQ-1','not in a suspended association','',$$select ask_playhq('ps', 'connect')$$, proof => $$select 1 from associations where id = 'ps' and plan = 'suspended'$$);
select may('PHQ-3','cannot change how often','',$$update playhq_limits set assoc_day = 9999$$, proof => $$select 1 from playhq_limits$$);
reset role; update association_flags set enabled = false where association_id in ('pm','ps') and key = 'playhq';
select may('PLT-1','a first admin for a new association','P',$$insert into officers (association_id, email) values ('pn', 'new@pm.test')$$, 'F');
select may('PLT-1','a feature for everyone','P',$$update feature_flags set enabled_by_default = true where key = 'playhq'$$);
select may('AUD-1','the change history','',$$select 1 from audit_log where association_id = 'pm'$$);
select may('AUD-2',k || ' the change history','',s) from (values ('changes', $$update audit_log set actor = 'x' where association_id = 'pm'$$), ('deletes', $$delete from audit_log where association_id = 'pm'$$)) v(k, s);
select may('AUD-2','writes in the change history','',s) from (values ($$insert into audit_log (association_id, actor, table_name, action) values ('pm', 'x', 'x', 'x')$$), ($$select note_action('pm', 'DOWNLOAD', 'x', 'x')$$), ($$select note_turn('pm', 'x', 'IMPORT', 'members', now(), now(), 'finished')$$)) v(s);
select may('PLT-2','says they looked','',$$select owner_access('pm', 'support', 'Not mine to say')$$, proof => $$select 1$$);

-- ===== Deleting, closing and paying are Oxley Tech's, in the SQL editor: nobody who uses the app, the platform owner signed in included =====
select may('PRO-9', k || ' an account', '', s, proof => $$select 1$$) from (values ('deletes', $$select platform_delete_person('{me}', 'x', 'Ticket 1', 'mailbox')$$), ('previews', $$select * from platform_person_preview('{me}')$$), ('deletes again', $$select * from platform_repeat_list('{}')$$), ('looks what of the list is here', $$select * from platform_repeat_check('{}')$$), ('deletes, a layer below,', $$select erase_person('{me}', 'x', null, now())$$), ('takes somebody off every game to come', $$select take_off('{me}', now())$$), ('writes down a refused request', $$select platform_not_deleted('Ticket 1', 'taken back')$$),
  ('lists the files and whose they are', $$select * from platform_files()$$), ('reads that a parent agreed', $$select * from kept_agreements$$), ('looks what the nightly clean-up would take', $$select * from platform_cleanup()$$), ('runs it', $$select tidy_old_records()$$), ('frees a place on a board', $$select free_place('pm', 'up', 'g-up', current_date, 'x', 'x', 'x')$$), ('counts who agreed to which Terms', $$select * from platform_terms_agreed()$$)) v(k, s);
select may('ASC-7', k, '', s, proof => $$select 1 from associations where id = 'pm'$$) from (values ('closes the association', $$select platform_close('pm', 'Matrix', 'x')$$), ('asks for its closing in the database', $$select platform_closing('pm', current_date, 'Full Admin', current_date, 'President', 'Ticket 1')$$), ('takes the copy of everything', $$select * from association_export('pm')$$),
  ('closes it by changing its plan', $$update associations set plan = 'closed' where id = 'pm'$$), ('deletes the association', $$delete from associations where id = 'pm'$$)) v(k, s);
select expect('ASC-7 the platform owner signed in to the app neither', pm_try('P', $$select platform_close('pm', 'Matrix', 'x')$$) + pm_try('P', $$update associations set plan = 'closed' where id = 'pm'$$) + pm_try('P', $$delete from associations where id = 'pm'$$) = 0);
-- An invoice past its due day: everything of SUB-1, by itself, and back once it is paid.
create temp table pm_saves (k text, who text, s text); insert into pm_saves values ('allocates', 'LA LV AP F', $$update games set home_name = 'Z' where association_id = 'pm' and id = 'g-up'$$), ('publishes', 'AP F', $$update rounds set published = false where association_id = 'pm' and id = 'up'$$), ('approves', 'LM F', $$update memberships set approved = true where association_id = 'pm' and email = 'w@pm.test'$$),
  ('changes settings', 'F', $$update associations set name = 'New' where id = 'pm'$$), ('calls a meeting', 'LT F', $$insert into meetings (association_id, title, meeting_date, start_time) values ('pm', 'M', current_date + 9, '19:00')$$), ('answers', 'M RN', $$insert into availability (association_id, season_id, email, data) values ('pm', 's1', '{me}', '{"days":{}}') on conflict (association_id, season_id, email) do update set data = excluded.data$$);
select k, may('SUB-2', 'nothing is due yet, so as ever: ' || k, who, s, 'W P') from pm_saves where k <> 'answers';
set session_replication_role = replica; update invoices set due_on = assoc_today('pm') - 1 where association_id = 'pm'; set session_replication_role = origin;
select may('SUB-2', 'an invoice is past its due day: nobody ' || k, '', s, proof => $$select 1 from associations where id = 'pm' and plan = 'active' and unpaid('pm')$$) from pm_saves;
select may('SUB-2', '...nobody writes a pull-out directly either: only pull_out, of a game they were given', '', $$insert into withdrawals (association_id, id, email, pid, data) values ('pm', 'sub2', '{me}', '{pid}', '{"games":[]}')$$, proof => $$select 1 where unpaid('pm')$$);
create temp table pm_up as select data from rounds where association_id = 'pm' and id = 'up'; set session_replication_role = replica; update rounds set data = jsonb_set(data, '{publishedAlloc}', jsonb_build_object('g-up', jsonb_build_object(current_date + 5, '[{"p":"pm_m"},{"p":"pm_rn"},{"p":"pm_s"},{"p":"pm_x"}]'::jsonb))) where association_id = 'pm' and id = 'up'; set session_replication_role = origin;      -- as Allocate publishes it, by day
select may('SUB-2', '...but whoever was given a published game still pulls out of it', 'M RN S X', format($$select pull_out('pm', '[{"gameId":"g-up","date":"%s"}]')$$, current_date + 5), seen => $$select exists (select 1 from withdrawals where association_id = 'pm' and pid = '{pid}' and handled and id like 'w-%')$$);
set session_replication_role = replica; update associations set plan = 'suspended' where id = 'pm'; set session_replication_role = origin;
select may('SUB-2', '...not once it is suspended as well', '', format($$select pull_out('pm', '[{"gameId":"g-up","date":"%s"}]')$$, current_date + 5), proof => $$select 1 from associations where id = 'pm' and plan = 'suspended' and unpaid('pm')$$);
set session_replication_role = replica; update associations set plan = 'active' where id = 'pm'; update rounds r set data = u.data from pm_up u where r.association_id = 'pm' and r.id = 'up'; set session_replication_role = origin;
select may('SUB-2', '...reading goes on', 'M RN ADMINS', $$select 1 from rounds where association_id = 'pm' and id = 'up'$$); select may('SUB-2', '...and so does the public page', 'V SIGNED', $$select 1 where association_site('pmatrix') is not null$$); select may('SUB-2', '...and their own profile', 'SIGNED', $$update people set address = 'New' where email = '{me}'$$);
select platform_paid('pm', 'INV-pm', current_date); select may('SUB-2', 'paid: ' || k, who, s, 'W P') from pm_saves where k <> 'answers'; drop table pm_saves;

-- ===== A suspended association is read-only, in every table (SUB-1, TEN-10) =====
do $$
declare t record; c text; n int; done int := 0;
begin
  for t in select c.relname::text as name from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'association_id')
            and (has_table_privilege('authenticated', c.oid, 'update') or has_table_privilege('authenticated', c.oid, 'delete') or has_any_column_privilege('authenticated', c.oid, 'update')) order by 1 loop
    execute format('select count(*) from %I where association_id = ''ps''', t.name) into n;
    continue when t.name in ('feedback', 'events', 'usage_events', 'usage_days', 'usage_people', 'usage_sums', 'usage_left_out', 'usage_features', 'usage_metrics', 'error_samples');                   -- not the association's: they still work (SUB-1)
    if n = 0 then raise exception 'FAIL: SUB-1 % has no row of the suspended association to try', t.name; end if;
    foreach c in array pm_codes('M LA LV AP LM LR LT F') loop
      if pm_try(c, format('update %I set association_id = association_id where association_id = ''ps''', t.name)) > 0 then raise exception 'FAIL: SUB-1 % could be changed by %', t.name, c; end if;
      if pm_try(c, format('delete from %I where association_id = ''ps''', t.name)) > 0 then raise exception 'FAIL: SUB-1 % could be deleted by %', t.name, c; end if;
      raise notice 'PASS (authenticated): SUB-1 % of a suspended association: % may not', t.name, c;
      done := done + 1;
    end loop;
  end loop;
  perform expect('SUB-1 every table was tried', done >= 7 * 20);
end $$;
select may('SUB-1','adds ' || k || ' in a suspended association','',s, proof => $$select 1 from associations where id = 'ps' and plan = 'suspended'$$) from (values
  ('a round', $$insert into rounds (association_id, id, published) values ('ps', 'n', false)$$), ('a member', $$insert into memberships (association_id, email, pid, active) values ('ps', '{me}', 'n', false)$$),
  ('an answer', $$insert into availability (association_id, season_id, email, data) values ('ps', 's1', '{me}', '{}')$$), ('a pull-out', $$insert into withdrawals (association_id, id, email, pid, data) values ('ps', 'n', '{me}', '{pid}', '{"games":[]}')$$),
  ('a report', $$insert into match_reports (association_id, game_id, pid, email, data) values ('ps', 'g-pa', '{pid}', '{me}', '{"answers":{}}')$$), ('a meeting', $$insert into meetings (association_id, title, meeting_date, start_time) values ('ps', 'N', current_date + 9, '18:00')$$),
  ('a reply', $$insert into meeting_attendance (association_id, meeting_id, email, reply) values ('ps', 'later', '{me}', 'online')$$), ('a check-in', $$select meeting_check_in('ps', 'now', 'code-now')$$), ('minutes', $$select save_minutes('ps', 'now', '[{"title":"One","text":"x"}]', false, 0)$$), ('an answer to an invitation', $$select answer_invitation('ps', true)$$),
  ('an admin', $$insert into officers (association_id, email) values ('ps', 'free@pm.test')$$), ('a season', $$insert into seasons (association_id, id) values ('ps', 'n')$$)) v(k, s);
-- Adding people is a change too: no new name, and no blank filled in for a member who shares their details.
insert into people (email, name) values ('blank-ps@pm.test', 'Blank Suspended');
insert into memberships (association_id, email, pid, active, approved, details_shared) values ('ps','blank-ps@pm.test','ps_blank',true,true,true);
select may('SUB-1','adds no person in a suspended association','',$$select officer_add_person('ps', '{"email":"added-ps@pm.test","name":"Added"}')$$, seen => $$select 1 from people where email = 'added-ps@pm.test'$$, proof => $$select 1 from associations where id = 'ps' and plan = 'suspended'$$);
select may('SUB-1','fills in no blank of a member of a suspended association','',$$select officer_add_person('ps', '{"email":"blank-ps@pm.test","phone":"0400"}')$$, seen => $$select 1 from people where email = 'blank-ps@pm.test' and phone is not null$$, proof => $$select 1 from memberships m join people p on p.email = m.email where m.association_id = 'ps' and m.email = 'blank-ps@pm.test' and m.details_shared and m.invite is null and p.phone is null$$);
select may('SUB-1','reading goes on','M RN ADMINS',$$select 1 from rounds where association_id = 'ps' and id = 'up'$$);

-- ===== More than one permission: they add up, and take nothing away =====
do $$
declare p1 text; p2 text; pr record; ok boolean; codes jsonb := '{"allocate":"LA","publish":"LP","availability":"LV","members":"LM","reports":"LR","meetings":"LT"}';
begin
  insert into officers (association_id, email, perms) values ('pm', 'free@pm.test', '{}');
  for p1, p2 in select a, b from jsonb_object_keys(codes) a, jsonb_object_keys(codes) b where a < b loop
    update officers set perms = array[p1, p2] where association_id = 'pm' and email = 'free@pm.test';
    for pr in select * from (values ('allocates', $q$update games set home_name = 'Z' where association_id = 'pm' and id = 'g-up'$q$), ('publishes', $q$update rounds set published = false where association_id = 'pm' and id = 'up'$q$),
      ('adds a season', $q$insert into seasons (association_id, id) values ('pm', 'cmb')$q$), ('approves', $q$update memberships set approved = true where association_id = 'pm' and email = 'w@pm.test'$q$),
      ('reads reports', $q$select 1 from match_reports where association_id = 'pm' and game_id = 'g-op'$q$), ('calls a meeting', $q$insert into meetings (association_id, title, meeting_date, start_time) values ('pm', 'N', current_date + 9, '18:00')$q$),
      ('changes settings', $q$update associations set name = 'Z' where id = 'pm'$q$), ('adds an admin', $q$insert into officers (association_id, email) values ('pm', 'new@pm.test')$q$)) v(what, stmt) loop
      ok := pm_try('FREE', pr.stmt) > 0;
      if ok <> (pm_try(codes ->> p1, pr.stmt) > 0 or pm_try(codes ->> p2, pr.stmt) > 0 or (pr.what = 'publishes' and (array[p1, p2] <@ '{allocate,publish}' or array[p1, p2] <@ '{availability,publish}'))) then raise exception 'FAIL: TEN-2 % and % together: %', p1, p2, pr.what; end if;
      raise notice 'PASS (authenticated): TEN-2 % with %: % %', p1, p2, pr.what, case when ok then 'may' else 'may not' end;
    end loop;
  end loop;
  delete from officers where association_id = 'pm' and email = 'free@pm.test';
end $$;

-- ===== Someone who is several things =====
-- An admin who is also a member. A Full Admin may approve themselves; nobody lifts their own suspension.
insert into memberships (association_id, email, pid, active) values ('pm', 'lm@pm.test', 'pm_lm', false), ('pm', 'la@pm.test', 'pm_la', false), ('pm', 'f@pm.test', 'pm_f', false);
select expect('MEM-6 a Full Admin may approve themselves', pm_try('F', $$update memberships set approved = true, active = true where association_id = 'pm' and email = '{me}'$$) = 1);
select expect('MEM-6 an admin without Members does not', pm_try('LA', $$update memberships set approved = true, active = true where association_id = 'pm' and email = '{me}'$$) = 0);
select expect('MEM-6 not themselves, with Members or without', pm_try('LM', $$update memberships set approved = true, active = true where association_id = 'pm' and email = '{me}'$$) = 0
  and pm_try('LM', $$update memberships set approved = true where association_id = 'pm' and email = 'w@pm.test'$$) = 1);
select expect('MEM-6 not by taking the request back and adding themselves as a member', pm_try('LM', $$with d as (delete from memberships where association_id = 'pm' and email = '{me}' returning 1) select 1 from d$$) = 1);
insert into officers (association_id, email, perms) values ('pm', 'free@pm.test', null);      -- a second Full Admin, who is a member
select expect('MEM-7 a Members admin does not suspend a Full Admin', pm_try('LM', $$update memberships set suspended = true, active = false where association_id = 'pm' and email = 'free@pm.test'$$) = 0);
select expect('MEM-6 nor turns one down', pm_try('LM', $$update memberships set rejected = true, approved = false, active = false where association_id = 'pm' and email = 'free@pm.test'$$) = 0);
select expect('MEM-7 a Full Admin suspends another Full Admin', pm_try('F', $$update memberships set suspended = true, active = false where association_id = 'pm' and email = 'free@pm.test'$$) = 1);
set session_replication_role = replica;
update memberships set suspended = true, active = false where association_id = 'pm' and email = 'free@pm.test';
set session_replication_role = origin;
select expect('MEM-7 a Members admin does not lift a Full Admin''s suspension', pm_try('LM', $$update memberships set suspended = false, active = true where association_id = 'pm' and email = 'free@pm.test'$$) = 0);
select expect('MEM-7 ...or remove the membership that carries it', pm_try('LM', $$delete from memberships where association_id = 'pm' and email = 'free@pm.test'$$) = 0);
select expect('MEM-7 another Full Admin lifts it', pm_try('F', $$update memberships set suspended = false, active = true where association_id = 'pm' and email = 'free@pm.test'$$) = 1);
set session_replication_role = replica;
update memberships set suspended = false, active = true where association_id = 'pm' and email = 'free@pm.test';
set session_replication_role = origin;
delete from officers where association_id = 'pm' and email = 'free@pm.test';
select expect('ADM-3 an admin need not be a member', pm_try('LT', $$select 1 from meeting_keys where association_id = 'pm'$$) > 0);
set session_replication_role = replica;
update memberships set suspended = true where association_id = 'pm' and pid in ('pm_lm','pm_la','pm_f');
set session_replication_role = origin;
select expect('MEM-7 a suspended admin without Members does not lift their own suspension', pm_try('LA', $$update memberships set suspended = false where association_id = 'pm' and email = '{me}'$$) = 0);
select expect('MEM-7 not their own: not with Members, nor a Full Admin', pm_try('LM', $$update memberships set suspended = false where association_id = 'pm' and email = '{me}'$$) = 0
  and pm_try('F', $$update memberships set suspended = false where association_id = 'pm' and email = '{me}'$$) = 0 and pm_try('F', $$delete from memberships where association_id = 'pm' and email = '{me}'$$) = 0);
select expect('ADM-3 the only Full Admin keeps their rights while suspended', pm_try('F', $$select 1 from memberships where association_id = 'pm' and email = 'w@pm.test'$$) = 1);
insert into officers (association_id, email, perms) values ('pm', 'both@pm.test', null);
select expect('ADM-3 ...but not when there is another Full Admin', pm_try('F', $$select 1 from memberships where association_id = 'pm' and email = 'w@pm.test'$$) = 0
  and pm_try('BOTH', $$update memberships set suspended = false where association_id = 'pm' and email = 'f@pm.test'$$) = 1);
delete from officers where association_id = 'pm' and email = 'both@pm.test';
select expect('ADM-3 no admin right is left while suspended: ' || c, pm_try(c, s) = 0 and pm_try(ok, s) > 0) from (values
  ('LA', 'AP', $$update games set home_name = 'Z' where association_id = 'pm' and id = 'g-up'$$), ('LA', 'AP', $$select 1 from memberships where association_id = 'pm' and email = 'w@pm.test'$$), ('LA', 'AP', $$select 1 from rounds where association_id = 'pm' and id = 'dr'$$),
  ('LM', 'F', $$update memberships set approved = true where association_id = 'pm' and email = 'w@pm.test'$$), ('LM', 'F', $$select 1 from invite_details where association_id = 'pm' and email = 'i@pm.test'$$), ('LM', 'F', $$select 1 from member_answers where association_id = 'pm' and email = 'x@pm.test'$$),
  ('LM', 'LR', $$select 1 from officers where association_id = 'pm' and email = '{me}'$$)) v(c, ok, s);
set session_replication_role = replica;
update memberships set suspended = false, rejected = true where association_id = 'pm' and pid = 'pm_la';
update memberships set suspended = false, non_member = true, approved = false, active = false, renewed_year = 2001 where association_id = 'pm' and pid = 'pm_lm';
set session_replication_role = origin;
select expect('ADM-3 ...nor while rejected', pm_try('LA', $$select 1 from memberships where association_id = 'pm' and email = 'w@pm.test'$$) = 0);
select expect('ADM-3 a former member who is an admin keeps their rights', pm_try('LM', $$update memberships set approved = true where association_id = 'pm' and email = 'w@pm.test'$$) = 1);
set session_replication_role = replica; update memberships set invite = 'declined' where association_id = 'pm' and pid = 'pm_la'; set session_replication_role = origin;
select expect('ADM-3 an admin who declined to be a member keeps their rights', pm_try('LA', $$select 1 from memberships where association_id = 'pm' and email = 'w@pm.test'$$) = 1);
set session_replication_role = replica; delete from memberships where association_id = 'pm' and pid in ('pm_lm','pm_la','pm_f'); set session_replication_role = origin;
-- RN is on the board of a published round but not in what was published, so they were never told of that game.
select may('MEM-10','leaves the association','RN',$$select leave_association('pm')$$, proof => $$select 1 from appointments p join rounds r on r.association_id = p.association_id and r.id = 'up' where p.association_id = 'pm' and p.game_id = 'g-up' and p.pid = 'pm_m'$$);
select expect('MEM-10 a member with no games to come may, and becomes a former member', pm_try('HIDDEN', $$select leave_association('pm')$$, $$select non_member and not approved and not active and renewed_year is not null from memberships where association_id = 'pm' and email = 'hidden@pm.test'$$) = 1);
set session_replication_role = replica;      -- test set-up, not someone publishing
update rounds set data = data - 'publishedAlloc' where association_id = 'pm' and id = 'up';
set session_replication_role = origin;
select expect('MEM-10 a published round with no copy of what was sent counts the board', pm_try('RN', $$select leave_association('pm')$$) = 0);
set session_replication_role = replica;      -- test set-up, not someone publishing
update rounds set data = data || '{"publishedAlloc":{"g-up":{"x":[{"p":"pm_m","n":"Name M"},{"p":"pm_s","n":"Name S"},{"p":"pm_x","n":"Name X"}]}}}' where association_id = 'pm' and id = 'up';
set session_replication_role = origin;
delete from appointments where association_id = 'pm' and game_id = 'g-up' and pid in ('pm_m', 'pm_rn', 'pm_s', 'pm_x');
select expect('MEM-10 not while the published copy still has them on a game to come', pm_try('M', $$select leave_association('pm')$$) = 0);
select expect('MEM-10 the past ones hold nobody, and stay', pm_try('RN', $$select leave_association('pm')$$, $$select non_member and exists (select 1 from appointments where association_id = 'pm' and game_id = 'g-lk' and pid = 'pm_rn') from memberships where association_id = 'pm' and email = 'rn@pm.test'$$) = 1);
select expect('MEM-10 nobody who is waiting, suspended or former has a membership to leave', (select bool_and(pm_try(c, $$select leave_association('pm')$$) = 0) from unnest('{N,W,I,S,R,D,X,LA,F,O}'::text[]) c));
insert into appointments (association_id, game_id, date, slot_index, pid, name, status) select 'pm', 'g-up', current_date + 5, n, 'pm_' || lower(c), 'Name ' || c, 'published' from unnest('{M,RN,S,X}'::text[]) with ordinality u(c, n);
select denied('ADM-2 the last Full Admin is not made less', $$update officers set perms = '{members}' where association_id = 'px' and email = 'o@pm.test'$$);
select denied('ADM-2 ...or removed', $$delete from officers where association_id = 'px' and email = 'o@pm.test'$$);

-- One person, two associations: an admin in one and a member in the other. Each right counts only where it was given.
select expect('TEN-2 an admin in one association has what they were given there', pm_try('DUAL', $$update memberships set membership = 't' where association_id = 'px' and email = 'both@pm.test'$$) = 1);
select expect('TEN-2 ...and only a member''s rights in the other', pm_try('DUAL', $$update memberships set membership = 't' where association_id = 'pm' and email = 'm@pm.test'$$) = 0
  and pm_try('DUAL', $$select 1 from memberships where association_id = 'pm' and email = 'm@pm.test'$$) = 0 and pm_try('DUAL', $$select 1 from rounds where association_id = 'pm' and id = 'up'$$) = 1);
select expect('TEN-1 a member sees their own lines in every association together', pm_try('M', $$select 1 from memberships where email = '{me}'$$) = 4);
select expect('TEN-1 one association never sees the other''s games of the same person', pm_try('F', $$select 1 from appointments where pid = 'px_m'$$) = 0 and pm_try('O', $$select 1 from appointments where pid = 'pm_m'$$) = 0
  and (select count(*) > 1 from appointments where pid in ('px_m','pm_m')));

-- ===== Changes of status, taking effect at once =====
-- Each is made by the admin who may make it, in the same way as in the app; the person tries again straight away.
create function pm_after(rule text, what text, by text, change text, who text, stmt text, was boolean, is_now boolean) returns void language plpgsql as $$
declare b boolean := pm_try(who, stmt) > 0; a boolean;
begin
  if b <> was then raise exception 'FAIL: % %: before, % was %', rule, what, who, b; end if;
  begin
    if pm_try(by, change) = 0 then raise exception 'FAIL: % %: the change itself was refused to %', rule, what, by; end if;
    perform set_config('request.jwt.claims', json_build_object('email', pm_mail(by))::text, true);
    set local role authenticated; execute change; reset role;
    a := pm_try(who, stmt) > 0;
    raise exception using errcode = 'UNDO1';
  exception when sqlstate 'UNDO1' then null; end;
  if a is distinct from is_now then raise exception 'FAIL: % %: after, % was %', rule, what, who, a; end if;
  raise notice 'PASS (authenticated): % %', rule, what;
end $$;
select pm_after('TEN-4','a suspended member loses ' || k,'LM',$$update memberships set suspended = true, active = false where association_id = 'pm' and email = 'm@pm.test'$$,'M',s,true,false) from (values
  ('the fixtures', $$select 1 from games where association_id = 'pm' and id = 'g-up2'$$), ('availability', $$update availability set data = '{}' where association_id = 'pm' and email = '{me}'$$), ('meetings', $$select 1 from meetings where association_id = 'pm' and id = 'now'$$), ('published rounds', $$select 1 from rounds where association_id = 'pm' and id = 'up'$$)) v(k, s);
select pm_after('TEN-4','...but keeps the games they were given','LM',$$update memberships set suspended = true, active = false where association_id = 'pm' and email = 'm@pm.test'$$,'M',$$select 1 from games where association_id = 'pm' and id = 'g-up'$$,true,true);
select pm_after('TEN-4','a lifted suspension gives it back','LM',$$update memberships set suspended = false, active = true where association_id = 'pm' and email = 's@pm.test'$$,'S',$$select 1 from games where association_id = 'pm' and id = 'g-up2'$$,false,true);
select pm_after('TEN-5','a rejected member loses the games they were given','LM',$$update memberships set rejected = true, approved = false, active = false where association_id = 'pm' and email = 'm@pm.test'$$,'M',$$select 1 from games where association_id = 'pm' and id = 'g-up'$$,true,false);
select pm_after('TEN-5','a rejected member loses the fixtures','F',$$update memberships set rejected = true, approved = false, active = false where association_id = 'pm' and email = 'free@pm.test'$$,'FREE',$$select 1 from games where association_id = 'pm' and id = 'g-up2'$$,true,false);
select expect('TEN-5 and cannot remove the decision', pm_try('R', $$delete from memberships where association_id = 'pm' and email = '{me}'$$) = 0 and pm_try('R', $$update memberships set rejected = false where association_id = 'pm' and email = '{me}'$$) = 0
  and (select rejected from memberships where association_id = 'pm' and email = 'r@pm.test'));
select pm_after('MEM-6','an approved person is a member at once','LM',$$update memberships set approved = true, active = true where association_id = 'pm' and email = 'w@pm.test'$$,'W',$$select 1 from games where association_id = 'pm' and id = 'g-up2'$$,false,true);
select pm_after('TEN-9','a permission taken away ends at once: ' || k,'F',format('update officers set perms = ''{publish}'' where association_id = ''pm'' and email = %L', pm_mail(c)),c,s,true,false) from (values
  ('allocate','LA',$$update games set home_name = 'Z' where association_id = 'pm' and id = 'g-up'$$), ('availabilities','LV',$$select 1 from availability where association_id = 'pm' and email = 'free@pm.test'$$), ('members','LM',$$select 1 from member_answers where association_id = 'pm' and email = 'x@pm.test'$$),
  ('match reports','LR',$$select 1 from match_reports where association_id = 'pm'$$), ('meetings','LT',$$select 1 from meeting_keys where association_id = 'pm'$$), ('publish needs allocate','AP',$$update rounds set published = false where association_id = 'pm' and id = 'up'$$)) v(k, c, s);
select pm_after('TEN-9','an admin who is removed has nothing left','F',$$delete from officers where association_id = 'pm' and email = 'la@pm.test'$$,'LA',$$select 1 from games where association_id = 'pm' and id = 'g-up'$$,true,false);
select pm_after('TEN-9','a permission given counts at once','F',$$update officers set perms = '{publish,meetings}' where association_id = 'pm' and email = 'lp@pm.test'$$,'LP',$$select 1 from meeting_keys where association_id = 'pm'$$,false,true);

-- ===== A membership year begins, and one passes without renewing =====
do $$
declare y int := membership_year_of('{}');
begin
  perform expect('TEN-6 someone who has not renewed is on the list with last year''s date', (select renewed_year = y - 1 and approved from memberships where association_id = 'pm' and email = 'rn@pm.test'));
  update memberships set membership = 't2', renewed_year = y - 1 where association_id = 'pm' and email = 'hidden@pm.test';       -- a type that renews by itself
  update memberships set renewed_year = y - 2 where association_id = 'pm' and email = 'free@pm.test';
  update memberships set renewed_year = y - 2 where association_id = 'pm' and email = 's@pm.test';
  perform expect('TEN-7 before the nightly job they are still a member', pm_try('FREE', 'select 1 from games where association_id = ''pm'' and id = ''g-up2''') = 1);
  perform renew_automatic_members(); perform drop_lapsed_members();
  perform expect('TEN-6 a type that renews by itself is renewed', (select renewed_year = y from memberships where association_id = 'pm' and email = 'hidden@pm.test'));
  perform expect('TEN-6 nobody else is renewed, and they stay members', (select renewed_year = y - 1 and approved and active from memberships where association_id = 'pm' and email = 'rn@pm.test') and pm_try('RN', 'select 1 from games where association_id = ''pm'' and id = ''g-up2''') = 1);
  perform expect('TEN-7 a whole year without renewing makes them former', (select non_member and not approved and not active from memberships where association_id = 'pm' and email = 'free@pm.test'));
  perform expect('MEM-2 a former member does not delete their line, even when they were never on a game', pm_try('FREE', 'delete from memberships where association_id = ''pm'' and email = ''{me}''') = 0
    and not exists (select 1 from appointments where association_id = 'pm' and pid = 'pm_free'));
  perform expect('TEN-7 ...without the fixtures', pm_try('FREE', 'select 1 from games where association_id = ''pm'' and id = ''g-up2''') = 0);
  perform expect('TEN-7 ...who may ask to join again', pm_try('FREE', 'update memberships set non_member = false where association_id = ''pm'' and email = ''{me}''') = 1);
  perform expect('TEN-8 someone suspended is not carried over, and stays suspended', (select suspended and renewed_year = y - 2 from memberships where association_id = 'pm' and email = 's@pm.test')
    and not exists (select 1 from membership_years where association_id = 'pm' and email = 's@pm.test' and year = y));
end $$;
