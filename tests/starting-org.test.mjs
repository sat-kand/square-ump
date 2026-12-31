import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startingOrg } from '../js/logic.js';

const orgs = [{ id: 'member' }, { id: 'run' }];
const open = o => startingOrg({ orgs, officerIn: ['run'], ...o });

test('an admin opens on the association they run, not one they only belong to, however it was chosen before', () => {
  assert.equal(open({}), 'run');
  assert.equal(open({ picked: 'member' }), 'run');
});
test('a choice made while the app is open holds, and a stale or unknown one does not', () => {
  assert.equal(open({ visit: 'member' }), 'member');
  assert.equal(open({ visit: 'gone', picked: 'gone' }), 'run');
});
test('someone who runs nothing keeps the association they chose, else the first', () => {
  assert.equal(open({ officerIn: [], picked: 'run' }), 'run');
  assert.equal(open({ officerIn: [] }), 'member');
  assert.equal(startingOrg({ orgs: [], officerIn: [] }), null);
});
