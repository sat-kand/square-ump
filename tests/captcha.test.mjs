import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captchaToken } from '../js/captcha.js';

test('no box on the page (demo, local) means no check and no token', async () => {
  assert.equal(await captchaToken(null), '');
});
