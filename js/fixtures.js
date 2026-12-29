// Fixtures: from PlayHQ (through the app's `playhq` Edge Function), or from PlayHQ's fixture report uploaded as a file.

import { sectionKey } from './logic.js';
import { can } from './perms.js';
import { readText, realDay, tooLong } from './import-sheet.js';
import { LENGTHS } from './import-limits.js';

// The association's 'playhq' feature flag (see flags.js). Off, PlayHQ is not used for it: no connecting, no syncing.
export const playhqOn = org => !!(org && org.flags && org.flags.playhq);
// Where an association's fixtures come from: its own choice in Settings › Fixtures, else PlayHQ when its own key is connected.
// Without a key of its own, or with the feature off, PlayHQ is never used.
export const fixtureSource = org => !playhqOn(org) ? 'manual' : (org.fixtureSource || (org.playhqLinked ? 'playhq' : 'manual'));
// Whether this association's fixtures are fetched from PlayHQ (on Allocate, and when grades move in Settings).
export const syncsFromPlayhq = store => !!(store && store.playhq && store.org && fixtureSource(store.org) === 'playhq'
  && store.org.playhqLinked);
// ...and this admin may have that done now: with Allocate, in an association that is not read-only. Only so that nothing is asked for
// that would be refused: the database decides (ask_playhq, migration 0060).
export const mayFetch = S => syncsFromPlayhq(S && S.store) && can(S, 'allocate') && ['trial', 'active'].includes(S.store.org.plan);

// Live back-end: the app asks the `playhq` Edge Function (which holds the PlayHQ key and reads the
// association's organisation ID itself). The function answers in the same shape as the paths below.
// turn: the token of the update this is part of (oneAtATime), so it is not taken for a second one.
export function makePlayhqApi(store, turn) {
  const api = async function api(path) {
    const [p, qs = ''] = path.split('?');
    let m;
    if (/\/seasons$/.test(p)) return store.playhq('seasons');
    if (/\/competition-seasons$/.test(p)) return store.playhq('competitions', { seasonId: new URLSearchParams(qs).get('seasonId') });
    if ((m = /\/grades\/([^/]+)\/matches$/.exec(p))) return store.playhq('matches', { gradeId: decodeURIComponent(m[1]) });
    throw new Error('Unsupported fixture request: ' + p);
  };
  api.many = async gradeIds => (await store.playhq('matchesMany', { gradeIds, ...(turn ? { turn } : {}) })).grades || {};   // all grades in one trip
  return api;
}

// Only the live store has `playhq`. Demo mode has no fixture service: its fixtures are made up when sample data is loaded.
export function fixtureApi(store, turn) {
  if (!store || !store.playhq) throw new Error('Fixtures can only be loaded from PlayHQ once the app is set up with a database');
  return makePlayhqApi(store, turn);
}

export async function fetchSeasons(api, orgId) {
  const j = await api(`/fixturesladders/organisations/${orgId}/seasons`);
  return (j.seasons || []).map(s => ({ id: s.id, name: s.name, current: !!s.isCurrentSeason, start: s.startDate }));
}

// -> [{ id, name, grades:[{id,name}] }]
export async function fetchCompetitions(api, orgId, seasonId) {
  const j = await api(`/fixturesladders/organisations/${orgId}/competition-seasons?seasonId=${seasonId}&responseModifier=includeGrades`);
  return (j.competitionSeasons || []).map(c => ({
    id: c.competition.id,
    name: c.competition.name,
    grades: (c.grades || []).map(g => ({ id: g.id, name: g.name })),
  }));
}

export function normaliseMatch(m, grade, comp) {
  if (!m || m.matchType === 'BYE' || !Array.isArray(m.matchSchedule) || !m.matchSchedule.length) return null;
  const days = [...m.matchSchedule]
    .sort((a, b) => a.matchDay - b.matchDay)
    .map(s => ({ day: s.matchDay, date: s.startDateTime.slice(0, 10), time: s.startDateTime.slice(11, 16) }));
  const home = (m.teams || []).find(t => t.isHome) || (m.teams || [])[0];
  const away = (m.teams || []).find(t => t !== home);
  const v = m.venue || {};
  const surface = v.playingSurface && v.playingSurface.name;
  const ground = groundOf(v.name, surface);
  const team = t => ({ name: (t && t.displayName) || 'TBC', org: (t && t.owningOrganisation && t.owningOrganisation.name) || '' });
  return {
    id: m.id,
    comp: comp.name,
    compId: comp.id || '',
    grade: grade.name,
    roundName: (m.round && m.round.name) || '',
    matchType: m.matchType || '',
    status: m.status || '',
    days,
    home: team(home),
    away: team(away),
    ground,
    address: [v.line1, v.suburb].filter(Boolean).join(', '),
    lat: (v.playingSurface && v.playingSurface.latitude) ?? null,
    lng: (v.playingSurface && v.playingSurface.longitude) ?? null,
  };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

// All games for the chosen competitions whose FIRST day falls within [from, to].
// onHeld({ id } or { grade }): a game, or a whole grade, that PlayHQ has but sent in a form that can't be read (phq.js). A grade with no
// answer at all stops everything: its games would be taken for gone.
export async function loadFixtures({ api, comps, from, to, onProgress, onHeld = () => {} }) {
  const grades = comps.flatMap(c => c.grades.map(g => ({ grade: g, comp: c })));
  let done = 0;
  if (api.many && grades.length) {
    const byId = await api.many(grades.map(x => x.grade.id));
    if (!byId || grades.some(x => !Array.isArray((byId[x.grade.id] || {}).matches))) throw new Error('The answer from PlayHQ was not complete. Nothing was changed. Try again in a few minutes.');
    for (const { grade } of grades) { const r = byId[grade.id]; if (r.unread) onHeld({ grade: grade.name }); for (const id of r.held || []) onHeld({ id }); }
    onProgress && onProgress(grades.length, grades.length);
    const out = grades.flatMap(({ grade, comp }) => byId[grade.id].matches.map(m => normaliseMatch(m, grade, comp)).filter(Boolean));
    return out.filter(g => g.days[0].date >= from && g.days[0].date <= to);
  }
  const lists = await mapLimit(grades, 4, async ({ grade, comp }) => {
    const j = await api(`/scores/grades/${grade.id}/matches`);
    onProgress && onProgress(++done, grades.length);
    return (j.matches || []).map(m => normaliseMatch(m, grade, comp)).filter(Boolean);
  });
  return lists.flat().filter(g => g.days[0].date >= from && g.days[0].date <= to);
}

// ---------- fixtures uploaded as a file ------------------------------------

const real = d => (realDay(d) ? d : null);                        // 31/02/2026 is no date
export function parseDate(s) {
  const t = (s || '').trim();
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t))) return real(`${m[1]}-${m[2]}-${m[3]}`);
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(t))) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    return real(`${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  }
  return null;
}

// PlayHQ's Advanced Fixture Report (Reports › Legacy Reports › Competitions › Advanced fixture report, downloaded as CSV): one row per
// game, both days of a two-day game in one "Game Date" cell ("19/09/2026, 26/09/2026"), byes as rows with no teams.
// Games keep PlayHQ's own game ID, so an upload matches games fetched from PlayHQ earlier (and the next upload).
// Names are kept exactly as PlayHQ writes them, so they match what PlayHQ's own connection brings in.
// Every column the upload checks for, in the order the upload pop-up lists them. All are in PlayHQ's Advanced Fixture Report;
// a file without any of them is another report.
const REPORT_NEEDS = ['season', 'game id', 'game date', 'time', 'game type', 'grade', 'round', 'home team', 'away team', 'venue'];
// The columns as PlayHQ titles them, for telling the officer which ones a file is missing.
export const REPORT_COLUMNS = { season: 'Season', 'game id': 'Game ID', 'game date': 'Game Date', time: 'Time', 'game type': 'Game Type',
  grade: 'Grade', round: 'Round', 'home team': 'Home Team', 'away team': 'Away Team', venue: 'Venue' };

// Which required columns a file's header row has, which it lacks, and, for a missing one, a column of the file with
// the same words in it ("Game Start Date" for Game Date), which says it is a different PlayHQ report.
export function reportColumns(headerCells) {
  const cells = (headerCells || []).map(x => String(x || '').trim()).filter(Boolean);
  const low = cells.map(x => x.toLowerCase());
  const found = [], missing = [];
  for (const k of REPORT_NEEDS) {
    if (low.includes(k)) { found.push(REPORT_COLUMNS[k]); continue; }
    const words = k.split(' ');
    const i = low.findIndex(c => words.every(w => c.split(/[^a-z0-9]+/).includes(w)));
    missing.push({ name: REPORT_COLUMNS[k], near: i >= 0 ? cells[i] : '' });
  }
  return { found, missing };
}
const REPORT_STATUS = { FINAL: 'COMPLETED' };
export function groundOf(venue, surface) {
  return !surface ? (venue || '') : (!venue || surface.toLowerCase().startsWith(venue.toLowerCase()) ? surface : `${venue} – ${surface}`);
}
// report: its rows (readSheet with commas), or its text.
export function gamesFromReport(report) {
  const rows = Array.isArray(report) ? report : readText(report, { commas: true });
  const head = (rows[0] || []).map(x => x.trim().toLowerCase());
  const cols = reportColumns(rows[0]);
  if (cols.missing.length) {
    const e = new Error('This isn’t PlayHQ’s Advanced Fixture Report. In PlayHQ, open Reports › Legacy Reports › Competitions › Advanced fixture report and download it as a CSV.');
    e.columns = cols;                     // for the upload pop-up: which columns were found and which are missing
    throw e;
  }
  const col = k => head.indexOf(k);
  const long = tooLong(rows, [...REPORT_NEEDS, 'competition', 'game status', 'playing surface'].filter(k => col(k) >= 0).map(k => ({ i: col(k), label: rows[0][col(k)].trim(), max: LENGTHS.fixture })));
  if (long) throw new Error(long);
  const at = i => (rows.nos ? rows.nos[i + 1] : i + 2), byId = new Map();             // the row's number in the file
  const games = [], errors = [], comps = new Map();
  let season = '';
  rows.slice(1).forEach((r, i) => {
    const get = k => (col(k) >= 0 ? (r[col(k)] || '') : '');
    const home = get('home team'), away = get('away team');
    if (!home.trim() || !away.trim()) return;                     // a bye: one team, no game
    const dates = get('game date').split(',').map(parseDate).filter(Boolean);
    if (!dates.length) { errors.push(`Row ${at(i)}: the date isn’t understood ("${get('game date').trim()}")`); return; }
    const time = /^\d{1,2}:\d{2}/.test(get('time').trim()) ? get('time').trim().padStart(5, '0').slice(0, 5) : '';
    const grade = get('grade'), comp = get('competition') || 'Imported';
    const status = get('game status').trim().toUpperCase();
    season = season || get('season').trim();
    const id = get('game id').trim() || 'csv-' + simpleHash([grade, home, away, dates[0]].join('|'));
    // The same game twice: the later row is the one kept, as it always was when saving; now it is said.
    const twin = byId.get(id);
    if (twin) { errors.push(`Row ${at(twin.i)}: the same game as row ${at(i)}, which is used instead`); games.splice(games.indexOf(twin.g), 1); comps.set(twin.g.comp, comps.get(twin.g.comp) - 1); }
    comps.set(comp, (comps.get(comp) || 0) + 1);
    const g = {
      id,
      comp, grade, roundName: get('round'),
      matchType: get('game type') || (dates.length > 1 ? 'Two Day' : 'One Day'),
      status: REPORT_STATUS[status] || status,
      days: dates.map((date, n) => ({ day: n + 1, date, time })),
      home: { name: home, org: '' }, away: { name: away, org: '' },
      ground: groundOf(get('venue'), get('playing surface')),
      address: '', lat: null, lng: null,
    };
    games.push(g); byId.set(id, { g, i });
  });
  return { games, errors, season, comps: [...comps].filter(([, n]) => n).map(([name, n]) => ({ name, n })) };
}

function simpleHash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// ---------- merging a re-import into existing games -----------------------

const FIXTURE_FIELDS = ['comp', 'grade', 'roundName', 'matchType', 'status', 'days', 'home', 'away', 'ground', 'address', 'lat', 'lng'];

export function changeNotes(old, neu) {
  const notes = [];
  if (old.ground !== neu.ground) notes.push(`Ground: ${old.ground || '?'} → ${neu.ground || '?'}`);
  const od = old.days.map(d => d.date + ' ' + d.time).join(', ');
  const nd = neu.days.map(d => d.date + ' ' + d.time).join(', ');
  if (od !== nd) notes.push(`Date/time: ${od} → ${nd}`);
  if (old.home.name !== neu.home.name || old.away.name !== neu.away.name) notes.push('Teams changed');
  return notes;
}

// existing: games already stored; fresh: newly fetched. Keeps slots/alloc.
// Returns { games (to write), added, changed, removed } where removed games stay but are flagged.
// JSON with the keys sorted, so a game read back from the database (whose keys come in another order) equals the same game as fetched.
const canon = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)) ? Object.fromEntries(Object.keys(x).sort().map(key => [key, x[key]])) : x);

const GONE_NOTE = 'No longer in the fixture list';

export function mergeFixtures(existing, fresh, defaultSlots = () => 1) {
  const byId = new Map(existing.map(g => [g.id, g]));
  const seen = new Set();
  const out = [];
  let added = 0, changed = 0, removed = 0;
  for (const f of fresh) {
    seen.add(f.id);
    const old = byId.get(f.id);
    if (!old) {
      out.push({ ...f, slots: f.slots ?? defaultSlots(f), alloc: f.alloc || {} });   // a game added manually that this replaces passes its own on
      added++;
      continue;
    }
    const notes = changeNotes(old, f);
    const merged = { ...old };
    for (const k of FIXTURE_FIELDS) merged[k] = f[k];
    if (old.removed) merged.removed = false;                  // (a game that was never removed reads back as null, not false)
    if (old.changeNote === GONE_NOTE) merged.changeNote = '';  // it is in the list again: the warning no longer applies
    if (notes.length) { merged.changeNote = notes.join('; '); changed++; }
    if (canon(merged) !== canon(old)) out.push(merged);
  }
  for (const old of existing) {
    if (!seen.has(old.id) && !old.removed && !old.manual) {
      out.push({ ...old, removed: true, changeNote: GONE_NOTE });
      removed++;
    }
  }
  return { games: out, added, changed, removed };
}

export function sectionsOf(games) {
  const map = new Map();
  for (const g of games) {
    const k = sectionKey(g);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(g);
  }
  return map;
}
