import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRIVACY_CHANGE, privacyChangeDue } from '../js/legal.js';

test('the Privacy policy notice stops on the day the change takes effect', () => {
  assert.equal(privacyChangeDue('2027-01-09'), true);
  assert.equal(privacyChangeDue(PRIVACY_CHANGE.from), false);
});
