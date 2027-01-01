// The service worker's saved database reads: on a shared phone, offline, nobody is shown someone else's data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const tokenFor = sub => `h.${Buffer.from(JSON.stringify(sub ? { sub, role: 'authenticated' } : { role: 'anon' })).toString('base64url')}.s`;
const URL_ = 'https://abc.supabase.co/rest/v1/appointments?select=*';

// The real sw.js, with a cache store and network that the test controls.
function worker() {
  const stores = new Map(), handlers = {};
  const keyOf = r => (typeof r === 'string' ? r : r.url);
  const open = async name => { if (!stores.has(name)) stores.set(name, new Map()); const m = stores.get(name); return { put: async (k, v) => { m.set(keyOf(k), v); }, add: async () => {} }; };
  const caches = {
    open,
    match: async (k, o = {}) => { for (const [n, m] of stores) if ((!o.cacheName || o.cacheName === n) && m.has(keyOf(k))) return m.get(keyOf(k)); },
    keys: async () => [...stores.keys()],
    delete: async n => stores.delete(n),
  };
  const net = { online: true, body: '' };
  const fetch = async () => { if (!net.online) throw new TypeError('offline'); return new Response(net.body, { headers: { 'content-type': 'application/json' } }); };
  const self = { addEventListener: (t, f) => { handlers[t] = f; }, clients: { matchAll: async () => [], claim: async () => {} }, skipWaiting() {}, location: { origin: 'https://www.squareump.com.au' } };
  const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8').replace('__BUILD__', 't').replace('__SUMS__', '{}');
  vm.runInNewContext(src, { self, Response, Headers, JSON, caches, fetch, URL, atob, crypto: globalThis.crypto, setTimeout, location: self.location, addEventListener: self.addEventListener });
  const answer = async (sub, url = URL_) => {
    let out;
    handlers.fetch({ request: { method: 'GET', url, mode: 'cors', headers: { get: h => (h === 'authorization' ? `Bearer ${tokenFor(sub)}` : null) } }, respondWith: p => { out = p; } });
    const res = (await out).clone(); await new Promise(r => setTimeout(r, 5));        // the page does not wait for the copy to be saved; the test does
    return res;
  };
  const read = async (sub, url) => (await answer(sub, url)).text();
  const activate = async () => { let p; handlers.activate({ waitUntil: x => { p = x; } }); await p; };
  const clear = async () => { let p; handlers.message({ data: 'clear-data', waitUntil: x => { p = x; } }); await p; };
  const logo = async mode => { let out; handlers.fetch({ request: { method: 'GET', url: 'https://abc.supabase.co/storage/v1/object/public/association-logos/a/1.webp', mode, headers: { get: () => null } }, respondWith: p => { out = p; } }); const res = await out; return typeof res.body === 'string' ? res.body : res.clone().text(); };
  return { net, read, answer, stores, activate, clear, logo };
}

test('[SR-1] offline, each person gets back only their own saved copy', async () => {
  const w = worker();
  w.net.body = 'umpire A appointments'; assert.equal(await w.read('user-a'), 'umpire A appointments');
  w.net.online = false;
  assert.equal(await w.read('user-a'), 'umpire A appointments', 'A still sees their own data offline');
  await assert.rejects(w.read('user-b'), /offline/, 'B on the same phone is not handed A\'s copy');
  await assert.rejects(w.read(null), /offline/, 'nor is a signed-out visitor');
});

test('[SR-1] a second person signed in online gets a copy of their own, and neither overwrites the other', async () => {
  const w = worker();
  w.net.body = 'A'; await w.read('user-a');
  w.net.body = 'B'; await w.read('user-b');
  w.net.online = false;
  assert.equal(await w.read('user-a'), 'A');
  assert.equal(await w.read('user-b'), 'B');
});

test('copies are saved in the new data store, and the old unlabelled one is dropped when this version takes over', async () => {
  const w = worker();
  w.stores.set('tu-data-v1', new Map([[URL_, { body: 'old, unlabelled' }]]));
  w.net.body = 'A'; await w.read('user-a');
  assert.ok(w.stores.has('tu-data-v2'));
  assert.ok([...w.stores.get('tu-data-v2').keys()].every(k => k.includes('su-person=user-a')));
  await w.activate();
  assert.equal(w.stores.has('tu-data-v1'), false, 'the old store is gone');
  assert.ok(w.stores.has('tu-data-v2'), 'the new one stays');
});

test('[SR-3] a read answered after sign-out cleared the copies is not saved again', async () => {
  const w = worker();
  w.net.body = 'A';
  const inFlight = w.read('user-a');          // sent before sign-out
  await w.clear();
  await inFlight;
  assert.equal(w.stores.has('tu-data-v2'), false);
  await w.read('user-a');                     // a later read is saved as usual
  assert.ok(w.stores.has('tu-data-v2'));
});

test('a logo saved in a form the page may not read is asked for again, not handed back for good (Safari)', async () => {
  const w = worker(), url = 'https://abc.supabase.co/storage/v1/object/public/association-logos/a/1.webp';
  w.stores.set('tu-static-v1', new Map([[url, { type: 'opaque', body: 'unreadable' }]])); w.net.body = 'the picture';
  assert.equal(await w.logo('no-cors'), 'unreadable'); assert.equal(await w.logo('cors'), 'the picture');
  w.net.online = false; assert.equal(await w.logo('cors'), 'the picture', 'and from then on from the phone');
});

test('a saved copy says when it was saved; an answer from the network does not', async () => {
  const w = worker(), t = Date.now(); w.net.body = 'A'; assert.equal((await w.answer('user-a')).headers.get('x-su-saved'), null);
  w.net.online = false; const at = Number((await w.answer('user-a')).headers.get('x-su-saved')); assert.ok(at >= t && at <= Date.now());
});

test('[SR-1] of a person, only their name is kept from the start-up answer; the page itself gets all of it', async () => {
  const w = worker(), START = 'https://abc.supabase.co/rest/v1/rpc/start_context', people = { email: 'a@x.test', name: 'Ann B', first_name: 'Ann', last_name: 'B', dob: '1990-01-01', phone: '0400', address: '1 Oak St' };
  w.net.body = JSON.stringify({ memberships: [{ pid: 'p1', people }, { pid: 'p2', people: null }], officers: [{ association_id: 'x' }] });
  assert.equal(JSON.parse(await w.read('user-a', START)).memberships[0].people.dob, '1990-01-01');
  w.net.online = false; const kept = await w.read('user-a', START); assert.deepEqual(JSON.parse(kept).memberships[0], { pid: 'p1', people: { email: 'a@x.test', name: 'Ann B', first_name: 'Ann', last_name: 'B' } });
  assert.doesNotMatch(kept, /1990|0400|Oak/); assert.deepEqual(JSON.parse(kept).officers, [{ association_id: 'x' }]); await assert.rejects(w.read('user-b', START), /offline/);
});
