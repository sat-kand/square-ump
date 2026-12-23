import test from 'node:test';
import assert from 'node:assert/strict';
import { roundLastDay, roundEditableUntil, roundPastWindow, roundLocked, membershipOf, renewalPending } from '../js/logic.js';
import { rowToMembershipLine } from '../js/supabase-map.js';

const round = { end: '2026-12-06', starts: [{ date: '2026-12-06', later: ['2026-12-07'] }] };
const games = [{ days: [{ date: '2026-12-05' }, { date: '2026-12-06' }] }, { days: [{ date: '2026-12-06' }] }];

test('the last day is the latest game day; without games, the end date or a later day of a game running past it', () => {
  assert.equal(roundLastDay(round, games), '2026-12-06');
  assert.equal(roundLastDay(round, []), '2026-12-07');
  assert.equal(roundLastDay({}, []), '');
});

test('a round can be changed for a week after its last day', () => {
  assert.equal(roundEditableUntil(round, games), '2026-12-13');
  assert.equal(roundPastWindow(round, games, '2026-12-13'), false);
  assert.equal(roundPastWindow(round, games, '2026-12-14'), true);
  assert.equal(roundPastWindow({}, [], '2030-01-01'), false, 'a round with no dates never locks');
});

test('past the week it is locked unless a Full Admin has opened it and the 24 hours are not up', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');
  assert.equal(roundLocked(round, games, '2026-12-20', null, now), true);
  assert.equal(roundLocked(round, games, '2026-12-20', '2026-12-20T10:00:00Z', now), false);
  assert.equal(roundLocked(round, games, '2026-12-20', '2026-12-19T23:00:00Z', now), true);
  assert.equal(roundLocked(round, games, '2026-12-10', null, now), false);
});

test('another association line carries what tells whether they are a member there now', () => {
  const line = rowToMembershipLine({ association_id: 'b', active: true, approved: true, renewed_year: 2025, membership: '',
    associations: { name: 'Bay Umpires', membership: { yearStart: 7 }, timezone: 'Australia/Sydney' } });
  assert.equal(line.orgName, 'Bay Umpires');
  assert.equal(membershipOf(line), 'member');
  assert.equal(typeof renewalPending(line.org, line), 'boolean');
  assert.equal(membershipOf(rowToMembershipLine({ association_id: 'c', active: false, suspended: true, associations: { name: 'C' } })), 'suspended');
});
