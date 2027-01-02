// docs/security/SECURITY-REGRESSION.md says which test keeps which requirement. The link is a number, never a wording:
// a rule of the permission matrix (coverage.mjs looks after those), or [SR-n] in a test's name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const at = p => new URL('../' + p, import.meta.url), read = p => readFileSync(at(p), 'utf8');
const doc = read('docs/security/SECURITY-REGRESSION.md');
const rows = n => { const s = doc.slice(doc.indexOf(`\n## ${n}. `), doc.indexOf(`\n## ${n + 1}. `)); return s.split('\n').filter(l => l.startsWith('| ')).slice(1).map(l => l.split('|').slice(1, -1).map(c => c.trim())); };
const ticks = s => [...s.matchAll(/`([^`]+)`/g)].map(m => m[1]);
const under = d => readdirSync(at(d), { recursive: true }).filter(f => !/node_modules/.test(f)).map(f => d + String(f));
const files = [...under('tests/'), ...under('e2e/tests/'), ...under('e2e/visual/'), ...under('supabase/tests/'), ...under('scripts/backup/'), ...under('.github/workflows/')];
// The numbers in the names of tests that run: test('…'), the backup test's pass "…", or expect('…') and denied('…') in the database tests, "ok …" in the ones that are a script.
const tagged = {};
for (const f of files.filter(f => /\.(test\.mjs|spec\.ts)$|backup\/test\.sh$|supabase\/tests\/([\w-]+\.sql|(lifecycle|recovery)\.sh)$/.test(f))) for (const l of read(f).split('\n')) {
  if (/^\s*(\/\/|#|--)/.test(l) || !/\btest\(|\bpass "|\b(expect|denied)\('|echo "ok |^ *is "\$/.test(l)) continue;
  for (const [, n] of l.matchAll(/\[SR-(\d+)\]/g)) (tagged[`SR-${n}`] ||= new Set()).add(f);
}

test('every requirement has its tests, where the document says, and no test names one that is not there', () => {
  const listed = Object.fromEntries(rows(3).map(([id, , where]) => [id, ticks(where)]));
  assert.ok(Object.keys(listed).length >= 28);
  for (const [id, where] of Object.entries(listed)) assert.deepEqual(where.filter(f => !(tagged[id] && tagged[id].has(f))), [], `${id}: no test with this number there`);
  assert.deepEqual(Object.keys(tagged).filter(id => !listed[id]), [], 'add a row to section 3');
});

test('every category names requirements and tests that exist, and every rule belongs to one', () => {
  const rules = [...read('docs/security/PERMISSION-MATRIX.md').matchAll(/^\| ([A-Z]{3}-\d+) /gm)].map(m => m[1]), seen = new Set(), all = rows(2);
  assert.equal(all.length, 20);
  for (const [name, needs, tests, enforced] of all) {
    assert.ok(ticks(needs).length && ticks(tests).length && /Gate|After/.test(enforced), name);
    for (const id of ticks(needs)) {
      const known = id.startsWith('SR-') ? (tagged[id] ? [id] : []) : rules.filter(r => (id.endsWith('*') ? r.startsWith(id.slice(0, -1)) : r === id));
      assert.ok(known.length, `${name}: ${id}`); known.forEach(r => seen.add(r));
    }
    for (const f of ticks(tests)) assert.ok(existsSync(at(f)) || files.some(x => x.endsWith('/' + f)), `${name}: ${f}`);
  }
  assert.deepEqual([...rules, ...Object.keys(tagged)].filter(r => !seen.has(r)), [], 'put it in a category');
});

test('its commands and backlog numbers exist', () => {
  const { scripts } = JSON.parse(read('package.json')), backlog = read('docs/security/SECURITY-BACKLOG.md');
  for (const [, c] of doc.matchAll(/npm run ([\w:]+)/g)) assert.ok(scripts[c], c);
  for (const [, n] of doc.matchAll(/backlog (\d+)/g)) assert.ok(backlog.includes(`\n## ${n}. `), n);
});
