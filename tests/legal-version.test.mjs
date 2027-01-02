// The database records acceptance only of published versions (migration 0046), so a new version needs a migration too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { LEGAL_VERSION } from '../js/legal.js';

test('the current Terms version is one the database accepts', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const inserts = readdirSync(dir).map(f => readFileSync(new URL(f, dir), 'utf8')).flatMap(s => s.match(/insert into terms_versions[^;]*;/g) || []);
  assert.ok(inserts.join('').includes(`('${LEGAL_VERSION}')`), `add ${LEGAL_VERSION} to terms_versions in a new migration`);
});

const url = f => new URL(`../js/${f}?${Math.random()}`, import.meta.url).href;
const live = () => { const s = readFileSync(new URL('../js/legal.js', import.meta.url), 'utf8'), get = n => JSON.parse(s.match(new RegExp(`^const ${n} = (".*");$`, 'm'))[1]); return [get('TERMS'), get('PRIVACY')]; };

test('the proposed wording: each piece fits once, changes something, and its version waits in a migration without a day', async () => {
  const { VERSION, TERMS_CHANGES, PRIVACY_CHANGES, proposed } = await import(url('legal-next.js'));
  const [terms, privacy] = live(), next = proposed(terms, privacy);
  assert.notEqual(VERSION, LEGAL_VERSION);
  for (const [was, is] of [...TERMS_CHANGES, ...PRIVACY_CHANGES]) assert.ok(was && is && was !== is);
  for (const [a, b] of [[terms, next.terms], [privacy, next.privacy]]) {
    assert.notEqual(a, b); assert.ok(!/undefined|\[object/.test(b));
    const heads = t => [...t.matchAll(/^### (\d+)\. /gm)].map(m => +m[1]); assert.deepEqual(heads(b), heads(b).map((_, i) => i + 1), 'the sections are still numbered in order');
  }
  const sql = readFileSync(new URL('../supabase/migrations/0089_terms_in_force.sql', import.meta.url), 'utf8');
  assert.ok(sql.includes(`'${VERSION}'`)); assert.ok(!new RegExp(`'${VERSION}'[^;]*'\\d{4}-\\d\\d-\\d\\d'::date`).test(sql));
});

test('a release alone never changes the Terms: the wording follows what the database says applies', async () => {
  const L = await import(url('legal.js')), { VERSION } = await import(url('legal-next.js')), [terms] = live();
  assert.equal(L.legalNow(), LEGAL_VERSION); assert.equal(L.legalNext(), null);
  assert.equal((await L.legalText()).terms, terms);
  L.useLegal({ now: LEGAL_VERSION, next: { version: VERSION, on: '2027-02-01' } });          // announced, not in force
  assert.equal((await L.legalText()).terms, terms); assert.equal(L.legalNext().on, '2027-02-01');
  const coming = await L.legalText(true); assert.notEqual(coming.terms, terms); assert.equal(coming.date, '1 February 2027');
  L.useLegal({ now: VERSION }); assert.notEqual((await L.legalText()).terms, terms); assert.equal(L.legalNext(), null);
  L.useLegal({ now: '2031-01-01' }); assert.equal((await L.legalText()).terms, terms, 'a version this build does not have: the wording it does have, under its own date');
  for (const odd of [null, {}, { now: 5 }, 'x']) L.useLegal(odd);
  L.useLegal({ now: LEGAL_VERSION, next: { version: VERSION, on: 'soon' } }); assert.equal(L.legalNext(), null);
});
