import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEGAL_VERSION, noteAccepted, recordAccepted } from '../js/legal.js';

const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), size: () => m.size }; };

test('a tick is kept, then written once with the version the person saw, and forgotten', async () => {
  globalThis.localStorage = memory();
  noteAccepted();
  const sent = [];
  await recordAccepted({ acceptTerms: async v => { sent.push(v); } });
  assert.deepEqual(sent, [LEGAL_VERSION]);
  await recordAccepted({ acceptTerms: async v => { sent.push(v); } });
  assert.equal(sent.length, 1, 'nothing left to write the second time');
});

test('a write that fails is tried again at the next start', async () => {
  globalThis.localStorage = memory();
  noteAccepted();
  await recordAccepted({ acceptTerms: async () => { throw new Error('offline'); } });
  const sent = [];
  await recordAccepted({ acceptTerms: async v => { sent.push(v); } });
  assert.deepEqual(sent, [LEGAL_VERSION]);
});

test('no tick kept, or a store without the record (demo), means no request and no error', async () => {
  globalThis.localStorage = memory();
  let calls = 0;
  await recordAccepted({ acceptTerms: async () => { calls++; } });
  noteAccepted();
  await recordAccepted({});
  assert.equal(calls, 0);
});
