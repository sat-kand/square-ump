// Live back-end: Supabase Auth + Postgres. Same interface as store-demo.js, so the app code is identical.
// Every association's data is kept apart by row-level security (supabase/migrations/0002_rls.sql);
// nothing here relies on the browser being honest.
// Loaded lazily from a CDN so demo mode needs no network at all.

import { cleanReport } from './reports.js';
import { dataError, kindOf, nothingSaved, NO_ANSWER } from './errors.js';
import { mergeFlags } from './flags.js';
import { merge3 } from './merge.js';
import { changeGames, changeRecord, BUSY } from './safe-save.js';
import { SUPABASE_SDK } from './config.js';
import { captchaToken } from './captcha.js';
import './saved-answer.js';
import { sharedLogin } from './shared-login.js';
import { serverThere } from './device.js';
import { fixtureList } from './rounds.js';
import { LOGO_BUCKET } from './org-logo.js';
import {
  orgToRow, rowToOrg, personRow, membershipRow, rowToUmpire, roundToRow, rowToRound,
  gameToItem, itemToGame, withdrawalToRow, rowToWithdrawal, rowToMembershipLine, rowToAvailability, rowToStanding, rowToYear,
} from './supabase-map.js';
import { newPid, hasLapsed } from './logic.js';

const PAGE = 1000;
// A match report row (migration 0011) as the app reads it.
const rowToReport = r => ({ ...cleanReport(r.data || {}), gameId: r.game_id, pid: r.pid, email: r.email, roundId: r.round_id || '', date: r.game_date || '', submittedAt: r.submitted_at, updatedAt: r.updated_at });
const rowToReopen = r => ({ gameId: r.game_id, pid: r.pid, until: r.until });
const reportRow = (aid, r) => { const { gameId, pid, email, roundId, date, submittedAt, updatedAt, ...data } = r; return { association_id: aid, game_id: gameId, pid: String(pid), email: String(email).toLowerCase(), round_id: roundId || null, game_date: date || null, data, submitted_at: submittedAt || new Date().toISOString(), updated_at: new Date().toISOString() }; };                                              // PostgREST returns at most 1000 rows a call

// Meetings (migration 0018) as the app reads them.
const rowToMeeting = r => r && ({ id: r.id, title: r.title, date: r.meeting_date, start: String(r.start_time || '').slice(0, 5),
  mode: r.mode, venue: r.venue || '', link: [].concat(r.meeting_links || [])[0]?.link || r.link || '', audience: r.audience, agenda: r.agenda || '', askReply: !!r.ask_reply, createdBy: r.created_by || '' });
const meetingRow = (aid, m) => ({ association_id: aid, title: String(m.title).trim(), meeting_date: m.date, start_time: m.start, mode: m.mode,
  venue: m.mode === 'online' ? null : (String(m.venue || '').trim() || null), link: m.mode === 'in_person' ? null : (String(m.link || '').trim() || null),
  audience: m.audience === 'bearers' ? 'bearers' : 'all', agenda: String(m.agenda || '').trim() || null, ask_reply: !!m.askReply });
const rowToAttendance = r => ({ meetingId: r.meeting_id, email: r.email, reply: r.reply || '', attended: r.attended || '', officerStatus: r.officer_status || '' });
// From the first of a month, over a year back: the same question all month, so what the phone saved yesterday answers it today without a signal.
const yearAgo = () => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth() - 13, 1)).toISOString().slice(0, 10); };
// Usage counts (migration 0015): one small row per key action, sent in the background. It never waits, never throws and
// never carries a name or an email: a missing table or a lost connection simply means one count is not kept.
const deviceKind = () => (typeof matchMedia !== 'function' ? 'desktop' : matchMedia('(display-mode: standalone)').matches ? 'app' : matchMedia('(max-width: 640px)').matches ? 'phone' : 'desktop');

const LINK_MESSAGE = 'This sign-in link cannot be used. It may have been used already, be more than an hour old, or have been opened in a different browser from the one you asked for it in. Get a new link below and open it in this same browser.';

// watch: who is told how saves end and what goes wrong (js/telemetry.js). Without one, nobody is.
// A window that has been open a while still shows what it loaded. What it left alone is never written back over what is
// stored now; only what was changed is. A list is one value; settings made of named parts (contact, membership...) are
// compared part by part.
const isParts = v => !!v && typeof v === 'object' && !Array.isArray(v);
const sameValue = (a, b) => a === b || (!!a && !!b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)
  && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => k in b && sameValue(a[k], b[k])));
function changedOnly(stored, mine, loaded) {
  if (stored === undefined || loaded === undefined) return mine;
  if (sameValue(mine, loaded)) return stored;
  if (![stored, mine, loaded].every(isParts)) return mine;
  const out = { ...stored };
  for (const k of new Set([...Object.keys(loaded), ...Object.keys(mine)])) {
    const v = changedOnly(stored[k], mine[k], loaded[k]);
    if (v === undefined) delete out[k]; else out[k] = v;
  }
  return out;
}

// saved: { id, email }: this person's saved copy only, without a signal (savedFetch).
export async function createSupabaseStore(cfg, { createClient, watch = null, saved = null } = {}) {
  createClient ||= (await import(SUPABASE_SDK)).createClient;
  // The auth library's default lock is shared by every tab (navigator.locks). On phones a tab that is closed or asleep
  // mid-refresh can hold it for good, and every later call in every tab then waits forever ("Starting..." never ends).
  // A lock within this tab only is enough: it still stops two calls in this tab refreshing the session at once.
  let chain = Promise.resolve();
  const tabLock = (_name, _timeout, fn) => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };
  const shared = makeSharedFetch(saved ? savedFetch(saved.id) : makeTimedFetch());
  // Answers that came from the saved copy say when it was saved: how old what is on screen can be, and that it is not a fresh read.
  const kept = { last: 0 };
  const noting = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (/\/auth\/v1\/token/.test(url)) return renewing(input, init);
    // The sign-in has run out and can't be renewed just now: the library would ask as a visitor, and "nothing for you" would look like an answer.
    if (me && !saved && /\/rest\/v1\//.test(url) && new Headers((init && init.headers) || {}).get('authorization') === `Bearer ${cfg.anonKey}` && store.storedSession()) throw new TypeError('Failed to fetch');
    const res = await shared(input, init);
    const at = Number(res.headers && res.headers.get('x-su-saved'));
    if (at) { kept.last = Date.now(); if (store.onSaved) store.onSaved(at); }
    else if (res.ok && kept.last && init && /^(POST|PATCH|DELETE)$/.test(init.method || '') && isChange(url)) serverThere();      // it takes changes: what is read next is asked of it, not of the saved copy
    return res;
  };
  // Renewing the sign-in. No signal, no answer after 5 seconds, or a server that can't for now: the saved copy opens meanwhile (onNoSignal), and the
  // library goes on trying. What is no refusal is never handed on as one, or the library would sign the person out (540, 429).
  const renewing = async (input, init) => {
    const say = why => store.onNoSignal && store.onNoSignal(why), t = setTimeout(() => say('server'), 5000);
    try {
      const res = await shared(input, init); if (res.status < 500 && res.status !== 429) return res;
      say('server'); return /refresh_token/.test(typeof input === 'string' ? input : input.url) ? new Response(await res.text(), { status: 503, headers: { 'content-type': 'application/json' } }) : res;
    } catch (e) { say(/TimeoutError/.test(e && e.name) ? 'server' : 'offline'); throw e; } finally { clearTimeout(t); }
  };
  const login = typeof location === 'undefined' ? null : sharedLogin();          // one sign-in for the main address and the associations' own
  const client = createClient(cfg.url, cfg.anonKey, { auth: saved ? { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } : { ...(login ? { storage: login } : {}), flowType: 'pkce', detectSessionInUrl: false, persistSession: true, lock: tabLock },
    global: { fetch: (i, init) => (/\/rpc\/log_usage$/.test(typeof i === 'string' ? i : i.url) ? quietFetch(i, init) : noting(i, init)) } });
  let org = null;                                               // the association in use
  let me = saved ? saved.email : '';
  let savingOrg = Promise.resolve();                            // the settings saves under way (saveOrg)
  let boot = null;                                              // the start-up answer (startContext)
  let permsReady;                                               // false: a database without permissions (migration 0013)
  if (!saved) client.auth.onAuthStateChange((_e, s) => { me = ((s && s.user && s.user.email) || '').toLowerCase(); });

  // Everything that asks the database, for one client: the plain one, or one that puts a save's own number on each of its changes (forOp).
  // Each save has its own, so two at once can never take each other's number. What is above is shared by all of them.
  const build = (sb, op) => {
  // Asked a moment later, so a save that failed is told as that save first (withReadCache), not as an answer nobody can place.
  const where = () => (watch && watch.here ? watch.here() : undefined);
  const fail = ({ error }, at = where()) => { if (!error) return; const e = Object.assign(dataError(error), op && { opId: op }); if (watch) setTimeout(() => watch.fault(e, 'read', at && { at }), 50); throw e; };
  const A = () => { if (!org) throw new Error('No association selected'); return org.id; };
  const ok = async q => { const at = where(), r = await q; fail(r, at); return r.data; };      // where it was asked: they may be elsewhere by the time it fails
  // A change or a removal that has to reach a row. Row-level security does not refuse one it hides: it finds nothing, and the answer
  // looks like a success. So the database is asked how many rows it was (in the same answer, no second request). An unchanged value
  // still counts its row. None: it is gone, or this person may not any more, and that is said, never "saved".
  const reach = async (q, words = 'This was not saved. It may have been removed meanwhile, or your access has changed. Reload the page and look.') => {
    const at = where(), r = await q; fail(r, at);
    if (typeof r.count !== 'number') throw dataError({ message: NO_ANSWER });
    if (!r.count) throw nothingSaved(words);
  };
  const COUNT = { count: 'exact' }, CLOSED = 'Editing was not closed. It may be closed already, or your access has changed. Reload the page and look.',
    GONE = 'Nothing was removed. It may be gone already, or your access has changed. Reload the page and look.';
  // Counted by the telemetry when that is switched on, else the old way (a row of `events`): never both.
  const track = (name, association_id) => { if (watch && watch.step(name, { aid: association_id || null, opId: op })) return; try { Promise.resolve(sb.from('events').insert({ name, association_id: association_id || null, device: deviceKind() })).catch(() => {}); } catch { /* not counted */ } };
  // Every row of a query, a page at a time. `make` builds a fresh query each call.
  const all = async make => {
    const out = [];
    for (let from = 0; ; from += PAGE) {
      const rows = await ok(make().range(from, from + PAGE - 1));
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  };
  const one = async q => (await ok(q.limit(1)))[0] || null;

  // The same question about several associations, asked in the same moment (My appointments), goes as one request and is taken apart again by
  // association. Row-level security decides on every row as before, and each asker gets only the rows of the association it asked about. When
  // the one request fails, or has no answer after TOGETHER_MS, each is asked again alone, so that one in trouble never takes the others with it. ask(ids, args) gives the rows.
  // several: this person reads other associations too. Theirs come some milliseconds apart (each unpacks its own copy of an answer), so they are waited for.
  const waiting = new Map(), TOGETHER_MS = 4000; let several = false;
  const together = (name, aid, arg, ask, idOf = r => r.association_id) => {
    let w = waiting.get(name);
    if (!w || w.of.has(aid)) {                                    // (asked twice about one association: that is a question of its own)
      const mine = w = { of: new Map() };
      waiting.set(name, mine);
      mine.rows = new Promise(r => setTimeout(r, several ? 8 : 0)).then(() => { if (waiting.get(name) === mine) waiting.delete(name); const ids = [...mine.of.keys()].sort(), all = ask(ids, ids.map(x => mine.of.get(x))); if (ids.length < 2) return all;
        let t; return Promise.race([all, new Promise((_, no) => { t = setTimeout(() => no(new Error('No answer yet')), TOGETHER_MS); })]).finally(() => clearTimeout(t)); });
    }
    w.of.set(aid, arg);
    return w.rows.then(rows => rows.filter(r => idOf(r) === aid), e => { if (w.of.size < 2) throw e; return ask([aid], [arg]); });
  };
  const uniq = list => [...new Set(list)].sort();
  // Games with their days and appointments. Nothing reads every game of an association with everyone on them: that is
  // thousands of rows. Ask for a round's (or some rounds'), one person's, or only the games that have an umpire.
  const FIXTURE = '*, game_days(*)';
  const GAME = `${FIXTURE}, game_notes(*)`;         // the notes come back empty for anyone but an admin
  const MEETING = '*, meeting_links(link)';                    // the online link itself is for Meetings admins; others get only that there is one
  const MEMBER = '*, join_answers, people:member_card(*)';                    // the person's details, as much of them as the one asking may see (migration 0033)
  const inBatches = async (ids, read) => {                      // a long list in one request is too long for the address
    const batches = [];
    for (let i = 0; i < ids.length; i += 80) batches.push(ids.slice(i, i + 80));
    return (await Promise.all(batches.map(read))).flat();
  };
  const apptsOf = (aid, ids) => inBatches(ids, b => all(() => sb.from('appointments').select('*').eq('association_id', aid).in('game_id', b)));
  const gamesOf = async (aid, rid) => {
    const q = () => sb.from('games').select(GAME).eq('association_id', aid).order('id');
    const gs = await all(() => (Array.isArray(rid) ? q().in('round_id', rid) : q().eq('round_id', rid)));
    return assemble(gs, await apptsOf(aid, gs.map(g => g.id)));
  };
  const assemble = (gs, appts) => {
    const by = new Map();
    for (const a of appts) (by.get(a.game_id) || by.set(a.game_id, []).get(a.game_id)).push(a);
    const out = gs.map(g => itemToGame(g, g.game_days, by.get(g.id) || []));
    out.roundOf = new Map(gs.map(g => [g.id, g.round_id]));
    return out;
  };
  const gameRows = (aid, ids) => inBatches(ids, b => all(() => sb.from('games').select(GAME).eq('association_id', aid).in('id', b).order('id')));
  const gamesWithIds = async (aid, ids) => byRound(assemble(...await Promise.all([gameRows(aid, ids), apptsOf(aid, ids)])));
  // The games one person is appointed to (with everyone on them), and any others asked for by id.
  const gamesOfPerson = async (aid, pid, also = []) => {
    const mine = (await together('person', aid, pid, (ids, pids) => all(() => { const q = sb.from('appointments'); return ids.length === 1 ? q.select('game_id, association_id, pid').eq('association_id', ids[0]).eq('pid', pids[0]).order('game_id')
      : q.select('game_id, association_id, pid').in('association_id', ids).in('pid', uniq(pids.map(String))).order('association_id').order('game_id'); }))).filter(a => String(a.pid) === String(pid));
    const want = [...new Set([...also, ...mine.map(a => a.game_id)])], only = new Set(want);
    if (!want.length) return new Map();
    // One game can be in two associations' fixtures, so an answer counts only for the one that asked for it.
    const some = (name, key, table, cols) => together(name, aid, want, (ids, lists) => inBatches(uniq(lists.flat()), b => all(() => sb.from(table).select(cols).in('association_id', ids).in(key, b).order('association_id').order(key)))).then(rows => rows.filter(r => only.has(r[key])));
    return byRound(assemble(...await Promise.all([some('games', 'id', 'games', GAME), some('appointments', 'game_id', 'appointments', '*')])));
  };
  // The games with a day between two dates, with all their days and everyone on them (match reports, a week at a time).
  const gamesBetween = async (aid, from, to) => {
    const gs = await all(() => sb.from('games').select(`${GAME}, in_days:game_days!inner(game_id)`).eq('association_id', aid).gte('in_days.date', from).lte('in_days.date', to).order('id'));
    return byRound(assemble(gs, await apptsOf(aid, gs.map(g => g.id))));
  };
  const byRound = games => {
    const by = new Map();
    for (const g of games) { const k = games.roundOf.get(g.id); (by.get(k) || by.set(k, []).get(k)).push(g); }
    return by;
  };
  // How many were saved: a game now in another week but kept in its locked round is left out. That is a refusal the admin must see,
  // unless the caller deals with it itself (some: an update of the fixtures).
  // keep: ids of games already in the round whose umpires are left as they are (an update of the fixtures).
  const saveItems = async (aid, rid, games, { keep = null, some = false } = {}) => {
    let n = 0;
    for (let i = 0; i < games.length; i += 100) n += await ok(sb.rpc('save_games', { aid, rid, items: games.slice(i, i + 100).map(g => gameToItem(g, !!keep && keep.has(g.id))) }));
    if (n < games.length && !some) throw nothingSaved(leftOut(games.length, n), n);
    return n;
  };
  const leftOut = (of, n) => (of === 1 ? 'This game was not saved. It is in a locked round now. Reload the page.' : `${of - n} of ${of} games were not saved. They are in a locked round now. Reload the page.`);

  // A round's games with a mark of what each looks like, and a save that is made only while they still do (js/safe-save.js, migration 0081).
  // The marks are read before who is on the games: if that changes in between, the mark is the older one and the save is not made.
  // What is read to save on top of has to come from the server: a saved copy is only ever looked at.
  const fromServer = async ask => { const asked = Date.now(), r = await ask(); if (kept.last >= asked) throw dataError({ message: 'Failed to fetch' }); return r; };
  const gamesToSave = (aid, rid) => fromServer(async () => {
    const gs = await all(() => sb.from('games').select(`${GAME}, game_mark`).eq('association_id', aid).eq('round_id', rid).order('id'));
    return { games: assemble(gs, await apptsOf(aid, gs.map(g => g.id))), marks: new Map(gs.map(g => [g.id, g.game_mark])) };
  });
  const saveSeen = async (aid, rid, games, marks) => {
    const r = await ok(sb.rpc('save_games_seen', { aid, rid, items: games.map(g => ({ ...gameToItem(g), seen: marks.get(g.id) || '' })) }));
    if (!r || r.changed) return false;
    if (r.saved < games.length) throw nothingSaved(leftOut(games.length, r.saved), r.saved);
    return true;
  };

  // Start-up in one request (migration 0014): the memberships, officer roles, associations and features of the person signing in,
  // kept for the few seconds start-up takes and then dropped, so every later read goes to the database as before. If the
  // function is not there yet (or fails) start-up simply asks the old way.
  // From the saved copy (no signal), it stays: nothing newer can be asked.
  const live = email => (boot && boot.email === email && (boot.saved || Date.now() - boot.at < 15000) ? boot.d : null);
  const flagsFrom = (d, aid) => mergeFlags(d.defaults, d.flags.filter(f => f.association_id === aid));

  const view = id => ({                                         // a member's own view of one association
    async getUmpire(email) {
      const d = live(email);
      if (d) return rowToUmpire(d.memberships.find(m => m.association_id === id) || null);
      return rowToUmpire(await one(sb.from('memberships').select(MEMBER).eq('association_id', id).eq('email', email)));
    },
    async saveUmpire(u) { await saveUmpire(id, u); },
    async getSeason() { return seasonOf(id); },
    async getOrg() { const o = rowToOrg(await ownOrg(id)); if (o) o.flags = await flagsOf(id); return o; },
    async listRounds() { return roundsOr(id, await together('rounds', id, null, ids => all(() => sb.from('rounds').select('*').in('association_id', ids).eq('published', true).order('association_id').order('id')))); },
    async listGames(rid) { return gamesOf(id, rid); },
    async gamesOfPerson(pid, also) { return gamesOfPerson(id, pid, also); },
    async getAvailability(seasonId, email) {
      const rows = await together(`availability ${email}`, id, seasonId, (ids, seasons) => ok(ids.length === 1 ? sb.from('availability').select('association_id, season_id, email, data').eq('association_id', ids[0]).eq('season_id', seasons[0]).eq('email', email).limit(1)
        : sb.from('availability').select('association_id, season_id, email, data').in('association_id', ids).in('season_id', uniq(seasons)).eq('email', email)));
      const r = rows.find(x => x.season_id === seasonId); return r ? rowToAvailability(r) : null;
    },
    // Answering from another association's card on My availability, without opening that association.
    async saveAvailability(a) { await ok(sb.from('availability').upsert({ association_id: id, season_id: a.seasonId, email: a.email, data: a, updated_at: new Date().toISOString() })); track('availability_saved', id); },
    // Someone's answers and which copy they are (at); then a save that the database makes only while that is still the one stored: false if not.
    async getAvailabilityToSave(seasonId, email) { const r = await fromServer(() => one(sb.from('availability').select('season_id, email, data, updated_at').eq('association_id', id).eq('season_id', seasonId).eq('email', email))); return { row: r ? rowToAvailability(r) : null, at: r ? r.updated_at : null }; },
    async saveAvailabilitySeen(a, at) {
      const stamp = new Date(Math.max(Date.now(), at ? Date.parse(at) + 1 : 0)).toISOString(), row = { association_id: id, season_id: a.seasonId, email: a.email, data: a, updated_at: stamp };
      const r = await (at ? sb.from('availability').update({ data: a, updated_at: stamp }, COUNT).eq('association_id', id).eq('season_id', a.seasonId).eq('email', a.email).eq('updated_at', at) : sb.from('availability').upsert(row, { ignoreDuplicates: true, ...COUNT }));
      fail(r); if (typeof r.count !== 'number') throw dataError({ message: NO_ANSWER });
      if (r.count) track('availability_saved', id);
      return r.count > 0;
    },
    async saveWithdrawal(w) { await ok(sb.from('withdrawals').insert(withdrawalToRow(id, w))); track('pulled_out', id); },
    // While an invoice is unpaid: the only thing that is saved there (migration 0090).
    async pullOut(games) { const done = await ok(sb.rpc('pull_out', { aid: id, games })); track('pulled_out', id); return done; },
    // Their own match reports there, and sending one (the database checks it is theirs and they were on the game).
    async listMyReports(email) { return (await together(`reports ${email}`, id, null, ids => all(() => sb.from('match_reports').select('*').in('association_id', ids).eq('email', email).order('association_id').order('game_id')))).map(rowToReport); },
    async saveReport(r) { await ok(sb.from('match_reports').upsert(reportRow(id, r))); track('report_sent', id); },
    // Reports an admin has opened again for 24 hours (migration 0012).
    async listMyReopens() { return (await together('reopens', id, null, ids => all(() => sb.from('report_reopens').select('*').in('association_id', ids).order('association_id').order('game_id')))).map(rowToReopen); },
    // Meetings (migration 0018): the ones they are invited to (the last year's and those to come), their own lines,
    // replying or sending an apology, and checking in or joining online (the database checks the code and the time).
    async listMyMeetings(email) {
      const [ms, rows] = await Promise.all([
        together('meetings', id, null, ids => all(() => sb.from('meetings').select(MEETING).in('association_id', ids).gte('meeting_date', yearAgo()).order('meeting_date').order('id'))),
        together(`attendance ${email}`, id, null, ids => all(() => sb.from('meeting_attendance').select('*').in('association_id', ids).eq('email', String(email).toLowerCase()).order('association_id').order('meeting_id')))]);
      return { meetings: ms.map(rowToMeeting), rows: rows.map(rowToAttendance) };
    },
    async getMeeting(mid) { return rowToMeeting(await one(sb.from('meetings').select(MEETING).eq('association_id', id).eq('id', mid))); },
    async setMyMeetingReply(mid, email, reply) {
      await ok(sb.from('meeting_attendance').upsert({ association_id: id, meeting_id: mid, email: String(email).toLowerCase(), reply: reply || null }, { onConflict: 'association_id,meeting_id,email' }));
    },
    async checkInMeeting(mid, token) { await ok(sb.rpc('meeting_check_in', { aid: id, mid, tok: token })); track('meeting_check_in', id); },
    async joinMeetingOnline(mid) { const link = await ok(sb.rpc('meeting_join_online', { aid: id, mid })); track('meeting_join_online', id); return link; },
  });
  const flagsOf = async id => {
    const [defs, own] = await Promise.all([
      ok(sb.from('feature_flags').select('key, enabled_by_default')),
      together('flags', id, null, ids => ok(sb.from('association_flags').select('association_id, key, enabled').in('association_id', ids))),
    ]);
    return mergeFlags(defs || [], own || []);
  };
  // An association the person has a place in: whole for a member or an admin, otherwise only what their place needs (migration 0054).
  // Asked as a read (GET), as all reads are, so the service worker saves it: without it nothing opens when there is no signal.
  const asRead = (fn, args = {}) => { const q = sb.rpc(fn, args, { get: true }); return q.retry ? q.retry(false) : q; };      // makeTimedFetch tries it a second time: the library need not as well
  const ownOrg = async id => (await together('own', id, null, async ids => await ok(asRead('own_associations', { ids })) || [], r => r.id))[0] || null;
  // Someone no longer a current member reads no whole round: their own past ones come from the database, their names only.
  const roundsOr = async (aid, rows) => (rows.length ? rows : (await ok(asRead('former_rounds', { aid }))) || []).map(rowToRound);
  const seasonOf = async id => { const r = (await together('season', id, null, ids => ok(ids.length === 1 ? sb.from('seasons').select('association_id, data').eq('association_id', ids[0]).order('updated_at', { ascending: false }).limit(1)
    : sb.from('seasons').select('association_id, data').in('association_id', ids).order('updated_at', { ascending: false }))))[0]; return r ? r.data : null; };

  async function saveUmpire(aid, u) {
    const email = u.email.toLowerCase();
    const p = personRow({ ...u, email });
    // A person's own details are theirs: only they can change an existing record. An officer adding a
    // brand-new member creates it, and never overwrites one.
    if (email === me) await ok(sb.from('people').upsert(p));
    else {
      // An admin adding someone: through the database function (migration 0009), which can add a person the
      // admin cannot read yet. Before that migration is run, the plain insert as before.
      const r = await sb.rpc('officer_add_person', { aid, p });
      if (r.error && /officer_add_person/.test(r.error.message || '') && /find|exist/i.test(r.error.message || '')) await ok(sb.from('people').upsert(p, { ignoreDuplicates: true }));
      else fail(r);
    }
    const m = membershipRow(aid, { ...u, email });
    if (u.sendInvite) m.invite = 'pending';                       // the database also invites anyone an admin makes a member
    if (email === me) {
      // Their own record: change the membership that is there (an "insert or update" is checked against the rule for
      // new members, which only allows a membership still waiting for approval, so it fails for an approved member).
      // Only when there is none yet is it added.
      const { association_id: _a, email: _e, pid: _p, ...change } = m;
      const done = Object.keys(change).length
        ? await ok(sb.from('memberships').update(change).eq('association_id', aid).eq('email', email).select('pid'))
        : await ok(sb.from('memberships').select('pid').eq('association_id', aid).eq('email', email));
      if (!done.length) await ok(sb.from('memberships').insert(m));
      return;
    }
    // Added only when they are not on the list yet. If another admin added them a moment ago, that is changed, not written over.
    const added = await sb.from('memberships').upsert(m, { ignoreDuplicates: true, ...COUNT }); fail(added);
    if (added.count === 0) { const now = rowToUmpire(await one(sb.from('memberships').select(MEMBER).eq('association_id', aid).eq('email', email))); if (!now || !await saveUmpireSeen(aid, u, now)) throw new Error(BUSY); return; }
    await saveInvited(aid, email, u.invitedInfo);
  }
  // What the association itself uploaded about someone invited: shown to its admins until they accept (migration 0035).
  const saveInvited = async (aid, email, info) => {
    if (!info || !Object.keys(info).length) return;
    const { email: _e, updated_at: _at, ...data } = personRow({ ...info, email });
    await ok(sb.from('invite_details').upsert({ association_id: aid, email, data }));
  };
  // Someone already on the list: only what is different from the copy it started from (seen) is sent, and the database changes it only while
  // each of those still has the value seen. So what another admin changed beside it stays, and two changes of the same thing never pass
  // unnoticed: false, and nothing of it was saved.
  async function saveUmpireSeen(aid, u, seen) {
    const email = u.email.toLowerCase(), same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
    const diff = (now, was, skip) => Object.fromEntries(Object.entries(now).filter(([k, v]) => !skip.includes(k) && !same(v, was[k])));
    const put = async (table, q, change, was) => {
      if (!Object.keys(change).length) return true;
      let r = q(sb.from(table).update(change, COUNT));
      for (const k of Object.keys(change)) if (k !== 'answers' && k !== 'invite' && k !== 'updated_at') r = was[k] == null || typeof was[k] === 'boolean' ? r.is(k, was[k] ?? null) : r.eq(k, was[k]);      // (answers are kept in a table of their own, 0043)
      const a = await r; fail(a); if (typeof a.count !== 'number') throw dataError({ message: NO_ANSWER });
      return a.count > 0;
    };
    const m = membershipRow(aid, { ...u, email }), mWas = membershipRow(aid, { ...seen, email }), change = diff(m, mWas, ['association_id', 'email', 'pid']);
    if (u.sendInvite) change.invite = 'pending';
    if (!await put('memberships', q => q.eq('association_id', aid).eq('email', email), change, mWas)) return false;
    // A person's own details are theirs: only they can change them.
    if (email === me) { const p = personRow({ ...u, email }), pWas = personRow({ ...seen, email }); if (!await put('people', q => q.eq('email', email), diff(p, pWas, ['email', 'updated_at']), pWas)) return false; }
    await saveInvited(aid, email, u.invitedInfo);
    return true;
  }

  return {
    mode: 'supabase',
    get permsReady() { return permsReady; },
    async init() {},

    // ----- auth -----
    onAuth(cb) {
      // One source of truth: the library announces the session it starts with (INITIAL_SESSION), then every change.
      // The callback runs inside the library's lock, so the app's own work (which calls Supabase) starts just after it.
      const { data } = sb.auth.onAuthStateChange((_e, s) => {
        const e = ((s && s.user && s.user.email) || '').toLowerCase();
        me = e;
        setTimeout(() => cb(e ? { email: e } : null), 0);
      });
      return () => data.subscription.unsubscribe();
    },
    async sendLink(email) {
      try { localStorage.setItem('pdca-last-email', email); } catch { /* private mode: the form just starts empty */ }
      fail(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + '/', shouldCreateUser: true } }));
      return { sent: true };
    },
    // Sign-in by a code typed in this tab: the email carries a code ({{ .Token }} in the Supabase email template).
    // `box`: an empty element for the bot check (js/captcha.js); a tick box shows there only if the check needs one.
    async sendCode(email, box) {
      try { localStorage.setItem('pdca-last-email', email); } catch { /* fine */ }
      const token = await captchaToken(box);
      fail(await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, ...(token ? { captchaToken: token } : {}) } }));
    },
    async verifyCode(email, token) { fail(await sb.auth.verifyOtp({ email, token, type: 'email' })); },
    // Call once at start-up. Links from before the switch to codes still work. Returns true if opened from one (?code=...).
    async completeLink() {
      // Supabase sends an already-used or expired emailed link back here with the error in the address (in the query or after the #).
      const bad = new URLSearchParams(location.search).get('error_code') ? new URLSearchParams(location.search)
        : /(^|[#&?])error_code=/.test(location.hash || '') ? new URLSearchParams(location.hash.replace(/^#\/?\??/, '')) : null;
      if (bad) {
        history.replaceState(null, '', '/');
        const { data } = await sb.auth.getSession();
        if (data && data.session) return true;                  // already signed in: the old link does not matter
        throw Object.assign(new Error(LINK_MESSAGE), { signInLink: true });
      }
      const code = new URLSearchParams(location.search).get('code');
      if (!code) return false;
      // The code is single-use: take it out of the address first, so a second start-up (or a reload) cannot try it again.
      history.replaceState(null, '', '/');
      const { error } = await Promise.race([sb.auth.exchangeCodeForSession(code),
        new Promise(r => setTimeout(() => r({ error: new Error('timed out') }), 20000))]);
      if (error) {
        const { data } = await sb.auth.getSession();            // already signed in by an earlier attempt with this same link: not a problem
        if (data && data.session) return true;
        // A used link and a link opened in another browser look the same from here (a used link also loses its key in this browser),
        // so the message names the likely causes instead of guessing one.
        throw Object.assign(new Error(LINK_MESSAGE), { signInLink: true });
      }
      return true;
    },
    // Staging only (the form is shown only when the build switches it on): the automated test accounts.
    async signInPassword(email, password) {
      if (!/@thirdumpire\.test$/.test(email)) throw new Error('Password sign-in is only for the test accounts.');
      fail(await sb.auth.signInWithPassword({ email, password }));
    },
    // Agreement to the Terms of use and Privacy policy (js/legal.js): whether it is still needed, and writing it down with the
    // version (migrations 0031 and 0077). register: a new person's details and their agreement in one step.
    async getTermsState() { return ok(sb.rpc('my_terms')); },
    // Which Terms apply, and the next ones once they have a day (migration 0089). Signed out too. With the start-up answer, nothing is asked.
    async getLegalVersion() { return ok(asRead('legal_version')); },
    legalAtStart: () => (boot && boot.d && boot.d.legal) || null,
    async acceptTerms(version, guardian = false) { await ok(sb.rpc('accept_terms', { v: version, ...(guardian ? { guardian } : {}) })); },
    async register({ version, firstName, lastName, dob, phone, guardian }) { await ok(sb.rpc('register', { v: version, first: firstName, last: lastName, born: dob, mobile: phone, guardian })); },
    // The name Google gave at sign-in, to start the form with. The person can change it.
    async getSignedInName() { const { data } = await sb.auth.getSession(); const m = data.session?.user?.user_metadata || {}; return String(m.full_name || m.name || ''); },
    // Google's account chooser every time, even with one account signed in, so no one is let in without seeing which.
    async signInGoogle() { fail(await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + '/', queryParams: { prompt: 'select_account' } } })); },
    // Is a sign-in still kept in this browser? (It can be while the library reports nobody: an old one it cannot renew offline.)
    storedSession() {
      const key = `sb-${new URL(cfg.url).hostname.split('.')[0]}-auth-token`;
      try { return !!(login || localStorage).getItem(key); } catch { return false; }
    },
    // Who that kept sign-in is for, when it has run out and has to be renewed first: { id, email }. It names whose saved copy to show, no more.
    getKeptPerson() {
      try {
        const s = JSON.parse((login || localStorage).getItem(`sb-${new URL(cfg.url).hostname.split('.')[0]}-auth-token`));
        return s.expires_at * 1000 < Date.now() + 100000 && s.user && s.user.id && s.user.email ? { id: s.user.id, email: s.user.email.toLowerCase() } : null;      // (the library renews it 90 seconds early)
      } catch { return null; }
    },
    async signOut() {
      // Ending the session must work even when the auth library cannot reach the server. A phone just woken from sleep often
      // cannot: the library then fails to refresh its old token, refuses to sign out, and leaves the session stored, so the
      // app starts again still signed in. So: ask the server (not for ever), then remove what is stored here whatever happened.
      const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r({ error: new Error('timed out') }), ms))]);
      let r; try { r = await within(sb.auth.signOut(), 5000); } catch (e) { r = { error: e }; }
      if (r && r.error) { try { await within(sb.auth.signOut({ scope: 'local' }), 1500); } catch { /* removed below */ } }
      if (login) login.removeItem(`sb-${new URL(cfg.url).hostname.split('.')[0]}-auth-token`);
      try { Object.keys(localStorage).filter(k => /^sb-.+-auth-token(-.*code-verifier)?$/.test(k)).forEach(k => localStorage.removeItem(k)); } catch { /* no storage */ }
      me = '';
      return (r && r.error && login && login.signedOutPage) || '';        // where the app goes next, when not to '/'
    },
    track,
    async isPlatformAdmin(email) { return !!(await one(sb.from('platform_admins').select('email').eq('email', email))); },

    // ----- associations -----
    get org() { return org; },
    async startContext(email) {
      const asked = Date.now();
      try { const r = await asRead('start_context'); fail(r); boot = { email, at: Date.now(), d: r.data, saved: kept.last >= asked }; return true; }
      catch { boot = null; return false; }
    },
    endStart() { if (boot && !boot.saved) boot = null; },
    // When an answer last came from the copy saved on this device (0: none did).
    getSavedAnswer() { return { ...kept }; },
    // The platform owner, and how many new reports wait for them (null for everyone else): from the start-up answer.
    getOwner() { return (boot && boot.d.owner) || null; },
    // ----- bug reports and suggestions (migration 0025): anyone sends, only the platform owner reads -----
    // Answers with its reference. press: one press of Send; sent again after no answer, it is the same report.
    async sendFeedback({ press, diagnostics, visit, association_id, ...f }) { return ok(sb.rpc('send_feedback', { ...f, aid: association_id, press, diagnostics: diagnostics || null, visit: diagnostics ? visit || null : null })); },
    // One report's technical details, once why is written down (migration 0071).
    async supportReport(ref, reason) { return ok(sb.rpc('support_report', { p_ref: ref, p_reason: reason })); },
    // Which parts of the telemetry are on, from the start-up answer; and where its records go. Not a save of anyone's: it empties no memory and shares no request.
    telemetrySwitches() { const is = k => !!(boot && !boot.saved && (boot.d.defaults || []).find(f => f.key === 'telemetry_' + k)?.enabled_by_default); 
      // Under 18, by the date of birth they gave: what they do is not recorded, and not sent to be left out (the database holds to it too).
      const born = boot && (boot.d.memberships || []).map(m => m.people && m.people.dob).find(Boolean), out = !!born && Date.parse(born) > new Date().setFullYear(new Date().getFullYear() - 18);
      return { errors: is('errors'), usage: is('usage'), diagnostics: is('diagnostics'), ...(is('usage') && out && { out }) }; },
    async logUsage(visit, items) { const r = await sb.rpc('log_usage', { visit, items }); if (r.error) throw new Error('not kept'); return r.data; },
    async listFeedback() {
      return (await ok(sb.from('feedback').select('id, at, ref, kind, message, email, name, page, device, version, status, notes, associations(name)').order('at', { ascending: false }).limit(1000)))
        .map(({ associations, ...f }) => ({ ...f, orgName: (associations && associations.name) || '' }));
    },
    async updateFeedback(id, patch) { await reach(sb.from('feedback').update(patch, COUNT).eq('id', id)); },
    async useOrg(id) {
      const d = boot && boot.d;
      if (d && id) {
        const row = d.associations.find(a => a.id === id);
        if (row) { org = rowToOrg(row); org.flags = flagsFrom(d, id); return org; }
      }
      // The association and its features (the platform owner's defaults, then its own) are read together.
      const [row, flags] = id ? await Promise.all([ownOrg(id), flagsOf(id).catch(() => null)]) : [null, null];
      org = id ? rowToOrg(row) : null;
      if (org) org.flags = flags || await flagsOf(id);
      return org;
    },
    // The association whose own address this is, as its public page shows it (null when there is none). Anyone may ask.
    async getSite(site) { return ok(sb.rpc('association_site', { p_site: site })); },
    // Someone not in the association yet reads only its card (what it takes to list it and join).
    async getOrg(id) { return rowToOrg(await ownOrg(id) || (await ok(sb.rpc('association_cards', { ids: [id] })))[0]); },
    async listMyOrgs(email) {
      const d = live(email);
      if (d) return d.associations.map(rowToOrg);
      return (await ok(asRead('own_associations'))).map(rowToOrg);
    },
    // ----- joining: the associations on Square Ump, and a person's place in each -----
    // Every association that is open to the platform (not suspended). Each decides for itself whether it is listed for new umpires.
    async listJoinableOrgs() {
      return (await ok(sb.rpc('association_cards'))).map(rowToOrg);
    },
    // The details already on someone's profile (kept once, whatever association they join).
    async getProfile(email) {
      const p = await one(sb.from('people').select('*').eq('email', email));
      return p ? rowToUmpire({ pid: '', email, people: p }) : null;
    },
    // A person's own details (name, mobile, date of birth, address, accreditation), kept whether or not they are in an association.
    async saveProfile(details) { await ok(sb.from('people').upsert(personRow({ ...details, email: (details.email || me).toLowerCase() }))); },
    // Where this person stands in every association they have asked to join or officiate for (not one whose list they have
    // dropped off: they can join it again).
    async listStandings(email) {
      const d = live(email);
      const [m, o] = d ? [d.memberships, d.officers] : await Promise.all([
        ok(sb.from('memberships').select('association_id, pid, email, active, approved, rejected, suspended, deactivated, non_member, membership, renewed_year, created_at, details_shared, invite').eq('email', email)),
        ok(sb.from('officers').select('association_id').eq('email', email)),
      ]);
      const officer = new Set(o.map(r => r.association_id));
      const out = m.map(r => ({ ...rowToStanding(r), officer: officer.has(r.association_id) })).filter(x => !hasLapsed(x.u) && x.u.invite !== 'declined');
      for (const id of officer) if (!out.some(x => x.orgId === id)) out.push({ orgId: id, u: null, officer: true });
      return out;
    },
    // The associations they were in before and how that ended; one association's past meetings, for its members then; and one of those meetings (migration 0069).
    async myPastAssociations() { return ((await ok(sb.rpc('my_past_associations'))) || []).map(r => ({ id: r.association_id, name: r.name, how: r.how, until: r.until || '' })); },
    async myAssociation(aid) { return ok(sb.rpc('my_association', { aid })); },
    async myMeeting(aid, mid) { return ok(sb.rpc('my_meeting', { aid, mid })); },
    // Ask to join: save the details they gave on their own profile, then add a membership that waits for approval.
    // Not tied to the association in use: a person can join one they have not opened. Safe to repeat.
    async joinOrg(orgId, details) {
      const email = (details.email || me).toLowerCase();
      const had = await one(sb.from('memberships').select('*').eq('association_id', orgId).eq('email', email));
      if (had && ['pending', 'declined'].includes(had.invite)) {   // asking to join an association that invited them is accepting
        await this.answerInvitation(orgId, true, details);
        return had.pid;
      }
      await ok(sb.from('people').upsert(personRow({ ...details, email })));
      // The association's own questions are answered on the membership (needs the answers column, migration 0008).
      const answers = details.answers && Object.keys(details.answers).length ? { answers: details.answers } : {};
      if (had) {
        // Back after dropping off the list: a new request on the same record, so their games stay theirs.
        const again = hasLapsed(rowToUmpire(had)) ? { non_member: false, created_at: new Date().toISOString() } : {};
        if (answers.answers || again.created_at) await reach(sb.from('memberships').update({ ...answers, ...again }, COUNT).eq('association_id', orgId).eq('email', email));
        return had.pid;
      }
      const pid = newPid();
      await ok(sb.from('memberships').insert(membershipRow(orgId, { email, pid, active: false, ...answers })));
      track('join_requested', orgId);
      return pid;
    },
    // Take back a request that is still waiting (the database refuses once an officer has decided).
    // Someone who was a member before goes back to how they were instead.
    async cancelJoin(orgId, email) {
      const back = await ok(sb.from('memberships').update({ non_member: true }).eq('association_id', orgId).eq('email', email).not('renewed_year', 'is', null).select('pid'));
      if (back && back.length) return;
      const r = await sb.from('memberships').delete(COUNT).eq('association_id', orgId).eq('email', email); fail(r);
      if (r.count) return;
      // Nothing to take back: taken back already (another tab), or an admin has decided meanwhile.
      if (await one(sb.from('memberships').select('pid').eq('association_id', orgId).eq('email', email))) throw nothingSaved('Your request was not cancelled, because it has been answered already. Reload the page.');
    },
    // Leave an association: refused while they have a game to come (migration 0054).
    async leaveOrg(orgId) { await ok(sb.rpc('leave_association', { aid: orgId })); track('association_left', orgId); },
    // Written down before a list with people in it is made into a file (migration 0061): who, which list, how many and when, never what is in it.
    // list: members, attendance (ref: the meeting) or allocations (ref: the round). It throws when it may not, or can't, be written down: then there is no file.
    // format 'email' or 'copy': an email draft to these people, or their addresses copied (also list availability and reports; noteList in ui.js).
    async recordExport(list, ref, records, format = 'csv') { await ok(sb.rpc('record_export', { aid: A(), list, ref, how_many: records, format, token: crypto.randomUUID() })); },
    // An import's turn: one at a time for each person, on any device; also asks for the permission first (migration 0059, import-sheet.js).
    async importTurn(kind, token, done, how) { await ok(sb.rpc('import_turn', { aid: A(), kind, token, done: !!done, ...(done && { how }) })); },
    // Let an association that added them see their mobile, date of birth, address and accreditation (migration 0033).
    // Their invitation from one association: where it stands, their answers there, and what it uploaded about them.
    async getInvite(orgId, email) {
      const who = String(email || me).toLowerCase();
      const [m, d] = await Promise.all([
        one(sb.from('memberships').select('invite, answers, join_answers, approved, non_member, rejected, suspended').eq('association_id', orgId).eq('email', who)),
        one(sb.from('invite_details').select('data').eq('association_id', orgId).eq('email', who))]);
      if (!m || m.invite !== 'pending' || m.rejected || m.suspended) return null;
      const up = (d && d.data) || {};
      return { member: !!m.approved, answers: m.answers || m.join_answers || {},
        details: { phone: up.phone, dob: up.dob, address: up.address, accreditation: up.accreditation, accreditationProvider: up.accreditation_provider } };
    },
    async answerInvitation(orgId, accept, details) {
      let d = {};
      if (details) {
        const { email: _e, updated_at: _at, ...row } = personRow({ ...details, email: me });
        d = { ...row, ...(details.answers ? { answers: details.answers } : {}) };
      }
      await ok(sb.rpc('answer_invitation', { aid: orgId, accept, details: d }));
      track(accept ? 'invite_accepted' : 'invite_declined', orgId);
    },
    async shareDetails(orgId) { await reach(sb.from('memberships').update({ details_shared: true }, COUNT).eq('association_id', orgId).eq('email', me)); },
    // The people in this association who might be waiting for approval (not active); the app picks out who is.
    async listJoinRequests() { return (await all(() => sb.from('memberships').select(MEMBER).eq('association_id', A()).eq('active', false).order('created_at'))).map(rowToUmpire); },
    async rememberOrg() {},                                    // membership and officer rows are the list; nothing to remember
    async createOrg(o, email) {
      const row = orgToRow({ ...o, createdBy: email });
      await ok(sb.from('associations').insert(row));
      await ok(sb.from('officers').insert({ association_id: o.id, email }));
      track('association_created', o.id);
      return rowToOrg(row);
    },
    // All the settings are one value in the database. So saves go one after the other, in the order they were made, and each changes only
    // its own part of what is stored at that moment: another admin's change, or the one just before, is never put back. The database makes
    // the change only if that is still what is stored (migration 0081); if not, it is made again on the newer copy.
    // loaded: the same parts as the window first showed them (changedOnly). patch can be a function: what is stored now → the parts to change.
    saveOrg(patch, loaded = {}) {
      const aid = A();
      const mine = savingOrg.then(async () => {
        for (let turn = 0; turn < 5; turn++) {
          shared.forget();
          const seen = await fromServer(() => ownOrg(aid)), stored = rowToOrg(seen), was = org && org.id === aid ? org : null;
          if (!stored) throw new Error('The settings could not be read, so nothing was saved. Try again.');
          const now = { ...stored, flags: (was || {}).flags };
          const next = { ...now };
          for (const [k, v] of Object.entries(typeof patch === 'function' ? patch(structuredClone(now)) : patch)) next[k] = changedOnly(now[k], v, loaded[k]);
          const { id, site, createdBy, plan, flags, playhqOrgId, playhqLinked, readOnly, billing, ...rest } = next;   // the address, plan, flags and PlayHQ link are not the admins' to write here
          const row = orgToRow(rest); delete row.created_by;
          const r = await ok(sb.rpc('save_association', { aid, changes: row, seen: { config: seen.config, name: seen.name, notify_email: seen.notify_email, week_start: seen.week_start } }));
          if (r === 'changed') continue;
          if (r === 'none') throw nothingSaved('The settings were not saved. The association may be read-only now, or your access has changed. Reload the page.');
          if (r !== 'saved') throw dataError({ message: NO_ANSWER });
          if (org && org.id === aid) org = next;
          return;
        }
        throw new Error(BUSY);
      });
      savingOrg = mine.catch(() => {});
      return mine;
    },
    // The association's logo: the picture goes to file storage under a new name, which saveOrg then keeps on the association.
    async uploadLogo(blob) {
      const path = `${A()}/${crypto.randomUUID()}.${blob.type === 'image/webp' ? 'webp' : 'png'}`;
      const { error } = await sb.storage.from(LOGO_BUCKET).upload(path, blob, { contentType: blob.type, cacheControl: '31536000' });      // kept by phones for a year: the name is never used again
      if (error) throw error;
      return path;
    },
    async removeLogo(path) { const { error } = await sb.storage.from(LOGO_BUCKET).remove([path]); if (error) throw error; },
    // Who is invited to an admins' meeting, for whoever runs meetings (migration 0057). Addresses only.
    // Admins with what each may do (perms null = Full Admin). Before migration 0013 there are no permissions: all Full.
    async listOfficers() {
      const r = await sb.from('officers').select('email, perms').eq('association_id', A());
      if (r.error && /perms/.test(r.error.message || '')) { permsReady = false; return (await ok(sb.from('officers').select('email').eq('association_id', A()))).map(x => ({ email: x.email, perms: null })); }
      permsReady = true;
      return (await ok(r)).map(x => ({ email: x.email, perms: x.perms || null }));
    },
    async getMyPerms(email) {
      const d = live(email);
      if (d) { const o = d.officers.find(x => x.association_id === A()); return o ? o.perms || null : []; }
      const r = await sb.from('officers').select('perms').eq('association_id', A()).eq('email', email).maybeSingle();
      store.permsUnread = r.error || null;
      return !r.error && r.data ? r.data.perms || null : [];        // null is a Full Admin, so what could not be read is no permission
    },
    async setAdminPerms(email, perms) {
      if (permsReady === false) throw new Error('Admin permissions need the database update (migration 0013) first.');
      await reach(sb.from('officers').update({ perms }, COUNT).eq('association_id', A()).eq('email', email));
    },
    async addAdmin(email, perms = null) {
      const row = { association_id: A(), email: email.toLowerCase() };
      if (perms) row.perms = perms;
      await reach(sb.from('officers').upsert(row, { ignoreDuplicates: true, ...COUNT }), `${row.email} is already an admin. Reload the page to see what they can do.`);
    },
    async removeAdmin(email) { await reach(sb.from('officers').delete(COUNT).eq('association_id', A()).eq('email', email), GONE); },
    async isAdmin(email) { const d = live(email); if (d && org) return d.officers.some(o => o.association_id === org.id); return !!org && !!(await one(sb.from('officers').select('email').eq('association_id', org.id).eq('email', email))); },

    // ----- umpires -----
    memberView: id => { if (!org || org.id !== id) several = true; return view(id); },
    async getUmpire(email) { return view(A()).getUmpire(email); },
    async saveUmpire(u) { return saveUmpire(A(), u); },
    async getUmpireToSave(email) { return rowToUmpire(await fromServer(() => one(sb.from('memberships').select(MEMBER).eq('association_id', A()).eq('email', email)))); },
    async saveUmpireSeen(u, seen) { return saveUmpireSeen(A(), u, seen); },
    async deleteUmpire(email) { await reach(sb.from('memberships').delete(COUNT).eq('association_id', A()).eq('email', email), GONE); },
    async getUmpireByPid(pid) { return rowToUmpire(await one(sb.from('memberships').select(MEMBER).eq('association_id', A()).eq('pid', pid))); },
    // Past years' members lists (written by the database only): how many each year has, one year's list, one person's years.
    async membershipYearCounts() { return await ok(sb.rpc('membership_year_counts', { aid: A() })); },
    async listMembershipYear(year) { return (await all(() => sb.from('membership_years').select('*').eq('association_id', A()).eq('year', year).order('pid'))).map(rowToYear); },
    async listYearsOf(email) { return (await ok(sb.from('membership_years').select('*').eq('association_id', A()).eq('email', String(email).toLowerCase()).order('year', { ascending: false }))).map(rowToYear); },
    async listUmpires() { return (await all(() => sb.from('memberships').select(MEMBER).eq('association_id', A()).order('pid'))).map(rowToUmpire); },

    // ----- rounds & games -----
    async listRounds() { return roundsOr(A(), await all(() => sb.from('rounds').select('*').eq('association_id', A()).order('start_date', { ascending: false }))); },
    async getRound(id) { return rowToRound(await one(sb.from('rounds').select('*').eq('association_id', A()).eq('id', id))); },
    // Only what is sent changes: the rest of the round stays as it is stored at that moment (migration 0081). A new round is put in.
    async saveRound(r) {
      const { association_id, id, data, ...cols } = roundToRow(A(), r);
      const gone = Object.keys(data).filter(k => data[k] === undefined), changes = { ...Object.fromEntries(Object.entries(cols).filter(([k]) => (k === 'start_date' ? 'start' in r : k === 'end_date' ? 'end' in r : true))), data };
      if (!await ok(sb.rpc('change_round', { aid: association_id, rid: id, changes, gone }))) await ok(sb.from('rounds').upsert(roundToRow(A(), r)));
    },
    // Publishing, with a last look at everyone's answer in the same step (migration 0081): { published } | { changed } | { unavailable, mark }.
    async publishRound(rid, shown, checks, agreed = null) {
      const r = await ok(sb.rpc('publish_round', { aid: A(), rid, shown, checks, agreed }));
      if (!r || !(r.published || r.changed || r.unavailable)) throw dataError({ message: NO_ANSWER });
      if (r.published) track('round_published', A());
      return r;
    },
    listGames(rid) { return gamesOf(A(), rid); },
    // Some rounds' games in two queries (not two per round), each round's list by its id.
    async gamesByRound(rounds) { return byRound(await gamesOf(A(), rounds)); },
    // The same without who is on them, which is most of the rows: for telling whether the fixtures have changed.
    async fixturesByRound(rounds) {
      const aid = A();
      return byRound(assemble(await all(() => sb.from('games').select(GAME).eq('association_id', aid).in('round_id', rounds).order('id')), []));
    },
    async gamesOfPerson(pid, also) { return gamesOfPerson(A(), pid, also); },
    async gamesInDays(from, to) { return gamesBetween(A(), from, to); },
    async gamesWithIds(ids) { return gamesWithIds(A(), ids); },
    async saveGame(rid, g) { await saveItems(A(), rid, [g]); },
    async saveGames(rid, games, how) { return saveItems(A(), rid, games, how); },
    async getGamesToSave(rid) { return gamesToSave(A(), rid); },
    async saveGamesSeen(rid, games, marks) { return saveSeen(A(), rid, games, marks); },

    // ----- PlayHQ fixtures: asked of the `playhq` Edge Function, which holds the key -----
    async playhq(action, params = {}) {
      const { data, error } = await sb.functions.invoke('playhq', { body: { action, associationId: A(), ...params } });
      // A refusal comes with its reason, in our own words; without one there was no answer.
      const said = error ? await Promise.resolve(error.context && error.context.json && error.context.json()).catch(() => null) : data;
      if (said && said.error) throw Object.assign(new Error(said.error), { hint: said.hint });
      if (error || !data) throw new Error('Could not reach the fixture service. Try again in a minute.');
      return data;
    },
    // The turn to update this association's fixtures, one at a time (migration 0060; oneAtATime in turns.js).
    async playhqTurn(aid, token, done, how) { await ok(sb.rpc('ask_playhq', { aid, what: !done ? 'turn' : how === 'finished' ? 'done' : 'failed', token })); },

    // ----- season calendar (the dates umpires answer for) -----
    getSeason() { return seasonOf(A()); },
    async saveSeason(s) {
      const id = String((s && s.id) || 'season');
      await ok(sb.from('seasons').upsert({ association_id: A(), id, name: s.name || null, data: s, updated_at: new Date().toISOString() }));
    },
    // The season in use and which copy of it this is; then a save that is made only while it still is (js/safe-save.js, migration 0081).
    async getSeasonToSave() {
      const r = await fromServer(() => one(sb.from('seasons').select('id, updated_at, data').eq('association_id', A()).order('updated_at', { ascending: false })));
      return { season: r ? r.data : null, id: r ? r.id : null, at: r ? r.updated_at : null };
    },
    async saveSeasonSeen(s, seen) { return !!await ok(sb.rpc('save_season', { aid: A(), sid: String((s && s.id) || 'season'), content: s, seen_id: seen.id, seen_at: seen.at })); },

    // ----- availability: one row per umpire per season -----
    getAvailability: (seasonId, email) => view(A()).getAvailability(seasonId, email),
    async saveAvailability(a) {
      await ok(sb.from('availability').upsert({ association_id: A(), season_id: a.seasonId, email: a.email, data: a, updated_at: new Date().toISOString() }));
      track('availability_saved', A());
    },
    getAvailabilityToSave: (seasonId, email) => view(A()).getAvailabilityToSave(seasonId, email),
    saveAvailabilitySeen: (a, at) => view(A()).saveAvailabilitySeen(a, at),
    async listAvailability(seasonId) { return (await all(() => sb.from('availability').select('season_id, email, data').eq('association_id', A()).eq('season_id', seasonId))).map(rowToAvailability); },

    // ----- withdrawals, mail, settings -----
    async listWithdrawals() { return (await all(() => sb.from('withdrawals').select('*').eq('association_id', A()))).map(rowToWithdrawal); },
    async saveWithdrawal(w) {
      const old = await one(sb.from('withdrawals').select('*').eq('association_id', A()).eq('id', w.id));
      const row = withdrawalToRow(A(), { ...(old ? rowToWithdrawal(old) : {}), ...w });
      // An upsert is checked as an insert first, and only an umpire recording their own pull-out may insert: the officer
      // marking it handled has to be a plain update.
      if (old) await reach(sb.from('withdrawals').update(row, COUNT).eq('association_id', A()).eq('id', w.id));
      else { await ok(sb.from('withdrawals').insert(row)); track('pulled_out', A()); }
    },
    pullOut: games => view(A()).pullOut(games),
    // ----- match reports (migration 0011): every umpire's, for the games that finished between two dates -----
    async listReports(from, to) {
      return (await all(() => sb.from('match_reports').select('*').eq('association_id', A()).gte('game_date', from).lte('game_date', to).order('game_date'))).map(rowToReport);
    },
    // The day of the newest report up to a date (null: none), for finding the weeks that have any.
    async getLastReportDay(to) { const r = await one(sb.from('match_reports').select('game_date').eq('association_id', A()).lte('game_date', to).order('game_date', { ascending: false })); return r ? r.game_date : null; },
    listMyReports: email => view(A()).listMyReports(email),
    saveReport: r => view(A()).saveReport(r),
    async listReopens() { return (await all(() => sb.from('report_reopens').select('*').eq('association_id', A()))).map(rowToReopen); },
    listMyReopens: () => view(A()).listMyReopens(),
    async reopenReport(gameId, pid, until, by) { await ok(sb.from('report_reopens').upsert({ association_id: A(), game_id: gameId, pid: String(pid), until, by_email: by || null })); },
    // Past allocations opened again for 24 hours (migration 0030): one round's, or every round's for the list of past rounds.
    async getRoundReopen(rid) { const r = await ok(sb.from('round_reopens').select('until').eq('association_id', A()).eq('round_id', rid).maybeSingle()); return r ? r.until : null; },
    async listRoundReopens() { return (await ok(sb.from('round_reopens').select('round_id, until').eq('association_id', A()).gt('until', new Date().toISOString()))).map(r => ({ roundId: r.round_id, until: r.until })); },
    async reopenRound(rid, until, by) { await ok(sb.from('round_reopens').upsert({ association_id: A(), round_id: rid, until, by_email: by || null })); },
    async closeRound(rid) { await reach(sb.from('round_reopens').delete(COUNT).eq('association_id', A()).eq('round_id', rid), CLOSED); },
    async closeReport(gameId, pid) { await reach(sb.from('report_reopens').delete(COUNT).eq('association_id', A()).eq('game_id', gameId).eq('pid', String(pid)), CLOSED); },
    async deleteReport(gameId, pid, reason) { await ok(sb.rpc('remove_report', { aid: A(), gid: gameId, p: String(pid), reason })); },
    // ----- meetings (migration 0018) -----
    async listMeetings() { return (await all(() => sb.from('meetings').select(MEETING).eq('association_id', A()).order('meeting_date', { ascending: false }))).map(rowToMeeting); },
    async getMeetingKey(mid) { const r = await one(sb.from('meeting_keys').select('token').eq('association_id', A()).eq('meeting_id', mid)); return r ? r.token : ''; },
    async listMeetingAttendance(mid) { return (await all(() => { const q = sb.from('meeting_attendance').select('*').eq('association_id', A()); return mid ? q.eq('meeting_id', mid) : q; })).map(rowToAttendance); },     // no meeting: all of them
    async listAttendanceOf(email) { return (await all(() => sb.from('meeting_attendance').select('*').eq('association_id', A()).eq('email', String(email).toLowerCase()))).map(rowToAttendance); },
    async saveMeeting(m) {
      const row = meetingRow(A(), m);
      if (m.id) { await reach(sb.from('meetings').update(row, COUNT).eq('association_id', A()).eq('id', m.id)); return m.id; }
      // One form calls one meeting: it has its id from the start (newId), so the same press heard twice, or pressed again after an answer that never
      // came, finds the meeting there already. Two forms are two meetings, however alike.
      const aid = A(), id = m.newId || crypto.randomUUID().replaceAll('-', ''), there = () => one(sb.from('meetings').select(MEETING).eq('association_id', aid).eq('id', id));
      const r = await sb.from('meetings').insert({ ...row, id, created_by: me || null }, COUNT);
      if (r.error && r.error.code === '23505') { const was = rowToMeeting(await there()); if (!was) fail(r); if (JSON.stringify(meetingRow(aid, was)) !== JSON.stringify(row)) await reach(sb.from('meetings').update(row, COUNT).eq('association_id', aid).eq('id', id)); }
      else if (r.error && ['network', 'unknown'].includes(kindOf(dataError(r.error)))) { shared.forget(); if (!await there().catch(() => null)) fail(r); }
      else fail(r);
      track('meeting_called', aid);
      return id;
    },
    async deleteMeeting(mid) { await reach(sb.from('meetings').delete(COUNT).eq('association_id', A()).eq('id', mid), GONE); },
    async setMeetingStatus(mid, email, status) {
      await ok(sb.from('meeting_attendance').upsert({ association_id: A(), meeting_id: mid, email: String(email).toLowerCase(), officer_status: status || null }, { onConflict: 'association_id,meeting_id,email' }));
    },
    // Minutes (migration 0069): which meetings have them ('review' or 'published'), one meeting's, and saving them. seen: the version on screen.
    async listMinutes() { return new Map((await all(() => sb.from('meeting_minutes').select('meeting_id, published_at').eq('association_id', A()).order('meeting_id'))).map(r => [r.meeting_id, r.published_at ? 'published' : 'review'])); },
    async getMinutes(mid) { return one(sb.from('meeting_minutes').select('items, version, saved_by, saved_at, published_at').eq('association_id', A()).eq('meeting_id', mid)); },
    async saveMinutes(mid, items, publish, seen) { const r = await ok(sb.rpc('save_minutes', { aid: A(), mid, items, publish, seen })); track(publish ? 'minutes_published' : 'minutes_saved', A()); return r; },
    getMeeting: mid => view(A()).getMeeting(mid),
    listMyMeetings: email => view(A()).listMyMeetings(email),
    setMyMeetingReply: (mid, email, reply) => view(A()).setMyMeetingReply(mid, email, reply),
    checkInMeeting: (mid, token) => view(A()).checkInMeeting(mid, token),
    joinMeetingOnline: mid => view(A()).joinMeetingOnline(mid),
    async getSettings() { const r = await one(sb.from('association_settings').select('data').eq('association_id', A())); return (r && r.data) || {}; },
    // s: the parts to change, or a function: what is stored now → the parts to change (null: nothing). Each part is saved only while it is still what
    // that was worked out from (migration 0082), and the other parts are not touched.
    async saveSettings(s) {
      const aid = A();
      await changeRecord({ forgetShared: shared.forget }, { read: async () => { const r = await one(sb.from('association_settings').select('data').eq('association_id', aid)); return (r && r.data) || {}; },
        build: async now => ({ next: typeof s === 'function' ? await s(structuredClone(now)) : s }),
        save: async (next, now) => {
          const parts = Object.keys(next), r = await ok(sb.rpc('save_settings', { aid, changes: next, seen: Object.fromEntries(parts.filter(k => k in now).map(k => [k, now[k]])) }));
          if (r === 'none') throw nothingSaved('This was not saved. Your access may have changed. Reload the page and look.');
          if (r !== 'saved' && r !== 'changed') throw dataError({ message: NO_ANSWER });
          return r === 'saved';
        } });
    },

    // Members read the fixtures straight from the games tables (appointments are held back until a round is published).
    async saveFixtureList() {},
    // from: only the rounds that end on or after that date. No appointments: a fixture list never shows them.
    async listFixtureLists(from) {
      const rounds = (await ok(sb.rpc('fixture_rounds', { aid: A(), since: from || null }))).map(rowToRound);
      if (!rounds.length) return [];
      const gs = await all(() => sb.from('games').select(FIXTURE).eq('association_id', A()).in('round_id', rounds.map(x => x.id)).order('id'));
      const by = byRound(assemble(gs, []));
      return rounds.map(x => fixtureList(x, by.get(x.id) || []));
    },

    // ----- memberships across associations: membership only (association, active) -----
    async listMemberships(email) {
      const rows = await ok(sb.rpc('membership_lines', { p: email }));      // never another association's join answers
      return rows.map(rowToMembershipLine);
    },
  };
  };
  const store = build(client);
  store.forOp = id => build(tagged(client, id), id);
  store.forgetShared = shared.forget;
  return withReadCache(store, () => me, watch);
}

// The client with one save's number on every change it sends, counted (docs/TELEMETRY.md, section 7). Reads go as they are, and so do the
// PlayHQ function and file storage, which do not take the header.
export const OP_HEADER = 'x-su-op';
export function tagged(sb, id) {
  let n = 0;
  const mark = q => (q && typeof q.setHeader === 'function' ? q.setHeader(OP_HEADER, `${id}.${++n}`) : q);
  return { auth: sb.auth, storage: sb.storage, functions: sb.functions,
    rpc: (fn, ...a) => (READS.includes(fn) ? sb.rpc(fn, ...a) : mark(sb.rpc(fn, ...a))),
    from: t => { const q = sb.from(t); return { select: (...a) => q.select(...a), insert: (...a) => mark(q.insert(...a)), upsert: (...a) => mark(q.upsert(...a)), update: (...a) => mark(q.update(...a)), delete: (...a) => mark(q.delete(...a)) }; } };
}

// Reads that are asked for again within a few seconds (moving between pages and tabs) are answered from memory,
// and identical reads in flight at the same moment share one request. Any write, sign-in or association switch
// empties it, so the person's own changes always show straight away; other people's on a save, a refresh, or by js/fresh.js.
// Each caller gets its own copy of every row, so a page that edits what it was given cannot change what is kept.
const LOOKS = /^(is[A-Z]|my[A-Z]|use|init|remember|complete|playhq|importTurn|fixtures|useOrg|signOut)/;
const CACHED = ['getSeason', 'getOrg', 'getSettings', 'listRounds', 'listUmpires', 'listAvailability', 'listWithdrawals', 'getUmpire', 'getUmpireByPid', 'getRound', 'listMemberships',
  'listGames', 'gamesByRound', 'gamesOfPerson', 'gamesInDays', 'gamesWithIds', 'getAvailability', 'listMyOrgs', 'listStandings', 'getProfile', 'listJoinRequests', 'listJoinableOrgs', 'listFixtureLists', 'listReports', 'listMyReports', 'listReopens', 'listMyReopens',
  'listOfficers', 'listMeetings', 'membershipYearCounts', 'listMembershipYear', 'listYearsOf', 'myPastAssociations'];      // who came to a meeting is not kept: people check in while the page is open
// A read answered from a list already in memory (one member, or one umpire's availability, from the whole list).
const FROM_LIST = {
  getUmpireByPid: { list: 'listUmpires', args: () => [], pick: (all, [pid]) => all.find(u => String(u.pid) === String(pid)) || null },
  getRound: { list: 'listRounds', args: () => [], pick: (all, [id]) => all.find(r => r.id === id) || null },
  getUmpire: { list: 'listUmpires', args: () => [], pick: (all, [email]) => all.find(u => u.email === email) || null },
  getAvailability: { list: 'listAvailability', args: ([seasonId]) => [seasonId], pick: (all, [, email]) => all.find(a => a.email === email) || null },
};
export function withReadCache(store, who = () => '', watch = null) {
  // Every read is answered from memory once it has been read: nothing is read again by itself (but for the lists js/fresh.js checks when they are opened). The memory is
  // emptied by a save (so a person always sees their own change), by pull to refresh and by opening the app again.
  // Saves of availability, member details and allocations first read the latest copy and merge it field by field
  // (see merge.js); when someone else changed the same thing, the person is asked (store.onConflict).
  const cache = new Map();
  const bases = new Map();                     // the last copy of each record read from the database: what the screen was drawn from
  store.dataVersion = 0;                       // goes up whenever something is saved: a page kept from before it is out of date
  const fresh = v => v instanceof Map ? new Map([...v].map(([k, x]) => [k, fresh(x)])) : Array.isArray(v) ? v.map(x => (x && typeof x === 'object' && !Array.isArray(x) ? { ...x } : x)) : v && typeof v === 'object' ? { ...v } : v;
  const org = () => (store.org ? store.org.id : '');
  const keyOf = (name, args) => `${who()}|${org()}|${name}|${JSON.stringify(args)}`;
  const bkey = (...k) => [org(), ...k].join('|');
  const keep = (k, v) => bases.set(k, structuredClone(v));
  const remember = (name, args, v) => {
    try {
      if (name === 'listUmpires' && Array.isArray(v)) v.forEach(u => u && keep(bkey('u', u.email), u));
      if ((name === 'getUmpire' || name === 'getUmpireByPid') && v) keep(bkey('u', v.email), v);
      if (name === 'listAvailability' && Array.isArray(v)) v.forEach(a => a && keep(bkey('a', args[0], a.email), a));
      if (name === 'getAvailability') keep(bkey('a', args[0], args[1]), v || { seasonId: args[0], email: args[1], days: {} });
      if (name === 'listGames' && Array.isArray(v)) v.forEach(g => g && keep(bkey('g', args[0], g.id), g));
      if (/^games/.test(name) && v instanceof Map) v.forEach((gs, rid) => (gs || []).forEach(g => g && keep(bkey('g', rid, g.id), g)));
    } catch { /* a copy that cannot be kept is simply not checked */ }
  };
  const raw = {};
  let netFirst = 0;
  const readAt = new Map();                    // when each read that worked was last asked, for this person and association (js/fresh.js): a save does not make it forget
  const fromSaved = since => !!store.getSavedAnswer && store.getSavedAnswer().last >= since;      // no signal: an old answer is not a read that worked
  const load = (name, args, key) => {
    const hit = { at: Date.now(), p: Promise.resolve(raw[name].apply(store, args)) };
    hit.p.then(v => { hit.value = v; hit.has = true; if (!fromSaved(hit.at)) readAt.set(key, Math.max(hit.at, readAt.get(key) || 0)); remember(name, args, v); }, () => { if (cache.get(key) === hit) cache.delete(key); });
    cache.set(key, hit);
    return hit;
  };
  const writes = {};
  // How a save ends is told to whoever watches, under the name it has here. Not what only looks or keeps the app going.
  // While something is recorded, the save gets a number of its own and runs on a store that carries it.
  const told = (name, go) => { const op = watch && !LOOKS.test(name) && watch.recording() && store.forOp ? crypto.randomUUID() : undefined, end = watch && !LOOKS.test(name) && watch.save(name, op); if (!end) return go();
    let r; try { r = go(op && store.forOp(op)); } catch (e) { end(e); throw e; }
    return r && typeof r.then === 'function' ? r.then(v => { end(); return v; }, e => { end(e); throw e; }) : r; };
  for (const name of Object.keys(store)) {
    const fn = store[name];
    if (typeof fn !== 'function' || ['onAuth', 'storedSession', 'onConflict', 'onMerged', 'memberView', 'startContext', 'endStart', 'legalAtStart', 'sendFeedback', 'updateFeedback', 'telemetrySwitches', 'logUsage', 'supportReport', 'track', 'forOp', 'forgetShared', 'isAdmin'].includes(name)) continue;       // memberView only hands back a reader; feedback changes nothing the pages show
    if (CACHED.includes(name)) {
      raw[name] = fn;
      store[name] = (...args) => {
        const key = keyOf(name, args);
        let hit = cache.get(key);
        if (netFirst > 0 && !(hit && !hit.has)) return load(name, args, key).p.then(fresh);      // checking for changes: the network, and keep what it says
        if (hit && hit.has) return Promise.resolve(fresh(hit.value));
        const from = FROM_LIST[name];
        if (!hit && from) {
          const list = cache.get(keyOf(from.list, from.args(args)));
          if (list && list.has && Array.isArray(list.value)) return Promise.resolve(fresh(from.pick(list.value, args)));
        }
        if (!hit) hit = load(name, args, key);
        return hit.p.then(fresh);
      };
    } else if (!/^(get|list)/.test(name)) {
      // Anything else may change data: empty the memory before and after. A helper that answers straight away
      // (memberView hands back another association's reader) must keep doing so, not turn into a promise.
      writes[name] = store[name] = (...args) => {
        cache.clear(); store.dataVersion++;
        const r = told(name.replace(/Seen$/, ''), mine => (mine ? mine[name](...args) : fn.apply(store, args)));
        return r && typeof r.then === 'function' ? r.finally(() => { cache.clear(); store.dataVersion++; }) : r;
      };
    }
  }

  // Another association read as its member: its reads are kept and forgotten with the rest.
  const handOut = store.memberView;
  if (handOut) store.memberView = id => {
    const v = handOut.call(store, id);
    for (const name of Object.keys(v || {})) {
      const fn = v[name]; if (typeof fn !== 'function') continue;
      if (CACHED.includes(name)) v[name] = (...args) => {
        const key = `${who()}|as a member of ${id}|${name}|${JSON.stringify(args)}`; let hit = cache.get(key);
        if (netFirst > 0 && hit && hit.has) hit = null;
        if (!hit) { hit = { at: Date.now(), p: Promise.resolve(fn.apply(v, args)) }; hit.p.then(x => { hit.value = x; hit.has = true; }, () => { if (cache.get(key) === hit) cache.delete(key); }); cache.set(key, hit); }
        return hit.has ? Promise.resolve(fresh(hit.value)) : hit.p.then(fresh);
      };
      else if (!/^(get|list)/.test(name)) v[name] = (...args) => { cache.clear(); store.dataVersion++; const r = fn.apply(v, args); return r && typeof r.then === 'function' ? r.finally(() => { cache.clear(); store.dataVersion++; }) : r; };
    }
    return v;
  };

  // One list read again behind the scenes. What is in memory keeps answering until the new one is here, and stays if it does not come.
  // Two asking at once share one request. An answer from before something was saved here, or older than what is in memory, is not kept.
  const again = new Map();
  store.refetch = (name, ...args) => {
    const key = keyOf(name, args);
    if (again.has(key)) return again.get(key).then(fresh);
    const old = cache.get(key);
    if (old && !old.has) return old.p.then(fresh);              // it is being read for the first time at this moment
    if (store.forgetShared) store.forgetShared();
    const at = Date.now(), ver = store.dataVersion;
    const p = Promise.resolve(raw[name].apply(store, args)).then(v => {
      if (fromSaved(at)) throw Object.assign(new Error('no signal'), { kind: 'network' });
      if (ver !== store.dataVersion || at < (readAt.get(key) || 0)) return store[name](...args);
      readAt.set(key, at); cache.set(key, { at, p, value: v, has: true }); remember(name, args, v);
      return v;
    }).finally(() => again.delete(key));
    again.set(key, p);
    return p.then(fresh);
  };
  store.fetchedAt = (name, ...args) => readAt.get(keyOf(name, args)) || 0;

  // ----- saving over someone else's change -----
  const nameOfPid = pid => { for (const [k, u] of bases) if (k.startsWith(org() + '|u|') && String(u.pid) === String(pid)) return u.name || [u.firstName, u.lastName].filter(Boolean).join(' '); return 'Someone'; };
  const emailOfPid = pid => { for (const [k, u] of bases) if (k.startsWith(org() + '|u|') && String(u.pid) === String(pid)) return u.email; return ''; };
  const people = (alloc, date) => new Set(((alloc || {})[date] || []).filter(a => a && a.p).map(a => String(a.p)));
  const gameName = g => [g.grade, g.home && g.away && `${g.home.name} v ${g.away.name}`].filter(Boolean).join(': ');
  const byOf = g => (g && g.allocBy && g.allocBy.name) || 'Another admin';       // the admin who saved that game last
  const GUARDED = {
    saveAvailability: {
      kind: 'availability',
      base: ([a]) => bases.get(bkey('a', a.seasonId, a.email)),
      read: async ([a]) => { const r = store.getAvailabilityToSave ? await store.getAvailabilityToSave(a.seasonId, a.email) : { row: await raw.getAvailability.call(store, a.seasonId, a.email) }; return { ...r, row: r.row || { seasonId: a.seasonId, email: a.email, days: {} } }; },
      save: (merged, now) => (writes.saveAvailabilitySeen ? writes.saveAvailabilitySeen(merged, now.at) : writes.saveAvailability(merged).then(() => true)),
      key: ([a]) => bkey('a', a.seasonId, a.email),
    },
    saveUmpire: {
      kind: 'member',
      base: ([u]) => u && u.email && bases.get(bkey('u', u.email)),
      read: async ([u]) => { const row = store.getUmpireToSave ? await store.getUmpireToSave(u.email) : await raw.getUmpire.call(store, u.email);
        if (!row) throw nothingSaved(`${u.name || u.email} was taken off the members list meanwhile, so nothing was saved. Reload the page.`); return { row }; },
      save: (merged, now) => (writes.saveUmpireSeen ? writes.saveUmpireSeen(merged, now.row) : writes.saveUmpire(merged).then(() => true)),
      key: ([u]) => bkey('u', u.email),
    },
    saveGame: {
      kind: 'game',
      base: ([rid, g]) => g && bases.get(bkey('g', rid, g.id)),
      // Allocating someone new: are they still free that day, and still available?
      extra: async ([rid, g], base, merged) => {
        const out = [];
        for (const [date] of Object.entries(merged.alloc || {})) {
          const before = people(base.alloc, date);
          for (const pid of people(merged.alloc, date)) {
            if (before.has(pid)) continue;
            const who = nameOfPid(pid);
            for (const [k, other] of bases) {
              if (!k.startsWith(bkey('g', rid, '')) || !k.endsWith('|latest') || other.id === g.id) continue;
              const was = bases.get(k.slice(0, -'|latest'.length));
              if (people(other.alloc, date).has(pid) && !(was && people(was.alloc, date).has(pid))) out.push(`${who} has just been put on ${gameName(other) || 'another game'} that day by someone else.`);
            }
            const email = emailOfPid(pid);
            const ak = [...bases.keys()].find(k => k.startsWith(org() + '|a|') && k.endsWith('|' + email));
            if (email && ak && raw.getAvailability) {
              const season = ak.split('|')[2];
              const now = await raw.getAvailability.call(store, season, email).catch(() => null);
              const then = bases.get(ak);
              const no = av => Object.entries((av && av.days) || {}).some(([d, v]) => d.endsWith(date) && v === 'no');
              if (no(now) && !no(then)) out.push(`${who} has since said they are not available on that day.`);
            }
          }
        }
        return out;
      },
    },
  };
  // One game: the same merge, on the copy the database has at the moment it is saved (js/safe-save.js).
  if (writes.saveGame) store.saveGame = async (rid, g) => {
    const gd = GUARDED.saveGame, base = gd.base([rid, g]);
    if (!base || store.mergeOff) return writes.saveGame(rid, g);
    let merged = null, others = false;
    await changeGames(store.getGamesToSave ? store : { listGames: id => raw.listGames.call(store, id), saveGames: (id, [x]) => writes.saveGame(id, x) }, rid, [g.id], async (latest, all) => {
      if (!latest || (latest.removed && !base.removed && !g.removed)) throw Object.assign(new Error(`${latest ? byOf(latest) : 'Someone else'} took this game off the board meanwhile, so your change to it was not saved.`), { reload: true });
      all.forEach(x => keep(bkey('g', rid, x.id) + '|latest', x));
      const m = merge3(base, g, latest);
      merged = m.merged; others = m.theirs.length > 0;
      return { game: merged, by: byOf(latest), lines: [...m.conflicts.map(c => describe('game', c, nameOfPid, { by: byOf(latest), fixture: gameName(latest) })), ...await gd.extra([rid, g], base, merged)] };
    }, async (lines, by) => {
      const go = store.onConflict ? await store.onConflict({ kind: 'game', lines, by }) : true;
      if (!go) { cache.clear(); store.dataVersion++; }
      return go;
    });
    keep(bkey('g', rid, g.id), merged);
    return { merged, theirs: others };
  };
  // A member and someone's answers: what was changed here is put on the copy stored at the moment of saving, and the database makes the save only
  // while it still is that copy. Somebody else's change beside it stays; the same thing changed by both is asked about, and nothing is saved until then.
  const changeOne = async (gd, mine, base, { read, save, done }) => {
    let theirs = false;
    const merged = await changeRecord(store, { read, save,
      build: async now => { const m = merge3(base, mine, now.row); theirs = m.theirs.length > 0; return { next: m.merged, lines: m.conflicts.map(c => describe(gd.kind, c, nameOfPid, {})) }; },
      ask: async lines => { const go = store.onConflict ? await store.onConflict({ kind: gd.kind, lines, by: '' }) : true; if (!go) { cache.clear(); store.dataVersion++; } return go; } });
    done(merged);
    if (theirs && store.onMerged) setTimeout(() => store.onMerged({ kind: gd.kind }), 0);      // show their change too
    return { merged, theirs };
  };
  for (const [name, gd] of Object.entries(GUARDED)) {
    const write = writes[name];
    if (!write || name === 'saveGame') continue;
    store[name] = async (...args) => {
      const base = gd.base(args);
      if (!base || store.mergeOff) return write(...args);           // nothing read before (a new record): saved as it is
      return changeOne(gd, args[0], base, { read: () => gd.read(args), save: gd.save, done: merged => keep(gd.key(args), merged) });
    };
  }

  // Saving many games at once (Clear All, Auto-Allocate) is the officer's own change: what they saved is now what they have
  // read, so their next save of one of those games is not mistaken for a clash with it.
  if (writes.saveGames) {
    const bulk = writes.saveGames;
    store.saveGames = async (rid, games, ...rest) => {
      const r = await bulk(rid, games, ...rest);
      (games || []).forEach(g => g && g.id != null && keep(bkey('g', rid, g.id), g));
      return r;
    };
  }

  // Another association's reader (an umpire's cards on My Availability): its availability saves are checked the same way.
  if (typeof store.memberView === 'function') {
    const makeView = store.memberView;
    store.memberView = id => {
      const v = makeView.call(store, id);
      if (!v || typeof v.saveAvailability !== 'function') return v;
      const seen = new Map();
      const g = { ...v };
      g.getAvailability = async (sid, email) => { const r = await v.getAvailability(sid, email); seen.set(sid + '|' + email, structuredClone(r || { seasonId: sid, email, days: {} })); return r; };
      g.saveAvailability = async a => {
        const k = a.seasonId + '|' + a.email, base = seen.get(k), go = mine => (mine ? mine.memberView(id) : v);
        try {
          if (!base || store.mergeOff || !v.getAvailabilityToSave) { await told('saveAvailability', mine => go(mine).saveAvailability(a)); seen.set(k, structuredClone(a)); return { merged: a, theirs: false }; }
          return await changeOne(GUARDED.saveAvailability, a, base, { done: merged => seen.set(k, structuredClone(merged)),
            read: async () => { const r = await v.getAvailabilityToSave(a.seasonId, a.email); return { ...r, row: r.row || { seasonId: a.seasonId, email: a.email, days: {} } }; },
            save: (merged, now) => told('saveAvailability', mine => go(mine).saveAvailabilitySeen(merged, now.at)) });
        } finally { cache.clear(); store.dataVersion++; }
      };
      // A report sent to another association: the pages kept from before it (Appointments, Statistics) are out of date.
      if (typeof v.saveReport === 'function') g.saveReport = async r => { try { return await told('saveReport', mine => (mine ? mine.memberView(id) : v).saveReport(r)); } finally { cache.clear(); store.dataVersion++; } };
      for (const k of ['setMyMeetingReply', 'checkInMeeting', 'joinMeetingOnline'])      // meetings: the same
        if (typeof v[k] === 'function') g[k] = async (...a) => { try { return await told(k, mine => (mine ? mine.memberView(id) : v)[k](...a)); } finally { cache.clear(); store.dataVersion++; } };
      return g;
    };
  }
  store.refreshData = () => { cache.clear(); bases.clear(); store.dataVersion++; };      // pull to refresh: read everything again
  store.clearMemory = () => cache.clear();
  // While a check for other people's changes runs, reads go to the network (and refresh the memory).
  store.fromNetwork = async fn => { netFirst++; try { return await fn(); } finally { netFirst--; } };
  // The copy of a game that changes by others are told apart from (a draft kept on this device remembers the one it started from).
  store.setGameBase = (rid, g) => { if (g && g.id != null) keep(bkey('g', rid, g.id), g); };
  store.forgetBases = () => bases.clear();                                 // forget what was read, without counting as a change
  return store;
}

// The saved copy of this person's reads, and nothing else (sw.js keeps it, each answer under who asked). For when their sign-in is kept but
// can't be renewed without a signal: it asks no server, so it needs no sign-in and gives no access to anything but what this device already has.
export const savedFetch = (id, cacheStore = typeof caches !== 'undefined' ? caches : null) => async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url), method = String(init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
  url.searchParams.set('su-person', id);
  const own = method === 'GET' && cacheStore && await cacheStore.match(url.href, { cacheName: 'tu-data-v2', ignoreVary: true });
  const hit = own && globalThis.stillGood(own) ? own : method === 'GET' && cacheStore && await globalThis.coveringAnswer(await cacheStore.open('tu-data-v2'), url.href);
  if (!hit) throw Object.assign(new TypeError('Failed to fetch'), { code: 'ABORT_ERR' });      // as without a signal: nothing was sent, and trying again is no use
  return hit;
};

// The same database read asked for twice within a few seconds (start-up asks for another association's details from several
// places at once) goes out once and every asker gets a copy of the answer. Any save empties it, so nobody reads around
// their own change, and after the few seconds every read is fresh again.
export function makeSharedFetch(base, { ttlMs = 3000, now = () => Date.now() } = {}) {
  const seen = new Map();
  const ask = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
    if (method !== 'GET') { seen.clear(); return base(input, init); }
    if (!/\/rest\/v1\//.test(url) || (init.signal && init.signal.aborted)) return base(input, init);
    const hdrs = new Headers(init.headers || (typeof input === 'object' ? input.headers : undefined));
    const key = url + '|' + (hdrs.get('accept') || '') + '|' + (hdrs.get('authorization') || '');
    const hit = seen.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.p.then(r => r.clone());
    const p = Promise.resolve(base(input, init));
    const entry = { at: now(), p };
    seen.set(key, entry);
    p.then(r => { if (!r || !r.ok || (r.headers && r.headers.get('x-su-saved'))) seen.delete(key); }, () => seen.delete(key));      // a saved copy is not handed on: there may be a signal by then
    return p.then(r => r.clone());
  };
  ask.forget = () => seen.clear();
  return ask;
}

// Database functions are all asked with POST. These only read, so no answer from one leaves nothing in doubt (tests/saves.test.mjs keeps the list whole).
export const READS = ['association_cards', 'association_site', 'fixture_rounds', 'former_rounds', 'legal_version', 'membership_lines', 'membership_year_counts', 'my_association', 'my_meeting', 'my_past_associations', 'my_terms', 'own_associations', 'start_context'];
export const isChange = url => { const m = /\/rest\/v1\/(?:(rpc)\/)?([a-z_]+)/.exec(url); return !!m && !(m[1] && READS.includes(m[2])); };

// The telemetry's own request: it also gets through while the page closes, is not asked again, and nobody waits for it.
const quietFetch = (input, init) => fetch(input, { ...init, keepalive: true });

// A phone that has been asleep keeps connections that no longer work: a request on one waits for ever, and the page waits
// with it. So every request has a time limit. A read that gets no answer is tried once more on a fresh connection; a save
// or a sign-in request is not repeated (it may have got through), it just fails with a message the app can show.
export function makeTimedFetch(base = (...a) => fetch(...a), { firstMs = 10000, retryMs = 25000, writeMs = 60000, authMs = 10000, refreshMs = 60000 } = {}) {
  const once = (input, init, ms) => new Promise((resolve, reject) => {
    const ctl = new AbortController();
    const caller = init && init.signal;
    let timedOut = false;
    const onCaller = () => ctl.abort();
    const done = () => { clearTimeout(timer); if (caller) caller.removeEventListener('abort', onCaller); };
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, ms);
    if (caller) { if (caller.aborted) ctl.abort(); else caller.addEventListener('abort', onCaller, { once: true }); }
    base(input, { ...init, signal: ctl.signal }).then(
      r => { done(); resolve(r); },
      e => { done(); reject(timedOut ? Object.assign(new Error('The server did not answer in time'), { name: 'TimeoutError' }) : e); });
  });
  return (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
    // Renewing the session is given longer than other sign-in calls. The server swaps the refresh token for a new one the
    // moment it gets the request; if this side gives up and asks again with the old one more than 10 seconds later,
    // Supabase takes that for a stolen token and ends the whole session. A slow answer is better than a lost session.
    if (/\/auth\/v1\/token\?.*grant_type=refresh_token/.test(url)) return once(input, init, refreshMs);
    if (/\/auth\/v1\//.test(url)) return once(input, init, authMs);
    // A change that was sent and got no answer may have been made: that is not "could not reach the server". (No signal at all: not sent.)
    if (method !== 'GET' && method !== 'HEAD') return once(input, init, writeMs).catch(e => {
      if (!isChange(url) || (typeof navigator !== 'undefined' && navigator.onLine === false)) throw e;
      throw Object.assign(new Error('no answer to a change'), { name: NO_ANSWER, cause: e });
    });
    return once(input, init, firstMs).catch(e => { if (init.signal && init.signal.aborted) throw e; return once(input, init, retryMs); });
  };
}

// One line for each thing both changed, in words.
function describe(kind, c, nameOfPid, ctx = {}) {
  const v = x => x === 'yes' ? 'Available' : x === 'no' ? 'Not available' : x == null || x === '' ? 'blank' : String(x);
  const day = d => { try { return new Date(d + 'T00:00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }); } catch { return d; } };
  const parts = c.path.split('/').slice(1);
  if (kind === 'availability' && parts[0] === 'days') {
    const d = (/(\d{4}-\d{2}-\d{2})/.exec(parts[1]) || [])[1];
    return `${d ? day(d) : parts[1]}: they now say ${v(c.theirs)}; you chose ${v(c.mine)}.`;
  }
  if (kind === 'game' && parts[0] === 'alloc') {
    const [, date, i, field] = parts;
    if (field && field !== 'p') return '';                                  // the name next to the person: same slot, said once
    const slot = `${ctx.fixture ? ctx.fixture + ', ' : ''}${day(date)}, umpire ${Number(i) + 1}`;
    const who = ctx.by || 'Another admin';
    return c.theirs == null ? `${slot}: ${who} has emptied it.` : `${slot}: ${who} put ${field ? nameOfPid(c.theirs) : 'someone'} there.`;
  }
  if (kind === 'game' && parts[0] === 'allocBy') return '';                  // who saved it last is only a note, never a clash
  const label = parts.join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, x => x.toUpperCase());
  return `${label}: someone else changed it to ${v(c.theirs)}; you have ${v(c.mine)}.`;
}
