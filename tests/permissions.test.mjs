// The rules of docs/security/PERMISSION-MATRIX.md that the app keeps, and those the PlayHQ function keeps on the server.
// The database's own are in supabase/tests/permissions.sql. "[RULE may]" and "[RULE may not]" in a test's name are read by
// supabase/tests/coverage.mjs, here and in the other tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { canOpen, isFullAdmin, permsAllow, PERM_KEYS } from '../js/perms.js';
import { barred, setMembershipRequired, slotOptions } from '../js/logic.js';
import { newDatesAcross } from '../js/notify.js';
import { createSupabaseStore } from '../js/store-supabase.js';

const S = perms => ({ isAdmin: true, perms });
const FULL = null, member = { isAdmin: false, perms: null };

// Each page, with the permissions that open it. Everyone else is kept out, a member included.
const PAGES = {
  '/allocate': ['allocate'], '/allocate/past': ['allocate'], '/round/r1': ['allocate'], '/availability': ['availability'], '/members': ['members'],
  '/reports': ['reports'], '/settings/match-reports': ['reports'], '/settings/membership-form': ['members'], '/meetings': ['meetings'], '/meeting/m1': ['meetings'], '/member/p1': ['members', 'allocate', 'availability'], '/settings': [],
};
test('[EXP-2 may] [STA-2 may] a page, and the lists downloaded from it, opens for the permission it needs and for a Full Admin', () => {
  for (const [path, needs] of Object.entries(PAGES)) {
    assert.ok(canOpen(S(FULL), path), `Full Admin ${path}`);
    for (const p of needs) assert.ok(canOpen(S([p]), path), `${p} ${path}`);
  }
});
test('[EXP-2 may not] [STA-2 may not] ...and for no other: one permission at a time, all the others together, none, or a member', () => {
  for (const [path, needs] of Object.entries(PAGES)) {
    const others = PERM_KEYS.filter(p => !needs.includes(p));
    for (const p of others) assert.ok(!canOpen(S([p]), path), `${p} ${path}`);
    assert.ok(!canOpen(S(others), path), `everything but its own: ${path}`);
    assert.ok(!canOpen(S([]), path) && !canOpen(member, path), `none, or a member: ${path}`);
  }
});
test('Publish counts only together with Allocate', () => {
  assert.equal(permsAllow(['publish'], 'publish'), false);
  assert.equal(permsAllow(['allocate'], 'publish'), false);
  assert.equal(permsAllow(['allocate', 'publish'], 'publish'), true);
});

test('[SR-21] permissions that could not be read open nothing, and are never those of a Full Admin', async () => {
  for (const perms of [undefined, [], '', 'allocate']) for (const path of Object.keys(PAGES)) assert.ok(!canOpen(S(perms), path), `${JSON.stringify(perms)} ${path}`);
  assert.equal(isFullAdmin(S(undefined)), false); assert.equal(isFullAdmin(S(null)), true);
  for (const answer of [{ data: null, error: { message: 'no network' } }, { data: null, error: null }]) {
    const table = a => { const q = new Proxy({}, { get: (_, k) => (k === 'then' ? (ok, no) => Promise.resolve(a).then(ok, no) : k === 'maybeSingle' ? async () => a : () => q) }); return q; };
    const store = await createSupabaseStore({ url: 'u', anonKey: 'k' }, { createClient: () => ({ from: t => table(t === 'officers' ? answer : { data: [], error: null }), rpc: async fn => ({ data: fn === 'own_associations' ? [{ id: 'a', name: 'A', config: {} }] : null, error: null }),
      auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getSession: async () => ({ data: { session: null } }) } }) });
    await store.useOrg('a');
    assert.deepEqual(await store.getMyPerms('p@x.test'), []);
  }
});

const answers = { a: { days: { 'k:2026-11-21': 'yes' } } };
const game = { id: 'g1', comp: 'k', grade: 'A', slots: 1, days: [{ date: '2026-11-21', day: 1 }], alloc: {} };
const u = (pid, extra) => ({ pid, name: pid, email: pid + '@x.test', active: true, approved: true, ...extra });
const PEOPLE = [u('member'), u('nonmember', { active: false, approved: false, nonMember: true }), u('suspended', { suspended: true }), u('rejected', { active: false, approved: false, rejected: true })];
const offered = list => JSON.stringify(slotOptions({ game, date: '2026-11-21', slotIndex: 0, umpires: list.filter(x => !barred(x)), busy: new Map(), loads: {},
  availByEmail: Object.fromEntries(list.map(x => [x.email, answers.a])) }));
test('[ALC-5 may] the admin is warned, in words, about someone suspended or former who is still on a game', async () => {
  const { assignmentWarnings } = await import('../js/logic.js');
  setMembershipRequired(true);
  const warn = x => assignmentWarnings({ umpire: x, game, date: '2026-11-21', slotIndex: 0, availByEmail: {}, busy: {} });
  assert.match(warn(u('s', { suspended: true })).join(), /suspended/i);
  assert.match(warn(u('x', { active: false, approved: false, nonMember: true, renewedYear: 2024 })).join(), /member/i);
});
test('a sheet of answers never touches a day that has passed', async () => {
  const { planAvailability } = await import('../js/import-availability.js');
  const season = { id: 's', calendar: [{ comp: 'k', dates: ['2026-11-14'], label: 'R1' }, { comp: 'k', dates: ['2026-11-21'], label: 'R2' }] };
  const rows = [['Email', 'R1', 'R2'], ['a@x.test', 'yes', 'yes']], choice = ['email', 'dates:2026-11-14', 'dates:2026-11-21'];
  const days = plan => plan.people.flatMap(p => Object.keys(p.days));
  assert.deepEqual(days(planAvailability({ rows, choice, comp: 'k', season, today: '2026-11-16' })), ['k:2026-11-21']);
  assert.match(planAvailability({ rows, choice, comp: 'k', season, today: '2027-01-01' }).error, /has passed/);
});
test('[ALC-3 may] a member, and a non-member who gave availability, are offered for a game', () => {
  setMembershipRequired(true);
  const out = offered(PEOPLE);
  assert.match(out, /"member"/); assert.match(out, /"nonmember"/);
});
test('[ALC-3 may not] someone suspended or turned down is not, whatever they answered', () => {
  assert.deepEqual(PEOPLE.filter(barred).map(x => x.pid), ['suspended', 'rejected']);
  assert.doesNotMatch(offered(PEOPLE), /suspended|rejected/);
});

const season = { id: 's1', calendar: [{ comp: 'k', dates: ['2026-11-21', '2026-11-28'], starts: [{ date: '2026-11-21', later: [] }, { date: '2026-11-28', later: [] }] }], firstSeen: { 'k:2026-11-28': '2026-11-01' } };
const org = { id: 'a', name: 'A', groups: [{ key: 'k', name: 'Seniors' }] };
const place = view => [{ orgId: 'a', orgName: 'A', org, view }];
test('[NOT-1 may] someone who can give availability is told about a date they have not answered', async () => {
  const list = await newDatesAcross(place({ getSeason: async () => season, getAvailability: async () => ({ days: { 'k:2026-11-21': 'yes' } }) }), 'm@x.test', '2026-11-16');
  assert.deepEqual(list.map(x => [x.orgId, x.keys]), [['a', ['k:2026-11-28']]]);
});
test('[NOT-1 may not] someone the season is closed to (AVL-6) is told nothing', async () => {
  assert.deepEqual(await newDatesAcross(place({ getSeason: async () => null, getAvailability: async () => null }), 'w@x.test', '2026-11-16'), []);
  assert.deepEqual(await newDatesAcross(place({ getSeason: async () => { throw new Error('refused'); } }), 'w@x.test', '2026-11-16'), []);
  assert.deepEqual(await newDatesAcross([], 'w@x.test', '2026-11-16'), []);
});

test('[TEN-3 may] [TEN-3 may not] after switching association everything is asked for the new one, and nothing of the old one is answered from memory', async () => {
  const asked = [];
  const from = table => { const eq = {}; const q = new Proxy({}, { get: (_, k) => {
    if (k === 'then') return (a, b) => { asked.push([table, eq.association_id || eq.id]);
      const row = { id: eq.id || 'x', association_id: eq.association_id, email: 'p@x.test', pid: 'p-' + eq.association_id, active: true, approved: true, perms: eq.association_id === 'a' ? null : ['reports'], name: eq.id, config: {} };
      return Promise.resolve({ data: eq.single ? row : [row], error: null }).then(a, b); };
    if (k === 'eq') return (c, v) => { eq[c] = v; return q; };
    if (k === 'maybeSingle' || k === 'single') return () => { eq.single = true; return q; };
    return () => q; } }); return q; };
  const client = { from, rpc: async (fn, args) => { if (fn !== 'own_associations') return { data: null, error: null }; asked.push([fn, args.ids[0]]); return { data: [{ id: args.ids[0], name: args.ids[0], config: {} }], error: null }; },
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getSession: async () => ({ data: { session: { user: { email: 'p@x.test' } } } }) } };
  const store = await createSupabaseStore({ url: 'u', anonKey: 'k' }, { createClient: () => client });
  await store.useOrg('a');
  const first = await store.listUmpires(), full = await store.getMyPerms('p@x.test');
  await store.useOrg('b');
  asked.length = 0;
  const second = await store.listUmpires(), limited = await store.getMyPerms('p@x.test');
  assert.equal(first[0].pid, 'p-a'); assert.equal(second[0].pid, 'p-b');
  assert.equal(full, null); assert.deepEqual(limited, ['reports'], 'their rights are the ones they have here');
  assert.ok(asked.length && asked.every(([, a]) => a === 'b'), JSON.stringify(asked));
});

// ===== The PlayHQ function, as it is deployed, with a made-up database and no way to PlayHQ =====
async function playhq({ plan = 'active', on = true, linked = true } = {}) {
  const PEOPLE_ = { full: null, la: ['allocate'], lm: ['members'] }, saved = [];
  let handler;
  const table = rows => ({ select: () => { const eq = {}; const q = { eq: (c, v) => { eq[c] = v; return q; }, maybeSingle: async () => ({ data: rows(eq) || null, error: null }) }; return q; } });
  const admin = {
    from: t => table(eq => ({ playhq_links: linked ? { org_end: 'abcd', key_end: '1234', added_by: 'full@x.test', added_at: 't' } : null })[t]),
    rpc: (fn, args) => { if (fn !== 'playhq_link_get') saved.push([fn, args.p_aid]); const r = Promise.resolve({ data: null, error: null }); r.maybeSingle = async () => ({ data: null, error: null }); return r; },
  };
  const user = auth => {
    const who = (auth.match(/^Bearer (.+)$/) || [])[1], officer = aid => aid === 'a' && who in PEOPLE_;
    return { auth: { getUser: async () => ({ data: { user: who ? { email: who + '@x.test' } : null } }) },
      // ask_playhq as migration 0060 has it; the real one is tried as every kind of person in supabase/tests/permissions.sql
      rpc: async (fn, { aid, what }) => {
        const full = PEOPLE_[who] === null, no = (message, hint) => ({ data: null, error: { message, hint } });
        if (fn !== 'ask_playhq' || !officer(aid)) return no('Only an admin of this association can do that.', 'playhq_permission');
        if (['connect', 'remove'].includes(what) && !full) return no('Only a Full Admin can change how fixtures come in.', 'playhq_permission');
        if (['look', 'games'].includes(what) && !full && !PEOPLE_[who].includes('allocate')) return no('Bringing in fixtures needs the Allocate permission.', 'playhq_permission');
        if (['status', 'remove'].includes(what)) return { data: null, error: null };
        if (plan !== 'active') return no('This association is read-only.', 'playhq_closed');
        return on ? { data: null, error: null } : no('PlayHQ isn’t switched on for this association.', 'playhq_off');
      } };
  };
  const src = stripTypeScriptTypes(await readFile(new URL('../supabase/functions/playhq/index.ts', import.meta.url), 'utf8'))
    .replace(/^import \{ createClient \}.*$/m, 'const createClient = globalThis.testClient;')
    .replace("'./phq.js'", JSON.stringify(new URL('../supabase/functions/playhq/phq.js', import.meta.url).href));
  globalThis.testClient = (_url, key, opts) => (key === 'service' ? admin : user(opts.global.headers.Authorization));
  globalThis.Deno = { env: { get: k => ({ SUPABASE_URL: 'u', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' })[k] }, serve: f => { handler = f; } };
  await import('data:text/javascript,' + encodeURIComponent(src + `\n// ${Math.random()}`));
  const ask = async (who, action, aid = 'a') => {
    const r = await handler(new Request('https://x.test', { method: 'POST', headers: who ? { Authorization: 'Bearer ' + who } : {}, body: JSON.stringify({ associationId: aid, action, orgId: 'bad', key: 'bad' }) }));
    return { status: r.status, ...(await r.json()) };
  };
  return { ask, saved };
}
test('[PHQ-1 may] a Full Admin reaches the check of what they typed; [PHQ-2 may] and removes the connection', async () => {
  const f = await playhq();
  assert.match((await f.ask('full', 'linkSave')).error, /organisation ID/);
  assert.equal((await f.ask('full', 'linkRemove')).status, 200);
  assert.deepEqual(f.saved, [['playhq_link_remove', 'a']]);
});
test('[PHQ-2 may] removing works while suspended or switched off; [PHQ-1 may not] connecting does not', async () => {
  for (const state of [{ plan: 'suspended' }, { on: false }]) {
    const f = await playhq(state);
    await f.ask('full', 'linkRemove');
    assert.deepEqual(f.saved, [['playhq_link_remove', 'a']]);
    assert.match((await f.ask('full', 'linkSave')).error, /read-only|switched on/);
    assert.equal(f.saved.length, 1);
  }
});
test('[PHQ-1 may not] [PHQ-2 may not] other admins, members, visitors and admins of another association change nothing', async () => {
  const f = await playhq();
  for (const action of ['linkSave', 'linkRemove']) {
    for (const who of ['la', 'lm', 'nobody']) assert.equal((await f.ask(who, action)).status, 403, `${who} ${action}`);
    assert.equal((await f.ask('', action)).status, 401);
    assert.equal((await f.ask('full', action, 'b')).status, 403, 'a Full Admin elsewhere');
  }
  assert.deepEqual(f.saved, []);
});
test('[PHQ-1 may not] nobody reads the key back: only its last characters are shown', async () => {
  const f = await playhq();
  assert.deepEqual(Object.keys(await f.ask('full', 'linkStatus')).sort(), ['addedAt', 'addedBy', 'keyEnd', 'linked', 'orgEnd', 'status']);
});
test('[PHQ-3 may] an admin who allocates gets past the door; [PHQ-3 may not] nobody else does, nor anyone while it is off or suspended', async () => {
  const f = await playhq();
  assert.match((await f.ask('la', 'seasons')).error, /isn’t connected/);
  assert.match((await f.ask('full', 'seasons')).error, /isn’t connected/);
  assert.equal((await f.ask('lm', 'seasons')).status, 403, 'an admin without Allocate');
  assert.equal((await f.ask('nobody', 'seasons')).status, 403);
  assert.equal((await f.ask('', 'seasons')).status, 401);
  assert.equal((await f.ask('la', 'seasons', 'b')).status, 403);
  assert.match((await (await playhq({ plan: 'suspended' })).ask('la', 'seasons')).error, /read-only/);
  assert.match((await (await playhq({ on: false })).ask('la', 'seasons')).error, /switched on/);
});
