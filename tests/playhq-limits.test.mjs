// The PlayHQ function when PlayHQ is slow, down, busy, or sends something odd (supabase/functions/playhq/phq.js). PlayHQ is made up here:
// no test ever calls the real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { makePhq, cachedPhq, run, respond, failure, logLine, legacyMatches, PhqError, TIME, SHAPE } from '../supabase/functions/playhq/phq.js';

const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = U(1), SEASON = U(10), KEY = 'secret-key-9999';
const quick = { ...TIME, tryMs: 40, totalMs: 400, waitMs: 1, waitMaxMs: 20 };
const json = (body, init) => new Response(JSON.stringify(body), init);
const game = (i, more = {}) => ({ id: `g${i}`, status: 'UPCOMING', type: 'oneDay', schedule: [{ dateTime: '2026-10-24T02:30:00.000Z', playingSurfaceId: 'p' }], teams: [{ id: 'h', isHomeTeam: true }, { id: 'a' }], ...more });
const answer = games => ({ rounds: [{ id: 'r', name: 'Round 3', games }], teams: [{ id: 'h', name: 'Home' }, { id: 'a', name: 'Away' }], playingSurfaces: [{ id: 'p', name: 'Oval', venue: { name: 'Park', timezone: 'Australia/Sydney' } }] });
const gradeIds = Array.from({ length: 40 }, (_, i) => U(100 + i));
/** A made-up PlayHQ. games(n, signal): the answer for the nth call for games. */
function fakePhq({ games = n => json(answer([game(n)])), ...o } = {}) {
  const seen = { calls: [], now: 0, most: 0, stopped: 0, signals: [] };
  let n = 0;
  const fetchFn = async (url, init) => {
    seen.calls.push(url); seen.now++; seen.most = Math.max(seen.most, seen.now); seen.signals.push(init);
    try {
      if (/organisations/.test(url)) return json({ data: [{ id: SEASON, name: 'Summer 2026/27', status: 'ACTIVE', competition: { id: U(30), name: 'Seniors' } }] });
      if (/seasons/.test(url)) return json({ data: gradeIds.map((id, i) => ({ id, name: 'Grade ' + i })) });
      return await games(n++, init.signal);
    } finally { seen.now--; }
  };
  return { seen, phq: makePhq({ key: KEY, fetchFn, time: quick, ...o }) };
}
const all = { gradeIds: gradeIds.map(g => `${SEASON}.${g}`) };
const silent = (_, signal) => new Promise((_ok, no) => signal.addEventListener('abort', () => no(new DOMException('x', 'AbortError'))));
const fails = async (p, re, status) => { const e = await p.then(() => assert.fail('it should fail'), x => x); assert.ok(e instanceof PhqError, String(e.stack)); assert.match(e.message, re); if (status) assert.equal(e.status, status); return e; };

test('the agreed times: everything ends before the app stops waiting (60 seconds)', async () => {
  assert.deepEqual({ ...TIME }, { tryMs: 10000, totalMs: 45000, tries: 3, retries: 10, waitMs: 400, waitMaxMs: 5000 });
  const app = await readFile(new URL('../js/store-supabase.js', import.meta.url), 'utf8');
  assert.ok(TIME.totalMs + 10000 < Number(/writeMs = (\d+)/.exec(app)[1]));
});

test('a season: one call for each grade, eight at a time, and nothing asked twice', async () => {
  const { seen, phq } = fakePhq({ games: async n => { await new Promise(r => setTimeout(r, 2)); return json(answer([game(n)])); } });
  const r = await run('matchesMany', all, phq, ORG);
  assert.equal(Object.keys(r.grades).length, 40);
  assert.equal(seen.calls.length, 42); assert.equal(new Set(seen.calls).size, 42); assert.ok(seen.most <= 8);
});

test('PlayHQ does not answer: tried again a few times, then said, and nothing is left waiting', async () => {
  const { seen, phq } = fakePhq({ games: silent }), t = Date.now();
  await fails(run('matchesMany', all, phq, ORG), /too long to answer\. Nothing was changed/, 504);
  assert.ok(Date.now() - t < 1000); assert.equal(seen.now, 0, 'no call still open');
  assert.ok(seen.calls.length <= 2 + 8 + quick.retries, `${seen.calls.length} calls, not 40 grades three times over`);
  // answering, and then going quiet half way through
  const half = fakePhq({ games: () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"rounds":')); } })) });
  await fails(run('matches', { gradeId: all.gradeIds[0] }, half.phq, ORG), /too long/, 504);
});

test('the whole request has an end, however well each call does', async () => {
  const { phq } = fakePhq({ time: { ...quick, tryMs: 1000, totalMs: 60 }, games: async n => { await new Promise(r => setTimeout(r, 25)); return json(answer([game(n)])); } });
  await fails(run('matchesMany', all, phq, ORG), /too long/, 504);
});

test('a slip is tried again and forgotten; a refusal is not tried again', async () => {
  for (const slip of [() => { throw new TypeError('network'); }, () => json({}, { status: 503 }), () => json({}, { status: 429, headers: { 'Retry-After': '0' } })]) {
    const { seen, phq } = fakePhq({ games: n => (n === 0 ? slip() : json(answer([game(1)]))) });
    assert.equal((await run('matches', { gradeId: all.gradeIds[0] }, phq, ORG)).matches.length, 1); assert.equal(seen.calls.length, 4);
  }
  for (const [status, re] of [[400, /returned 400/], [401, /did not accept the key/], [403, /did not accept the key/], [404, /nothing at that ID/], [302, /returned 302/]]) {
    const { seen, phq } = fakePhq({ games: () => new Response(null, { status, headers: { location: 'https://elsewhere.example/' } }) });
    await fails(run('matches', { gradeId: all.gradeIds[0] }, phq, ORG), re, status); assert.equal(seen.calls.length, 3);
  }
});

test('PlayHQ is down, or asks to wait longer than we can: said at once, in plain words', async () => {
  const down = fakePhq({ games: () => json({}, { status: 503 }) });
  await fails(run('matchesMany', all, down.phq, ORG), /isn’t answering at the moment/, 503);
  assert.ok(down.seen.calls.length <= 2 + 8 + quick.retries);
  const busy = fakePhq({ games: () => json({}, { status: 429, headers: { 'Retry-After': '120' } }) });
  await fails(run('matches', { gradeId: all.gradeIds[0] }, busy.phq, ORG), /PlayHQ is busy/, 429); assert.equal(busy.seen.calls.length, 3, 'not asked again');
});

test('one grade that fails stops the others: none is started, and those under way end', async () => {
  const { seen, phq } = fakePhq({ games: (n, s) => (n === 0 ? json({}, { status: 404 }) : silent(n, s)) });
  await fails(run('matchesMany', all, phq, ORG), /nothing at that ID/, 404);
  assert.ok(seen.calls.length <= 10); assert.equal(seen.now, 0);
});

test('the person closes the page: the calls under way end', async () => {
  const ctl = new AbortController(), { seen, phq } = fakePhq({ games: silent, signal: ctl.signal, time: { ...quick, tryMs: 5000, totalMs: 5000 } });
  setTimeout(() => ctl.abort(), 20);
  await fails(run('matchesMany', all, phq, ORG), /stopped/, 499); assert.equal(seen.now, 0);
});

test('seasons and grades are remembered for a few minutes between requests; one that failed is not', async () => {
  const memo = new Map(), { seen } = fakePhq();
  const a = fakePhq(), b = fakePhq();
  await run('competitions', { seasonId: 'summer-2026-27' }, cachedPhq(a.phq, { memo }), ORG);
  await run('matches', { gradeId: all.gradeIds[0] }, cachedPhq(b.phq, { memo }), ORG);
  assert.equal(a.seen.calls.length, 2); assert.equal(b.seen.calls.length, 1, 'only the games'); assert.equal(seen.calls.length, 0);
  const bad = makePhq({ key: KEY, fetchFn: async () => json({}, { status: 401 }), time: quick }), empty = new Map();
  await fails(cachedPhq(bad, { memo: empty }).seasons(ORG), /key/); assert.equal(empty.size, 0);
});

test('an answer that is not whole, or far too large, is never used', async () => {
  const seasonsAs = (...pages) => { let i = 0; return makePhq({ key: KEY, time: quick, fetchFn: async () => (typeof pages[i] === 'function' ? pages[i]() : json(pages[Math.min(i++, pages.length - 1)])) }); };
  const s = (o = {}) => ({ id: SEASON, name: 'Summer', ...o });
  for (const [what, phq, re] of [
    ['no list', seasonsAs({}), /doesn’t understand/], ['a list that is not one', seasonsAs({ data: { 0: s() } }), /doesn’t understand/], ['nothing', seasonsAs(null), /doesn’t understand/],
    ['an ID that is not one', seasonsAs({ data: [s({ id: '../x' })] }), /doesn’t understand/], ['the same one twice', seasonsAs({ data: [s(), s()] }), /doesn’t understand/],
    ['a name that is not text', seasonsAs({ data: [s({ name: { a: 1 } })] }), /doesn’t understand/], ['a name far too long', seasonsAs({ data: [s({ name: 'x'.repeat(201) })] }), /doesn’t understand/],
    ['not JSON', seasonsAs(() => new Response('<html>Sorry</html>')), /doesn’t understand/],
    ['pages that go round', seasonsAs({ data: [], metadata: { hasMore: true, nextCursor: 'c' } }), /doesn’t understand/],
    ['too many', seasonsAs({ data: Array.from({ length: SHAPE.seasons + 1 }, (_, i) => s({ id: U(i) })) }), /more than/],
    ['too large', seasonsAs(() => new Response('"' + 'x'.repeat(SHAPE.bytes) + '"')), /more than/],
  ]) await fails(run('seasons', {}, phq, ORG), re).catch(e => assert.fail(`${what}: ${e.message}`));
  let page = 0;
  await fails(makePhq({ key: KEY, time: { ...quick, totalMs: 5000 }, fetchFn: async () => json({ data: [], metadata: { hasMore: true, nextCursor: 'c' + page++ } }) }).seasons(ORG), /more than/); assert.equal(page, SHAPE.pages, 'refused, not cut');
  assert.throws(() => legacyMatches(null), PhqError); assert.throws(() => legacyMatches([]), PhqError);
  assert.throws(() => legacyMatches(answer(Array.from({ length: SHAPE.gamesOfGrade + 1 }, (_, i) => game(i)))), /more than/);
});

test('a game that can’t be read is held, never left out or half read; the others come in', () => {
  const day = (...d) => d.map((x, i) => ({ day: i + 1, dateTime: x, playingSurfaceId: 'p' })), good = '2026-10-24T02:30:00.000Z';
  const r = legacyMatches(answer([game(1), game(2, { schedule: day(good, 'soon') }), game(3, { schedule: day('0001-01-01T00:00:00Z') }), game(4, { schedule: 'x' }), game(5, { teams: 'x' }),
    game(6, { status: 'x'.repeat(51) }), game(7, { schedule: Array(32).fill(day(good)[0]) }), game(8, { schedule: [] }), game(9, { schedule: null })]));
  assert.deepEqual(r.matches.map(m => m.id), ['g1']);
  assert.deepEqual(r.held, ['g2', 'g3', 'g4', 'g5', 'g6', 'g7']);           // 8 and 9 have no date yet: not games, as before
  const long = answer([game(1)]); long.teams[0].name = 'x'.repeat(201); assert.deepEqual(legacyMatches(long).held, ['g1']);
  const place = answer([game(1)]); Object.assign(place.playingSurfaces[0], { latitude: 'x', longitude: 999 }); assert.deepEqual(legacyMatches(place).matches[0].venue.playingSurface, { name: 'Oval', latitude: null, longitude: null });
  for (const odd of [{}, { rounds: null }, { rounds: {} }, { rounds: [null] }, { rounds: [{ games: 'x' }] }, { ...answer([]), teams: 'x' }, answer([game(1, { id: 7 })]), answer([game(1, { id: 'a/b' })]), answer([game(1, { id: 'x'.repeat(101) })])])
    assert.deepEqual(legacyMatches(odd), { matches: [], unread: true }, JSON.stringify(odd).slice(0, 60));
  assert.deepEqual(legacyMatches({ rounds: [] }), { matches: [] }, 'a grade with no games yet');
  assert.equal(legacyMatches(answer([game(1, { teams: [{ id: 'h' }, { id: 'nobody' }] })])).matches[0].teams[1].displayName, 'TBC');
});

test('the same game in two grades is held: which is right can’t be told', async () => {
  const { phq } = fakePhq({ games: n => json(answer([game(n < 2 ? 'same' : n), game('x' + n)])) });
  const lists = Object.values((await run('matchesMany', all, phq, ORG)).grades);
  assert.equal(lists.flatMap(r => r.held || []).filter(id => id === 'gsame').length, 2);
  assert.ok(!lists.flatMap(r => r.matches).some(m => m.id === 'gsame')); assert.equal(lists.flatMap(r => r.matches).length, 78);
});

test('[PHQ-3 may not] one request, in order: size, who, a known action, the database, and only then a key', async () => {
  const log = [], way = (over = {}) => ({ user: async () => { log.push('user'); return 'a@x.test'; }, ask: async q => { log.push(q); return null; }, link: { creds: async () => { log.push('key'); return { org: ORG, key: KEY }; } }, client: () => { log.push('playhq'); return fakePhq().phq; }, ...over });
  const go = (body, over) => { log.length = 0; return respond(typeof body === 'string' ? body : JSON.stringify(body), way(over)); };
  assert.equal((await go({ action: 'matches', associationId: 'a', gradeId: all.gradeIds[0], turn: 'tok-12345' })).status, 200);
  assert.deepEqual(log, ['user', { aid: 'a', what: 'games', token: 'tok-12345' }, 'key', 'playhq']);
  assert.equal((await go('x'.repeat(SHAPE.body + 1))).status, 413); assert.deepEqual(log, []);
  assert.equal((await go({ action: 'seasons' }, { user: async () => '' })).status, 401); assert.deepEqual(log, []);
  for (const bad of ['{', 'null', '7', '{"action":"constructor"}', '{"action":"__proto__"}', '{"action":"https://x"}']) { assert.equal((await go(bad)).status, 400, bad); assert.deepEqual(log, ['user']); }
  // the database refuses, or gives no answer, or an answer that is not ours: nothing more is used, and its own words stay inside
  const e = await go({ action: 'seasons', associationId: 'a' }, { ask: async () => ({ message: 'PlayHQ has been asked as often as it can be today.', hint: 'playhq_limit' }) });
  assert.deepEqual(e, { status: 403, body: { error: 'PlayHQ has been asked as often as it can be today.', hint: 'playhq_limit' } }); assert.deepEqual(log, ['user']);
  const raw = await go({ action: 'seasons', associationId: 'a' }, { ask: async () => ({ message: 'function ask_playhq does not exist' }) });
  assert.equal(raw.status, 403); assert.doesNotMatch(raw.body.error, /ask_playhq/);
  await assert.rejects(go({ action: 'seasons', associationId: 'a' }, { ask: async () => { throw new Error('no network'); } }));
});

test('[SR-24] the key goes to PlayHQ only: not to where it redirects, nor in an answer, an error or the log', async () => {
  const { seen, phq } = fakePhq({ games: () => json({ message: KEY }, { status: 403 }) });
  const e = await fails(run('matches', { gradeId: all.gradeIds[0] }, phq, ORG), /key/);
  assert.ok(seen.signals.every(i => i.redirect === 'manual' && i.headers['x-api-key'] === KEY) && seen.calls.every(u => u.startsWith('https://api.playhq.com/') && !u.includes(KEY)));
  const other = Object.assign(new TypeError(`failed https://api.playhq.com?key=${KEY}`), { code: 'ECONN' });
  for (const x of [e, other]) for (const said of [JSON.stringify(failure(x)), logLine(x)]) assert.ok(!said.includes(KEY), said);
  assert.equal(logLine(other), 'TypeError ECONN');
  const saved = await respond(JSON.stringify({ action: 'linkSave', associationId: 'a', orgId: ORG, key: KEY }), { user: async () => 'a@x.test', ask: async () => null, client: () => fakePhq().phq,
    link: { save: async () => {}, status: async () => ({ linked: true, keyEnd: '9999' }) } });
  assert.equal(saved.body.linked, true); assert.ok(!JSON.stringify(saved).includes(KEY));
});
