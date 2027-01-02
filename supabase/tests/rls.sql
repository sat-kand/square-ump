-- What each person can and cannot do, one rule at a time. The checks (expect, denied, rows_visible) are in helpers.sql.

-- seed as the platform owner (bypasses RLS; the triggers that check permissions let them through)
select as_user('owner@x.test');
insert into associations (id, name) values ('pdca','PDCA'), ('other','Other');
insert into platform_admins values ('owner@x.test');
insert into people (email, name) values ('off@x.test','Officer'),('u1@x.test','U One'),('u2@x.test','U Two'),('o2@x.test','Other officer');
insert into officers values ('pdca','off@x.test'), ('other','o2@x.test');
insert into memberships (association_id,email,pid,active) values ('pdca','u1@x.test','p1',true),('pdca','u2@x.test','p2',true),('other','u1@x.test','q1',true);
insert into seasons (association_id,id) values ('pdca','s');
insert into rounds (association_id,id,published) values ('pdca','r-pub',true),('pdca','r-draft',false);
insert into games (association_id,id,round_id) values ('pdca','g-pub','r-pub'),('pdca','g-draft','r-draft');
-- the published round's games are still to come, so its allocations can be changed (0030 locks a round a week after its last day)
insert into game_days values ('pdca','g-pub',1,current_date + 30,'13:30','Park',null,null,null),('pdca','g-pub',2,current_date + 31,'13:30','Park',null,null,null);
insert into appointments (association_id,game_id,date,slot_index,pid) values ('pdca','g-pub','2026-11-28',0,'p1'),('pdca','g-draft','2026-11-28',0,'p2');
reset role;
select as_user('owner@x.test');

set role authenticated;

-- umpire u1
select as_user('u1@x.test');
select expect('ALC-5 umpire sees published appointment', rows_visible($$select 1 from appointments where game_id='g-pub'$$) = 1);
select expect('ALC-1 umpire cannot see draft appointment', rows_visible($$select 1 from appointments where game_id='g-draft'$$) = 0);
select expect('FIX-1 umpire sees both games (fixtures)', rows_visible($$select 1 from games where association_id='pdca'$$) = 2);
select expect('FIX-1 two-day game has two day rows', rows_visible($$select 1 from game_days where game_id='g-pub'$$) = 2);
select denied('ALC-2 umpire cannot add an appointment', $$insert into appointments (association_id,game_id,date,slot_index,pid) values ('pdca','g-pub','2026-11-28',1,'p1')$$);
select denied('MEM-6 umpire cannot approve themselves', $$update memberships set active=false where email='u1@x.test' and association_id='pdca'$$ );
select denied('MEM-8 umpire cannot change membership type', $$update memberships set membership='full' where email='u1@x.test' and association_id='pdca'$$);
update memberships set wants_to_umpire = true where email='u1@x.test' and association_id='pdca';
select expect('PRO-1 umpire may set own wish', (select wants_to_umpire from memberships where email='u1@x.test' and association_id='pdca'));
select expect('PRO-4 umpire cannot see another umpire profile', rows_visible($$select 1 from people where email='u2@x.test'$$) = 0);
update people set phone='0400000001' where email='u1@x.test';
select expect('PRO-1 umpire edits own details', (select phone from people where email='u1@x.test') = '0400000001');
select denied('PRO-1 not a mobile that is not Australian', $$update people set phone='0290000000' where email='u1@x.test'$$);
select denied('PRO-1 nor a name with digits', $$update people set first_name='U1x9' where email='u1@x.test'$$);
select denied('PRO-1 nor a date of birth in the future', $$update people set dob=current_date + 1 where email='u1@x.test'$$);
select denied('PRO-1 nor a mobile taken off once given', $$update people set phone=null where email='u1@x.test'$$);
select expect('MEM-11 umpire sees only own membership lines', rows_visible($$select 1 from memberships$$) = 2);
select denied('ADM-2 umpire cannot add an officer', $$insert into officers values ('pdca','u1@x.test')$$);
select denied('ASC-4 umpire cannot change settings', $$insert into association_settings values ('pdca','{}')$$);
select expect('AUD-1 umpire cannot read audit log', rows_visible($$select 1 from audit_log$$) = 0);
select as_user('u2@x.test');
select denied('MEM-1 umpire cannot join as active', $$insert into memberships (association_id,email,pid,active) values ('other','u2@x.test','q3',true)$$);
select as_user('u2@x.test');
insert into memberships (association_id,email,pid,active) values ('other','u2@x.test','q2',false);
select as_user('u1@x.test');
select denied('AVL-1 umpire cannot write availability for someone else', $$insert into availability (association_id,season_id,email) values ('pdca','s','u2@x.test')$$);
insert into availability (association_id,season_id,email) values ('pdca','s','u1@x.test');
select expect('AVL-1 own availability saved', rows_visible($$select 1 from availability$$) = 1);
select denied('WDR-1 cannot withdraw as someone else', $$insert into withdrawals (association_id,id,email,pid) values ('pdca','w1','u1@x.test','p2')$$);
insert into withdrawals (association_id,id,email,pid,data) values ('pdca','w1','u1@x.test','p1','{"games":[]}');
select expect('WDR-3 umpire cannot read withdrawals', rows_visible($$select 1 from withdrawals$$) = 0);

-- umpire u1 has no access to an association they have not joined
select as_user('u2@x.test');
select expect('FIX-1 u2 sees nothing in an association they have not joined', rows_visible($$select 1 from games where association_id='other'$$) = 0);

-- officer
select as_user('off@x.test');
select expect('ALC-1 officer sees draft appointment', rows_visible($$select 1 from appointments where game_id='g-draft'$$) = 1);
select expect('PRO-2 officer sees members profiles', rows_visible($$select 1 from people where email in ('u1@x.test','u2@x.test')$$) = 2);
update people set phone='1' where email='u2@x.test';   -- matches no row: officers have no update policy on people
select expect('PRO-5 officer edit of person changed nothing', (select coalesce(phone,'') from people where email='u2@x.test') = '');
update memberships set active=false where email='u2@x.test' and association_id='pdca';
select expect('MEM-6 officer can deactivate a member', not (select active from memberships where email='u2@x.test' and association_id='pdca'));
select denied('ASC-5 officer cannot change plan', $$update associations set plan='suspended' where id='pdca'$$);
select denied('ASC-5 officer cannot set the PlayHQ org id (platform owner only, 0006)', $$update associations set playhq_org_id='abc' where id='pdca'$$);
select denied('TEN-1 officer cannot write another association', $$insert into rounds (association_id,id) values ('other','x')$$);
select expect('MEM-11 officer reads no other association''s membership row', rows_visible($$select 1 from memberships where email='u1@x.test'$$) = 1);
select expect('MEM-13 officer sees which other associations a member belongs to', rows_visible($$select 1 from membership_lines('u1@x.test')$$) = 2);
delete from officers where email='off@x.test';   -- matches no row
select expect('ADM-2 officer still present', rows_visible($$select 1 from officers where association_id='pdca'$$) = 1);
insert into appointments (association_id,game_id,date,slot_index,pid) values ('pdca','g-pub','2026-11-29',0,'p1');
update appointments set pid='p2' where game_id='g-pub' and date='2026-11-29';
select expect('AUD-1 an admin cannot read the audit log', rows_visible($$select 1 from audit_log$$) = 0);
reset role;
select expect('AUD-2 audit log records changes', rows_visible($$select 1 from audit_log where table_name='appointments' and actor='off@x.test'$$) >= 2);

-- suspended association is read-only
reset role;
select as_user('owner@x.test');
update associations set plan='suspended' where id='pdca';
set role authenticated;
select as_user('off@x.test');
select denied('SUB-1 suspended association is read-only', $$insert into rounds (association_id,id) values ('pdca','r-new')$$);

-- other officer cannot see pdca
select as_user('o2@x.test');
select expect('FIX-1 other association officer sees no pdca games', rows_visible($$select 1 from games where association_id='pdca'$$) = 0);
select expect('AUD-1 other officer cannot see audit rows of pdca', rows_visible($$select 1 from audit_log where association_id='pdca'$$) = 0);

-- anon sees nothing
reset role; set role anon;
select denied('FIX-1 anon cannot read', $$select 1 from games$$);

-- save_games and officer-created people (run as the owner first so the suspended association is open again)
reset role;
select as_user('owner@x.test');
update associations set plan='trial' where id='pdca';
set role authenticated;
select as_user('off@x.test');
select officer_add_person('pdca', '{"email":"new@x.test","name":"New Member"}');
insert into memberships (association_id,email,pid,active) values ('pdca','new@x.test','p9',true);
select expect('MEM-3 officer can create a person record, and sees them on their list', rows_visible($$select 1 from memberships m, member_card(m) c where m.email='new@x.test' and c.name = 'New Member'$$) = 1);
select expect('FIX-2 save_games saves a two-day game with an appointment', save_games('pdca','r-draft', $j$[
  {"game":{"id":"g-new","grade":"Senior A Grade","format":"twoDay","slots":1,"home_name":"A","away_name":"B","extra":{}},
   "days":[{"day_no":1,"date":"2099-12-05","start_time":"13:30","ground":"Park"},{"day_no":2,"date":"2099-12-06","start_time":"13:30","ground":"Park"}],
   "appts":[{"date":"2099-12-05","slot_index":0,"pid":"p1","name":"U One"},{"date":"2099-12-06","slot_index":0,"pid":"p1","name":"U One"}]}]$j$::jsonb) = 1);
select expect('ALC-1 draft round appointments are draft', (select count(*) from appointments where game_id='g-new' and status='draft') = 2);
update rounds set published = true where association_id='pdca' and id='r-draft';
select expect('ALC-4 publishing a round publishes its appointments', (select count(*) from appointments where game_id='g-new' and status='published') = 2);
select as_user('u1@x.test');
select denied('FIX-2 umpire cannot save games', $j$select save_games('pdca','r-draft','[{"game":{"id":"g-hack","slots":1},"days":[],"appts":[]}]'::jsonb)$j$);

-- ===== joining (0007) =====
reset role;
select as_user('owner@x.test');
insert into people (email, name) values ('j1@x.test','J One'),('j2@x.test','J Two');
set role authenticated;
select as_user('j1@x.test');
insert into memberships (association_id,email,pid,active) values ('pdca','j1@x.test','pj1',false);
select denied('AVL-1 a request waiting for approval cannot give availability', $$insert into availability (association_id,season_id,email) values ('pdca','s','j1@x.test')$$);
reset role;
select as_user('owner@x.test');
update associations set config = '{"joining":{"membershipRequired":false}}' where id = 'pdca';
set role authenticated;
select as_user('j1@x.test');
insert into availability (association_id,season_id,email) values ('pdca','s','j1@x.test');
select expect('AVL-1 with membership not required, a request can give availability', rows_visible($$select 1 from availability where email='j1@x.test'$$) = 1);
select as_user('off@x.test');
update memberships set rejected = true where email = 'j1@x.test' and association_id = 'pdca';
select as_user('j1@x.test');
do $$ declare n int; begin
  update availability set data = '{"x":1}' where email = 'j1@x.test'; get diagnostics n = row_count;
  perform expect('AVL-1 someone turned down cannot change their availability', n = 0); end $$;
do $$ declare n int; begin
  delete from memberships where email = 'j1@x.test' and association_id = 'pdca'; get diagnostics n = row_count;
  perform expect('MEM-1 someone turned down cannot delete the rejection and ask again', n = 0); end $$;
select as_user('j2@x.test');
insert into memberships (association_id,email,pid,active) values ('pdca','j2@x.test','pj2',false);
delete from memberships where email='j2@x.test' and association_id='pdca';
select expect('MEM-2 a waiting request can be taken back', rows_visible($$select 1 from memberships where email='j2@x.test'$$) = 0);

-- An admin adds a new member: the person record through officer_add_person (a plain insert is refused, since
-- the admin cannot read a person who is not a member yet). Never for someone who is not an admin there.
select as_user('off@x.test');
select officer_add_person('pdca', '{"email":"Brand.New@x.test","first_name":"Brand","dob":"1990-01-02"}');
insert into memberships (association_id,email,pid,active) values ('pdca','brand.new@x.test','p77',true);
select expect('MEM-3 admin adds a new person, then sees them as a member', rows_visible($$select 1 from memberships m, member_card(m) c where m.email='brand.new@x.test' and c.first_name='Brand'$$) = 1);
select officer_add_person('pdca', '{"email":"u1@x.test","first_name":"Changed"}');
reset role; select expect('PRO-5 adding never changes an existing person', (select name from people where email='u1@x.test') = 'U One'); set role authenticated;
select as_user('u1@x.test');
select denied('MEM-3 a member who is not an admin cannot add people', $$select officer_add_person('pdca', '{"email":"z@x.test"}')$$);

-- A membership file fills in what an existing member left blank, never what they have; an admin can delete a member.
select as_user('off@x.test');
select officer_add_person('pdca', '{"email":"u2@x.test","name":"Changed","phone":"0411"}');
reset role;
select as_user('owner@x.test');
select expect('PRO-5 blank mobile filled in, name kept', (select phone = '0411' and name = 'U Two' from people where email='u2@x.test'));
set role authenticated;
select as_user('o2@x.test');
select officer_add_person('other', '{"email":"off@x.test","address":"Elsewhere"}');
reset role; select expect('PRO-5 an admin elsewhere cannot fill in a non-member', (select address is null from people where email='off@x.test')); set role authenticated;
select as_user('off@x.test');
delete from memberships where association_id='pdca' and email='brand.new@x.test';
reset role; select expect('MEM-9 admin deleted an approved member', not exists (select 1 from memberships where association_id='pdca' and email='brand.new@x.test')); set role authenticated;
select as_user('off@x.test');
select denied('MEM-9 a member on a game cannot be deleted (their appointments stay)', $$delete from memberships where association_id='pdca' and email='u2@x.test'$$);
select as_user('o2@x.test');
delete from memberships where association_id='pdca' and email='u1@x.test';
reset role; select expect('MEM-9 an admin of another association cannot delete', exists (select 1 from memberships where association_id='pdca' and email='u1@x.test')); set role authenticated;

-- Match reports (0011): an umpire writes only their own, only for a published game they were on; admins read them all.
reset role;
select as_user('owner@x.test');
insert into games (association_id,id,round_id) values ('pdca','g-rep','r-pub');
insert into rounds (association_id,id,published) values ('pdca','r-rdraft',false);
insert into games (association_id,id,round_id) values ('pdca','g-rdraft','r-rdraft');
insert into appointments (association_id,game_id,date,slot_index,pid) values ('pdca','g-rep','2026-11-28',0,'p1'),('pdca','g-rdraft','2026-11-28',0,'p2');
insert into game_days (association_id,game_id,day_no,date) values ('pdca','g-rep',1,(now() at time zone 'Australia/Sydney')::date - 1), ('pdca','g-rdraft',1,(now() at time zone 'Australia/Sydney')::date - 1);
set role authenticated;
select as_user('u1@x.test');
insert into match_reports (association_id,game_id,pid,email,game_date,data) values ('pdca','g-rep','p1','u1@x.test','2026-11-29','{"answers":{"attended":"yes"}}');
select expect('REP-1 an umpire sends a report for their game', rows_visible($$select 1 from match_reports$$) = 1);
update match_reports set data = '{"answers":{"attended":"no"}}' where game_id = 'g-rep' and pid = 'p1';
select expect('REP-1 an umpire changes their own report', (select data #>> '{answers,attended}' from match_reports where pid='p1') = 'no');
-- when it was sent, which day it is for and how a question is worded are not the sender's to say (0040)
reset role; select as_user('owner@x.test'); update associations set config = config || '{"reportForm":{"questions":[{"id":"attended","label":"Attended?","type":"yesno"}]}}' where id = 'pdca';
set role authenticated; select as_user('u1@x.test');
update match_reports set submitted_at = '2000-01-01', updated_at = '2000-01-01', game_date = '2000-01-01', round_id = 'made-up',
  data = '{"answers":{"attended":"no"},"questions":[{"id":"attended","label":"My own wording"},{"id":"made-up","label":"Mine"}]}' where game_id = 'g-rep' and pid = 'p1';
select expect('REP-1 when a report was sent, and for which game day and round, are the database''s to say', (select submitted_at > now() - interval '1 hour' and updated_at > now() - interval '1 hour'
  and game_date = (now() at time zone 'Australia/Sydney')::date - 1 and round_id = 'r-pub' from match_reports where game_id = 'g-rep' and pid = 'p1'));
select expect('REP-1 ...and its questions are worded as the association asked them', (select jsonb_array_length(data -> 'questions') = 1 and data #>> '{questions,0,label}' = 'Attended?' from match_reports where game_id = 'g-rep' and pid = 'p1'));
reset role; select as_user('owner@x.test'); update associations set config = config - 'reportForm' where id = 'pdca'; set role authenticated; select as_user('u1@x.test');
select denied('REP-1 a report with answers of the wrong shape is refused', $$update match_reports set data = '{"answers":5}' where game_id = 'g-rep' and pid = 'p1'$$);
select denied('REP-1 or with questions that are not a list of questions', $$update match_reports set data = '{"questions":[null]}' where game_id = 'g-rep' and pid = 'p1'$$);
select denied('REP-1 an umpire cannot report as someone else', $$insert into match_reports (association_id,game_id,pid,email) values ('pdca','g-rep','p2','u1@x.test')$$);
select as_user('u2@x.test');
select denied('REP-1 an umpire cannot report on a game they were not on', $$insert into match_reports (association_id,game_id,pid,email) values ('pdca','g-rep','p2','u2@x.test')$$);
select denied('REP-1 nor on a round not yet published', $$insert into match_reports (association_id,game_id,pid,email) values ('pdca','g-rdraft','p2','u2@x.test')$$);
select expect('REP-2 an umpire cannot read another umpire''s report', rows_visible($$select 1 from match_reports$$) = 0);
do $$ declare n int; begin
  update match_reports set data = '{}' where pid = 'p1'; get diagnostics n = row_count;
  perform expect('REP-3 an umpire cannot change another umpire''s report', n = 0); end $$;
select as_user('off@x.test');
select expect('REP-2 the admin reads every report', rows_visible($$select 1 from match_reports where association_id='pdca'$$) = 1);
select denied('REP-3 an admin cannot write a report for an umpire', $$insert into match_reports (association_id,game_id,pid,email) values ('pdca','g-rep','p2','off@x.test')$$);
select as_user('o2@x.test');
select expect('REP-2 an admin of another association reads none', rows_visible($$select 1 from match_reports$$) = 0);

-- Reports lock after the due date (0012): 2 days after the game's last day unless the form says otherwise; an admin can reopen one for 24 hours.
reset role;
select as_user('owner@x.test');
insert into rounds (association_id,id,published) values ('pdca','r-old',true);
insert into games (association_id,id,round_id) values ('pdca','g-old','r-old');
insert into game_days (association_id,game_id,day_no,date) values ('pdca','g-old',1,(now() at time zone 'Australia/Sydney')::date - 30);
insert into appointments (association_id,game_id,date,slot_index,pid) values ('pdca','g-old','2026-11-01',0,'p1');
set role authenticated;
select as_user('u1@x.test');
select denied('REP-1 a report cannot be sent after its due date', $$insert into match_reports (association_id,game_id,pid,email) values ('pdca','g-old','p1','u1@x.test')$$);
select as_user('off@x.test');
select denied('REP-4 a reopening cannot run longer than a day', $$insert into report_reopens (association_id,game_id,pid,until) values ('pdca','g-old','p1', now() + interval '3 days')$$);
insert into report_reopens (association_id,game_id,pid,until,by_email) values ('pdca','g-old','p1', now() + interval '24 hours', 'off@x.test');
select as_user('u1@x.test');
select expect('REP-4 an umpire sees their own reopening', rows_visible($$select 1 from report_reopens$$) = 1);
insert into match_reports (association_id,game_id,pid,email,game_date,data) values ('pdca','g-old','p1','u1@x.test',(now() at time zone 'Australia/Sydney')::date - 30,'{"answers":{}}');
select expect('REP-1 a reopened report can be sent', exists (select 1 from match_reports where game_id='g-old'));
select denied('REP-4 an umpire cannot reopen their own report', $$insert into report_reopens (association_id,game_id,pid,until) values ('pdca','g-old','p1', now() + interval '1 hour')$$);
select as_user('u2@x.test');
select expect('REP-4 another umpire cannot see it', rows_visible($$select 1 from report_reopens$$) = 0);
select as_user('off@x.test');
update report_reopens set until = now() - interval '1 minute' where game_id = 'g-old';
select as_user('u1@x.test');
do $$ declare n int; begin
  update match_reports set data = '{"answers":{"attended":"yes"}}' where game_id = 'g-old'; get diagnostics n = row_count;
  perform expect('REP-1 once the 24 hours are up it is locked again', n = 0); end $$;
reset role;
select as_user('owner@x.test');
update associations set config = jsonb_set(config, '{reportForm}', '{"dueDays":null}') where id = 'pdca';
set role authenticated;
select as_user('u1@x.test');
do $$ declare n int; begin
  update match_reports set data = '{"answers":{"attended":"yes"}}' where game_id = 'g-old'; get diagnostics n = row_count;
  perform expect('REP-1 with no due date a report is never locked', n = 1); end $$;
reset role;
select as_user('owner@x.test');
update associations set config = config - 'reportForm' where id = 'pdca';
set role authenticated;

-- An association's own address (0029): only the platform owner sets it, and a signed-out visitor reads its public page and nothing else.
reset role;
select as_user('owner@x.test');
update associations set site = 'pdcua', config = config || '{"contact":{"name":"Jordan Mills","email":"sec@x.test"}}' where id = 'pdca';
do $$ begin
  begin update associations set site = 'www' where id = 'pdca'; perform expect('ASC-5 a reserved name is refused as an address', false); exception when check_violation then perform expect('ASC-5 a reserved name is refused as an address', true); end;
  begin update associations set site = 'pdcua-staging' where id = 'pdca'; perform expect('ASC-5 a staging name is refused as an address', false); exception when check_violation then perform expect('ASC-5 a staging name is refused as an address', true); end;
end $$;
set role authenticated;
select as_user('off@x.test');
select denied('ASC-5 an admin cannot change their association''s address', $$update associations set site = 'other' where id = 'pdca'$$);
update associations set config = config || '{"contact":{"name":"Jo","email":"jo@x.test"}}' where id = 'pdca';
select expect('ASC-4 a Full Admin can change the contact', (select config #>> '{contact,name}' from associations where id = 'pdca') = 'Jo');
update associations set config = config || jsonb_build_object('about', repeat('a', 1200)) where id = 'pdca';
select expect('ASC-4 a Full Admin can write the About text', length(config ->> 'about') = 1200) from associations where id = 'pdca';
reset role;
select as_user('owner@x.test');
create temp table seen (what text); grant insert, select on seen to anon;
set role anon;
insert into seen select association_site('PDCUA')::text;
insert into seen select association_site('pdcua') ->> 'about';
insert into seen select coalesce(association_site('nobody')::text, 'none');
do $$ begin perform 1 from associations; insert into seen values ('READ'); exception when insufficient_privilege then insert into seen values ('refused'); end $$;
reset role;
select as_user('owner@x.test');
select expect('ASC-1 a signed-out visitor reads the public page', (select what::jsonb = (select jsonb_build_object('id', id, 'name', name, 'logo', coalesce(config ->> 'logo', ''), 'about', repeat('a', 1000), 'contact', '{"name":"Jo","email":"jo@x.test"}'::jsonb, 'bearers', '[]'::jsonb, 'joining', '{"open":true}'::jsonb) from associations where id = 'pdca') from seen limit 1));
select expect('ASC-1 the About text on the public page is at most 1,000 characters', (select length(what) = 1000 from seen offset 1 limit 1));
select expect('ASC-1 an unknown address gives nothing', (select what = 'none' from seen offset 2 limit 1));
select expect('ASC-1 the associations table stays closed to them', (select what = 'refused' from seen offset 3 limit 1));
-- office bearers linked to members (0064)
update associations set config = config || '{"bearers":[{"role":"Secretary","name":"Typed One","pid":"ob1"},{"role":"Treasurer","name":"Typed Two","pid":"ob2"},{"role":"President","name":"Typed Three","pid":"ob-elsewhere"}]}' where id = 'pdca';
insert into associations (id, name) values ('obx', 'Elsewhere');
insert into people (email, name) values ('ob1@x.test','Shared Now'),('ob2@x.test','Kept Private'),('ob3@x.test','Other Place');
-- ob2 was elsewhere first, so their details are not shared here until they say so
insert into memberships (association_id, email, pid, approved) values ('obx','ob2@x.test','ob2x',true), ('obx','ob3@x.test','ob-elsewhere',true);
insert into memberships (association_id, email, pid, approved) values ('pdca','ob1@x.test','ob1',true), ('pdca','ob2@x.test','ob2',true);
set role anon;
create temp table ob as select association_site('pdcua') -> 'bearers' as b;
reset role;
select expect('ASC-1 a linked office bearer shows the member''s name as it is now', (select b -> 0 ->> 'name' = 'Shared Now' from ob));
select expect('ASC-1 ...the typed one where their details are not shared, and never another association''s member', (select b -> 1 ->> 'name' = 'Typed Two' and b -> 2 ->> 'name' = 'Typed Three' from ob));
select expect('ASC-1 the public page gives no member''s id', (select b::text not like '%ob1%' and b::text not like '%pid%' from ob));
select expect('ASC-2 the card of an association has no office bearers', (select not (assoc_card(a) -> 'config') ? 'bearers' from associations a where id = 'pdca'));
drop table ob; delete from memberships where email like 'ob_@x.test'; delete from people where email like 'ob_@x.test'; select drop_associations('obx');
update associations set config = config - 'bearers' where id = 'pdca';
set role authenticated;

-- Past allocations lock a week after the round's last day (0030); a Full Admin can open one for 24 hours.
reset role;
select as_user('owner@x.test');
update associations set site = null where id = 'pdca';
insert into rounds (association_id,id,published) values ('pdca','r-lock',true),('pdca','r-week',true);
insert into games (association_id,id,round_id) values ('pdca','g-lock','r-lock'),('pdca','g-week','r-week');
insert into game_days (association_id,game_id,day_no,date) values ('pdca','g-lock',1,(now() at time zone 'Australia/Sydney')::date - 8),
  ('pdca','g-week',1,(now() at time zone 'Australia/Sydney')::date - 7);
insert into appointments (association_id,game_id,date,slot_index,pid) values ('pdca','g-lock',(now() at time zone 'Australia/Sydney')::date - 8,0,'p1');
set role authenticated;
select as_user('off@x.test');
insert into appointments (association_id,game_id,date,slot_index,pid) values ('pdca','g-week',(now() at time zone 'Australia/Sydney')::date - 7,0,'p2');
select expect('ALC-6 a round can be changed up to a week after its last day', exists (select 1 from appointments where game_id = 'g-week'));
select denied('ALC-6 a locked round cannot get new umpires', $$insert into appointments (association_id,game_id,date,slot_index,pid) values ('pdca','g-lock',(now() at time zone 'Australia/Sydney')::date - 8,1,'p2')$$);
select denied('ALC-6 a locked round''s umpires cannot be changed', $$update appointments set pid = 'p2' where game_id = 'g-lock'$$);
select denied('ALC-6 a locked round''s umpires cannot be taken off', $$delete from appointments where game_id = 'g-lock'$$);
select denied('ALC-7 an opening cannot run longer than a day', $$insert into round_reopens (association_id,round_id,until) values ('pdca','r-lock', now() + interval '3 days')$$);
insert into round_reopens (association_id,round_id,until,by_email) values ('pdca','r-lock', now() + interval '24 hours', 'off@x.test');
update appointments set pid = 'p2' where game_id = 'g-lock';
select expect('ALC-6 an opened round can be changed', exists (select 1 from appointments where game_id = 'g-lock' and pid = 'p2'));
select as_user('u1@x.test');
select denied('ALC-7 an umpire cannot open a round', $$insert into round_reopens (association_id,round_id,until) values ('pdca','r-week', now() + interval '1 hour')$$);
select expect('ALC-7 an umpire cannot see openings', rows_visible($$select 1 from round_reopens$$) = 0);
select as_user('o2@x.test');
select expect('ALC-7 another association''s admin cannot see them', rows_visible($$select 1 from round_reopens$$) = 0);
select as_user('off@x.test');
delete from round_reopens where round_id = 'r-lock';
select denied('ALC-6 closed again, it is locked', $$update appointments set pid = 'p1' where game_id = 'g-lock'$$);
reset role;
select as_user('owner@x.test');
delete from games where id = 'g-lock';
select expect('FIX-3 deleting a game still takes its appointments with it', not exists (select 1 from appointments where game_id = 'g-lock'));
set role authenticated;
-- the sign-in tick (0031): recorded once per person and version, and nobody reads or writes the record through the app
select as_user('u1@x.test');
select denied('AUT-2 nothing is recorded the first time without their name, mobile and date of birth', $$select accept_terms('2026-12-23')$$);
update people set first_name='Una', last_name='One', dob='1990-01-01', phone='0400000001' where email='u1@x.test';
select accept_terms('2026-12-23');
select accept_terms('2026-12-23');
select expect('AUT-2 agreed before a version that must be agreed: asked again', my_terms() = 'updated');
select accept_terms('2026-12-31');
select expect('AUT-2 agreed to it: not asked', my_terms() = 'ok');
select denied('AUT-2 a made-up version is refused', $$select accept_terms('latest')$$);
select denied('AUT-2 nor a date no version was published on', $$select accept_terms('0000-00-01')$$);
do $$ declare n int; begin
  begin select count(*) into n from terms_acceptances; exception when others then n := 0; end;       -- refused, or no rows: either way nothing is read
  if n <> 0 then raise exception 'FAIL: the record can be read through the app'; end if;
  raise notice 'PASS: the record cannot be read through the app';
end $$;
select denied('AUT-2 the record cannot be written directly', $$insert into terms_acceptances (email, version) values ('u1@x.test','2026-12-24')$$);
select as_user('');
select denied('AUT-2 someone not signed in cannot record a tick', $$select accept_terms('2026-12-23')$$);
select denied('AUT-2 nor register', $$select register('2026-12-31','Nia','New','1990-01-01','0400000002')$$);
select as_user('new-person@x.test');
select expect('AUT-2 someone who never agreed is new', my_terms() = 'new');
select denied('AUT-2 register needs every detail', $$select register('2026-12-31','Nia','New',null,'0400000002')$$);
select denied('AUT-2 and a real mobile', $$select register('2026-12-31','Nia','New','1990-01-01','12')$$);
select denied('AUT-2 and a name in letters', $$select register('2026-12-31','Nia!','New','1990-01-01','0400000002')$$);
select denied('AUT-2 and an age from 5', $$select register('2026-12-31','Nia','New',current_date,'0400000002')$$);
select denied('AUT-2 and a version there is', $$select register('latest','Nia','New','1990-01-01','0400000002')$$);
select expect('AUT-2 a refusal leaves no half of it', not exists (select 1 from people where email='new-person@x.test'));
select register('2026-12-31','José',U&'O\2019Brien-Smith','1990-01-01','0400000002');
select expect('AUT-2 registering saves their details and agreement', my_terms() = 'ok' and (select name = U&'Jos\00E9 O\2019Brien-Smith' from people where email='new-person@x.test'));
-- Under 18: only with a parent's or guardian's agreement, by the form or without it (0078).
select as_user('young@x.test');
select denied('AUT-2 under 18 cannot register without a parent agreeing', $$select register('2026-12-31','Yan','Young',current_date - 4400,'0400000002')$$);
select denied('AUT-2 nor by saying no', $$select register('2026-12-31','Yan','Young',current_date - 4400,'0400000002',false)$$);
insert into people (email, first_name, last_name, name, dob, phone) values ('young@x.test','Yan','Young','Yan Young',current_date - 4400,'0400000002');
select denied('AUT-2 nor by agreeing without the form', $$select accept_terms('2026-12-31')$$);
select register('2026-12-31','Yan','Young',current_date - 4400,'0400000002',true);
reset role;
select expect('AUT-2 the parent agreeing is written down, and only for someone under 18', (select guardian from terms_acceptances where email = 'young@x.test')
  and not (select guardian from terms_acceptances where email = 'new-person@x.test'));
set role authenticated;
reset role;
select expect('AUT-2 names in other scripts pass, others do not', name_ok(U&'Nguy\1EC5n', 50) and name_ok(U&'\092A\094D\0930\093F\092F\093E', 50) and name_ok('St. John', 50)
  and not name_ok('-Sam', 50) and not name_ok('Sam2', 50) and not name_ok(U&'Sam \+01F642', 50) and not name_ok('Sam  Lee', 50) and not name_ok(repeat('a', 51), 50));
set role authenticated;
reset role;
select expect('AUT-2 the tick is written once for the person and version', (select count(*) from terms_acceptances where email = 'u1@x.test' and version = '2026-12-23') = 1);
set role authenticated;

-- ===== Tighter access (0033) =====
reset role;
select as_user('owner@x.test');
insert into associations (id, name) values ('sec', 'Sec'), ('sec2', 'Sec two');
insert into people (email, name, dob, address, phone) select e, e, '1980-01-01', '1 Street', '0400' from unnest(array['s-full@x.test','s-mem@x.test','s-alloc@x.test','s-av@x.test','s-rep@x.test','s-u@x.test','s-far@x.test','s-new@x.test','s-out@x.test']) e;
insert into officers (association_id, email, perms) values ('sec','s-full@x.test',null), ('sec','s-mem@x.test','{members}'), ('sec','s-alloc@x.test','{allocate}'), ('sec','s-av@x.test','{availability}'), ('sec','s-rep@x.test','{reports}');
insert into memberships (association_id,email,pid,active,approved) values ('sec','s-u@x.test','su',true,true), ('sec2','s-far@x.test','sf',true,true), ('sec','s-out@x.test','so',true,true), ('sec','s-av@x.test','sa',true,true);
insert into rounds (association_id,id,published,start_date,end_date,data) values ('sec','sr-pub',true,'2099-01-01','2099-01-01','{}'), ('sec','sr-draft',false,'2099-01-08','2099-01-08','{"dates":["2099-01-08"],"stats":{"byUmpire":{"su":1}}}');
insert into games (association_id,id,round_id) values ('sec','sg1','sr-pub'), ('sec','sg2','sr-pub'), ('sec','sg3','sr-draft');
insert into game_days (association_id,game_id,day_no,date) values ('sec','sg1',1,'2099-01-01'), ('sec','sg2',1,'2099-01-01'), ('sec','sg3',1,'2099-01-08');
insert into appointments (association_id,game_id,date,slot_index,pid) values ('sec','sg1','2099-01-01',0,'so'), ('sec','sg2','2099-01-01',0,'su'), ('sec','sg3','2099-01-08',0,'su');
create function changed(sql text) returns int language plpgsql as $$ declare n int; begin execute sql; get diagnostics n = row_count; return n; end $$;
create function card(e text) returns people language sql as $$ select c.* from memberships m, member_card(m) c where m.association_id = 'sec' and m.email = e $$;
grant execute on function changed(text), card(text) to authenticated;
set role authenticated;

-- 1: someone from another association
select as_user('s-full@x.test');
insert into memberships (association_id,email,pid,active,approved) values ('sec','s-far@x.test','sf2',true,true);
select expect('PRO-2 an added person''s private details stay hidden', (select dob is null and address is null and phone is null and name is not null from card('s-far@x.test')));
select expect('PRO-2 ...in the people table too', rows_visible($$select 1 from people where email='s-far@x.test'$$) = 0);
select expect('MEM-13 ...and so do their other memberships', rows_visible($$select 1 from memberships where email='s-far@x.test'$$) = 1);
update memberships set details_shared = true where association_id='sec' and email='s-far@x.test';
select expect('PRO-6 an admin cannot switch sharing on for them', (select not details_shared from memberships where association_id='sec' and email='s-far@x.test'));
insert into memberships (association_id,email,pid,active,approved,details_shared) values ('sec','s-far@x.test','sf2',true,true,true) on conflict (association_id,email) do update set details_shared = excluded.details_shared;
select expect('PRO-6 ...nor by saving the member again', (select phone is null from card('s-far@x.test')));
select expect('PRO-2 a made-up membership gives nothing', rows_visible($$select 1 from member_card(jsonb_populate_record(null::memberships, '{"association_id":"sec2","email":"s-far@x.test","details_shared":true}'))$$) = 0);
select expect('PRO-2 a made-up sharing flag is not believed', (select phone is null from member_card(jsonb_populate_record(null::memberships, '{"association_id":"sec","email":"s-far@x.test","details_shared":true}'))));
select as_user('s-far@x.test');
update memberships set details_shared = true where association_id='sec' and email='s-far@x.test';
select as_user('s-full@x.test');
select expect('PRO-2 once they share, their association sees them', (select phone = '0400' and dob is not null from card('s-far@x.test')));
select officer_add_person('sec', '{"email":"s-brand@x.test","name":"Brand","phone":"0411"}');
insert into memberships (association_id,email,pid,active,approved) values ('sec','s-brand@x.test','sb',true,true);
select expect('PRO-5 a new person an admin adds shows by name, and what the admin typed is not put on the person (0035)', (select name = 'Brand' and phone is null from card('s-brand@x.test')));

-- 2: asking to join
select as_user('s-new@x.test');
select denied('MEM-1 nobody joins as a former member', $$insert into memberships (association_id,email,pid,active,deactivated) values ('sec','s-new@x.test','sn',false,true)$$);
select denied('MEM-8 nobody gives themselves a membership type', $$insert into memberships (association_id,email,pid,active,membership) values ('sec','s-new@x.test','sn',false,'life')$$);
select denied('MEM-8 nobody gives themselves a membership year', $$insert into memberships (association_id,email,pid,active,approved) values ('sec','s-new@x.test','sn',false,true)$$);
insert into memberships (association_id,email,pid,active,answers) values ('sec','s-new@x.test','sn',false,'{"q":"a"}');
select expect('MEM-1 a plain request goes in', rows_visible($$select 1 from memberships where email='s-new@x.test'$$) = 1);
select as_user('s-av@x.test');
select denied('MEM-6 a limited admin cannot change their own membership', $$update memberships set membership = 'life' where association_id='sec' and email='s-av@x.test'$$);
reset role; select as_user('owner@x.test'); update associations set config = '{"joining":{"open":false}}' where id = 'sec2'; set role authenticated;
select as_user('s-new@x.test');
select denied('MEM-1 no request while joining is closed', $$insert into memberships (association_id,email,pid,active) values ('sec2','s-new@x.test','sn2',false)$$);

-- 4 and 6: fixtures and appointments
select expect('FIX-1 waiting for approval: no games', rows_visible($$select 1 from games where association_id='sec'$$) = 0);
select expect('ALC-1 waiting for approval: no rounds, days or appointments', rows_visible($$select 1 from rounds where association_id='sec' union all select 1 from game_days where association_id='sec' union all select 1 from appointments where association_id='sec'$$) = 0);
select as_user('s-u@x.test');
select expect('FIX-1 a member sees every game', rows_visible($$select 1 from games where association_id='sec'$$) = 3);
select expect('ALC-1 a member sees published rounds only', (select array_agg(id) = array['sr-pub'] from rounds where association_id='sec'));
select expect('ALC-1 a member sees published appointments only', rows_visible($$select 1 from appointments where association_id='sec'$$) = 2);
select expect('FIX-1 the fixture list has every round, without who is on it', (select count(*) = 2 and bool_and(data - 'dates' = '{}') from fixture_rounds('sec', null)));
reset role; select as_user(''); update memberships set suspended = true where email = 's-out@x.test'; set role authenticated;
select as_user('s-out@x.test');
select expect('ALC-5 someone suspended keeps the game they were given', (select array_agg(id) = array['sg1'] from games where association_id='sec'));
select expect('ALC-5 ...with its round and appointment, and no others', rows_visible($$select 1 from former_rounds('sec')$$) = 1 and rows_visible($$select 1 from rounds where association_id='sec'$$) = 0 and rows_visible($$select 1 from appointments where association_id='sec'$$) = 1);
select expect('FIX-1 ...and no fixture list', rows_visible($$select 1 from fixture_rounds('sec', null)$$) = 0);

-- 3 and 5: limited admins
-- Allocate and Availabilities are one permission (0079): saved with either name, an admin holds both.
select as_user('s-full@x.test');
select expect('ADM-4 saved with Allocate or Availabilities alone, an admin holds both', (select bool_and(perms @> '{allocate,availability}' and cardinality(perms) = 2) from officers where email in ('s-alloc@x.test','s-av@x.test')));
select as_user('s-rep@x.test');
select expect('FIX-2 Match reports cannot change allocations', changed($$update appointments set pid='sa' where association_id='sec'$$) = 0);
select expect('FIX-3 ...or delete games or rounds', changed($$delete from games where association_id='sec'$$) = 0 and changed($$delete from rounds where association_id='sec'$$) = 0);
select expect('WDR-4 ...or pull-outs', changed($$update withdrawals set handled=false where association_id='sec'$$) = 0);
select denied('FIX-2 ...or add a round', $$insert into rounds (association_id,id) values ('sec','x')$$);
select as_user('s-av@x.test');
select expect('ADM-4 an admin saved with Availabilities may allocate', officer_can('sec','allocate') and officer_can('sec','availability') and not officer_can('sec','publish') and not officer_can('sec','members'));
select as_user('s-rep@x.test');
select expect('ADM-4 not held by an admin saved with neither name', not officer_can('sec','allocate') and not officer_can('sec','availability'));
select as_user('s-av@x.test');
insert into seasons (association_id,id,data) values ('sec','s1','{}');
insert into availability (association_id,season_id,email,data) values ('sec','s1','s-u@x.test','{}');
select expect('AVL-5 Availabilities saves dates and answers', rows_visible($$select 1 from availability where association_id='sec'$$) = 1);
select expect('PRO-2 Availabilities sees a mobile, not a date of birth or address', (select phone = '0400' and dob is null and address is null from card('s-u@x.test')));
select as_user('s-rep@x.test');
select expect('PRO-4 Match reports sees a name and email only', (select name is not null and phone is null and dob is null from card('s-u@x.test')));
select expect('REP-3 Match reports cannot change an answer', changed($$update availability set data='{"x":1}' where association_id='sec'$$) = 0);
select as_user('s-mem@x.test');
select expect('PRO-3 Members sees everything', (select phone is not null and dob is not null and address is not null from card('s-u@x.test')));
select expect('FIX-3 Members cannot delete a game', changed($$delete from games where association_id='sec'$$) = 0);
select as_user('s-alloc@x.test');
select expect('ALC-2 Allocate changes an allocation', changed($$update appointments set pid='su' where association_id='sec' and game_id='sg1'$$) = 1);
select expect('FIX-3 Allocate cannot delete a published round', changed($$delete from rounds where association_id='sec' and id='sr-pub'$$) = 0);
select expect('PRO-2 Allocate sees a mobile, not a date of birth or address', (select phone = '0400' and dob is null and address is null from card('s-u@x.test')));
insert into association_settings (association_id,data) values ('sec','{}');

-- 7: usage counts
reset role;
insert into events (name, who) select 'app_open', '00000000-0000-4000-8000-000000000001' from generate_series(1, 1999);
set role authenticated;
select set_config('request.jwt.claims', '{"email":"s-u@x.test","sub":"00000000-0000-4000-8000-000000000001"}', false);
insert into events (name, association_id) values ('app_open', 'sec');
select denied('USE-1 at most 2,000 usage counts a day', $$insert into events (name) values ('app_open')$$);
select denied('USE-1 a usage count cannot be given an old date', $$insert into events (name, at) values ('app_open', '2000-01-01')$$);
reset role;
delete from events;
insert into events (name, who) select 'app_open', '00000000-0000-4000-8000-000000000001' from generate_series(1, 1999);
set role authenticated;
select denied('USE-1 nor one request go past the limit', $$insert into events (name) values ('app_open'), ('app_open')$$);
reset role;

-- 0034: the security scan of 25 December
reset role; select as_user('');
insert into associations (id, name, config) values ('fix-a','Fix A','{}'), ('fix-b','Fix B','{"joining":{"open":false,"membershipRequired":"x"}}');
insert into people (email, name) values ('f-off@x.test','F Off'), ('f-u@x.test','F User'), ('f-s@x.test','F Stranger');
insert into officers values ('fix-a','f-off@x.test');
insert into memberships (association_id,email,pid,active,approved,answers) values
  ('fix-a','f-u@x.test','fa1',true,true,'{}'), ('fix-b','f-u@x.test','fb1',true,true,'{"q":"private"}');
set role authenticated;
select as_user('f-u@x.test');
select denied('MEM-14 a member cannot move their membership', $$update memberships set association_id='other' where association_id='fix-a'$$);
select as_user('f-off@x.test');
select denied('MEM-14 an admin cannot move one either', $$update memberships set association_id='other' where association_id='fix-a' and email='f-u@x.test'$$);
select expect('PRO-8 another association''s answers are not readable', rows_visible($$select 1 from memberships where association_id='fix-b'$$) = 0);
select as_user('f-s@x.test');
select expect('MEM-13 nobody else learns where someone belongs', rows_visible($$select 1 from membership_lines('f-u@x.test')$$) = 0);
insert into memberships (association_id,email,pid,active) values ('fix-a','f-s@x.test','fs1',false);
select denied('WDR-1 someone only waiting cannot file a pull-out', $$insert into withdrawals (association_id,id,email,pid,data) values ('fix-a','x1','f-s@x.test','fs1','{"games":[]}')$$);
select as_user('f-u@x.test');
select denied('WDR-1 a pull-out must have games as a list', $$insert into withdrawals (association_id,id,email,pid,data) values ('fix-a','x2','f-u@x.test','fa1','{"games":5}')$$);
select denied('WDR-1 ...of games', $$insert into withdrawals (association_id,id,email,pid,data) values ('fix-a','x3','f-u@x.test','fa1','{"games":[null]}')$$);
insert into withdrawals (association_id,id,email,pid,data) values ('fix-a','x4','f-u@x.test','fa1','{"games":[{"roundId":"r","gameId":"g","date":"2027-01-09"}]}');
reset role; select as_user('');
select expect('WDR-1 a genuine pull-out is kept', (select count(*) = 1 from withdrawals where association_id='fix-a'));
select denied('MEM-14 a member id cannot be a reserved word', $$insert into memberships (association_id,email,pid) values ('fix-b','f-s@x.test','constructor')$$);
insert into memberships (association_id,email,pid,active) values ('fix-b','f-s@x.test','fs2',false);
set role authenticated; select as_user('f-s@x.test');
select expect('ASC-9 a bad joining setting breaks no read', rows_visible($$select 1 from games where association_id='fix-a'$$) = 0 and can_give_availability('fix-b') = false and cardinality(reader_assocs()) = 0);
select denied('FBK-1 one bulk insert cannot pass the feedback limit', $$insert into feedback (kind, message) select 'bug', 'spam' from generate_series(1, 11)$$);
insert into feedback (kind, message) select 'bug', 'fine' from generate_series(1, 10);
select denied('FBK-1 nor an eleventh report', $$insert into feedback (kind, message) values ('bug', 'more')$$);
reset role;

-- ----- invitations (0035) -----
reset role; select as_user('');
insert into associations (id, name, config) values ('inv-a','Inv A','{}'), ('inv-b','Inv B','{}');
insert into people (email, first_name, last_name, name, phone, address) values
  ('i-off@x.test','Iris','Officer','Iris Officer',null,null),
  ('i-old@x.test','Olly','Old','Olly Old','0400 OWN','1 Own St'),
  ('i-b@x.test','Bo','Officer','Bo Officer',null,null),
  ('i-sheet@x.test','Sid','Sheet','Sid Sheet',null,null);
insert into officers values ('inv-a','i-off@x.test'), ('inv-b','i-b@x.test');
insert into memberships (association_id,email,pid,active,approved) values ('inv-b','i-old@x.test','ib1',true,true);
set role authenticated; select as_user('i-off@x.test');
-- one added by hand (not a member yet), one from a bulk upload (a member straight away), one found in an availability sheet
select officer_add_person('inv-a', '{"email":"i-old@x.test","name":"Wrong Name","phone":"0499"}');
insert into memberships (association_id,email,pid,active,non_member,invite) values ('inv-a','i-old@x.test','ia1',false,true,'pending');
select officer_add_person('inv-a', '{"email":"i-new@x.test","first_name":"Nia","last_name":"New","name":"Nia New","phone":"0422"}');
insert into memberships (association_id,email,pid,active,approved) values ('inv-a','i-new@x.test','ia2',true,true);
insert into invite_details values ('inv-a','i-new@x.test','{"phone":"0422 UP","dob":"1990-02-03","address":"2 Sheet St"}');
insert into memberships (association_id,email,pid,active,non_member) values ('inv-a','i-sheet@x.test','ia3',false,true) on conflict do nothing;
select expect('MEM-3 an added person is invited', (select invite = 'pending' and not details_shared from memberships where association_id='inv-a' and email='i-old@x.test'));
select expect('MEM-4 a bulk member is invited and on the list', (select invite = 'pending' and approved from memberships where association_id='inv-a' and email='i-new@x.test'));
select expect('PRO-2 nothing of their own shows while invited', (select c.phone is null and c.address is null and c.name = 'Olly Old' from memberships m, member_card(m) c where m.association_id='inv-a' and m.email='i-old@x.test'));
select expect('PRO-2 what was uploaded shows while invited', (select c.phone = '0422 UP' and c.address = '2 Sheet St' from memberships m, member_card(m) c where m.association_id='inv-a' and m.email='i-new@x.test'));
update memberships set invite = null, details_shared = true where association_id='inv-a' and email='i-old@x.test';
select expect('MEM-5 an admin cannot answer for them', (select invite = 'pending' and not details_shared from memberships where association_id='inv-a' and email='i-old@x.test'));
select denied('MEM-5 nor call the answer for someone else', $$select answer_invitation('inv-a', true, '{}')$$);
select as_user('i-old@x.test');
update memberships set invite = null where association_id='inv-a' and email='i-old@x.test';
select expect('MEM-5 their own row cannot just drop the invitation', (select invite = 'pending' from memberships where association_id='inv-a' and email='i-old@x.test'));
select denied('MEM-5 nor approve themselves', $$update memberships set approved = true where association_id='inv-a' and email='i-old@x.test'$$);
select answer_invitation('inv-a', true, '{"phone":"0400000009","answers":{"q1":"yes"}}');
select expect('MEM-5 accepting makes them a member who shares', (select invite is null and details_shared and approved and active and not non_member and renewed_year is not null and joined_year is not null from memberships where association_id='inv-a' and email='i-old@x.test'));
select expect('PRO-8 ...and their join answers are put away in member_answers (0044)', (select data->>'q1' = 'yes' from member_answers where association_id='inv-a' and email='i-old@x.test'));
select denied('MEM-5 an answered invitation cannot be answered again', $$select answer_invitation('inv-a', false)$$);
select as_user('i-off@x.test');
select expect('PRO-2 the association then sees their latest details', (select c.phone = '0400000009' and c.address = '1 Own St' from memberships m, member_card(m) c where m.association_id='inv-a' and m.email='i-old@x.test'));
select as_user('i-new@x.test');
select expect('PRO-7 they can read what was uploaded about them', (select data->>'address' = '2 Sheet St' from invite_details where association_id='inv-a'));
select answer_invitation('inv-a', false);
select expect('MEM-5 declining ends the membership', (select invite = 'declined' and rejected and non_member and not approved and not active from memberships where association_id='inv-a' and email='i-new@x.test'));
select expect('MEM-5 and gives no access', not 'inv-a' = any (reader_assocs()));
select as_user('i-off@x.test');
update memberships set non_member = true, rejected = false, invite = 'pending' where association_id='inv-a' and email='i-new@x.test';
select expect('MEM-5 adding them again invites them again', (select invite = 'pending' from memberships where association_id='inv-a' and email='i-new@x.test'));
reset role; select as_user('');
update memberships set invite = 'unsent' where association_id='inv-a' and email='i-sheet@x.test';
set role authenticated; select as_user('i-off@x.test');
update memberships set non_member = false, approved = true, active = true where association_id='inv-a' and email='i-sheet@x.test';
select expect('MEM-5 making a sheet non-member a member invites them', (select invite = 'pending' from memberships where association_id='inv-a' and email='i-sheet@x.test'));
-- a new name shows wherever it was copied, locked rounds included
reset role; select as_user('owner@x.test');
insert into rounds (association_id,id,published,data) values ('inv-a','r1',true,'{"publishedAlloc":{"g1":{"2020-01-04":[{"p":"ia1","n":"Olly Old"},null,{"p":"zz","n":"Zed"}]}}}'), ('inv-b','r1',false,'{}');
insert into games (association_id,id,round_id) values ('inv-a','g1','r1'), ('inv-b','g1','r1');
insert into game_days values ('inv-a','g1',1,'2020-01-04','13:00','Oval',null,null,null);
insert into appointments (association_id,game_id,date,slot_index,pid,name) values ('inv-a','g1','2020-01-04',0,'ia1','Olly Old'), ('inv-b','g1','2020-01-04',0,'ib1','Olly Old');
set role authenticated; select as_user('i-old@x.test');
update people set name = 'Oliver Old', first_name = 'Oliver' where email = 'i-old@x.test';
reset role; select as_user('');
select expect('PRO-1 a new name reaches appointments in every association', (select count(*) = 2 from appointments where name = 'Oliver Old'));
select expect('PRO-1 ...and what was published', (select data #>> '{publishedAlloc,g1,2020-01-04,0,n}' = 'Oliver Old' and data #>> '{publishedAlloc,g1,2020-01-04,2,n}' = 'Zed' and jsonb_typeof(data #> '{publishedAlloc,g1,2020-01-04,1}') = 'null' from rounds where association_id='inv-a' and id='r1'));

-- ----- 0036: password sessions, and the notes members must not read (F26, F10, F12) -----
reset role; select as_user('owner@x.test');
insert into associations (id, name) values ('nt','Notes');
insert into people (email, name) values ('n-off@x.test','Off'),('n-mem@x.test','Mem');
insert into officers values ('nt','n-off@x.test');
insert into memberships (association_id,email,pid,active) values ('nt','n-mem@x.test','nm1',true);
insert into rounds (association_id,id,published) values ('nt','r1',false);
set role authenticated; select as_user('n-off@x.test');
select save_games('nt','r1','[{"game":{"id":"ng","extra":{"allocBy":{"email":"n-off@x.test"},"addedBy":{"email":"n-mem@x.test"},"changeNote":"Mem pulled out","homeOrg":"H"}}}]');
select expect('FIX-4 the notes are not kept on the game', (select extra = '{"homeOrg":"H"}'::jsonb from games where association_id='nt' and id='ng'));
select expect('FIX-4 an admin reads them beside it', (select change_note = 'Mem pulled out' and added_by->>'email' = 'n-mem@x.test' and alloc_by->>'email' = 'n-off@x.test' from game_notes where association_id='nt' and game_id='ng'));
select save_games('nt','r1','[{"game":{"id":"ng","extra":{"changeNote":""}}}]');
select expect('FIX-4 a note can be cleared, and what is not sent stays', (select change_note = '' and added_by is not null and alloc_by is not null from game_notes where association_id='nt' and game_id='ng'));
select as_user('n-mem@x.test');
select expect('FIX-4 a member still reads the game', rows_visible($$select 1 from games where association_id='nt'$$) = 1);
select expect('FIX-4 but none of its notes', rows_visible($$select 1 from game_notes$$) = 0);
select denied('FIX-4 nor writes one', $$insert into game_notes (association_id, game_id) values ('nt','ng')$$);
reset role; select as_user('owner@x.test');
delete from games where association_id='nt' and id='ng';
select expect('FIX-4 the notes go with the game', not exists (select 1 from game_notes where association_id='nt'));

select set_config('request.jwt.claims', '{"email":"n-off@x.test","amr":[{"method":"password","timestamp":1}]}', false);
set role authenticated;
select expect('AUT-1 a password session is nobody', jwt_email() = '' and not is_officer('nt'));
select expect('AUT-1 and reads nothing of the person''s', rows_visible($$select 1 from people where email='n-off@x.test'$$) = 0);
select set_config('request.jwt.claims', '{"email":"n-off@x.test","amr":["password"]}', false);
select expect('AUT-1 however the method is written', jwt_email() = '');
select set_config('request.jwt.claims', '{"email":"n-off@x.test","amr":[{"method":"otp","timestamp":1}]}', false);
select expect('AUT-1 an emailed code is the person', jwt_email() = 'n-off@x.test' and is_officer('nt'));
select set_config('request.jwt.claims', '{"email":"test-officer@thirdumpire.test","amr":[{"method":"password"}]}', false);
select expect('AUT-1 the test accounts still sign in with a password', jwt_email() = 'test-officer@thirdumpire.test');
reset role; select as_user('');

-- ----- 0037: what one person can write is limited (F19, F22, F25) -----
reset role; select as_user('owner@x.test');
insert into associations (id, name, notify_email) values ('lm','Limits','box@x.test');
insert into people (email, name) values ('l-off@x.test','Off'),('l-mem@x.test','Mem');
insert into officers values ('lm','l-off@x.test');
insert into memberships (association_id,email,pid,active,approved) values ('lm','l-mem@x.test','lm1',true,true);
insert into seasons (association_id,id) values ('lm','s1');
set role authenticated; select as_user('l-mem@x.test');
insert into availability (association_id,season_id,email,data) values ('lm','s1','l-mem@x.test','{"a":1}');
select expect('AVL-1 a member saves availability for the season', rows_visible($$select 1 from availability where association_id='lm'$$) = 1);
select denied('AVL-1 not for a made-up season', $$insert into availability (association_id,season_id,email) values ('lm','made-up','l-mem@x.test')$$);
select denied('AVL-1 nor a huge row', $$update availability set data = jsonb_build_object('a', repeat('x', 100001)) where association_id='lm'$$);
update availability set data = jsonb_build_object('a', 1, 'days', jsonb_build_object('k:' || (current_date + 9), 'yes')) where association_id='lm';
update availability set data = '{}' where association_id='lm';
select expect('AVL-2 a sheet cleared of its days to come is left as it was sent', rows_visible($$select 1 from availability where association_id='lm' and data = '{}'$$) = 1);
select denied('PRO-8 join answers have a size', $$update memberships set answers = jsonb_build_object('q', repeat('x', 50001)) where association_id='lm' and email='l-mem@x.test'$$);
select denied('PRO-1 a profile has a size', $$update people set phone = repeat('1', 20001) where email='l-mem@x.test'$$);
do $$ begin for i in 1..200 loop update memberships set answers = jsonb_build_object('q', i) where association_id='lm' and email='l-mem@x.test'; end loop; end $$;
select denied('RC a person''s changes in a day are counted', $$update memberships set answers = '{}' where association_id='lm' and email='l-mem@x.test'$$);
select denied('NOT-2 a mail message has a size', $$insert into mail_queue (association_id,to_email,message) values ('lm','box@x.test', jsonb_build_object('t', repeat('x', 20001)))$$);
insert into withdrawals (association_id,id,email,pid,data) values ('lm','po','l-mem@x.test','lm1','{"games":[]}');       -- an alert goes with a pull-out (0054)
do $$ begin for i in 1..50 loop insert into mail_queue (association_id,to_email,message,created_at) values ('lm','box@x.test','{}', '2000-01-01'); end loop; end $$;
select denied('NOT-2 and fifty a day is the most', $$insert into mail_queue (association_id,to_email,message) values ('lm','box@x.test','{}')$$);
select as_user('l-off@x.test');
update memberships set membership = 'full' where association_id='lm' and email='l-mem@x.test';
select expect('RC an admin is not counted', (select membership = 'full' from memberships where association_id='lm' and email='l-mem@x.test'));
reset role; select as_user('');
-- 0038: who may change the groups
set role authenticated;
select as_user('s-rep@x.test');
select denied('ASC-8 a Match reports admin cannot change the groups', $$update associations set config = config || '{"groups":[]}' where id='sec'$$);
select denied('ASC-8 ...or how grades are grouped', $$update associations set config = config || '{"gradeGroups":{}}' where id='sec'$$);
select denied('ASC-4 ...or an unlisted setting', $$update associations set config = config || '{"anythingNew":1}' where id='sec'$$);
select expect('ASC-10 ...but still the report questions', changed($$update associations set config = config || '{"reportForm":{"enabled":true},"updatedAt":"x"}' where id='sec'$$) = 1);
select as_user('s-mem@x.test');
select denied('ASC-8 a Members admin cannot change the groups', $$update associations set config = config || '{"groups":[]}' where id='sec'$$);
select expect('ASC-9 ...but still how people join', changed($$update associations set config = config || '{"joining":{},"memberImport":{}}' where id='sec'$$) = 1);
select as_user('s-alloc@x.test');
select expect('ASC-8 an Allocate admin changes the groups', changed($$update associations set config = config || '{"groups":[],"gradeGroups":{},"gradeComps":{},"groupChoices":[]}' where id='sec'$$) = 1);
select as_user('s-av@x.test');
select expect('ASC-8 ...and so does an Availabilities admin', changed($$update associations set config = config || '{"groups":[{"key":"a"}],"availImport":{}}' where id='sec'$$) = 1);
reset role; select as_user('');
-- 0039: each admin does what their permissions cover
reset role; select as_user('');
insert into people (email,name) values ('s-blank@x.test','Blank');
insert into memberships (association_id,email,pid,active,approved) values ('sec','s-blank@x.test','sbl',true,true);
update memberships set details_shared = true where association_id='sec' and email='s-blank@x.test';
insert into availability (association_id,season_id,email,data) values ('sec','s1','s-u@x.test','{}') on conflict do nothing;
set role authenticated; select as_user('s-av@x.test');
select denied('MEM-3 Availabilities cannot make a member', $$insert into memberships (association_id,email,pid,active,approved,non_member) values ('sec','s-blank@x.test','x1',false,true,true)$$);
select officer_add_person('sec', '{"email":"s-blank@x.test","phone":"0400","dob":"1990-01-01"}');
select as_user('s-rep@x.test');
select expect('AVL-3 a Match reports admin reads no availability', rows_visible($$select 1 from availability where association_id='sec' and email <> jwt_email()$$) = 0);
select expect('MEM-12 ...no past member lists', rows_visible($$select 1 from membership_years where association_id='sec' and email <> jwt_email()$$) = 0);
select denied('MEM-3 ...and adds no person directly', $$insert into people (email,name) values ('planted@x.test','P')$$);
reset role; select as_user('');
select expect('PRO-5 Availabilities fills nothing on a profile', (select phone is null and dob is null from people where email='s-blank@x.test'));
update memberships set suspended = true where association_id='sec' and email='s-av@x.test';
set role authenticated; select as_user('s-av@x.test');
select expect('MEM-7 a suspended admin cannot delete that decision', changed($$delete from memberships where association_id='sec' and email='s-av@x.test'$$) = 0);
select as_user('s-alloc@x.test');
select expect('FIX-3 no Publish: a published round keeps its games', changed($$delete from games where association_id='sec' and id='sg1'$$) = 0);
reset role; select as_user(''); update associations set plan = 'suspended' where id = 'sec'; set role authenticated;
select as_user('s-full@x.test');
select expect('SUB-1 suspended: settings stay', changed($$update associations set config = config || '{"about":"x"}' where id='sec'$$) = 0);
select denied('ADM-2 ...and no new admin', $$insert into officers (association_id,email) values ('sec','s-new@x.test')$$);
reset role; select as_user(''); update associations set plan = 'trial' where id = 'sec';
-- 0040: a lock cannot be moved by changing what it was worked out from
reset role; select as_user('s-full@x.test');
insert into rounds (association_id,id,published,start_date,end_date) values ('sec','old-r',true,'2020-01-01','2020-01-01'), ('sec','new-r',false,'2099-05-01','2099-05-01');
insert into games (association_id,id,round_id) values ('sec','og','old-r'), ('sec','ng','new-r');
insert into game_days (association_id,game_id,day_no,date) values ('sec','og',1,'2020-01-01'), ('sec','ng',1,'2099-05-01');
insert into appointments (association_id,game_id,date,slot_index,pid) values ('sec','og','2020-01-01',0,'su'), ('sec','ng','2099-05-01',0,'su');
set role authenticated; select as_user('s-alloc@x.test');
select denied('ALC-6 nobody moves an umpire out of a locked round', $$update appointments set game_id='ng', date='2099-05-01', slot_index=1 where association_id='sec' and game_id='og'$$);
select denied('FIX-5 a locked round keeps its dates', $$update game_days set date = current_date where association_id='sec' and game_id='og'$$);
select denied('FIX-5 ...its grounds', $$update game_days set ground = 'Elsewhere' where association_id='sec' and game_id='og'$$);
select denied('FIX-5 ...and its times', $$update game_days set start_time = '09:00' where association_id='sec' and game_id='og'$$);
select denied('FIX-5 no day is added to a game in it', $$insert into game_days (association_id,game_id,day_no,date) values ('sec','og',2,'2099-01-01')$$);
select denied('FIX-5 ...or moved to it', $$update game_days set game_id='og', day_no=3 where association_id='sec' and game_id='ng'$$);
select denied('FIX-5 a locked round keeps its teams', $$update games set home_name='Others' where association_id='sec' and id='og'$$);
select denied('FIX-5 ...its places', $$update games set slots = 5 where association_id='sec' and id='og'$$);
select denied('FIX-5 ...and its games: none is hidden', $$update games set removed = true where association_id='sec' and id='og'$$);
select denied('FIX-5 ...none added', $$insert into games (association_id,id,round_id) values ('sec','og2','old-r')$$);
select denied('FIX-5 ...none moved in', $$update games set round_id='old-r' where association_id='sec' and id='ng'$$);
select denied('FIX-5 and saving it from the board is refused', $$select save_games('sec','old-r','[{"game":{"id":"og","home_name":"Others","slots":0},"days":[{"day_no":1,"date":"2020-01-01","ground":"Elsewhere"}],"appts":[]}]')$$);
select expect('ALC-6 a new date does not open a locked round', changed($$update rounds set end_date = '2099-01-01' where association_id='sec' and id='old-r'$$) = 1 and not round_editable('sec','old-r'));
select expect('REP-1 ...or its match reports', not report_editable('sec','og','su'));
select denied('ALC-6 ...nor does removing the date', $$delete from game_days where association_id='sec' and game_id='og'$$);
update games set round_id='new-r' where association_id='sec' and id='og';
select expect('ALC-6 a game stays in its locked round', (select round_id = 'old-r' from games where association_id='sec' and id='og'));
select expect('ALC-6 and Allocate alone does not delete it', changed($$delete from games where association_id='sec' and id='og'$$) = 0);
select as_user('s-full@x.test');
select denied('ALC-6 nor a Full Admin while it is locked', $$delete from games where association_id='sec' and id='og'$$);
select denied('FIX-5 ...who changes no ground either', $$update game_days set ground = 'Elsewhere' where association_id='sec' and game_id='og'$$);
-- a save rewrites the days (old ones out, new ones in): a postponed game in a round with a played one is not locked by that
reset role; select as_user('s-full@x.test');
insert into rounds (association_id,id,published,start_date,end_date) values ('sec','mix-r',false,'2020-01-01','2020-01-01');
insert into games (association_id,id,round_id) values ('sec','mg1','mix-r'), ('sec','mg2','mix-r');
insert into game_days (association_id,game_id,day_no,date) values ('sec','mg1',1,'2020-01-01'), ('sec','mg2',1,'2099-05-01');
set role authenticated; select as_user('s-alloc@x.test');
begin;
delete from game_days where association_id='sec' and game_id='mg2';
insert into game_days (association_id,game_id,day_no,date) values ('sec','mg2',1,'2099-06-01');
commit;
select expect('ALC-6 rewriting a future date locks nothing', round_editable('sec','mix-r'));
select expect('FIX-5 ...and a save with new grounds and teams goes through', save_games('sec','mix-r','[{"game":{"id":"mg2","home_name":"New","slots":2},"days":[{"day_no":1,"date":"2099-06-02","ground":"Elsewhere"}],"appts":[]},{"game":{"id":"mg3","slots":1},"days":[{"day_no":1,"date":"2099-06-02"}],"appts":[]}]') = 2);
-- opened again by a Full Admin, it can be cleared away, and its record goes with it
select as_user('s-full@x.test');
insert into round_reopens (association_id,round_id,until) values ('sec','old-r',now() + interval '1 hour');
select as_user('s-alloc@x.test');
select expect('FIX-5 opened by a Full Admin, its ground and teams change', changed($$update game_days set ground = 'Elsewhere' where association_id='sec' and game_id='og'$$) = 1 and changed($$update games set home_name='Others' where association_id='sec' and id='og'$$) = 1);
select as_user('s-full@x.test');
select expect('ALC-6 a reopened round''s games are deleted', changed($$delete from games where association_id='sec' and id='og'$$) = 1);
select expect('ALC-6 ...and the round', changed($$delete from rounds where association_id='sec' and id='old-r'$$) = 1);
reset role; select expect('ALC-6 no record is left behind', not exists (select 1 from round_locked where round_id='old-r') and not exists (select 1 from report_locked where game_id='og'));
set role authenticated; select as_user('s-alloc@x.test');
select expect('ALC-6 an open round still changes', changed($$update game_days set date='2099-05-02' where association_id='sec' and game_id='ng'$$) = 1 and round_editable('sec','new-r'));
reset role; select as_user('');
-- 0050: what umpires see of a locked round is locked too (ALC-4, ALC-6)
reset role; select as_user('s-full@x.test');
insert into officers (association_id, email, perms) values ('sec','s-pub@x.test','{allocate,publish}'), ('sec','s-only@x.test','{publish}');
insert into rounds (association_id,id,published,start_date,end_date,data) values
  ('sec','lk-r',true,'2020-02-01','2020-02-01','{"publishedAlloc":{"lk":{"2020-02-01":[{"p":"su","n":"U"}]}},"publishedAt":"2020-01-30"}'),
  ('sec','lk-draft',false,'2020-02-01','2020-02-01','{}'), ('sec','lk-new',false,'2099-05-01','2099-05-01','{}');
insert into games (association_id,id,round_id) values ('sec','lk','lk-r'), ('sec','lkd','lk-draft');
insert into game_days (association_id,game_id,day_no,date) values ('sec','lk',1,'2020-02-01'), ('sec','lkd',1,'2020-02-01');
set role authenticated; select as_user('s-pub@x.test');
select denied('ALC-6 a locked round is not unpublished', $$update rounds set published=false where association_id='sec' and id='lk-r'$$);
select denied('ALC-6 ...nor its published copy changed', $$update rounds set data=jsonb_set(data,'{publishedAlloc}','{}') where association_id='sec' and id='lk-r'$$);
select denied('ALC-6 ...or removed', $$update rounds set data=data - 'publishedAlloc' where association_id='sec' and id='lk-r'$$);
select denied('ALC-6 ...or its time', $$update rounds set data=jsonb_set(data,'{publishedAt}','"2099-01-01"') where association_id='sec' and id='lk-r'$$);
select denied('ALC-6 ...not even with a new date in the same save', $$update rounds set published=false, end_date='2099-01-01' where association_id='sec' and id='lk-r'$$);
select denied('ALC-6 a locked round is not published for the first time', $$update rounds set published=true where association_id='sec' and id='lk-draft'$$);
select denied('ALC-6 nor by saving it as if it were new', $$insert into rounds (association_id,id,published,data) values ('sec','lk-r',false,'{}') on conflict (association_id,id) do update set published=excluded.published, data=excluded.data$$);
select expect('ALC-6 its other notes still save', changed($$update rounds set data=data || '{"draftSavedAt":"x"}' where association_id='sec' and id='lk-r'$$) = 1);
select expect('ALC-4 a round to come is published', changed($$update rounds set published=true, data='{"publishedAlloc":{}}' where association_id='sec' and id='lk-new'$$) = 1);
select expect('ALC-4 ...and unpublished', changed($$update rounds set published=false where association_id='sec' and id='lk-new'$$) = 1);
select as_user('s-alloc@x.test');
select denied('ALC-4 Allocate alone does not publish', $$update rounds set published=true where association_id='sec' and id='lk-new'$$);
select as_user('s-only@x.test');
select expect('ALC-4 Publish without Allocate publishes nothing', changed($$update rounds set published=true where association_id='sec' and id='lk-new'$$) = 0);
select as_user('s-full@x.test');
select denied('ALC-6 nor does a Full Admin while it is locked', $$update rounds set published=false where association_id='sec' and id='lk-r'$$);
insert into round_reopens (association_id,round_id,until) values ('sec','lk-r',now() + interval '1 hour');
select as_user('s-pub@x.test');
select expect('ALC-6 opened by a Full Admin, it is published again', changed($$update rounds set data=jsonb_set(data,'{publishedAlloc}','{"lk":{"2020-02-01":[{"p":"su","n":"Una"}]}}') where association_id='sec' and id='lk-r'$$) = 1);
reset role; delete from round_reopens where round_id='lk-r'; set role authenticated; select as_user('s-pub@x.test');
select denied('ALC-6 closed again, what umpires see is locked', $$update rounds set published=false where association_id='sec' and id='lk-r'$$);
reset role; select as_user('s-full@x.test');
update people set name='Una New' where email=(select email from memberships where association_id='sec' and pid='su');
select expect('PRO-1 a changed name still reaches a locked round (0035)', (select data #>> '{publishedAlloc,lk,2020-02-01,0,n}' = 'Una New' from rounds where association_id='sec' and id='lk-r'));
select as_user('');
-- 0052: a postponed game leaves its locked round for its new week by itself; nothing else gets out that way
reset role; select as_user('s-full@x.test');
insert into rounds (association_id,id,published,start_date,end_date) values ('sec','pp-a',true,'2020-03-01','2020-03-01'), ('sec','pp-b',false,'2099-03-01','2099-03-01');
insert into games (association_id,id,round_id,slots,extra) values ('sec','pp1','pp-a',1,'{}'), ('sec','pp3','pp-a',1,'{}'), ('sec','pp4','pp-a',1,'{"manual":true}');
insert into game_days (association_id,game_id,day_no,date) values ('sec','pp1',1,'2020-03-01'), ('sec','pp3',1,'2020-03-01'), ('sec','pp4',1,'2020-03-01');
insert into appointments (association_id,game_id,date,slot_index,pid) values ('sec','pp1','2020-03-01',0,'su'), ('sec','pp3','2020-03-01',0,'su'), ('sec','pp4','2020-03-01',0,'su');
set role authenticated; select as_user('s-alloc@x.test');
select expect('FIX-6 a played game does not leave its locked round; the rest of the update is saved', save_games('sec','pp-b','[{"game":{"id":"pp3","slots":1},"days":[{"day_no":1,"date":"2020-03-02"},{"day_no":2,"date":"2099-03-01"}],"appts":[]},{"game":{"id":"pp2","slots":1},"days":[{"day_no":1,"date":"2099-03-01"}],"appts":[]}]') = 1);
select expect('FIX-6 ...nor one without a date', save_games('sec','pp-b','[{"game":{"id":"pp3","slots":1},"days":[],"appts":[]}]') = 0);
select expect('FIX-6 ...nor one added by hand', save_games('sec','pp-b','[{"game":{"id":"pp4","slots":1},"days":[{"day_no":1,"date":"2099-03-01"}],"appts":[]}]') = 0);
select expect('FIX-6 ...nor to a round that is not there', not take_postponed('sec','pp3','nowhere','[{"date":"2099-03-01"}]'));
select expect('FIX-6 ...nor within its own locked round', not take_postponed('sec','pp3','pp-a','[{"date":"2099-03-01"}]'));
select expect('FIX-6 ...and they keep their round, date and umpire', (select count(*) = 2 from games g join game_days d on d.association_id=g.association_id and d.game_id=g.id
  join appointments p on p.association_id=g.association_id and p.game_id=g.id where g.association_id='sec' and g.id in ('pp3','pp4') and g.round_id='pp-a' and d.date='2020-03-01' and p.pid='su'));
select as_user('s-mem@x.test');
select expect('FIX-6 an admin without Allocate moves no game', not take_postponed('sec','pp1','pp-b','[{"date":"2099-03-01"}]'));
select as_user('s-u@x.test');
select expect('FIX-6 nor does an umpire', not take_postponed('sec','pp1','pp-b','[{"date":"2099-03-01"}]'));
select as_user('off@x.test');
select expect('FIX-6 nor another association''s admin', not take_postponed('sec','pp1','pp-b','[{"date":"2099-03-01"}]'));
select as_user('s-alloc@x.test');
select expect('FIX-6 a postponed game is saved in its new week', save_games('sec','pp-b','[{"game":{"id":"pp1","slots":1},"days":[{"day_no":1,"date":"2099-03-01"}],"appts":[]}]') = 1);
select expect('FIX-6 ...with its new date and nobody on it', exists (select 1 from games g join game_days d on d.association_id=g.association_id and d.game_id=g.id
  where g.association_id='sec' and g.id='pp1' and g.round_id='pp-b' and d.date='2099-03-01') and not exists (select 1 from appointments where association_id='sec' and game_id='pp1'));
select expect('FIX-6 ...where umpires are allocated as usual', changed($$insert into appointments (association_id,game_id,date,slot_index,pid) values ('sec','pp1','2099-03-01',0,'su')$$) = 1);
select expect('FIX-6 the round it left is still locked', not round_editable('sec','pp-a'));
reset role; select as_user('');
-- 0041, 0042: the published copy only, and only a card for outsiders
reset role; select as_user('s-full@x.test');
insert into rounds (association_id,id,published,start_date,end_date,data) values ('sec','pc-r',true,'2099-07-01','2099-07-01','{"publishedAlloc":{}}'), ('sec','nc-r',true,'2099-07-01','2099-07-01','{}');
insert into games (association_id,id,round_id) values ('sec','pcg','pc-r'), ('sec','ncg','nc-r');
insert into appointments (association_id,game_id,date,slot_index,pid) values ('sec','pcg','2099-07-01',0,'su'), ('sec','ncg','2099-07-01',0,'su');
update associations set notify_email = 'alerts@x.test', config = config || '{"availImport":{"answers":{"away for surgery":"no","#abc":"yes"}}}' where id = 'sec';
set role authenticated; select as_user('s-u@x.test');
select expect('ALC-1 a member does not read the working board of a published round', not exists (select 1 from appointments where game_id='pcg'));
select expect('ALC-5 a round with no published copy still shows', exists (select 1 from appointments where game_id='ncg'));
select expect('ASC-3 a member reads their association', exists (select 1 from associations where id='sec'));
select as_user('nobody@x.test');
select expect('ASC-3 an outsider reads no association row', not exists (select 1 from associations));
select expect('ASC-2 but gets its card, without addresses or answers', (select c ->> 'name' = 'Sec' and c::text !~ 'alerts@x|surgery' from association_cards(array['sec']) c));
reset role; select as_user('');
\i migrations/0042_after_merge.sql
select expect('EXP-1 old answers are removed, fingerprints kept', (select config #> '{availImport,answers}' = '{"#abc":"yes"}' from associations where id='sec'));
-- 0043, 0044
\i migrations/0044_after_merge.sql
-- the rules as they are now again, which also shows both can be run twice
\i migrations/0054_permission_decisions.sql
\i migrations/0055_after_the_merge.sql
\i migrations/0084_every_pull_out.sql
\i migrations/0085_pull_out_in_doubt.sql
\i migrations/0086_subscriptions.sql
reset role; select as_user('s-full@x.test');
insert into rounds (association_id,id,published,start_date,end_date,data) values ('sec','f-r',true,'2099-08-01','2099-08-01',
  '{"dates":["2099-08-01"],"publishedAlloc":{"fg":{"2099-08-01":[{"p":"so","n":"Out"},{"p":"su","n":"Secret"}]},"fh":{"2099-08-01":[{"p":"su","n":"Secret"}]}}}');
insert into games (association_id,id,round_id) values ('sec','fg','f-r');
insert into appointments (association_id,game_id,date,slot_index,pid) values ('sec','fg','2099-08-01',0,'so'), ('sec','fg','2099-08-01',1,'su');
update memberships set suspended = true where association_id='sec' and email='s-out@x.test';
update memberships set answers = '{"q":"private"}' where association_id='sec' and email='s-u@x.test';
select expect('PRO-8 answers leave the membership row', (select answers is null from memberships where association_id='sec' and email='s-u@x.test') and (select data ->> 'q' = 'private' from member_answers where association_id='sec' and email='s-u@x.test'));
insert into meetings (association_id,id,title,meeting_date,start_time,mode,link,created_by) values ('sec','mt1','M','2099-01-01','19:00','online','https://meet.test/abc','s-full@x.test');
select expect('MTG-5 the link is put away and nobody is named', (select link = 'https://hidden.invalid' and created_by is null from meetings where id='mt1') and (select link = 'https://meet.test/abc' from meeting_links where meeting_id='mt1'));
set role authenticated; select as_user('s-rep@x.test');
select expect('PRO-8 Match Reports reads no join answers', not exists (select 1 from member_answers));
select expect('MTG-5 ...nor the meeting link', not exists (select 1 from meeting_links));
select as_user('s-mem@x.test');
select expect('PRO-8 Members reads them', (select join_answers(m) ->> 'q' = 'private' from memberships m where association_id='sec' and email='s-u@x.test'));
select as_user('s-out@x.test');
select expect('ALC-5 a suspended member reads no whole round', not exists (select 1 from rounds where id='f-r'));
select expect('ALC-5 only their own name in their past round', (select r::text ~ '"so"' and r::text !~ 'Secret' from former_rounds('sec') r where r ->> 'id' = 'f-r'));
select expect('ALC-5 and no working board rows of others', not exists (select 1 from appointments where game_id='fg' and pid='su'));
select expect('AVL-6 no season calendar', not exists (select 1 from seasons where association_id='sec'));
select as_user('nobody@x.test');
select expect('TEN-1 outsiders cannot ask who is on a game', not appointed_to('sec','fg','su'));
select denied('TEN-1 ...or whether a round is published', $$select round_published('sec','f-r')$$);
reset role; select as_user('');
-- 0045: bad entries are refused
reset role; select as_user('s-full@x.test'); set role authenticated;
select denied('ASC-4 an unknown time zone is refused', $$update associations set config = config || '{"timezone":"Mars/Base"}' where id='sec'$$);
select expect('ASC-4 a real one is saved', changed($$update associations set config = config || '{"timezone":"Australia/Perth"}' where id='sec'$$) = 1);
select denied('ASC-9 joining settings of the wrong shape are refused', $$update associations set config = config || '{"joining":{"order":[{"toString":1}]}}' where id='sec'$$);
select expect('ASC-9 good ones are saved', changed($$update associations set config = config || '{"joining":{"order":["phone"],"custom":[{"key":"k","label":"L","type":"text","options":[],"level":"optional"}]}}' where id='sec'$$) = 1);
select denied('ASC-4 huge settings are refused', $$update associations set config = config || jsonb_build_object('about', repeat('x', 100001)) where id='sec'$$);
select denied('ASC-4 a huge name is refused', $$update associations set name = repeat('x', 201) where id='sec'$$);
reset role; select as_user('');
select expect('ASC-4 a stored unknown zone reads as Sydney', safe_zone('Mars/Base') = 'Australia/Sydney' and membership_year_of('{"timezone":"Mars/Base"}') > 2000);
select expect('PLT-1 the new helpers cannot be called from the app', not has_function_privilege('anon','safe_zone(text)','execute')
  and not has_function_privilege('authenticated','safe_zone(text)','execute') and not has_function_privilege('anon','joining_ok(jsonb)','execute'));

-- 0047: meeting changes are logged, a round cannot be moved, feedback shows the sender's address
reset role; select as_user('s-full@x.test'); delete from audit_log;
insert into meetings (association_id,id,title,meeting_date,start_time,mode,created_by) values ('sec','mt7','Seven','2099-01-02','19:00','in_person',null);
set role authenticated; select as_user('s-mem@x.test');
insert into meeting_attendance (association_id,meeting_id,email,reply) values ('sec','mt7','s-mem@x.test','apology');
reset role;
select expect('MTG-6 a member''s own reply is not logged', not exists (select 1 from audit_log where table_name='meeting_attendance'));
set role authenticated; select as_user('s-full@x.test');
update meeting_attendance set officer_status='absent' where meeting_id='mt7' and email='s-mem@x.test';
delete from meetings where id='mt7';
reset role;
select expect('MTG-6 an admin''s correction and removal are logged', exists (select 1 from audit_log where table_name='meeting_attendance' and action='UPDATE' and actor='s-full@x.test' and new_row->>'officer_status'='absent')
  and exists (select 1 from audit_log where table_name='meeting_attendance' and action='DELETE') and exists (select 1 from audit_log where table_name='meetings' and action='DELETE'));
set role authenticated; select as_user('s-full@x.test');
select denied('FIX-2 a round cannot be moved to another association', $$update rounds set association_id='other' where association_id='sec' and id='f-r'$$);
select denied('FIX-2 ...or renamed', $$update rounds set id='f-r2' where association_id='sec' and id='f-r'$$);
reset role; select as_user('');
insert into feedback (email,name,kind,message) values ('real@x.test','Someone Official','bug','hello');
select expect('FBK-2 the feedback email shows the address beside a typed name', feedback_email(array[(select max(id) from feedback)], 'https://x') ->> 'html' like '%Someone Official · real@x.test%');

-- Fixes that had no check of their own (SECURITY-REGRESSION.md)
-- 0039: a line of attendance stays with its meeting and its association
insert into associations (id, name) values ('sec3', 'Sec three');
insert into people (email, name) values ('rg-u@x.test', 'Rae'), ('rg-w@x.test', 'Wim');
insert into memberships (association_id,email,pid,active,approved) values ('sec','rg-u@x.test','rg1',true,true), ('sec3','rg-u@x.test','rg3',true,true), ('sec','rg-w@x.test','rgw',false,false);
insert into meetings (association_id,id,title,meeting_date,start_time,mode) values ('sec','rm1','One','2099-01-02','19:00','in_person'), ('sec','rm2','Two','2099-01-03','19:00','in_person'), ('sec3','rm1','Theirs','2099-01-02','19:00','in_person');
set role authenticated; select as_user('rg-u@x.test');
insert into meeting_attendance (association_id,meeting_id,email,reply) values ('sec','rm1','rg-u@x.test','apology');
select as_user('s-full@x.test'); update meeting_attendance set officer_status = 'absent' where association_id = 'sec' and meeting_id = 'rm1' and email = 'rg-u@x.test'; select as_user('rg-u@x.test');
select denied('MTG-6 a member cannot move their line to another association', $$update meeting_attendance set association_id = 'sec3' where association_id = 'sec' and meeting_id = 'rm1' and email = 'rg-u@x.test'$$);
select denied('MTG-6 ...or to another meeting', $$update meeting_attendance set meeting_id = 'rm2' where association_id = 'sec' and meeting_id = 'rm1' and email = 'rg-u@x.test'$$);
select expect('MTG-3 ...but still changes their reply', changed($$update meeting_attendance set reply = 'in_person' where association_id = 'sec' and meeting_id = 'rm1' and email = 'rg-u@x.test'$$) = 1);
select as_user('s-full@x.test');
select denied('MTG-6 nor does an admin move it', $$update meeting_attendance set meeting_id = 'rm2' where association_id = 'sec' and meeting_id = 'rm1' and email = 'rg-u@x.test'$$);
select expect('MTG-6 ...and the admin''s correction is still there', (select officer_status = 'absent' from meeting_attendance where association_id = 'sec' and meeting_id = 'rm1' and email = 'rg-u@x.test'));

-- 0047: a published round is not brought into another association, by someone who is an admin of both (a round with no games, so nothing else holds it)
reset role; select as_user('');
insert into people (email, name) values ('rg-b@x.test', 'Bea'); insert into officers (association_id, email, perms) values ('sec','rg-b@x.test',null), ('sec3','rg-b@x.test','{allocate}');
select as_user('s-full@x.test'); insert into rounds (association_id,id,published,start_date,end_date,data) values ('sec','rg-r',true,'2099-09-01','2099-09-01','{"publishedAlloc":{}}');
set role authenticated; select as_user('rg-b@x.test');
select expect('FIX-2 an admin of two associations changes a round in its own', changed($$update rounds set title = 'Renamed' where association_id = 'sec' and id = 'rg-r'$$) = 1);
select denied('FIX-2 ...but does not move it to the other', $$update rounds set association_id = 'sec3' where association_id = 'sec' and id = 'rg-r'$$);
select denied('FIX-2 ...or give it another id', $$update rounds set id = 'rg-r2' where association_id = 'sec' and id = 'rg-r'$$);

-- 0024, 0039, 0045: logo files. Only a Full Admin, in their own association's folder, under a name the app makes, and not while it is suspended
reset role; create function logo(store text, folder text, file text) returns text language sql as $$ select format('insert into storage.objects (bucket_id, name) values (%L, %L)', store, folder || '/' || file) $$;
grant execute on function logo(text, text, text) to authenticated; set role authenticated; select as_user('s-full@x.test');
select expect('ASC-4 a Full Admin adds a logo', changed(logo('association-logos', 'sec', '00000000-0000-4000-8000-000000000001.webp')) = 1);
select denied('ASC-4 not under any other kind of name', logo('association-logos', 'sec', 'odd name;.webp'));
select denied('ASC-4 not in another association''s folder', logo('association-logos', 'sec3', '00000000-0000-4000-8000-000000000001.webp'));
select denied('ASC-4 not in another store', logo('something-else', 'sec', '00000000-0000-4000-8000-000000000001.webp'));
select as_user('s-mem@x.test');
select denied('ASC-4 a limited admin adds none', logo('association-logos', 'sec', '00000000-0000-4000-8000-000000000002.webp'));
select expect('ASC-4 ...and removes none', changed($$delete from storage.objects where name like 'sec/%'$$) = 0);
reset role; select as_user(''); update associations set plan = 'suspended' where id = 'sec'; set role authenticated; select as_user('s-full@x.test');
select denied('SUB-1 suspended: no logo is added', logo('association-logos', 'sec', '00000000-0000-4000-8000-000000000003.webp'));
select expect('SUB-1 ...or removed', changed($$delete from storage.objects where name like 'sec/%'$$) = 0);
reset role; select as_user(''); update associations set plan = 'trial' where id = 'sec'; set role authenticated; select as_user('s-full@x.test');
select expect('ASC-4 a Full Admin removes it', changed($$delete from storage.objects where name like 'sec/%'$$) = 1);
reset role; drop function logo(text, text, text);

-- 0043: groups and grades are for members, as the season's dates are, and whoever uploaded the fixtures is not named by email
insert into groups (association_id, key, name) values ('sec', 'rg', 'Seniors'); insert into grades (association_id, name) values ('sec', 'RG');
insert into seasons (association_id, id, data) values ('sec', 'rg-s', '{"uploaded":{"by":"s-full@x.test","at":"2026-12-01"}}');
set role authenticated; select as_user('rg-u@x.test');
select expect('AVL-6 a member reads the groups and grades', rows_visible($$select 1 from groups where association_id = 'sec' and key = 'rg'$$) = 1 and rows_visible($$select 1 from grades where association_id = 'sec' and name = 'RG'$$) = 1);
select expect('AVL-6 ...and when the fixtures were uploaded, not the address of who did it', (select data #>> '{uploaded,at}' = '2026-12-01' and data #>> '{uploaded,by}' is null from seasons where association_id = 'sec' and id = 'rg-s'));
select as_user('rg-w@x.test');
select expect('AVL-6 someone waiting reads no groups, grades or dates', rows_visible($$select 1 from groups where association_id = 'sec'$$) + rows_visible($$select 1 from grades where association_id = 'sec'$$) + rows_visible($$select 1 from seasons where association_id = 'sec'$$) = 0);
reset role; select as_user(''); update memberships set suspended = true where association_id = 'sec' and email = 'rg-u@x.test'; set role authenticated; select as_user('rg-u@x.test');
select expect('AVL-6 ...nor does someone suspended', rows_visible($$select 1 from groups where association_id = 'sec'$$) + rows_visible($$select 1 from grades where association_id = 'sec'$$) + rows_visible($$select 1 from seasons where association_id = 'sec'$$) = 0);

-- 0045: one association's unknown time zone, stored before it was refused, does not stop the nightly membership jobs for the others
reset role; select as_user('');
set session_replication_role = replica;
update associations set config = '{"timezone":"Mars/Base"}' where id = 'sec2';
update associations set config = '{"membership":{"types":[{"key":"life","auto":true}]}}' where id = 'sec3';
update memberships set renewed_year = membership_year_of('{}') - 2 where association_id = 'sec3' and email = 'rg-u@x.test';
insert into memberships (association_id,email,pid,active,approved,membership,renewed_year) values ('sec3','rg-w@x.test','rg4',true,true,'life',membership_year_of('{}') - 1);
set session_replication_role = origin;
select renew_automatic_members(); select drop_lapsed_members();
select expect('TEN-6 the nightly jobs renew and drop as usual beside an unknown time zone', (select renewed_year = membership_year_of('{}') and approved from memberships where association_id = 'sec3' and email = 'rg-w@x.test')
  and (select non_member and not approved from memberships where association_id = 'sec3' and email = 'rg-u@x.test'));

-- 0058: a meeting opens and closes on its association's clock (MTG-4), whatever the server's or the device's says
reset role; select as_user('');
insert into associations (id,name,plan) values ('tz','Zones','active');
insert into people (email,name) values ('tz-m@x.test','Zoe'); insert into memberships (association_id,email,pid,approved,active) values ('tz','tz-m@x.test','z1',true,true);
create function zone_is(z text) returns void language plpgsql set session_replication_role = replica as $$      -- as stored, past the guards; null: never chosen
begin update associations set config = case when z is null then coalesce(config,'{}') - 'timezone' else coalesce(config,'{}') || jsonb_build_object('timezone', z) end where id='tz'; end $$;
create function window_of(d date, s time) returns text language plpgsql as $$ declare w text; begin
  insert into meetings (association_id,id,title,meeting_date,start_time,mode) values ('tz','w','W',d,s,'in_person');
  select to_char(opens at time zone 'UTC','MM-DD HH24:MI') || ' > ' || to_char(closes at time zone 'UTC','MM-DD HH24:MI') into w from meeting_window('tz','w');
  delete from meetings where association_id='tz'; return w; end $$;
do $$ declare c record; got text; begin
  for c in select * from (values
    -- 7:30 pm in summer, then in winter: opens at 7:00, closes at 11:30, in Universal Time
    ('Sydney summer',   'Australia/Sydney',   '2027-01-12'::date,'19:30'::time,'01-12 08:00 > 01-12 12:30'),
    ('Sydney winter',   'Australia/Sydney',   '2027-07-13','19:30','07-13 09:00 > 07-13 13:30'),
    ('Brisbane summer', 'Australia/Brisbane', '2027-01-12','19:30','01-12 09:00 > 01-12 13:30'),
    ('Brisbane winter', 'Australia/Brisbane', '2027-07-13','19:30','07-13 09:00 > 07-13 13:30'),
    ('Adelaide summer', 'Australia/Adelaide', '2027-01-12','19:30','01-12 08:30 > 01-12 13:00'),
    ('Adelaide winter', 'Australia/Adelaide', '2027-07-13','19:30','07-13 09:30 > 07-13 14:00'),
    ('Darwin summer',   'Australia/Darwin',   '2027-01-12','19:30','01-12 09:30 > 01-12 14:00'),
    ('Darwin winter',   'Australia/Darwin',   '2027-07-13','19:30','07-13 09:30 > 07-13 14:00'),
    ('Perth summer',    'Australia/Perth',    '2027-01-12','19:30','01-12 11:00 > 01-12 15:30'),
    ('Perth winter',    'Australia/Perth',    '2027-07-13','19:30','07-13 11:00 > 07-13 15:30'),
    -- the clocks go forward on 3 October 2027 (2:00 becomes 3:00) and back on 4 April 2027 (3:00 becomes 2:00)
    ('the evening before the clocks go forward','Australia/Sydney','2027-10-02','19:30','10-02 09:00 > 10-02 13:30'),
    ('the evening after',                       'Australia/Sydney','2027-10-03','19:30','10-03 08:00 > 10-03 12:30'),
    ('starting just as they go forward',        'Australia/Sydney','2027-10-03','03:00','10-02 15:30 > 10-02 20:00'),
    ('four hours through the change forward',   'Australia/Sydney','2027-10-03','01:00','10-02 14:30 > 10-02 19:00'),
    ('four hours through the change back',      'Australia/Sydney','2027-04-04','01:00','04-03 13:30 > 04-03 18:00'),
    ('the same mornings where clocks never change','Australia/Brisbane','2027-10-03','03:00','10-02 16:30 > 10-02 21:00'),
    -- the 4 hours may reach the next day, and the half hour before may reach the day before
    ('closing after midnight',  'Australia/Perth', '2027-01-12','22:00','01-12 13:30 > 01-12 18:00'),
    ('opening before midnight', 'Australia/Sydney','2027-01-12','00:10','01-11 12:40 > 01-11 17:10')) v(k,z,d,s,want) loop
    perform zone_is(c.z); got := window_of(c.d, c.s);
    if got is distinct from c.want then raise exception 'FAIL: MTG-4 the window: %: % not %', c.k, got, c.want; end if;
    raise notice 'PASS (%): MTG-4 the window: %', current_user, c.k;
  end loop; end $$;
select zone_is(null);
select expect('MTG-4 no zone chosen: Sydney', window_of('2027-01-12','19:30') = '01-12 08:00 > 01-12 12:30');
select zone_is('');
select expect('MTG-4 an empty one: Sydney', window_of('2027-01-12','19:30') = '01-12 08:00 > 01-12 12:30');
select zone_is('Mars/Base');      -- one saved before unknown zones were refused
select expect('MTG-4 an unknown one: Sydney, and nothing breaks', window_of('2027-01-12','19:30') = '01-12 08:00 > 01-12 12:30' and assoc_today('tz') = (now() at time zone 'Australia/Sydney')::date);
select expect('MTG-4 no such association or meeting: no window', (select opens is null and closes is null from meeting_window('tz','none')) and assoc_zone('none') is null);
-- The edges, against the real clock: a zone where it is about midday now, so the whole window is on one day.
select zone_is((select z from (select 'Etc/GMT' || case when n < 0 then '+' || -n else '-' || n end as z from generate_series(-12,14) n) q
                 where extract(hour from now() at time zone z) = 12 limit 1));
create function check_in_at(starts_in interval) returns text language plpgsql as $$      -- a meeting that starts this long from now
declare t timestamp := now() at time zone (select config->>'timezone' from associations where id='tz'); why text := 'in';
begin
  delete from meetings where association_id='tz';
  insert into meetings (association_id,id,title,meeting_date,start_time,mode) values ('tz','e','E',(t + starts_in)::date,(t + starts_in)::time,'in_person');
  update meeting_keys set token='tok' where association_id='tz' and meeting_id='e';
  perform as_user('tz-m@x.test'); set local role authenticated;
  begin perform meeting_check_in('tz','e','tok'); exception when others then why := sqlerrm; end;
  reset role; perform as_user(''); return why; end $$;
select expect('MTG-4 a second before it opens: not yet', check_in_at('30 minutes 1 second') = 'not_yet');
select expect('MTG-4 the moment it opens', check_in_at('30 minutes') = 'in');
select expect('MTG-4 4 hours after it starts', check_in_at('-4 hours') = 'in');
select expect('MTG-4 a second after that: over', check_in_at('-4 hours -1 second') = 'over');
select expect('MTG-4 the zone cannot be asked from the app', not has_function_privilege('authenticated','assoc_zone(text)','execute') and not has_function_privilege('anon','assoc_zone(text)','execute'));
delete from meetings where association_id='tz'; delete from memberships where association_id='tz'; delete from people where email='tz-m@x.test'; select drop_associations('tz');
drop function zone_is(text); drop function window_of(date,time); drop function check_in_at(interval);

-- 0059: imports take turns, and what an admin writes is limited (EXP-1, standards RC-1 and RC-2)
reset role; select as_user('');
insert into associations (id,name,plan) values ('lim','Limits','active'), ('lim2','Limits two','active');
insert into officers (association_id,email) values ('lim','l-a@x.test'), ('lim2','l-a@x.test'), ('lim','l-b@x.test');
insert into rounds (association_id,id,published,data) values ('lim','r1',false,'{}');
create function saves(sql text) returns boolean language plpgsql as $$ begin execute sql; return true; end $$;
set role authenticated; select as_user('l-a@x.test');
select expect('EXP-1 a turn is taken', saves($$select import_turn('lim','members','tab-one-1')$$));
select expect('EXP-1 ...and renewed by the same import', saves($$select import_turn('lim','members','tab-one-1')$$));
select denied('EXP-1 a second import of the same person waits', $$select import_turn('lim','availability','tab-two-2')$$);
select denied('EXP-1 ...in another association too', $$select import_turn('lim2','members','tab-two-2')$$);
select expect('EXP-1 ending someone else''s token ends nothing', saves($$select import_turn('lim','members','tab-two-2',true)$$));
select denied('EXP-1 ...so the first still runs', $$select import_turn('lim','members','tab-two-2')$$);
select as_user('l-b@x.test');
select expect('EXP-1 another admin is not held up', saves($$select import_turn('lim','members','other-admin')$$));
select denied('EXP-1 a kind that does not exist', $$select import_turn('lim','everything','other-admin')$$);
select denied('EXP-1 no token', $$select import_turn('lim','members','')$$);
select as_user('l-a@x.test');
select expect('EXP-1 a finished one makes room', saves($$select import_turn('lim','members','tab-one-1',true)$$) and saves($$select import_turn('lim','fixtures','tab-two-2')$$));
reset role; update import_turns set seen_at = now() - interval '4 minutes' where email='l-a@x.test'; set role authenticated;
select expect('EXP-1 one that was never finished lapses', saves($$select import_turn('lim','members','tab-three')$$));
select expect('EXP-1 the turns cannot be read, nor the daily counts', rows_visible('select * from import_turns') = 0 and rows_visible('select * from daily_adds') = 0);
reset role; update associations set plan='suspended' where id='lim'; set role authenticated;
select denied('SUB-1 no import starts in a suspended association', $$select import_turn('lim','members','tab-three')$$);
select expect('SUB-1 ...but one under way can be ended', saves($$select import_turn('lim','members','tab-three',true)$$));
reset role; update associations set plan='active' where id='lim'; set role authenticated;

-- sizes: just under is saved, just over is refused
select expect('ALC-2 a season''s settings within the limit', saves($$insert into seasons (association_id,id,data) values ('lim','s1',jsonb_build_object('x',repeat('a',490000)))$$));
select denied('ALC-2 ...over it', $$insert into seasons (association_id,id,data) values ('lim','s2',jsonb_build_object('x',repeat('a',500001)))$$);
select denied('ALC-2 a round over the size limit', $$update rounds set data=jsonb_build_object('x',repeat('a',500001)) where association_id='lim' and id='r1'$$);
select denied('ALC-2 a title over the size limit', $$update rounds set title=repeat('a',500001) where association_id='lim' and id='r1'$$);
select denied('ASC-4 the allocation settings over the size limit', $$insert into association_settings (association_id,data) values ('lim',jsonb_build_object('x',repeat('a',100001)))$$);
select expect('ASC-4 ...and within it', saves($$insert into association_settings (association_id,data) values ('lim',jsonb_build_object('x',repeat('a',99000)))$$));
select denied('ALC-2 a game over the size limit', $$select save_games('lim','r1',jsonb_build_array(jsonb_build_object('game',jsonb_build_object('id','big','home_name',repeat('a',10001)))))$$);
select denied('ALC-2 a ground over the size limit', $$select save_games('lim','r1',jsonb_build_array(jsonb_build_object('game',jsonb_build_object('id','big'),'days',jsonb_build_array(jsonb_build_object('day_no',1,'date','2099-01-01','ground',repeat('a',4001))))))$$);
select denied('ALC-2 game notes over the size limit', $$insert into game_notes (association_id,game_id,change_note) values ('lim','g',repeat('a',10001))$$);
select denied('MEM-2 a membership over the size limit', $$insert into memberships (association_id,email,pid,membership) values ('lim','x@x.test',repeat('p',60001),'x')$$);
select denied('MTG-1 a meeting id over the size limit', $$insert into meetings (association_id,id,title,meeting_date,start_time,mode) values ('lim',repeat('m',10001),'M','2099-01-01','19:00','in_person')$$);
select denied('EXP-1 too many games at once', $$select save_games('lim','r1',(select jsonb_agg(jsonb_build_object('game',jsonb_build_object('id','n'||n))) from generate_series(1,501) n))$$);
select expect('EXP-1 ...the most there may be', saves($$select save_games('lim','r1',(select jsonb_agg(jsonb_build_object('game',jsonb_build_object('id','n'||n))) from generate_series(1,500) n))$$));
select expect('EXP-1 ...and all are there', (select count(*) = 500 from games where association_id='lim'));
select denied('EXP-1 a game with too many days', $$select save_games('lim','r1',jsonb_build_array(jsonb_build_object('game',jsonb_build_object('id','n1'),'days',(select jsonb_agg('{}'::jsonb) from generate_series(1,32)))))$$);
select denied('EXP-1 not a list', $$select save_games('lim','r1','{"a":1}')$$);
select denied('ASC-8 too many groups', $$update associations set config = config || jsonb_build_object('groups',(select jsonb_agg('{}'::jsonb) from generate_series(1,201))) where id='lim'$$);
select denied('ASC-10 too many questions on a report', $$update associations set config = config || jsonb_build_object('reportForm',jsonb_build_object('questions',(select jsonb_agg('{}'::jsonb) from generate_series(1,201)))) where id='lim'$$);
select expect('ASC-4 as many as there may be', saves($$update associations set config = config || jsonb_build_object('bearers',(select jsonb_agg('{}'::jsonb) from generate_series(1,100))) where id='lim'$$));

-- a row that was already over its limit is left alone: read, and saved again as long as it does not grow
reset role; set session_replication_role = replica;
insert into association_settings (association_id,data) values ('lim2',jsonb_build_object('x',repeat('a',150000)));
update associations set config = jsonb_build_object('groups',(select jsonb_agg('{}'::jsonb) from generate_series(1,250))) where id='lim2';
set session_replication_role = origin; set role authenticated;
select expect('RC-1 an old large row can be made smaller', saves($$update association_settings set data=jsonb_build_object('x',repeat('a',140000)) where association_id='lim2'$$));
select denied('RC-1 ...not larger', $$update association_settings set data=jsonb_build_object('x',repeat('a',140001)) where association_id='lim2'$$);
select expect('RC-1 an old long list does not stop another setting', saves($$update associations set config = config || '{"about":"x"}' where id='lim2'$$) and (select jsonb_array_length(config->'groups') = 250 from associations where id='lim2'));

-- how many in a day: counted once each, in one statement or many; saving again is not adding
reset role; select expect('RC-2 what was added is counted', (select n = 500 from daily_adds where email='l-a@x.test' and association_id='lim' and kind='games'));
update daily_adds set n = 19998 where email='l-a@x.test' and association_id='lim' and kind='games'; set role authenticated;
select expect('RC-2 saving games again adds nothing', saves($$select save_games('lim','r1',(select jsonb_agg(jsonb_build_object('game',jsonb_build_object('id','n'||n))) from generate_series(1,100) n))$$));
select denied('RC-2 one statement cannot go past the day''s limit', $$select save_games('lim','r1',(select jsonb_agg(jsonb_build_object('game',jsonb_build_object('id','m'||n))) from generate_series(1,3) n))$$);
select expect('RC-2 ...and what was refused is not counted, nor saved', not exists (select 1 from games where association_id='lim' and id like 'm%'));
select expect('RC-2 up to the limit', saves($$select save_games('lim','r1',(select jsonb_agg(jsonb_build_object('game',jsonb_build_object('id','m'||n))) from generate_series(1,2) n))$$));
select as_user('l-b@x.test');
select expect('RC-2 another admin has a count of their own', saves($$select save_games('lim','r1','[{"game":{"id":"b1"}}]')$$));
reset role; update daily_adds set day = current_date - 1 where email='l-a@x.test'; set role authenticated; select as_user('l-a@x.test');
select expect('RC-2 it starts again the next day', saves($$select save_games('lim','r1','[{"game":{"id":"next"}}]')$$));
reset role; select expect('RC-2 ...from one', (select n = 1 and day = current_date from daily_adds where email='l-a@x.test' and association_id='lim' and kind='games'));
select as_user('');
select expect('EXP-1 signed out, no turn', not has_function_privilege('anon','import_turn(text,text,text,boolean,text)','execute'));
select drop_associations('lim','lim2'); drop function saves(text);

-- 0060: who may ask PlayHQ, how often, and one update at a time (PHQ-1 to PHQ-3, standards EX-1 and RC-7)
reset role; select as_user('');
insert into associations (id,name,plan) values ('phq','PlayHQ one','active'), ('phq2','PlayHQ two','trial'), ('phq3','No switch','active');
insert into officers (association_id,email,perms) values ('phq','q-a@x.test',null), ('phq','q-b@x.test','{allocate}'), ('phq2','q-a@x.test',null), ('phq2','q-c@x.test',null), ('phq3','q-a@x.test',null);
insert into association_flags (association_id,key,enabled) values ('phq','playhq',true), ('phq2','playhq',true);
create function asked(aid text, what text, token text default null) returns text language plpgsql as $$      -- the hint of the refusal, or 'yes'
declare h text; begin perform ask_playhq(aid, what, token); return 'yes'; exception when others then get stacked diagnostics h = pg_exception_hint; return h; end $$;
set role authenticated; select as_user('q-b@x.test');
select expect('PHQ-3 a trial or active association may', asked('phq','games') = 'yes' and asked('phq','look') = 'yes');
select expect('PHQ-3 each refusal says which', asked('phq','connect') = 'playhq_permission' and asked('phq2','games') = 'playhq_permission' and asked('nope','games') = 'playhq_permission' and asked(null,'games') = 'playhq_permission');
select expect('PHQ-1 whether it is connected is for its admins', asked('phq','status') = 'yes' and asked('phq2','status') = 'playhq_permission');
select expect('PHQ-3 an unknown request is refused', asked('phq','everything') = 'playhq_unknown' and asked('phq',null) = 'playhq_unknown');
select as_user('q-a@x.test');
select expect('PHQ-3 no switch of its own and off for everyone: off', asked('phq3','games') = 'playhq_off' and asked('phq3','connect') = 'playhq_off' and asked('phq3','remove') = 'yes' and asked('phq3','status') = 'yes');
reset role; update feature_flags set enabled_by_default = true where key = 'playhq'; insert into association_flags values ('phq2','playhq',false) on conflict (association_id,key) do update set enabled = false; set role authenticated;
select expect('PHQ-3 on for everyone, and off where it was switched off', asked('phq3','look') = 'yes' and asked('phq2','look') = 'playhq_off');
reset role; update feature_flags set enabled_by_default = false where key = 'playhq'; update association_flags set enabled = true where association_id = 'phq2'; update associations set plan = 'suspended' where id = 'phq'; set role authenticated;
select expect('SUB-1 suspended: nothing is fetched or connected, and no update starts', asked('phq','games') = 'playhq_closed' and asked('phq','look') = 'playhq_closed' and asked('phq','connect') = 'playhq_closed' and asked('phq','turn','sync-one-1') = 'playhq_closed');
select expect('PHQ-2 ...but the connection can be removed, and an update ended', asked('phq','remove') = 'yes' and asked('phq','done','sync-one-1') = 'yes');
reset role; update associations set plan = 'active' where id = 'phq'; set role authenticated;

-- one update at a time for each association
select expect('PHQ-3 a turn is taken, and renewed', asked('phq','turn','sync-one-1') = 'yes' and asked('phq','turn','sync-one-1') = 'yes');
select expect('PHQ-3 a second tab waits', asked('phq','turn','sync-two-2') = 'playhq_running' and asked('phq','games','sync-two-2') = 'playhq_running' and asked('phq','games') = 'playhq_running');
select expect('PHQ-3 the one with the turn goes on', asked('phq','games','sync-one-1') = 'yes');
select expect('PHQ-3 another association is not held up', asked('phq2','turn','sync-two-2') = 'yes');
select as_user('q-b@x.test');
select expect('PHQ-3 another admin waits too, even with the same token', asked('phq','turn','sync-one-1') = 'playhq_running' and asked('phq','games','sync-one-1') = 'playhq_running');
select expect('PHQ-3 ...and cannot end it', asked('phq','done','sync-one-1') = 'yes' and asked('phq','turn','sync-b-1') = 'playhq_running');
select expect('PHQ-3 looking at the grades goes on meanwhile', asked('phq','look') = 'yes');
reset role; update playhq_turns set seen_at = now() - interval '4 minutes' where association_id = 'phq'; set role authenticated;
select expect('PHQ-3 one never finished lapses', asked('phq','turn','sync-b-1') = 'yes');
select expect('PHQ-3 a finished one makes room', asked('phq','done','sync-b-1') = 'yes');
select as_user('q-a@x.test');
select expect('PHQ-3 ...for anyone', asked('phq','turn','sync-one-1') = 'yes' and asked('phq','done','sync-one-1') = 'yes');
select expect('PHQ-3 a turn needs a real token', asked('phq','turn','') = 'playhq_unknown' and asked('phq','turn') = 'playhq_unknown' and asked('phq','turn',repeat('x',61)) = 'playhq_unknown');

-- how often: at the limit is let through, one more is not, and only there
reset role; delete from playhq_use; delete from playhq_turns; set role authenticated;
select expect('RC-7 as many in a few minutes as agreed', (select bool_and(asked('phq','games') = 'yes') from generate_series(1,12)));
select expect('RC-7 ...and not one more, whoever asks', asked('phq','games') = 'playhq_limit');
select as_user('q-b@x.test'); select expect('RC-7 ...whoever asks', asked('phq','games') = 'playhq_limit');
select as_user('q-a@x.test');
select expect('RC-7 other requests, and other associations, go on', asked('phq','look') = 'yes' and asked('phq2','games') = 'yes');
reset role; update playhq_use set since = now() - interval '11 minutes' where association_id = 'phq'; set role authenticated;
select expect('RC-7 a few minutes later it goes on', asked('phq','games') = 'yes');
reset role; update playhq_use set n = 99, lately = 1, since = now() where association_id = 'phq' and email = 'q-a@x.test' and kind = 'games'; set role authenticated;
select expect('RC-7 one person''s day: the last one', asked('phq','games') = 'yes');
select expect('RC-7 ...and no more', asked('phq','games') = 'playhq_limit');
select as_user('q-b@x.test'); select expect('RC-7 ...while another admin still may', asked('phq','games') = 'yes');
reset role; update playhq_use set n = 200, lately = 1 where association_id = 'phq' and email = '' and kind = 'games'; set role authenticated;
select expect('RC-7 the association''s day holds for all its admins', asked('phq','games') = 'playhq_limit');
reset role; update playhq_use set day = current_date - 1, since = now() - interval '1 hour' where association_id = 'phq'; set role authenticated;
select expect('RC-7 tomorrow it starts again', asked('phq','games') = 'yes');
reset role; select expect('RC-7 ...from one', (select n = 1 and lately = 1 from playhq_use where association_id = 'phq' and email = '' and kind = 'games'));
select expect('RC-7 a refusal is not counted', (select n from playhq_use where association_id = 'phq' and email = 'q-b@x.test' and kind = 'games') = 1);
delete from playhq_limits where kind = 'look'; set role authenticated;
select expect('RC-7 no limit agreed: refused', asked('phq','look') = 'playhq_limit');
reset role; insert into playhq_limits values ('look', 300, 600, 60, 10); set role authenticated;
select expect('RC-7 the counts, turns and limits cannot be read', rows_visible('select * from playhq_use') = 0 and rows_visible('select * from playhq_turns') = 0 and rows_visible('select * from playhq_limits') = 0);
select expect('PHQ-3 signed out, no question; the feature is not asked from the app', not has_function_privilege('anon','ask_playhq(text,text,text)','execute') and not has_function_privilege('authenticated','assoc_feature(text,text)','execute'));

-- an update of the fixtures never touches umpires (FIX-2, ALC-2)
reset role; select as_user('');
insert into people (email,name) values ('q-u@x.test','Uma'); insert into memberships (association_id,email,pid,active,approved) values ('phq','q-u@x.test','qu',true,true);
insert into rounds (association_id,id,published,start_date,end_date,data) values ('phq','k-1',false,'2099-01-05','2099-01-11','{}'), ('phq','k-2',false,'2099-01-12','2099-01-18','{}');
set role authenticated; select as_user('q-b@x.test');
select save_games('phq','k-1','[{"game":{"id":"kg","grade":"A","home_name":"H","slots":2,"extra":{"note":"mine","allocBy":{"name":"B"}}},"days":[{"day_no":1,"date":"2099-01-10","ground":"Old"}],"appts":[{"date":"2099-01-10","slot_index":0,"pid":"qu","name":"Uma"}]}]');
select expect('FIX-2 an update saves the new ground and teams', save_games('phq','k-1','[{"keep":true,"game":{"id":"kg","grade":"A","home_name":"New","slots":0,"extra":{"homeOrg":"O"}},"days":[{"day_no":1,"date":"2099-01-10","ground":"New oval"}]}]') = 1);
select expect('FIX-2 ...and the ground is there', (select g.home_name = 'New' and d.ground = 'New oval' from games g join game_days d on d.association_id = g.association_id and d.game_id = g.id where g.association_id = 'phq' and g.id = 'kg'));
select expect('ALC-2 the umpire on it stays, whatever the update thought', (select count(*) = 1 from appointments where association_id = 'phq' and game_id = 'kg' and pid = 'qu'));
select expect('ALC-2 ...and how many it needs, and its other details', (select slots = 2 and extra ->> 'note' = 'mine' and extra ->> 'homeOrg' = 'O' from games where association_id = 'phq' and id = 'kg'));
select expect('ALC-2 ...and who allocated it', (select alloc_by ->> 'name' = 'B' from game_notes where association_id = 'phq' and game_id = 'kg'));
select expect('FIX-2 a game new to a round starts with no one, as before', save_games('phq','k-2','[{"keep":true,"game":{"id":"kg","grade":"A","slots":1},"days":[{"day_no":1,"date":"2099-01-17"}]}]') = 1);
select expect('FIX-2 ...so a game moved to another week is allocated again', (select count(*) = 0 from appointments where association_id = 'phq' and game_id = 'kg'));
reset role; update associations set plan = 'suspended' where id = 'phq'; set role authenticated;
select denied('SUB-1 no update is saved in a suspended association', $$select save_games('phq','k-2','[{"keep":true,"game":{"id":"kg","home_name":"X"},"days":[]}]')$$);
reset role; drop function asked(text,text,text);

-- What the PlayHQ function does with the service key, as that role: it reads what Settings shows, and the key only through its function
reset role;
insert into playhq_links (association_id, secret_id, org_end, key_end, added_by) values ('phq', gen_random_uuid(), 'abcd', '1234', 'q-a@x.test');
set role service_role;
do $$ begin
  perform 1 from playhq_links where association_id = 'phq' and org_end = 'abcd' and key_end = '1234' and added_by is not null and added_at is not null;
  if not found then raise exception 'FAIL: the server cannot read the connection'; end if;
end $$;
reset role;
select expect('PHQ-1 the server reads what Settings shows of a connection', has_column_privilege('service_role','playhq_links','key_end','select') and has_column_privilege('service_role','playhq_links','org_end','select'));
select expect('PHQ-1 ...not where the key is, and writes it only through its functions', not has_column_privilege('service_role','playhq_links','secret_id','select') and not has_table_privilege('service_role','playhq_links','insert') and not has_table_privilege('service_role','playhq_links','update'));
select expect('PHQ-1 ...which are the server''s alone', has_function_privilege('service_role','playhq_link_get(text)','execute') and has_function_privilege('service_role','playhq_link_save(text,text,text,text)','execute') and has_function_privilege('service_role','playhq_link_remove(text)','execute') and not has_function_privilege('authenticated','playhq_link_get(text)','execute'));
delete from playhq_links where association_id = 'phq'; set role authenticated;

-- 0061: records of actions, Oxley Tech's own access, downloads, and a change history that holds only changes (AUD-1, AUD-2, EXP-2, PLT-2, standards AL)
reset role; select as_user('');
\i migrations/0061_audit_records.sql
\i migrations/0062_email_lists.sql
\i migrations/0086_subscriptions.sql
\i migrations/0087_closed_for_good.sql
\i migrations/0088_deleting_and_closing.sql
\i migrations/0089_terms_in_force.sql
\i migrations/0090_pull_out_while_unpaid.sql
\i migrations/0091_old_counts_stay_until_asked.sql
\i migrations/0092_deleted_stays_deleted.sql
\i migrations/0093_agree_again.sql
\i migrations/0094_no_waiting_time.sql
-- (run a second time: it can be, and 0054 above put its older record_download back)
insert into associations (id,name,plan,notify_email,config) values ('au','Audit','active','secret@x.test','{"about":"Private words","groups":[1],"reportForm":{"dueDays":2,"questions":["a"]}}'), ('au2','Audit two','active',null,'{}');
insert into officers (association_id,email,perms) values ('au','u-f@x.test',null), ('au','u-t@x.test','{meetings}'), ('au','u-m@x.test','{members}'), ('au2','u-f@x.test',null);
insert into platform_admins (email) values ('u-own@x.test');
insert into seasons (association_id,id) values ('au','s'); insert into grades (association_id,name) values ('au','A');
insert into people (email,name) values ('u-1@x.test','Una'), ('u-2@x.test','Ugo'); insert into memberships (association_id,email,pid,active,approved) values ('au','u-1@x.test','u1',true,true), ('au','u-2@x.test','u2',true,true);
insert into meetings (association_id,id,title,meeting_date,start_time,mode) values ('au','mt','Meet','2099-01-02','19:00','in_person');
insert into rounds (association_id,id,published,start_date,end_date,data) values ('au','r',false,'2099-01-05','2099-01-11','{}');
create function logged(what text) returns integer language sql security definer as $$ select count(*)::int from audit_log where association_id in ('au','au2') and action = what $$;      -- how many, without being able to read them
create function last_log() returns audit_log language sql security definer as $$ select * from audit_log order by id desc limit 1 $$;
create function told(sql text) returns text language plpgsql as $$ declare m text; begin execute sql; return 'yes'; exception when others then get stacked diagnostics m = message_text; return m; end $$;

-- who: a person by their sign-in, whatever is sent; without one, where it came from
select expect('AUD-2 a change in the SQL editor says so', (select actor from audit_log where association_id = 'au' and table_name = 'associations') in ('(SQL editor)', '(server)'));
set role authenticated; select as_user('u-f@x.test');
update memberships set suspended = true where association_id = 'au' and email = 'u-1@x.test';
select expect('AUD-2 who, which association, what and when are the database''s own', (select l.actor = 'u-f@x.test' and l.association_id = 'au' and l.table_name = 'memberships' and l.action = 'UPDATE' and l.row_key = 'u1' and l.at between now() - interval '1 minute' and now() from last_log() l));
select expect('AUD-2 only what changed is kept, before and after, with which row it is', (select (l.new_row ->> 'suspended')::boolean and l.old_row ? 'suspended' and l.new_row ->> 'email' = 'u-1@x.test' and not l.new_row ? 'approved' and not l.new_row ? 'updated_at' from last_log() l));
update associations set config = config || '{"reportForm":{"dueDays":5,"questions":["a"]}}' where id = 'au';
select expect('AUD-2 a setting inside the settings: only that one', (select l.new_row -> 'config' = '{"reportForm":{"dueDays":5,"questions":["a"]}}' and l.old_row #>> '{config,reportForm,dueDays}' = '2' and not l.new_row ? 'notify_email' from last_log() l));
create temp table was as select id from last_log(); update memberships set suspended = suspended where association_id = 'au' and email = 'u-1@x.test';
select expect('AUD-2 a save that changes nothing is not a change', (select l.id = was.id from last_log() l, was)); drop table was;
delete from officers where association_id = 'au' and email = 'u-m@x.test';
select expect('ADM-2 taking an admin off keeps what they could do', (select l.action = 'DELETE' and l.old_row ->> 'email' = 'u-m@x.test' and l.old_row -> 'perms' = '["members"]' from last_log() l));

-- a board saved again: nothing written; one umpire changed: that one
select save_games('au','r','[{"game":{"id":"g","slots":2,"home_name":"H"},"days":[{"day_no":1,"date":"2099-01-10","ground":"O"}],"appts":[{"date":"2099-01-10","slot_index":0,"pid":"u1","name":"Una"},{"date":"2099-01-10","slot_index":1,"pid":"u2"}]}]');
create temp table was as select id from last_log();
select save_games('au','r','[{"game":{"id":"g","slots":2,"home_name":"H"},"days":[{"day_no":1,"date":"2099-01-10","ground":"O"}],"appts":[{"date":"2099-01-10","slot_index":0,"pid":"u1","name":"Una"},{"date":"2099-01-10","slot_index":1,"pid":"u2"}]}]');
select expect('AUD-2 a board saved again writes nothing', (select l.id = was.id from last_log() l, was));
select save_games('au','r','[{"game":{"id":"g","slots":2,"home_name":"H"},"days":[{"day_no":1,"date":"2099-01-10","ground":"O"}],"appts":[{"date":"2099-01-10","slot_index":0,"pid":"u2","name":"Ugo"},{"date":"2099-01-10","slot_index":1,"pid":"u1"}]}]');
select expect('ALC-2 two umpires swap places', (select string_agg(pid, ',' order by slot_index) = 'u2,u1' and count(*) = 2 from appointments where association_id = 'au'));
select save_games('au','r','[{"game":{"id":"g","slots":2,"home_name":"H"},"days":[{"day_no":1,"date":"2099-01-10","ground":"New"},{"day_no":2,"date":"2099-01-11","ground":"O"}],"appts":[{"date":"2099-01-10","slot_index":1,"pid":"u1"}]}]');
select expect('ALC-2 ...one comes off, a ground changes and a day is added', (select count(*) = 1 from appointments where association_id = 'au') and (select string_agg(ground, ',' order by day_no) = 'New,O' from game_days where association_id = 'au'));
reset role; select expect('ALC-2 ...and only those are in the history', (select count(*) = 1 from audit_log where association_id = 'au' and table_name = 'appointments' and action = 'DELETE' and old_row ->> 'pid' = 'u2' and old_row ->> 'slot_index' = '0' and id > (select max(id) from audit_log where table_name = 'appointments' and action = 'INSERT' and association_id = 'au')));
drop table was; set role authenticated;

-- downloads: allowed is what is written, once for one press, and never what was in them
select record_export('au','attendance','mt',2,'csv','press-one-1'); select record_export('au','attendance','mt',2,'csv','press-one-1');
select expect('EXP-2 a download is written down once, however often the same press asks', logged('DOWNLOAD') = 1);
select record_export('au','attendance','mt',2,'csv','press-two-2'); select expect('EXP-2 ...another press is another download', logged('DOWNLOAD') = 2);
select expect('EXP-2 it says who, as what, which, how many and how', (select l.actor = 'u-f@x.test' and l.association_id = 'au' and l.table_name = 'meetings' and l.row_key = 'mt' and l.old_row is null and l.new_row = '{"outcome":"allowed","records":2,"format":"csv","token":"press-two-2","role":"Full Admin"}' from last_log() l));
select denied('EXP-2 not of a meeting of another association', $$select record_export('au2','attendance','mt',2,'csv')$$);
select denied('EXP-2 not a round that is not there', $$select record_export('au','allocations','nope',2,'pdf')$$);
select denied('EXP-2 an unknown list', $$select record_export('au','everything','x',2,'csv')$$);
select denied('EXP-2 a made-up number', $$select record_export('au','members','m',-1,'csv')$$);
select denied('EXP-2 an address does not get in', $$select record_export('au','members','una@x.test',1,'csv')$$);
select record_download('au','members 2026/27',4); select expect('EXP-2 the way the app did it until now is the same thing', (select l.action = 'DOWNLOAD' and l.table_name = 'memberships' and l.new_row ->> 'records' = '4' from last_log() l));
select record_export('au','members','members 2026/27',9,'email','press-mail-1'); select record_export('au','members','members 2026/27',9,'email','press-mail-1');
select expect('EXP-2 an email to a list: started, by whom and for how many, once, and nothing about who or what', logged('EMAIL') = 1 and (select l.actor = 'u-f@x.test' and l.association_id = 'au' and l.table_name = 'memberships' and l.new_row = '{"outcome":"started","records":9,"token":"press-mail-1","role":"Full Admin"}' from last_log() l));
select record_export('au','allocations','r',4,'copy'); select expect('EXP-2 addresses copied', (select l.action = 'COPY' and l.table_name = 'rounds' and l.row_key = 'r' and l.new_row ->> 'records' = '4' and l.new_row ->> 'outcome' = 'started' from last_log() l));
select denied('EXP-2 the addresses themselves do not get in', $$select record_export('au','reports','una@x.test',1,'email')$$); select denied('EXP-2 nor for another association''s round', $$select record_export('au2','allocations','r',4,'copy')$$);
select denied('EXP-2 there is no download of availability', $$select record_export('au','availability','all',4,'csv')$$); select denied('EXP-2 nor an email to who attended', $$select record_export('au','attendance','mt',4,'email')$$);
select as_user('u-t@x.test'); select denied('EXP-2 Meetings is not Members', $$select record_export('au','members','m',1,'csv')$$); select record_export('au','attendance','mt',1,'csv'); select expect('EXP-2 a limited admin''s role is written', (select l.new_row ->> 'role' = 'admin' and l.actor = 'u-t@x.test' from last_log() l));
select as_user('u-1@x.test'); select expect('EXP-2 a member, or a visitor''s try, leaves no record', told($$select record_export('au','attendance','mt',1,'csv')$$) like 'You don%' and logged('DOWNLOAD') = 4);

reset role; insert into audit_log (association_id, table_name, action, actor) select 'au', 'x', (array['DOWNLOAD', 'EMAIL', 'COPY'])[1 + i % 3], 'u-t@x.test' from generate_series(1, 199) i; set role authenticated; select as_user('u-t@x.test');
select denied('EXP-2 two hundred downloads in a day is the most', $$select record_export('au','attendance','mt',1,'csv')$$); reset role; delete from audit_log where association_id = 'au' and table_name = 'x'; set role authenticated;

-- Oxley Tech: nothing before saying why; then that association only, for an hour
select as_user('u-own@x.test');
select expect('PLT-2 signed in is not enough to read an association', rows_visible($$select 1 from associations where id = 'au'$$) = 0 and rows_visible($$select 1 from seasons where association_id = 'au'$$) = 0 and rows_visible($$select 1 from grades where association_id = 'au'$$) = 0
  and not exists (select 1 from own_associations('{au}') a where a::text like '%Private words%' or a::text like '%secret@%'));
select denied('PLT-2 not without a reason', $$select owner_access('au','support','')$$); select denied('PLT-2 ...or a kind that is not agreed', $$select owner_access('au','curious','Ticket 12')$$);
select denied('PLT-2 ...or with someone''s address in it', $$select owner_access('au','support','una@x.test asked')$$); select denied('PLT-2 ...or an association that is not there', $$select owner_access('nope','support','Ticket 12')$$);
select expect('PLT-2 none of which is written as access', logged('ACCESS') = 0);
select expect('PLT-2 with a reason it opens for an hour', owner_access('au','support','Ticket 12') between now() + interval '59 minutes' and now() + interval '61 minutes');
select expect('PLT-2 ...and is written down', (select l.actor = 'u-own@x.test' and l.association_id = 'au' and l.action = 'ACCESS' and l.new_row = '{"outcome":"opened","category":"support","reason":"Ticket 12","role":"platform owner"}' from last_log() l));
select expect('PLT-2 ...then the settings, dates and grades can be read', rows_visible($$select 1 from associations where id = 'au'$$) = 1 and rows_visible($$select 1 from seasons where association_id = 'au'$$) = 1 and exists (select 1 from own_associations('{au}') a where a::text like '%Private words%'));
select expect('PLT-2 ...of that association only, and never its members', rows_visible($$select 1 from associations where id = 'au2'$$) = 0 and rows_visible($$select 1 from memberships where association_id = 'au'$$) = 0);
select expect('PLT-2 the same reason again is the same visit', owner_access('au','support',' Ticket 12 ') between now() + interval '59 minutes' and now() + interval '61 minutes'); select expect('PLT-2 ...written once', logged('ACCESS') = 1);
select expect('PLT-2 another reason is another', owner_access('au','security','Ticket 13') is not null); select expect('PLT-2 ...written too', logged('ACCESS') = 2);
reset role; update audit_log set at = now() - interval '61 minutes' where association_id = 'au' and action = 'ACCESS'; set role authenticated;
select expect('PLT-2 after an hour it is closed again', rows_visible($$select 1 from associations where id = 'au'$$) = 0);
reset role; insert into platform_admins (email) values ('u-own2@x.test'); update audit_log set at = now() where association_id = 'au' and action = 'ACCESS'; set role authenticated; select as_user('u-own2@x.test');
select expect('PLT-2 what one of us opened, another has not', rows_visible($$select 1 from associations where id = 'au'$$) = 0); select as_user('u-own@x.test');
reset role; delete from platform_admins where email like 'u-own%'; update audit_log set at = now() where association_id = 'au' and action = 'ACCESS'; set role authenticated;
select expect('PLT-2 a record alone opens nothing', rows_visible($$select 1 from associations where id = 'au'$$) = 0 and not owner_reads('au'));
select as_user('u-f@x.test'); select denied('PLT-2 a Full Admin cannot say they are Oxley Tech', $$select owner_access('au','support','Ticket 12')$$);
reset role; select expect('PLT-1 who the platform owner is, is in the history', exists (select 1 from audit_log where table_name = 'platform_admins' and action = 'DELETE' and old_row ->> 'email' = 'u-own@x.test'));
select platform_set_flag('au','player_umpire',true); select expect('ASC-5 so is a feature switched on', exists (select 1 from audit_log where table_name = 'association_flags' and association_id = 'au' and row_key = 'player_umpire' and new_row ->> 'enabled' = 'true'));
select set_config('request.jwt.claims', '', false); set application_name = 'supabase/dashboard-query-editor';
select owner_access('au','support','By hand'); select expect('PLT-2 the SQL editor writes its own down, as itself', (select l.actor = '(SQL editor)' and l.action = 'ACCESS' and l.new_row ->> 'reason' = 'By hand' from last_log() l));
reset application_name; select set_config('request.jwt.claims', '{"role":"service_role"}', false); select denied('PLT-2 the server''s own functions do not', $$select owner_access('au','support','By hand 2')$$);

-- imports and updates: one line when they end, counted by the database
set role authenticated; select as_user('u-f@x.test');
select import_turn('au','members','imp-one-1'); update memberships set suspended = false where association_id = 'au' and email = 'u-1@x.test'; update memberships set deactivated = true where association_id = 'au' and email = 'u-1@x.test'; update memberships set deactivated = true where association_id = 'au' and email = 'u-2@x.test';
select import_turn('au','members','imp-one-1'); select expect('EXP-1 nothing is said while an import runs', logged('IMPORT') = 0);
select import_turn('au','members','imp-one-1',true,'stopped');
select expect('EXP-1 an import that ends is written down, its people counted once each', (select l.actor = 'u-f@x.test' and l.table_name = 'members' and l.association_id = 'au' and l.new_row ->> 'outcome' = 'stopped' and l.new_row ->> 'records' = '2' and l.new_row ? 'started' from last_log() l));
select import_turn('au','members','imp-one-1',true,'finished'); select expect('EXP-1 ending it again says nothing more', logged('IMPORT') = 1);
select import_turn('au','availability','imp-two-2'); select import_turn('au','availability','imp-two-2',true,'made up'); select expect('EXP-1 availability is not copied to the history, so not counted; an unknown ending is a plain one', (select l.new_row ->> 'outcome' = 'finished' and not l.new_row ? 'records' from last_log() l));
select import_turn('au','fixtures','imp-lost'); reset role; update import_turns set seen_at = now() - interval '4 minutes', started_at = now() - interval '9 minutes' where token = 'imp-lost'; set role authenticated;
select import_turn('au2','members','imp-next'); select expect('EXP-1 one never ended is written as not finished, where it was', (select l.association_id = 'au' and l.table_name = 'fixtures' and l.new_row ->> 'outcome' = 'not finished' from last_log() l)); select import_turn('au2','members','imp-next',true);
reset role; update association_flags set enabled = true where association_id = 'au'; insert into association_flags values ('au','playhq',true); set role authenticated;
select ask_playhq('au','turn','sync-aa-1'); select ask_playhq('au','done','sync-aa-1'); select expect('PHQ-3 an update that found nothing new is not written', logged('SYNC') = 0);
select ask_playhq('au','turn','sync-aa-2'); reset role; update playhq_turns set started_at = now() - interval '1 minute' where association_id = 'au'; set role authenticated;
select save_games('au','r','[{"game":{"id":"g9","slots":0},"days":[{"day_no":1,"date":"2099-01-10"}]}]'); select ask_playhq('au','failed','sync-aa-2');
select expect('PHQ-3 one that failed is, with how many games it had saved', (select l.action = 'SYNC' and l.new_row ->> 'outcome' = 'failed' and (l.new_row ->> 'records')::int >= 1 from last_log() l));

-- who connected PlayHQ, without the key
reset role; insert into playhq_links (association_id, secret_id, org_end, key_end, added_by) values ('au', gen_random_uuid(), 'abcd', 'wxyz', 'u-f@x.test');
select expect('PHQ-1 who connected it is written down, and nothing of the key', (select l.action = 'CONNECT' and l.actor = 'u-f@x.test' and l.new_row ->> 'outcome' = 'connected' and l::text not like '%wxyz%' and l::text not like '%abcd%' from last_log() l));
set role authenticated; select ask_playhq('au','remove'); select expect('PHQ-2 so is who asked to remove it', (select l.action = 'DISCONNECT' and l.actor = 'u-f@x.test' and l.new_row ->> 'outcome' = 'asked' from last_log() l));
reset role; delete from playhq_links where association_id = 'au';

-- what may not get in, the time it is kept, and what happens when it can't be written
select expect('AL-3 a record takes no address, no other field and nothing long', told($$select note_action('au','DOWNLOAD','x','x','{"names":"Una"}')$$) like 'That can%' and told($$select note_action('au','DOWNLOAD','x','x','{"reason":"una@x.test"}')$$) like 'That can%'
  and told($$select note_action('au','DOWNLOAD','x','x',jsonb_build_object('reason', repeat('x', 700)))$$) like 'That can%' and told($$select note_action('au','LOOKED','x','x')$$) like 'Unknown%');
insert into audit_log (at, table_name, action, actor) values (now() - interval '399 days', 'keep', 'X', 'x'), (now() - interval '401 days', 'go', 'X', 'x');
insert into import_turns (association_id,email,kind,token,started_at,seen_at) values ('au','u-t@x.test','members','night-one', now() - interval '3 hours', now() - interval '2 hours');
select expect('AL-5 the nightly trim takes what is over 400 days', trim_audit_log(400) = 1); select expect('AL-5 ...and leaves what is not', exists (select 1 from audit_log where table_name = 'keep') and not exists (select 1 from audit_log where table_name = 'go'));
select expect('AL-5 ...and writes down an import that was left', (select l.new_row ->> 'outcome' = 'not finished' and l.actor = 'u-t@x.test' from last_log() l) and not exists (select 1 from import_turns where token = 'night-one'));
select expect('AL-5 never less than a week', told('select trim_audit_log(6)') like 'Keep%' and told('select trim_audit_log(null)') like 'Keep%');
alter table audit_log add constraint broken check (association_id is distinct from 'au') not valid; set role authenticated; select as_user('u-f@x.test');
select denied('AL-2 a change that can''t be written down is not made', $$update memberships set suspended = true where association_id = 'au' and email = 'u-2@x.test'$$); select denied('EXP-2 ...nor a download allowed', $$select record_export('au','attendance','mt',2,'csv')$$);
reset role; select expect('AL-2 ...so nothing changed', (select not coalesce(suspended, false) from memberships where association_id = 'au' and email = 'u-2@x.test')); alter table audit_log drop constraint broken;
delete from audit_log where table_name = 'keep'; drop function logged(text); drop function last_log(); drop function told(text); set role authenticated;

-- ===== Minutes, and what someone who left still sees (0069) =====
reset role; select as_user('');
insert into associations (id, name, config) values ('mn','Minutes','{}');
insert into people (email, name) values ('mn-f@x.test','Fay Full'), ('mn-a@x.test','Al Able'), ('mn-b@x.test','Bo Best'), ('mn-c@x.test','Cy Cole'), ('mn-n@x.test','Ny New');
insert into officers (association_id, email, perms) values ('mn','mn-f@x.test',null), ('mn','mn-t@x.test','{meetings}');
insert into memberships (association_id, email, pid, active, approved) select 'mn', 'mn-' || x || '@x.test', 'mn' || x, true, true from unnest('{a,b,c,n}'::text[]) x;
create function said(sql text) returns text language plpgsql as $$ declare m text; begin execute sql; return 'yes'; exception when others then get stacked diagnostics m = message_text; return m; end $$;
create function seen_by(who text) returns text language plpgsql as $$ declare r text; begin perform as_user(who); select string_agg(x ->> 'id', ',' order by x ->> 'id') into r from jsonb_array_elements(my_association('mn') -> 'meetings') x; return r; end $$;
create function past(who text) returns text language plpgsql as $$ declare r text; begin perform as_user(who); select p.how || ':' || coalesce((p.until = assoc_today('mn'))::text, '-') into r from my_past_associations() p where p.association_id = 'mn'; return r; end $$;
grant execute on function seen_by(text), past(text), said(text) to authenticated;
-- one yesterday, one held the last day of the year before, one far off; the year in progress is put past any doubt by the dates it gives
select as_user('mn-f@x.test'); update associations set config = jsonb_build_object('membership', jsonb_build_object('yearStart', to_char(current_date - 45, 'FMMM'))) where id = 'mn'; select as_user('');
set session_replication_role = replica;
insert into meetings (association_id, id, title, meeting_date, start_time, mode, venue, agenda) values
  ('mn','yest','Yesterday',assoc_today('mn') - 1,'18:00','in_person','Rooms','1. Finals'), ('mn','next','Next',assoc_today('mn') + 20,'18:00','in_person','Rooms',null), ('mn','prev','Last year',assoc_today('mn') - 370,'18:00','in_person','Rooms',null);
insert into membership_years (association_id, year, email, pid, type_name) values ('mn', membership_year_at((select config from associations where id = 'mn'), assoc_today('mn') - 370), 'mn-a@x.test', 'mna', 'Member');
insert into meeting_attendance (association_id, meeting_id, email, reply, attended, officer_status) values ('mn','yest','mn-a@x.test',null,'in_person',null), ('mn','yest','mn-b@x.test','apology',null,null), ('mn','yest','mn-c@x.test',null,'online','absent'), ('mn','yest','mn-n@x.test','in_person',null,null);
set session_replication_role = origin;
set role authenticated;
select expect('MTG-2 a member sees what was held in their own years, and nothing to come', seen_by('mn-a@x.test') = 'prev,yest' and seen_by('mn-b@x.test') = 'yest');
select as_user('mn-b@x.test'); select expect('MTG-2 ...nor in the table itself', not exists (select 1 from meetings where id = 'prev') and exists (select 1 from meetings where id = 'yest'));
select expect('MTG-8 no names and no minutes before they are published', my_meeting('mn','yest') ->> 'agenda' = '1. Finals' and not my_meeting('mn','yest') ?| '{minutes,attended}');
select as_user('mn-f@x.test');
select expect('MTG-7 not before the meeting', said($$select save_minutes('mn','next','[{"title":"A","text":"b"}]',false,0)$$) like 'Minutes can be written once%');
select expect('MTG-7 saved for review, with the name of who saved them', (select r ->> 'saved_by' = 'Fay Full' and r ->> 'version' = '1' and r ->> 'published_at' is null from save_minutes('mn','yest','[{"title":"Finals","text":""}]',false,0) r));
select expect('MTG-7 nothing written: not published', said($$select save_minutes('mn','yest','[{"title":"Finals","text":" "}]',true,1)$$) like 'Write something%');
select expect('MTG-7 odd or oversized items are refused', said($$select save_minutes('mn','yest','{}',false,1)$$) like 'Minutes need between%' and said($$select save_minutes('mn','yest','[]',false,1)$$) like 'Minutes need between%'
  and said($$select save_minutes('mn','yest',null,false,1)$$) like 'Minutes need between%' and said($$select save_minutes('mn','yest','[7]',false,1)$$) like 'Each item%' and said($$select save_minutes('mn','yest','[{"title":"a","text":7}]',false,1)$$) like 'Each item%'
  and said($$select save_minutes('mn','yest','[{"title":" ","text":"x"}]',false,1)$$) like 'Each item%' and said($$select save_minutes('mn','yest','[{"title":"a","text":"x","by":"me"}]',false,1)$$) like 'Each item%'
  and said($$select save_minutes('mn','yest',jsonb_build_array(jsonb_build_object('title','a','text',repeat('x',5001))),false,1)$$) like 'Each item%' and said($$select save_minutes('mn','yest',(select jsonb_agg(jsonb_build_object('title','a','text','x')) from generate_series(1,61)),false,1)$$) like 'Minutes need between%');
select as_user('mn-t@x.test'); select expect('MTG-7 another admin publishes them; one without a name is An admin', (select r ->> 'saved_by' = 'An admin' and r ->> 'published_at' is not null from save_minutes('mn','yest','[{"title":"Finals","text":"On 1 March"}]',true,1) r));
select as_user('mn-f@x.test'); select expect('MTG-7 a save over someone else''s is refused, and says whose', said($$select save_minutes('mn','yest','[{"title":"Finals","text":"Mine"}]',false,1)$$) like 'An admin saved these minutes%');
select expect('MTG-7 corrected, they stay published', (select r ->> 'published_at' is not null and r ->> 'version' = '3' from save_minutes('mn','yest','[{"title":"Finals","text":"On 2 March"}]',false,2) r));
select as_user('mn-b@x.test'); select expect('MTG-8 a member reads them, with who came and who apologised, by name', my_meeting('mn','yest') -> 'minutes' = '[{"title":"Finals","text":"On 2 March"}]' and my_meeting('mn','yest') -> 'attended' = '["Al Able"]' and my_meeting('mn','yest') -> 'apologies' = '["Bo Best"]');
select expect('MTG-8 no address anywhere in it', my_meeting('mn','yest')::text || my_association('mn')::text not like '%@%');
reset role; select expect('MTG-7 each save is in the history, without what they say', (select count(*) = 3 and bool_and(l.new_row::text not like '%March%') from audit_log l where l.table_name = 'meeting_minutes' and l.association_id = 'mn'));
set role authenticated; select as_user('mn-a@x.test'); select leave_association('mn');
select expect('MEM-15 someone who left: the day, and what was held until then', past('mn-a@x.test') = 'left:true' and seen_by('mn-a@x.test') = 'prev,yest');
select as_user('mn-f@x.test'); update memberships set suspended = true where association_id = 'mn' and email = 'mn-b@x.test'; delete from memberships where association_id = 'mn' and email = 'mn-c@x.test';
select expect('MEM-15 suspended, and taken off the list', past('mn-b@x.test') = 'suspended:-' and past('mn-c@x.test') = 'removed:true' and past('mn-n@x.test') is null);
reset role; select as_user(''); insert into meetings (association_id, id, title, meeting_date, start_time, mode, venue) values ('mn','soon','Soon',assoc_today('mn') + 1,'18:00','in_person','Rooms');
insert into meeting_minutes (association_id, meeting_id, items, saved_by, published_at) values ('mn','soon','[{"title":"A","text":"b"}]','x',now());      -- published, so only the dates decide
set role authenticated;
select expect('MTG-2 held after the day it stopped: not theirs', seen_by('mn-a@x.test') = 'prev,yest' and seen_by('mn-b@x.test') = 'yest' and seen_by('mn-c@x.test') = 'yest' and seen_by('mn-n@x.test') = 'soon,yest');
select as_user('mn-b@x.test'); select expect('MTG-8 ...nor opened by its id', my_meeting('mn','soon') is null and my_meeting('mn','yest') ? 'minutes');
select expect('MTG-3 what they still read, they can no longer answer', not exists (select 1 from meetings where association_id = 'mn') and not meeting_visible('mn','yest'));
select as_user('mn-f@x.test'); update memberships set suspended = false where association_id = 'mn' and email = 'mn-b@x.test';
select expect('MEM-15 a suspension lifted: all of it again, and not a past association', past('mn-b@x.test') is null and seen_by('mn-b@x.test') = 'soon,yest');
reset role; select as_user(''); delete from people where email = 'mn-a@x.test'; select expect('MEM-15 deleting a person still works, and takes these with it', not exists (select 1 from membership_ends where email = 'mn-a@x.test'));
select as_user('mn-f@x.test'); update associations set config = jsonb_build_object('membership', jsonb_build_object('yearStart', to_char(current_date + 40, 'FMMM'))) where id = 'mn';
set role authenticated; select expect('MTG-2 the year''s start is moved: what they may see stays', seen_by('mn-c@x.test') = 'yest');
reset role; select as_user(''); select drop_associations('mn');
select expect('MTG-7 deleting an association takes them all', not exists (select 1 from membership_ends where association_id = 'mn') and not exists (select 1 from meeting_minutes where association_id = 'mn'));
drop function said(text); drop function seen_by(text); drop function past(text); set role authenticated;

-- ----- the telemetry (0071): what is kept, what never is, and what stays when the raw records go -----
reset role; select as_user('');
insert into auth.users (id, email, last_sign_in_at) values ('00000000-0000-4000-8000-0000000000a1', 'tl-a@x.test', now()), ('00000000-0000-4000-8000-0000000000a2', 'tl-b@x.test', now());
set timezone = 'Australia/Sydney';             -- the usage counts Sydney's days: current_date below is that day, wherever this runs
insert into associations (id, name, plan, config) values ('tl', 'Tele', 'active', '{"timezone":"Australia/Perth"}'), ('tl2', 'Other', 'active', '{}');
insert into people (email, name) values ('tl-a@x.test', 'A'), ('tl-b@x.test', 'B'); insert into officers (association_id, email) values ('tl', 'tl-a@x.test');
insert into memberships (association_id, email, pid, active, approved) values ('tl', 'tl-a@x.test', 'tl1', true, true), ('tl', 'tl-b@x.test', 'tl2', true, true); insert into platform_admins values ('tl-own@x.test');
create function tl(e text, n int) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('email', e, 'sub', '00000000-0000-4000-8000-0000000000a' || n)::text, false) $$;
create function tid(n int) returns text language sql immutable as $$ select '00000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
create function visit(n int, more jsonb default '{}') returns jsonb language sql as $$ select '{"schema":1,"env":"staging","version":"abcdef1","form":"phone","mode":"installed","os":"iOS","osMajor":19,"browser":"Safari","browserMajor":19,"size":"xs","orientation":"portrait"}'::jsonb || jsonb_build_object('id', tid(n)) || more $$;
create function kept(what text) returns bigint language plpgsql security definer as $$ declare n bigint; begin execute 'select count(*) from ' || what into n; return n; end $$;
set role authenticated; select tl('tl-a@x.test', 1);
select expect('USE-2 nothing is kept while the switches are off, as they are to begin with', log_usage(visit(1), jsonb_build_array(jsonb_build_object('id', tid(2), 'name', 'app_open'))) = '{"errors":false,"usage":false}' and kept('usage_sessions') = 0);
reset role; update feature_flags set enabled_by_default = true where key = 'telemetry_errors'; set role authenticated;
select log_usage(visit(1), jsonb_build_array(jsonb_build_object('id', tid(2), 'name', 'app_open'), jsonb_build_object('id', tid(3), 'name', 'operation_failed', 'op', 'saveMeeting', 'result', 'nothing'), jsonb_build_object('id', tid(4), 'fault', 'caught', 'error', 'TypeError')));
select expect('USE-2 with only errors on, a screen is not kept, a failed save and a fault are', kept('usage_events') = 1 and kept('error_samples') = 1);
reset role; update feature_flags set enabled_by_default = true where key like 'telemetry%'; set role authenticated;
select log_usage(visit(1), jsonb_build_array(jsonb_build_object('id', tid(5), 'name', 'round_published', 'aid', 'tl', 'opId', tid(99)), jsonb_build_object('id', tid(6), 'name', 'screen_viewed', 'screen', 'board', 'aid', 'tl2', 'ago', 90), jsonb_build_object('id', tid(7), 'name', 'made_up_name'), jsonb_build_object('id', tid(5), 'name', 'round_published', 'aid', 'tl')));
select log_usage(visit(1), jsonb_build_array(jsonb_build_object('id', tid(5), 'name', 'round_published', 'aid', 'tl')));
select expect('USE-2 the same record sent again, in one request or the next, is kept once', kept(format('usage_events where id = %L', tid(5))) = 1);
select expect('USE-2 a name that is not on the list is left out, and counted', kept('usage_events where name = ''made_up_name''') = 0 and kept('usage_sessions where dropped = 2') = 1);
select expect('USE-2 the role is the database''s own answer; an association they are not in is not kept', kept('usage_events where association_id = ''tl'' and role = ''both''') = 1 and kept('usage_events where association_id = ''tl2''') = 0);
select expect('USE-2 the time is the database''s, less how long the app held it', kept('usage_events where screen = ''board'' and at between now() - interval ''95 seconds'' and now() - interval ''85 seconds''') = 1);
-- Everything a browser could be made to send, in every field.
select log_usage(visit(1, '{"version":"jo@x.test","os":"Jo Citizen","dropped":-5}'), (select jsonb_agg(jsonb_build_object('id', tid(100 + z.i::int), z.k, z.v) || (select jsonb_object_agg(f, z.bad) from unnest('{aid,screen,result,op,opId,ms,ago,error,code,place,stack,message,email}'::text[]) f)) from (select row_number() over () as i, * from (values ('name', 'app_open'), ('fault', 'caught')) k(k, v), (values ('jo@x.test'), ('Jo Citizen 0400 000 000'), ('https://x/?token=secret'), ('<b>x</b>'), ('views.js:1:1 f' || chr(10) || 'TypeError: Jo'), ('{"a":1}')) b(bad)) z));
select expect('USE-2 no name, address, link, message or stray text gets into any column', kept('usage_events e where e::text ~* ''jo@|citizen|secret|<b>|0400|https|: jo''') + kept('error_samples e where e::text ~* ''jo@|citizen|secret|<b>|0400|https|: jo''') + kept('error_groups e where e::text ~* ''jo@|citizen|secret|<b>|0400|https|: jo''') + kept('usage_sessions e where e::text ~* ''jo@|citizen|secret''') = 0);
select expect('USE-2 ...though the records themselves are there', kept(format('usage_events where id = %L', tid(101))) = 1);
select denied('USE-2 more than 50 records at once', $$select log_usage(visit(1), (select jsonb_agg('{}'::jsonb) from generate_series(1, 51)))$$);
select denied('USE-2 nor without a visit of a proper kind', $$select log_usage('{"id":"x"}', '[]')$$);
-- Grouping: the same fault in two versions is one group; the 21st of a day is counted, not kept.
select tl('tl-b@x.test', 2);
do $$ begin for i in 1..25 loop perform log_usage(visit(20, '{"version":"1111111"}'), jsonb_build_array(jsonb_build_object('id', tid(1000 + i), 'fault', 'save', 'severity', 'error', 'error', 'TypeError', 'op', 'saveMeeting', 'place', 'views-meetings.js:save', 'times', 4, 'stack', 'views-meetings.js:' || i || ':2 save'))); end loop; end $$;
select log_usage(visit(21, '{"version":"2222222"}'), jsonb_build_array(jsonb_build_object('id', tid(2000), 'fault', 'save', 'severity', 'error', 'error', 'TypeError', 'op', 'saveMeeting', 'place', 'views-meetings.js:save')));
select expect('USE-3 one fault is one group: how often, since when and in which versions', kept('error_groups where op = ''saveMeeting'' and times = 101 and first_version = ''1111111'' and last_version = ''2222222'' and versions = ''{2222222,1111111}''') = 1 and kept('error_samples where stack like ''views-meetings%''') = 20);
select log_usage(visit(21, '{"version":"3333333"}'), jsonb_build_array(jsonb_build_object('id', tid(2001), 'fault', 'save', 'severity', 'error', 'error', 'TypeError', 'op', 'saveReport', 'place', 'views-reports.js:save')));
select expect('USE-3 a fault after a release, in a visit from before it, is the new version''s (0074)', kept('error_groups where op = ''saveReport'' and first_version = ''3333333''') = 1 and kept('error_samples where id = ''' || tid(2001) || ''' and version = ''3333333''') = 1);
-- 3,000 records or 60 visits a day: then quiet, with no error for the person.
reset role; update usage_sessions set events = 2999 where id = tid(20)::uuid; set role authenticated;
select expect('USE-2 past the day''s limit it is told to stop, without an error', log_usage(visit(21), '[]') = '{"errors":false,"usage":false}');
reset role; update usage_sessions set events = 1 where who = '00000000-0000-4000-8000-0000000000a2'; insert into usage_sessions (id, who, schema, env) select gen_random_uuid(), '00000000-0000-4000-8000-0000000000a2', 1, 'staging' from generate_series(1, 60); set role authenticated;
select expect('USE-2 nor more than 60 visits a day', log_usage(visit(22), '[]') = '{"errors":false,"usage":false}' and kept(format('usage_sessions where id = %L', tid(22))) = 0);

-- A report: its reference, sent twice, and what is attached.
select tl('tl-a@x.test', 1);
create temp table refs as select send_feedback('bug', 'It went blank', 'A', 'tl', 'Board', 'iPhone', 'abcdef1', tid(50)::uuid, '{"v":1,"os":"iOS","screen":"board","secret":"jo@x.test","trail":[{"ago":3,"what":"save","name":"saveMeeting","result":"nothing","message":"Jo Citizen"},{"what":"screen","name":"jo@x.test"},"x"]}', tid(1)::uuid) as ref;
select expect('FBK-1 a report gets a reference nobody can guess', (select ref ~ '^SU-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$' from refs));
select expect('FBK-1 the same press again is the same report', (select ref = send_feedback('bug', 'It went blank', press => tid(50)::uuid) from refs) and kept('feedback where message = ''It went blank''') = 1);
select expect('FBK-1 the sender is their sign-in, and an association they are not in is left off', send_feedback('idea', 'Something else', aid => 'tl2') is not null and kept('feedback where message = ''Something else'' and email = ''tl-a@x.test'' and association_id is null') = 1);
select expect('FBK-3 the details are built again from what is allowed', kept('feedback_diagnostics where data::text ~* ''jo@|citizen|secret|message''') = 0 and kept('feedback_diagnostics where data #>> ''{trail,0,name}'' = ''saveMeeting'' and session_id is not null') = 1);
select expect('FBK-1 details that make no sense never stop a report', send_feedback('bug', 'Odd details', diagnostics => '["x"]') is not null and send_feedback('bug', 'Odd details 2', diagnostics => jsonb_build_object('trail', (select jsonb_agg('{"what":"screen","name":"board","ago":1}'::jsonb) from generate_series(1, 5000)))) is not null);
reset role; update feature_flags set enabled_by_default = false where key = 'telemetry_diagnostics'; set role authenticated;
select expect('FBK-1 reports work with that switch off, and no details are kept', send_feedback('bug', 'Switched off', diagnostics => '{"v":1}') is not null and kept('feedback_diagnostics d join feedback f on f.id = d.feedback_id where f.message = ''Switched off''') = 0);
select denied('FBK-3 a member opens no details, their own report''s neither', format('select support_report(%L, ''why'')', (select ref from refs)));
select tl('tl-own@x.test', 3);
select expect('FBK-3 the owner sees that report''s visit and its faults, once it is written down', (select r -> 'details' ->> 'os' = 'iOS' and jsonb_array_length(r -> 'faults') > 0 and r::text not like '%views-meetings%' from (select support_report((select ref from refs), 'Ticket 7') as r) q));
select expect('FBK-3 ...and it is written down', kept('audit_log where action = ''ACCESS'' and association_id = ''tl'' and new_row ->> ''reason'' = ''Ticket 7''') = 1);
select denied('FBK-3 a reference that is not one', $$select support_report('SU-0000-0000-0000', 'Ticket 7')$$);

-- The night: people counted once, associations in their own day, nobody small picked out, and raw records gone only when added up.
reset role; select as_user(''); delete from usage_events; delete from error_samples; delete from usage_sessions;
create temp table yday as select (now() at time zone 'Australia/Sydney')::date - 1 as d;
insert into usage_sessions (id, who, schema, env, form, mode, internal) select tid(300 + i)::uuid, tid(case when i <= 2 then 1 else i end)::uuid, 1, 'staging', case when i = 2 then 'desktop' else 'phone' end, 'installed', i = 9 from generate_series(1, 9) i;
insert into usage_events (id, at, session_id, name, screen, association_id, role, ms) select gen_random_uuid(), (select d from yday)::timestamp at time zone 'Australia/Sydney' + interval '12 hours' + i * interval '1 minute' + k * interval '10 seconds', tid(300 + i)::uuid, 'screen_viewed', case k when 1 then 'allocate' else 'board' end, 'tl', 'admin', k * 100 from generate_series(1, 9) i, generate_series(1, 2) k;
insert into usage_events (id, at, session_id, name, association_id, role) select gen_random_uuid(), (select d from yday)::timestamp at time zone 'Australia/Sydney' + interval '13 hours' + n * interval '30 seconds', tid(301)::uuid, case n when 1 then 'board_started' else 'round_published' end, 'tl', 'admin' from generate_series(1, 2) n;
insert into usage_events (id, at, session_id, name, association_id) select gen_random_uuid(), (select d from yday)::timestamp at time zone 'Australia/Sydney' + interval '1 hour', tid(303)::uuid, 'screen_viewed', 'tl';      -- still the day before in Perth
insert into usage_events (id, at, session_id, name) values (gen_random_uuid(), now() - interval '40 days', tid(301)::uuid, 'app_open'); update usage_sessions set last_at = now() - interval '40 days' where id = tid(308)::uuid;
create function metric(m text, x text default '', a text default '') returns numeric language sql as $$ select (data #>> array[m, x])::numeric from usage_sums where span = 'day' and env = 'staging' and association_id = a and start = (select d from yday) $$;
insert into auth.users (id, email) select distinct who, 'night-' || who || '@x.test' from usage_sessions on conflict do nothing;
insert into events (name) values ('app_open'); create temp table before_night as select (select count(*) from events) as e, (select count(*) from rounds) as r;
select tidy_usage(); create temp table first_night as select association_id, span, env, start, data from usage_sums union all select association_id, 'people ' || who, env, month, to_jsonb(p) from usage_people p union all select association_id, 'feature ' || who || name, env, month, to_jsonb(p) from usage_features p; select tidy_usage();
select expect('USE-3 one person on two devices is one person; an internal visit is nobody', metric('people') = 7 and metric('visits') = 8 and metric('people_by_form', 'phone') = 7 and metric('people_by_form', 'desktop') = 1);
select expect('USE-3 how people move, and what they finish of what they start', metric('moves', 'allocate > board') = 8 and metric('first_screen', 'allocate') = 8 and metric('flow_started', 'board') = 1 and metric('flow_finished', 'board') = 1 and metric('flow_seconds', 'board') = 30);
select expect('USE-3 an association''s day is its own', exists (select 1 from usage_sums where span = 'day' and association_id = 'tl' and start = (select d - 1 from yday)) and not exists (select 1 from usage_sums where span = 'day' and association_id = '' and start = (select d - 1 from yday)));
select expect('USE-3 done twice, the totals are the same', not exists ((select * from first_night except all select * from (select association_id, span, env, start, data from usage_sums union all select association_id, 'people ' || who, env, month, to_jsonb(p) from usage_people p union all select association_id, 'feature ' || who || name, env, month, to_jsonb(p) from usage_features p) n)) and (select count(*) from first_night) = (select count(*) from usage_sums) + (select count(*) from usage_people) + (select count(*) from usage_features));
select expect('USE-3 a raw day goes after 30 days, once added up; yesterday stays', not exists (select 1 from usage_events where at < now() - interval '32 days') and exists (select 1 from usage_events where at > now() - interval '3 days') and exists (select 1 from usage_metrics where metric = 'job_added_up' and value = 1 and day < current_date - 35) and (select sum(value) >= 1 from usage_metrics where metric = 'job_removed' and dim = 'events'));
select expect('USE-3 how long screens take is added up too (0073: a digit in the name once stopped the whole night)', metric('ms_p50', 'screen_viewed allocate') = 100 and metric('ms_p95', 'screen_viewed board') = 200);
select expect('USE-3 the night touches no count from before, and nothing of an association', (select (select count(*) from events) = e and (select count(*) from rounds) = r from before_night));
select expect('USE-3 who used what in the month stays, for coming back to it', (select times = 1 and days = 1 and admin from usage_features where association_id = 'tl' and name = 'round_published') and (select (data #>> '{members,""}')::int = 2 from usage_sums where association_id = 'tl' and span = 'records'));
set role authenticated; select tl('tl-own@x.test', 3);
create temp table seen_day as select * from usage_totals(((now() at time zone 'Australia/Sydney')::date - 1), ((now() at time zone 'Australia/Sydney')::date - 1), '', 'day', 'staging');
select expect('USE-3 fewer than 5 people are not given as a number, nor what would give them away', (select bool_and(few and value is null) from seen_day where metric = 'people_by_form') and (select value = 7 and not few from seen_day where metric = 'people'));
reset role; update usage_sums set data = jsonb_set(data, '{people,""}', '1') where span = 'day' and association_id = '' and start = (select d from yday); set role authenticated;
select expect('USE-3 a day with almost nobody says nothing at all', (select bool_and(few) and count(*) > 5 from usage_totals(((now() at time zone 'Australia/Sydney')::date - 1), ((now() at time zone 'Australia/Sydney')::date - 1), '', 'day', 'staging')));
select denied('USE-3 not more than three years at a time', $$select * from usage_totals('2000-01-01', '2026-01-01')$$);
-- A day that can't be added up: the rest of the night goes on, it is tried again, and what is raw still goes.
reset role; select as_user(''); alter table usage_sums add constraint broken check (not data ? 'views') not valid; delete from usage_metrics where metric like 'job_%';
insert into usage_events (id, at, session_id, name, screen) select gen_random_uuid(), now() - n * interval '1 day', tid(301)::uuid, 'screen_viewed', 'board' from unnest(array[33, 40]) n;
insert into error_groups (env, fingerprint, kind, severity) values ('staging', repeat('b', 32), 'save', 'error'); insert into error_samples (id, env, fingerprint, at) values (gen_random_uuid(), 'staging', repeat('b', 32), now() - interval '31 days');
select tidy_usage();
select expect('USE-3 a day that fails is noted, kept a week for another try, and stops nothing else', (select count(*) >= 2 from usage_metrics where metric = 'job_failed' and dim = 'day 23514') and not exists (select 1 from usage_metrics where metric = 'job_added_up' and day = (select d from yday))
  and exists (select 1 from usage_events where at < now() - interval '32 days') and not exists (select 1 from usage_events where at < now() - interval '39 days') and not exists (select 1 from error_samples where fingerprint = repeat('b', 32)));
alter table usage_sums drop constraint broken; select tidy_usage();
select expect('USE-3 mended, the next night catches up; a day let go without a total stays noted', (select count(*) = 1 and bool_and(day < current_date - 38) from usage_metrics where metric = 'job_failed') and (select sum(value) = 1 and bool_and(day < current_date - 38) from usage_metrics where metric = 'job_lost') and exists (select 1 from usage_metrics where metric = 'job_added_up' and day = (select d from yday)) and not exists (select 1 from usage_events where at < now() - interval '32 days'));
-- After an outage, so much a night: oldest first, until it has caught up. Otherwise one night too long for the database would undo itself for ever.
delete from usage_metrics where metric = 'job_added_up' and day between current_date - 20 and current_date - 11; set square_ump.job_time = '0 s'; select tidy_usage();
select expect('USE-3 a night that runs out of time keeps what it did, the oldest day first', (select count(*) = 1 and min(day) = min(day) filter (where day <= current_date - 19) from usage_metrics where metric = 'job_added_up' and day between current_date - 20 and current_date - 11));
reset square_ump.job_time; select tidy_usage();
select expect('USE-3 and the nights after do the rest', (select count(*) = 10 from usage_metrics where metric = 'job_added_up' and day between current_date - 20 and current_date - 11));
-- An account that is deleted, and an association.
insert into usage_people (month, env, association_id, who, active, admin, umpire, phone, tablet, desktop, installed, in_browser, screens, kit) values (date_trunc('month', current_date)::date, 'staging', 'gone', tid(304)::uuid, 1, 0, 1, 1, 0, 0, 1, 0, 1, 1); insert into usage_sums (association_id, span, env, start, data) values ('gone', 'day', 'staging', current_date - 5, '{"people":{"":40}}');
delete from auth.users where id = tid(303)::uuid or id = tid(3)::uuid; create temp table left_before as select count(distinct who) as people from usage_people where association_id = '';
select tidy_usage();
select expect('USE-4 a deleted account''s records go that night, everyone else''s stay', not exists (select 1 from usage_sessions where who = tid(3)::uuid) and not exists (select 1 from usage_people where who = tid(3)::uuid) and (select count(distinct who) from usage_people where association_id = '') = (select people - 1 from left_before));
select expect('USE-4 a deleted association''s people go too; its totals stay', not exists (select 1 from usage_people where association_id = 'gone') and exists (select 1 from usage_sums where association_id = 'gone')); drop table left_before; delete from auth.users where email like 'night-%';
-- 0075. All eight ways the three switches can stand: what is kept, and what the app is told.
delete from usage_sessions; delete from error_groups; update usage_sessions set events = 0; delete from feedback where email like 'tl-%';
do $$ declare e bool; u bool; g bool; k int := 0; said jsonb; ok bool; begin
  foreach e in array '{t,f}'::bool[] loop foreach u in array '{t,f}'::bool[] loop foreach g in array '{t,f}'::bool[] loop k := k + 1;
    update feature_flags set enabled_by_default = case key when 'telemetry_errors' then e when 'telemetry_usage' then u else g end where key like 'telemetry%'; perform tl('tl-a@x.test', 1);
    said := log_usage(visit(400 + k), jsonb_build_array(jsonb_build_object('id', tid(4000 + k), 'name', 'screen_viewed', 'screen', 'board'), jsonb_build_object('id', tid(4100 + k), 'name', 'operation_failed', 'op', 'saveRound', 'result', 'unknown'), jsonb_build_object('id', tid(4200 + k), 'fault', 'caught', 'error', 'TypeError')));
    perform send_feedback('bug', 'Ways ' || k, diagnostics => '{"v":1,"os":"iOS"}');
    ok := said = jsonb_build_object('errors', e, 'usage', u) and (select count(*) from usage_sessions where id = tid(400 + k)::uuid) = (e or u)::int and (select count(*) from usage_events where id = tid(4000 + k)::uuid) = u::int and (select count(*) from usage_events where id = tid(4100 + k)::uuid) = e::int
      and (select count(*) from error_samples where id = tid(4200 + k)::uuid) = e::int and (select count(*) from feedback_diagnostics d join feedback f on f.id = d.feedback_id where f.message = 'Ways ' || k) = g::int;
    perform expect(format('USE-2 switches: errors %s, usage %s, details %s: each keeps its own and nothing else', e, u, g), ok);
  end loop; end loop; end loop; perform as_user(''); end $$;
update feature_flags set enabled_by_default = true where key like 'telemetry%';
-- Which site it came from is the browser's word, not the app's; what no app may claim.
create function env_of(o text, claim text, place text default '') returns text language sql as $$ select usage_env(claim, place) from (select set_config('request.headers', case when o is null then '' else json_build_object('accept', '*/*', 'origin', o)::text end, true)) q $$;
select expect('USE-3 dev, staging and production are told apart by the address', env_of('https://dev.squareump.com.au', 'staging') = 'dev' and env_of('https://staging.squareump.com.au', 'dev') = 'staging' and env_of('https://www.squareump.com.au', 'dev') = 'production' and env_of('https://pdcua.squareump.com.au', null) = 'production'
  and env_of('https://abc.square-ump-dev.pages.dev', 'production') = 'dev' and env_of('http://localhost:4173', 'staging') = 'dev' and env_of(null, 'dev') = 'dev' and env_of('https://evil.example', 'staging') = 'staging' and env_of('https://www.squareump.com.au.evil.example', 'dev') = 'dev');
select expect('USE-3 a test database never holds production', env_of('https://www.squareump.com.au', 'production', 'staging') = 'staging' and env_of(null, null, 'staging') = 'staging');
select set_config('request.headers', '', false);
set role authenticated; select tl('tl-a@x.test', 1); select log_usage(visit(420, '{"env":"demo"}'), '[]'); select expect('USE-3 no app can call its use made-up', kept(format('usage_sessions where id = %L and env = ''demo''', tid(420))) = 0 and kept(format('usage_sessions where id = %L', tid(420))) = 1);
-- A test database: only the test accounts and the platform owner, in the new records and in the old counts.
reset role; create schema release_log; create table release_log.environment (name text); insert into release_log.environment values ('staging'); set role authenticated;
select expect('USE-2 on a test database someone real is not recorded', log_usage(visit(421), jsonb_build_array(jsonb_build_object('id', tid(4300), 'name', 'app_open'))) = '{"errors":false,"usage":false,"out":true}' and kept(format('usage_sessions where id = %L', tid(421))) = 0);
insert into events (name) values ('app_open'); select expect('USE-1 ...nor counted the old way, and nothing says no', kept('events where who = ''00000000-0000-4000-8000-0000000000a1''') = 0);
select set_config('request.jwt.claims', json_build_object('email', 'bot@thirdumpire.test', 'sub', '00000000-0000-4000-8000-0000000000a7')::text, false); select log_usage(visit(422), jsonb_build_array(jsonb_build_object('id', tid(4301), 'name', 'app_open'))); insert into events (name) values ('app_open');
select expect('USE-2 a test account is, and never counts as a customer', kept(format('usage_sessions where id = %L and internal', tid(422))) = 1 and kept('events where who = ''00000000-0000-4000-8000-0000000000a7''') = 1);
reset role; drop schema release_log cascade; delete from events where who = '00000000-0000-4000-8000-0000000000a7';
-- Under 18, by a date of birth already given: what goes wrong, not what they do. An age nobody gave is not guessed.
update people set dob = (now() at time zone 'Australia/Sydney')::date - interval '18 years' where email = 'tl-b@x.test'; select expect('USE-2 ...18 today is 18', not known_minor('tl-b@x.test'));
update people set dob = (now() at time zone 'Australia/Sydney')::date - interval '18 years' + interval '1 day' where email = 'tl-b@x.test'; select expect('USE-2 ...tomorrow is not', known_minor('tl-b@x.test'));
insert into usage_people (month, env, association_id, who, active, admin, umpire, phone, tablet, desktop, installed, in_browser, screens, kit) values (date_trunc('month', current_date)::date, 'staging', '', '00000000-0000-4000-8000-0000000000a2', 1, 0, 1, 1, 0, 0, 1, 0, 1, 1);
set role authenticated; select tl('tl-b@x.test', 2);
select expect('USE-2 a member known to be under 18: a fault is kept, a screen is not, and the app is told', log_usage(visit(430), jsonb_build_array(jsonb_build_object('id', tid(4400), 'name', 'screen_viewed', 'screen', 'home'), jsonb_build_object('id', tid(4401), 'fault', 'caught', 'error', 'TypeError'))) = '{"errors":true,"usage":false,"out":true}' and kept(format('usage_events where id = %L', tid(4400))) = 0 and kept(format('error_samples where id = %L', tid(4401))) = 1);
insert into events (name) values ('app_open'); select expect('USE-1 ...and is not counted the old way', kept('events where who = ''00000000-0000-4000-8000-0000000000a2''') = 0);
reset role; select as_user(''); select tidy_usage(); select expect('USE-4 and what was kept before we knew goes the next night', not exists (select 1 from usage_people where who = '00000000-0000-4000-8000-0000000000a2'));
update people set dob = null where email = 'tl-b@x.test'; select expect('USE-2 an age that is not known is not guessed', not known_minor('tl-b@x.test') and not known_minor('') and not known_minor(null));
-- A day that is missing is never part of a whole. By Sydney's day, as the totals count, and up to yesterday: else this week has a gap too, but for on a Monday.
delete from usage_metrics; delete from usage_sums; insert into usage_metrics (day, metric, value) select d, 'job_added_up', case d when (now() at time zone 'Australia/Sydney')::date - 20 then 0 else 9 end from generate_series((now() at time zone 'Australia/Sydney')::date - 45, (now() at time zone 'Australia/Sydney')::date - 1, interval '1 day') d where d::date not in ((now() at time zone 'Australia/Sydney')::date - 21, (now() at time zone 'Australia/Sydney')::date - 22, (now() at time zone 'Australia/Sydney')::date - 23);
insert into usage_metrics (day, metric, dim, value) values ((now() at time zone 'Australia/Sydney')::date - 21, 'job_failed', 'day 23514', 3), ((now() at time zone 'Australia/Sydney')::date - 22, 'job_lost', '', 40);
insert into usage_sums (association_id, span, env, start, data) values ('', 'day', 'staging', (now() at time zone 'Australia/Sydney')::date - 30, '{"people":{"":50},"visits":{"":70}}'), ('', 'week', 'staging', date_trunc('week', (now() at time zone 'Australia/Sydney')::date - 22)::date, '{"people":{"":50}}'), ('', 'week', 'staging', date_trunc('week', (now() at time zone 'Australia/Sydney')::date - 38)::date, '{"people":{"":50}}'), ('', 'week', 'staging', date_trunc('week', (now() at time zone 'Australia/Sydney')::date)::date, '{"people":{"":50}}');
set role authenticated; select tl('tl-own@x.test', 3);
select expect('USE-3 each day says what its figures are worth', (select string_agg(state, ',' order by day) from usage_coverage((now() at time zone 'Australia/Sydney')::date - 24, (now() at time zone 'Australia/Sydney')::date - 19)) = 'ok,not run,lost,failed,nothing,ok' and (select state from usage_coverage((now() at time zone 'Australia/Sydney')::date - 50, (now() at time zone 'Australia/Sydney')::date - 50)) = 'before');
select expect('USE-3 a week with a missing day has gaps, one that is not over is so far, a whole one is ok', (select string_agg(state, ',' order by day) from usage_totals((now() at time zone 'Australia/Sydney')::date - 50, (now() at time zone 'Australia/Sydney')::date, '', 'week', 'staging')) = 'ok,gaps,so far');
-- Nobody small to be worked out: not from one association less all, not from a part less the whole, not from a count of one.
reset role; delete from usage_sums; insert into usage_sums (association_id, span, env, start, data) values ('', 'day', 'staging', current_date - 3, '{"people":{"":30}}'), ('tl', 'day', 'staging', current_date - 3, '{"people":{"":2},"visits":{"":9}}'), ('tl2', 'day', 'staging', current_date - 3, '{"people":{"":8},"visits":{"":9}}'),
  ('tl3', 'day', 'staging', current_date - 3, '{"people":{"":20},"visits":{"":33},"people_by_form":{"phone":18,"desktop":2},"done":{"round_published":1,"report_sent":9},"people_by_account":{"new":1,"returning":19}}'), ('tl3', 'day', 'dev', current_date - 3, '{"people":{"":77}}');
create function shown(a text, m text, d text default '') returns text language sql as $$ select coalesce(value::text, 'few') from usage_totals(current_date - 3, current_date - 3, a, 'day', 'staging') where metric = m and dim = d $$;
set role authenticated; select tl('tl-own@x.test', 3);
select expect('USE-3 an association with too few people is kept back, and the next smallest with it', shown('', 'people') = '30' and shown('tl', 'people') = 'few' and shown('tl', 'visits') = 'few' and shown('tl2', 'people') = 'few' and shown('tl2', 'visits') = 'few' and shown('tl3', 'people') = '20');
select expect('USE-3 a part that would give away the rest is kept back with it, and so is one of something in one association', shown('tl3', 'people_by_form', 'phone') = 'few' and shown('tl3', 'people_by_account', 'returning') = 'few' and shown('tl3', 'done', 'round_published') = 'few' and shown('tl3', 'done', 'report_sent') = '9');
select expect('USE-3 one environment is never in another''s figures', (select value = 77 and count(*) over () = 1 from usage_totals(current_date - 3, current_date - 3, 'tl3', 'day', 'dev')));
reset role; drop function shown(text, text, text); drop function env_of(text, text, text);
select expect('USE-3 weeks, months and seasons end where they should', usage_end('week', '2026-12-28') = '2027-01-03' and usage_end('month', '2028-02-01') = '2028-02-29' and usage_season('2027-03-31') = '2026-09-01' and usage_end('season', '2026-09-01') = '2027-03-31' and usage_season('2026-04-01') = '2026-04-01' and usage_end('season', '2026-04-01') = '2026-08-31'
  and usage_bits('2026-12-01', '2026-11-20', '2026-12-31') = 2147483647 and usage_bits('2026-12-01', '2026-12-31', '2027-01-06') = 1 << 30 and usage_bits('2026-12-01', '2027-01-01', '2027-01-06') = 0);
update feature_flags set enabled_by_default = false where key like 'telemetry%'; delete from usage_sessions; delete from error_groups; delete from usage_people; delete from usage_sums; delete from usage_features; delete from usage_metrics; delete from usage_left_out; delete from feedback where email like 'tl-%'; delete from platform_admins where email = 'tl-own@x.test'; select drop_associations('tl', 'tl2'); delete from people where email like 'tl-%'; delete from auth.users where email like 'tl-%'; delete from events where who is null;
drop table refs, yday, first_night, before_night, seen_day; drop function tl(text, int), tid(int), visit(int, jsonb), kept(text), metric(text, text, text); set role authenticated;

-- ----- a save is made onto what was read, and publishing looks at the answers once more (0081) -----
reset role; select as_user('');
insert into associations (id, name, plan, config) values ('sv', 'Save', 'active', '{"a":1}'), ('sv2', 'Save two', 'active', '{}');
insert into officers (association_id, email, perms) values ('sv', 'sv-a@x.test', null), ('sv', 'sv-m@x.test', '{members}'), ('sv', 'sv-al@x.test', '{allocate}'), ('sv2', 'sv-o@x.test', null);
insert into people (email, name) select 'sv-' || n || '@x.test', n from unnest('{u1,u2,u3}'::text[]) n;
insert into memberships (association_id, email, pid, active, approved, renewed_year) select a, 'sv-' || n || '@x.test', a || n, true, true, 2099 from unnest('{u1,u2,u3}'::text[]) n, unnest('{sv,sv2}'::text[]) a;
-- Looked at after the save before it in the same line: a query on its own sees what was there when the line began.
create function so(q text) returns boolean language plpgsql as $$ declare r boolean; begin execute 'select ' || q into r; return r; end $$;
set role authenticated; select as_user('sv-a@x.test');
insert into rounds (association_id, id, comp, title, data) values ('sv', 'r1', 'k', 'One', '{"season":{"id":"s1"},"kept":1,"gone":1}');
select save_games('sv', 'r1', '[{"game":{"id":"g1","grade":"A","slots":2,"home_name":"H","away_name":"W"},"days":[{"day_no":1,"date":"2099-01-10","ground":"Oval"},{"day_no":2,"date":"2099-01-11","ground":"Oval"}],"appts":[{"date":"2099-01-10","slot_index":0,"pid":"svu1","name":"U1"},{"date":"2099-01-11","slot_index":0,"pid":"svu1","name":"U1"}]},
  {"game":{"id":"g2","grade":"A","slots":1},"days":[{"day_no":1,"date":"2099-01-10"}],"appts":[{"date":"2099-01-10","slot_index":0,"pid":"svu2","name":"U2","player_umpire":true}]}]');
create temp table m as select id, game_mark(g) as was from games g where association_id = 'sv';
reset role; create function again(gid text, home text, more jsonb default '{}') returns jsonb language sql as $$ select save_games_seen('sv', 'r1', jsonb_build_array(jsonb_build_object('game', jsonb_build_object('id', gid, 'grade', 'A', 'slots', 2, 'home_name', home, 'away_name', 'W'),
  'days', (select jsonb_agg(to_jsonb(d)) from game_days d where association_id = 'sv' and game_id = gid), 'appts', (select jsonb_agg(to_jsonb(a)) from appointments a where association_id = 'sv' and game_id = gid), 'seen', (select was from m where id = gid)) || more)) $$; set role authenticated;
select expect('FIX-2 a game as it was read: saved, with its umpires and days', again('g1', 'New') = '{"saved": 1}' and so($q$(select home_name = 'New' from games where association_id = 'sv' and id = 'g1')$q$) and so($q$(select count(*) = 2 from appointments where association_id = 'sv' and game_id = 'g1')$q$));
select expect('FIX-2 the copy read before that save: nothing is saved, and it says which', again('g1', 'Old') = '{"changed": ["g1"]}' and so($q$(select home_name = 'New' from games where association_id = 'sv' and id = 'g1')$q$));
update m set was = (select game_mark(g) from games g where association_id = 'sv' and g.id = m.id); update games set last_synced_at = now() where association_id = 'sv'; update rounds set published = true where association_id = 'sv' and id = 'r1'; update rounds set published = false where association_id = 'sv' and id = 'r1';
select expect('FIX-2 the fixtures fetched again, or the round published, is no change to a game', (select bool_and(m.was = game_mark(g)) from games g join m on m.id = g.id where association_id = 'sv'));
do $$ declare c text; begin foreach c in array array['update game_days set ground = ''X'' where association_id = ''sv'' and game_id = ''g1'' and day_no = 2', 'update appointments set pid = ''svu3'' where association_id = ''sv'' and game_id = ''g1'' and date = ''2099-01-11''',
  'insert into appointments (association_id, game_id, date, slot_index, pid) values (''sv'', ''g1'', ''2099-01-10'', 1, ''svu3'')', 'update games set removed = true where association_id = ''sv'' and id = ''g1''', 'update games set extra = ''{"x":1}'' where association_id = ''sv'' and id = ''g1'''] loop
  begin execute c; perform expect('FIX-2 a day, an umpire or anything else on it changed is a change', again('g1', 'Old') = '{"changed": ["g1"]}'); raise exception using errcode = 'UNDO1'; exception when sqlstate 'UNDO1' then null; end; end loop; end $$;
select expect('FIX-2 one of two changed: neither is saved', save_games_seen('sv', 'r1', '[{"game":{"id":"g1","slots":9},"seen":"no"},{"game":{"id":"g2","slots":9}}]') = '{"changed": ["g1"]}' and so($q$not exists (select 1 from games where association_id = 'sv' and slots = 9)$q$));
select expect('FIX-2 a game that is gone is not put in again', save_games_seen('sv', 'r1', '[{"game":{"id":"gone","slots":1},"seen":""}]') = '{"changed": ["gone"]}' and so($q$not exists (select 1 from games where association_id = 'sv' and id = 'gone')$q$));
select denied('FIX-2 more than 500 at once', $$select save_games_seen('sv', 'r1', (select jsonb_agg('{}'::jsonb) from generate_series(1, 501)))$$);
select expect('FIX-2 a round''s own details: only what is sent changes', change_round('sv', 'r1', '{"data":{"mine":1}}', '{gone}') and so($q$(select data = '{"season":{"id":"s1"},"kept":1,"mine":1}' and title = 'One' and comp = 'k' from rounds where association_id = 'sv' and id = 'r1')$q$));
select expect('FIX-2 ...and a round that is not there is said to be not there', not change_round('sv', 'nothing', '{"title":"X"}') and not change_round('sv2', 'r1', '{"title":"X"}'));
-- how many umpires a grade gets, and the other parts of the allocation settings (0082)
select expect('ALC-2 the first settings, when there were none', save_settings('sv', '{"slotsByGrade":{"A":1}}', '{}') = 'saved' and so($q$(select data = '{"slotsByGrade":{"A":1}}' from association_settings where association_id = 'sv')$q$));
select expect('ALC-2 another part beside it: the first stays', save_settings('sv', '{"puGames":{"x":"r1"}}', '{}') = 'saved' and so($q$(select data = '{"slotsByGrade":{"A":1},"puGames":{"x":"r1"}}' from association_settings where association_id = 'sv')$q$));
select expect('ALC-2 a part that is not what was read any more: changed, and nothing is saved, the other part neither', save_settings('sv', '{"slotsByGrade":{"B":1},"puMap":{}}', '{}') = 'changed' and save_settings('sv', '{"slotsByGrade":{"B":1}}', '{"slotsByGrade":{"A":2}}') = 'changed' and so($q$(select data = '{"slotsByGrade":{"A":1},"puGames":{"x":"r1"}}' from association_settings where association_id = 'sv')$q$));
select expect('ALC-2 as it is now: saved', save_settings('sv', '{"slotsByGrade":{"A":1,"B":2}}', '{"slotsByGrade":{"A":1}}') = 'saved' and so($q$(select data #>> '{slotsByGrade,B}' = '2' and data ? 'puGames' from association_settings where association_id = 'sv')$q$));
do $$ declare c text; begin foreach c in array array['''[]'', ''{}''', '''{}'', ''{}''', 'null, ''{}''', '''{"a":1}'', null', '''{"a":1}'', ''1'''] loop perform denied('ALC-2 what is not settings', format('select save_settings(''sv'', %s)', c)); end loop; end $$;
-- the season
select expect('AVL-5 a first season, when there was none', save_season('sv', 's1', '{"id":"s1","name":"Summer","added":{}}'));
create temp table sv_seen as select id, updated_at as at from seasons where association_id = 'sv';
select expect('AVL-5 the season as it was read is saved; the same copy again is not', save_season('sv', 's1', '{"id":"s1","n":1}', 's1', (select at from sv_seen)) and not save_season('sv', 's1', '{"id":"s1","n":2}', 's1', (select at from sv_seen)) and so($q$(select data ->> 'n' = '1' from seasons where association_id = 'sv')$q$));
select expect('AVL-5 ...nor a new one, by someone who has not seen the one in use', not save_season('sv', 's2', '{"id":"s2"}') and not save_season('sv', 's2', '{"id":"s2"}', 's1', (select at from sv_seen)) and so($q$(select count(*) = 1 from seasons where association_id = 'sv')$q$));
select denied('AVL-5 dates that are not dates', $$select save_season('sv', 's1', '[]', null, null)$$);
-- the settings
select expect('ASC-8 settings as they were read are saved; the same copy again is not', save_association('sv', '{"config":{"a":2}}', '{"config":{"a":1},"name":"Save","week_start":1}') = 'saved' and save_association('sv', '{"config":{"a":3}}', '{"config":{"a":1},"name":"Save","week_start":1}') = 'changed' and so($q$(select config = '{"a":2}' and name = 'Save' from associations where id = 'sv')$q$));
select expect('ASC-8 ...nor another association''s', save_association('sv2', '{"config":{"a":3}}', '{"config":{},"name":"Save two","week_start":1}') = 'none');
-- publishing
reset role; create function pub(agreed text default null, checks jsonb default null, shown jsonb default null) returns jsonb language sql as $$ select publish_round('sv', 'r1', coalesce(shown, '{"g1":{"2099-01-10":[{"p":"svu1"},null],"2099-01-11":[null,{"p":"svu1"}]},"g2":{"2099-01-10":[{"p":"svu2","pu":true}]}}'),
  coalesce(checks, '[{"game":"g1","day":"2099-01-10","p":"svu1","key":"k:2099-01-10"},{"game":"g1","day":"2099-01-11","p":"svu1","key":"k:2099-01-11"},{"game":"g2","day":"2099-01-10","p":"svu2","key":"k:2099-01-10"}]'), agreed) $$;
create function shut() returns boolean language sql as $$ select not published and not data ? 'publishedAlloc' from rounds where association_id = 'sv' and id = 'r1' $$;
create function says(who text, days jsonb, season text default 's1') returns void language sql security definer as $$ insert into availability (association_id, season_id, email, data) values ('sv', season, 'sv-' || who || '@x.test', jsonb_build_object('days', days)) on conflict (association_id, season_id, email) do update set data = excluded.data $$; set role authenticated;
select says('u1', '{"k:2099-01-10":"yes","k:2099-01-11":"no","other:2099-01-10":"no"}'), says('u1', '{"k:2099-01-10":"no"}', 'older'), says('u2', '{"k:2099-01-10":"no"}');
select expect('ALC-4 someone has said no to the second day: nothing is published, and it says who and where. Another group''s answer, an older season''s and a player umpire''s own game do not count',
  pub() -> 'unavailable' = '[{"p":"svu1","day":"2099-01-11","game":"g1"}]' and shut());
select expect('ALC-4 someone else''s mark, or one made up, is no confirmation', pub('made up') ? 'unavailable' and shut());
create temp table mk as select pub() ->> 'mark' as k; select says('u1', '{"k:2099-01-10":"no","k:2099-01-11":"no"}');
select expect('ALC-4 confirmed, and then another day is a no as well: asked again', jsonb_array_length(pub((select k from mk)) -> 'unavailable') = 2 and shut());
select says('u1', '{"k:2099-01-11":"no"}'); update appointments set pid = 'svu3' where association_id = 'sv' and game_id = 'g1' and date = '2099-01-10';
select expect('ALC-4 someone else put on a game meanwhile: not published, whatever was confirmed', pub((select k from mk)) = '{"changed": true}' and shut()); update appointments set pid = 'svu1' where association_id = 'sv' and game_id = 'g1' and date = '2099-01-10';
select denied('ALC-4 an umpire left out of the check: nothing is published', $$select pub(null, '[{"game":"g1","day":"2099-01-10","p":"svu1","key":"k:2099-01-10"}]')$$);
select denied('ALC-4 ...or checked for another day', $$select pub(null, '[{"game":"g1","day":"2099-01-10","p":"svu1","key":"k:2099-01-10"},{"game":"g1","day":"2099-01-11","p":"svu1","key":"k:2099-01-10"}]')$$);
select denied('ALC-4 what cannot be read is not published', $$select pub(null, null, '{"g1":[1]}')$$);
select expect('ALC-4 ...and none of that published anything', shut());
select expect('ALC-4 confirmed, and still the same: published, and their answer stays as it was', pub((select k from mk)) = '{"published": true}' and not shut() and so($q$(select data #>> '{publishChecked,places}' = '1' and data ? 'kept' and data #>> '{publishedAlloc,g1,2099-01-10,0,p}' = 'svu1' from rounds where association_id = 'sv' and id = 'r1')$q$)
  and so($q$(select data #>> '{days,k:2099-01-11}' = 'no' from availability where association_id = 'sv' and season_id = 's1' and email = 'sv-u1@x.test')$q$) and so($q$(select bool_and(status = 'published') from appointments where association_id = 'sv')$q$));
select says('u1', '{"k:2099-01-11":"yes"}');
select expect('ALC-4 again, with a yes now: no question, and nothing is left of the last one', pub() = '{"published": true}' and so($q$(select not data ? 'publishChecked' from rounds where association_id = 'sv' and id = 'r1')$q$));
select says('u1', '{}'); select expect('ALC-4 no answer is not a no', pub() = '{"published": true}');
update rounds set data = data || '{"changedAt":"2098-01-01T00:00:00.000Z"}' where association_id = 'sv' and id = 'r1'; select pub(); select expect('ALC-4 a phone whose clock is ahead does not leave it looking changed', (select data ->> 'publishedAt' = '2098-01-01T00:00:00.000Z' from rounds where association_id = 'sv' and id = 'r1'));
-- who may not, on their own
select as_user('sv-al@x.test'); select denied('ALC-4 Allocate alone does not publish this way either', $$select pub()$$); select denied('ALC-4 ...nor through a round''s details', $$select change_round('sv', 'r1', '{"data":{"publishedAt":"z"}}')$$);
do $$ declare w text; begin foreach w in array array['sv-m@x.test', 'sv-o@x.test', 'sv-u1@x.test'] loop perform as_user(w);
  perform denied('FIX-2 ' || w || ' saves no game', $q$select save_games_seen('sv', 'r1', '[]')$q$); perform denied('ALC-2 ' || w || ' saves no allocation settings', $q$select save_settings('sv', '{"slotsByGrade":{}}', '{}')$q$); perform denied('AVL-5 ' || w || ' saves no dates', $q$select save_season('sv', 's1', '{}', 's1', null)$q$); perform denied('ALC-4 ' || w || ' publishes nothing', $q$select publish_round('sv', 'r1', '{}', '[]')$q$);
  perform expect('FIX-2 ' || w || ' changes no round', not change_round('sv', 'r1', '{"title":"X"}')); end loop; end $$;
reset role; update associations set plan = 'suspended' where id = 'sv'; set role authenticated; select as_user('sv-a@x.test');
select denied('SUB-1 a suspended association is read-only for games', $$select save_games_seen('sv', 'r1', '[]')$$); select denied('SUB-1 ...dates', $$select save_season('sv', 's1', '{}', 's1', null)$$); select denied('SUB-1 ...and publishing', $$select pub()$$); select denied('SUB-1 ...and the allocation settings', $$select save_settings('sv', '{"slotsByGrade":{}}', '{}')$$);
select expect('SUB-1 ...and a round''s details', not change_round('sv', 'r1', '{"title":"X"}'));
reset role; select as_user(''); update associations set plan = 'active' where id = 'sv'; update rounds set start_date = '2020-01-01', end_date = '2020-01-02' where association_id = 'sv'; update game_days set date = date - 28855 where association_id = 'sv'; update appointments set date = date - 28855 where association_id = 'sv'; update m set was = (select game_mark(g) from games g where association_id = 'sv' and g.id = m.id);
set role authenticated; select as_user('sv-a@x.test'); select expect('FIX-5 the round is locked', not round_editable('sv', 'r1'));
select denied('FIX-5 a locked round''s game is not changed this way either', $$select again('g1', 'Late', '{"appts":[]}')$$);
reset role; select as_user(''); drop function so(text), again(text, text, jsonb), pub(text, jsonb, jsonb), shut(), says(text, jsonb, text); drop table m, sv_seen, mk; delete from games where association_id = 'sv'; select drop_associations('sv', 'sv2'); delete from people where email like 'sv-%'; set role authenticated;

-- ----- one save's number in the change history (0072) -----
reset role; select as_user(''); insert into associations (id, name, plan) values ('op', 'Op', 'active'), ('op2', 'Op two', 'active'); insert into officers (association_id, email) values ('op', 'op-a@x.test'), ('op', 'op-b@x.test'), ('op2', 'op-a@x.test'); insert into platform_admins values ('op-own@x.test');
create function hdr(h text) returns void language sql as $$ select set_config('request.headers', h, false) $$;
create function ops(n int) returns text language sql immutable as $$ select '00000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
create function logged_as(num uuid) returns bigint language sql security definer as $$ select count(*) from public.audit_log l where l.op_id = num $$;
set role authenticated; select as_user('op-a@x.test');
select hdr(json_build_object('x-su-op', ops(701) || '.1')::text); insert into rounds (association_id, id, comp, title) values ('op', 'r1', 'x', 'One');
select hdr(json_build_object('accept', '*/*', 'x-su-op', ops(701) || '.2')::text); update rounds set title = 'Two' where association_id = 'op' and id = 'r1';
select expect('AUD-2 every change of one save carries its number, and which request it was', logged_as(ops(701)::uuid) = 2);
reset role; select expect('AUD-2 ...beside who, when and which association, which stay the database''s own', (select array_agg(op_step order by id) = '{1,2}' and bool_and(actor = 'op-a@x.test' and association_id = 'op' and at > now() - interval '1 minute') from audit_log where op_id = ops(701)::uuid)); set role authenticated;
do $$ declare h text; begin foreach h in array array['', '{}', 'not json', '{"x-su-op":"jo@x.test"}', '{"x-su-op":"' || ops(702) || '''; drop table rounds;--"}', '{"x-su-op":"' || ops(702) || '.99999"}', '{"x-su-op":null}', '{"other":"' || ops(702) || '"}'] loop
  perform set_config('request.headers', h, false); update rounds set title = 'T' || length(h) where association_id = 'op' and id = 'r1'; end loop; end $$;
select expect('AUD-2 a number that is not one is left out, and the save goes through', logged_as(ops(702)::uuid) = 0 and (select title from rounds where association_id = 'op' and id = 'r1') = 'T' || length('{"other":"' || ops(702) || '"}'));
select as_user('stranger@nowhere.test'); select hdr(json_build_object('x-su-op', ops(701) || '.1')::text);
select expect('AUD-2 someone else''s number opens nothing and changes nothing', changed($$update rounds set title = 'Mine' where association_id = 'op'$$) = 0 and rows_visible($$select 1 from rounds where association_id = 'op'$$) = 0);
-- Two people use the same number (one made it up): a report shows only its sender's own changes, in its own association, and no values.
select as_user('op-b@x.test'); update rounds set title = 'Secret title' where association_id = 'op' and id = 'r1'; select as_user('op-a@x.test'); insert into rounds (association_id, id, comp, title) values ('op2', 'r9', 'x', 'Elsewhere');
reset role; update feature_flags set enabled_by_default = true where key = 'telemetry_diagnostics'; set role authenticated; select hdr('');
create temp table opref as select send_feedback('bug', 'It disappeared', aid => 'op', diagnostics => jsonb_build_object('v', 1, 'trail', jsonb_build_array(jsonb_build_object('what', 'save', 'name', 'saveRound', 'ago', 2, 'result', 'ok', 'op', ops(701))))) as ref;
select as_user('op-own@x.test'); create temp table opsaw as select support_report((select ref from opref), 'Ticket 8') as r;
select expect('FBK-3 what a report''s saves changed: how many rows of what, by the sender, there', (select r -> 'changes' = jsonb_build_array(jsonb_build_object('op_id', ops(701), 'table', 'rounds', 'action', 'INSERT', 'rows', 1, 'at', r #> '{changes,0,at}'), jsonb_build_object('op_id', ops(701), 'table', 'rounds', 'action', 'UPDATE', 'rows', 1, 'at', r #> '{changes,1,at}')) from opsaw));
select expect('FBK-3 never the values', (select r::text !~ 'Secret|Elsewhere|op-b' from opsaw));
reset role; select as_user(''); update feature_flags set enabled_by_default = false where key = 'telemetry_diagnostics'; delete from feedback where email like 'op-%'; delete from platform_admins where email = 'op-own@x.test'; select drop_associations('op', 'op2'); drop table opref, opsaw; drop function hdr(text), ops(int), logged_as(uuid); set role authenticated;

-- ----- 0083: an email to the association when an umpire pulls out (NOT-2, ASC-4). Resend is a stand-in here: nothing leaves this computer. -----
reset role; select as_user('');
create table net.posted (id bigint generated always as identity (start with 1000), url text, body jsonb, headers jsonb);
create or replace function net.http_post(url text, body jsonb default null, params jsonb default null, headers jsonb default null, timeout_milliseconds int default 0) returns bigint language sql as $$ insert into net.posted (url, body, headers) values (url, body, headers) returning id $$;
insert into associations (id, name, plan, notify_email, config) values ('po', 'Pull <b>Out</b> CA', 'active', 'allocations@po.test', '{"timezone":"Australia/Sydney"}'), ('po2', 'Other CA', 'active', 'box@po2.test', '{}'), ('po3', 'No address CA', 'active', null, '{}');
insert into officers (association_id, email, perms) values ('po', 'po-f@x.test', null), ('po', 'po-l@x.test', '{members,allocate}'), ('po2', 'po2-f@x.test', null);
insert into people (email, name, phone) values ('po-u@x.test', 'Una <i>Umpire', '0400 111 222'), ('po-v@x.test', 'Vic Other', '0400 333 444');
insert into memberships (association_id, email, pid, active, approved) select a, e, left(split_part(e, '@', 1), 4) || a, true, true from unnest('{po,po2,po3}'::text[]) a, unnest('{po-u@x.test,po-v@x.test}'::text[]) e;
create function po_day(n int) returns text language sql stable security definer as $$ select (assoc_today('po') + n)::text $$;
insert into platform_admins (email) values ('po-own@x.test'); select as_user('po-own@x.test');
insert into rounds (association_id, id, published, start_date, end_date, data) select a, 'r', true, po_day(1)::date, po_day(20)::date,
  jsonb_build_object('publishedAt', '2020-01-01T00:00:00.000Z', 'publishedAlloc', jsonb_build_object('g1', jsonb_build_object(po_day(1), jsonb_build_array(jsonb_build_object('p', 'po-u' || a, 'n', 'Una'), null), po_day(8), jsonb_build_array(jsonb_build_object('p', 'po-u' || a))),
    'g2', jsonb_build_object(po_day(5), jsonb_build_array(jsonb_build_object('p', 'po-v' || a))), 'g3', jsonb_build_object(po_day(6), jsonb_build_array(jsonb_build_object('p', 'po-u' || a))))) from unnest('{po,po2,po3}'::text[]) a;
insert into games (association_id, id, round_id, grade, home_name, away_name) select a, g, 'r', 'B Grade', 'Home ' || g, 'Away & Co' from unnest('{po,po2,po3}'::text[]) a, unnest('{g1,g2,g3}'::text[]) g;
insert into game_days (association_id, game_id, day_no, date, start_time, ground) select a, g, n, po_day(d)::date, '13:00', 'The Oval' from unnest('{po,po2,po3}'::text[]) a, (values ('g1', 1, 1), ('g1', 2, 8), ('g2', 1, 5), ('g3', 1, 6)) v(g, n, d);
-- One pull-out, as the app sends it: its own words about the games and the umpire beside the ids.
create function pull(a text, w text, g text, d int, who text default 'po-u') returns void language plpgsql as $$ begin
  insert into withdrawals (association_id, id, email, pid, data) values (a, w, who || '@x.test', who || a, jsonb_build_object('name', 'Someone Else', 'createdAt', now(), 'games', jsonb_build_array(jsonb_build_object('roundId', 'r', 'gameId', g, 'date', po_day(d), 'label', '<script>made up</script>')))); end $$;
create function po_mail(w text) returns mail_queue language sql security definer as $$ select m from mail_queue m where m.withdrawal_id = w $$;
create function po_count(a text) returns bigint language sql security definer as $$ select count(*) from mail_queue where association_id = a and withdrawal_id is not null $$;
-- history: what is there already, and what an app from before puts there, is never sent
insert into mail_queue (association_id, to_email, message) values ('po', 'allocations@po.test', '{"subject":"old one","text":"test"}');
select expect('NOT-2 what was waiting before this is marked old', (select bool_and(state = 'old' and withdrawal_id is null) from mail_queue where association_id = 'po'));
-- switched off, as it comes: a pull-out is saved and no email is even written
set role authenticated; select as_user('po-u@x.test'); select pull('po', 'w-off', 'g3', 6);
reset role; select as_user('po-own@x.test'); select expect('NOT-2 off by default: the pull-out is saved, and no email written', po_count('po') = 0 and exists (select 1 from withdrawals where id = 'w-off')); delete from withdrawals where association_id = 'po';
select expect('NOT-2 it is off for everyone until the owner turns it on', not (select enabled_by_default from feature_flags where key = 'pull_out_email') and not exists (select 1 from vault.secrets where name = 'pull_out_email_live'));
insert into association_flags (association_id, key, enabled) values ('po', 'pull_out_email', true), ('po3', 'pull_out_email', true);
-- written for the right association only, with the games that are theirs, and nothing the app said
set role authenticated; select as_user('po-u@x.test'); select pull('po', 'w1', 'g1', 1); select pull('po2', 'w1b', 'g1', 1); select pull('po3', 'w1c', 'g1', 1);
reset role; select as_user('po-own@x.test'); select expect('NOT-2 one email, for that association, to its address', (select m.state = 'waiting' and m.to_email = 'allocations@po.test' and m.association_id = 'po' and m.sender is null from po_mail('w1') m) and po_count('po') = 1);
select expect('NOT-2 not where it is off, nor where there is no address', po_count('po2') = 0 and po_count('po3') = 0 and (select count(*) from withdrawals where id in ('w1b', 'w1c')) = 2);
select expect('NOT-2 the queue holds no name, address or words of the app', (select m.message::text !~* 'una|x\.test|made up|someone' from po_mail('w1') m));
set role authenticated; select as_user('po-u@x.test');
select denied('NOT-2 the same pull-out sent twice is refused, so it is one email', $$select pull('po', 'w1', 'g1', 1)$$); select pull('po', 'w2', 'g1', 1); select pull('po', 'w3', 'g2', 5); select pull('po', 'w4', 'nope', 1); select pull('po', 'w5', 'g1', 2);
reset role; select as_user('po-own@x.test'); select expect('NOT-2 no second email for the same game and day, none for a game or day that is not theirs, or no game at all; the pull-outs are saved', po_count('po') = 1 and (select count(*) from withdrawals where association_id = 'po') = 5);
set role authenticated; select as_user('po-u@x.test'); select pull('po', 'w6', 'g1', 8);
reset role; select as_user('po-own@x.test'); select expect('NOT-2 another day of it is another pull-out, and another email', po_count('po') = 2);
-- given the game again in a later publication, then out again: that is new
select as_user('po-own@x.test'); update rounds set data = data || jsonb_build_object('publishedAt', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) where association_id = 'po'; select pg_sleep(0.01);
set role authenticated; select as_user('po-u@x.test'); select pull('po', 'w7', 'g1', 1); select pull('po', 'w7b', 'g1', 1);
reset role; select as_user('po-own@x.test'); select expect('NOT-2 given the game again and out again: told again, once', po_count('po') = 3 and (select m.id is not null from po_mail('w7') m) and not exists (select 1 from mail_queue where withdrawal_id = 'w7b')); delete from mail_queue where withdrawal_id = 'w7';
-- a signed-in person can't put one there that would be sent, nor read or change any
set role authenticated; select as_user('po-u@x.test');
insert into mail_queue (association_id, to_email, message, withdrawal_id, state, next_at) select 'po', 'allocations@po.test', '{"games":[]}', 'w-made', 'waiting', now() where has_column_privilege('authenticated', 'mail_queue', 'state', 'insert');
select expect('NOT-2 what an app adds by itself is old, whatever it says', po_count('po') = 2); select expect('NOT-2 nobody reads the queue', rows_visible('select 1 from mail_queue') = 0);
select expect('NOT-2 nor changes it', rows_changed($$update mail_queue set state = 'waiting', to_email = 'me@x.test'$$) = 0);
select denied('NOT-2 or sends it', 'select send_pull_out_emails()'); select denied('NOT-2 ...or reads what it says', 'select pull_out_email(1, $$x$$)');
-- a fault in here never costs the pull-out
reset role; select as_user('po-own@x.test'); alter table mail_queue add constraint po_broken check (to_email <> 'allocations@po.test') not valid;
set client_min_messages = error; set role authenticated; select as_user('po-u@x.test'); select pull('po', 'w8', 'g3', 6); reset role; select as_user('po-own@x.test'); set client_min_messages = notice; alter table mail_queue drop constraint po_broken;
select expect('NOT-2 when the email can''t be written, the pull-out still stands', exists (select 1 from withdrawals where id = 'w8') and not exists (select 1 from mail_queue where withdrawal_id = 'w8'));
-- what it says
create temp table po_says as select pull_out_email((select m.id from po_mail('w1') m), 'https://x.test') as m;
select expect('NOT-2 it names the umpire, the game, the day, the time and the ground, and says it is soon', (select m ->> 'subject' like 'Soon: Una <i>Umpire has pulled out of a game on %' and m ->> 'html' like '%Una &lt;i&gt;Umpire%1:00pm · B Grade · Home g1 v Away &amp; Co · The Oval%https://x.test/allocate%' from po_says));
select expect('NOT-2 and no email address, phone number, or anything the app said; names are only text', (select m::text !~ '0400|@|made up|Someone Else' and m ->> 'html' !~ '<i>|<b>Out|<script' from po_says)); drop table po_says;
-- a try-out: sending is not switched on, so nothing leaves, and what was tried is never sent later
select send_pull_out_emails(); select expect('NOT-2 without the owner''s word in the Vault nothing leaves, and both are put away', (select count(*) from net.posted) = 0 and (select bool_and(state = 'test') from mail_queue where association_id = 'po' and withdrawal_id is not null));
select vault.create_secret('made-up-key', 'resend_api_key', ''); select vault.create_secret('Square Ump <a@po.test>', 'feedback_from', ''); select send_pull_out_emails(); select expect('NOT-2 the key alone is not that word', (select count(*) from net.posted) = 0);
select vault.create_secret('yes', 'pull_out_email_live', ''); update mail_queue set next_at = now() - interval '1 day'; select send_pull_out_emails();
select expect('NOT-2 switched on: nothing from before goes', (select count(*) from net.posted) = 0);
-- on: asked once, with a key of its own, to the address set now
delete from mail_queue where association_id = 'po' and withdrawal_id is not null; delete from withdrawals where association_id = 'po'; set role authenticated; select as_user('po-u@x.test'); select pull('po', 'x1', 'g1', 1);
reset role; select as_user('po-own@x.test'); update associations set notify_email = 'new@po.test' where id = 'po'; select send_pull_out_emails(); select send_pull_out_emails();
select expect('NOT-2 sent once, to the address set now, with a key that makes Resend take it once', (select count(*) = 1 and bool_and(url = 'https://api.resend.com/emails' and body -> 'to' = '["new@po.test"]' and headers ->> 'Idempotency-Key' like 'pull-out-%') from net.posted) and (select m.state = 'asked' and m.tries = 1 and m.sent_at is null from po_mail('x1') m));
-- Resend's answers
create function answer(code int, words text default null) returns text language sql as $$ insert into net._http_response (id, status_code, content) select m.request, code, words from po_mail('x1') m; select public.send_pull_out_emails() $$;
create function due() returns text language sql as $$ update public.mail_queue set next_at = now() - interval '1 second' where withdrawal_id = 'x1' and state = 'waiting'; select public.send_pull_out_emails() $$;
select answer(500); select expect('NOT-2 a passing fault: tried again in 5 minutes, not at once', (select m.state = 'waiting' and m.reason = 'Resend said 500' and m.next_at between now() + interval '4 minutes' and now() + interval '6 minutes' from po_mail('x1') m) and (select count(*) from net.posted) = 1);
select due(); select expect('NOT-2 ...with the same key', (select count(*) = 2 and count(distinct headers ->> 'Idempotency-Key') = 1 from net.posted));
update mail_queue set asked_at = now() - interval '16 minutes' where withdrawal_id = 'x1'; select send_pull_out_emails(); select expect('NOT-2 no answer at all: tried again too, 15 minutes on', (select m.state = 'waiting' and m.reason = 'no answer' and m.next_at > now() + interval '14 minutes' from po_mail('x1') m));
select due(); select answer(429); select expect('NOT-2 too many: an hour at least', (select m.state = 'waiting' and m.next_at > now() + interval '59 minutes' from po_mail('x1') m));
set role authenticated; select as_user('po-v@x.test'); select pull('po', 'x2', 'g2', 5, 'po-v'); reset role; select as_user('po-own@x.test'); select send_pull_out_emails();
select expect('NOT-2 and nothing else goes for that hour either: sign-in codes come first', (select count(*) from net.posted) = 3 and (select m.state = 'waiting' and m.reason = 'Resend has too many' from po_mail('x2') m));
update mail_queue set asked_at = now() - interval '61 minutes' where withdrawal_id = 'x1'; select due(); select answer(200, '{"id":"1"}');
select expect('NOT-2 taken by Resend: accepted, never called delivered, and not sent again', (select m.state = 'accepted' and m.sent_at is not null and m.reason is null from po_mail('x1') m)); select due(); select expect('NOT-2 ...not again', (select count(*) from net.posted where body ->> 'subject' like '%Una%') = 4);
select answer(409, 'x'); update mail_queue set state = 'asked', request = 4242, asked_at = now() where withdrawal_id = 'x1'; insert into net._http_response (id, status_code, content) values (4242, 409, 'same key, other words'); select send_pull_out_emails();
select expect('NOT-2 "taken before" is taken', (select m.state = 'accepted' from po_mail('x1') m));
-- given up, and the owner sees it
update mail_queue set state = 'asked', request = 4343, asked_at = now(), tries = 1 where withdrawal_id = 'x2'; insert into net._http_response (id, status_code) values (4343, 422); select send_pull_out_emails();
select expect('NOT-2 refused for good: given up at once, with why', (select m.state = 'failed' and m.reason = 'Resend said 422' from po_mail('x2') m));
select expect('NOT-2 the owner is told among the reports, without anyone''s name', (select count(*) = 1 and bool_and(message like '%Resend said 422%' and message !~ 'Vic|Una|@' and association_id = 'po') from feedback where email = 'pull-out-emails')); select send_pull_out_emails();
select expect('NOT-2 ...once a day', (select count(*) from feedback where email = 'pull-out-emails') = 1); select expect('NOT-2 and the pull-out itself is still there', exists (select 1 from withdrawals where id = 'x2' and not handled));
update mail_queue set state = 'asked', request = 4444, tries = 6, asked_at = now() where withdrawal_id = 'x2'; insert into net._http_response (id, status_code) values (4444, 503); select send_pull_out_emails(); select expect('NOT-2 a long outage: still waiting after six tries, six hours on, while the game is ahead', (select m.state = 'waiting' and m.next_at > now() + interval '5 hours' from po_mail('x2') m));
update mail_queue set next_at = now(), created_at = now() - interval '25 hours' where withdrawal_id = 'x2'; update vault.secrets set updated_at = now() - interval '2 days' where name = 'pull_out_email_live';
create temp table had as select count(*) as n from net.posted; select send_pull_out_emails(); select expect('NOT-2 ...and tried again after a day: nothing is given up for its age', (select n + 1 from had) = (select count(*) from net.posted)); drop table had;
-- switched off again, or the address taken out, or the game over: nothing more goes
set role authenticated; select as_user('po-u@x.test'); select pull('po', 'y1', 'g3', 6); reset role; select as_user('po-own@x.test'); update association_flags set enabled = false where association_id = 'po' and key = 'pull_out_email'; create temp table had as select count(*) as n from net.posted; select send_pull_out_emails();
select expect('NOT-2 switched off for the association: what was waiting does not go', (select n from had) = (select count(*) from net.posted) and (select m.state = 'failed' and m.reason = 'switched off' from po_mail('y1') m)); update association_flags set enabled = true where association_id = 'po';
update mail_queue set state = 'waiting' where withdrawal_id = 'y1'; update associations set notify_email = '' where id = 'po'; select send_pull_out_emails(); select expect('NOT-2 no address any more: nor then', (select n from had) = (select count(*) from net.posted) and (select m.reason = 'no address' from po_mail('y1') m)); update associations set notify_email = 'new@po.test' where id = 'po';
update mail_queue set state = 'waiting' where withdrawal_id = 'y1'; update games set removed = true where association_id = 'po' and id = 'g3'; select send_pull_out_emails(); select expect('NOT-2 the game is gone: nor then', (select n from had) = (select count(*) from net.posted) and (select m.reason like 'the game is%' from po_mail('y1') m)); drop table had;
update mail_queue set created_at = now() - interval '31 days', asked_at = now() - interval '31 days' where state not in ('waiting', 'asked'); delete from mail_queue where state in ('waiting', 'asked'); select send_pull_out_emails(); select expect('NOT-2 what is done with goes after 30 days; what is old is the owner''s to remove', po_count('po') = 0 and exists (select 1 from mail_queue where association_id = 'po' and state = 'old'));
-- NOT-2: no number a day. A busy weekend: 120 pull-outs in three associations, one umpire with 60 of them, more than any old limit.
reset role; select as_user('po-own@x.test'); delete from mail_queue where state <> 'old'; delete from net.posted; delete from net._http_response; delete from feedback where email like 'pull-out%';
update vault.secrets set updated_at = now() - interval '1 day' where name = 'pull_out_email_live';
insert into associations (id, name, plan, notify_email, config) values ('bw1', 'Busy One', 'active', 'a@bw1.test', '{"timezone":"Australia/Sydney"}'), ('bw2', 'Busy Two', 'active', 'a@bw2.test', '{}'), ('bw3', 'Busy Three', 'active', 'a@bw3.test', '{}');
insert into association_flags (association_id, key, enabled) select a, 'pull_out_email', true from unnest('{bw1,bw2,bw3}'::text[]) a;
insert into people (email, name) select 'bw-' || n || '@x.test', 'Umpire ' || n from generate_series(0, 6) n;
insert into memberships (association_id, email, pid, active, approved) select a, 'bw-' || n || '@x.test', 'bw' || n || a, true, true from unnest('{bw1,bw2,bw3}'::text[]) a, generate_series(0, 6) n;
create temp table bw as select a, i, case when a = 'bw1' and i <= 60 then 0 else 1 + i % 6 end as u, 1 + i % 3 as d from (values ('bw1', 70), ('bw2', 30), ('bw3', 20)) v(a, many), generate_series(1, v.many) i;
grant select on bw to authenticated;
insert into rounds (association_id, id, published, start_date, end_date, data) select a, 'r', true, po_day(1)::date, po_day(20)::date,
  jsonb_build_object('publishedAlloc', jsonb_object_agg('g' || i, jsonb_build_object(po_day(d), jsonb_build_array(jsonb_build_object('p', 'bw' || u || a))))) from bw group by a;
insert into games (association_id, id, round_id, grade, home_name, away_name) select a, 'g' || i, 'r', 'B Grade', 'Home ' || i, 'Away' from bw;
insert into game_days (association_id, game_id, day_no, date, start_time, ground) select a, 'g' || i, 1, po_day(d)::date, '13:00', 'Oval' from bw;
select expect('NOT-2 the database says when a round was published', (select bool_and(published_stamp is not null) from rounds where association_id like 'bw%'));
set role authenticated;
do $$ declare r record; begin
  for r in select * from bw order by a, i loop
    perform as_user('bw-' || r.u || '@x.test');
    insert into withdrawals (association_id, id, email, pid, data, created_at) values (r.a, 'w' || r.i, 'bw-' || r.u || '@x.test', 'bw' || r.u || r.a,
      jsonb_build_object('games', jsonb_build_array(jsonb_build_object('roundId', 'r', 'gameId', 'g' || r.i, 'date', po_day(r.d)))), '2001-01-01');
  end loop;
end $$;
reset role; select as_user('po-own@x.test');
select expect('NOT-2 all 120 pull-outs saved and each has its email, 70 of one association and 60 of one person', (select count(*) = 120 from withdrawals where association_id like 'bw%') and (select count(*) = 120 and bool_and(state = 'waiting' and sender is null) from mail_queue where association_id like 'bw%'));
select expect('NOT-2 when a pull-out was made is the database''s to say, not the app''s', (select bool_and(created_at > now() - interval '1 hour') from withdrawals where association_id like 'bw%'));
set role authenticated; select as_user('bw-0@x.test');
insert into withdrawals (association_id, id, email, pid, data, created_at) values ('bw1', 'again', 'bw-0@x.test', 'bw0bw1', jsonb_build_object('games', jsonb_build_array(jsonb_build_object('roundId', 'r', 'gameId', 'g1', 'date', po_day(2)))), '2001-01-01');
reset role; select as_user('po-own@x.test'); select expect('NOT-2 a back-dated repeat makes no second email', (select count(*) = 120 from mail_queue where association_id like 'bw%'));
delete from withdrawals where association_id = 'bw1' and id in ('again', 'w1');
set role authenticated; select as_user('bw-0@x.test');
insert into withdrawals (association_id, id, email, pid, data) values ('bw1', 'again2', 'bw-0@x.test', 'bw0bw1', jsonb_build_object('games', jsonb_build_array(jsonb_build_object('roundId', 'r', 'gameId', 'g1', 'date', po_day(2)))));
reset role; select as_user('po-own@x.test'); select expect('NOT-2 ...nor after the first pull-out was removed', (select count(*) = 120 from mail_queue where association_id like 'bw%')); delete from withdrawals where id = 'again2';
-- paced, every association in turn, every one sent once
select send_pull_out_emails(); select expect('NOT-2 five at a time, and no association waits behind another', (select count(*) = 5 from net.posted) and (select count(distinct association_id) = 3 from mail_queue where state = 'asked'));
do $$ begin for n in 1..40 loop
  insert into net._http_response (id, status_code, content) select request, 200, '{}' from mail_queue where state = 'asked';
  perform send_pull_out_emails();
end loop; end $$;
select expect('NOT-2 all 120 accepted, each asked once with a key of its own', (select count(*) = 120 from mail_queue where association_id like 'bw%' and state = 'accepted' and tries = 1) and (select count(*) = 120 and count(distinct headers ->> 'Idempotency-Key') = 120 from net.posted));
select expect('NOT-2 each to its own association''s address', (select bool_and(body -> 'to' = jsonb_build_array('a@' || q.association_id || '.test')) from net.posted p join mail_queue q on q.request is null and p.headers ->> 'Idempotency-Key' like 'pull-out-' || q.id || '-%'));

-- the provider: outages, limits, lost answers, a run cut off
create function bw_wait(n int) returns void language sql as $$
  delete from public.mail_queue where association_id = 'bw2';
  insert into public.mail_queue (association_id, to_email, message, withdrawal_id, state, next_at)
    select 'bw2', 'a@bw2.test', jsonb_build_object('pid', 'bw' || u || a, 'games', jsonb_build_array(jsonb_build_object('gameId', 'g' || i, 'date', po_day(d)))), 'f' || i, 'waiting', now()
      from bw join public.games g on g.association_id = a and g.id = 'g' || i and not coalesce(g.removed, false) where a = 'bw2' order by i limit n $$;
delete from mail_queue where association_id in ('bw1', 'bw3'); delete from net.posted; delete from net._http_response; select bw_wait(30);
begin; select send_pull_out_emails(); rollback;
select expect('NOT-2 a run that is cut off leaves nothing asked and nothing half done', (select count(*) = 0 from net.posted) and (select count(*) = 30 from mail_queue where state = 'waiting' and association_id = 'bw2'));
select send_pull_out_emails(); insert into net._http_response (id, status_code, content) select request, 429, '{"name":"daily_quota_exceeded"}' from mail_queue where state = 'asked'; select send_pull_out_emails();
select expect('NOT-2 the day''s quota used up: nothing more is asked, and all 30 still wait', (select count(*) = 5 from net.posted) and (select count(*) = 30 from mail_queue where association_id = 'bw2' and state = 'waiting' and reason = 'Resend: the daily limit is used up'));
update mail_queue set created_at = now() - interval '2 hours' where association_id = 'bw2'; select send_pull_out_emails(); select send_pull_out_emails();
select expect('NOT-2 waiting an hour is seen among the reports, once', (select count(*) = 1 from feedback where email = 'pull-out-waiting' and association_id = 'bw2' and message like '%: 30.%daily limit%'));
update mail_queue set created_at = now() where association_id = 'bw2';
update mail_queue set asked_at = now() - interval '61 minutes' where asked_at is not null; update mail_queue set next_at = now() - interval '1 second' where state = 'waiting'; select send_pull_out_emails(); select send_pull_out_emails();
select expect('NOT-2 after an hour one is asked to see, not all', (select count(*) = 6 from net.posted) and (select count(distinct headers ->> 'Idempotency-Key') = 6 from net.posted));
insert into net._http_response (id, status_code, content) select request, 200, '{}' from mail_queue where state = 'asked'; select send_pull_out_emails();
select expect('NOT-2 capacity is back: the rest go', (select count(*) = 11 from net.posted) and (select count(*) = 1 from mail_queue where association_id = 'bw2' and state = 'accepted'));
delete from net.posted; delete from net._http_response; select bw_wait(1);
select send_pull_out_emails(); insert into net._http_response (id, status_code, content) select request, 429, '{"name":"monthly_quota_exceeded"}' from mail_queue where state = 'asked'; select send_pull_out_emails();
select expect('NOT-2 the month''s quota: looked at again in six hours', (select bool_and(state = 'waiting' and next_at > now() + interval '5 hours' and reason like '%monthly%') from mail_queue where association_id = 'bw2'));
update mail_queue set asked_at = now() - interval '7 hours', next_at = now() where association_id = 'bw2'; select send_pull_out_emails(); insert into net._http_response (id, status_code, content) select request, 429, '{"name":"rate_limit_exceeded"}' from mail_queue where state = 'asked'; select send_pull_out_emails();
select expect('NOT-2 too many a second: two minutes, with a new key as it was turned away unread', (select bool_and(state = 'waiting' and next_at between now() + interval '1 minute' and now() + interval '3 minutes') from mail_queue where association_id = 'bw2') and (select count(distinct headers ->> 'Idempotency-Key') = 2 from net.posted));
-- an answer lost: asked again with the same key, and not after the day Resend remembers it
select bw_wait(1); delete from net.posted; select send_pull_out_emails(); update mail_queue set asked_at = now() - interval '20 minutes' where association_id = 'bw2'; select send_pull_out_emails(); update mail_queue set next_at = now() where association_id = 'bw2'; select send_pull_out_emails();
select expect('NOT-2 no answer: asked again with the same key', (select count(*) = 2 and count(distinct headers ->> 'Idempotency-Key') = 1 from net.posted));
update mail_queue set asked_at = now() - interval '20 minutes', unsure_at = now() - interval '23 hours 1 minute' where association_id = 'bw2' and state = 'asked'; select send_pull_out_emails();
select expect('NOT-2 after a day without an answer it is given up, not risked twice', (select bool_and(state = 'failed' and reason like 'may have been sent%') from mail_queue where association_id = 'bw2') and (select count(*) = 1 from feedback where email = 'pull-out-emails' and association_id = 'bw2'));

-- in doubt (0085): the day is looked at again when the next try goes, however long ago it was planned. ask(): what one run sends; settle(): what Resend answered
create function in_doubt(hours numeric) returns void language sql as $$ delete from net.posted; delete from net._http_response; delete from public.feedback where email like 'pull-out%'; select public.bw_wait(1); update public.mail_queue set tries = 2, reason = 'no answer', asked_at = now() - hours * interval '1 hour', unsure_at = now() - hours * interval '1 hour', next_at = now() - interval '1 second', created_at = now() - (hours + 1) * interval '1 hour', to_email = (select a.notify_email from public.associations a where a.id = 'bw2') where association_id = 'bw2'; $$;
create function settle(code int, words text default null) returns text language sql as $$ insert into net._http_response (id, status_code, content) select request, code, words from public.mail_queue where state = 'asked' and association_id = 'bw2'; select public.send_pull_out_emails() $$;
create function one(q text) returns boolean language plpgsql as $$ declare ok boolean; begin execute 'select bool_and(' || q || ') and count(*) = 1 from public.mail_queue where association_id = ''bw2''' into ok; return ok; end $$;
select in_doubt(28); select send_pull_out_emails(); select expect('NOT-2 the first answer was lost, the next try was planned for hour 22 and comes up at hour 28: it does not go', (select count(*) = 0 from net.posted) and one($$state = 'failed' and reason = 'may have been sent: no answer for a day'$$)); select expect('NOT-2 ...and the owner is told to look', (select count(*) = 1 from feedback where email = 'pull-out-emails' and association_id = 'bw2' and message like '%may have been sent%'));
select in_doubt(22.9); select send_pull_out_emails(); select expect('NOT-2 within the day it goes, with the same key', (select count(*) = 1 and bool_and(headers ->> 'Idempotency-Key' !~ '-1$') from net.posted) and one($$state = 'asked'$$));
select in_doubt(20); update feature_flags set description = description where key = 'x'; update vault.secrets set name = 'resend_api_key_off' where name = 'resend_api_key'; select send_pull_out_emails(); select expect('NOT-2 no key for hours: it waits', one($$state = 'waiting' and reason = 'email is not set up'$$)); update mail_queue set unsure_at = now() - interval '4 days' where association_id = 'bw2'; update vault.secrets set name = 'resend_api_key' where name = 'resend_api_key_off'; select send_pull_out_emails();
select expect('NOT-2 ...and when the key is back days later, what is in doubt still does not go', (select count(*) = 0 from net.posted) and one($$state = 'failed' and reason like 'may have been sent%'$$));
select in_doubt(3); update associations set notify_email = 'other@bw2.test' where id = 'bw2'; select send_pull_out_emails(); select expect('NOT-2 in doubt, and the address has changed: the new one is not told what the old one may know', (select count(*) = 0 from net.posted) and one($$state = 'failed' and reason = 'may have been sent, to the address before'$$)); update associations set notify_email = 'b@bw2.test' where id = 'bw2';
delete from net.posted; select bw_wait(1); update associations set notify_email = 'other@bw2.test' where id = 'bw2'; select send_pull_out_emails(); select expect('NOT-2 never tried yet: it goes to the address there is now', (select count(*) = 1 and bool_and(body #>> '{to,0}' = 'other@bw2.test') from net.posted)); update associations set notify_email = 'b@bw2.test' where id = 'bw2';
select in_doubt(1); select send_pull_out_emails(); create temp table k1 as select headers ->> 'Idempotency-Key' k from net.posted; select settle(429, '{"name":"rate_limit_exceeded"}'); update mail_queue set next_at = now(), asked_at = now() - interval '3 minutes' where association_id = 'bw2'; select send_pull_out_emails(); select expect('NOT-2 in doubt, then too many a second: still the same key, as another could make it go twice', (select count(*) = 2 and count(distinct headers ->> 'Idempotency-Key') = 1 from net.posted)); drop table k1;
select settle(409, '{"name":"invalid_idempotent_request"}'); select expect('NOT-2 ...and "that key was used for other words" then proves nothing: for the owner to look up, not called accepted', one($$state = 'failed' and reason like 'may have been sent%'$$));
delete from net.posted; delete from net._http_response; select bw_wait(1); select send_pull_out_emails(); select settle(500); select expect('NOT-2 a 500 may have sent it: tried again, and in doubt', one($$state = 'waiting' and unsure_at is not null$$)); delete from net._http_response; select bw_wait(1); select send_pull_out_emails(); select settle(503); select expect('NOT-2 a 503 did not take it: tried again, without doubt', one($$state = 'waiting' and unsure_at is null$$));
update mail_queue set next_at = now(), created_at = now() - interval '3 days', asked_at = now() - interval '6 hours' where association_id = 'bw2'; update vault.secrets set updated_at = now() - interval '5 days' where name = 'pull_out_email_live'; delete from net.posted; select send_pull_out_emails(); select expect('NOT-2 Resend away for three days: what it never took is still tried while the game is ahead', (select count(*) = 1 from net.posted) and one($$state = 'asked'$$));
-- the database's own sender stands still: the request lies in its outbox, unsent
insert into net.http_request_queue (id) select request from mail_queue where state = 'asked' and association_id = 'bw2'; update mail_queue set asked_at = now() - interval '16 minutes' where association_id = 'bw2'; select send_pull_out_emails();
select expect('NOT-2 a request the database never sent is taken back, so it can''t go by itself hours later; it is not in doubt and is tried again', one($$state = 'waiting' and unsure_at is null and reason = 'the database could not send it yet'$$) and (select count(*) = 0 from net.http_request_queue));
select in_doubt(2); update vault.secrets set updated_at = now() where name = 'pull_out_email_live'; select send_pull_out_emails(); select expect('NOT-2 in doubt when sending is switched off: written down as that, not as never sent', (select count(*) = 0 from net.posted) and one($$state = 'failed' and reason like 'may have been sent%'$$)); update vault.secrets set updated_at = now() - interval '1 day' where name = 'pull_out_email_live';
select in_doubt(2); update association_flags set enabled = false where association_id = 'bw2'; update association_flags set enabled = true where association_id = 'bw2'; select expect('NOT-2 ...and the same when the association switches it off', one($$state = 'failed' and reason = 'switched off (may have been sent)'$$));
drop function in_doubt(numeric); drop function settle(int, text); drop function one(text);

-- stopped there and then: switched off and on again, the address taken out, suspended, the Vault word given anew
delete from net.posted; delete from net._http_response; delete from feedback where email like 'pull-out%';
select bw_wait(1); update association_flags set enabled = false where association_id = 'bw2'; update association_flags set enabled = true where association_id = 'bw2'; select send_pull_out_emails();
select expect('NOT-2 switched off and on again between two runs: it does not go', (select count(*) = 0 from net.posted) and (select bool_and(state = 'failed' and reason = 'switched off') from mail_queue where association_id = 'bw2'));
select bw_wait(1); update associations set notify_email = '' where id = 'bw2'; update associations set notify_email = 'b@bw2.test' where id = 'bw2'; select send_pull_out_emails();
select expect('NOT-2 address taken out and another put in: it does not go to the new one', (select count(*) = 0 from net.posted) and (select bool_and(state = 'failed' and reason = 'no address') from mail_queue where association_id = 'bw2'));
select bw_wait(1); update associations set plan = 'suspended' where id = 'bw2'; select expect('NOT-2 ASC-6 suspended: what waits is stopped', (select bool_and(state = 'failed' and reason like '%suspended') from mail_queue where association_id = 'bw2')); update associations set plan = 'active' where id = 'bw2';
select bw_wait(1); select send_pull_out_emails(); update association_flags set enabled = false where association_id = 'bw2'; update association_flags set enabled = true where association_id = 'bw2';
insert into net._http_response (id, status_code) select request, 503 from mail_queue where state = 'asked'; select send_pull_out_emails(); select expect('NOT-2 switched off while a try was on its way: no second try', (select bool_and(state = 'failed' and reason = 'switched off') from mail_queue where association_id = 'bw2') and (select count(*) = 1 from net.posted));
delete from net.posted; select bw_wait(3); update mail_queue set created_at = now() - interval '2 hours' where state = 'waiting'; update vault.secrets set updated_at = now() - interval '1 hour' where name = 'pull_out_email_live'; select send_pull_out_emails();
select expect('NOT-2 what waited from before sending was last switched on is never sent', (select count(*) = 0 from net.posted) and (select count(*) = 3 from mail_queue where state = 'test' and reason like 'from before%'));

-- too late to be any use
update vault.secrets set updated_at = now() - interval '1 day' where name = 'pull_out_email_live'; delete from feedback where email like 'pull-out%';
select bw_wait(3);
update games set removed = true where association_id = 'bw2' and id = (select message -> 'games' -> 0 ->> 'gameId' from mail_queue where association_id = 'bw2' and state = 'waiting' order by id limit 1);
update mail_queue set reason = 'Resend said 503', tries = 2, next_at = now() + interval '3 hours' where id = (select max(id) from mail_queue where association_id = 'bw2' and state = 'waiting');
create temp table late as select message -> 'games' -> 0 as g, id from mail_queue where association_id = 'bw2' and state = 'waiting' order by id desc limit 1;
update mail_queue set message = jsonb_set(message, '{games,0,date}', to_jsonb(po_day(-1))) where id = (select id from late); select send_pull_out_emails();
select expect('NOT-2 a game that is gone or over: expired, not sent, and one that was delayed is reported', (select count(*) = 2 from mail_queue where association_id = 'bw2' and state = 'expired') and (select count(*) = 1 from feedback where email = 'pull-out-emails' and message like '%never accepted%') and (select count(*) = 1 from net.posted)); drop table late;
-- over three hours after the start, on the day itself
select bw_wait(1); create temp table one as select id, message -> 'games' -> 0 ->> 'gameId' as g from mail_queue where association_id = 'bw2' and state = 'waiting';
update game_days set date = assoc_today('bw2'), start_time = to_char((now() at time zone assoc_zone('bw2'))::time - interval '4 hours', 'HH24:MI') where association_id = 'bw2' and game_id = (select g from one);
update mail_queue set message = jsonb_set(message, '{games,0,date}', to_jsonb(assoc_today('bw2')::text)) where id = (select id from one);
select expect('NOT-2 on the day, three hours after the start, there is nothing left to say', extract(hour from now() at time zone assoc_zone('bw2')) < 4 or pull_out_email((select id from one), 'x') is null);
update game_days set start_time = to_char((now() at time zone assoc_zone('bw2'))::time, 'HH24:MI') where association_id = 'bw2' and game_id = (select g from one);
select expect('NOT-2 ...and just started, there is', pull_out_email((select id from one), 'x') is not null); drop table one;
-- a fault while the games are worked out: the pull-out stands and the miss is on record
create function bw_break() returns trigger language plpgsql as $$ begin if new.state = 'waiting' then raise exception 'made up'; end if; return new; end $$;
create trigger bw_break before insert on mail_queue for each row execute function bw_break();
set client_min_messages = error; set role authenticated; select as_user('bw-1@x.test');
insert into withdrawals (association_id, id, email, pid, data) select 'bw3', 'broken', 'bw-1@x.test', 'bw1bw3', jsonb_build_object('games', jsonb_build_array(jsonb_build_object('roundId', 'r', 'gameId', 'g' || i, 'date', po_day(d)))) from bw where a = 'bw3' and u = 1 order by i limit 1;
reset role; select as_user('po-own@x.test'); set client_min_messages = notice; drop trigger bw_break on mail_queue; delete from mail_queue where withdrawal_id = 'broken';
drop function bw_break(); drop function bw_wait(int); drop table bw;
delete from mail_queue where association_id like 'bw%'; delete from withdrawals where association_id like 'bw%';
-- ASC-4: whose address it is, and that it is one
set role authenticated; select as_user('po-f@x.test'); update associations set notify_email = 'allocate.now@club.org.au' where id = 'po'; select expect('ASC-4 a Full Admin sets the address', (select notify_email from associations where id = 'po') = 'allocate.now@club.org.au');
do $$ declare a text; begin foreach a in array array['x', 'a@b', 'a b@c.test', 'a@b.test,c@d.test', 'A <a@b.test>', 'a@b.test' || chr(10) || 'Bcc: c@d.test', '@b.test', repeat('a', 120) || '@b.test', 'a@-b.test', 'a@b..test'] loop perform denied('ASC-4 not an address: ' || left(a, 30), format('update associations set notify_email = %L where id = %L', a, 'po')); end loop; end $$;
update associations set notify_email = '' where id = 'po'; select expect('ASC-4 and takes it out again', (select notify_email from associations where id = 'po') = '');
select as_user('po-l@x.test'); select denied('ASC-4 an admin who is not a Full Admin does not', $$update associations set notify_email = 'mine@x.test' where id = 'po'$$); select as_user('po2-f@x.test'); select expect('ASC-4 nor one of another association', rows_changed($$update associations set notify_email = 'mine@x.test' where id = 'po'$$) = 0);
reset role; select as_user('po-own@x.test'); alter table associations disable trigger check_notify_email; update associations set notify_email = 'odd one' where id = 'po'; alter table associations enable trigger check_notify_email;
set role authenticated; select as_user('po-f@x.test'); update associations set name = 'Renamed' where id = 'po'; select expect('ASC-4 an odd address from before stops nothing else', (select name from associations where id = 'po') = 'Renamed');
reset role; select as_user(''); delete from feedback where email = 'pull-out-emails'; select drop_associations('po', 'po2', 'po3'); delete from people where email like 'po-%'; delete from platform_admins where email = 'po-own@x.test'; delete from vault.secrets where name in ('resend_api_key', 'feedback_from', 'pull_out_email_live'); delete from net._http_response;
create or replace function net.http_post(url text, body jsonb default null, params jsonb default null, headers jsonb default null, timeout_milliseconds int default 0) returns bigint language sql as $$ select 1::bigint $$; drop table net.posted;
drop function pull(text, text, text, int, text), po_mail(text), po_count(text), po_day(int), answer(int, text), due();
