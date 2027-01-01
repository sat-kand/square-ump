import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { newDatesAcross } from '../js/notify.js';

const src = f => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');

test('no page reads every game of an association (see CLAUDE.md)', () => {
  const bad = readdirSync(new URL('../js/', import.meta.url)).filter(f => f.endsWith('.js') && !/^(store|vendor)-/.test(f))
    .filter(f => /\.gamesByRound\(\s*\)/.test(src(f)));
  assert.deepEqual(bad, [], 'use gamesOfMember or gamesInDays, or pass the rounds');
});

test('new dates: every association is read at the same time, one failing does not stop the others', async () => {
  const started = [];
  const place = (id, fail) => ({ orgId: id, orgName: id, org: {}, view: { getSeason: async () => { started.push(id); await new Promise(r => setTimeout(r, 20)); if (fail) throw new Error('x'); return null; } } });
  const p = newDatesAcross([place('a', true), place('b')], 'a@example.com', '2026-12-01');
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(started, ['a', 'b']);
  assert.deepEqual(await p, []);
});
