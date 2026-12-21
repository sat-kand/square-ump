import test from 'node:test';
import assert from 'node:assert/strict';
import { editedGame } from '../js/game-edits.js';

const g = { id: 'g1', grade: 'A', home: { name: 'X' }, away: { name: 'Y' }, ground: 'Oval',
  days: [{ date: '2027-01-02', time: '13:00' }, { date: '2027-01-09', time: '13:00' }],
  alloc: { '2027-01-02': [{ id: 'u1' }], '2027-01-09': [{ id: 'u2' }] } };

test('editedGame changes details and keeps umpires on the same day number', () => {
  const n = editedGame(g, { home: 'Z', ground: 'Park', time: '14:00', dates: ['2027-01-03', '2027-01-10'] });
  assert.equal(n.home.name, 'Z'); assert.equal(n.away.name, 'Y'); assert.equal(n.ground, 'Park');
  assert.deepEqual(n.days.map(d => d.date), ['2027-01-03', '2027-01-10']);
  assert.ok(n.days.every(d => d.time === '14:00'));
  assert.deepEqual(n.alloc, { '2027-01-03': [{ id: 'u1' }], '2027-01-10': [{ id: 'u2' }] });
  assert.equal(g.home.name, 'X');
});

import { followGameEdits } from '../js/pu-games.js';

test('a player umpire’s choice follows an edited game to its new date, board and ground', async () => {
  const saved = {}; let settings = { puGames: {} };
  const avail = [{ seasonId: 's1', email: 'p@x.test', picks: [{ gameId: 'pu-1', roundId: 'r1', dates: ['2027-01-02'], label: 'A v B', ground: 'Oval',
    custom: { grade: 'U14', round: 'Round 3', home: 'A', away: 'B', ground: 'Oval', days: [{ day: 1, date: '2027-01-02', time: '09:00' }] } }, { gameId: 'other', dates: ['2027-01-02'] }] },
    { seasonId: 's1', email: 'q@x.test', picks: [{ gameId: 'other', dates: ['2027-01-02'] }] }];
  const store = { getSettings: async () => settings, saveSettings: async s => { settings = { ...settings, ...s }; },
    listAvailability: async () => avail, saveAvailability: async a => { saved[a.email] = a; } };
  const games = [{ id: 'pu-1', addedBy: { email: 'p@x.test' }, days: [{ date: '2027-01-02' }] }];
  await followGameEdits(store, { season: { id: 's1' }, games, edits: { 'pu-1': { dates: ['2027-01-09'], time: '10:00', home: 'A', away: 'C', ground: 'Park' } }, where: { 'pu-1': 'r2' } });
  const p = saved['p@x.test'].picks[0];
  assert.deepEqual(p.dates, ['2027-01-09']); assert.equal(p.roundId, 'r2'); assert.equal(p.ground, 'Park'); assert.equal(p.label, 'A v C');
  assert.deepEqual(p.custom.days, [{ day: 1, date: '2027-01-09', time: '10:00' }]);
  assert.deepEqual(saved['p@x.test'].picks[1], avail[0].picks[1]);
  assert.equal(saved['q@x.test'], undefined);
  assert.equal(settings.puGames['pu-1'], 'r2');
});
