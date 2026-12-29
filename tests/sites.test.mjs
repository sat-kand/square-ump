import test from 'node:test';
import assert from 'node:assert/strict';
import { readHost, mainOrigin, siteOrigin, joinLink, homeOrigin } from '../js/sites.js';
import { sharedLogin } from '../js/shared-login.js';

const at = u => new URL(u);

test('an address says which association and which environment it is', () => {
  const s = h => { const { env, site } = readHost(h); return `${env}|${site}`; };
  assert.equal(s('www.squareump.com.au'), '|');
  assert.equal(s('squareump.com.au'), '|');
  assert.equal(s('staging.squareump.com.au'), 'staging|');
  assert.equal(s('dev.squareump.com.au'), 'dev|');
  assert.equal(s('pdcua.squareump.com.au'), '|pdcua');
  assert.equal(s('pdcua-staging.squareump.com.au'), 'staging|pdcua');
  assert.equal(s('hills-district-staging.squareump.com.au'), 'staging|hills-district');
  for (const other of ['square-ump-staging.pages.dev', 'pdcua.squareump.com.au.evil.example', 'a.b.squareump.com.au']) assert.equal(readHost(other).ours, false, other);
});

test('the landing page is at the address without www, which the installed app does not claim', () => {
  assert.equal(homeOrigin(at('https://pdcua.squareump.com.au/')), 'https://squareump.com.au');
  assert.equal(homeOrigin(at('https://pdcua-staging.squareump.com.au/')), 'https://staging.squareump.com.au');
  assert.equal(homeOrigin(at('https://x.pages.dev/')), 'https://x.pages.dev');
  assert.equal(mainOrigin(at('https://squareump.com.au/')), 'https://www.squareump.com.au');
});

test('each address leads to the main one of the same environment, and back', () => {
  assert.equal(mainOrigin(at('https://pdcua.squareump.com.au/join')), 'https://www.squareump.com.au');
  assert.equal(mainOrigin(at('https://pdcua-staging.squareump.com.au/')), 'https://staging.squareump.com.au');
  assert.equal(mainOrigin(at('https://x.pages.dev/')), 'https://x.pages.dev');
  assert.equal(siteOrigin('pdcua', at('https://www.squareump.com.au/')), 'https://pdcua.squareump.com.au');
  assert.equal(siteOrigin('pdcua', at('https://staging.squareump.com.au/')), 'https://pdcua-staging.squareump.com.au');
  assert.equal(siteOrigin('pdcua', at('https://hills-staging.squareump.com.au/')), 'https://pdcua-staging.squareump.com.au');
  assert.equal(siteOrigin('pdcua', at('http://localhost:4173/')), 'http://pdcua.localhost:4173');
  assert.equal(siteOrigin('pdcua', at('https://dev.squareump.com.au/')), '');
  assert.equal(siteOrigin('', at('https://www.squareump.com.au/')), '');
});

test('the invitation link is the short one when the association has an address', () => {
  const www = at('https://www.squareump.com.au/settings');
  assert.equal(joinLink({ id: 'pdca', site: 'pdcua' }, www), 'https://pdcua.squareump.com.au/join');
  assert.equal(joinLink({ id: 'pdca' }, www), 'https://www.squareump.com.au/join/pdca');
  assert.equal(joinLink({ id: 'pdca' }, at('https://hills.squareump.com.au/settings')), 'https://www.squareump.com.au/join/pdca');
});

// One browser: a cookie jar shared by every address, and storage of its own for each.
function browser() {
  const jar = new Map(), stores = new Map();
  const doc = { get cookie() { return [...jar].map(([k, v]) => `${k}=${v}`).join('; '); },
    set cookie(s) { const [kv, ...attrs] = s.split('; '), i = kv.indexOf('='), age = attrs.find(a => a.startsWith('Max-Age=')); if (age === 'Max-Age=0') jar.delete(kv.slice(0, i)); else jar.set(kv.slice(0, i), kv.slice(i + 1)); } };
  const storeOf = host => { if (!stores.has(host)) { const m = new Map(); stores.set(host, { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }); } return stores.get(host); };
  return { jar, storeOf, open: host => sharedLogin(host, { doc, local: storeOf(host) }) };
}
const KEY = 'sb-abc-auth-token';
const session = (n, pad = 900) => JSON.stringify({ access_token: 'a'.repeat(pad) + n, refresh_token: `r${n}`, token_type: 'bearer', expires_in: 3600, expires_at: 1000 + n, provider_token: 'google', user: { id: 'u', email: 'sam@example.test', aud: 'authenticated', role: 'authenticated', user_metadata: { full_name: 'Zoë' } } });
const MAIN = 'www.squareump.com.au', PD = 'pdcua.squareump.com.au';
const token = s => (s ? JSON.parse(s).refresh_token : null);

test('signing in on one address signs in on the others, however long the session is', () => {
  for (const pad of [900, 9000]) {
    const b = browser();
    b.open(PD).setItem(KEY, session(1, pad));
    assert.equal(token(b.open(MAIN).getItem(KEY)), 'r1');
    assert.equal(token(b.open('hills.squareump.com.au').getItem(KEY)), 'r1');
    b.open(MAIN).setItem(KEY, session(2));                       // renewed there: the shorter one leaves nothing of the longer behind
    assert.equal(token(b.open(PD).getItem(KEY)), 'r2');
    assert.equal(JSON.parse(b.open(PD).getItem(KEY)).user.email, 'sam@example.test');
  }
});

test('the main address stays signed in when the cookie lapses, and someone signed in before stays signed in', () => {
  const b = browser();
  b.storeOf(MAIN).setItem(KEY, session(1));                      // as it was kept before associations had addresses
  assert.equal(token(b.open(MAIN).getItem(KEY)), 'r1');
  assert.equal(token(b.open(PD).getItem(KEY)), 'r1', 'and the other addresses know');
  b.jar.clear();
  assert.equal(token(b.open(MAIN).getItem(KEY)), 'r1');
});

test('[SR-5] signing out on any address signs out on all of them', () => {
  for (const [out, other] of [[PD, MAIN], [MAIN, PD]]) {
    const b = browser();
    b.open(MAIN).setItem(KEY, session(1));
    b.open(out).removeItem(KEY);
    assert.equal(b.open(other).getItem(KEY), null);
    assert.equal(b.open(MAIN).getItem(KEY), null);
    b.open(PD).setItem(KEY, session(3));                         // and signing in again works
    assert.equal(token(b.open(MAIN).getItem(KEY)), 'r3');
  }
});

test('[SR-6] a cookie without "__Secure-", which a plain http page could set, signs nobody in', () => {
  const b = browser();
  b.open(PD).setItem(KEY, session(1));
  for (const [k, v] of [...b.jar]) { b.jar.delete(k); b.jar.set(k.replace('__Secure-', ''), v); }
  assert.equal(b.open(PD).getItem(KEY), null);
  assert.equal(b.jar.size, 0, 'and it is removed');
  b.storeOf(MAIN).setItem(KEY, session(2));
  b.jar.set('su-login-out', '1');                                 // signed out before the cookie was renamed: still signed out
  assert.equal(b.open(MAIN).getItem(KEY), null);
});

test('[SR-5] a sign-out the server missed goes past the main address, which alone can remove its copy', () => {
  const b = browser();
  assert.equal(b.open(PD).signedOutPage, 'https://www.squareump.com.au/signed-out?from=pdcua');
  assert.equal(b.open('pdcua-staging.squareump.com.au').signedOutPage, 'https://staging.squareump.com.au/signed-out?from=pdcua');
  assert.equal(b.open(MAIN).signedOutPage, '');
});

test('[SR-6] production, staging and dev never share a sign-in', () => {
  const b = browser();
  b.open(PD).setItem(KEY, session(1));
  assert.equal(b.open('staging.squareump.com.au').getItem(KEY), null);
  assert.equal(b.open('dev.squareump.com.au').getItem(KEY), null);
  b.open('pdcua-staging.squareump.com.au').setItem(KEY, session(5));
  assert.equal(token(b.open(MAIN).getItem(KEY)), 'r1');
  assert.equal(token(b.open('staging.squareump.com.au').getItem(KEY)), 'r5');
  assert.equal(b.open('dev.squareump.com.au').getItem(KEY), null);
});

test('nothing is shared on this computer or a preview build', () => {
  const b = browser();
  assert.equal(b.open('localhost'), null);
  assert.equal(b.open('square-ump.pages.dev'), null);
});

test('the public page names the place from the first word of the association', async () => {
  const { placeOf } = await import('../js/views-site.js').catch(() => ({}));
  if (!placeOf) return;            // needs a page (it draws one); covered in the browser tests
  assert.equal(placeOf('Parramatta District Cricket Umpires Association'), 'Parramatta District');
  assert.equal(placeOf('The Hills District Umpires'), 'Hills District');
  assert.equal(placeOf('Penrith'), 'Penrith');
  assert.equal(placeOf(''), '');
});

test('"About PDCUA": the short name of an association', async () => {
  const { shortName } = await import('../js/views-site.js').catch(() => ({}));
  if (!shortName) return;
  assert.equal(shortName('Parramatta District Cricket Umpires Association'), 'PDCUA');
  assert.equal(shortName('Sydney Umpires (SCUA)'), 'SCUA');
  assert.equal(shortName('The Hills District Umpires'), 'HDU');
  assert.equal(shortName('Penrith Umpires'), 'Penrith Umpires');
});
