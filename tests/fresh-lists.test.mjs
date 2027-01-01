// How old a list in memory is (FRESH_MS, js/fresh.js): counted from the last read that worked, for this person, association and list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withReadCache } from '../js/store-supabase.js';

const tick = () => new Promise(r => setTimeout(r, 3));
function lists() {
  const db = { rows: ['one'], asked: 0, fail: false, hold: null, saved: 0 }; let who = 'ann';
  const s = withReadCache({ org: { id: 'a' }, getSavedAnswer: () => ({ last: db.saved }), async saveUmpire() {},
    async listReports() { db.asked++; const got = [...db.rows], hold = db.hold; if (hold) await hold; if (db.fail) throw new TypeError('Failed to fetch'); return got; } }, () => who);
  return { db, s, as: p => { who = p; } };
}

test('pointing at a link, a kept page and a read that failed never make a list look newer; only a read that worked does', async () => {
  const { db, s } = lists(); assert.equal(s.fetchedAt('listReports', 'w1'), 0); await s.listReports('w1'); const at = s.fetchedAt('listReports', 'w1'); assert.ok(at > 0);
  await tick(); await s.listReports('w1'); assert.equal(db.asked, 1, 'from memory'); assert.equal(s.fetchedAt('listReports', 'w1'), at);
  db.fail = true; await assert.rejects(s.refetch('listReports', 'w1')); assert.equal(s.fetchedAt('listReports', 'w1'), at); assert.deepEqual(await s.listReports('w1'), ['one'], 'what was there stays'); assert.equal(db.asked, 2);
  db.fail = false; db.rows = ['two']; await s.refetch('listReports', 'w1'); assert.ok(s.fetchedAt('listReports', 'w1') > at); assert.deepEqual(await s.listReports('w1'), ['two']);
});

test('each week, association and person has its own age', async () => {
  const { s, as } = lists(); await s.listReports('w1'); assert.equal(s.fetchedAt('listReports', 'w2'), 0); s.org = { id: 'b' }; assert.equal(s.fetchedAt('listReports', 'w1'), 0); s.org = { id: 'a' }; assert.ok(s.fetchedAt('listReports', 'w1')); as('bob'); assert.equal(s.fetchedAt('listReports', 'w1'), 0);
});

test('while it is read again the old list still shows, and two who ask share one request', async () => {
  const { db, s } = lists(); await s.listReports('w1'); let go; db.hold = new Promise(r => { go = r; }); db.rows = ['one', 'two'];
  const a = s.refetch('listReports', 'w1'), b = s.refetch('listReports', 'w1'); assert.deepEqual(await s.listReports('w1'), ['one']); go(); assert.deepEqual([await a, await b], [['one', 'two'], ['one', 'two']]); assert.equal(db.asked, 2);
});

test('an answer from before something was saved here is not kept over what came after', async () => {
  const { db, s } = lists(); await s.listReports('w1'); let go; db.hold = new Promise(r => { go = r; }); const old = s.refetch('listReports', 'w1');
  db.hold = null; await s.saveUmpire({}); db.rows = ['after']; assert.deepEqual(await s.listReports('w1'), ['after']); go(); assert.deepEqual(await old, ['after']); assert.deepEqual(await s.listReports('w1'), ['after']);
});

test('the copy saved on the device, without a signal, is not a read that worked', async () => {
  const { db, s } = lists(); await s.listReports('w1'); const at = s.fetchedAt('listReports', 'w1'); await tick(); db.saved = Date.now() + 1000; await assert.rejects(s.refetch('listReports', 'w1'), e => e.kind === 'network'); assert.equal(s.fetchedAt('listReports', 'w1'), at);
});

test('the three lists that other people add to all go by the one rule', () => {
  const src = f => readFileSync(new URL(`../js/${f}.js`, import.meta.url), 'utf8');
  assert.match(src('views-reports'), /freshOnEntry\(root, check\)/); assert.match(src('views-admin'), /\[\['listJoinRequests'\]\]/); assert.match(src('views-admin'), /\[\['listWithdrawals'\]\]/); assert.equal((src('app').match(/entered\(/g) || []).length, 3, 'opened, shown again, come back to');
  for (const f of ['views-reports', 'views-admin', 'app', 'fresh']) assert.doesNotMatch(src(f), /setInterval|WARM_FRESH_MS/);
});
