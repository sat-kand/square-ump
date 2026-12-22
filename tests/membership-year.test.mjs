import test from 'node:test';
import assert from 'node:assert/strict';
import { yearOn, yearName, yearRange, membershipYear, membersCsv } from '../js/membership-year.js';
import { standingOf, canUmpire, membershipOf, MEMBER_CHANGE } from '../js/logic.js';

const org = { timezone: 'Australia/Sydney', membership: { default: 'Member', types: [{ key: 'life', name: 'Life Member', auto: true }, { key: 'pm', name: 'Principal Member' }] } };
const jan = { ...org, membership: { ...org.membership, yearStart: 1 } };
const now = membershipYear(org), member = { approved: true, active: true };

test('the year turns on its first day', () => {
  assert.equal(yearOn('2027-06-30', 7), 2026);
  assert.equal(yearOn('2027-07-01', 7), 2027);
  assert.equal(yearOn('2027-01-01', 1), 2027);
});

test('a year is named and described by its dates', () => {
  assert.equal(yearName(2026, org), '2026/27');
  assert.equal(yearName(2099, org), '2099/00');
  assert.equal(yearName(2026, jan), '2026');
  assert.equal(yearRange(2026, org), '1 July 2026 to 30 June 2027');
  assert.equal(yearRange(2027, { membership: { yearStart: 3 } }), '1 March 2027 to 29 February 2028');
  assert.equal(yearRange(2026, jan), '1 January 2026 to 31 December 2026');
});

test('a member who has not renewed is Renewal Pending, whatever their type, and can still umpire', () => {
  for (const membership of ['', 'pm']) {
    const u = { ...member, membership, renewedYear: now - 1 };
    assert.equal(standingOf(org, u).label, 'Renewal Pending');
    assert.equal(membershipOf(u), 'member');
    assert.ok(canUmpire(u));
  }
  assert.equal(standingOf(org, { ...member, membership: 'pm', renewedYear: now }).label, 'Principal Member');
  assert.equal(standingOf(org, { ...member }).label, 'Member', 'before the database keeps years nobody is pending');
});

test('a type that renews by itself is never pending; someone suspended still shows as suspended', () => {
  assert.equal(standingOf(org, { ...member, membership: 'life', renewedYear: now - 1 }).label, 'Life Member');
  assert.equal(standingOf(org, { ...member, suspended: true, renewedYear: now - 1 }).label, 'Suspended');
});

test('someone who comes back and is approved is renewed for this year', () => {
  assert.equal(standingOf(org, { rejected: true, renewedYear: now - 3, ...MEMBER_CHANGE.approve(org) }).label, 'Member');
});

test('the download: a name that looks like a formula stays text', () => {
  assert.equal(membersCsv([{ firstName: '=1+1', lastName: 'Lee, Jr', email: 'a@example.com', type: 'Member' }]).split('\r\n')[1], '\'=1+1,"Lee, Jr",a@example.com,Member');
});
