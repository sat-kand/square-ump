import test from 'node:test';
import assert from 'node:assert/strict';
import { respond } from '../supabase/functions/contact-email/contact.js';

const ask = (body, { secret = 's', said = { success: true, hostname: 'pdcua.squareump.com.au' } } = {}) => {
  const read = [];
  const fetchFn = async (url, o) => {
    assert.match(url, /^https:\/\/challenges\.cloudflare\.com\//);
    assert.equal(o.redirect, 'manual');
    return { ok: true, json: async () => said };
  };
  return respond(typeof body === 'string' ? body : JSON.stringify(body), { secret, fetchFn, emailOf: async site => { read.push(site); return 'sec@example.test'; } })
    .then(r => ({ ...r, read }));
};
const good = { site: 'pdcua', token: 't' };

test('a passed check on our own address gives the email', async () => {
  assert.deepEqual((await ask(good)).body, { email: 'sec@example.test' });
});
test('a failed check, or one passed on another website, gives nothing and reads nothing', async () => {
  for (const said of [{ success: false }, { success: true, hostname: 'evil.example' }, { success: true, hostname: 'squareump.com.au.evil.example' }, null]) {
    const r = await ask(good, { said });
    assert.equal(r.status, 403);
    assert.deepEqual(r.read, []);
  }
});
test('without the secret, or with a bad request, nothing is given out', async () => {
  assert.equal((await ask(good, { secret: '' })).status, 503);
  for (const body of ['', 'x', {}, { site: 'pdcua' }, { site: 'a b', token: 't' }, { site: 'pdcua', token: 'x'.repeat(2049) }]) assert.equal((await ask(body)).status, 400);
});
