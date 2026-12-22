import test from 'node:test';
import assert from 'node:assert/strict';
import './pdca-groups.mjs';

// A store that records each read, answers after a delay, and says when each one started.
const fakeStore = (org, rounds = []) => {
  const calls = [], t0 = Date.now();
  const read = (name, value) => (...args) => { calls.push({ name, args, at: Date.now() - t0 }); return new Promise(r => setTimeout(() => r(typeof value === 'function' ? value() : value), 40)); };
  return { org, calls, listRounds: read('listRounds', rounds), gamesAppointed: read('gamesAppointed', () => new Map()), listUmpires: read('listUmpires', []),
    listReopens: read('listReopens', []), listReports: read('listReports', []) };
};

test('reports warm-up: the four first reads start together, not one after another', async () => {
  globalThis.location ||= { origin: 'https://x.test', pathname: '/app/' };
  const { warmReports } = await import('../js/views-reports.js');
  const st = fakeStore({ id: 'o', reportForm: { enabled: true } });
  await warmReports(st);
  const first = st.calls.filter(c => c.name !== 'listReports');
  assert.deepEqual(first.map(c => c.name).sort(), ['gamesAppointed', 'listReopens', 'listRounds', 'listUmpires']);
  assert.ok(Math.max(...first.map(c => c.at)) < 30, 'all four started at once');
  assert.equal(st.calls.filter(c => c.name === 'listReports').length, 0, 'no finished games: no week to read');
});

test('reports warm-up: reports off reads no reports (the page then reads the weeks that have one)', async () => {
  const { warmReports } = await import('../js/views-reports.js');
  const st = fakeStore({ id: 'o', reportForm: { enabled: false } });
  await warmReports(st);
  assert.equal(st.calls.filter(c => c.name === 'listReports').length, 0);
});
