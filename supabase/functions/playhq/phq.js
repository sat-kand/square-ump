// PlayHQ fixture service: pure logic, no Deno APIs, so Node can test it (tests/playhq.test.mjs).
//
// The browser never talks to PlayHQ and never sees the key. This turns PlayHQ's answers into the JSON
// shape the app already reads (seasons -> competitions with grades -> matches), so the app's own
// fixture code and tests are unchanged.

export class PhqError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

// How long PlayHQ is waited for. A season is about 40 calls, 8 at a time, each normally well under a second. The app itself waits
// 60 seconds for an answer (makeTimedFetch in js/store-supabase.js), so everything ends before that and the person gets the reason.
export const TIME = Object.freeze({
  tryMs: 10000,                   // one try: connecting, answering and sending all of it
  totalMs: 45000,                 // one request of the app, whatever it takes to answer
  tries: 3,                       // for one call; only reads are ever asked, so asking again is safe
  retries: 10,                    // extra tries for the whole request, so PlayHQ being down is not met with a flood
  waitMs: 400,                    // before the second try; twice that before the third
  waitMaxMs: 5000,                // PlayHQ asks us to wait longer than this: we stop instead
});
// How much an answer may hold. Far above a real association (the largest season seen has 2,548 games). Past it, or not in the
// shape expected, nothing is used: a cut answer would look like games taken off.
export const SHAPE = Object.freeze({
  bytes: 5 * 1024 * 1024, pages: 50, seasons: 500, grades: 300, rounds: 100, gamesOfGrade: 1000, games: 5000,
  days: 31, id: 100, name: 200, kind: 50, body: 64 * 1024,
});
const NOTHING = 'Nothing was changed.';
const oddAnswer = () => new PhqError(`PlayHQ sent an answer Square Ump doesn’t understand. ${NOTHING} Try again later, and report it if it keeps happening.`, 502);
const tooMuch = () => new PhqError(`PlayHQ sent more than Square Ump can take in. ${NOTHING} Report it so we can help.`, 502);
const tooSlow = () => new PhqError(`PlayHQ is taking too long to answer. ${NOTHING} Try again in a few minutes.`, 504);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = s => UUID.test(String(s || ''));

export const slug = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// ---------- PlayHQ HTTP client ----------

/** One client for one request of the app: its time and its extra tries are shared by every call it makes. signal: the app gave up. */
export function makePhq({ key, tenant = 'ca', base = 'https://api.playhq.com', fetchFn = globalThis.fetch, signal, time = TIME, now = () => Date.now() }) {
  const end = now() + time.totalMs, stop = new AbortController();
  let spare = time.retries;
  if (signal) { if (signal.aborted) stop.abort(); else signal.addEventListener('abort', () => stop.abort(), { once: true }); }
  const check = () => { if (stop.signal.aborted) throw new PhqError(`The update was stopped. ${NOTHING}`, 499); if (now() >= end) throw tooSlow(); };

  // One try. -> { status, wait (seconds PlayHQ asked for), json }
  async function once(url) {
    const ctl = new AbortController(), giveUp = () => ctl.abort();
    const timer = setTimeout(giveUp, Math.max(1, Math.min(time.tryMs, end - now())));
    stop.signal.addEventListener('abort', giveUp, { once: true });
    try {
      // A redirect is not followed: the key would go along to wherever it points.
      const work = (async () => {
        const res = await fetchFn(url, { headers: { 'x-api-key': key, 'x-phq-tenant': tenant, accept: 'application/json' }, signal: ctl.signal, redirect: 'manual' });
        if (!res.ok) { res.body?.cancel?.().catch(() => {}); return { status: res.status, wait: Number(res.headers?.get?.('retry-after')) || 0 }; }
        return { status: 200, json: await readJson(res) };
      })();
      const gone = new Promise((_, no) => ctl.signal.addEventListener('abort', () => no(new Error('no answer')), { once: true }));
      return await Promise.race([work, gone]);
    } catch (e) { throw e instanceof PhqError ? e : Object.assign(new Error('no answer'), { slow: ctl.signal.aborted }); } finally { clearTimeout(timer); stop.signal.removeEventListener('abort', giveUp); }
  }
  async function get(path, cursor) {
    const url = base + path + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : '');
    for (let n = 1; ; n++) {
      check();
      let res = null, slow = false;
      try { res = await once(url); } catch (e) { if (e instanceof PhqError) throw e; check(); slow = e.slow; }
      if (res && res.status === 200) return res.json;
      if (res && ![429, 500, 502, 503, 504].includes(res.status)) {
        if (res.status === 404) throw new PhqError('PlayHQ has nothing at that ID', 404);
        if (res.status === 401 || res.status === 403) throw new PhqError('PlayHQ did not accept the key for that request', res.status);
        throw new PhqError(`PlayHQ returned ${res.status}`, res.status);
      }
      const wait = Math.max((res && res.wait * 1000) || 0, time.waitMs * n);
      if (n >= time.tries || spare <= 0 || wait > time.waitMaxMs || now() + wait >= end) {
        if (res && res.status === 429) throw new PhqError(`PlayHQ is busy. ${NOTHING} Try again in a few minutes.`, 429);
        if (slow) throw tooSlow();
        throw new PhqError(`PlayHQ isn’t answering at the moment. ${NOTHING} Try again in a few minutes.`, (res && res.status) || 502);
      }
      spare--;
      await new Promise(go => setTimeout(go, wait));
    }
  }
  async function all(path) {                                     // follows PlayHQ's pages to the end; a list that never ends is refused, not cut
    const out = [], seen = new Set();
    let cursor;
    for (let i = 0; i < SHAPE.pages; i++) {
      const j = await get(path, cursor);
      if (!j || typeof j !== 'object' || !Array.isArray(j.data)) throw oddAnswer();
      out.push(...j.data);
      if (!j.metadata || !j.metadata.hasMore || !j.metadata.nextCursor) return out;
      cursor = String(j.metadata.nextCursor);
      if (seen.has(cursor)) throw oddAnswer();
      seen.add(cursor);
    }
    throw tooMuch();
  }
  return {
    seasons: orgId => all(`/v1/organisations/${orgId}/seasons`),
    grades: seasonId => all(`/v1/seasons/${seasonId}/grades`),
    games: gradeId => get(`/v2/grades/${gradeId}/games`),
    stop: () => stop.abort(),
  };
}

// The answer as JSON, read a piece at a time and given up once it is too large, whatever it said about its size.
async function readJson(res) {
  if (!res.body || !res.body.getReader) return res.json();
  const reader = res.body.getReader(), text = new TextDecoder();
  let out = '', size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > SHAPE.bytes) { reader.cancel().catch(() => {}); throw tooMuch(); }
    out += text.decode(value, { stream: true });
  }
  try { return JSON.parse(out + text.decode()); } catch { throw oddAnswer(); }
}

// Remember seasons and grades for a few minutes, so a Refresh is not dozens of PlayHQ calls. memo: shared by the requests that use
// the same key. Only answers are kept, never a call under way, which may be stopped by the request it belongs to.
export function cachedPhq(phq, { ttlMs = 5 * 60 * 1000, now = () => Date.now(), memo = new Map() } = {}) {
  const hold = async (k, fn) => {
    const hit = memo.get(k);
    if (hit && now() - hit.at < ttlMs) return hit.v;
    const v = await fn();
    if (memo.size > 100) memo.clear();
    memo.set(k, { at: now(), v });
    return v;
  };
  return { ...phq, seasons: id => hold('s' + id, () => phq.seasons(id)), grades: id => hold('g' + id, () => phq.grades(id)) };
}

// ---------- what PlayHQ sends is looked at before it is used ----------

const sized = (v, max) => v === undefined || v === null || ((typeof v === 'string' || typeof v === 'number') && String(v).length <= max);
/** The seasons or grades as PlayHQ lists them: each with its own id. One that is not right refuses them all, or its games would go missing. */
function listed(list, most) {
  if (!Array.isArray(list)) throw oddAnswer();
  if (list.length > most) throw tooMuch();
  if (new Set(list.map(x => x && x.id)).size !== list.length) throw oddAnswer();
  for (const x of list) if (!x || !isUuid(x.id) || !sized(x.name, SHAPE.name) || (x.competition && !sized(x.competition.name, SHAPE.name))) throw oddAnswer();
  return list;
}
const checked = phq => ({ ...phq, seasons: async id => listed(await phq.seasons(id), SHAPE.seasons), grades: async id => listed(await phq.grades(id), SHAPE.grades) });

// ---------- seasons ----------
// PlayHQ has one "season" per competition, and several can share a name (Summer 2026/27 for Senior,
// Junior and T20). The app has one season holding several competitions, so they are grouped by name.

export function groupSeasons(list) {
  const by = new Map();
  for (const s of list || []) {
    const name = String(s.name ?? '');
    const id = slug(name) || 'season';
    if (!by.has(id)) by.set(id, { id, name, current: false, start: '', members: [] });
    const g = by.get(id);
    g.members.push({ phqId: s.id, competition: s.competition || null });
    if (String(s.status || '').toUpperCase() === 'ACTIVE') g.current = true;
    if ((s.createdAt || '') > g.start) g.start = s.createdAt;
  }
  return [...by.values()].sort((a, b) => (b.current - a.current) || b.start.localeCompare(a.start));
}

export const legacySeasons = groups => ({
  seasons: groups.map(g => ({ id: g.id, name: g.name, isCurrentSeason: g.current, startDate: g.start })),
});

// Grade ids are "<PlayHQ season id>.<PlayHQ grade id>", so a later request can check the grade
// belongs to this association without being told which season it is in.
export async function legacyCompetitions(group, phq) {
  const lists = await Promise.all(group.members.map(m => phq.grades(m.phqId)));
  return {
    competitionSeasons: group.members.map((m, i) => ({
      competition: { id: (m.competition && m.competition.id) || m.phqId, name: (m.competition && m.competition.name) || group.name },
      grades: (lists[i] || []).map(g => ({ id: `${m.phqId}.${g.id}`, name: g.name })),
    })),
  };
}

// ---------- matches ----------

const TYPES = { oneday: 'One Day', twoday: 'Two Day', t20: 'T20' };
export const matchTypeOf = t => TYPES[String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '')] || String(t || '');

const STATUS = { FINAL: 'COMPLETED' };
export const statusOf = s => { const u = String(s || '').toUpperCase(); return STATUS[u] || u; };

const clocks = new Map();
// "2026-10-10T02:30:00.000Z" at a ground in Australia/Sydney -> "2026-10-10T13:30:00.0000000+11:00"
export function localStamp(iso, tz) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const fmt = zone => {                                           // made once for each zone: making one is slow, and a season has thousands of days
    if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
    return clocks.get(zone);
  };
  let f;
  try { f = fmt(tz || 'Australia/Sydney'); } catch { f = fmt('Australia/Sydney'); }
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  const off = Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
  const a = Math.abs(off);
  const sign = off < 0 ? '-' : '+';
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}.0000000${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

// PlayHQ's games for one grade (rounds -> games) -> { matches: [...] } in the app's shape.
// Byes are not games, and a game with no date yet (a final not drawn) is left out until it has one.
// held: ids of games that are there but can't be read (a broken date, a name far too long). unread: the whole grade can't be.
// The app keeps the copy it has of those, and says so: left out silently, they would look like games taken off.
export function legacyMatches(v2) {
  if (!v2 || typeof v2 !== 'object' || Array.isArray(v2)) throw oddAnswer();
  const listOr = v => (v === undefined || v === null ? [] : v);
  const teams = listOr(v2.teams), surfaces = listOr(v2.playingSurfaces);
  const whole = [teams, surfaces, v2.rounds].every(Array.isArray) && v2.rounds.every(r => r && typeof r === 'object' && Array.isArray(listOr(r.games))
    && listOr(r.games).every(g => g && typeof g.id === 'string' && /^[\w.:-]+$/.test(g.id) && g.id.length <= SHAPE.id));
  if (!whole) return { matches: [], unread: true };
  if (v2.rounds.length > SHAPE.rounds || v2.rounds.reduce((n, r) => n + listOr(r.games).length, 0) > SHAPE.gamesOfGrade) throw tooMuch();
  const teamName = new Map(teams.filter(Boolean).map(t => [t.id, t.name]));
  const surface = new Map(surfaces.filter(Boolean).map(s => [s.id, s]));
  const matches = [], held = [];
  for (const round of v2.rounds) {
    for (const g of listOr(round.games)) {
      const m = matchOf(g, round, teamName, surface);
      if (m === null) held.push(g.id); else if (m) matches.push(m);
    }
  }
  return { matches, ...(held.length ? { held } : {}) };
}
const place = (v, most) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= most ? v : null);
// -> the game, undefined for one with no date yet, or null for one that can't be read.
function matchOf(g, round, teamName, surface) {
  if (g.schedule === undefined || g.schedule === null) return undefined;
  if (!Array.isArray(g.schedule) || !(g.teams === undefined || g.teams === null || (Array.isArray(g.teams) && g.teams.every(Boolean)))) return null;
  const sched = g.schedule.filter(s => s && s.dateTime).sort((a, b) => (a.day ?? 0) - (b.day ?? 0) || String(a.dateTime).localeCompare(String(b.dateTime)));
  if (!sched.length) return undefined;
  if (sched.length > SHAPE.days) return null;
  const ps = surface.get(sched[0].playingSurfaceId) || {};
  const venue = ps.venue || {};
  const addr = venue.address || {};
  const matchSchedule = sched.map((s, i) => {
    const where = (surface.get(s.playingSurfaceId) || {}).venue || {};
    return { matchDay: i + 1, startDateTime: localStamp(s.dateTime, where.timezone || venue.timezone) };
  });
  // Every day has to be one: a two-day game with a day missing would be saved as a one-day game.
  if (matchSchedule.some(s => !s.startDateTime || s.startDateTime < '2000' || s.startDateTime >= '2100')) return null;
  const teams = (g.teams || []).map(t => ({ id: t.id, displayName: teamName.get(t.id) || 'TBC', isHome: !!t.isHomeTeam, owningOrganisation: { name: '' } }));
  const names = [round.name, round.abbreviatedName, venue.name, addr.line1, addr.suburb, ps.name, ...teams.map(t => t.displayName)];
  if (!names.every(n => sized(n, SHAPE.name)) || !sized(g.status, SHAPE.kind) || !sized(g.type, SHAPE.kind)) return null;
  return {
    id: g.id,
    status: statusOf(g.status),
    matchType: matchTypeOf(g.type),
    round: { id: round.id, name: round.name || '', shortName: round.abbreviatedName || '' },
    matchSchedule,
    venue: {
      name: venue.name || '', line1: addr.line1 || '', suburb: addr.suburb || '',
      playingSurface: { name: ps.name || '', latitude: place(ps.latitude, 90), longitude: place(ps.longitude, 180) },
    },
    teams,
  };
}

// ---------- one request ----------
// action: check | seasons | competitions | matches. orgId is the association's PlayHQ organisation.

export async function run(action, params, from, orgId) {
  const phq = checked(from);
  if (action === 'check') {
    let seasons;
    try { seasons = await phq.seasons(orgId); } catch (e) {
      if (e instanceof PhqError && e.status === 404) return { ok: false, error: 'PlayHQ has no organisation with that ID. Check it and try again.' };
      throw e;
    }
    if (!seasons.length) return { ok: false, error: 'PlayHQ knows that ID but it has no seasons yet. Check it is the association, not a club.' };
    const groups = groupSeasons(seasons);
    const assoc = seasons.find(s => s.association && s.association.name);
    return { ok: true, name: assoc ? assoc.association.name : '', seasons: groups.map(g => g.name), current: groups.filter(g => g.current).map(g => g.name) };
  }
  if (action === 'seasons') return legacySeasons(groupSeasons(await phq.seasons(orgId)));
  if (action === 'competitions') {
    const group = groupSeasons(await phq.seasons(orgId)).find(g => g.id === String(params.seasonId || ''));
    if (!group) throw new PhqError('That season is not in this association', 404);
    return legacyCompetitions(group, phq);
  }
  if (action === 'matches') {
    const [seasonId, gradeId] = String(params.gradeId || '').split('.');
    if (!isUuid(seasonId) || !isUuid(gradeId)) throw new PhqError('That grade is not valid', 400);
    const own = (await phq.seasons(orgId)).some(s => s.id === seasonId);
    if (!own) throw new PhqError('That grade is not in this association', 403);
    const grades = await phq.grades(seasonId);
    if (!grades.some(g => g.id === gradeId)) throw new PhqError('That grade is not in this association', 403);
    return legacyMatches(await phq.games(gradeId));
  }
  if (action === 'matchesMany') {                                // every grade in one request: sign-in and ownership are checked once
    const ids = [...new Set(Array.isArray(params.gradeIds) ? params.gradeIds.map(String) : [])];
    if (!ids.length || ids.length > 300) throw new PhqError('That list of grades is not valid', 400);
    const pairs = ids.map(id => id.split('.'));
    if (pairs.some(([s, g]) => !isUuid(s) || !isUuid(g))) throw new PhqError('That grade is not valid', 400);
    const owned = new Set((await phq.seasons(orgId)).map(s => s.id));
    const seasonIds = [...new Set(pairs.map(([s]) => s))];
    if (seasonIds.some(s => !owned.has(s))) throw new PhqError('That grade is not in this association', 403);
    const gradesOf = new Map(await pool(seasonIds, 6, async s => [s, new Set((await phq.grades(s)).map(g => g.id))]));
    if (pairs.some(([s, g]) => !gradesOf.get(s).has(g))) throw new PhqError('That grade is not in this association', 403);
    let total = 0;
    const lists = await pool(ids, 8, async id => {
      const r = legacyMatches(await phq.games(id.split('.')[1]));
      if ((total += r.matches.length) > SHAPE.games) throw tooMuch();
      return [id, r];
    }, phq.stop);
    // The same game in two places: which one is right can't be told, so the app keeps the copy it has.
    const times = new Map();
    for (const [, r] of lists) for (const m of r.matches) times.set(m.id, (times.get(m.id) || 0) + 1);
    for (const [, r] of lists) {
      const twice = r.matches.filter(m => times.get(m.id) > 1).map(m => m.id);
      if (twice.length) { r.matches = r.matches.filter(m => times.get(m.id) === 1); r.held = [...new Set([...(r.held || []), ...twice])]; }
    }
    return { grades: Object.fromEntries(lists) };
  }
  throw new PhqError('Unknown request', 400);
}

// Run fn over items, at most `limit` at a time; results in input order. The first failure stops the rest: none starts, and
// stop() ends the ones under way.
async function pool(items, limit, fn, stop = () => {}) {
  const out = new Array(items.length);
  let next = 0, failed = null;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && !failed) {
      const i = next++;
      try { out[i] = await fn(items[i]); } catch (e) { if (!failed) { failed = e; stop(); } }
    }
  }));
  if (failed) throw failed;
  return out;
}

// ---------- the association's own PlayHQ link ----------

// What each action needs, as ask_playhq in the database calls it (migration 0060). An action that is not here is refused.
const ASKS = { linkStatus: 'status', linkSave: 'connect', linkRemove: 'remove', check: 'look', seasons: 'look', competitions: 'look', matches: 'games', matchesMany: 'games' };

/**
 * One request of the app, from who is asking to the answer: { status, body }. index.ts hands it the ways in and out, so the tests
 * can too. In this order: the size, who (user), a known action, then ask: the database's word on permission, read-only, feature and
 * how often. Only after that is anything used that needs the service key: link (status, remove, save, creds) and client (PlayHQ).
 */
export async function respond(text, { user, ask, link, client }) {
  const no = (error, hint, status) => ({ status, body: { error, hint } });
  if (String(text || '').length > SHAPE.body) return no('Unknown request', 'playhq_unknown', 413);
  let body = null;
  try { body = JSON.parse(text || '{}'); } catch { /* refused below */ }
  const me = await user();
  if (!me) return no('Sign in first.', 'playhq_signin', 401);
  const action = body && typeof body === 'object' ? String(body.action || '') : '';
  if (!Object.hasOwn(ASKS, action)) return no('Unknown request', 'playhq_unknown', 400);
  const aid = String(body.associationId || '').slice(0, 100);
  const e = await ask({ aid, what: ASKS[action], token: body.turn ? String(body.turn).slice(0, 60) : null });
  // Its own sentence starts with a playhq_ hint; any other error is not passed on. No answer is a no.
  if (e) return /^playhq_/.test(e.hint || '') ? no(e.message, e.hint, 403) : no('PlayHQ can’t be used just now. Try again in a minute.', 'playhq_unknown', 403);

  const ok = b => ({ status: 200, body: b });
  if (action === 'linkStatus') return ok(await link.status(aid));
  if (action === 'linkRemove') { await link.remove(aid); return ok(await link.status(aid)); }
  if (action === 'linkSave') {
    const typed = cleanLink(body.orgId, body.key);
    if (typed.error) return ok({ error: typed.error });
    const test = await tryLink(client(typed.key, false), typed.org);              // nothing is saved unless PlayHQ accepts it
    if (!test.ok) return ok({ error: test.error });
    await link.save(aid, typed, me);
    return ok({ ...(await link.status(aid)), name: test.name, seasons: test.seasons });
  }
  const creds = pickCreds({ own: await link.creds(aid) });
  if (!creds) return ok({ error: 'This association isn’t connected to PlayHQ. A Full Admin can connect it in Settings › Fixtures, or upload fixtures on Allocate.' });
  return ok(await run(action, body, client(creds.key, true), creds.org));
}
/** What the app is told when respond fails. */
export const failure = e => ({ status: 200, body: { error: e instanceof PhqError ? e.message : 'The fixture service had a problem. Try again in a minute.', hint: 'playhq_failed' } });

/** What may go in the log: which error, never a key, a sign-in token, an address asked for or what PlayHQ sent. */
export const logLine = e => (e instanceof PhqError ? `PlayHQ ${e.status}: ${e.message}` : `${(e && e.name) || 'Error'} ${String((e && e.code) || '').slice(0, 20)}`.trim());

// The key and organisation to call PlayHQ with: only the association's own link (Settings › Fixtures). null without one:
// there is no shared key to fall back on.
export function pickCreds({ own, tenant = 'ca' }) {
  if (own && own.key && isUuid(own.org)) return { key: own.key, org: String(own.org).toLowerCase(), tenant };
  return null;
}

// A link typed in Settings: checked here, then tried with PlayHQ, before anything is saved.
export function cleanLink(orgId, key) {
  const org = String(orgId || '').trim().toLowerCase();
  const k = String(key || '').trim();
  if (!isUuid(org)) return { error: 'That doesn’t look like a PlayHQ organisation ID. It is 36 characters, like 1a2b3c4d-1111-2222-3333-444455556666.' };
  if (k.length < 8 || k.length > 200 || /\s/.test(k)) return { error: 'That doesn’t look like a PlayHQ API key. Copy it again from PlayHQ’s email.' };
  return { org, key: k };
}

export async function tryLink(phq, org) {
  try { return await run('check', {}, phq, org); } catch (e) {
    if (e instanceof PhqError && (e.status === 401 || e.status === 403)) return { ok: false, error: 'PlayHQ didn’t accept that API key for this organisation. Check both and try again.' };
    throw e;
  }
}
