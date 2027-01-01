-- The made-up people of the local tests (e2e/local), and "Parramatta", which the smoke tests look at on staging. Nobody here is real.
-- Run on a throwaway database, before supabase/staging-only/test_association.sql.
insert into auth.users (id, email) select (substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21))::uuid, e
  from (select e, md5(e) h from unnest(array['test-officer@thirdumpire.test','test-umpire@thirdumpire.test','test-applicant@thirdumpire.test','oxleytech@gmail.com']) e) x on conflict do nothing;
insert into people (email, first_name, last_name, name, dob, phone) values ('test-officer@thirdumpire.test','Test','Officer','Test Officer','1980-01-01','0400000001'),
  ('test-umpire@thirdumpire.test','Test','Umpire','Test Umpire','1985-01-01','0400000002'), ('test-applicant@thirdumpire.test','Test','Applicant','Test Applicant','1990-01-01','0400000003') on conflict do nothing;
-- They have agreed to the Terms, whichever version is in use.
do $$ begin insert into terms_acceptances (email, version) select p.email, max(v.version) from people p, terms_versions v where v.version ~ '^\d{4}-\d\d-\d\d$' group by 1 on conflict do nothing;
  exception when undefined_table then null; end $$;                 -- a database from before there were any (fit.mjs)
insert into associations (id, name, plan, timezone, site, config) values ('pdca', 'Parramatta District Cricket Umpires Association', 'trial', 'Australia/Sydney', 'pdcua',
  '{"timezone":"Australia/Sydney","fixtureSource":"manual","groups":[{"key":"senior","name":"Senior"}],"gradeGroups":{"Made Up Grade 1":"senior","Made Up Grade 2":"senior"},"gradeComps":{"Made Up Grade 1":"Made Up Competition","Made Up Grade 2":"Made Up Competition"},"joining":{"open":true,"fields":{"dob":"required","phone":"required"},"membershipRequired":true}}') on conflict do nothing;
insert into officers (association_id, email) values ('pdca', 'test-officer@thirdumpire.test') on conflict do nothing;
insert into memberships (association_id, email, pid, active, approved, member_since) values ('pdca', 'test-umpire@thirdumpire.test', 'p-test-umpire', true, true, current_date) on conflict do nothing;
-- One coming round, so that Allocate has something to show; and staging's own switches (docs/TELEMETRY.md).
insert into seasons (association_id, id, name, data) values ('pdca', 's1', 'Season', jsonb_build_object('id','s1','name','Season','manual',true,'calendar',jsonb_build_array(jsonb_build_object('comp','senior','dates',jsonb_build_array(to_char(current_date + 7,'YYYY-MM-DD')))))) on conflict do nothing;
insert into rounds (association_id, id, comp, title, start_date, end_date, published, data) values ('pdca', 'senior-2030-01-05', 'senior', 'Round 1', current_date + 7, current_date + 7, false, jsonb_build_object('dates', jsonb_build_array(to_char(current_date + 7,'YYYY-MM-DD')), 'season', jsonb_build_object('id','s1'), 'grades', jsonb_build_array('Made Up Grade 1'), 'picked', 1)) on conflict do nothing;
insert into games (association_id, id, round_id, grade, comp, round_name, format, home_name, away_name, status, slots, extra) values ('pdca', 'made-up-g1', 'senior-2030-01-05', 'Made Up Grade 1', 'senior', 'Round 1', 'One Day', 'Made Up Home', 'Made Up Away', 'UPCOMING', 2, '{}') on conflict do nothing;
insert into game_days (association_id, game_id, day_no, date, start_time, ground) values ('pdca', 'made-up-g1', 1, current_date + 7, '13:00', 'Made Up Oval') on conflict do nothing;
update feature_flags set enabled_by_default = true where key in ('telemetry_errors', 'telemetry_usage', 'telemetry_diagnostics');
