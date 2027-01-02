import test from 'node:test';
import './pdca-groups.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyWithdrawals, dismissWithdrawals, recordWithdrawal, pullOutOnly, pullOutsIn, pulledOut, ONLY_PULL_OUTS, TOLD } from '../js/withdrawals.js';
import { onlyPullOuts } from '../js/logic.js';

const DATE = '2099-11-21';
function store({ days = {}, picks = [], updatedAt = '2099-01-02T00:00:00Z', alloc = [{ p: 'p1', n: 'D Pascoe' }, null] } = {}) {
  const db = {
    w: { w1: { id: 'w1', email: 'dh@x.test', name: 'D Pascoe', pid: 'p1', handled: false, createdAt: '2099-01-01T00:00:00Z',
      games: [{ roundId: 'r1', gameId: 'g1', date: DATE, comp: 'senior', label: 'B09: H v A' }] } },
    games: { r1: [{ id: 'g1', grade: 'Senior B09', slots: 2, days: [{ date: DATE, day: 1 }], alloc: { [DATE]: alloc } }] },
    avail: [{ email: 'dh@x.test', days, picks, updatedAt }],
  };
  return {
    db,
    getSeason: async () => ({ id: 's1' }),
    listAvailability: async () => structuredClone(db.avail),
    listWithdrawals: async () => structuredClone(Object.values(db.w)),
    saveWithdrawal: async w => { db.w[w.id] = { ...(db.w[w.id] || {}), ...structuredClone(w) }; },
    listGames: async rid => structuredClone(db.games[rid]),
    saveGame: async (rid, g) => { db.games[rid] = db.games[rid].map(x => (x.id === g.id ? structuredClone(g) : x)); },
    saveRound: async r => { db.round = { ...(db.round || {}), ...r }; },
    getRound: async () => db.round0 || null,
    listRounds: async () => [{ id: 'r1', published: db.published !== false }],
    listUmpires: async () => [{ pid: 'p1', name: 'D Pascoe' }],
  };
}

test('pulling out frees the place and flags the game', async () => {
  const s = store({ days: { [`senior:${DATE}`]: 'no' } });
  const shown = await applyWithdrawals(s);
  assert.equal(s.db.games.r1[0].alloc[DATE][0], null);
  assert.match(s.db.games.r1[0].changeNote, /no longer available/);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].shown.length, 1);
});

test('if the officer already filled the place, the other umpire stays; the warning still goes', async () => {
  const s = store({ days: { [`senior:${DATE}`]: 'no' } });
  await applyWithdrawals(s);
  s.db.games.r1[0].alloc[DATE] = [{ p: 'p2', n: 'G Hollins' }, { p: 'p3', n: 'K Tindall' }];
  s.db.avail[0].days[`senior:${DATE}`] = 'yes';
  s.db.avail[0].updatedAt = '2099-01-03T00:00:00Z';
  const shown = await applyWithdrawals(s);
  assert.deepEqual(s.db.games.r1[0].alloc[DATE].map(a => a.p), ['p2', 'p3']);
  assert.equal(shown.length, 0);
});

test('dismissing keeps the record whole', async () => {
  const s = store({ days: { [`senior:${DATE}`]: 'no' } });
  const shown = await applyWithdrawals(s);
  await dismissWithdrawals(s, shown);
  assert.equal(s.db.w.w1.dismissed, true);
  assert.equal(s.db.w.w1.games.length, 1);
  assert.ok(!('shown' in s.db.w.w1));
});

test('once the officer puts someone in the freed place, the warning and the banner go', async () => {
  const s = store({ days: { [`senior:${DATE}`]: 'no' } });
  await applyWithdrawals(s);
  s.db.games.r1[0].alloc[DATE] = [{ p: 'p2', n: 'G Hollins' }, { p: 'p3', n: 'K Tindall' }];
  const shown = await applyWithdrawals(s);
  assert.equal(shown.length, 0);
  assert.equal(s.db.games.r1[0].changeNote, '');
});

test('[WDR-1 may not] a pull-out stands: saying Available again or choosing the game again never puts them back', async () => {
  const s = store({ days: { [`senior:${DATE}`]: 'yes' }, picks: [{ gameId: 'g1', comp: 'senior', dates: [DATE] }], updatedAt: '2099-01-03T00:00:00Z' });
  const shown = await applyWithdrawals(s);
  assert.equal(s.db.games.r1[0].alloc[DATE][0], null, 'freed even though they say Available again');
  assert.equal(shown.length, 1, 'and the officer is told');
  await applyWithdrawals(s);
  assert.equal(s.db.games.r1[0].alloc[DATE][0], null, 'and not put back later either');
});

test('a place freed on a board that was already saved or published sends it back to Save for review', async () => {
  const saved = store({ days: { [`senior:${DATE}`]: 'no' } });
  saved.db.round0 = { id: 'r1', savedAt: '2099-01-01T00:00:00Z' };
  await applyWithdrawals(saved);
  assert.equal(saved.db.round.needsSave, true);
  const fresh = store({ days: { [`senior:${DATE}`]: 'no' } });
  await applyWithdrawals(fresh);
  assert.equal(fresh.db.round.needsSave, undefined, 'a board nobody has saved yet is still being built');
});

test('[WDR-1 may not] a pull-out cannot name someone else or say for itself that a place was freed', async () => {
  const s = store({ alloc: [{ p: 'p2', n: 'G Hollins' }, null] });          // the sender is not on the game
  Object.assign(s.db.w.w1, { name: 'G Hollins', games: [{ ...s.db.w.w1.games[0], freed: true, label: 'made up' }] });
  assert.equal((await applyWithdrawals(s)).length, 0);
  assert.equal(s.db.games.r1[0].alloc[DATE][0].p, 'p2');
  const real = store();
  Object.assign(real.db.w.w1, { name: 'G Hollins', dismissed: true });
  const shown = await applyWithdrawals(real);
  assert.equal(shown.length, 1, 'the officer still sees it');
  assert.equal(shown[0].name, 'D Pascoe');
  assert.match(real.db.games.r1[0].changeNote, /^D Pascoe/);
});


test('someone put on the game after this page last read it is still taken off it, and looking again writes nothing', async () => {
  const s = store({ days: { [`senior:${DATE}`]: 'no' } }), now = s.listGames, old = (await now.call(s, 'r1')).map(g => ({ ...structuredClone(g), alloc: {} })); let saves = 0;
  s.listGames = async () => structuredClone(old); s.refetch = async (name, rid) => { assert.equal(name, 'listGames'); return now.call(s, rid); };      // memory, and the database
  const save = s.saveWithdrawal; s.saveWithdrawal = async w => { saves++; return save.call(s, w); };
  assert.equal((await applyWithdrawals(s)).length, 1); assert.equal(s.db.games.r1[0].alloc[DATE][0], null); assert.equal(saves, 1);
  assert.equal((await applyWithdrawals(s)).length, 1); assert.equal(saves, 1);
});

test('[NOT-2 may] both ways of pulling out end in one saved pull-out, and the app writes no email itself', async () => {
  const day = '2099-01-09', saved = [], umpire = { pid: 'p1', email: 'a@x.test', name: 'A' }, mine = { 'senior:2099-01-09': 'yes' }, gone = { 'senior:2099-01-09': 'no' };
  const s = { org: { id: 'a', alerts: true, notifyEmail: 'x@x.test' }, listRounds: async () => [{ id: 'r', comp: 'senior', dates: [day], published: true, end: day, publishedAlloc: { g: { [day]: [{ p: 'p1' }] } } }],
    listGames: async () => [{ id: 'g', grade: 'B', home: { name: 'H' }, away: { name: 'W' }, days: [{ date: day }], alloc: {} }], saveWithdrawal: async w => { saved.push(w); }, queueMail: () => { throw new Error('the app wrote an email'); } };
  const sheet = await recordWithdrawal(s, { umpire, before: mine, after: gone }), button = await recordWithdrawal(s, { umpire, before: {}, after: gone, also: [{ comp: 'senior', date: day }] });      // the sheet; "I can't do this"
  for (const w of [sheet, button]) { assert.ok(!w.untold); assert.deepEqual(w.games.map(g => [g.gameId, g.date]), [['g', day]]); } assert.equal(saved.length, 2);
  assert.equal(await recordWithdrawal(s, { umpire, before: gone, after: gone }), null, 'nothing new: no pull-out'); assert.equal(saved.length, 2);
});

test('[NOT-2 may not] the umpire is never told that somebody has been told or emailed; a game within two days: speak to somebody too', () => {
  const at = date => TOLD({ name: 'Made-up CA' }, { games: [{ date: '2099-02-01' }, { date }] }, '2099-01-09');
  assert.equal(at('2099-01-12'), 'Made-up CA will see on its Allocate page that you pulled out.'); for (const d of ['2099-01-09', '2099-01-10', '2099-01-11']) assert.match(at(d), /contact your Appointments Officer yourself as well/);
  const app = ['js/withdrawals.js', 'js/views-umpire.js'].map(f => readFileSync(new URL('../' + f, import.meta.url), 'utf8')).join('\n'); assert.doesNotMatch(app, /has been told|have been told|email(ed)? (has been |was )?sent|queueMail/);
});

// ----- while an invoice is unpaid (SUB-2, migration 0090): only a published game can be given back, and nothing else is saved -----
const unpaidOrg = { id: 'x', name: 'Gold CA', plan: 'active', readOnly: true };
const lost = () => Object.assign(new Error('TypeError: Failed to fetch'), { kind: 'network' });
test('[SUB-2] pulling out is the one thing that goes while it is unpaid, not in a suspended or closed association', () => {
  assert.ok(onlyPullOuts(unpaidOrg)); assert.ok(onlyPullOuts({ plan: 'trial', readOnly: true })); assert.ok(!onlyPullOuts({ plan: 'active' })); assert.ok(!onlyPullOuts(null));
  for (const plan of ['suspended', 'closed', 'new-word']) assert.ok(!onlyPullOuts({ plan, readOnly: true }));
  assert.match(ONLY_PULL_OUTS(unpaidOrg), /^Gold CA is read-only.*You can still pull out of a published game\.$/);
});
test('[SUB-2] a pull-out asks the database for the game and the day alone, and once more after a lost answer', async () => {
  const sent = []; const s = { pullOut: async g => { sent.push(structuredClone(g)); if (sent.length === 1) throw lost(); return { games: g, at: 't' }; } };
  assert.equal((await pullOutOnly(s, [{ gameId: 'g1', date: DATE, label: 'mine', name: 'x' }])).at, 't'); assert.deepEqual(sent, [[{ gameId: 'g1', date: DATE }], [{ gameId: 'g1', date: DATE }]]);
  let n = 0; await assert.rejects(pullOutOnly({ pullOut: async () => { n++; throw Object.assign(new Error('You are not on this game any more'), { code: '42501' }); } }, [{ gameId: 'g1', date: DATE }])); assert.equal(n, 1, 'a refusal is not asked again');
});
test('[SUB-2] from My Availability: of the changed days only the published games on them go; without one nothing is asked', async () => {
  const s = store(), asked = []; s.pullOut = async g => { asked.push(g); return { games: g, at: 't' }; };
  s.listRounds = async () => [{ id: 'r1', comp: 'senior', published: true, end: DATE, dates: [DATE, '2099-11-28'], publishedAlloc: { g1: { [DATE]: [{ p: 'p1', n: 'D Pascoe' }] } } }];
  const before = { [`senior:${DATE}`]: 'yes', 'senior:2099-11-28': 'yes' }, umpire = { pid: 'p1' };
  const g = s.listGames; s.listGames = async r => (await g(r)).map(x => ({ ...x, home: { name: 'H' }, away: { name: 'A' } }));
  assert.equal(await pullOutsIn(s, { umpire, before, after: { ...before, 'senior:2099-11-28': 'no' } }), null); assert.equal(asked.length, 0);
  const w = await pullOutsIn(s, { umpire, before, after: { [`senior:${DATE}`]: 'no', 'senior:2099-11-28': 'no' } }); assert.deepEqual(asked, [[{ gameId: 'g1', date: DATE }]]); assert.equal(pulledOut({ games: [{ roundId: 'r1', gameId: 'g1' }, { roundId: 'r1', gameId: 'g1' }] }), '1 game'); assert.equal(w.at, 't');
});
test('[SUB-2] Allocate while it is unpaid: pull-outs are shown, old and new, and nothing is saved', async () => {
  const s = store(); s.org = unpaidOrg; for (const k of ['saveWithdrawal', 'saveGame', 'saveRound']) s[k] = async () => { throw new Error('nothing can be saved'); };
  s.db.w.w2 = { id: 'w2', email: 'dh@x.test', name: 'D Pascoe', pid: 'p1', handled: true, freed: 1, createdAt: '2099-01-02T00:00:00Z', games: [{ roundId: 'r1', gameId: 'g2', date: DATE, label: 'A: X v Y', freed: true }] };
  s.db.w.w3 = { ...s.db.w.w2, id: 'w3', dismissed: true }; const said = console.error; let errors = 0; console.error = () => { errors++; };
  try { assert.deepEqual((await applyWithdrawals(s)).map(w => [w.id, w.name, w.shown.length]), [['w2', 'D Pascoe', 1], ['w1', 'D Pascoe', 1]]); } finally { console.error = said; } assert.equal(errors, 0);
  s.org = { ...unpaidOrg, readOnly: false }; assert.ok(!s.db.w.w1.handled, 'it is still to be put on the board once it is paid');
});
