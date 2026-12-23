// The deployment settings: only a public key goes into the app, and the page may talk only to its own Supabase project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublishableKey, pinProject } from '../scripts/config-check.mjs';

const jwt = payload => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.c2ln`;

test('the publishable key and the old anon key are accepted', () => {
  assert.ok(isPublishableKey('sb_publishable_IxGIQNMptZZFoZNwCcv8dw_pX-L4k9C'));
  assert.ok(isPublishableKey(jwt({ iss: 'supabase', ref: 'abc', role: 'anon' })));
});

test('a secret key or a service-role key is refused, however it is written', () => {
  assert.equal(isPublishableKey('sb_secret_abc123'), false);
  assert.equal(isPublishableKey(jwt({ iss: 'supabase', ref: 'abc', role: 'service_role' })), false, 'the role is read from inside the key, not its text');
  assert.equal(isPublishableKey(jwt({ role: 'authenticated' })), false);
  assert.equal(isPublishableKey('a.b.c'), false, 'not a readable key');
  assert.equal(isPublishableKey(''), false);
  assert.equal(isPublishableKey("sb_publishable_x'; alert(1)//"), false, 'nothing that could break out of config.js');
});

test('the security header names only this deployment\'s project', () => {
  const h = "Content-Security-Policy: connect-src 'self' https://*.supabase.co wss://*.supabase.co; img-src 'self' https://*.supabase.co";
  assert.equal(pinProject(h, 'https://vziphltqtkuzlpltudqy.supabase.co'),
    "Content-Security-Policy: connect-src 'self' https://vziphltqtkuzlpltudqy.supabase.co wss://vziphltqtkuzlpltudqy.supabase.co; img-src 'self' https://vziphltqtkuzlpltudqy.supabase.co");
});

test('the real _headers file is pinned everywhere it names Supabase', async () => {
  const { readFileSync } = await import('node:fs');
  const out = pinProject(readFileSync(new URL('../_headers', import.meta.url), 'utf8'), 'https://abc.supabase.co');
  assert.equal(out.includes('*.supabase.co'), false);
  assert.ok(out.includes('connect-src \'self\' https://abc.supabase.co wss://abc.supabase.co'));
});
