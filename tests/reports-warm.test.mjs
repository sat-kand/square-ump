import test from 'node:test';
import assert from 'node:assert/strict';
import './pdca-groups.mjs';
import { weeksToLook, weekWalk, appointedUmpires, weekOf, lastDayOf, addDays } from '../js/reports.js';
import { publishedAllocFor } from '../js/logic.js';

// A store that records each read, answers after a delay, and says when each one started.
const fakeStore = (org, rounds = []) => {
  const calls = [], t0 = Date.now();
  const read = (name, value) => (...args) => { calls.push({ name, args, at: Date.now() - t0 }); return new Promise(r => setTimeout(() => r(typeof value === 'function' ? value() : value), 40)); };
  return { org, calls, listRounds: read('listRounds', rounds), gamesInDays: read('gamesInDays', () => new Map()), listUmpires: read('listUmpires', []),
    listReopens: read('listReopens', []), listReports: read('listReports', []) };
};
const day = '2026-10-03', played = [{ id: 'r', published: true, start: day, end: day, publishedAlloc: { g1: { [day]: [{ p: 'u1' }] } } }, { id: 'old', published: true, start: '2020-10-03', end: '2020-10-03', publishedAlloc: { g0: { '2020-10-03': [{ p: 'u1' }] } } }];

test('reports warm-up: the first reads start together, and games and reports are read for the newest week only', async () => {
  globalThis.location ||= { origin: 'https://x.test', pathname: '/app/' };
  const { warmReports } = await import('../js/views-reports.js');
  const st = fakeStore({ id: 'o', reportForm: { enabled: true } }, played);
  await warmReports(st);
  const first = st.calls.slice(0, 3); assert.deepEqual(first.map(c => c.name).sort(), ['listReopens', 'listRounds', 'listUmpires']); assert.ok(Math.max(...first.map(c => c.at)) < 30, 'all started at once');
  assert.deepEqual(st.calls.slice(3).map(c => [c.name, ...c.args]).sort(), [['gamesInDays', '2026-09-28', '2026-10-04'], ['listReports', '2026-09-28', '2026-10-04']]);
  const none = fakeStore({ id: 'o', reportForm: { enabled: true } }); await warmReports(none); assert.equal(none.calls.length, 3, 'no finished games: no week to read');
});

test('reports warm-up: reports off reads no reports (the page then reads the weeks that have one)', async () => {
  const { warmReports } = await import('../js/views-reports.js');
  const st = fakeStore({ id: 'o', reportForm: { enabled: false } }, played); await warmReports(st); assert.deepEqual(st.calls.map(c => c.name).filter(n => /Reports$|InDays/.test(n)), []);
});

// ----- the weeks, without reading every game
/** What the page used to work out from every game there is: the weeks with a finished game that had an umpire, newest first. */
const everyWeek = (rounds, byRound, today) => [...new Set(appointedUmpires({ rounds, gamesByRound: byRound, allocOf: publishedAllocFor }).filter(l => lastDayOf(l.g) <= today).map(l => weekOf(lastDayOf(l.g), 1)))].sort().reverse();
const TODAY = '2027-01-01';
/** A made-up history with everything that has gone wrong in one: two-day games, games put off, taken off, rounds not published, nobody on them. */
function history(seed) {
  let x = seed; const rnd = n => { x = (x + 0x6D2B79F5) | 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }, rounds = [], byRound = new Map();
  for (let i = 0; i < 40; i++) {
    const sat = addDays('2026-01-03', 7 * i + (rnd(9) === 0 ? 70 : 0)), r = { id: 'r' + i, published: rnd(6) > 0, start: sat, end: sat }, games = [];
    const alloc = {};
    for (let n = 0; n < 1 + rnd(3); n++) {
      const two = rnd(4) === 0, gap = rnd(3) === 0 ? 7 : 1, days = [{ date: sat }, ...(two ? [{ date: addDays(sat, gap) }] : [])], on = rnd(4) === 0 ? [] : [{ p: 'u' + rnd(5), n: 'U' }], g = { id: `g${i}-${n}`, days, slots: 1, alloc: {}, removed: rnd(12) === 0 };
      alloc[g.id] = Object.fromEntries(days.map((d, k) => [d.date, two && k === 1 && rnd(2) ? [] : on])); if (two && days[1].date > r.end) r.end = days[1].date;
      if (rnd(10) === 0) g.days = g.days.map((d, k) => (k === g.days.length - 1 ? { date: addDays(d.date, 14) } : d));      // put off after it was published
      if (rnd(8) === 0) g.alloc = Object.fromEntries(g.days.map(d => [d.date, on]));
      games.push(g);
    }
    if (rnd(8)) r.publishedAlloc = alloc; else games.forEach(g => { g.alloc = alloc[g.id]; });                                   // a round from before that was kept
    rounds.push(r); byRound.set(r.id, games);
  }
  return { rounds, byRound };
}
const walker = ({ rounds, byRound }) => {
  const read = []; const walk = weekWalk(weeksToLook(rounds, TODAY, 1), { has: async wk => { read.push(wk); const end = addDays(wk, 6), some = new Map([...byRound].map(([id, gs]) => [id, gs.filter(g => g.days.some(d => d.date >= wk && d.date <= end))]));
    const all = appointedUmpires({ rounds, gamesByRound: some, allocOf: publishedAllocFor }).filter(l => lastDayOf(l.g) <= TODAY); for (const l of all) walk.add(weekOf(lastDayOf(l.g), 1)); return all.some(l => weekOf(lastDayOf(l.g), 1) === wk); } });
  return { walk, read };
};

test('going back week by week finds the same weeks as reading every game did, newest first, and only the newest is read to begin with', async () => {
  let weeks = 0, putOff = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const all = history(seed), want = everyWeek(all.rounds, all.byRound, TODAY), { walk, read } = walker(all), got = []; weeks += want.length;
    let w = await walk.newest(); if (want.length > 5) assert.ok(read.length <= 6, `seed ${seed}: ${read.length} weeks read to show one`);
    while (w) { got.push(w); w = await walk.step(w, 1); }
    // A game put off to a week that nothing else says is found once its first day's week is open, so going forward again has it.
    let back = got.at(-1); const seen = new Set(got); while (back && (back = await walk.step(back, -1))) { if (!seen.has(back)) putOff++; seen.add(back); }
    assert.deepEqual([...seen].sort().reverse(), want, `seed ${seed}`); assert.deepEqual(got, [...got].sort().reverse(), 'newest first');
  }
  assert.ok(weeks > 2000, `${weeks} weeks in all`); assert.ok(putOff > 0, 'the made-up histories have games put off to a week of their own');
});

test('a week with nothing to show is passed over once, and the arrow goes off when there is none left', async () => {
  const seen = []; const w = weekWalk(['2026-03-02', '2026-02-02', '2026-01-05'], { has: async x => { seen.push(x); return x === '2026-03-02'; } });
  assert.equal(await w.newest(), '2026-03-02'); assert.deepEqual(w.weeks.length, 3); assert.equal(await w.step('2026-03-02', 1), null); assert.deepEqual(w.weeks, ['2026-03-02']); assert.deepEqual(seen, ['2026-03-02', '2026-02-02', '2026-01-05']); assert.equal(await w.step('2026-03-02', -1), null);
  assert.equal(await weekWalk([], { has: async () => true }).newest(), null); assert.equal(await w.at('2020-01-06'), false); assert.equal(await w.at('2026-03-02'), true);
});

test('reports off for a long time: the database says where the last report is, and the weeks between are not read', async () => {
  const list = Array.from({ length: 200 }, (_, i) => addDays('2026-12-28', -7 * i)), have = [list[150], list[170]], seen = [];
  const w = weekWalk(list, { has: async x => { seen.push(x); return have.includes(x); }, jump: async x => have.find(h => h <= x) || null });
  assert.equal(await w.newest(), have[0]); assert.deepEqual(seen, [have[0]]); assert.equal(await w.step(have[0], 1), have[1]); assert.deepEqual(w.weeks, have); assert.equal(await w.step(have[1], 1), null); assert.equal(await w.step(have[1], -1), have[0]);
});
