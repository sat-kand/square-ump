// The availability check (ops/uptime/worker.js), without Cloudflare, Healthchecks or the site: what it takes for a good answer, and when somebody is told.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHECKS, look, run } from '../ops/uptime/worker.js';

const env = { APP: 'https://www.app.test', SITE: 'https://one.app.test', SITE_ID: 'one-id', API: 'https://api.test', API_KEY: 'public', PING_URL: 'https://hc.test/secret-id' };
const good = { [`${env.APP}/`]: '<html><script type="module" src="/js/boot.js"></script><main id="app"></main>', [`${env.APP}/version.json`]: JSON.stringify({ sha: 'a'.repeat(40) }),
  [`${env.SITE}/`]: `<head><link rel="canonical" href="${env.SITE}/"></head>`, [`${env.API}/rest/v1/rpc/association_site?p_site=one`]: '{"id":"one-id","name":"One"}', [`${env.API}/auth/v1/health`]: '{"name":"GoTrue","version":"v2"}' };
/** change(url, nth time it is asked): a body, a status, an error, or undefined for the good answer. */
function world(change = () => undefined) {
  const asked = [], pings = [], times = new Map();
  const fetcher = async (url, init = {}) => {
    if (url.startsWith(env.PING_URL)) { pings.push({ url, body: init.body }); return new Response('OK'); }
    asked.push({ url, init }); const n = (times.get(url) || 0) + 1; times.set(url, n); const c = change(url, n);
    if (c instanceof Error) throw c; if (typeof c === 'number') return new Response('<h1>Error</h1>', { status: c });
    return new Response(c ?? good[url] ?? 'Not found', { status: c ?? good[url] ? 200 : 404 });
  };
  return { asked, pings, slept: [], fetcher, get run() { return () => run(env, { fetcher, sleep: async ms => { this.slept.push(ms); } }); } };
}

test('all well: five reads, one signal, and only what any visitor may read', async () => {
  const w = world(); assert.deepEqual(await w.run(), { ok: true, bad: {} }); assert.deepEqual(w.pings, [{ url: env.PING_URL, body: 'all well' }]); assert.equal(w.asked.length, 5); assert.deepEqual(w.slept, []);
  for (const { url, init } of w.asked) { assert.equal(init.method, undefined, url); assert.equal(init.body, undefined); assert.ok(!('authorization' in init.headers)); assert.doesNotMatch(url, /otp|token|signup|recover|magiclink|verify/); assert.equal(init.redirect, 'manual'); assert.ok(init.signal); }
});

test('each part that fails is named, whatever way it fails: also an error page that says 200', async () => {
  const at = { app: `${env.APP}/`, association: `${env.SITE}/`, database: Object.keys(good)[3], signin: Object.keys(good)[4] };
  assert.deepEqual(Object.keys(at), Object.keys(CHECKS));
  for (const [part, url] of Object.entries(at)) for (const how of [500, 503, 540, 404, 301, '<h1>We are having trouble</h1>', '{}', '', new TypeError('fetch failed'), Object.assign(new Error('x'), { name: 'TimeoutError' })]) {
    const w = world(u => (u === url ? how : undefined)), { ok, bad } = await w.run();
    assert.equal(ok, false, `${part} ${how}`); assert.deepEqual(Object.keys(bad), [part]); assert.deepEqual(w.slept, [20000]);
    assert.equal(w.pings.length, 1); assert.equal(w.pings[0].url, env.PING_URL + '/log', 'no signal, only a line in the log'); assert.match(w.pings[0].body, new RegExp(`^${part}: .`)); assert.doesNotMatch(w.pings[0].body, /trouble<|One|public|https?:/, 'nothing it read, and no address or key');
  }
  assert.deepEqual(Object.keys((await world(u => (u.endsWith('version.json') ? '{"sha":""}' : undefined)).run()).bad), ['app']); assert.deepEqual(Object.keys((await world(u => (u.includes('association_site') ? '{"id":"another"}' : undefined)).run()).bad), ['database']);
});

test('one dropped request says nothing: only what failed is asked again, 20 seconds on', async () => {
  const w = world((u, n) => (n === 1 && u.startsWith(env.API) ? 503 : undefined)); assert.equal((await w.run()).ok, true); assert.equal(w.pings[0].url, env.PING_URL); assert.equal(w.asked.length, 7);
});

test('Healthchecks itself does not answer: three tries, and the run ends', async () => {
  let n = 0; const fetcher = async url => { if (url.startsWith(env.PING_URL)) { n++; throw new TypeError('x'); } return new Response(good[url]); }; await run(env, { fetcher, sleep: async () => {} }); assert.equal(n, 3);
});

// Healthchecks with a period of 5 minutes and a grace of 7: down when nothing was heard for 12, up at the next signal. Each run is a minute of the day.
const GRACE = 12;
async function day(minutes, wellAt, ranAt = () => true) {
  const mails = []; let heard = 0, down = false;
  for (let t = 0; t <= minutes; t++) {
    if (t % 5 === 0 && ranAt(t)) { const w = world(() => (wellAt(t) ? undefined : 503)); await w.run(); if (w.pings[0].url === env.PING_URL) { heard = t; if (down) { down = false; mails.push(['up', t]); } } }
    if (!down && t - heard >= GRACE) { down = true; mails.push(['down', t]); }
  }
  return mails;
}
test('a fault that stays is told within 15 minutes, and its end at the next look; a short one is not told', async () => {
  for (let from = 31; from <= 36; from++) { const mails = await day(120, t => t < from || t >= from + 30); assert.equal(mails[0][0], 'down'); assert.ok(mails[0][1] - from <= 15, `began ${from}, told ${mails[0][1]}`); assert.equal(mails[1][0], 'up'); assert.ok(mails[1][1] - (from + 30) <= 5); assert.equal(mails.length, 2); }
  assert.deepEqual(await day(120, t => t !== 35), [], 'one bad look'); assert.deepEqual(await day(240, () => true), [], 'a quiet day');
});
test('the job itself stops, or Cloudflare skips one run: silence is told, one gap is not', async () => {
  assert.deepEqual(await day(120, () => true, t => t !== 60), []); const mails = await day(120, () => true, t => t < 60 || t >= 90); assert.deepEqual(mails.map(m => m[0]), ['down', 'up']); assert.ok(mails[0][1] - 60 <= 15);
});

test('it has no page, runs every five minutes, and no secret is in the repository', async () => {
  const worker = (await import('../ops/uptime/worker.js')).default; assert.equal(worker.fetch().status, 404);
  const toml = readFileSync(new URL('../ops/uptime/wrangler.example.toml', import.meta.url), 'utf8'); assert.match(toml, /crons = \["\*\/5 \* \* \* \*"\]/); assert.match(toml, /workers_dev = false/); assert.doesNotMatch(toml, /hc-ping\.com\/[0-9a-f]/);
  assert.deepEqual(await look(env, async u => new Response(good[u])), {}); assert.doesNotMatch(readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8'), /ops/, 'it is not part of the site');
});
