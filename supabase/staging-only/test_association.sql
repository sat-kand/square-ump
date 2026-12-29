-- STAGING ONLY. Run once in the STAGING Supabase project's SQL editor (never the live project).
-- Creates "Third Umpire Test Association" (id testassoc) for the end-to-end tests, so they do not depend on Parramatta's
-- season dates. Safe to run again: nothing is changed if it already exists.
--
-- The test accounts are the ones the tests already use:
--   test-officer@thirdumpire.test   an admin (officer) of the test association
--   test-umpire@thirdumpire.test    an approved member of it
--   test-applicant@thirdumpire.test asks to join it during the test, and is removed again afterwards
-- Its fixtures are made up by the test itself on each run (dated from today), so there is nothing else to load.

insert into associations (id, name, plan, playhq_org_id, timezone, week_start, created_by, config)
values ('testassoc', 'Third Umpire Test Association', 'trial', '00000000-0000-4000-8000-00000000e2e0', 'Australia/Sydney', 1, 'oxleytech@gmail.com',
        '{"timezone":"Australia/Sydney",
          "joining":{"open":true,"fields":{"dob":"required","phone":"required","address":"off","accreditation":"optional","accreditationProvider":"optional"},"membershipRequired":true}}'::jsonb)
on conflict (id) do nothing;

-- Marked as connected to PlayHQ (its own key is faked by the tests), since there is no shared key to fall back on.
update associations set playhq_linked = true where id = 'testassoc';

insert into officers (association_id, email)
values ('testassoc', 'test-officer@thirdumpire.test'), ('testassoc', 'oxleytech@gmail.com')
on conflict do nothing;

insert into memberships (association_id, email, pid, active, approved, member_since)
values ('testassoc', 'test-umpire@thirdumpire.test', 'p-test-umpire', true, true, current_date)
on conflict do nothing;

select a.id, a.name, (select count(*) from officers o where o.association_id = a.id) as officers,
       (select count(*) from memberships m where m.association_id = a.id) as members
from associations a where a.id = 'testassoc';

-- PlayHQ is off for every association (migration 0022), as in production. The test association has it on so the end-to-end
-- tests can still cover connecting and syncing, against the faked PlayHQ function (e2e/support/fake-playhq.ts).
update feature_flags set enabled_by_default = false where key = 'playhq';
select platform_set_flag('testassoc', 'playhq', true);

-- ===== The second one (id testassoc2), for the tests that only need coming rounds =====
-- Two groups of tests run at the same time, so each has an association of its own (e2e/playwright.config.ts). The same test
-- officer and umpire, no one else. Safe to run again: nothing is changed if it already exists.
insert into associations (id, name, plan, playhq_org_id, timezone, week_start, created_by, config)
select 'testassoc2', 'Third Umpire Allocation Tests', 'trial', '00000000-0000-4000-8000-00000000e2e1', timezone, week_start, created_by,
       '{"timezone":"Australia/Sydney","joining":{"open":false,"fields":{"dob":"required","phone":"required","address":"off","accreditation":"optional","accreditationProvider":"optional"},"membershipRequired":true}}'::jsonb
from associations where id = 'testassoc'
on conflict (id) do nothing;
update associations set playhq_linked = true where id = 'testassoc2';
insert into officers (association_id, email) values ('testassoc2', 'test-officer@thirdumpire.test') on conflict do nothing;
insert into memberships (association_id, email, pid, active, approved, member_since)
values ('testassoc2', 'test-umpire@thirdumpire.test', 'p-test-umpire', true, true, current_date) on conflict do nothing;
select platform_set_flag('testassoc2', 'playhq', true);

select a.id, a.name, a.plan, (select count(*) from officers o where o.association_id = a.id) as officers,
       (select count(*) from memberships m where m.association_id = a.id) as members
from associations a where a.id like 'testassoc%' order by a.id;
