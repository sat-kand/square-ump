import test from 'node:test';
import assert from 'node:assert/strict';
import { rowToAvailability } from '../js/supabase-map.js';
import { newSinceSaved, autoAllocate } from '../js/logic.js';
import { merge3 } from '../js/merge.js';
import { csvOf } from '../js/reports.js';
import { applyWithdrawals } from '../js/withdrawals.js';

test('[SR-16] availability: whose it is comes from the row, and a part of the wrong shape is emptied', () => {
  const a = rowToAvailability({ email: 'me@x.test', season_id: 's', data: { email: 'them@x.test', seasonId: 'z', days: 5, picks: {}, declined: [null, { date: '2027-01-09' }], name: {} } });
  assert.deepEqual(a, { email: 'me@x.test', seasonId: 's', days: {}, picks: [], declined: [{ date: '2027-01-09' }] });
  assert.doesNotThrow(() => newSinceSaved({ id: 'r', savedAt: '2026-01-01', dates: [] }, [{ ...a, updatedAt: '2026-02-01' }]));
});

test('[SR-16] a member id such as "constructor" does not stop auto-allocation', () => {
  const games = [{ id: 'g', grade: 'A', home: { name: 'H' }, away: { name: 'V' }, slots: 1, days: [{ date: '2027-01-09' }], alloc: {} }];
  const umpires = [{ pid: 'constructor', email: 'c@x.test', name: 'C', active: true }];
  assert.doesNotThrow(() => autoAllocate({ games, umpires, availByEmail: {} }));
});

test('[SR-17] a saved change never writes into every object', () => {
  const mine = JSON.parse('{"a":1,"__proto__":{"polluted":true}}');
  merge3({ a: 0 }, mine, { a: 0 });
  assert.equal(({}).polluted, undefined);
});

test('[SR-18] a cell with a line break or separator is quoted', () => {
  assert.equal(csvOf([['Bob\r=1+1', 'a;b', 'a\tb', 'plain']]), '"Bob\r=1+1","a;b","a\tb",plain');
});

test('[SR-16] an odd or refused pull-out does not stop the others', async () => {
  const saved = [];
  const game = { id: 'g', slots: 1, days: [{ date: '2027-01-09' }], alloc: { '2027-01-09': [{ p: 'p1' }] } };
  const ref = { roundId: 'locked', gameId: 'g', date: '2027-01-09' };
  const store = {
    listUmpires: async () => [{ pid: 'p1', name: 'N' }],
    listWithdrawals: async () => [{ id: 'odd', games: 5 }, { id: 'w', pid: 'p1', name: 'N', games: [null, ref], createdAt: 3 }],
    listGames: async () => [structuredClone(game)],
    saveGame: async () => { throw new Error('This round is locked'); },
    saveRound: async () => {},
    saveWithdrawal: async w => saved.push(structuredClone(w)),
  };
  const log = console.error; console.error = () => {};
  try { assert.deepEqual(await applyWithdrawals(store), []); } finally { console.error = log; }
  const w = saved.find(x => x.id === 'w');
  assert.equal(w.handled, undefined);                       // tried again next time
  assert.deepEqual(w.games, [ref].map(({ freed, ...r }) => r));
});
