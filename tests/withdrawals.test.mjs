import test from 'node:test';
import './pdca-groups.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyWithdrawals, dismissWithdrawals, recordWithdrawal, TOLD } from '../js/withdrawals.js';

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
