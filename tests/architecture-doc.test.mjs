// docs/security/SECURITY-ARCHITECTURE.md tells the next developer which part to reuse. It is only useful while those parts
// exist, so every file, function, rule and backlog number it names is looked up here. It asks nothing of code it does not
// name: adding or changing other things never needs this file or that document. Plans (sections 4 and 5) may name new parts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url), at = f => new URL(f, root), read = f => readFileSync(at(f), 'utf8');
const doc = read('docs/security/SECURITY-ARCHITECTURE.md');
const section = n => { const from = doc.indexOf(`\n## ${n}. `), to = doc.indexOf('\n## ', from + 5); assert.ok(from > 0, `section ${n}`); return doc.slice(from, to < 0 ? undefined : to); };
const now = [1, 2, 3, 6].map(section).join('\n').replace(/```[\s\S]*?```/g, '');
const dir = (d, re) => readdirSync(at(d)).filter(f => re.test(f)).map(f => d + f);
const migrations = dir('supabase/migrations/', /\.sql$/).sort();
const code = [...dir('js/', /^(?!vendor-).*\.js$/), 'sw.js', '_headers', ...dir('scripts/', /\.mjs$/), ...dir('supabase/functions/playhq/', /\.(js|ts)$/), ...dir('tests/', /\.mjs$/).filter(f => !f.includes('architecture-doc')), ...dir('supabase/tests/', /\.(sql|sh|txt)$/), 'supabase/after-restore.sql'].map(read).join('\n');
const sql = migrations.map(read).join('\n').replace(/^\s*--.*$/gm, '');
const PLACES = ['', 'supabase/tests/', 'supabase/', '.github/workflows/', 'scripts/backup/', 'supabase/functions/playhq/', 'tests/'];

test('every file it names exists', () => {
  const files = [...new Set([...now.matchAll(/`([\w./-]+\.(?:js|mjs|sql|ts|yml|sh|txt|md))`/g)].map(m => m[1]))];
  assert.ok(files.length > 30);
  assert.deepEqual(files.filter(f => !PLACES.some(p => existsSync(at(p + f)))), []);
  const links = [...doc.matchAll(/\]\(([\w-]+\.md)\)/g)].map(m => m[1]);
  assert.deepEqual(links.filter(f => !existsSync(at('docs/security/' + f))), []);
});

test('every function, table and helper it names exists', () => {
  const names = [...new Set([...now.matchAll(/`(?:store\.)?([A-Za-z_][A-Za-z0-9_]{3,})(?:\([^`]*\))?`/g)].map(m => m[1]))].filter(n => !/^(null|name|perms|title|localStorage|sessionStorage)$/.test(n));
  assert.ok(names.length > 100);
  // The app's own names (camelCase) must be made somewhere, not only used; the rest are the database's words.
  const made = n => new RegExp(`(?:function|const|let|class) ${n}\\b|^\\s*(?:async )?${n}\\(|\\b${n}(?:: | = )|const \\{[^}]*\\b${n}\\b`, 'm').test(code);
  const has = n => (/[a-z][A-Z]/.test(n) ? made(n) : new RegExp(`\\b${n}\\b`).test(code) || new RegExp(`\\b${n}\\b`).test(sql));
  assert.deepEqual(names.filter(n => !has(n)), [], 'renamed or removed: name what took its place');
  // A database function that a later migration dropped is still in the older files.
  const gone = names.filter(n => {
    const last = migrations.map(read).map((s, i) => ({ i, made: s.lastIndexOf(`function ${n}(`), dropped: s.search(new RegExp(`drop function if exists (?:public\\.)?${n}\\(`)) })).filter(x => x.made >= 0 || x.dropped >= 0).pop();
    return last && last.dropped > last.made;
  });
  assert.deepEqual(gone, []);
});

test('every rule and backlog number it names exists', () => {
  const rules = new Set([...read('docs/security/PERMISSION-MATRIX.md').matchAll(/^\| ([A-Z]{3})-(\d+) \|/gm)].flatMap(m => [`${m[1]}-${m[2]}`, `${m[1]}-*`]));
  assert.deepEqual([...new Set([...now.matchAll(/`([A-Z]{3}-(?:\d+|\*))`/g)].map(m => m[1]))].filter(r => !rules.has(r)), []);
  const standards = read('docs/security/SECURITY-STANDARDS.md');
  assert.deepEqual([...new Set([...doc.matchAll(/\((?:[^()]*\W)?([A-Z]{2}-\d+)\)/g)].map(m => m[1]))].filter(r => !standards.includes(`**${r}**`)), []);
  const backlog = read('docs/security/SECURITY-BACKLOG.md');
  assert.deepEqual([...new Set([...doc.matchAll(/backlog (\d+)/gi)].map(m => m[1]))].filter(n => !backlog.includes(`\n## ${n}. `)), []);
  const plans = section(4);
  assert.deepEqual([...new Set([...doc.matchAll(/\bR-(\d+)\b/g)].map(m => m[1]))].filter(n => !plans.includes(`\n### R-${n} `)), []);
});

test('every part in the reuse table has a layer, tests and a status', () => {
  const rows = section(3).split('\n').filter(l => /^\| /.test(l)).slice(1).map(l => l.split('|').slice(1, -1).map(c => c.trim()));
  const parts = rows.slice(0, rows.findIndex(r => r.length === 2));
  assert.ok(parts.length > 25);
  for (const r of parts) {
    assert.equal(r.length, 7, r[0]);
    assert.match(r[6], /^(Reusable|Partly|Several|Missing|Separate|N\/A)\b/, `${r[0]}: status`);
    if (!/^(Missing|N\/A)/.test(r[6])) assert.ok(r[4].length > 1 && r[5].length > 1, `${r[0]}: who enforces it, and its tests`);
  }
});

test('CLAUDE.md names parts that exist, and points to documents that exist', () => {
  const claude = read('CLAUDE.md');
  assert.deepEqual([...claude.matchAll(/`((?:docs|supabase|tests|js)\/[\w./-]+\.\w+)`/g)].map(m => m[1]).filter(f => !existsSync(at(f))), []);
  const reuse = claude.slice(claude.indexOf('**Reuse before you build.**'), claude.indexOf('**Who may do what**'));
  for (const [, n] of reuse.matchAll(/`([a-zA-Z_]{4,})`/g)) if (n !== 'null') assert.ok(new RegExp(`\\b${n}\\b`).test(code + sql), `CLAUDE.md names ${n}`);
});
