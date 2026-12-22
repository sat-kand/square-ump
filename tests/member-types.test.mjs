import test from 'node:test';
import assert from 'node:assert/strict';
import { memberTypes, memberTypeProblem, standingOf, standings, MEMBER_CHANGE } from '../js/logic.js';

const org = { membership: { default: 'Ordinary Member', types: [{ key: 't1', name: 'Life Member' }, { name: 'Existing Member', fee: 0 }] } };
const ok = { approved: true, active: true };

test('an association starts with Member only; types from before they had keys are left out', () => {
  assert.deepEqual(memberTypes({}), { default: 'Member', types: [] });
  assert.deepEqual(memberTypes(org), { default: 'Ordinary Member', types: [{ key: 't1', name: 'Life Member' }] });
});

test('a member shows their type, or the default when they have none or it is gone; others show where they stand', () => {
  assert.equal(standingOf(org, { ...ok, membership: 't1' }).label, 'Life Member');
  for (const membership of [undefined, '', 'Existing Member', 't9']) assert.deepEqual([standingOf(org, { ...ok, membership }).key, standingOf(org, { ...ok, membership }).label], ['member', 'Ordinary Member']);
  assert.equal(standingOf(org, { membership: 't1' }).label, 'Waiting for Approval');
  assert.equal(standingOf(org, { ...ok, suspended: true, membership: 't1' }).label, 'Suspended');
  assert.deepEqual(standings(org).slice(0, 4).map(x => x[1]), ['Ordinary Member', 'Life Member', 'Renewal Pending', 'Waiting for Approval']);
});

test('approving someone puts them on the default type; lifting a suspension keeps the one they had', () => {
  assert.equal(standingOf(org, { membership: 't1', ...MEMBER_CHANGE.approve({}, {}) }).label, 'Ordinary Member');
  assert.equal(standingOf(org, { ...ok, suspended: true, membership: 't1', ...MEMBER_CHANGE.unsuspend() }).label, 'Life Member');
});

test('a type needs a name of its own', () => {
  const set = memberTypes(org);
  assert.ok(memberTypeProblem(set, ''));
  assert.ok(memberTypeProblem(set, 'life member'));
  assert.ok(memberTypeProblem(set, 'Ordinary Member'));
  assert.ok(memberTypeProblem(set, 'Suspended'));
  assert.ok(memberTypeProblem(set, 'renewal pending'));
  assert.equal(memberTypeProblem(set, 'Life member', 't1'), '', 'renaming a type to itself');
  assert.equal(memberTypeProblem(set, 'ordinary member', ''), '');
  assert.equal(memberTypeProblem(set, 'Honorary Member'), '');
});
