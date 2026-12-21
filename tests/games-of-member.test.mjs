import test from 'node:test';
import assert from 'node:assert/strict';
import { gamesOfMember } from '../js/logic.js';
import { loadMyGames } from '../js/views-stats.js';

const game = (id, alloc) => ({ id, grade: 'First Grade', home: { name: 'Oaks' }, away: { name: 'Elms' }, days: [{ day: 1, date: '2026-10-03', time: '10:00' }], slots: 1, alloc });

test('one person\'s games: the ones in what was published, and any others asked for, are read too', async () => {
  const asked = [];
  const store = { gamesOfPerson: async (pid, also) => { asked.push([pid, also]); return new Map(); } };
  await gamesOfMember(store, 'p1', [{ id: 'r1', publishedAlloc: { g2: { '2026-10-03': [{ p: 'p1' }] }, g3: { '2026-10-03': [null, { p: 'p2' }] } } }, { id: 'r2' }], ['g9', undefined]);
  assert.deepEqual(asked, [['p1', ['g2', 'g9']]]);
});

test('statistics count a published game the board no longer has them on, and never read every game of the association', async () => {
  const games = { g1: game('g1', { '2026-10-03': [{ p: 'p1' }] }), g2: game('g2', {}) };
  const day = { '2026-10-03': [{ p: 'p1' }] };
  const store = {
    org: { id: 'a1', name: 'Test' },
    getUmpire: async () => ({ pid: 'p1' }), getSeason: async () => null,
    listRounds: async () => [{ id: 'r1', published: true, publishedAlloc: { g1: day, g2: day } }],
    gamesOfPerson: async (pid, also) => new Map([['r1', [...new Set(['g1', ...also])].map(id => games[id])]]),
    gamesByRound: async () => { throw new Error('every game was read'); },
  };
  const { games: mine } = await loadMyGames(store, 'a@example.com', '2026-12-01');
  assert.deepEqual(mine.map(g => g.game.id).sort(), ['g1', 'g2']);
});
