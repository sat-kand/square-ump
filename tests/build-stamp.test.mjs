// The version in a fault report is the version of the code that ran. It was once read from the page, which can be the build before's just after a deploy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILD } from '../js/telemetry.js';

test('the build puts its commit in the code, before the code gets its fingerprint', () => {
  const d = mkdtempSync(join(tmpdir(), 'su-build-'));
  try {
    for (const p of ['index.html', '_headers', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'img', 'fonts', 'scripts']) cpSync(new URL('../' + p, import.meta.url), join(d, p), { recursive: true });
    execFileSync('node', ['scripts/build.mjs'], { cwd: d, stdio: 'pipe', env: { PATH: process.env.PATH, CF_PAGES_BRANCH: 'dev', CF_PAGES_COMMIT_SHA: 'abc1234def5678abc1234def5678abc1234def56', SUPABASE_URL: '', SUPABASE_ANON_KEY: '' } });
    const code = readFileSync(join(d, 'dist/js/telemetry.js'), 'utf8');
    assert.match(code, /const STAMP = 'abc1234';/);
    assert.ok(readFileSync(join(d, 'dist/sw.js'), 'utf8').includes(`"/js/telemetry.js":"${createHash('sha256').update(code).digest('hex')}"`), 'saved on phones with this very fingerprint');
    assert.doesNotMatch(readFileSync(join(d, 'dist/index.html'), 'utf8'), /data-build/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('code that was not built says no version, not a made-up one', () => assert.equal(BUILD.version, undefined));
