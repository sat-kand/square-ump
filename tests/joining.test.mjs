import test from 'node:test';
import assert from 'node:assert/strict';
import { joinSettings, joinFieldsFor, joinBank, missingJoinDetails, canUmpire, setMembershipRequired, membershipOf } from '../js/logic.js';
import { rowToUmpire } from '../js/supabase-map.js';

test('an association with no joining settings asks for a mobile, lists itself and needs approval', () => {
  const s = joinSettings({});
  assert.equal(s.open, true);
  assert.equal(s.membershipRequired, true);
  assert.equal(s.fields.phone, 'required');
  assert.equal(s.fields.dob, 'required');               // asked of everyone, whatever the association set
});

test('settings are read from the association, ignoring junk values', () => {
  const org = { joining: { open: false, membershipRequired: false, fields: { dob: 'required', address: 'off', phone: 'bogus' } } };
  const s = joinSettings(org);
  assert.equal(s.open, false);
  assert.equal(s.membershipRequired, false);
  assert.deepEqual([s.fields.dob, s.fields.address, s.fields.phone], ['required', 'off', 'required']);
  assert.ok(!joinFieldsFor(org).some(f => f.key === 'address'));
});

test('required details still blank are named; names are always required', () => {
  const org = { joining: { fields: { dob: 'required' } } };
  assert.deepEqual(missingJoinDetails(org, { firstName: 'A', lastName: 'B', phone: '04' }), ['Date of birth']);
  assert.deepEqual(missingJoinDetails(org, {}), ['First name', 'Last name', 'Mobile', 'Date of birth']);
  assert.deepEqual(missingJoinDetails(org, { firstName: 'A', lastName: 'B', phone: ' ', dob: '2000-01-01' }), ['Mobile']);
});

test('[ALC-3 may] someone waiting can be allocated only where membership is not required', () => {
  const waiting = { pid: 'p', email: 'a@b.c', active: false };
  assert.equal(membershipOf(waiting), 'applied');
  setMembershipRequired(true);
  assert.equal(canUmpire(waiting), false);
  setMembershipRequired(false);
  assert.equal(canUmpire(waiting), true);
  assert.equal(canUmpire({ ...waiting, rejected: true }), false);
  assert.equal(canUmpire({ ...waiting, suspended: true }), false);
  setMembershipRequired(true);
});

test('when they asked to join comes back from the membership row', () => {
  assert.equal(rowToUmpire({ pid: 'p', email: 'a@b.c', active: false, created_at: '2026-11-23T01:00:00Z', people: {} }).createdAt, '2026-11-23T01:00:00Z');
});

test('the form follows the admin\'s order, with anything not placed yet at the end; what is removed waits in the bank', () => {
  const own = { key: 'q1', label: 'Shirt Size', type: 'choice', options: ['M', 'L'], level: 'required' };
  const old = { key: 'q2', label: 'Years Umpiring', type: 'text', options: [], level: 'optional' };
  const org = { joining: { fields: { address: 'off' }, custom: [own], bank: [old, own], order: ['q1', 'dob'] } };
  assert.deepEqual(joinFieldsFor(org).map(f => f.key), ['q1', 'dob', 'phone', 'accreditation', 'accreditationProvider']);
  assert.deepEqual(joinBank(org).map(f => [f.key, !!f.custom, f.level]), [['address', false, 'optional'], ['q2', true, 'optional']], 'a question back on the form is not in the bank as well');
  assert.deepEqual(joinFieldsFor({}).map(f => f.key), ['phone', 'dob', 'address', 'accreditation', 'accreditationProvider'], 'an association that never arranged it keeps the usual order');
});
