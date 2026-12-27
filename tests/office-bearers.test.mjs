// Office bearers linked to member profiles (js/logic.js): who is suggested, who matches, and what title shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestMembers, bearerMatches, bearerTitle, unlinkedBearers } from '../js/logic.js';

const m = (pid, firstName, lastName, extra = {}) => ({ pid, firstName, lastName, name: `${firstName} ${lastName}`, approved: true, ...extra });
const members = [m('1', 'Priya', 'Raman'), m('2', 'Priyan', 'Selvam', { renewedYear: 2000 }), m('3', 'Marcus', 'Lee'),
  m('4', 'Priya', 'Suspended', { suspended: true }), m('5', 'Priya', 'Waiting', { approved: false }), m('6', 'Priya', 'Invited', { approved: false, nonMember: true, invite: 'pending' })];

test('suggestions start at the third letter and offer members only, renewal pending included', () => {
  assert.deepEqual(suggestMembers(members, 'Pr'), []);
  assert.deepEqual(suggestMembers(members, ' pri ').map(u => u.pid), ['1', '2']);
  assert.deepEqual(suggestMembers(members, 'ram').map(u => u.pid), ['1']);
  assert.deepEqual(suggestMembers(members, 'iya'), []);
});

test('a match is the whole name, capitals and spacing aside, less those said to be someone else', () => {
  assert.deepEqual(bearerMatches({ name: '  priya   RAMAN ' }, members).map(u => u.pid), ['1']);
  assert.deepEqual(bearerMatches({ name: 'Priya' }, members), []);
  assert.deepEqual(bearerMatches({ name: 'Priya Raman', not: ['1'] }, members), []);
  assert.deepEqual(bearerMatches({ name: 'Priya Waiting' }, members), []);
});

test('only unlinked office bearers with a member of the same name are offered', () => {
  const org = { bearers: [{ role: 'Secretary', name: 'Priya Raman' }, { role: 'President', name: 'Marcus Lee', pid: '3' }, { role: 'Treasurer', name: 'Nobody Here' },
    { role: 'Umpire manager', name: 'Marcus Lee', pid: 'gone' }] };
  assert.deepEqual(unlinkedBearers(org, members).map(x => [x.at, x.matches.map(u => u.pid)]), [[0, ['1']], [3, ['3']]]);
});

test('the title is every role linked to that member', () => {
  const org = { bearers: [{ role: 'Secretary', name: 'A', pid: '1' }, { role: 'Treasurer', name: 'A', pid: '1' }, { role: 'President', name: 'B' }] };
  assert.equal(bearerTitle(org, '1'), 'Secretary, Treasurer');
  assert.equal(bearerTitle(org, '3'), '');
  assert.equal(bearerTitle(org, undefined), '');
  assert.equal(bearerTitle({}, '1'), '');
});
