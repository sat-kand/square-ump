import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { kindOf, plainError, dataError, TELL } from '../js/errors.js';
import { isNetworkError } from '../js/ui.js';

const INSIDE = /row-level|policy|relation|constraint|violates|table|column|syntax|JWT|undefined|schema/i;       // words that are the database's or the code's

test('each kind of refusal is told apart, and never in the database’s words', () => {
  for (const [kind, code, message] of [
    ['permission', '42501', 'new row violates row-level security policy for table "memberships"'], ['permission', '42501', 'permission denied for table audit_log'],
    ['permission', '', 'new row violates row-level security policy'],                              // file storage
    ['validation', '23514', 'new row for relation "meetings" violates check constraint "meetings_link_check"'], ['validation', '23505', 'duplicate key value violates unique constraint "people_pkey"'],
    ['validation', '22P02', 'invalid input syntax for type json'], ['validation', '23502', 'null value in column "pid" of relation "memberships" violates not-null constraint'],
    ['signin', 'PGRST301', 'JWSError JWSInvalidSignature'], ['signin', 'PGRST303', 'JWT expired'], ['signin', '', 'JWT expired'],
    ['network', '', 'TypeError: Failed to fetch'], ['network', '', 'TimeoutError: The server did not answer in time'], ['network', '20', 'AbortError: aborted'],
    ['unexpected', '42P01', 'relation "public.x" does not exist'], ['unexpected', 'PGRST202', 'Could not find the function public.x in the schema cache'], ['unexpected', '57014', 'canceling statement due to statement timeout']]) {
    const e = dataError({ code, message });
    assert.equal(e.kind, kind, message); assert.equal(e.message, TELL[kind]); assert.doesNotMatch(e.message, INSIDE);
    assert.equal(e.detail, message, 'the original is kept for the console'); assert.equal(e.code, code);
    assert.equal(isNetworkError(e), kind === 'network');
  }
});

test('our own refusals are passed on word for word, with their hint', () => {
  for (const [code, message] of [['42501', 'Only a Full Admin can remove a report.'], ['23514', 'Too many changes today. Try again tomorrow.'], ['P0001', 'This round is locked, so it stays.'], ['P0001', 'not_yet']])
    assert.equal(dataError({ code, message }).message, message);
  assert.equal(dataError({ code: 'P0001', message: 'x', hint: 'round_locked' }).hint, 'round_locked');
  assert.equal(plainError(new Error('Choose one under 15 MB.')), 'Choose one under 15 MB.');
});

test('a fault in the app, or nothing at all, gets the general message; one already dealt with says nothing', () => {
  assert.equal(plainError(new TypeError("Cannot read properties of undefined (reading 'x')")), TELL.unexpected);
  assert.equal(plainError(null), TELL.unexpected); assert.equal(plainError({}), TELL.unexpected);
  assert.equal(plainError(Object.assign(new Error(''), { quiet: true })), '');
  assert.equal(kindOf(new TypeError('Failed to fetch')), 'network');
});

test('every sentence our own functions raise can be told from one of Postgres’s', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const said = readdirSync(dir).flatMap(f => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/raise exception '((?:[^']|'')*)'/g)].map(m => m[1].replace(/''/g, "'")));
  assert.ok(said.length > 50);
  for (const code of ['42501', '23514']) for (const s of said) assert.equal(dataError({ code, message: s }).message, s, `this wording looks like Postgres's own, so the app would hide it: ${s}`);
});

test('no page shows an error’s raw text', () => {
  const dir = new URL('../js/', import.meta.url);
  for (const f of readdirSync(dir).filter(x => /^(views-|app)/.test(x)))
    assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /e(rr)?\.message \|\| (String\()?e/, `${f}: use toast(e, 'err') or plainError(e)`);
});
