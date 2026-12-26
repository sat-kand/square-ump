// The deployment settings: only a public key goes into the app, and the page may talk only to its own Supabase project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { isPublishableKey, pinProject } from '../scripts/config-check.mjs';

const jwt = payload => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.c2ln`;

test('[SR-10] the publishable key and the old anon key are accepted', () => {
  assert.ok(isPublishableKey('sb_publishable_IxGIQNMptZZFoZNwCcv8dw_pX-L4k9C'));
  assert.ok(isPublishableKey(jwt({ iss: 'supabase', ref: 'abc', role: 'anon' })));
});

test('[SR-10] a secret key or a service-role key is refused, however it is written', () => {
  assert.equal(isPublishableKey('sb_secret_abc123'), false);
  assert.equal(isPublishableKey(jwt({ iss: 'supabase', ref: 'abc', role: 'service_role' })), false, 'the role is read from inside the key, not its text');
  assert.equal(isPublishableKey(jwt({ role: 'authenticated' })), false);
  assert.equal(isPublishableKey('a.b.c'), false, 'not a readable key');
  assert.equal(isPublishableKey(''), false);
  assert.equal(isPublishableKey("sb_publishable_x'; alert(1)//"), false, 'nothing that could break out of config.js');
});

test('[SR-10] the security header names only this deployment\'s project', () => {
  const h = "Content-Security-Policy: connect-src 'self' https://*.supabase.co wss://*.supabase.co; img-src 'self' https://*.supabase.co";
  assert.equal(pinProject(h, 'https://vziphltqtkuzlpltudqy.supabase.co'),
    "Content-Security-Policy: connect-src 'self' https://vziphltqtkuzlpltudqy.supabase.co wss://vziphltqtkuzlpltudqy.supabase.co; img-src 'self' https://vziphltqtkuzlpltudqy.supabase.co");
});

test('[SR-10] the real _headers file is pinned everywhere it names Supabase', () => {
  const out = pinProject(readFileSync(new URL('../_headers', import.meta.url), 'utf8'), 'https://abc.supabase.co');
  assert.equal(out.includes('*.supabase.co'), false);
  assert.ok(out.includes('connect-src \'self\' https://abc.supabase.co wss://abc.supabase.co'));
});

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('[SR-11] an Edge Function names the exact version of a library, the same one the app has', () => {
  const app = JSON.parse(read('vendor/package.json')).dependencies, dir = new URL('../supabase/functions/', import.meta.url);
  const files = readdirSync(dir, { recursive: true }).filter(f => /\.(ts|js)$/.test(f)), found = [];
  for (const f of files) for (const [, from] of read('supabase/functions/' + f).matchAll(/^\s*(?:(?:import|export)\s[^'"\n]*\sfrom\s+|import\s*)['"]([^'"]+)['"]/gm)) {
    if (from.startsWith('.')) continue;
    const m = from.match(/^npm:(@?[^@]+)@(\d+\.\d+\.\d+)$/);
    assert.ok(m, `${f}: ${from} can change by itself`);
    if (app[m[1]]) assert.equal(m[2], app[m[1]], f);
    found.push(m[1]);
  }
  assert.ok(found.includes('@supabase/supabase-js'), 'something was looked at');
});

test('[SR-12] the backup and the restore talk only to a server that proves it is Supabase’s', () => {
  assert.match(read('scripts/backup/supabase-ca.crt'), /-----BEGIN CERTIFICATE-----/);
  const source = read('.github/workflows/backup.yml').match(/SOURCE_DB="([^"]*)"/)[1].split(' ');
  for (const need of ['sslmode=verify-full', 'require_auth=scram-sha-256']) assert.ok(source.includes(need), need);
  assert.ok(source.some(x => /^sslrootcert=.*supabase-ca\.crt$/.test(x)));
  const restore = read('scripts/backup/restore.sh').match(/^\s*tls=\((-e .*)\)$/m)[1];
  for (const need of ['PGSSLMODE=verify-full', 'PGSSLROOTCERT=', 'PGREQUIREAUTH=scram-sha-256']) assert.ok(restore.includes(need), need);
});

test('[SR-13] an opened backup gets a new password every time', () => {
  const made = () => execFileSync('bash', ['-c', 'source scripts/backup/lib.sh; printf %s "$DB_PASSWORD"'], { cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH } }).toString();
  const a = made(), b = made();
  assert.match(a, /^[0-9a-f]{32}$/); assert.notEqual(a, b);
});
