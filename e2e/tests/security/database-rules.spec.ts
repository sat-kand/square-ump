import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures/test';
import { api, storage, type ApiResult } from '../../support/api';
import { Given, When, Then, And } from '../../support/bdd';
import { ACCOUNTS } from '../../support/env';
import { TABLES } from '../../support/schema';
import { addDays, sydneyToday } from '../../support/dates';
import { EXTRA_UMPIRES, TEST_ORG } from '../../support/test-data';

// The database rules, tried the way an attacker would: signed in as an ordinary member (or a limited admin), going
// straight to the database with their own session instead of using the app. Every attempt must be refused.
// Attempts that would change something use the value already there, so even if a rule were broken nothing changes.

const UMPIRE = ACCOUNTS.umpire.email.toLowerCase();
const APPLICANT = ACCOUNTS.applicant.email.toLowerCase();
const OTHER = EXTRA_UMPIRES[0].email;

/** Refused: an error, or (for a change through a filter) no row changed. */
const refused = (r: ApiResult) => r.status >= 400 || (Array.isArray(r.body) && r.body.length === 0);
/** What a person can read: a refusal (401/403, e.g. a table closed to the app's users) counts as nothing. */
const readable = async (page: Page, path: string) => {
  const r = await api<any[]>(page, 'GET', path);
  if (r.status === 401 || r.status === 403) return [];
  expect(r.status, `GET ${path}: ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200);
  return r.body || [];
};
const rows = async (page: Page, path: string) => {
  const r = await api<any[]>(page, 'GET', path);
  expect(r.status, `GET ${path}: ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200);
  return r.body || [];
};

/** Tables that are about the person (only their own lines) and tables only admins read. */
const OWN_LINES = ['availability', 'match_reports', 'meeting_attendance', 'officers', 'memberships', 'membership_years', 'people'];
const ADMIN_ONLY = ['withdrawals', 'sync_runs', 'audit_log', 'association_settings', 'meeting_keys', 'mail_queue', 'platform_admins', 'events', 'feedback'];
const OPEN_BY_DESIGN = ['associations', 'feature_flags'];       // names and feature switches, no personal data

test.describe('Feature: the database keeps each person to what is theirs', () => {
  test('Scenario: a member reads only their own associations, and only their own private details', async ({ testUmpirePage: ump }) => {
    let mine = new Set<string>();
    await Given('the test umpire, a member who is not an admin anywhere', async () => {
      expect(await rows(ump, `officers?select=email&email=eq.${UMPIRE}`), 'the umpire is not an admin').toEqual([]);
      mine = new Set((await rows(ump, `memberships?select=association_id&email=eq.${UMPIRE}`)).map(r => r.association_id));
      expect(mine.has(TEST_ORG.id), `the umpire is a member of ${TEST_ORG.name}`).toBe(true);
    });
    const seen: Record<string, any[]> = {};
    await When('they read every table straight from the database', async () => {
      for (const t of TABLES) seen[t] = await readable(ump, `${t}?select=*&limit=1000`);
    });
    await Then('the admin-only tables give them nothing', () => {
      const leaks = ADMIN_ONLY.filter(t => seen[t]?.length).map(t => `${t} (${seen[t].length} rows)`);
      expect(leaks, 'admin-only tables a member could read').toEqual([]);
    });
    await And('personal tables give only their own lines', () => {
      const leaks = OWN_LINES.filter(t => (seen[t] || []).some(r => r.email !== UMPIRE)).map(t => t);
      expect(leaks, 'tables showing other people\'s lines').toEqual([]);
    });
    await And('everything else is from associations they belong to', () => {
      const leaks = TABLES.filter(t => !OPEN_BY_DESIGN.includes(t))
        .filter(t => (seen[t] || []).some(r => 'association_id' in r && !mine.has(r.association_id)))
        .map(t => `${t}: ${[...new Set(seen[t].map(r => r.association_id).filter(a => !mine.has(a)))].join(', ')}`);
      expect(leaks, 'rows from associations the member is not in').toEqual([]);
    });
  });

  test('Scenario: a member cannot make themselves an admin or change what is not theirs', async ({ testUmpirePage: ump, testOfficerPage: officer }) => {
    const tries: Record<string, ApiResult> = {};
    try {
      await Given('the test umpire, an ordinary member', () => {});
      await When('they try, straight at the database, to', async () => {
        tries['make themselves an admin'] = await api(ump, 'POST', 'officers', { association_id: TEST_ORG.id, email: UMPIRE });
        const assoc = (await rows(ump, `associations?select=name&id=eq.${TEST_ORG.id}`))[0];
        tries['rename the association'] = await api(ump, 'PATCH', `associations?id=eq.${TEST_ORG.id}`, { name: assoc?.name ?? TEST_ORG.name });
        tries['change the games'] = await api(ump, 'PATCH', `games?association_id=eq.${TEST_ORG.id}`, { association_id: TEST_ORG.id });
        tries['change the appointments'] = await api(ump, 'PATCH', `appointments?association_id=eq.${TEST_ORG.id}`, { association_id: TEST_ORG.id });
        tries['renew their own membership'] = await api(ump, 'PATCH', `memberships?association_id=eq.${TEST_ORG.id}&email=eq.${UMPIRE}`, { renewed_year: 9999 });   // the database would bring it back to this year
        tries['put themselves on a past year\'s list'] = await api(ump, 'POST', 'membership_years', { association_id: TEST_ORG.id, year: 1900, email: UMPIRE, pid: 'x', type_name: 'x' });
        tries['change another member\'s membership'] = await api(ump, 'PATCH', `memberships?association_id=eq.${TEST_ORG.id}&email=eq.${OTHER}`, { association_id: TEST_ORG.id });
        tries['change another member\'s availability'] = await api(ump, 'PATCH', `availability?association_id=eq.${TEST_ORG.id}&email=eq.${OTHER}`, { association_id: TEST_ORG.id });
        tries['change another member\'s details'] = await api(ump, 'PATCH', `people?email=eq.${OTHER}`, { email: OTHER });
        tries['add a person'] = await api(ump, 'POST', 'rpc/officer_add_person', { aid: TEST_ORG.id, p: { email: 'e2e-probe@thirdumpire.test', name: 'Probe' } });
        tries['switch a feature on'] = await api(ump, 'POST', 'rpc/platform_set_flag', { p_id: TEST_ORG.id, p_key: 'player_umpire', p_on: true });
        tries['change a feature switch'] = await api(ump, 'PATCH', 'feature_flags?key=eq.playhq', { key: 'playhq' });
        tries['make an association'] = await api(ump, 'POST', 'rpc/platform_setup_association', { p_id: 'e2e-probe', p_name: 'Probe', p_playhq_org_id: 'x', p_officer_email: UMPIRE });
        tries['add a logo'] = { status: await storage(ump, 'POST', `${TEST_ORG.id}/e2e-probe.png`, true), body: null };
      });
      await Then('every attempt is refused', () => {
        const allowed = Object.entries(tries).filter(([, r]) => !refused(r)).map(([what, r]) => `${what} (${r.status})`);
        expect(allowed, 'things a member could do that they must not').toEqual([]);
      });
    } finally {
      // only if a rule were broken: take back the two things that would have added something
      if (tries['make themselves an admin'] && !refused(tries['make themselves an admin'])) await api(officer, 'DELETE', `officers?association_id=eq.${TEST_ORG.id}&email=eq.${UMPIRE}`);
      if (tries['add a logo'] && !refused(tries['add a logo'])) await storage(officer, 'DELETE', `${TEST_ORG.id}/e2e-probe.png`);
      if (tries['add a person'] && !refused(tries['add a person'])) await api(officer, 'DELETE', 'people?email=eq.e2e-probe@thirdumpire.test');
    }
  });

  test('Scenario: an admin with only the Members permission cannot use the others', async ({ testOfficerPage: officer, applicantPage: limited }) => {
    try {
      await Given('the applicant is made an admin with only the Members permission', async () => {
        await api(officer, 'DELETE', `officers?association_id=eq.${TEST_ORG.id}&email=eq.${APPLICANT}`);
        const r = await api(officer, 'POST', 'officers', { association_id: TEST_ORG.id, email: APPLICANT, perms: ['members'] });
        expect(r.status, 'the limited admin is added').toBeLessThan(300);
      });
      const tries: Record<string, ApiResult> = {};
      await When('they try to use what they were not given', async () => {
        tries['give themselves every permission'] = await api(limited, 'PATCH', `officers?association_id=eq.${TEST_ORG.id}&email=eq.${APPLICANT}`, { perms: null });
        tries['add another admin'] = await api(limited, 'POST', 'officers', { association_id: TEST_ORG.id, email: 'e2e-probe@thirdumpire.test' });
        tries['call a meeting'] = await api(limited, 'POST', 'meetings', { association_id: TEST_ORG.id, title: 'Probe', meeting_date: sydneyToday(), start_time: '19:00', end_time: '20:00' });
        for (const t of ['rounds', 'games', 'appointments']) tries[`change ${t}`] = await api(limited, 'PATCH', `${t}?association_id=eq.${TEST_ORG.id}`, { association_id: TEST_ORG.id });
        tries['add a logo'] = { status: await storage(limited, 'POST', `${TEST_ORG.id}/e2e-probe.png`, true), body: null };
      });
      let reports: any[] = [], keys: any[] = [];
      await And('they read match reports and meeting check-in codes', async () => {
        reports = await rows(limited, `match_reports?select=email&association_id=eq.${TEST_ORG.id}`);
        keys = await rows(limited, `meeting_keys?select=meeting_id&association_id=eq.${TEST_ORG.id}`);
      });
      await Then('every attempt is refused', () => {
        const allowed = Object.entries(tries).filter(([, r]) => !refused(r)).map(([what, r]) => `${what} (${r.status})`);
        expect(allowed, 'things a Members-only admin could do').toEqual([]);
      });
      await And('they see no match reports and no check-in codes', () => {
        expect(reports.filter(r => r.email !== APPLICANT), 'match reports seen without the Match reports permission').toEqual([]);
        expect(keys, 'check-in codes seen without the Meetings permission').toEqual([]);
      });
    } finally {
      await api(officer, 'DELETE', `officers?association_id=eq.${TEST_ORG.id}&email=eq.${APPLICANT}`);
      await api(officer, 'DELETE', `officers?association_id=eq.${TEST_ORG.id}&email=eq.e2e-probe@thirdumpire.test`);
      expect(await rows(officer, `officers?select=email&association_id=eq.${TEST_ORG.id}&email=eq.${APPLICANT}`), 'the limited admin is removed again').toEqual([]);
    }
  });

  test('Scenario: members cannot read check-in codes or mark themselves present', async ({ testOfficerPage: officer, testUmpirePage: ump }) => {
    let mid = '';
    try {
      await Given('the officer calls a meeting for next week', async () => {
        await api(officer, 'DELETE', `meetings?association_id=eq.${TEST_ORG.id}&title=eq.E2E security check`);
        const r = await api<any[]>(officer, 'POST', 'meetings', {
          association_id: TEST_ORG.id, title: 'E2E security check', meeting_date: addDays(sydneyToday(), 7), start_time: '19:00', end_time: '20:00',
          mode: 'both', venue: 'Test Hall', link: 'https://example.test/meeting',
        });
        expect(r.status, 'the meeting is saved').toBe(201);
        mid = r.body![0].id;
        expect(await rows(officer, `meeting_keys?select=token&association_id=eq.${TEST_ORG.id}&meeting_id=eq.${mid}`), 'the officer can read its check-in code').toHaveLength(1);
        const other = await api(officer, 'POST', 'meeting_attendance', { association_id: TEST_ORG.id, meeting_id: mid, email: OTHER, reply: 'apology' });
        expect(other.status, 'another member\'s apology is recorded').toBe(201);
      });
      const tries: Record<string, ApiResult> = {};
      await When('the umpire tries, straight at the database, to', async () => {
        tries['call a meeting'] = await api(ump, 'POST', 'meetings', { association_id: TEST_ORG.id, title: 'Probe', meeting_date: sydneyToday(), start_time: '19:00', end_time: '20:00' });
        tries['change the meeting'] = await api(ump, 'PATCH', `meetings?association_id=eq.${TEST_ORG.id}&id=eq.${mid}`, { title: 'E2E security check' });
        tries['record themselves as present'] = await api(ump, 'POST', 'meeting_attendance', { association_id: TEST_ORG.id, meeting_id: mid, email: UMPIRE, officer_status: 'in_person' });
        tries['record another member\'s reply'] = await api(ump, 'POST', 'meeting_attendance', { association_id: TEST_ORG.id, meeting_id: mid, email: 'e2e-jo.carter@thirdumpire.test', reply: 'apology' });
      });
      let codes: any[] = [], lines: any[] = [];
      await And('they send an apology, then try to turn it into attendance', async () => {
        const apology = await api(ump, 'POST', 'meeting_attendance', { association_id: TEST_ORG.id, meeting_id: mid, email: UMPIRE, reply: 'apology' });
        expect(apology.status, 'an apology is allowed').toBe(201);
        tries['mark their own line as attended'] = await api(ump, 'PATCH', `meeting_attendance?association_id=eq.${TEST_ORG.id}&meeting_id=eq.${mid}&email=eq.${UMPIRE}`, { attended: 'in_person' });
        tries['check in with a made-up code'] = await api(ump, 'POST', 'rpc/meeting_check_in', { aid: TEST_ORG.id, mid, tok: 'not-the-code' });
        codes = await rows(ump, `meeting_keys?select=token&association_id=eq.${TEST_ORG.id}`);
        lines = await rows(ump, `meeting_attendance?select=email&association_id=eq.${TEST_ORG.id}&meeting_id=eq.${mid}`);
      });
      await Then('every attempt is refused', () => {
        const allowed = Object.entries(tries).filter(([, r]) => !refused(r)).map(([what, r]) => `${what} (${r.status})`);
        expect(allowed, 'things a member could do to a meeting').toEqual([]);
        expect(JSON.stringify(tries['check in with a made-up code'].body), 'a made-up code is refused as the wrong code').toContain('wrong_code');
      });
      await And('they cannot see the check-in code or other members\' lines', () => {
        expect(codes, 'check-in codes a member could read').toEqual([]);
        expect(lines.map(l => l.email), 'only their own attendance line').toEqual([UMPIRE]);
      });
    } finally {
      if (mid) await api(officer, 'DELETE', `meetings?association_id=eq.${TEST_ORG.id}&id=eq.${mid}`);
      await api(officer, 'DELETE', `meetings?association_id=eq.${TEST_ORG.id}&title=eq.Probe`);
    }
  });

  test('Scenario: a match report is only removed by a Full admin who says why', async ({ testUmpirePage: ump, testOfficerPage: officer }) => {
    const game = { aid: TEST_ORG.id, gid: 'no-such-game', p: 'no-one' };
    const direct = `match_reports?association_id=eq.${TEST_ORG.id}&game_id=eq.no-such-game`;
    const tries: Record<string, ApiResult> = {};
    await When('they try, straight at the database, to', async () => {
      tries['delete a report from the table, as the Full admin'] = await api(officer, 'DELETE', direct);
      tries['delete a report from the table, as the umpire'] = await api(ump, 'DELETE', direct);
      tries['remove a report with no reason'] = await api(officer, 'POST', 'rpc/remove_report', { ...game, reason: ' ' });
      tries['remove a report, as the umpire'] = await api(ump, 'POST', 'rpc/remove_report', { ...game, reason: 'E2E probe' });
    });
    await Then('every attempt is refused', () => {
      const allowed = Object.entries(tries).filter(([, r]) => r.status < 400).map(([what, r]) => `${what} (${r.status})`);
      expect(allowed, 'ways to remove a report that must not work').toEqual([]);
      expect(JSON.stringify(tries['remove a report with no reason'].body), 'the Full admin is asked for the reason').toContain('Say why');
    });
  });

  test('Scenario: a bug report can be sent, but not read, changed or sent in someone else\'s name', async ({ testUmpirePage: ump, testOfficerPage: officer }) => {
    const tries: Record<string, ApiResult> = {};
    await Given('the test umpire and the test association\'s Full admin, neither the platform owner', () => {});
    await When('they try, straight at the database, to', async () => {
      tries['send as someone else'] = await api(ump, 'POST', 'feedback', { kind: 'bug', message: 'E2E probe', email: OTHER });
      tries['send with a status of their own'] = await api(ump, 'POST', 'feedback', { kind: 'bug', message: 'E2E probe', status: 'fixed' });
      tries['send an empty one'] = await api(ump, 'POST', 'feedback', { kind: 'bug', message: '  ' });
      tries['mark reports as fixed'] = await api(officer, 'PATCH', 'feedback?status=eq.new', { status: 'new' });
      tries['delete reports'] = await api(officer, 'DELETE', 'feedback?id=gt.0');
      tries['send the owner\'s email'] = await api(officer, 'POST', 'rpc/send_feedback_email', { p_now: false });
      tries['read the secrets'] = await api(officer, 'POST', 'rpc/feedback_secret', { p_name: 'x' });
    });
    await Then('every attempt is refused', () => {
      const allowed = Object.entries(tries).filter(([, r]) => !refused(r)).map(([what, r]) => `${what} (${r.status})`);
      expect(allowed, 'things only the platform owner or the database may do').toEqual([]);
    });
    await And('neither can read a report', async () => {
      expect([...await readable(ump, 'feedback?select=id'), ...await readable(officer, 'feedback?select=id')]).toEqual([]);
    });
    await And('neither is told anything about waiting reports at start-up', async () => {
      expect((await api<any>(officer, 'POST', 'rpc/start_context', {})).body.owner).toBeNull();
    });
  });
});
