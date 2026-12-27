// Every call to another service goes the same way (SECURITY-ARCHITECTURE.md, 2.16; standards EX-1 to EX-10), so a new one can't skip a check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const at = p => new URL('../' + p, import.meta.url), read = p => readFileSync(at(p), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
const functions = readdirSync(at('supabase/functions'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);

// Anyone may call these, signed out too, so there is no caller to ask the database about: each names what lets a request
// through instead. A new one is added here only with the owner's yes.
const PUBLIC = { 'contact-email': /said\.success !== true \|\| !ours\(said\.hostname\)/ };

test('[SR-24] each Edge Function leaves its rules to the file the tests reach, and asks the database first', () => {
  assert.ok(functions.includes('playhq'));
  for (const f of functions) {
    const index = read(`supabase/functions/${f}/index.ts`), rules = readdirSync(at(`supabase/functions/${f}`)).filter(x => x.endsWith('.js')).map(x => read(`supabase/functions/${f}/${x}`)).join('\n');
    assert.match(index, /await respond\(/, `${f}: the order of one request is respond's`);
    if (PUBLIC[f]) assert.match(rules, PUBLIC[f], `${f}: nothing is given out without its check`);
    else assert.match(index, /sb\.rpc\('ask_\w+'/, `${f}: the database says who may, as the caller`);
    assert.doesNotMatch(index, /\bfetch\(|\.from\('(associations|officers|association_flags|feature_flags)'\)/, `${f}: index.ts calls nobody and decides no right`);
    assert.doesNotMatch(index, /console\.(log|info|warn)|console\.error\((?!'[^']*', logLine\(e\)\))/, `${f}: only logLine goes in the log`);
    assert.match(rules, /export const TIME = Object\.freeze\(/, `${f}: every call has an end`); assert.match(rules, /export const SHAPE = Object\.freeze\(/, `${f}: every answer has a size`);
    assert.match(rules, /signal: ctl\.signal, redirect: 'manual'/, f);
  }
});

test('[SR-24] the app itself asks no other service', () => {
  for (const f of readdirSync(at('js')).filter(x => x.endsWith('.js') && !x.startsWith('vendor-'))) assert.doesNotMatch(read('js/' + f), /fetch\(\s*['"`]https?:|api\.playhq\.com/, f);
});

test('the fixtures are updated in one place only, one at a time', () => {
  const src = Object.fromEntries(readdirSync(at('js')).filter(x => x.endsWith('.js')).map(x => [x, read('js/' + x)]));
  assert.deepEqual(Object.keys(src).filter(f => /\bloadFixtures\(/.test(src[f])).sort(), ['fixtures.js', 'rounds.js']);
  assert.match(src['rounds.js'], /return oneAtATime\(\{ name: `su-sync-/);
});
