import test from 'node:test';
import assert from 'node:assert/strict';
import { yearOn, yearName, yearRange, membershipYear, membersCsv } from '../js/membership-year.js';
import { standingOf, canUmpire, membershipOf, renewalPending, suspendedBefore, isNewMember, hasLapsed, slotOptions, availKey, compKeyOf, MEMBER_CHANGE } from '../js/logic.js';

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

test('a member who has not renewed is Renewal pending, whatever their type, and can still umpire', () => {
  for (const membership of ['', 'pm']) {
    const u = { ...member, membership, renewedYear: now - 1 };
    assert.equal(standingOf(org, u).label, 'Renewal pending');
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
  assert.equal(standingOf(org, { rejected: true, renewedYear: now - 3, ...MEMBER_CHANGE.approve(org, { renewedYear: now - 3 }) }).label, 'Member');
});

test('the download: a name that looks like a formula stays text', () => {
  assert.equal(membersCsv([{ firstName: '=1+1', lastName: 'Lee, Jr', email: 'a@example.com', type: 'Member' }]).split('\r\n')[1], '\'=1+1,"Lee, Jr",a@example.com,Member');
});

test('[TEN-8 may not] someone suspended does not carry over to the next year; lifting it leaves them to renew', () => {
  const life = { ...member, membership: 'life', suspended: true };
  assert.equal(suspendedBefore(org, { ...life, renewedYear: now }), false);
  assert.equal(suspendedBefore(org, { ...life, renewedYear: now - 1 }), true, 'even a type that renews by itself');
  assert.equal(suspendedBefore(org, { ...member, renewedYear: now - 1 }), false);
  assert.ok(renewalPending(org, { ...member, suspended: true, renewedYear: now - 1, ...MEMBER_CHANGE.unsuspend(org) }));
});

test('new: joined for the first time this year', () => {
  assert.ok(isNewMember(org, { ...MEMBER_CHANGE.approve(org, {}) }));
  assert.equal(isNewMember(org, { ...MEMBER_CHANGE.approve(org, { renewedYear: now - 2 }) }), false, 'was a member before');
  assert.equal(isNewMember(org, { ...member, renewedYear: now, joinedYear: now - 1 }), false, 'joined last year');
  assert.equal(isNewMember(org, { ...member, renewedYear: now }), false, 'here before years were kept');
});

test('allocating: a member still to renew is offered with the non-members when available', () => {
  const game = { id: 'g', grade: 'A', comp: 'Senior', days: [{ day: 1, date: '2026-11-21' }], slots: 1, alloc: {} };
  const u = (pid, renewedYear) => ({ ...member, pid, email: pid, name: pid, renewedYear });
  const umpires = [u('paid', now), u('due', now - 1), u('quiet', now - 1)];
  const rows = slotOptions({ game, date: '2026-11-21', slotIndex: 0, umpires, busy: {}, pending: x => renewalPending(org, x),
    availByEmail: Object.fromEntries(['paid', 'due'].map(p => [p, { email: p, days: { [availKey(compKeyOf(game), '2026-11-21')]: 'yes' } }])) });
  assert.deepEqual(Object.fromEntries(rows.map(r => [r.umpire.pid, r.group])), { paid: 'ok', due: 'nonmember', quiet: 'none' });
});

test('someone taken off the list after a year without renewing can come back, and is not new', () => {
  const gone = { approved: false, active: false, nonMember: true, renewedYear: now - 2 };
  assert.ok(hasLapsed(gone));
  assert.equal(hasLapsed({ nonMember: true }), false, 'never a member: only came in with an availability sheet');
  assert.equal(membershipOf({ ...gone, nonMember: false }), 'applied', 'asked to join again');
  const back = { ...gone, ...MEMBER_CHANGE.approve(org, gone) };
  assert.equal(standingOf(org, back).label, 'Member');
  assert.equal(isNewMember(org, back), false);
});
