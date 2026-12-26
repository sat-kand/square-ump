// Every import (members, availability, fixtures) from file to saved rows, with made-up people. A refused file changes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './pdca-groups.mjs';
import { readSheet, oneImport } from '../js/import-sheet.js';
import { LIMITS, LENGTHS } from '../js/import-limits.js';
import { plainError } from '../js/errors.js';
import { planMembers, applyMembers, matchColumns, fieldTwice } from '../js/import-members.js';
import { planAvailability, guessAvailColumns, calendarFor, applyImport } from '../js/import-availability.js';
import { gamesFromReport, REPORT_COLUMNS } from '../js/fixtures.js';
import { xlsx, csv, file } from './make-xlsx.mjs';

const rowsOf = async (rows, kind = 'xlsx', o) => (await readSheet(kind === 'csv' ? file(csv(rows), 'list.csv') : file(xlsx(rows)), o)).rows;
const fill = (n, f) => Array.from({ length: n }, (_, i) => f(i));
// A store that keeps what is saved, and can lose the signal after some rows.
function fakeStore({ failAfter = Infinity } = {}) {
  const s = { people: new Map(), avail: new Map(), writes: 0, turns: [] };
  const save = (m, k, v) => { if (s.writes >= failAfter) throw new Error('Failed to fetch'); s.writes++; m.set(k, v); };
  s.importTurn = async (kind, t, done) => { s.turns.push([kind, !!done]); };
  s.saveUmpire = async u => save(s.people, u.email, u);
  s.getAvailability = async (_, email) => s.avail.get(email) || null;
  s.saveAvailability = async a => save(s.avail, a.email, a);
  return s;
}
let pid = 0; const newPid = () => 'n' + ++pid;

// ---------- members

const M_HEAD = ['First name', 'Last name', 'Email', 'Mobile', 'Date of birth', 'Address', 'Accreditation no.'];
const person = i => [`Test${i}`, `Person${i}`, `test${i}@example.test`, 400000000 + i, { date: 30000 + (i % 5000) }, `${i} Example St`, `A-${i}`];
const planM = (rows, more = {}) => planMembers({ rows, cols: matchColumns(rows[0].map(String)), ...more });

test('members: small, typical and the largest list are read, checked and saved, the same from Excel and CSV', async () => {
  for (const [n, kind] of [[3, 'xlsx'], [120, 'xlsx'], [LIMITS.rows, 'xlsx'], [LIMITS.rows, 'csv']]) {
    const list = fill(n, person).map(r => kind === 'csv' ? r.map((c, i) => (i === 4 ? '1990-01-01' : String(c))) : r);
    const store = fakeStore(), plan = planM(await rowsOf([M_HEAD, ...list], kind));
    assert.equal(plan.error, ''); assert.equal(plan.added.length, n);
    assert.deepEqual(await applyMembers(store, plan, { newPid }), { added: n, updated: 0, unchanged: 0 });
    assert.equal(store.people.get('test2@example.test').phone, '0400000002');
  }
});

test('members: the existing template file still reads', async () => {
  const { rows } = await readSheet(file(readFileSync(new URL('./fixtures-members.xlsx', import.meta.url)), 'fixtures-members.xlsx'));
  const plan = planM(rows); assert.equal(plan.error, ''); assert.ok(plan.people.length > 0);
});

test('members: what is missing, twice or wrong is said, and nothing is saved', async () => {
  assert.match(planM([['First name', 'Mobile'], ['Ann', '0400']]).error, /email/i);
  assert.match(planM([M_HEAD]).error, /No one/);
  assert.match(fieldTwice({ 0: 'email', 3: 'email' }), /Two columns are set to Email/); assert.equal(fieldTwice({ 0: 'email', 3: '', 4: '' }), '');
  const rows = await rowsOf([M_HEAD, person(1), ['Again', 'Person1', 'TEST1@example.test', '', '31/02/1990'], ['Odd', 'Date', 'odd@example.test', '', '31/02/1990'], ['No', 'Email', 'not an address']]);
  const plan = planM(rows);
  assert.deepEqual([plan.added.map(p => p.firstName), plan.twice, plan.oddDates, plan.bad.length], [['Test1', 'Odd'], ['test1@example.test'], ['odd@example.test'], 1]);
  // one cell too long refuses all of them, at the edge it does not
  const at = len => planM([M_HEAD, person(1), ['Ann', 'Lee', 'ann@example.test', '', '', 'x'.repeat(len)]]);
  assert.equal(at(LENGTHS.address).error, '');
  const store = fakeStore(), no = at(LENGTHS.address + 1);
  assert.match(no.error, /Address/); assert.deepEqual(no.people, []);
  assert.deepEqual(await applyMembers(store, no, { newPid }), { added: 0, updated: 0, unchanged: 0 }); assert.equal(store.writes, 0);
  // an association's own fields: each answer, and all of one member's together
  const own = fill(40, i => ({ i: i + 2, key: 'k' + i, label: 'Field ' + i }));
  const wide = len => planMembers({ rows: [['First name', 'Email', ...own.map(c => c.label)], ['Ann', 'ann@example.test', ...own.map(() => 'y'.repeat(len))]], cols: { firstName: 0, email: 1 }, custom: own });
  assert.equal(wide(1000).error, ''); assert.match(wide(2000).error, /more in your association’s own fields/); assert.match(wide(2001).error, /Field 0/);
});

test('members: a list never overwrites what a person has written about themselves', async () => {
  const had = { pid: 'p', email: 'test1@example.test', firstName: 'Real', lastName: 'Name', name: 'Real Name', phone: '0411 111 111', address: '', approved: true, active: true };
  const store = fakeStore(); await applyMembers(store, planM(await rowsOf([M_HEAD, person(1)]), { members: [had] }), { newPid });
  const now = store.people.get(had.email); assert.deepEqual([now.firstName, now.phone, now.address], ['Real', '0411 111 111', '1 Example St']);
});

test('members: stopped or cut off part way, the same file carries on without doing anyone twice', async () => {
  const rows = await rowsOf([M_HEAD, ...fill(20, person)]), stop = new AbortController(), store = fakeStore();
  const res = await applyMembers(store, planM(rows), { newPid, signal: stop.signal, onProgress: n => { if (n === 7) stop.abort(); } });
  assert.deepEqual([res.added, res.stopped, store.people.size], [7, true, 7]);
  const again = planM(rows, { members: [...store.people.values()] });
  assert.deepEqual([again.added.length, again.unchanged.length], [13, 7]);
  const flaky = fakeStore({ failAfter: 5 });
  await assert.rejects(oneImport(flaky, 'members', () => applyMembers(flaky, planM(rows), { newPid })), /Failed to fetch/);
  assert.equal(flaky.people.size, 5); assert.deepEqual(flaky.turns.at(-1), ['members', true], 'the turn is given back');
});

// ---------- availability

const season = { id: 's1', calendar: [{ comp: 'senior', label: 'Round 1', dates: ['2026-09-20', '2026-09-27'] }, { comp: 'senior', label: 'Round 5', dates: ['2026-11-22'] }] };
const A_HEAD = ['Name', 'Email', 'Round 1 - 20th & 27th Sep', 'Round 5 : 22nd Nov'];
const umps = n => fill(n, i => ({ pid: 'p' + i, email: `test${i}@example.test`, firstName: `Test${i}`, lastName: 'Umpire', name: `Test${i} Umpire`, active: true }));
const planA = (rows, more = {}) => { const g = guessAvailColumns(rows[0], calendarFor(season, 'senior')); return planAvailability({ rows, choice: g.choice || g, comp: 'senior', season, members: umps(5000), ...more }); };
const ans = i => [`Test${i} Umpire`, `test${i}@example.test`, i % 2 ? 'Day 1, Day 2' : 'Not Available', 'Yes'];

test('availability: small, typical and the largest sheet, from Excel and CSV', async () => {
  for (const [n, kind] of [[2, 'xlsx'], [120, 'csv'], [LIMITS.rows, 'xlsx'], [LIMITS.rows, 'csv']]) {
    const plan = planA(await rowsOf([A_HEAD, ...fill(n, ans)], kind)); assert.equal(plan.error, ''); assert.equal(plan.added.length, n);
    const store = fakeStore(), res = await applyImport(store, plan, { comp: 'senior', season, newPid });
    assert.equal(res.saved, n); assert.deepEqual(store.avail.get('test1@example.test').days, { 'senior:2026-09-20': 'yes', 'senior:2026-09-27': 'yes', 'senior:2026-11-22': 'yes' });
  }
});

test('availability: missing, repeated and too-long columns refuse the sheet; a repeated person needs a tick', async () => {
  assert.match(planA([A_HEAD]).error, /heading row and at least one/);
  assert.match(planA([A_HEAD, ans(1)], { choice: ['', '', 'round:round 1', ''] }).error, /name or the email/);
  assert.match(planA([['Name', 'Notes'], ['Test1 Umpire', 'x']]).error, /at least one column/);
  assert.match(planA([A_HEAD, ans(1)], { choice: ['email', 'email', '', ''] }).error, /Two columns are set to Email/);
  const at = len => planA([A_HEAD, ans(1), ['Test2 Umpire', '', 'Z'.repeat(len), '']]);
  assert.equal(at(LENGTHS.availability).error, ''); assert.match(at(LENGTHS.availability + 1).error, /^Row 3, Round 1/); assert.deepEqual(at(LENGTHS.availability + 1).people, []);
  const twice = planA([A_HEAD, ans(1), ['Test1 Umpire', 'test1@example.test', 'No', 'No']]);
  assert.deepEqual(twice.check.map(p => p.check), [['repeat']]);
  const store = fakeStore(); assert.equal((await applyImport(store, twice, { comp: 'senior', season, newPid })).held, 1); assert.equal(store.writes, 0, 'not ticked: what the app has stays');
});

test('availability: stopped part way, the same sheet carries on', async () => {
  const rows = await rowsOf([A_HEAD, ...fill(10, ans)]), stop = new AbortController(), store = fakeStore();
  const res = await applyImport(store, planA(rows), { comp: 'senior', season, newPid, signal: stop.signal, onProgress: n => { if (n === 4) stop.abort(); } });
  assert.equal(res.stopped, true); assert.equal(store.avail.size, res.saved);
  const again = planA(rows, { availability: [...store.avail.values()] });
  assert.equal(again.unchanged.length, res.saved); assert.equal(again.added.length, 10 - res.saved);
});

// ---------- fixtures (PlayHQ's Advanced Fixture Report)

const F_HEAD = [...Object.values(REPORT_COLUMNS), 'Competition'];
const game = i => ['Summer 2026/27', `test-game-${i}`, i % 3 ? '03/10/2026' : '19/09/2026, 26/09/2026', '13:30', '', `Grade ${i % 12}`, `Round ${i % 18}`, `Home ${i}`, `Away ${i}`, `Oval ${i % 40}`, 'Made-up Seniors'];
const fixtures = rows => rowsOf(rows, 'csv', { kinds: ['csv'], commas: true });

test('fixtures: small, typical and the largest report', async () => {
  for (const n of [2, 900, LIMITS.rows]) { const r = gamesFromReport(await fixtures([F_HEAD, ...fill(n, game)])); assert.equal(r.games.length, n); assert.deepEqual(r.errors, []); }
  await assert.rejects(fixtures([F_HEAD, ...fill(LIMITS.rows + 1, game)]), e => e.why === 'rows');
});

test('fixtures: a missing column, a day that does not exist, the same game twice and text too long', async () => {
  for (const c of Object.values(REPORT_COLUMNS)) {
    const i = F_HEAD.indexOf(c), rows = [F_HEAD, game(1)].map(r => r.filter((_, x) => x !== i));
    assert.throws(() => gamesFromReport(rows), e => e.columns.missing[0].name === c);
  }
  const g = (i, more) => Object.assign(game(i), more);
  const r = gamesFromReport(await fixtures([F_HEAD, game(1), [], g(2, { 2: '31/02/2027' }), g(1, { 9: 'New Oval' })]));
  assert.deepEqual(r.games.map(x => x.ground), ['New Oval']);
  assert.match(r.errors[0], /^Row 4: the date/); assert.match(r.errors[1], /^Row 2: the same game as row 5/);
  assert.equal(gamesFromReport([F_HEAD, g(1, { 7: 'x'.repeat(LENGTHS.fixture) })]).games.length, 1);
  assert.throws(() => gamesFromReport([F_HEAD, g(1, { 7: 'x'.repeat(LENGTHS.fixture + 1) })]), e => /^Row 2, Home Team: 201 characters/.test(plainError(e)));
});
