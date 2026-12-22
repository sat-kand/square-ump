import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { appointedGames } from '../js/logic.js';
import { newDatesAcross } from '../js/notify.js';

const src = f => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');

test('no page reads every game of an association (see CLAUDE.md)', () => {
  const bad = readdirSync(new URL('../js/', import.meta.url)).filter(f => f.endsWith('.js') && !/^(store|vendor)-/.test(f))
    .filter(f => /\.gamesByRound\(\s*\)/.test(src(f)));
  assert.deepEqual(bad, [], 'use gamesOfMember or appointedGames, or pass the rounds');
});

test('reports: a published game whose umpire was since taken off the board is still read', async () => {
  const on = { '2026-10-03': [{ p: 'p1' }] };
  const asked = [];
  const store = {
    listRounds: async () => [{ id: 'r1', published: true, publishedAlloc: { g1: on, g2: on, g3: { '2026-10-03': [null] } } }, { id: 'r2', published: false, publishedAlloc: { g4: on } }],
    gamesAppointed: async () => new Map([['r1', [{ id: 'g1' }]]]),
    gamesWithIds: async ids => { asked.push(ids); return new Map([['r1', ids.map(id => ({ id }))]]); },
  };
  const { byRound } = await appointedGames(store);
  assert.deepEqual(asked, [['g2']]);
  assert.deepEqual(byRound.get('r1').map(g => g.id), ['g1', 'g2']);
});

test('new dates: every association is read at the same time, one failing does not stop the others', async () => {
  const started = [];
  const place = (id, fail) => ({ orgId: id, orgName: id, org: {}, view: { getSeason: async () => { started.push(id); await new Promise(r => setTimeout(r, 20)); if (fail) throw new Error('x'); return null; } } });
  const p = newDatesAcross([place('a', true), place('b')], 'a@example.com', '2026-12-01');
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(started, ['a', 'b']);
  assert.deepEqual(await p, []);
});
