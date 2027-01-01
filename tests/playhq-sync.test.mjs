// An update of the fixtures from PlayHQ, from the made-up PlayHQ to the saved rounds: what it writes, what it leaves alone, and what happens
// when the answer is odd, the signal goes, two run at once, or the person moves to another association.
import test from 'node:test';
import './pdca-groups.mjs';
import assert from 'node:assert/strict';
import { run, SHAPE } from '../supabase/functions/playhq/phq.js';
import { syncFixtures, needsSync, UNFINISHED } from '../js/rounds.js';
import { mayFetch } from '../js/fixtures.js';
import { oneAtATime, staysIn } from '../js/turns.js';
import { gameToItem } from '../js/supabase-map.js';
import { saveUpload, planUpload } from '../js/own-fixtures.js';
import { createSupabaseStore } from '../js/store-supabase.js';

const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TODAY = '2026-10-01', SAT = n => new Date(Date.UTC(2026, 9, 3 + 7 * n)).toISOString().slice(0, 10);
/** weeks of games in each of some grades, as PlayHQ has them. change(id, game) may alter one. */
const made = ({ grades = 3, weeks = 6, each = 4 } = {}) => {
  const db = { seasons: [{ id: U(10), name: 'Summer 2026/27', status: 'ACTIVE', competition: { id: U(30), name: 'Senior Competition' } }], grades: Array.from({ length: grades }, (_, i) => ({ id: U(100 + i), name: `Senior ${i}` })), games: {} };
  db.grades.forEach((g, k) => { db.games[g.id] = { rounds: Array.from({ length: weeks }, (_, w) => ({ id: `r${w}`, name: `Round ${w + 1}`, games: Array.from({ length: each }, (_, i) => ({
    id: `g${k}-${w}-${i}`, status: 'UPCOMING', type: 'oneDay', schedule: [{ dateTime: SAT(w) + 'T03:00:00.000Z', playingSurfaceId: 'p' }], teams: [{ id: 't' + i, isHomeTeam: true }, { id: 'u' + i }] })) })),
    teams: Array.from({ length: each }, (_, i) => [{ id: 't' + i, name: 'Home ' + i }, { id: 'u' + i, name: 'Away ' + i }]).flat(), playingSurfaces: [{ id: 'p', name: 'Oval', venue: { name: 'Park', timezone: 'Australia/Sydney' } }] }; });
  return db;
};
function world(phq, { failAfter = Infinity } = {}) {
  const db = { rounds: {}, games: {}, season: null }, w = { db, calls: 0, writes: [], reads: 0, failAfter, turn: null, turns: [] };
  const write = (name, f) => async (...a) => { if (w.writes.length >= w.failAfter) throw new Error('Failed to fetch'); w.writes.push(name); return f(...a); };
  const read = f => async (...a) => { w.reads++; return structuredClone(await f(...a)); };
  w.phq = phq;
  w.store = {
    org: { id: 'a', name: 'Seniors Association', plan: 'active', flags: { playhq: true }, playhqLinked: true, groups: [], gradeGroups: {} },
    playhq: async (action, p) => { w.calls++; if (w.before) await w.before(action); return run(action, p, { seasons: async () => w.phq.seasons, grades: async () => w.phq.grades, games: async id => w.phq.games[id] }, U(1)); },
    playhqTurn: async (aid, token, done) => { w.turns.push([aid, !!done]); if (done) { if (w.turn === token) w.turn = null; } else if (w.turn && w.turn !== token) throw Object.assign(new Error('The fixtures are being updated already.'), { hint: 'playhq_running' }); else w.turn = token; },
    saveOrg: write('org', async p => { Object.assign(w.store.org, structuredClone(p)); }),
    getSeason: read(() => db.season), saveSeason: write('season', async s => { db.season = structuredClone(s); }),
    getSettings: read(() => ({})), listRounds: read(() => Object.values(db.rounds)), getRound: read(id => db.rounds[id] || null),
    saveRound: write('round', async r => { db.rounds[r.id] = { ...db.rounds[r.id], ...structuredClone(r) }; }),
    listGames: read(rid => Object.values(db.games[rid] || {})),
    gamesByRound: read(ids => new Map(ids.filter(id => db.games[id]).map(id => [id, Object.values(db.games[id])]))),
    fixturesByRound: read(ids => new Map(ids.filter(id => db.games[id]).map(id => [id, Object.values(db.games[id]).map(g => ({ ...g, alloc: {} }))]))),
    saveGames: write('games', async (rid, list, { keep } = {}) => { if (w.locked && w.locked === rid) throw Object.assign(new Error('locked'), { hint: 'round_locked' }); const m = (db.games[rid] ||= {}); for (const g of list) m[g.id] = structuredClone(keep && keep.has(g.id) && m[g.id] ? { ...g, alloc: m[g.id].alloc, slots: m[g.id].slots } : g); return list.length; }),
  };
  w.games = () => Object.values(db.games).flatMap(m => Object.values(m));
  w.sync = o => { w.writes.length = 0; w.reads = 0; w.calls = 0; return syncFixtures(w.store, { today: TODAY, ...o }); };
  return w;
}
const live = w => w.games().filter(g => !g.removed).length;

test('a season comes in once; asked again with nothing changed, only the time it was looked at is saved', async () => {
  const w = world(made()); await w.sync();
  assert.equal(live(w), 72); assert.equal(Object.keys(w.db.rounds).length, 6); assert.ok(Date.parse(w.db.season.updatedAt) > 0);
  const before = structuredClone(w.db.rounds); await w.sync();
  assert.deepEqual(w.writes, ['season']); assert.ok(w.reads <= 5, `${w.reads} reads`); assert.equal(w.calls, 3);
  assert.deepEqual(w.db.rounds, before); assert.equal(live(w), 72, 'no game twice');
  assert.equal(needsSync(w.db.season, Object.values(w.db.rounds), TODAY, Date.now(), w.store.org), false);
});

test('one ground changes: only its round is written, and an umpire put on meanwhile stays', async () => {
  const w = world(made()); await w.sync();
  const [rid] = Object.entries(w.db.games).find(([, m]) => m['g1-2-0']); w.db.games[rid]['g1-2-0'].slots = 2;
  w.phq.games[U(101)].playingSurfaces.push({ id: 'q', name: 'New oval', venue: { name: 'Lake', timezone: 'Australia/Sydney' } });
  w.phq.games[U(101)].rounds[2].games[0].schedule[0].playingSurfaceId = 'q';
  const save = w.store.saveGames;                                  // another admin allocates between the read and the save
  w.store.saveGames = async (...a) => { w.db.games[rid]['g1-2-0'].alloc = { [SAT(2)]: [{ p: 'p1', n: 'Uma' }] }; return save(...a); };
  await w.sync();
  const g = w.db.games[rid]['g1-2-0'];
  assert.equal(g.ground, 'Lake – New oval'); assert.equal(g.alloc[SAT(2)][0].p, 'p1'); assert.equal(g.slots, 2); assert.match(g.changeNote, /^Ground/);
  assert.deepEqual(w.writes.filter(x => x === 'games'), ['games']);
  // what is sent for a game already there: no umpires, no count, nobody's name
  const sent = gameToItem({ ...g, allocBy: { name: 'Old' } }, true); assert.equal(sent.keep, true); assert.ok(!('appts' in sent)); assert.ok(!('allocBy' in sent.game.extra));
  assert.ok('appts' in gameToItem(g)); assert.ok(!('keep' in gameToItem(g)));
});

test('a game taken off is marked, keeps its umpires, and comes back with them', async () => {
  const w = world(made()); await w.sync();
  const [rid, m] = Object.entries(w.db.games).find(([, x]) => x['g0-1-0']); m['g0-1-0'].alloc = { [SAT(1)]: [{ p: 'p1' }] };
  const [gone] = w.phq.games[U(100)].rounds[1].games.splice(0, 1); await w.sync();
  assert.equal(w.db.games[rid]['g0-1-0'].removed, true); assert.equal(live(w), 71);
  w.phq.games[U(100)].rounds[1].games.push(gone); await w.sync();
  assert.ok(!w.db.games[rid]['g0-1-0'].removed); assert.equal(w.db.games[rid]['g0-1-0'].alloc[SAT(1)][0].p, 'p1');
});

test('an answer that is not whole changes nothing', async () => {
  for (const [spoil, says] of [
    [w => { w.phq.games[U(101)] = null; }, /doesn’t understand/],
    [w => { w.phq.seasons = {}; }, /doesn’t understand/],
    [w => { w.phq.grades = [{ id: 'x' }]; }, /doesn’t understand/],
    [w => { w.phq.seasons = []; }, /No season found/],
    [w => { w.phq.grades = []; }, /sent no games for this season, so nothing was changed/],
    [w => { for (const g of w.phq.grades) w.phq.games[g.id] = { rounds: [] }; }, /sent no games/],
    [w => { const ask = w.store.playhq; w.store.playhq = async (a, p) => { const r = await ask(a, p); if (r.grades) delete r.grades[p.gradeIds[1]]; return r; }; }, /not complete\. Nothing was changed/],
    [w => { w.store.playhq = async () => { throw new Error('PlayHQ is taking too long to answer. Nothing was changed.'); }; }, /too long/],
  ]) {
    const w = world(made()); await w.sync(); const was = structuredClone(w.db); spoil(w);
    await assert.rejects(w.sync(), says); assert.deepEqual(w.db, was, String(says)); assert.deepEqual(w.writes, []); assert.equal(w.turn, null, 'the turn is given back');
  }
});

test('a game, or a grade, that can’t be read stays as it is here, and is said; the rest comes in', async () => {
  const w = world(made()); await w.sync(); let left = 0;
  w.phq.games[U(100)].rounds[0].games[0].schedule[0].dateTime = 'soon';                 // one game
  w.phq.games[U(101)] = { message: 'odd' };                                            // a whole grade
  w.phq.games[U(102)].teams[0].name = 'Renamed'; const cal = structuredClone(w.db.season.calendar);
  await w.sync({ onLeft: n => { left = n; } });
  assert.equal(left, 25); assert.equal(live(w), 72); assert.deepEqual(w.db.season.calendar, cal, 'members keep every date');
  assert.equal(w.games().filter(g => g.home.name === 'Renamed').length, 6); assert.equal(Object.keys(w.store.org.gradeGroups).length, 3);
  const n = world(made()); n.phq.games[U(100)].rounds[0].games[0].schedule[0].dateTime = 'soon'; await n.sync({ onLeft: x => { left = x; } });
  assert.equal(left, 1, 'said even when there is no copy here'); assert.equal(live(n), 71);
});

test('cut off half way: due again at once, and the next one finishes it with no game twice', async () => {
  for (const at of [3, 5, 9, 14]) {
    const w = world(made(), { failAfter: at });
    await assert.rejects(w.sync(), /Failed to fetch/); assert.equal(w.turn, null);
    if (w.db.season) { assert.equal(w.db.season.updatedAt, UNFINISHED); assert.equal(needsSync(w.db.season, Object.values(w.db.rounds), TODAY, Date.now(), w.store.org), true); }
    w.failAfter = Infinity; await w.sync(); assert.equal(live(w), 72); assert.equal(new Set(w.games().map(g => g.id)).size, 72);
    assert.ok(Date.parse(w.db.season.updatedAt) > 0);
  }
});

test('a date an admin adds while an update runs is still there afterwards; a read that fails is not taken for a new season', async () => {
  const w = world(made()); w.db.season = { id: 'summer-2026-27', name: 'Summer 2026/27', added: { senior: ['2027-01-02'] }, notices: [] }; await w.sync();
  assert.deepEqual(w.db.season.added, { senior: ['2027-01-02'] });
  w.phq.games[U(100)].teams[0].name = 'Renamed'; const save = w.store.saveGames;
  w.store.saveGames = async (...a) => { w.db.season = { ...w.db.season, added: { senior: ['2027-01-02', '2027-01-09'] } }; return save(...a); };
  await w.sync(); assert.equal(w.db.season.added.senior.length, 2); assert.ok(Date.parse(w.db.season.updatedAt) > 0);
  w.store.getSeason = async () => { throw new Error('Failed to fetch'); }; const was = structuredClone(w.db); await assert.rejects(w.sync()); assert.deepEqual(w.db, was);
});

test('a locked round is left, and the others are still updated', async () => {
  const w = world(made()); await w.sync(); w.phq.games[U(100)].teams[0].name = 'Renamed'; w.locked = Object.keys(w.db.rounds)[0]; await w.sync();
  assert.equal(w.games().filter(g => g.home.name === 'Renamed').length, 5); assert.ok(Date.parse(w.db.season.updatedAt) > 0);
});

test('one at a time: in this tab, and for another admin; then it is free again', async () => {
  const w = world(made()); let go; w.before = a => (a === 'matchesMany' ? new Promise(r => { go = r; }) : null);
  const first = w.sync(); await new Promise(r => setTimeout(r, 5));
  await assert.rejects(syncFixtures(w.store, { today: TODAY }), e => e.hint === 'playhq_running');
  const asked = w.calls; await assert.rejects(syncFixtures({ ...w.store }, { today: TODAY }), e => e.hint === 'playhq_running'); assert.equal(w.calls, asked, 'PlayHQ is not asked');
  go(); await first; assert.equal(w.turn, null); w.before = null; await w.sync();
  const other = world(made()); other.turn = 'someone else'; await assert.rejects(other.sync(), e => e.hint === 'playhq_running'); assert.equal(other.calls, 0); assert.equal(other.turn, 'someone else');
});

test('[TEN-3 may not] switched to another association meanwhile: it stops, and nothing is saved there', async () => {
  for (const when of ['matchesMany', 'saving']) {
    const w = world(made()), a = w.store.org, into = [];
    const save = w.store.saveRound; w.store.saveRound = async r => { into.push(w.store.org.id); if (when === 'saving') w.store.org = { ...a, id: 'b' }; return save(r); };
    w.before = x => { if (x === when) w.store.org = { ...a, id: 'b' }; };
    await assert.rejects(w.sync(), e => e.why === 'switched'); assert.ok(into.every(x => x === 'a'), String(into));
    assert.deepEqual(w.turns.at(-1), ['a', true], 'the turn it had is the one given back');
  }
  const s = staysIn({ org: { id: 'a' }, n: 1, f() { return this.n; } }); assert.equal(s.f(), 1); assert.equal(s.n, 1);
});

test('how a long job ended goes with its turn, for the change history: finished, stopped by the person, or failed', async () => {
  const how = async work => { let said; await oneAtATime({ name: 'how', busy: () => new Error('busy'), ask: async (t, done, h) => { if (done) said = h; } }, work).catch(() => {}); return said; };
  assert.equal(await how(async () => ({ saved: 2 })), 'finished'); assert.equal(await how(async () => undefined), 'finished');
  assert.equal(await how(async () => ({ saved: 1, stopped: true })), 'stopped');
  assert.equal(await how(async () => { throw Object.assign(new Error('x'), { why: 'switched' }); }), 'stopped');
  assert.equal(await how(async () => { throw new Error('no signal'); }), 'failed');
});

test('what runs one at a time gives its turn back whatever happens, and refuses when the database does', async () => {
  const said = [], o = { name: 't', busy: () => new Error('busy'), ask: async (t, done) => { said.push(done); } };
  await assert.rejects(oneAtATime(o, async () => { throw new Error('x'); }), /x/); assert.deepEqual(said, [false, true]);
  let ran = false; await assert.rejects(oneAtATime({ ...o, ask: async () => { throw new Error('no'); } }, async () => { ran = true; }), /no/); assert.equal(ran, false);
  assert.equal(await oneAtATime({ ...o, ask: async (t, done) => { if (done) throw new Error('gone'); } }, async () => 7), 7);
});

test('[PHQ-3 may not] the app asks for nothing that would be refused', () => {
  const S = (org = {}, more = {}) => ({ isAdmin: true, perms: ['allocate'], store: { playhq() {}, org: { plan: 'active', flags: { playhq: true }, playhqLinked: true, ...org } }, ...more });
  assert.equal(mayFetch(S()), true); assert.equal(mayFetch(S({ plan: 'trial' }, { perms: null })), true);
  for (const no of [S({ plan: 'suspended' }), S({ plan: undefined }), S({ flags: {} }), S({ flags: undefined }), S({ playhqLinked: false }), S({ fixtureSource: 'manual' }), S({}, { perms: ['members'] }), S({}, { perms: undefined }), S({}, { isAdmin: false }), S({}, { store: null }), null]) assert.equal(mayFetch(no), false);
});

// ---------- the largest season, whichever way it comes in, through the real store: never more in one save than the database takes (500)

test('5,000 games are saved in parts of at most 100, each game once; cut off and started again, still once', async () => {
  const rows = Array.from({ length: SHAPE.games }, (_, i) => ({ id: 'x' + i, comp: 'Senior Competition', grade: `Senior ${i % 10}`, roundName: 'Round 1', matchType: 'One Day', status: 'UPCOMING', days: [{ day: 1, date: SAT(i % 5), time: '13:00' }],
    home: { name: 'H' + i, org: '' }, away: { name: 'A' + i, org: '' }, ground: 'G', address: '', lat: null, lng: null }));
  const saved = new Map(), parts = []; let fail = 25;
  const q = new Proxy({}, { get: (_, k) => (k === 'then' ? (a, b) => Promise.resolve({ data: [], error: null, count: 1 }).then(a, b) : () => q) });
  const client = { from: () => q, auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) }, rpc: async (fn, a) => { if (fn === 'save_association' || fn === 'save_settings') return { data: 'saved', error: null }; if (fn === 'save_season' || fn === 'change_round') return { data: true, error: null }; if (fn !== 'save_games') return { data: [{ id: 'a', name: 'A', config: {}, plan: 'active' }], error: null };
    if (fail-- === 0) return { data: null, error: { message: 'Failed to fetch' } }; parts.push(a.items.length); for (const it of a.items) saved.set(it.game.id, (saved.get(it.game.id) || 0) + 1); return { data: a.items.length, error: null }; } };
  const store = await createSupabaseStore({ url: 'u', anonKey: 'k' }, { createClient: () => client }); await store.useOrg('a');
  const go = () => saveUpload(store, planUpload({ games: rows, errors: [] }, [], TODAY), { season: { id: 's', name: 'S' }, today: TODAY });
  await assert.rejects(go()); assert.ok(saved.size > 0 && saved.size < 5000); const half = saved.size;
  saved.clear(); parts.length = 0; fail = Infinity; await go();
  assert.equal(saved.size, 5000); assert.ok([...saved.values()].every(n => n === 1)); assert.ok(Math.max(...parts) <= 100); assert.equal(parts.length, 50); assert.ok(half >= 100);
});
