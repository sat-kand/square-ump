import test from 'node:test';
import './pdca-groups.mjs';
import assert from 'node:assert/strict';
import { applyPlayerUmpires, wantedKeys, pickKey } from '../js/player-umpire.js';

const TODAY = '2026-11-16';
const G = (id, grade, days, extra = {}) => ({ id, grade, comp: 'PDCA Senior Competition', home: { name: `H${id}` }, away: { name: `A${id}` }, ground: 'Oval',
  days: days.map((date, i) => ({ date, day: i + 1 })), slots: 0, alloc: {}, ...extra });

function fakeStore({ picks = [], modes = { regular: true, player: true }, games }) {
  const db = {
    season: { id: 's1' },
    umpires: [{ pid: 'p1', email: 'sk@x.test', name: 'S Renshaw', active: true }, { pid: 'p2', email: 'gs@x.test', name: 'G Hollins', active: true }],
    avail: [{ seasonId: 's1', email: 'sk@x.test', days: {}, modes, picks }],
    games: { r1: games },
    rounds: {},
    settings: {},
  };
  return {
    db,
    getSeason: async () => db.season,
    listAvailability: async () => structuredClone(db.avail),
    listUmpires: async () => structuredClone(db.umpires),
    getSettings: async () => structuredClone(db.settings),
    saveSettings: async s => { db.settings = { ...db.settings, ...structuredClone(typeof s === 'function' ? await s(structuredClone(db.settings || {})) : s) }; },
    listGames: async rid => structuredClone(db.games[rid] || []),
    saveGame: async (rid, g) => { db.games[rid] = db.games[rid].map(x => (x.id === g.id ? structuredClone(g) : x)); },
    saveRound: async r => { db.rounds[r.id] = { ...(db.rounds[r.id] || {}), ...r }; },
    getRound: async id => structuredClone(db.rounds[id] || null),
  };
}
const pick = (gameId, dates) => ({ roundId: 'r1', gameId, comp: 'senior', grade: 'Senior B09', label: 'x', dates });

test('only a player umpire\'s future choices count', () => {
  assert.deepEqual(wantedKeys({ modes: { player: true }, picks: [pick('g1', ['2026-11-21', '2026-11-28'])] }, TODAY),
    [pickKey('r1', 'g1', '2026-11-21'), pickKey('r1', 'g1', '2026-11-28')]);
  assert.equal(wantedKeys({ modes: { player: false }, picks: [pick('g1', ['2026-11-21'])] }, TODAY).length, 1, 'the tick box only hides the section; saved games still count');
  assert.deepEqual(wantedKeys({ modes: { player: true }, picks: [pick('g1', ['2026-11-01'])] }, TODAY), [], 'already played');
  assert.deepEqual(wantedKeys(null, TODAY), []);
  assert.deepEqual(wantedKeys({ modes: { player: true }, picks: [{ ...pick('g1', ['2026-11-21']), comp: 'junior' }] }, TODAY), [], 'Senior games only');
});

test('[PLU-2 may] a chosen game goes on the board with the name filled in and the grade turned on', async () => {
  const store = fakeStore({ picks: [pick('g1', ['2026-11-21'])], games: [G('g1', 'Senior B09', ['2026-11-21', '2026-11-28']), G('g2', 'Senior B09', ['2026-11-21', '2026-11-28'])] });
  const res = await applyPlayerUmpires(store, { today: TODAY });
  assert.equal(res.added.length, 1);
  const [g1, g2] = store.db.games.r1;
  assert.equal(g1.slots, 1, 'the game now needs an umpire, so its grade shows as selected');
  assert.deepEqual(g1.alloc['2026-11-21'], [{ p: 'p1', n: 'S Renshaw', pu: true }]);
  assert.equal(g1.alloc['2026-11-28'], undefined, 'only the day they chose');
  assert.equal(g2.slots, 0, 'other games of the grade are left for the officer');
  assert.ok(store.db.rounds.r1.changedAt, 'the round is marked as changed, so a published round asks to be re-published');
  assert.equal(store.db.rounds.r1.stats.filled, 1);

  const again = await applyPlayerUmpires(store, { today: TODAY });
  assert.deepEqual(again, { added: [], removed: [], blocked: [] }, 'running it again changes nothing');
});

test('the officer\'s own change stands, and a withdrawn choice is taken off', async () => {
  const store = fakeStore({ picks: [pick('g1', ['2026-11-21'])], games: [G('g1', 'Senior B09', ['2026-11-21'])] });
  await applyPlayerUmpires(store, { today: TODAY });

  // The officer puts someone else on the game instead.
  store.db.games.r1[0].alloc['2026-11-21'] = [{ p: 'p2', n: 'G Hollins' }];
  await applyPlayerUmpires(store, { today: TODAY });
  assert.deepEqual(store.db.games.r1[0].alloc['2026-11-21'], [{ p: 'p2', n: 'G Hollins' }], 'not put back');

  // A fresh choice by the member, then they change their mind.
  store.db.games.r1[0].alloc['2026-11-21'] = [null];
  store.db.avail[0].picks = [];
  await applyPlayerUmpires(store, { today: TODAY });
  store.db.avail[0].picks = [pick('g1', ['2026-11-21'])];
  await applyPlayerUmpires(store, { today: TODAY });
  assert.equal(store.db.games.r1[0].alloc['2026-11-21'][0].p, 'p1');
  store.db.avail[0].picks = [];
  const res = await applyPlayerUmpires(store, { today: TODAY });
  assert.equal(res.removed.length, 1);
  assert.deepEqual(store.db.games.r1[0].alloc['2026-11-21'], [null], 'removing the game and saving gives it back');
});

test('[PLU-2 may not] a game a regular umpire already holds is not given a player umpire as another; they are put in if the place is ever emptied', async () => {
  const day = '2026-11-21';
  for (const slots of [1, 2]) {
    const store = fakeStore({ picks: [pick('g1', [day])], games: [G('g1', 'Senior A Grade', [day], { slots, alloc: { [day]: [{ p: 'p2', n: 'G Hollins' }] } })] });
    const res = await applyPlayerUmpires(store, { today: TODAY });
    const g = store.db.games.r1[0];
    assert.equal(g.slots, slots);
    assert.deepEqual(g.alloc[day].filter(Boolean).map(a => a.n), ['G Hollins']);
    assert.equal(res.added.length, 0);
    assert.equal(g.changeNote || '', '', 'the board warns about it; the round is not marked changed');
    // the place is emptied: the next time the officer's app looks, they are put in
    g.alloc[day] = [null, null];
    const again = await applyPlayerUmpires(store, { today: TODAY });
    assert.equal(again.added.length, 1);
  }
});

import { claimsFrom } from '../js/player-umpire.js';
import { slotOptions, assignmentWarnings, autoAllocate } from '../js/logic.js';

test('a player umpire comes first: offered for the game they chose, kept out of every other game that day', () => {
  const umpires = [{ pid: 'p1', email: 'sk@x.test', name: 'S Renshaw', active: true }, { pid: 'p2', email: 'gs@x.test', name: 'G Hollins', active: true }];
  const days = { 'senior:2026-11-21': 'yes', 'junior:2026-11-21': 'yes' };
  const avail = [{ email: 'sk@x.test', days, picks: [pick('g1', ['2026-11-21'])] }, { email: 'gs@x.test', days }];
  const availByEmail = Object.fromEntries(avail.map(a => [a.email, a]));
  const { claimOf, pickOf } = claimsFrom(avail, umpires);
  assert.equal(claimOf('p1', '2026-11-21', 'senior'), 'g1');
  assert.equal(pickOf('p1', '2026-11-21', 'senior').grade, 'Senior B09');
  assert.equal(claimOf('p2', '2026-11-21', 'senior'), null);
  assert.equal(claimOf('p1', '2026-11-21', 'junior'), null, 'in Junior they are a full umpire as usual');
  const g1 = G('g1', 'Senior B09', ['2026-11-21'], { slots: 2 });
  const g2 = G('g2', 'Senior C10', ['2026-11-21'], { slots: 1 });
  const own = slotOptions({ game: g1, date: '2026-11-21', slotIndex: 0, umpires, availByEmail, busy: {}, claimOf }).find(o => o.umpire.pid === 'p1');
  assert.equal(own.group, 'chosen');
  const other = slotOptions({ game: g2, date: '2026-11-21', slotIndex: 0, umpires, availByEmail, busy: {}, claimOf }).find(o => o.umpire.pid === 'p1');
  assert.equal(other.group, 'allocated');
  assert.ok(other.elsewhere);
  assert.deepEqual(assignmentWarnings({ game: g1, date: '2026-11-21', slotIndex: 0, umpire: umpires[0], availByEmail, busy: {}, claimOf }), []);
  assert.match(assignmentWarnings({ game: g2, date: '2026-11-21', slotIndex: 0, umpire: umpires[0], availByEmail, busy: {}, claimOf }).join(), /player umpire/);
  // Auto-fill puts them only in the game they chose, never anywhere else that day.
  const changes = autoAllocate({ games: [g1, g2], umpires, availByEmail, claimOf });
  assert.ok(changes.filter(c => c.entry.p === 'p1').every(c => c.gameId === 'g1' && c.entry.pu));
  // Switched off: nothing is claimed.
  assert.equal(claimsFrom(avail, umpires, false).claimOf('p1', '2026-11-21', 'senior'), null);
  // A Junior game that day: they are offered as usual, with no warning.
  const jg = { ...G('j1', 'Junior U14', ['2026-11-21'], { slots: 1 }), comp: 'PDCA Junior Competition' };
  const jr = slotOptions({ game: jg, date: '2026-11-21', slotIndex: 0, umpires, availByEmail, busy: {}, claimOf }).find(o => o.umpire.pid === 'p1');
  assert.equal(jr.group, 'ok');
  assert.ok(!jr.chosen && !jr.elsewhere);
  assert.deepEqual(assignmentWarnings({ game: jg, date: '2026-11-21', slotIndex: 0, umpire: umpires[0], availByEmail, busy: {}, claimOf }), []);
});

test('a chosen game in an unselected grade is turned on by itself; in a selected grade it is just filled', async () => {
  const s = fakeStore({ picks: [pick('g1', ['2026-11-21']), pick('g2', ['2026-11-28'])], games: [G('g1', 'Senior B09', ['2026-11-21']), G('g2', 'Senior A', ['2026-11-28'], { slots: 1 })] });
  await applyPlayerUmpires(s, { today: TODAY });
  const [g1, g2] = s.db.games.r1;
  assert.equal(g1.slots, 1);
  assert.equal(g1.puOnly, true, 'its grade stays unselected');
  assert.ok(!g2.puOnly, 'a grade the officer selected stays selected as normal');
});

test('Suggest allocations puts the player umpire back in their own empty game first', () => {
  const umpires = [{ pid: 'p1', email: 'sk@x.test', name: 'S Renshaw', active: true }, { pid: 'p2', email: 'gs@x.test', name: 'G Hollins', active: true }];
  const avail = [{ email: 'sk@x.test', days: {}, picks: [pick('g1', ['2026-11-21'])] }, { email: 'gs@x.test', days: { 'senior:2026-11-21': 'yes' } }];
  const { claimOf } = claimsFrom(avail, umpires);
  const g1 = G('g1', 'Senior B09', ['2026-11-21'], { slots: 2 });
  const changes = autoAllocate({ games: [g1], umpires, availByEmail: Object.fromEntries(avail.map(a => [a.email, a])), claimOf });
  assert.deepEqual(changes.map(c => [c.entry.p, !!c.entry.pu]), [['p1', true], ['p2', false]]);
});

test('a player umpire who pulled out: their game (only on for them) leaves the board', async () => {
  const s = fakeStore({ picks: [pick('g1', ['2026-11-21'])], games: [G('g1', 'Senior B09', ['2026-11-21'])] });
  await applyPlayerUmpires(s, { today: TODAY });
  // "I can't do this": the withdrawal frees the place first, and the choice is given back.
  s.db.games.r1[0].alloc['2026-11-21'] = [null];
  s.db.avail[0].picks = [];
  await applyPlayerUmpires(s, { today: TODAY });
  const g = s.db.games.r1[0];
  assert.equal(g.slots, 0);
  assert.ok(!g.puOnly && !g.puGame);
});

test('a game they pulled out of stays off the board when the choice is older than the pull-out', async () => {
  const s = fakeStore({ picks: [pick('g1', ['2026-11-21'])], games: [G('g1', 'Senior B09', ['2026-11-21'])] });
  s.listWithdrawals = async () => [{ email: 'sk@x.test', games: [{ roundId: 'r1', gameId: 'g1', date: '2026-11-21' }] }];
  await applyPlayerUmpires(s, { today: TODAY });
  assert.ok(!(s.db.games.r1[0].alloc || {})['2026-11-21']?.some(Boolean));
});

test('a chosen game whose board is not there yet is added once it is', async () => {
  const s = fakeStore({ picks: [pick('g1', ['2026-11-21'])], games: [] });
  await applyPlayerUmpires(s, { today: TODAY });
  s.db.games.r1 = [G('g1', 'Senior B09', ['2026-11-21'])];
  await applyPlayerUmpires(s, { today: TODAY });
  assert.equal(s.db.games.r1[0].alloc['2026-11-21'][0].p, 'p1');
});

test('[PLU-1 may not] player umpiring is off unless the platform owner has switched it on for the association', async () => {
  const { setPlayerUmpireGroups, PLAYER_UMPIRE_COMPS } = await import('../js/player-umpire.js');
  setPlayerUmpireGroups({ playerUmpire: { enabled: true, groups: ['senior'] } }, ['senior']);
  assert.deepEqual([...PLAYER_UMPIRE_COMPS], []);
  setPlayerUmpireGroups({ flags: { player_umpire: true }, playerUmpire: { enabled: true, groups: ['senior'] } }, ['senior']);
  assert.deepEqual([...PLAYER_UMPIRE_COMPS], ['senior']);
});

import { cleanPicks } from '../js/player-umpire.js';
test('a choice with a day that has no date keeps its real days, and one with none left is dropped', () => {
  const got = cleanPicks([
    { gameId: 'g1', comp: 'senior', dates: ['2027-01-09', null] },
    { dates: [null] },
    { gameId: 'g2', comp: 'senior', dates: [null, 'TBC'] },
    { gameId: 'g3', comp: 'senior', dates: ['2027-01-16', '2027-01-17'] },
  ]);
  assert.deepEqual(got.map(p => [p.gameId, p.dates]), [['g1', ['2027-01-09']], ['g3', ['2027-01-16', '2027-01-17']]]);
});

test('a player umpire put on a board that was already saved or published sends it back to Save for review', async () => {
  for (const was of [{ savedAt: '2026-11-10T00:00:00Z' }, { draftSavedAt: '2026-11-10T00:00:00Z' }, { publishedAt: '2026-11-10T00:00:00Z', published: true }]) {
    const store = fakeStore({ picks: [pick('g1', ['2026-11-21'])], games: [G('g1', 'Senior B09', ['2026-11-21'])] });
    store.db.rounds.r1 = { id: 'r1', ...was };
    await applyPlayerUmpires(store, { today: TODAY });
    assert.equal(store.db.rounds.r1.needsSave, true);
  }
  // a board nobody has saved yet is still being built: nothing to send back
  const fresh = fakeStore({ picks: [pick('g1', ['2026-11-21'])], games: [G('g1', 'Senior B09', ['2026-11-21'])] });
  await applyPlayerUmpires(fresh, { today: TODAY });
  assert.equal(fresh.db.rounds.r1.needsSave, undefined);
});

test('choosing a game again after pulling out of it puts them back on the board', async () => {
  const day = '2026-11-21';
  const w = { email: 'sk@x.test', createdAt: '2026-11-10T10:00:00Z', games: [{ roundId: 'r1', gameId: 'g1', date: day }] };
  // chosen again after the pull-out: a new request
  const again = fakeStore({ picks: [{ ...pick('g1', [day]), at: '2026-11-10T10:05:00Z' }], games: [G('g1', 'Senior B09', [day])] });
  again.listWithdrawals = async () => [w];
  await applyPlayerUmpires(again, { today: TODAY });
  assert.equal(again.db.games.r1[0].alloc[day][0].p, 'p1');
  assert.equal(again.db.rounds.r1.needsSave, undefined);
  // an older choice (or one with no time, saved before the pull-out) stays off
  for (const at of ['2026-11-10T09:00:00Z', undefined]) {
    const old = fakeStore({ picks: [{ ...pick('g1', [day]), ...(at ? { at } : {}) }], games: [G('g1', 'Senior B09', [day])] });
    old.db.avail[0].updatedAt = '2026-11-10T09:30:00Z';
    old.listWithdrawals = async () => [w];
    await applyPlayerUmpires(old, { today: TODAY });
    assert.ok(!(old.db.games.r1[0].alloc || {})[day]?.some(Boolean));
  }
  // saved with no pick time (before this was recorded) but after the pull-out: counts as chosen again
  const noAt = fakeStore({ picks: [pick('g1', [day])], games: [G('g1', 'Senior B09', [day])] });
  noAt.db.avail[0].updatedAt = '2026-11-10T10:30:00Z';
  noAt.listWithdrawals = async () => [w];
  await applyPlayerUmpires(noAt, { today: TODAY });
  assert.equal(noAt.db.games.r1[0].alloc[day][0].p, 'p1');
});

test('a chosen game ticked off before, whose place is empty, is put back once the choice is changed', async () => {
  const day = '2026-11-21';
  const s = fakeStore({ picks: [pick('g1', [day])], games: [G('g1', 'Senior B09', [day])] });
  await applyPlayerUmpires(s, { today: TODAY });
  s.db.games.r1[0].alloc[day] = [null];                                   // emptied since
  await applyPlayerUmpires(s, { today: TODAY });                          // nothing new: stays empty
  assert.ok(!s.db.games.r1[0].alloc[day].some(Boolean));
  await new Promise(r => setTimeout(r, 5));
  s.db.avail[0].picks = [{ ...pick('g1', [day]), at: new Date().toISOString() }];
  await applyPlayerUmpires(s, { today: TODAY });                          // chosen again: back on
  assert.equal(s.db.games.r1[0].alloc[day][0].p, 'p1');
});

test('a board opened again with nothing new saves nothing (a choice still waiting for its place included)', async () => {
  const day = '2026-11-21';
  const g = G('g1', 'Senior B09', [day]);
  g.alloc = { [day]: [{ p: 'p9', n: 'Regular' }] }; g.slots = 1;              // a regular umpire holds it: the choice waits
  const s = fakeStore({ picks: [pick('g1', [day])], games: [g] });
  await applyPlayerUmpires(s, { today: TODAY });
  let saves = 0; const save = s.saveSettings; s.saveSettings = async x => { saves++; return save(x); };
  await applyPlayerUmpires(s, { today: TODAY });
  await applyPlayerUmpires(s, { today: TODAY });
  assert.equal(saves, 0);
});

import { resolvePick } from '../js/player-umpire.js';
import { matchScore } from '../js/pu-games.js';

test('a game a player umpire added: on a board once the officer\'s app has put it there, or mapped to another game', () => {
  const added = { gameId: 'pu-1', comp: 'senior', grade: 'Senior B2', label: 'Westfield CC v Brookvale CC', dates: ['2026-11-21'],
    custom: { grade: 'Senior B2', home: 'Westfield CC', away: 'Brookvale CC', ground: 'Pine Oval', matchType: 'One Day', days: [{ day: 1, date: '2026-11-21', time: '13:00' }] } };
  const avail = { picks: [added] };
  assert.deepEqual(wantedKeys(avail, TODAY), [], 'not on a board yet');
  assert.deepEqual(wantedKeys(avail, TODAY, { puGames: { 'pu-1': 'r1' } }), [pickKey('r1', 'pu-1', '2026-11-21')]);
  assert.deepEqual(wantedKeys(avail, TODAY, { puGames: { 'pu-1': 'r1' }, puMap: { 'pu-1': { gameId: 'g9', roundId: 'r1' } } }), [pickKey('r1', 'g9', '2026-11-21')], 'mapped to a game on the board');
  assert.equal(resolvePick({ ...added, roundId: 'r2' }, { puGames: { 'pu-1': 'r1' } }).roundId, 'r2', 'a choice that knows its round keeps it');
  const umpires = [{ pid: 'p1', email: 'sk@x.test' }];
  const { claimOf } = claimsFrom([{ email: 'sk@x.test', picks: [added] }], umpires, true, { puMap: { 'pu-1': { gameId: 'g9', roundId: 'r1' } } });
  assert.equal(claimOf('p1', '2026-11-21', 'senior'), 'g9');
});

test('the likely match for a game a player umpire added comes first', () => {
  const added = { grade: 'Senior B2', home: { name: 'Westfield CC' }, away: { name: 'Brookvale CC' } };
  const same = { grade: 'Senior B2', home: { name: 'Westfield' }, away: { name: 'Brookvale' } };
  const other = { grade: 'Senior B2', home: { name: 'Northgate CC' }, away: { name: 'Lakeside CC' } };
  assert.ok(matchScore(added, same) > matchScore(added, other));
  assert.ok(matchScore(added, same) > 4, 'enough to be called a likely match');
  assert.equal(matchScore(added, other), 4, 'the same grade alone is not');
});

import { addedToPlace } from '../js/player-umpire.js';

test('[SR-19] a game a player umpire added never takes another game\'s place or moves a grade', () => {
  const u = { email: 'sk@x.test', name: 'S Renshaw' };
  const add = (gameId, grade, comp = 'senior') => ({ u, p: { gameId, comp, custom: { grade } } });
  const stored = [{ id: 'pu-taken', grade: 'Senior B2', comp: 'PDCA Senior Competition', roundId: 'r1' },
    { id: 'pu-mine', grade: 'Senior B2', comp: 'PDCA Senior Competition', roundId: 'r2', addedBy: { email: u.email } }];
  const org = { gradeGroups: { U14: 'junior' } };
  const run = (list, open = ['senior', 'junior']) => addedToPlace(list, stored, org, open);
  assert.deepEqual(run([add('pu-taken', 'Senior B2')]), { place: [], known: {} }, 'another game\'s id is refused');
  assert.deepEqual(run([add('pu-mine', 'Senior B2')]).known, { 'pu-mine': 'r2' }, 'their own, already there, is only noted');
  assert.equal(run([add('pu-1', 'U14')]).place[0].group, 'junior', 'a grade keeps the group it is in');
  assert.equal(run([add('pu-2', 'Senior B2', 'junior')]).place[0].group, 'senior', 'also one known only from its games');
  assert.equal(run([add('pu-2', 'Senior B2', 'junior')]).place[0].comp, 'PDCA Senior Competition');
  assert.deepEqual(run([add('pu-3', 'U14')], ['senior']).place, [], 'not into a group closed to player umpires');
  assert.deepEqual(run([add('pu-4', 'New grade', 'junior'), add('pu-5', 'New grade', 'senior')]).place.map(x => x.group), ['junior', 'junior'], 'a new grade goes into one group');
});

test('[SR-19] a choice dated in the future does not undo an officer\'s removal', async () => {
  const day = '2026-11-21';
  const s = fakeStore({ picks: [{ ...pick('g1', [day]), at: '9999-01-01T00:00:00Z' }], games: [G('g1', 'Senior B09', [day])] });
  await applyPlayerUmpires(s, { today: TODAY });
  s.db.games.r1[0].alloc[day] = [null];
  await applyPlayerUmpires(s, { today: TODAY });
  assert.ok(!s.db.games.r1[0].alloc[day].some(Boolean));
});

test('[PLU-2 may not] a choice naming an open group cannot put them on a game of another group', async () => {
  const day = '2026-11-21';
  const s = fakeStore({ picks: [pick('g1', [day])], games: [{ ...G('g1', 'U12', [day]), comp: 'junior' }] });
  const res = await applyPlayerUmpires(s, { today: TODAY });
  assert.equal(res.added.length, 0);
  assert.ok(!(s.db.games.r1[0].alloc || {})[day]?.some(Boolean));
});

