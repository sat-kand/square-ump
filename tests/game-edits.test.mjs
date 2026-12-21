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
