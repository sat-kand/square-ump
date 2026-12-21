import test from 'node:test';
import assert from 'node:assert/strict';
import { editedGame, saveGameEdits } from '../js/game-edits.js';
import { followGameEdits } from '../js/pu-games.js';

const g = { id: 'g1', grade: 'A', home: { name: 'X' }, away: { name: 'Y' }, ground: 'Oval', changeNote: 'Ground: a → b',
  days: [{ date: '2027-01-02', time: '13:00' }], alloc: { '2027-01-02': [{ p: 'u1', n: 'Sam' }] } };

test('editedGame changes teams and ground, keeps the date, start and umpires, and leaves no change note', () => {
  const n = editedGame(g, { home: 'Z', ground: 'Park' });
  assert.equal(n.home.name, 'Z'); assert.equal(n.away.name, 'Y'); assert.equal(n.ground, 'Park'); assert.equal(n.changeNote, '');
  assert.deepEqual(n.days, g.days); assert.deepEqual(n.alloc, g.alloc);
  assert.equal(g.home.name, 'X');
});

test('saveGameEdits saves the edited and removed games of the board only', async () => {
  let saved = null;
  const store = { listGames: async () => [g, { ...g, id: 'g2' }, { ...g, id: 'g3' }], saveGames: async (rid, list) => { saved = list; },
    getRound: async () => null, saveRound: async () => {} };
  await saveGameEdits(store, { rid: 'r1', edits: { g1: { home: 'X', away: 'W', ground: 'Oval' } }, removals: ['g2'] });
  assert.deepEqual(saved.map(x => [x.id, x.away.name, !!x.removed, Object.keys(x.alloc).length]), [['g1', 'W', false, 1], ['g2', 'Y', true, 0]]);
});

test('a player umpire’s choice shows the edited game’s new teams and ground', async () => {
  const saved = {};
  const avail = [{ seasonId: 's1', email: 'p@x.test', picks: [{ gameId: 'pu-1', dates: ['2027-01-02'], label: 'A v B', ground: 'Oval',
    custom: { grade: 'U14', round: 'Round 3', home: 'A', away: 'B', ground: 'Oval', days: [{ day: 1, date: '2027-01-02', time: '09:00' }] } }, { gameId: 'other', dates: ['2027-01-02'] }] },
    { seasonId: 's1', email: 'q@x.test', picks: [{ gameId: 'other', dates: ['2027-01-02'] }] }];
  const store = { listAvailability: async () => avail, saveAvailability: async a => { saved[a.email] = a; } };
  await followGameEdits(store, { season: { id: 's1' }, edits: { 'pu-1': { home: 'A', away: 'C', ground: 'Park' } } });
  const p = saved['p@x.test'].picks[0];
  assert.equal(p.ground, 'Park'); assert.equal(p.label, 'A v C'); assert.equal(p.custom.away, 'C'); assert.deepEqual(p.dates, ['2027-01-02']);
  assert.deepEqual(saved['p@x.test'].picks[1], avail[0].picks[1]);
  assert.equal(saved['q@x.test'], undefined);
});
