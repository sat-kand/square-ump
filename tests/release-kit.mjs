// A small made-up repository with everything the release tools look at, for tests/release*.test.mjs. Nothing here is real.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const sha256 = s => createHash('sha256').update(s).digest('hex');
export const GIT = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
export const folder = (t, name = 'release-') => { const d = mkdtempSync(join(tmpdir(), name)); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const M1 = '-- The first table, for the tests.\ncreate table public.a (id int);\n';
export const FILES = {
  '.github/CODEOWNERS': '* @sat-kand\n', '.github/workflows/database-security.yml': 'on:\n  push:\n  pull_request:\njobs:\n  x:\n    name: Database security\n    steps:\n      - run: npm test\n',
  '.github/workflows/release-guard.yml': 'on: x\n', 'js/a.js': "sb.rpc('greet', {}); sb.from('people');\n", 'index.html': '<p>\n', 'docs/a.md': 'x\n',
  'tests/a.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('[MEM-1] a member reads their own', () => assert.equal(1 + 1, 2));\ntest('nobody reads another', () => {\n  assert.equal(2 + 2, 4);\n  assert.ok(3 > 2, 'more');\n});\n",
  'supabase/tests/run-rls.sh': 'AT_LEAST=600 # x\nPERMISSIONS=10\necho "## Database security: passed"\necho "| **Total** | **7** | **0** | **0** |"\n', 'supabase/tests/state.txt': '0001 function greet(text)|1\n0001 table people|1\n0001 nightly job tidy|1\n',
  'supabase/migrations/0001_first.sql': M1, 'supabase/migrations.json': JSON.stringify({ '0001': { file: '0001_first.sql', sha256: sha256(M1) } }), 'supabase/environments/production.json': '{"reported":{"0001":"reported 2026-12-01"}}',
  'docs/security/PERMISSION-MATRIX.md': '| MEM-1 | reads their own | yes |\n| MEM-2 | reads others | no |\n', 'docs/releases/next.md': '# A first try\n\n## What changes for people\nNothing they see.\n', 'package.json': '{"dependencies":{"x":"1.0.0"}}',
};
/** Production read and found as main says, for a release that has to be compared with it. */
export const READ = { 'supabase/environments/production.json': JSON.stringify({ history: ['0001'], log: [], verified: { at: '2026-12-01T00:00Z', expected: '0001', things: 3, missing: [], changed: [], extra: [], exceptions_wrong: [] } }) };
export const migration = (n, sql, more = {}) => { const f = `${n}_new.sql`, s = `-- What it does, for the tests, any time.\n${sql}\n`; return { [`supabase/migrations/${f}`]: s, 'supabase/migrations.json': JSON.stringify({ ...JSON.parse(FILES['supabase/migrations.json']), [n]: { file: f, sha256: sha256(s) }, ...more }) }; };
export function repo(t, files = FILES) {
  const dir = folder(t), git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...GIT } }).trim();
  const put = change => { for (const [p, s] of Object.entries(change)) { if (s === null) rmSync(join(dir, p)); else { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), s); } } };
  const commit = (change = {}, message = 'x') => { put(change); git('add', '-A'); git('commit', '-qm', message, '--allow-empty'); return git('rev-parse', 'HEAD'); };
  git('init', '-qb', 'main'); for (const [k, v] of [['user.email', 'a@b.c'], ['user.name', 'T'], ['commit.gpgsign', 'false']]) git('config', k, v);
  return { dir, git, commit, base: commit(files) };
}
export const swap = (path, from, to) => ({ [path]: FILES[path].replace(from, to) });
