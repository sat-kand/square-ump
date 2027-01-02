// The service worker's saved database reads: on a shared phone, offline, nobody is shown someone else's data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const tokenFor = sub => `h.${Buffer.from(JSON.stringify(sub ? { sub, role: 'authenticated' } : { role: 'anon' })).toString('base64url')}.s`;
const URL_ = 'https://abc.supabase.co/rest/v1/appointments?select=*';

// The real sw.js, with a cache store and network that the test controls.
function worker() {
  const stores = new Map(), handlers = {}, door = { open: null };
  const keyOf = r => (typeof r === 'string' ? r : r.url);
  const open = async name => { if (door.open) await door.open; if (!stores.has(name)) stores.set(name, new Map()); const m = stores.get(name); return { put: async (k, v) => { m.set(keyOf(k), v); }, add: async () => {}, keys: async () => [...m.keys()].map(url => ({ url })), match: async k => m.get(keyOf(k))?.clone(), delete: async k => m.delete(keyOf(k)) }; };
  const caches = {
    open,
    match: async (k, o = {}) => { for (const [n, m] of stores) if ((!o.cacheName || o.cacheName === n) && m.has(keyOf(k))) return m.get(keyOf(k)); },
    keys: async () => [...stores.keys()],
    delete: async n => stores.delete(n),
  };
  const net = { online: true, body: '', status: 200, hold: null }, heard = [];
  const fetch = async () => { if (!net.online) throw new TypeError('offline'); const { status, body } = net; if (net.hold) await net.hold; return new Response(body, { status, headers: { 'content-type': 'application/json' } }); };
  const self = { addEventListener: (t, f) => { handlers[t] = f; }, clients: { matchAll: async () => [{ postMessage: m => heard.push(m) }], claim: async () => {} }, skipWaiting() {}, location: { origin: 'https://www.squareump.com.au' } };
  const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8').replace('/*__SAVED_ANSWER__*/', () => readFileSync(new URL('../js/saved-answer.js', import.meta.url), 'utf8')).replace('__BUILD__', 't').replace('__SUMS__', '{}').replace('WAIT = 5000, SOON = 400', 'WAIT = 600, SOON = 40');      // (the same, sooner)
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
  const aged = (ms, pick = () => true) => { for (const [k, r] of stores.get('tu-data-v2') || []) if (pick(k)) r.headers.set('x-su-saved', String(Date.now() - ms)); };
  const opened = async () => { let p; handlers.message({ data: 'network?', source: { postMessage: m => heard.push(m) }, waitUntil: x => { p = x; } }); await p; };
  return { door, net, read, answer, stores, activate, clear, logo, heard, aged, opened, keys: () => [...(stores.get('tu-data-v2') || new Map()).keys()] };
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

test('[SR-3] nor is one that was already being put away as the person signed out', async () => {
  const w = worker(); let let_in; w.net.body = 'A'; w.door.open = new Promise(r => { let_in = r; });
  assert.equal(await w.read('user-a'), 'A'); await w.clear(); let_in(); w.door.open = null; await new Promise(r => setTimeout(r, 10));
  assert.deepEqual([...(w.stores.get('tu-data-v2') || [])], [], 'the store may be opened again, but nothing goes in');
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

// ----- one question about several associations, saved, and asked again without a signal in another company (js/saved-answer.js)
const REST = 'https://abc.supabase.co/rest/v1/', row = (association_id, id, more = {}) => ({ association_id, id, ...more }), ids = s => JSON.parse(s).map(r => `${r.association_id}${r.id}`).join();
test('[SR-1] without a signal, what was saved for several associations answers for one of them: only its rows, and only to the same person', async () => {
  const w = worker(), q = (a, more = '') => `${REST}rounds?select=*&association_id=in.(${a})&published=eq.true&order=association_id.asc,id.asc&offset=0&limit=1000${more}`;
  w.net.body = JSON.stringify([row('a', 1), row('b', 1), row('c', 1)]); await w.read('user-a', q('a,b,c')); w.net.online = false;
  assert.equal(ids(await w.read('user-a', q('b'))), 'b1'); assert.equal(ids(await w.read('user-a', q('a,c'))), 'a1,c1'); assert.ok(Number((await w.answer('user-a', q('b'))).headers.get('x-su-saved')), 'and it says how old it is');
  for (const [why, who, url] of [['someone else', 'user-b', q('b')], ['not signed in', '', q('b')], ['an association that was not in it', 'user-a', q('b,d')], ['something else about it', 'user-a', q('b').replace('published=eq.true', 'published=eq.false')], ['another thing', 'user-a', q('b').replace('rounds', 'seasons')], ['other columns', 'user-a', q('b').replace('select=*', 'select=id')], ['another page', 'user-a', q('b').replace('offset=0', 'offset=1000')]])
    await assert.rejects(w.read(who, url), /offline/, why);
});

test('[SR-1] a saved answer that is not whole, or does not say whose each row is, answers nothing else', async () => {
  const w = worker(), q = (a, limit = 2) => `${REST}games?select=*&association_id=in.(${a})&id=in.(1,2)&offset=0&limit=${limit}`;
  w.net.body = JSON.stringify([row('a', 1), row('b', 1)]); await w.read('user-a', q('a,b')); w.net.body = JSON.stringify([{ id: 1 }]); await w.read('user-a', q('a,b', 1000)); w.net.online = false;
  await assert.rejects(w.read('user-a', q('a')), /offline/, 'a full page: there may be more'); await assert.rejects(w.read('user-a', q('a', 1000)), /offline/, 'a row without its association');
});

test('asked alone it is asked in fewer words: the newest season, one person\'s answers, the association itself', async () => {
  const w = worker(), S = `${REST}seasons?select=association_id,data`; w.net.body = JSON.stringify([row('b', 'new'), row('a', 'new'), row('a', 'old')]); await w.read('user-a', `${S}&association_id=in.(a,b)&order=updated_at.desc`);
  w.net.body = JSON.stringify([row('a', 7, { season_id: 's1', email: 'x@y.z' }), row('b', 8, { season_id: 's2', email: 'x@y.z' })]); await w.read('user-a', `${REST}availability?select=*&association_id=in.(a,b)&season_id=in.(s1,s2)&email=eq.x%40y.z`);
  w.net.body = JSON.stringify([{ id: 'a' }, { id: 'b' }]); await w.read('user-a', `${REST}rpc/own_associations?ids=%7Ba,b%7D`); w.net.online = false;
  assert.equal(ids(await w.read('user-a', `${S}&association_id=eq.a&order=updated_at.desc&limit=1`)), 'anew'); assert.equal(ids(await w.read('user-a', `${REST}availability?select=*&association_id=eq.b&season_id=eq.s2&email=eq.x%40y.z&limit=1`)), 'b8');
  assert.deepEqual(JSON.parse(await w.read('user-a', `${REST}rpc/own_associations?ids=%7Bb%7D`)), [{ id: 'b' }]); await assert.rejects(w.read('user-a', `${S}&association_id=in.(a,b,c)&order=updated_at.desc`), /offline/);
});

test('the newest saved answer is the one that counts', async () => {
  const w = worker(), q = a => `${REST}meetings?select=*&association_id=in.(${a})`; w.net.body = JSON.stringify([row('a', 'older')]); await w.read('user-a', q('a,b')); await new Promise(r => setTimeout(r, 5));
  w.net.body = JSON.stringify([row('a', 'newer')]); await w.read('user-a', q('a,c')); w.net.online = false; assert.equal(ids(await w.read('user-a', q('a'))), 'anewer');
});

// ----- the server in trouble, and how long a copy may be used (the owner, 2 January 2027)
const DAY = 864e5;
test('the server in trouble (5xx, 540, 429): the saved copy, with when it was saved, and the pages are told which trouble it is', async () => {
  for (const status of [500, 502, 503, 504, 522, 540, 429]) {
    const w = worker(); w.net.body = '["mine"]'; await w.read('user-a'); w.aged(DAY); const at = w.stores.get('tu-data-v2').values().next().value.headers.get('x-su-saved');
    Object.assign(w.net, { status, body: '{"message":"no"}' }); const r = await w.answer('user-a');
    assert.equal(await r.text(), '["mine"]', String(status)); assert.equal(r.headers.get('x-su-saved'), at, 'and a try in vain has not made it any newer');
    assert.deepEqual({ ...w.heard.at(-1) }, { type: 'network', online: false, server: true }); assert.equal((await w.answer('user-b')).status, status, 'someone else gets the trouble, not the copy');
    Object.assign(w.net, { status: 200, body: '["new"]' }); assert.equal(await w.read('user-a'), '["new"]'); assert.deepEqual({ ...w.heard.at(-1) }, { type: 'network', online: true, server: false });
  }
});

test('[SR-1] a refusal is an answer: it is passed on, never covered up with a copy', async () => {
  for (const status of [400, 401, 403, 404, 406]) {
    const w = worker(); w.net.body = '["mine"]'; await w.read('user-a'); Object.assign(w.net, { status, body: '{"message":"refused"}' });
    const r = await w.answer('user-a'); assert.equal(r.status, status); assert.equal(await r.text(), '{"message":"refused"}'); assert.ok(!w.heard.length, 'and it is no outage');
    // Refused the right (403): what was saved of it is gone, so an outage afterwards shows nothing either.
    w.net.status = 503; assert.equal((await w.answer('user-a')).status, status === 403 ? 503 : 200, String(status));
  }
});

test('no answer: the saved copy after a while, sooner once that is known; the answer that comes later is kept for next time', async () => {
  const w = worker(), B = URL_.replace('appointments', 'rounds'); w.net.body = '["old"]'; await w.read('user-a'); await w.read('user-a', B); let go; w.net.hold = new Promise(r => { go = r; }); w.net.body = '["late"]';
  let t = Date.now(); assert.equal(await w.read('user-a'), '["old"]'); const first = Date.now() - t; t = Date.now(); assert.equal(await w.read('user-a', B), '["old"]'); const next = Date.now() - t;
  assert.ok(first >= 550 && first < 1500, `first ${first}`); assert.ok(next < 450, `next ${next}`); assert.equal(w.heard.at(-1).server, true);
  await new Promise(r => setTimeout(r, 600)); go(); await new Promise(r => setTimeout(r, 30)); assert.deepEqual({ ...w.heard.at(-1) }, { type: 'network', online: false, server: true, late: true }, 'no better, but something newer'); w.net.hold = null;
  await w.read('user-a', URL_ + '&other=1'); assert.equal(w.heard.at(-1).online, true, 'a quick answer: it is back'); w.net.online = false; assert.equal(await w.read('user-a'), '["late"]');
});

test('no answer and nothing saved: it goes on waiting for the server', async () => {
  const w = worker(); let go; w.net.hold = new Promise(r => { go = r; }); w.net.body = '["late"]'; setTimeout(go, 900); assert.equal(await w.read('user-a'), '["late"]');
});

test('a copy is used for 14 days from the last answer of the server, and not a moment longer; then it goes from the phone', async () => {
  for (const [age, used] of [[14 * DAY - 5000, true], [14 * DAY + 1, false], [-2 * DAY, false], [NaN, false]]) for (const trouble of [{ status: 503 }, { online: false }]) {
    const w = worker(); w.net.body = '["mine"]'; await w.read('user-a'); w.aged(age); Object.assign(w.net, trouble);
    const got = await w.answer('user-a').then(r => r.status === 200, () => false); assert.equal(got, used, `${age} ${JSON.stringify(trouble)}`);
    await w.opened(); assert.equal(w.keys().length, used ? 1 : 0, 'opening the app clears what is too old');
  }
  const w = worker(), q = a => `${REST}rounds?select=*&association_id=in.(${a})`; w.net.body = JSON.stringify([row('a', 1), row('b', 1)]); await w.read('user-a', q('a,b')); w.aged(14 * DAY + 1); w.net.online = false;
  await assert.rejects(w.read('user-a', q('a')), /offline/, 'nor through a question about fewer associations');
});

test('[SR-1] suspended, turned down, off a list or no admin any more: what was saved before that goes', async () => {
  const START = `${REST}rpc/start_context`, me = (m = {}, officers = []) => JSON.stringify({ memberships: [{ association_id: 'a', approved: true, active: true, people: { name: 'Ann' }, ...m }], officers });
  const was = [{ association_id: 'a', perms: ['members'] }];
  for (const [why, now] of [['suspended', me({ suspended: true }, was)], ['turned down', me({ approved: false, rejected: true }, was)], ['off the list', JSON.stringify({ memberships: [], officers: was })], ['no admin any more', me()], ['fewer rights', me({}, [{ association_id: 'a', perms: [] }])]]) {
    const w = worker(); w.net.body = me({}, was); await w.read('user-a', START); w.net.body = '["members"]'; await w.read('user-a'); await w.read('user-b'); w.aged(60000);
    w.net.body = me({}, was); await w.read('user-a', START); assert.equal(w.keys().length, 3, 'nothing changed: all of it stays'); w.aged(60000);
    w.net.body = now; await w.read('user-a', START); w.net.status = 503; assert.equal((await w.answer('user-a')).status, 503, why); assert.equal((await w.answer('user-b')).status, 200, 'the other person’s stays');
  }
});
