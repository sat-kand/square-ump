// The page sent out for an association's own address: its details come from the saved copy, however old, without waiting on the database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../functions/_middleware.js';

const later = ms => new Promise(r => setTimeout(r, ms));
function visit(store, { host = 'pdcua.squareump.com.au', path = '/', reads }) {
  const waiting = [];
  globalThis.caches = { default: { match: async k => (store.has(k.url) ? new Response(store.get(k.url)) : undefined), put: async (k, r) => { store.set(k.url, await r.text()); } } };
  globalThis.fetch = async () => { reads.n++; await later(30); return Response.json({ name: 'New name' }); };
  const context = { request: new Request(`https://${host}${path}`), env: { SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'k' },
    next: async () => new Response('x', { headers: { 'content-type': 'text/plain' } }), waitUntil: p => waiting.push(p) };
  return { res: onRequest(context), waiting };
}
const ageAll = (store, ms) => { for (const [k, v] of store) store.set(k, JSON.stringify({ ...JSON.parse(v), at: Date.now() - ms })); };

test('details are read once, then sent from the saved copy; an old copy is refreshed behind the visit', async () => {
  const store = new Map(), reads = { n: 0 };
  let v = visit(store, { path: '/sitemap.xml', reads });
  assert.equal((await v.res).status, 200); await Promise.all(v.waiting);
  assert.equal(reads.n, 1);
  v = visit(store, { path: '/sitemap.xml', reads });
  await v.res; assert.equal(reads.n, 1); assert.equal(v.waiting.length, 0);
  ageAll(store, 10 * 60_000);
  v = visit(store, { path: '/sitemap.xml', reads });
  assert.equal((await v.res).status, 200);
  assert.equal(v.waiting.length, 1);                                  // read again, without this visit waiting for it
  await v.waiting[0]; await later(5);
  assert.equal(reads.n, 2);
  assert.ok(Date.now() - JSON.parse([...store.values()][0]).at < 5000);
});

test('the main landing page is sent with its canonical link; other pages and addresses are as they were', async () => {
  globalThis.HTMLRewriter = class { on(tag, h) { this.h = h; return this; } transform() { let added = ''; this.h.element({ prepend: s => { added = s; } }); return new Response(added); } };
  const page = async (host, path) => (await onRequest({ request: new Request(`https://${host}${path}`), env: {}, next: async () => new Response('plain', { headers: { 'content-type': 'text/html' } }) })).text();
  for (const host of ['www.squareump.com.au', 'squareump.com.au']) assert.equal(await page(host, '/'), '<link rel="canonical" href="https://www.squareump.com.au/">');
  assert.equal(await page('www.squareump.com.au', '/join'), 'plain');
  assert.equal(await page('staging.squareump.com.au', '/'), 'plain');
});

test('staging and production never share a saved copy, and the page still goes out when the database does not answer', async () => {
  const store = new Map(), reads = { n: 0 };
  for (const host of ['pdcua.squareump.com.au', 'pdcua-staging.squareump.com.au']) { const v = visit(store, { host, path: '/', reads }); await v.res; await Promise.all(v.waiting); }
  assert.equal(store.size, 2);
  const v = visit(new Map(), { path: '/', reads });
  globalThis.fetch = async () => { throw new Error('down'); };
  assert.equal(await (await v.res).text(), 'x');
});
