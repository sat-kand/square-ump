// Two people saving at the same time (FIX-2, AVL-5, ASC-8): nobody's change is lost, the same field changed twice is asked about, and
// what can't be checked is not saved. The database's half is in supabase/tests/rls.sql.
import test from 'node:test';
import assert from 'node:assert/strict';
import { changeGames, changeSeason, BUSY, UNSURE } from '../js/safe-save.js';
import { saveGameEdits } from '../js/game-edits.js';
import { withDates } from '../js/added-dates.js';
import { withReadCache } from '../js/store-supabase.js';
import { setGroups, publishChecks, publishedSnapshot } from '../js/logic.js';

const copy = x => structuredClone(x), SAT = '2027-01-09', SUN = '2027-01-10';
const game = (id, more) => ({ id, grade: 'Senior A', home: { name: 'Hawks' }, away: { name: 'Kites' }, ground: 'Oval 1', slots: 1, days: [{ day: 1, date: SAT }], alloc: {}, ...more });
// One database, and as many sessions on it as are asked for. between: what someone else does just before the next save arrives.
function database({ games = [game('g1'), game('g2')], season = null } = {}) {
  const db = { games: new Map(games.map(g => [g.id, copy(g)])), season: copy(season), at: 1, between: [], down: false, asked: [] };
  const mark = g => JSON.stringify(g), up = () => { if (db.down) throw new TypeError('Failed to fetch'); };
  const raw = () => ({ org: { id: 'a' },
    async listGames() { up(); return [...db.games.values()].map(copy); },
    async getGamesToSave() { up(); db.asked.push('read'); return { games: [...db.games.values()].map(copy), marks: new Map([...db.games].map(([id, g]) => [id, mark(g)])) }; },
    async saveGamesSeen(rid, list, marks) { const b = db.between.shift(); if (b) b(db); up(); db.asked.push('save'); if (list.some(g => mark(db.games.get(g.id)) !== marks.get(g.id))) return false; for (const g of list) db.games.set(g.id, copy(g)); return true; },
    async saveGame(rid, g) { db.games.set(g.id, copy(g)); }, async getRound() { return { id: 'r' }; }, async saveRound() {},
    async getSeason() { up(); return copy(db.season); },
    async getSeasonToSave() { up(); return { season: copy(db.season), id: db.season && db.season.id, at: db.at }; },
    async saveSeasonSeen(s, seen) { const b = db.between.shift(); if (b) b(db); up(); if ((db.season && db.season.id) !== seen.id || db.at !== seen.at) return false; db.season = copy(s); db.at++; return true; } });
  return { db, open: () => withReadCache(raw(), () => 'x') };
}
const ann = [{ p: 'u1', n: 'Ann' }], allocate = async (s, id, who = ann) => { const g = (await s.listGames('r')).find(x => x.id === id); return () => s.saveGame('r', { ...g, alloc: { ...g.alloc, [SAT]: who }, allocBy: { name: 'Bob' } }); };
const was = g => ({ home: g.home.name, away: g.away.name, ground: g.ground, on: [] });
const ground = (s, to, ask) => saveGameEdits(s, { rid: 'r', edits: { g1: { home: 'Hawks', away: 'Kites', ground: to } }, was: { g1: was(game('g1')) }, ask });

test('one admin changes the ground while another allocates: both are kept, whichever saves first', async () => {
  for (const order of ['ground first', 'umpire first']) {
    const { db, open } = database(), a = open(), b = open(); await a.listGames('r'); const put = await allocate(b, 'g1');
    if (order === 'ground first') { await ground(a, 'Oval 2'); await put(); } else { await put(); await ground(a, 'Oval 2'); }
    for (const g of [db.games.get('g1'), (await open().listGames('r'))[0]]) assert.deepEqual([g.ground, g.alloc[SAT]], ['Oval 2', ann], order);
  }
});

test('...and when the second arrives between the first one’s look and its save', async () => {
  const one = database(), a = one.open(); await a.listGames('r'); one.db.between.push(d => { d.games.get('g1').alloc = { [SAT]: copy(ann) }; }); await ground(a, 'Oval 2');
  assert.deepEqual([one.db.games.get('g1').ground, one.db.games.get('g1').alloc[SAT]], ['Oval 2', ann]); assert.deepEqual(one.db.asked, ['read', 'save', 'read', 'save'], 'it looked again');
  const two = database(), put = await allocate(two.open(), 'g1'); two.db.between.push(d => { d.games.get('g1').ground = 'Oval 2'; }); await put();
  assert.deepEqual([two.db.games.get('g1').ground, two.db.games.get('g1').alloc[SAT]], ['Oval 2', ann]);
});

test('what was not edited is left as it is now: another game, a date, a note, an umpire', async () => {
  const { db, open } = database(), a = open(); await a.listGames('r');
  Object.assign(db.games.get('g1'), { days: [{ day: 1, date: SUN }], slots: 2, alloc: { [SUN]: [null, ...ann] } }); db.games.get('g2').ground = 'Elsewhere';
  await ground(a, 'Oval 2'); const g = db.games.get('g1');
  assert.deepEqual([g.days[0].date, g.slots, g.alloc[SUN], g.ground, db.games.get('g2').ground], [SUN, 2, [null, ...ann], 'Oval 2', 'Elsewhere']);
});

test('the same field changed by both: what is there now is shown first; going back saves nothing, going on saves mine', async () => {
  const { db, open } = database(), a = open(); db.games.get('g1').ground = 'Oval 9'; let shown = null;
  await assert.rejects(ground(a, 'Oval 2', async lines => { shown = lines; return false; }), e => e.quiet); assert.match(shown[0], /the ground is now “Oval 9”\. You entered “Oval 2”/); assert.equal(db.games.get('g1').ground, 'Oval 9');
  await ground(a, 'Oval 2', async () => true); assert.equal(db.games.get('g1').ground, 'Oval 2');
  shown = null; await ground(a, 'Oval 2', async l => { shown = l; return false; }); assert.equal(shown, null, 'the same value is no clash');
});

test('a clash that comes up between asking and saving is asked about too, and the same one only once', async () => {
  const { db, open } = database(), asked = []; db.between.push(d => { d.games.get('g1').ground = 'Oval 9'; }, d => { d.games.get('g1').slots = 2; });
  await ground(open(), 'Oval 2', async l => { asked.push(l); return true; }); assert.equal(asked.length, 1); assert.deepEqual([db.games.get('g1').ground, db.games.get('g1').slots], ['Oval 2', 2]);
});

test('removing a game someone has just been put on says who; editing one taken off meanwhile says so and leaves it off', async () => {
  const { db, open } = database(); db.games.get('g1').alloc = { [SAT]: copy(ann) }; let said = '';
  await assert.rejects(saveGameEdits(open(), { rid: 'r', removals: ['g1'], was: { g1: was(game('g1')) }, ask: async l => { said = l[0]; return false; } })); assert.match(said, /Ann has been put on it since/); assert.ok(!db.games.get('g1').removed);
  Object.assign(db.games.get('g1'), { removed: true, alloc: {} }); assert.deepEqual(await ground(open(), 'Oval 2'), ['Hawks v Kites']); assert.equal(db.games.get('g1').ground, 'Oval 1');
});

test('a save on the board to a game taken off meanwhile is refused with the reason, not reported as saved', async () => {
  const { db, open } = database(), put = await allocate(open(), 'g1'); Object.assign(db.games.get('g1'), { removed: true, allocBy: { name: 'Cy' } });
  await assert.rejects(put(), e => e.reload && /Cy took this game off the board/.test(e.message)); assert.deepEqual(db.games.get('g1').alloc, {});
});

test('what is stored now can’t be read: nothing is saved, and it says so. No signal during the save: never reported as saved', async () => {
  const { db, open } = database(), a = open(), put = await allocate(a, 'g1'); db.down = true;
  for (const go of [put, () => ground(a, 'Oval 2')]) await assert.rejects(go(), e => e.message === UNSURE); db.down = false;
  assert.deepEqual(db.games.get('g1'), game('g1')); db.between.push(d => { d.down = true; }); await assert.rejects(put()); db.down = false; await put(); assert.deepEqual(db.games.get('g1').alloc[SAT], ann, 'the same again, once there is a signal');
});

test('someone who never stops saving: it gives up after a few turns and says so', async () => {
  const { db, open } = database(); db.between = Array.from({ length: 20 }, (_, i) => d => { d.games.get('g1').slots = i + 2; });
  await assert.rejects(ground(open(), 'Oval 2'), e => e.message === BUSY); assert.equal(db.games.get('g1').ground, 'Oval 1');
});

test('more than 100 games: what was saved before another change came in is not sent again', async () => {
  const many = Array.from({ length: 150 }, (_, i) => game('x' + i)), { db, open } = database({ games: many }); db.between.push(null, d => { d.games.get('x120').ground = 'New'; });
  const all = await changeGames(open(), 'r', many.map(g => g.id), g => (g.slots === 2 ? null : { game: { ...g, slots: 2 } }));
  assert.ok([...db.games.values()].every(g => g.slots === 2)); assert.equal(db.games.get('x120').ground, 'New'); assert.deepEqual(db.asked, ['read', 'save', 'save', 'read', 'save']); assert.ok(all.every(g => g.slots === 2));
});

// ----- dates -----
const season = { id: 's1', name: 'Summer', calendar: [{ comp: 'senior', dates: [SAT], from: 'playhq' }], added: { junior: ['2027-02-06'] }, notices: [{ id: 'n0', groups: ['junior'] }], uploaded: { by: 'Cy' } };
const add = (s, on, off = [], key = 'senior') => changeSeason(s, now => withDates(now, [{ key, on, off }], { today: '2027-01-01' }));

test('two admins each add a date: both are stored with both notices, in either order and at the same moment', async () => {
  setGroups({ name: 'A', groups: [{ key: 'senior', name: 'Senior' }, { key: 'junior', name: 'Junior' }] });
  for (const how of ['one after the other', 'the other way', 'together']) {
    const { db, open } = database({ season }), a = open(), b = open(); await Promise.all([a.getSeason(), b.getSeason()]); const A = () => add(a, ['2027-03-06']), B = () => add(b, ['2027-03-13']);
    if (how === 'together') await Promise.all([A(), B()]); else if (how === 'the other way') { await B(); await A(); } else { await A(); await B(); }
    for (const s of [db.season, await open().getSeason()]) { assert.deepEqual(s.added, { junior: ['2027-02-06'], senior: ['2027-03-06', '2027-03-13'] }, how); assert.equal(s.notices.length, 3, how); assert.deepEqual(s.uploaded, { by: 'Cy' }); }
    assert.deepEqual(db.season.calendar.filter(e => e.comp === 'senior').flatMap(e => e.dates).sort(), [SAT, '2027-03-06', '2027-03-13']);
  }
});

test('one takes a date off while another adds one; a date both add tells members once; another season is not written over', async () => {
  const { db, open } = database({ season }), a = open(); db.between.push(d => { d.season = withDates(d.season, [{ key: 'senior', on: ['2027-03-06'], off: [] }], { today: '2027-01-01' }); d.at++; });
  await add(a, [], ['2027-02-06'], 'junior'); assert.deepEqual(db.season.added, { senior: ['2027-03-06'] }); assert.deepEqual(db.season.notices.map(n => n.groups[0]), ['senior'], 'the notice about the date taken off goes');
  await add(a, ['2027-03-06']); assert.equal(db.season.notices.length, 1);
  db.between.push(d => { d.season = { id: 's2', added: {} }; d.at++; }); await assert.rejects(changeSeason(a, now => { if (now.id !== 's1') throw new Error('another season'); return { ...now, x: 1 }; }), /another season/); assert.deepEqual(db.season, { id: 's2', added: {} });
  db.down = true; await assert.rejects(add(a, [SUN]), e => e.message === UNSURE);
});

// ----- publishing -----
test('publishing asks about every umpire on every day of every game, under their own group’s answer', () => {
  setGroups({ name: 'A', groups: [{ key: 'senior', name: 'Senior' }, { key: 'junior', name: 'Junior' }], gradeGroups: { 'Senior A': 'senior', U14: 'junior' } });
  const two = game('g1', { days: [{ day: 1, date: SAT }, { day: 2, date: SUN }], alloc: { [SAT]: ann, [SUN]: [{ p: 'u2', n: 'Bo' }] } });
  const games = [two, game('g2', { grade: 'U14', slots: 2, alloc: { [SAT]: [null, ...ann] } }), game('g3', { removed: true, alloc: { [SAT]: ann } }), game('g4', { slots: 0, alloc: { [SAT]: ann } })];
  assert.deepEqual(publishChecks(games), [{ game: 'g1', day: SAT, p: 'u1', key: `senior:${SAT}` }, { game: 'g1', day: SUN, p: 'u2', key: `senior:${SUN}` }, { game: 'g2', day: SAT, p: 'u1', key: `junior:${SAT}` }]);
  assert.deepEqual(Object.keys(publishedSnapshot(games)), ['g1', 'g2']);
});
