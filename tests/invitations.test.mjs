// Invitations (migration 0035): what adding someone saves, and where they stand until they answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMembers } from '../js/import-members.js';
import { membershipOf, canUmpire } from '../js/logic.js';

const add = async (p, opts) => {
  const saved = [];
  await applyMembers({ saveUmpire: async u => saved.push(u) }, { people: [p] }, { newPid: () => 'n1', ...opts });
  return saved[0];
};

test('added by hand: invited, not a member yet', async () => {
  const u = await add({ email: 'a@x.test', firstName: 'A', lastName: 'B', name: 'A B', status: 'new' }, { byHand: true });
  assert.equal(u.sendInvite, true);
  assert.equal(membershipOf({ ...u, invite: 'pending' }), 'invited');
  assert.equal(canUmpire({ ...u, invite: 'pending' }), false);
});

test('from a file: a member straight away, with what was uploaded kept for the invitation', async () => {
  const u = await add({ email: 'a@x.test', firstName: 'A', lastName: 'B', name: 'A B', phone: '0400', address: '1 St', status: 'new' });
  assert.equal(membershipOf({ ...u, invite: 'pending' }), 'member');
  assert.deepEqual(u.invitedInfo, { phone: '0400', address: '1 St' });
});

test('a file adds to what was uploaded while the invitation waits, and nothing for someone who has accepted', async () => {
  const was = { email: 'a@x.test', pid: 'p', name: 'A B', phone: '0400', approved: true, active: true };
  const pending = await add({ email: 'a@x.test', status: 'updated', existing: { ...was, invite: 'pending' }, fills: { address: '1 St' } });
  assert.deepEqual(pending.invitedInfo, { phone: '0400', address: '1 St' });
  const agreed = await add({ email: 'a@x.test', status: 'updated', existing: was, fills: { address: '1 St' } });
  assert.equal('invitedInfo' in agreed, false);
});

test('someone who declined shows as declined', () => {
  assert.equal(membershipOf({ invite: 'declined', nonMember: true, rejected: true }), 'declined');
});
