// What happens in the app, for the platform owner: faults, failed saves, screens and steps (docs/TELEMETRY.md). The only file that knows
// this exists apart from the few lines that call it, and it does not know where records go: the app gives it `send`.
// - Never in the way: nothing here is waited for, and nothing here throws into the app.
// - Never what anyone typed, a name, an address or an error's text: a record is built from the fields below, and the database keeps only
//   what is on its own lists (0071_telemetry.sql).
// - Each part works only when its switch is on. Until that is known nothing leaves the device.
import { kindOf, isRaw } from './errors.js';
import { thisDevice } from './device.js';

export const SCHEMA = 1;
const HOLD = 50, BATCH = 25, WAIT = 5 * 60000, SOON = 3000, IDLE = 30 * 60000, FAULTS = 10, TRAIL = 30;
const VISIT = 'su-visit', EARLY = 'su-early';                // sessionStorage: this tab's visit; what went wrong before anyone was signed in

const SCREENS = [[/^\/$/, 'home'], [/^\/signin/, 'sign_in'], [/^\/allocate$/, 'allocate'], [/^\/(allocate\/)?past$/, 'past_allocations'], [/^\/round\/[^/]+\/availability/, 'round_availability'], [/^\/round\/[^/]+\/report/, 'round_report'],
  [/^\/round\//, 'board'], [/^\/availability/, 'availabilities'], [/^\/reports/, 'match_reports'], [/^\/report\//, 'match_report'], [/^\/members/, 'members'], [/^\/member\//, 'member'], [/^\/meetings/, 'meetings'],
  [/^\/meeting\/[^/]+\/sheet/, 'check_in_sheet'], [/^\/meeting\//, 'meeting'], [/^\/checkin/, 'check_in'], [/^\/settings/, 'settings'], [/^\/appointments/, 'my_appointments'], [/^\/my/, 'my_availability'], [/^\/stats/, 'my_statistics'],
  [/^\/profile\/edit/, 'edit_profile'], [/^\/profile/, 'my_profile'], [/^\/association\/[^/]+\/./, 'past_meeting'], [/^\/association\//, 'association'], [/^\/(associations|join)/, 'join'], [/^\/more/, 'more'], [/^\/feedback/, 'feedback'], [/^\/(terms|privacy)/, 'legal']];
/** The screen's name for an address: never the address, which can hold a meeting's code or someone's id. */
export const screenOf = path => (SCREENS.find(([re]) => re.test(path)) || [0, 'other'])[1];

/** How something ended, in one word. */
export function resultOf(e) {
  if (!e) return 'ok';
  if (e.quiet) return 'stopped';
  return { permission: 'refused', app: 'refused', signin: 'refused', validation: 'invalid', nothing: 'nothing', network: 'network', unknown: 'unknown' }[kindOf(e)] || 'failed';
}
/** A fault of the app or the database, or an ordinary answer (a refusal in our own words, a missing field, no signal)? */
export const isFault = e => { const k = kindOf(e); return k === 'unexpected' || (k === 'permission' && isRaw(e)); };

const PLUMBING = /^(errors|telemetry|vendor-\w+)\.js$/, INNER = /^(fail|ok|reach|one|all|mk)$/;
/** Our own files, functions and lines from an error, innermost first. Nothing else of a stack: other lines hold addresses, the first the message. */
export function framesOf(e) {
  const out = [];
  for (const line of String((e && e.stack) || '').split('\n').slice(0, 40)) {
    const m = /\/js\/([\w-]+\.js)(?:\?[^:\s)]*)?:(\d{1,7}):(\d{1,7})/.exec(line); if (!m || PLUMBING.test(m[1])) continue;
    const fn = (/^\s*at (?:async |new )*([\w.$<>]+)/.exec(line) || /^([\w.$<>/]+)@/.exec(line) || [])[1] || '';
    if (INNER.test(fn.split('.').pop())) continue;
    out.push({ file: m[1], at: `${m[1]}:${m[2]}:${m[3]}`, fn: fn.replace(/[^\w.$<>]/g, '').slice(0, 60) });
    if (out.length === 8) break;
  }
  return out;
}

export function createTelemetry({ now = () => Date.now(), uuid = () => crypto.randomUUID(), ss = typeof sessionStorage === 'undefined' ? null : sessionStorage, later = (f, ms) => setTimeout(f, ms),
  device = () => thisDevice(false), build = {}, path = () => location.pathname, online = () => navigator.onLine } = {}) {
  let send = null, on = { errors: false, usage: false, diagnostics: false }, known = false;
  let me = '', aid = null, epoch = 0, visit = null, lost = 0, busy = false, strikes = 0, due = 0, turn = 0, retry = null;
  let queue = [], trail = [], seen = new WeakSet(), faults = new Map(), begun = new Set(), shown = '';
  const safe = fn => (...a) => { try { return fn(...a); } catch { return undefined; } };      // whatever goes wrong in here stays in here
  // No storage (private mode): this page only.
  const readVisit = safe(() => JSON.parse(ss.getItem(VISIT))), keepVisit = safe(v => (v ? ss.setItem(VISIT, JSON.stringify(v)) : ss.removeItem(VISIT)));
  const readEarly = safe(() => JSON.parse(ss.getItem(EARLY))), keepEarly = safe(v => (v ? ss.setItem(EARLY, JSON.stringify(v)) : ss.removeItem(EARLY)));
  const screen = () => screenOf(path());

  // One visit: this tab, until 30 minutes go by without anything. A reload goes on with it.
  function currentVisit() {
    const t = now(); if (!visit) { const v = readVisit(); if (v && v.id && t - v.at < IDLE) visit = v; }
    const fresh = !visit || t - visit.at >= IDLE;
    if (fresh) visit = { id: uuid(), at: t };
    if (fresh || t - visit.at > 60000) { visit.at = t; keepVisit(visit); }
    return fresh;
  }
  function note(entry) { const z = trail[trail.length - 1]; if (z && entry.result === 'ok' && z.result === 'ok' && z.name === entry.name) trail.pop();      // a hundred rows of one import are one line
    trail.push({ at: now(), ...entry }); if (trail.length > TRAIL) trail.shift(); }
  function add(item) {
    if (!known && !me) { const e = readEarly() || []; if (e.length < 5 && (item.fault || item.name === 'operation_failed')) keepEarly([...e, item]); return; }
    if (!(item.fault ? on.errors : on.usage || (on.errors && item.name === 'operation_failed'))) return;
    if (queue.length >= HOLD) { const i = queue.findIndex(x => !x.fault); queue.splice(i < 0 ? 0 : i, 1); lost++; }      // a fault is kept before a screen
    queue.push({ id: uuid(), at: now(), aid: item.aid === undefined ? aid : item.aid, screen: screen(), ...item });
    if (queue.length >= BATCH) flush(); else sendIn(item.fault ? SOON : WAIT);
  }
  // Putting the app away sends what is waiting, so screens and steps are in no hurry. A fault is, and does not wait for a slower turn already set.
  function sendIn(ms) { const t = now() + ms; if (due && due <= t) return; due = t; const mine = ++turn; later(() => { if (mine === turn) { due = 0; flush(); } }, ms); }
  // Everything waiting, in one request. Not answered: once more with the next one, under the same ids, then let go. Three in a row: no more this visit.
  function flush() {
    if (busy || !send || !me || strikes >= 3 || !online() || !(retry || queue.length)) return null;
    const who = me, batch = retry || queue.splice(0, HOLD), again = !!retry; retry = null; busy = true; due = 0; turn++; currentVisit();
    const items = batch.map(({ at, key, ...x }) => { const f = key && faults.get(key); if (f) { x.times = Math.min(1000, f.unsent || 1); f.unsent = Math.max(0, f.unsent - x.times); } return { ...x, ago: Math.min(600, Math.round((now() - at) / 1000)) }; });
    const dropped = lost; lost = 0;
    return Promise.resolve().then(() => send({ id: visit.id, schema: SCHEMA, dropped, ...build, ...device() }, items)).then(r => { strikes = 0; if (r && who === me) switches({ ...on, ...r }); },
      () => { strikes++; if (!again && who === me) retry = batch; else lost += batch.length; }).then(() => { busy = false; if (queue.length) sendIn(queue.some(x => x.fault) ? SOON : WAIT); });
  }
  function switches(next) { on = { errors: !!next.errors, usage: !!next.usage, diagnostics: !!next.diagnostics }; known = true; queue = queue.filter(x => (x.fault ? on.errors : on.usage || x.name === 'operation_failed' && on.errors)); }
  function forget() { epoch++; trail = []; begun.clear(); shown = ''; }

  // A fault is sent once; the same one again only counts (10 different ones a visit).
  function fault(e, how = 'caught', { op, opId } = {}) {
    if (e && typeof e === 'object') { if (seen.has(e)) return; seen.add(e); }
    if (how !== 'start' && !(e instanceof Error)) return;                       // a script of the browser's own, or a word thrown: nothing to go by
    if (!isFault(e) && how !== 'start') return;
    const own = framesOf(e); if (!own.length && ['uncaught', 'rejection'].includes(how)) return;      // an extension, not us
    const word = (x, re) => (re.test(String(x || '')) ? String(x) : undefined);
    const rec = { fault: how, severity: kindOf(e) === 'permission' ? 'warning' : 'error', error: word(e.name, /^[A-Za-z]{2,40}$/), code: word(e.code, /^[A-Za-z0-9_]{2,20}$/), op: op || e.op, opId: opId || e.opId, place: own[0] && `${own[0].file}${own[0].fn && ':' + own[0].fn}` };
    note({ what: 'fault', name: rec.error || 'Error', code: rec.code, place: rec.place, op: rec.opId });
    const key = [rec.error, rec.code, rec.op, rec.place].join('|'), had = faults.get(key);
    if (had) { had.unsent++; had.times++; if (!queue.some(x => x.key === key) && (had.times === 2 || had.times % 100 === 0)) add({ ...rec, key, stack: undefined }); return; }
    if (faults.size >= FAULTS) { lost++; return; }
    faults.set(key, { unsent: 1, times: 1 });
    add({ ...rec, key, stack: own.map(f => f.at + (f.fn && ' ' + f.fn)).join('\n').slice(0, 1200) || undefined });
  }
  const step = (name, { aid: at, op, opId, ms } = {}) => {
    note({ what: 'step', name, op: opId }); add({ name, ...(at !== undefined && { aid: at }), op, opId, ms });
    begun.clear(); return on.usage;
  };

  return {
    /** Where records go: send(visit, items) answers with the switches. */
    connect: safe(fn => { send = fn; }),
    /** Who is signed in ('' for nobody), and the switches the database gave them. Anyone else's trail and records are gone. */
    person: safe((who, sw) => {
      if ((who || '') !== me) { forget(); queue = []; retry = null; faults = new Map(); if (me) { visit = null; keepVisit(null); } }
      me = who || ''; known = false; if (me) switches(sw || {});
      if (!me) return;
      const early = readEarly(); keepEarly(null); for (const x of early || []) add({ ...x, aid: null });
    }),
    /** The association on screen. A report about one never carries what was done in another. */
    place: safe(id => { if ((id || null) === aid) return; aid = id || null; forget(); }),
    /** The app is there, or back after half an hour. */
    opened: safe(ms => { currentVisit(); note({ what: 'step', name: 'app_open' }); add({ name: 'app_open', ms }); return on.usage; }),
    back: safe(() => { if (me && currentVisit()) { shown = ''; add({ name: 'app_open' }); } }),
    /** A screen the person went to. Drawn again, or brought up to date, it is still the same visit to it. */
    screen: safe((where, ms) => { if (where === shown) return; shown = where; const name = screenOf(where); note({ what: 'screen', name, ms }); add({ name: 'screen_viewed', screen: name, ms }); }),
    /** Something was done. Tells whether it is kept here (if not, the store counts it the old way). */
    step: safe(step),
    /** The first touch of something that ends in a save: once, until it is done or they go elsewhere. */
    begin: safe((name, at) => { const k = name + '|' + path(); if (begun.has(k)) return; begun.add(k); note({ what: 'step', name }); add({ name, ...(at !== undefined && { aid: at }) }); }),
    /** A save the person asked for, as it starts. The answer says how it ended: only what did not work is sent. */
    save: safe((op, opId, at) => { const t = now(), mine = epoch; return safe(e => { const ms = Math.min(600000, now() - t), result = resultOf(e), code = e && /^[A-Za-z0-9_]{2,20}$/.test(e.code || '') ? e.code : undefined;
      if (mine === epoch) note({ what: 'save', name: op, result, ms, op: opId, code });        // begun in another association: not in this one's trail
      if (e && result !== 'stopped') { add({ name: 'operation_failed', op, opId, result, ms, ...(at !== undefined && { aid: at }) }); fault(e, 'save', { op, opId }); } }); }),
    fault: safe(fault),
    flush: safe(flush),
    /** For a bug report: what happened just before, without anything typed. */
    diagnostics: safe(() => ({ v: SCHEMA, ...build, screen: screen(), online: online(), ...device(), trail: trail.map(({ at, ...x }) => ({ ago: Math.round((now() - at) / 1000), ...x })) })),
    offers: () => on.diagnostics,
    /** Is anything kept, so that a save is worth a number of its own? */
    recording: () => !!me && (on.errors || on.usage || on.diagnostics),
    visitId: () => (visit ? visit.id : null),
  };
}

const root = typeof document === 'undefined' ? null : document.documentElement;
const STAMP = '__BUILD__';                                    // the commit, put here by scripts/build.mjs
export const BUILD = { env: (root && root.dataset.env) || 'production', version: /^[0-9a-f]{7}$/.test(STAMP) ? STAMP : undefined };
export const telemetry = createTelemetry({ build: BUILD });

/** Faults nobody caught, and those a page caught and only wrote to the console. Once, when the app starts. */
export function watchFaults(t = telemetry, w = window) {
  w.addEventListener('error', e => { if (e.error) t.fault(e.error, 'uncaught'); });
  w.addEventListener('unhandledrejection', e => t.fault(e.reason, 'rejection'));
  for (const k of ['error', 'warn']) { const was = w.console[k]; w.console[k] = (...a) => { was.apply(w.console, a); const e = a.find(x => x instanceof Error); if (e) t.fault(e, 'caught'); }; }
  w.document.addEventListener('visibilitychange', () => (w.document.visibilityState === 'hidden' ? t.flush() : t.back()));
  w.addEventListener('appinstalled', () => t.step('app_installed'));
}
