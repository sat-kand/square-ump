// The details a person types about themselves, and when they are asked to agree (js/logic.js, js/legal.js).
// The database holds to the same rules (migration 0077, supabase/tests/permissions.sql).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, nameProblem, cleanMobile, mobileProblem, birthProblem, under18, joinSettings, joinFieldsFor } from '../js/logic.js';
import { LEGAL_VERSION, termsState, noteAgreed, TERMS_KEY } from '../js/legal.js';

const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };

test('names are letters of any language, with spaces, hyphens, apostrophes and full stops', () => {
  for (const ok of ['Jo', 'O', 'José', 'Nguyễn', 'Mary Jane', 'Smith-Jones', "O'Brien", 'O’Brien', 'St. John', 'प्रिया', '  Sam  ']) assert.equal(nameProblem(ok), '', ok);
  for (const bad of ['Sam1', 'Sam@', '-Sam', '.', 'Sam 🙂', 'Sam_Lee', 'a'.repeat(51)]) assert.notEqual(nameProblem(bad), '', bad);
  assert.equal(cleanName('  Mary   Jane '), 'Mary Jane');
});

test('a mobile is an Australian one, kept as ten digits', () => {
  for (const v of ['0412345678', '0412 345 678', '+61 412 345 678', '+61412345678']) { assert.equal(cleanMobile(v), '0412345678', v); assert.equal(mobileProblem(v), '', v); }
  for (const v of ['0212345678', '041234567', '04123456789', '+64 21 123 4567', 'call me']) assert.notEqual(mobileProblem(v), '', v);
  assert.equal(mobileProblem('  '), '', 'blank is for the required mark, not this');
});

test('a date of birth is between 5 and 100 years ago', () => {
  const today = new Date(2026, 11, 31);
  for (const v of ['2021-12-31', '1990-03-14', '1926-12-31']) assert.equal(birthProblem(v, today), '', v);
  for (const v of ['2022-01-01', '2027-01-01', '1926-12-30']) assert.notEqual(birthProblem(v, today), '', v);
});

test('under 18 until the eighteenth birthday, which is when a parent is no longer asked', () => {
  const today = new Date(2026, 11, 31);
  for (const v of ['2009-01-01', '2015-03-14', '2025-01-01', '2026-12-31']) assert.equal(under18(v, today), true, v);      // as the database counts, also a date that is no good
  for (const v of ['2008-12-31', '1990-03-14', '']) assert.equal(under18(v, today), false, v);
});

test('mobile and date of birth are asked of everyone, whatever an association set', () => {
  const org = { joining: { fields: { phone: 'off', dob: 'optional', address: 'off' } } };
  assert.equal(joinSettings(org).fields.phone, 'required');
  assert.equal(joinSettings(org).fields.dob, 'required');
  assert.equal(joinSettings(org).fields.address, 'off');
  assert.deepEqual(joinFieldsFor(org).filter(f => f.fixed).map(f => [f.key, f.level]), [['phone', 'required'], ['dob', 'required']]);
});

test('an agreement is remembered for this person and version, so later starts ask nothing', async () => {
  globalThis.localStorage = memory();
  let asked = 0;
  const store = { getTermsState: async () => { asked++; return 'ok'; } };
  assert.equal(await termsState(store, 'a@x.test'), 'ok');
  assert.equal(await termsState(store, 'a@x.test'), 'ok');
  assert.equal(asked, 1);
  assert.equal(await termsState(store, 'b@x.test'), 'ok');
  assert.equal(asked, 2, 'someone else on the device is asked about');
  localStorage.setItem(TERMS_KEY, `an-older-version|a@x.test`);
  await termsState(store, 'a@x.test');
  assert.equal(asked, 3, 'a new version asks again');
});

test('what is still needed is passed on and not remembered; no signal or demo lets them in', async () => {
  globalThis.localStorage = memory();
  for (const state of ['new', 'updated']) {
    assert.equal(await termsState({ getTermsState: async () => state }, 'a@x.test'), state);
    assert.equal(localStorage.getItem(TERMS_KEY), null);
  }
  assert.equal(await termsState({ getTermsState: async () => { throw new Error('offline'); } }, 'a@x.test'), 'ok');
  assert.equal(localStorage.getItem(TERMS_KEY), null, 'asked again next start');
  assert.equal(await termsState({}, 'a@x.test'), 'ok');
  noteAgreed('a@x.test');
  assert.equal(localStorage.getItem(TERMS_KEY), `${LEGAL_VERSION}|a@x.test`);
});
