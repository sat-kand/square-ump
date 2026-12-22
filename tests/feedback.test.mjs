import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceName, pageName, pageDetail } from '../js/views-feedback.js';

test('feedback: the device in a few words', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
  assert.equal(deviceName(iphone, { app: true, width: 390, height: 844 }), 'iPhone, Safari, installed app, 390 × 844');
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0'), 'Windows, Edge');
  assert.equal(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15', { touchMac: true }), 'iPad, Safari');
});

test('feedback: the page is named, and a check-in link never gives away its code', () => {
  assert.equal(pageName('/round/senior-2027-01-09'), 'Assign board');
  assert.equal(pageDetail('/round/senior-2027-01-09/availability'), 'Round availability (/round/senior-2027-01-09/availability)');
  assert.equal(pageDetail('/checkin/riverside/m1/secret-code'), 'Meeting check-in');
  assert.equal(pageName('/report/riverside/r1/g1'), 'Match report');
  assert.equal(pageName('/reports'), 'Match reports');
});
