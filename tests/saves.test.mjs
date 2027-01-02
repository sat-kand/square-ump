// A save is only called a save when the database says a row was changed. Row-level security does not refuse an update or a delete of
// a row it hides: it changes nothing and answers without an error (reach, js/store-supabase.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSupabaseStore, makeTimedFetch, isChange, READS } from '../js/store-supabase.js';
import { kindOf, dataError, plainError, nothingSaved, TELL } from '../js/errors.js';
import { recordWithdrawal } from '../js/withdrawals.js';
import { saveGameEdits } from '../js/game-edits.js';

const src = readFileSync(new URL('../js/store-supabase.js', import.meta.url), 'utf8');

// count: how many rows a change reaches; null: an answer that does not say. rows: what a read finds.
async function mk({ count = 1, rows = [], saved } = {}) {
  const asked = [];
  const table = t => { const q = (op, o) => { const p = new Proxy({}, { get: (_, k) => (k === 'then' ? (a, b) => { asked.push([t, op]); return Promise.resolve(op === 'select' ? { data: rows, error: null } : { data: null, error: null, count: o && o.count ? count : null }).then(a, b); } : () => p) }); return p; };
    return { select: () => q('select'), insert: (_, o) => q('insert', o), upsert: (_, o) => q('upsert', o), update: (_, o) => q('update', o), delete: o => q('delete', o) }; };
  const client = { from: table, auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    rpc: async (fn, a) => { if (fn === 'save_association') { asked.push([fn, 'rpc']); return { data: count === null ? null : count ? 'saved' : 'none', error: null }; } return { data: fn === 'save_games' ? (saved ?? a.items.length) : fn === 'own_associations' ? [{ id: 'au', name: 'A', plan: 'active', config: {} }] : null, error: null }; } };
  const s = await createSupabaseStore({ url: 'u', anonKey: 'k' }, { createClient: () => client });
  await s.useOrg('au'); asked.length = 0;
  return { s, asked };
}
const MEETING = { id: 'm1', title: 'AGM', date: '2027-02-01', start: '18:00', mode: 'in_person' };
const CHANGES = {
  'a meeting changed': s => s.saveMeeting(MEETING), 'a meeting deleted': s => s.deleteMeeting('m1'), 'the settings': s => s.saveOrg({ name: 'B' }),
  'what an admin may do': s => s.setAdminPerms('a@x.test', ['members']), 'an admin removed': s => s.removeAdmin('a@x.test'), 'an admin added who is one already': s => s.addAdmin('a@x.test', null),
  'a member deleted': s => s.deleteUmpire('u@x.test'), 'details shared': s => s.shareDetails('au'), 'a round closed again': s => s.closeRound('r1'), 'a report closed again': s => s.closeReport('g1', 'p1'),
  'feedback answered': s => s.updateFeedback(1, { status: 'fixed' }),
};

for (const [what, go] of Object.entries(CHANGES)) test(`${what}: refused in plain words when no row was changed, fine when one was, and no second request`, async () => {
  const none = await mk({ count: 0 }); await assert.rejects(go(none.s), e => kindOf(e) === 'nothing' && plainError(e) === e.message && /[Rr]eload/.test(e.message));
  const one = await mk({ count: 1 }); await go(one.s); assert.equal(one.asked.length, 1);
  const silent = await mk({ count: null }); await assert.rejects(go(silent.s), e => kindOf(e) === 'unknown', 'an answer without a count proves nothing');
});

test('no update or delete goes out without asking how many rows it changed, so a new one cannot bring this back', () => {
  const bare = [...src.matchAll(/\.(update|delete)\(([^;\n]*)/g)].filter(m => /sb\.from\('[a-z_]+'\)$/.test(src.slice(0, m.index).split(/\s/).pop())).filter(m => !/COUNT\)|\.select\('pid'\)/.test(m[2]));
  assert.deepEqual(bare.map(m => m[0].slice(0, 90)), []);
  assert.ok([...src.matchAll(/COUNT\)/g)].length >= 12);      // the settings are saved by save_association, which answers the same question (migration 0081)
});

test('a request taken back twice is fine; one an admin has answered meanwhile is not called cancelled', async () => {
  const twice = await mk({ count: 0, rows: [] }); await twice.s.cancelJoin('au', 'u@x.test');
  const answered = await mk({ count: 0, rows: [{ pid: 'p1' }] });
  await assert.rejects(answered.s.cancelJoin('au', 'u@x.test'), e => kindOf(e) === 'nothing' && /answered already/.test(e.message));
});

test('a game that stayed in a locked round is not called saved; of several, it says how many; an update of the fixtures deals with it itself', async () => {
  const g = id => ({ id, days: [], alloc: {} });
  const { s } = await mk({ saved: 0 }); await assert.rejects(s.saveGame('r1', g('g1')), e => kindOf(e) === 'nothing' && /locked round/.test(e.message));
  const some = (await mk({ saved: 2 })).s;
  await assert.rejects(some.saveGames('r1', [g('1'), g('2'), g('3')]), e => e.saved === 2 && /1 of 3 games/.test(e.message));
  assert.equal(await some.saveGames('r1', [g('1'), g('2'), g('3')], { some: true }), 2);
});

test('editing games: when some stay behind, the counts still follow the ones that were saved, and it is said', async () => {
  const done = [], games = [{ id: 'a', home: {}, away: {}, days: [] }, { id: 'b', home: {}, away: {}, days: [] }];
  const store = { listGames: async () => structuredClone(games), saveGames: async () => { throw nothingSaved('1 of 2 games were not saved.', 1); }, getRound: async () => ({ id: 'r' }), saveRound: async p => done.push(p) };
  await assert.rejects(saveGameEdits(store, { rid: 'r', edits: { a: { home: 'X' }, b: { home: 'Y' } } }), /1 of 2/); assert.equal(done.length, 1);
  store.saveGames = async () => { throw new Error('refused'); }; await assert.rejects(saveGameEdits(store, { rid: 'r', edits: { a: { home: 'X' } } }), /refused/); assert.equal(done.length, 1, 'nothing saved: nothing to follow');
});

test('a change that got no answer is "may or may not have been saved"; a read, or no signal at all, is not', async () => {
  const lost = makeTimedFetch(async () => { throw new TypeError('Failed to fetch'); }), url = 'https://x.supabase.co/rest/v1/';
  const kind = async (path, method) => { try { await lost(url + path, { method }); } catch (e) { return kindOf(dataError({ message: `${e.name}: ${e.message}`, code: '' })); } };      // as the library passes it on
  for (const [path, method, want] of [['games?id=eq.1', 'PATCH', 'unknown'], ['meetings', 'POST', 'unknown'], ['meetings?id=eq.1', 'DELETE', 'unknown'], ['rpc/save_games', 'POST', 'unknown'], ['rpc/start_context', 'POST', 'network'], ['games', 'GET', 'network']])
    assert.equal(await kind(path, method), want, `${method} ${path}`);
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try { Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true }); assert.equal(await kind('meetings', 'POST'), 'network', 'without a signal nothing was sent'); }
  finally { if (was) Object.defineProperty(globalThis, 'navigator', was); else delete globalThis.navigator; }
  assert.match(TELL.unknown, /may or may not/);
});

test('every database function the app asks is known to read or to change', () => {
  const asked = new Set([...src.matchAll(/(?:\.rpc|asRead)\('([a-z_]+)'/g)].map(m => m[1]));
  const changes = ['accept_terms', 'answer_invitation', 'ask_playhq', 'change_round', 'publish_round', 'pull_out', 'save_association', 'save_games_seen', 'save_season', 'save_settings', 'import_turn', 'leave_association', 'meeting_check_in', 'meeting_join_online', 'officer_add_person', 'record_export', 'register', 'remove_report', 'save_games', 'save_minutes', 'send_feedback', 'support_report'];
  assert.deepEqual([...asked].sort(), [...changes, ...READS, 'log_usage'].sort());      // log_usage: the telemetry's own, neither (quietFetch)
  for (const c of changes) assert.equal(isChange(`https://x/rest/v1/rpc/${c}`), true); for (const r of READS) assert.equal(isChange(`https://x/rest/v1/rpc/${r}`), false);
});

// ----- pulling out of a published game: the umpire's own answer is saved first, then the association is told -----
const pullOut = (over = {}) => { const saved = [], days = { 'senior:2099-01-02': 'yes' };
  const store = { org: { notifyEmail: 'x@x.test' }, listRounds: async () => [{ id: 'r', comp: 'senior', dates: ['2099-01-02'], published: true, end: '2099-01-02', publishedAlloc: { g: { '2099-01-02': [{ p: 'p1' }] } } }],
    listGames: async () => [{ id: 'g', grade: 'A', home: { name: 'H' }, away: { name: 'W' }, days: [{ date: '2099-01-02' }], alloc: { '2099-01-02': [{ p: 'p1' }] } }],
    saveWithdrawal: async w => { saved.push(w.id); }, queueMail: async () => {}, ...over };
  return { saved, go: () => recordWithdrawal(store, { umpire: { pid: 'p1', email: 'u@x.test', name: 'U' }, before: days, after: { 'senior:2099-01-02': 'no' }, today: '2099-01-01' }) }; };
const lostAnswer = () => dataError({ message: 'UnknownOutcome: no answer to a change' });

test('a pull-out the association could not be told of says so; the email failing alone does not', async () => {
  const fine = pullOut(); const w = await fine.go(); assert.equal(w.games.length, 1); assert.ok(!w.untold);
  assert.equal((await pullOut({ saveWithdrawal: async () => { throw new Error('refused'); } }).go()).untold, true);
  assert.equal((await pullOut({ listRounds: async () => { throw new Error('x'); } }).go()).untold, true, 'not known whether there was a game: not kept quiet');
  assert.ok(!(await pullOut({ queueMail: async () => { throw new Error('x'); } }).go()).untold);
});

test('a pull-out with no answer is sent once more under the same id, and one that had got through is not an error', async () => {
  for (const second of [null, Object.assign(new Error('duplicate'), { code: '23505' }), nothingSaved('there already')]) {
    const ids = []; const p = pullOut({ saveWithdrawal: async w => { ids.push(w.id); if (ids.length === 1) throw lostAnswer(); if (second) throw second; } });
    assert.ok(!(await p.go()).untold); assert.equal(ids.length, 2); assert.equal(ids[0], ids[1]);
  }
  const never = []; const p = pullOut({ saveWithdrawal: async w => { never.push(w.id); throw lostAnswer(); } }); assert.equal((await p.go()).untold, true); assert.equal(never.length, 2, 'twice, not for ever');
});
