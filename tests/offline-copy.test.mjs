// The copy saved for offline use goes when the session does, however it ended (security findings F33, F39).
import test from 'node:test';
import assert from 'node:assert/strict';

const local = new Map(), stores = new Set();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => local.get(k) ?? null, setItem: (k, v) => local.set(k, v), removeItem: k => local.delete(k) } });
globalThis.location = { hostname: 'localhost', search: '', pathname: '/' };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.window = { caches: true, addEventListener() {}, matchMedia: () => ({ matches: false }) };
globalThis.caches = { keys: async () => [...stores], delete: async n => stores.delete(n) };
const { keepOfflineFor } = await import('../js/install.js');     // after the stand-ins: it reads window as it loads
const kept = async (user, stillStored) => { stores.add('tu-data-v2'); await keepOfflineFor(user, stillStored); return stores.has('tu-data-v2'); };

test('kept for the same person, and offline when the sign-in cannot be renewed', async () => {
  assert.equal(await kept({ email: 'a@x.test' }), true);
  assert.equal(await kept({ email: 'a@x.test' }), true);
  assert.equal(await kept(null, true), true);
});

test('[SR-2] cleared when someone else is signed in, or nobody is', async () => {
  await kept({ email: 'a@x.test' });
  assert.equal(await kept({ email: 'b@x.test' }), false);
  assert.equal(await kept(null, false), false);
  assert.equal(await kept({ email: 'a@x.test' }), true);
});
