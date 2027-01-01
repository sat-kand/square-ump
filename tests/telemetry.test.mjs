// The app's own record of faults, failed saves, screens and steps (js/telemetry.js): what it keeps, what it never keeps, and that it is
// never in the way. The database's half is in supabase/tests/rls.sql.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createTelemetry, screenOf, framesOf, resultOf, isFault, watchFaults, watchWorker } from '../js/telemetry.js';
import { deviceInfo } from '../js/device.js';
import { dataError, nothingSaved } from '../js/errors.js';
import { trailLine, changed } from '../js/views-feedback.js';
import { createSupabaseStore, withReadCache } from '../js/store-supabase.js';

const MINUTES5 = 5 * 60000;
const ALL = { errors: true, usage: true, diagnostics: true };
// A telemetry whose clock, timers and answers the test holds. how: what the database answers ('lost': nothing).
function make({ sw = ALL, who = 'a@x.test', how = async () => ALL, storage = new Map(), path = '/allocate' } = {}) {
  let t = 1e12, n = 0; const sent = [], timers = [], at = { path };
  const ss = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) };
  const tm = createTelemetry({ now: () => t, uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, ss, later: (f, ms) => timers.push([t + ms, f]), device: () => ({ form: 'phone' }), build: { env: 'staging', version: 'abcdef1' }, path: () => at.path, online: () => at.online !== false });
  const w = { tm, sent, storage, at, how, timers, wait: async ms => { t += ms; for (const x of timers.splice(0)) (x[0] <= t ? x[1]() : timers.push(x)); await settle(); } };
  tm.connect(async (visit, items) => { sent.push({ visit, items }); return w.how(visit, items); });
  if (who) tm.person(who, sw);
  return w;
}
const settle = () => new Promise(r => setTimeout(r, 5));
const names = w => w.sent.flatMap(s => s.items.map(i => i.name || i.fault));
const typeError = (msg = 'Cannot read properties of undefined (reading \'Jo Citizen jo@x.test\')') => { const e = new TypeError(msg); e.stack = `TypeError: ${msg}\n    at saveDraft (https://www.squareump.com.au/js/views-admin.js:560:12)\n    at async HTMLButtonElement.onclick (https://www.squareump.com.au/js/ui.js:77:9)\n    at https://evil.example/x.js:1:1`; return e; };

test('records go together, not one by one, and nothing goes before a switch is on', async () => {
  const w = make(); w.tm.opened(900); w.tm.screen('/allocate', 120); w.tm.screen('/round/r1'); w.tm.step('round_published', { aid: 'au' });
  assert.equal(w.sent.length, 0); await w.wait(MINUTES5); assert.equal(w.sent.length, 1); assert.deepEqual(names(w), ['app_open', 'screen_viewed', 'screen_viewed', 'round_published']);
  assert.deepEqual([w.sent[0].visit.env, w.sent[0].visit.version, w.sent[0].visit.schema, w.sent[0].visit.form], ['staging', 'abcdef1', 1, 'phone']);
  for (const sw of [{}, null, { usage: false, errors: false }]) { const off = make({ sw }); off.tm.opened(); off.tm.screen('/my'); off.tm.fault(typeError()); off.tm.save('saveMeeting')(typeError()); await off.wait(60000); assert.equal(off.sent.length, 0); }
});

test('each switch works alone; one turned off in the database stops an app that is open', async () => {
  const e = make({ sw: { errors: true } }); e.tm.screen('/my'); e.tm.save('saveMeeting')(nothingSaved('x')); e.tm.fault(typeError()); await e.wait(MINUTES5); assert.deepEqual(names(e), ['operation_failed', 'caught']);
  const u = make({ sw: { usage: true } }); u.tm.screen('/my'); u.tm.fault(typeError()); await u.wait(MINUTES5); assert.deepEqual(names(u), ['screen_viewed']);
  const k = make(); k.how = async () => ({ errors: false, usage: false }); k.tm.screen('/my'); await k.wait(MINUTES5); k.tm.screen('/stats'); k.tm.fault(typeError()); await k.wait(60000); assert.equal(k.sent.length, 1);
  assert.equal(make({ sw: { errors: true } }).tm.offers(), false); assert.equal(make({ sw: { usage: false } }).tm.step('round_published'), false, 'then the store counts it the old way');
});

test('nothing typed, no name, address, message or outside line is ever in a record', async () => {
  const secret = /jo|citizen|x\.test|evil|squareump\.com|token|secret|Cannot read|\?/i;
  const w = make({ path: '/checkin/au/m1/secret-token' }); w.tm.screen('/checkin/au/m1/secret-token'); w.tm.screen('/member/jo@x.test'); w.tm.fault(typeError(), 'uncaught');
  w.tm.save('saveUmpire', undefined)(dataError({ code: '23505', message: 'duplicate key (email)=(jo@x.test)' })); w.tm.save('saveMeeting')(dataError({ code: '42P01', message: 'relation "jo" does not exist' }));
  const odd = new Error('x'); odd.name = 'Jo Citizen <jo@x.test>'; odd.code = 'jo@x.test'; odd.kind = 'unexpected'; odd.stack = 'at f (https://a/js/app.js:1:2)'; w.tm.fault(odd);
  await w.wait(MINUTES5); assert.ok(w.sent[0].items.length >= 6); assert.doesNotMatch(JSON.stringify(w.sent), secret); assert.doesNotMatch(JSON.stringify(w.tm.diagnostics()), secret);
  assert.equal(w.sent[0].items[0].screen, 'check_in');
});

test('a fault carries our own files, functions and lines; an extension’s is not ours', async () => {
  const w = make(); w.tm.fault(typeError(), 'uncaught'); const ext = new TypeError('x'); ext.stack = 'TypeError: x\n    at a (chrome-extension://abc/js2/content.js:1:1)'; w.tm.fault(ext, 'uncaught'); w.tm.fault('a string', 'rejection'); await w.wait(3000);
  assert.equal(w.sent[0].items.length, 1); const f = w.sent[0].items[0];
  assert.deepEqual([f.fault, f.severity, f.error, f.place, f.stack], ['uncaught', 'error', 'TypeError', 'views-admin.js:saveDraft', 'views-admin.js:560:12 saveDraft\nui.js:77:9 HTMLButtonElement.onclick']);
  assert.deepEqual(framesOf({ stack: 'saveDraft@https://x/js/views-admin.js:5:6\n@https://x/js/app.js:7:8' }).map(x => x.at), ['views-admin.js:5:6', 'app.js:7:8'], 'Safari and Firefox write it their own way');
});

test('a line without a function names none: never a piece of an address', () => {
  const at = l => framesOf({ stack: 'Error: x\n' + l })[0];
  for (const l of ['    at https://www.squareump.com.au/js/install.js:56:9', '    at async https://www.squareump.com.au/js/install.js:56:9', '@https://www.squareump.com.au/js/install.js:56:9', 'https://www.squareump.com.au/js/install.js:56:9']) assert.equal(at(l).fn, '', l);
  assert.equal(at('    at async saveDraft (https://www.squareump.com.au/js/a.js:5:1)').fn, 'saveDraft'); assert.equal(at('    at Object.go [as onclick] (https://www.squareump.com.au/js/a.js:5:1)').fn, 'Object.go'); assert.equal(at('saveDraft@https://www.squareump.com.au/js/a.js:5:1').fn, 'saveDraft');
});

test('ordinary answers are not faults: a refusal in our words, a missing field, no signal, a row that was gone', () => {
  for (const [e, result, fault] of [[dataError({ code: 'P0001', message: 'This meeting is over.' }), 'refused', false], [dataError({ code: '42501', message: 'Only a Full Admin can do that.' }), 'refused', false], [dataError({ code: '23514', message: 'violates check constraint' }), 'invalid', false],
    [nothingSaved('x'), 'nothing', false], [dataError({ message: 'TypeError: Failed to fetch' }), 'network', false], [dataError({ message: 'UnknownOutcome: x' }), 'unknown', false], [Object.assign(new Error(''), { quiet: true }), 'stopped', false],
    [dataError({ code: '42501', message: 'new row violates row-level security policy for table "games"' }), 'refused', true], [dataError({ code: '42P01', message: 'relation does not exist' }), 'failed', true], [typeError(), 'failed', true]])
    assert.deepEqual([resultOf(e), isFault(e)], [result, fault], e.message);
});

test('a fault that repeats is one record that counts; ten different ones a visit; and the sender failing is not a fault', async () => {
  const w = make(); for (let i = 0; i < 1000; i++) w.tm.fault(typeError()); await w.wait(MINUTES5); await w.wait(MINUTES5);
  const mine = w.sent.flatMap(s => s.items); assert.ok(mine.length <= 14, `${mine.length} records for a loop of 1,000`); assert.equal(mine.reduce((n, x) => n + x.times, 0), 1000, 'none is lost from the count'); assert.ok(w.sent.length <= 3);
  const many = make(); for (let i = 0; i < 40; i++) { const e = typeError(); e.stack = e.stack.replace('saveDraft', 'f' + i); many.tm.fault(e); } await many.wait(MINUTES5); assert.equal(many.sent.flatMap(s => s.items).length, 10); 
  const e = typeError(); const same = make(); same.tm.fault(e, 'save'); same.tm.fault(e, 'caught'); await same.wait(MINUTES5); assert.equal(same.sent[0].items.length, 1, 'told by the save and again by the console: one');
  const bad = make({ how: async () => { throw typeError(); } }); bad.tm.fault(typeError()); for (let i = 0; i < 9; i++) await bad.wait(MINUTES5); assert.ok(bad.sent.every(s => s.items.length === 1));
});

test('no answer: once more under the same ids, then let go; three in a row and it is quiet; offline nothing is tried', async () => {
  const w = make({ how: async () => { throw new Error('down'); } }); w.tm.screen('/my'); await w.wait(MINUTES5); w.tm.screen('/stats'); await w.wait(MINUTES5);
  assert.equal(w.sent.length, 2); assert.equal(w.sent[0].items[0].id, w.sent[1].items[0].id, 'the same record, so it is kept once'); assert.ok(w.sent[1].items[0].ago >= 20);
  for (let i = 0; i < 20; i++) { w.tm.screen('/s' + i); await w.wait(MINUTES5); } assert.equal(w.sent.length, 3, 'no storm');
  const off = make(); off.at.online = false; off.tm.screen('/my'); await off.wait(MINUTES5); assert.equal(off.sent.length, 0); off.at.online = true; off.tm.flush(); await settle(); assert.equal(off.sent.length, 1);
});

test('it holds 50 records at most, and lets a screen go before a fault', async () => {
  const w = make(); w.at.online = false; w.tm.fault(typeError()); for (let i = 0; i < 300; i++) w.tm.screen('/member/' + i);
  w.at.online = true; await w.tm.flush(); const items = w.sent[0].items; assert.equal(items.length, 50); assert.equal(items[0].fault, 'caught');
  w.tm.screen('/my'); await w.wait(MINUTES5); assert.equal(w.sent[1].visit.dropped, 0); assert.equal(w.sent[0].visit.dropped, 251);
});

test('a screen drawn again is one view, going back to it is another; after 30 minutes it is a new visit', async () => {
  const w = make(); for (const p of ['/my', '/my', '/my', '/stats', '/my']) w.tm.screen(p); await w.wait(MINUTES5); assert.deepEqual(w.sent[0].items.map(i => i.screen), ['my_availability', 'my_statistics', 'my_availability']);
  w.tm.back(); await w.wait(29 * 60000); w.tm.back(); await w.wait(MINUTES5); const first = w.sent[0].visit.id; assert.equal(w.sent.length, 1);
  await w.wait(31 * 60000); w.tm.back(); w.tm.screen('/my'); await w.wait(MINUTES5); assert.notEqual(w.sent[1].visit.id, first); assert.deepEqual(w.sent[1].items.map(i => i.name), ['app_open', 'screen_viewed']);
  const reload = make({ storage: w.storage }); reload.tm.screen('/my'); await reload.wait(MINUTES5); assert.equal(typeof reload.sent[0].visit.id, 'string');
});

test('what a person starts is counted once until it is done', async () => {
  const w = make({ path: '/round/r1' }); for (let i = 0; i < 5; i++) w.tm.begin('board_started'); w.tm.step('round_published'); w.tm.begin('board_started'); await w.wait(MINUTES5);
  assert.deepEqual(names(w), ['board_started', 'round_published', 'board_started']);
});

test('another person, or another association: nothing of the last one is left in a report', async () => {
  const w = make(); w.tm.place('au'); w.tm.screen('/allocate'); const end = w.tm.save('saveMeeting', 'op-1'); w.tm.fault(typeError());
  w.tm.place('bu'); assert.deepEqual(w.tm.diagnostics().trail, []); end(null); assert.deepEqual(w.tm.diagnostics().trail, [], 'a save begun in the last association ends unmentioned');
  w.tm.screen('/members'); assert.equal(w.tm.diagnostics().trail.length, 1); await w.wait(MINUTES5); assert.deepEqual(w.sent.flatMap(s => s.items).map(i => i.aid), ['au', 'au', 'bu'], 'each record keeps the association it happened in');
  const visit = w.tm.visitId(); w.tm.screen('/reports'); w.tm.person('b@x.test', ALL); assert.deepEqual(w.tm.diagnostics().trail, []); await w.wait(MINUTES5); assert.equal(w.sent.length, 1, 'what was waiting under the last person is not sent under the next'); assert.notEqual(w.tm.visitId(), visit);
  w.tm.screen('/my'); w.tm.person(''); assert.deepEqual(w.tm.diagnostics().trail, []); assert.equal(w.storage.get('su-visit'), undefined);
  const again = make(); again.tm.place('au'); again.tm.screen('/my'); again.tm.person('a@x.test', ALL); again.tm.place('au'); assert.equal(again.tm.diagnostics().trail.length, 1, 'the same person announced again changes nothing');
});

test('two tabs keep their own visits, and an answer for the last person changes nothing for the next', async () => {
  const a = make({ storage: new Map() }), b = make({ storage: new Map() }); a.tm.screen('/my'); b.tm.screen('/my'); await a.wait(MINUTES5); await b.wait(MINUTES5); assert.equal(a.sent.length + b.sent.length, 2);
  let let_go; const w = make({ how: () => new Promise(r => { let_go = r; }) }); w.tm.screen('/my'); await w.wait(MINUTES5); w.tm.person('b@x.test', { usage: true, errors: true }); let_go({ errors: false, usage: false }); await settle(); assert.equal(w.tm.step('round_published'), true);
});

test('what went wrong before signing in, or before the app could start, waits for a sign-in in the same tab: five lines, no more', async () => {
  const storage = new Map([['su-early', JSON.stringify([{ fault: 'start', severity: 'error', error: 'SyntaxError', op: 'boot' }])]]);
  const w = make({ who: '', storage, path: '/signin' }); w.tm.person(''); for (let i = 0; i < 9; i++) w.tm.save('verifyCode')(dataError({ message: 'TypeError: Failed to fetch' })); w.tm.screen('/signin'); await w.wait(60000); assert.equal(w.sent.length, 0);
  assert.equal(JSON.parse(storage.get('su-early')).length, 5); w.tm.person('a@x.test', ALL); assert.equal(storage.get('su-early'), undefined); await w.wait(MINUTES5); assert.deepEqual(names(w), ['start', ...Array(4).fill('operation_failed')]);
  const off = make({ who: '', storage: new Map([['su-early', '[{"fault":"start"}]']]) }); off.tm.person('a@x.test', {}); await off.wait(MINUTES5); assert.equal(off.sent.length, 0);
});

test('a browser that refuses session storage still starts the app: the telemetry keeps this page only', async () => {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage'); Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('denied'); } });
  try { await import('../js/telemetry.js?refused'); const t = createTelemetry({ build: { env: 'staging' }, later: () => 0, path: () => '/my', online: () => true, device: () => ({}) }), sent = []; t.connect(async (v, i) => { sent.push(...i); return ALL; }); t.person('a@x.test', ALL); t.screen('/my'); t.flush(); await settle(); assert.equal(sent.length, 1); }
  finally { if (was) Object.defineProperty(globalThis, 'sessionStorage', was); else delete globalThis.sessionStorage; }
});

test('nothing in it can throw into the app, whatever it is given', () => {
  const w = make(); w.tm.connect(null); const odd = Object.defineProperty(new Error('x'), 'stack', { get() { throw new Error('no'); } });
  for (const f of ['person', 'place', 'opened', 'back', 'screen', 'step', 'begin', 'fault', 'flush', 'diagnostics']) for (const x of [undefined, null, {}, odd, Symbol('x'), 1n]) assert.doesNotThrow(() => w.tm[f](x), f);
  assert.doesNotThrow(() => w.tm.save(Symbol('x'))(odd));
});

test('faults nobody caught, and those only written to the console, are told; the console still gets them', () => {
  let sent = 0; const on = {}, said = [], told = []; const w = { addEventListener: (k, f) => { on[k] = f; }, console: { error: (...a) => said.push(a), warn: (...a) => said.push(a) }, document: { addEventListener() {} } };
  watchFaults({ fault: (e, how) => told.push(how), flush: () => { sent++; }, back() {}, step() {} }, w); on.error({ error: typeError() }); on.error({ message: 'Script error.' }); on.unhandledrejection({ reason: typeError() }); w.console.error('could not', typeError()); w.console.warn('just words'); on.pagehide(); assert.equal(sent, 1, 'leaving the site sends what waits');
  assert.deepEqual(told, ['uncaught', 'rejection', 'caught']); assert.equal(said.length, 2);
});

// ----- the store and the pages -----
test('the store tells how each save ends, under its own name, and passes the answer on untouched', async () => {
  const told = []; const watch = { recording: () => true, save: op => e => told.push([op, resultOf(e)]) };
  const s = withReadCache({ org: { id: 'au' }, listRounds: async () => [], saveMeeting: async () => 'm1', deleteMeeting: async () => { throw nothingSaved('gone'); }, isAdmin: async () => true, useOrg: async () => null, playhqTurn: async () => null }, () => 'a', watch);
  assert.equal(await s.saveMeeting({}), 'm1'); await assert.rejects(s.deleteMeeting('m'), /gone/); await s.isAdmin('a'); await s.useOrg('au'); await s.listRounds(); await s.playhqTurn();
  assert.deepEqual(told, [['saveMeeting', 'ok'], ['deleteMeeting', 'nothing']]);
  const broken = withReadCache({ org: { id: 'au' }, saveMeeting: async () => 'm1' }, () => 'a', createTelemetry({ ss: null, now: () => { throw new Error('clock'); } })); assert.equal(await broken.saveMeeting({}), 'm1', 'a broken telemetry never stops a save');
});

// ----- one save, followed through (x-su-op) -----
// A client that writes down each change with its header, answers as slowly as it is told, and fails when it is told.
async function traced({ recording = true, slow = () => 0, fail = () => null } = {}) {
  const sent = [], ends = [];
  const q = (what, row) => { let head = null; const run = async () => { const n = sent.push([what, head, row]); await new Promise(r => setTimeout(r, slow(what, n))); const error = fail(what, n); return error ? { data: null, error } : { data: what.startsWith('select') ? [{ id: 'r1', data: {} }] : what === 'rpc save_games' ? row.items.length : what === 'rpc change_round' ? true : what === 'rpc publish_round' ? { published: true } : what === 'rpc own_associations' ? [{ id: 'au', name: 'A', plan: 'active', config: {} }] : null, error: null, count: 1 }; };
    const p = new Proxy({}, { get: (_, k) => (k === 'then' ? (a, b) => run().then(a, b) : k === 'setHeader' ? (name, v) => { assert.equal(name, 'x-su-op'); head = v; return p; } : () => p) }); return p; };
  const client = { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) }, rpc: (fn, a) => q('rpc ' + fn, a), from: t => Object.fromEntries(['select', 'insert', 'upsert', 'update', 'delete'].map(o => [o, row => q(`${o} ${t}`, row)])) };
  const watch = { recording: () => recording, step: (name, x) => { ends.push(['step', name, x.opId]); return true; }, fault() {}, save: (op, id) => e => ends.push([op, id, resultOf(e)]) };
  const s = await createSupabaseStore({ url: 'u', anonKey: 'k' }, { createClient: () => client, watch }); await s.useOrg('au'); sent.length = 0;
  return { s, sent, ends };
}
const idOf = h => h && h.slice(0, 36);

test('every change of one save carries its number, counted; reads carry none; another save has another', async () => {
  const { s, sent, ends } = await traced(); await s.saveGames('r1', Array.from({ length: 250 }, (_, i) => ({ id: 'g' + i, days: [], alloc: {} }))); await s.listRounds(); await s.publishRound('r1', {}, []); await s.saveRound({ id: 'r1', title: 'T' });
  const heads = sent.filter(x => /^rpc save_games/.test(x[0])).map(x => x[1]); assert.deepEqual(heads.map(x => x.slice(37)), ['1', '2', '3']); assert.equal(new Set(heads.map(idOf)).size, 1);
  assert.ok(sent.some(x => x[0] === 'select rounds')); for (const x of sent) if (/^select|own_associations/.test(x[0])) assert.equal(x[1], null, 'a read is not a change');
  const round = sent.find(x => x[0] === 'rpc publish_round')[1], later = sent.find(x => x[0] === 'rpc change_round')[1]; assert.notEqual(idOf(later), idOf(round)); assert.notEqual(idOf(round), idOf(heads[0]));
  assert.deepEqual(ends.filter(x => x[0] !== 'step'), [['saveGames', idOf(heads[0]), 'ok'], ['publishRound', idOf(round), 'ok'], ['saveRound', idOf(later), 'ok']]); assert.deepEqual(ends.find(x => x[0] === 'step'), ['step', 'round_published', idOf(round)], 'and what is recorded as done has the same number');
});

test('saves at the same moment never take each other’s number, however slowly each is answered', async () => {
  const { s, sent, ends } = await traced({ slow: (_, n) => (n * 7919) % 23 });
  await Promise.all([...Array.from({ length: 12 }, (_, i) => s.saveGames('r1', Array.from({ length: 201 }, (_, k) => ({ id: `s${i}-${k}`, days: [], alloc: {} })))), ...Array.from({ length: 8 }, (_, i) => s.saveMeeting({ id: 'm' + i, title: 't' + i }))]);
  const by = new Map(); for (const [what, h, row] of sent) if (h) (by.get(idOf(h)) || by.set(idOf(h), []).get(idOf(h))).push(what === 'rpc save_games' ? row.items[0].game.id.split('-')[0] : row.title);
  assert.equal(by.size, 20); for (const list of by.values()) assert.equal(new Set(list).size, 1, 'one number, one save'); assert.deepEqual([...by.values()].map(l => l.length).sort(), [...Array(8).fill(1), ...Array(12).fill(3)]); assert.equal(new Set(ends.map(x => x[1])).size, 20);
});

test('part of a save, and one without an answer, still say which save it was; nothing is recorded: no number at all', async () => {
  const half = await traced({ fail: (w, n) => (w === 'rpc save_games' && n === 2 ? { message: 'UnknownOutcome: no answer to a change' } : null) }); const games = Array.from({ length: 201 }, (_, i) => ({ id: 'g' + i, days: [], alloc: {} }));
  await assert.rejects(half.s.saveGames('r1', games), e => e.opId === idOf(half.sent[0][1])); assert.deepEqual(half.ends, [['saveGames', idOf(half.sent[0][1]), 'unknown']]); assert.equal(half.sent.length, 2, 'the third part is not sent after that');
  await half.s.saveGames('r1', games); assert.notEqual(idOf(half.sent[2][1]), idOf(half.sent[0][1]), 'trying again is a save of its own');
  const off = await traced({ recording: false }); await off.s.saveGames('r1', games); assert.ok(off.sent.length === 3 && off.sent.every(x => x[1] === null));
});

test('a save in another association, from its card, has its number too', async () => {
  const { s, sent, ends } = await traced(); await s.memberView('bu').saveAvailability({ seasonId: 's', email: 'a@x.test', days: {} }); await s.memberView('bu').saveReport({ gameId: 'g', pid: 'p', email: 'a@x.test' });
  assert.deepEqual(sent.filter(x => /^upsert/.test(x[0])).map(x => idOf(x[1])), ends.filter(x => x[0] !== 'step').map(x => x[1])); assert.deepEqual(ends.filter(x => x[0] !== 'step').map(x => x[0]), ['saveAvailability', 'saveReport']);
});

test('its own request is not a save: no memory emptied, nothing shared, and it goes through while the page closes', async () => {
  const real = globalThis.fetch, seen = []; let opts; globalThis.fetch = async (u, i) => { seen.push([u, i.keepalive]); return new Response('{}'); };
  try { const s = await createSupabaseStore({ url: 'https://x.supabase.co', anonKey: 'k' }, { createClient: (u, k, o) => { opts = o; return { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) }, rpc: async () => ({ data: ALL }) }; } });
    const v = s.dataVersion; assert.deepEqual(await s.logUsage({}, []), ALL); assert.equal(s.dataVersion, v); await opts.global.fetch('https://x.supabase.co/rest/v1/rpc/log_usage', { method: 'POST' }); assert.deepEqual(seen, [['https://x.supabase.co/rest/v1/rpc/log_usage', true]]);
  } finally { globalThis.fetch = real; }
});

test('every name, screen and word the app can send is on the database’s list, and only telemetry.js knows how', () => {
  const dir = new URL('../js/', import.meta.url), js = readdirSync(dir).filter(f => /\.js$/.test(f) && !/^vendor/.test(f)).map(f => [f, readFileSync(new URL(f, dir), 'utf8')]);
  const sql = readFileSync(new URL('../supabase/migrations/0071_telemetry.sql', import.meta.url), 'utf8'), known = new Set([...sql.slice(sql.indexOf('insert into event_names'), sql.indexOf('on conflict (name)')).matchAll(/\('([a-z_]+)', '(?:open|view|start|done|failed)'/g)].map(m => m[1]));
  const used = new Set(js.flatMap(([, s]) => [...s.matchAll(/(?:telemetry\.(?:begin|step)\(|\btrack\(|t\.step\(|add\(\{ name: )([^)}]*)/g)].flatMap(m => [...m[1].matchAll(/'([a-z]+_[a-z_]+)'/g)].map(x => x[1]))));
  assert.ok(used.size >= 20, [...used].join()); for (const n of used) assert.ok(known.has(n), `${n} is not in event_names`); for (const n of known) assert.ok(used.has(n), `nothing sends ${n}`);
  for (const p of ['/', '/round/x', '/checkin/a/b/c', '/nowhere']) assert.match(screenOf(p), /^[a-z_]{2,24}$/);
  for (const [f, s] of js) if (!['telemetry.js', 'store-supabase.js'].includes(f)) assert.doesNotMatch(s, /log_usage|logUsage\(/, f);
  assert.doesNotMatch(readFileSync(new URL('telemetry.js', dir), 'utf8').replace(/^\s*\/\/.*$/gm, ''), /\.message\b/, 'an error’s words are never read');
});

test('what a device is: only what the browser says truthfully', () => {
  const d = (ua, o) => { const x = deviceInfo(ua, { width: 390, height: 844, ...o }); return [x.form, x.os, x.osMajor, x.browser, x.browserMajor, x.mode].join(' '); };
  assert.equal(d('Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1', { app: true }), 'phone iOS 19 Safari 19 installed');
  assert.equal(d('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'), 'phone Android  Chrome 143 browser', 'Chrome no longer says which Android');
  assert.equal(d('Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Safari/537.36'), 'tablet Android 14 Samsung Internet 28 browser');
  assert.equal(d('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15', { touchMac: true }), 'tablet iPadOS  Safari 19 browser');
  assert.equal(d('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0'), 'desktop Windows  Edge 143 browser');
  assert.equal(d(''), 'desktop Other  Other  browser');
});

test('the installed app says so: on Android and a computer by how it is shown, on an iPhone by its own word', async () => {
  const { thisDevice } = await import('../js/device.js'), was = ['navigator', 'matchMedia', 'innerWidth', 'innerHeight'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const put = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true }); put('innerWidth', 390); put('innerHeight', 844);
  try { for (const [shown, standalone, mode] of [[true, undefined, 'installed'], [false, true, 'installed'], [false, false, 'browser']]) { put('matchMedia', q => ({ matches: shown && /standalone/.test(q) })); put('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', standalone }); assert.equal(thisDevice().mode, mode); } }
  finally { for (const [k, d] of was) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k]; }
});

test('an ordinary visit is one or two requests; only a fault is sent at once', async () => {
  const w = make(); w.tm.opened(900); for (let m = 0; m < 4; m++) { w.tm.screen('/s' + m); await w.wait(60000); } assert.equal(w.sent.length, 0, 'four minutes of ordinary use');
  w.tm.flush(); await settle(); assert.equal(w.sent.length, 1, 'put away'); await w.wait(10 * 60000); assert.equal(w.sent.length, 1, 'nothing new, nothing sent');
  const f = make(); f.tm.screen('/my'); await f.wait(1000); f.tm.fault(typeError()); await f.wait(3000); assert.equal(f.sent.length, 1); assert.ok(f.sent[0].items[1].fault); assert.equal(f.sent[0].items.length, 2, 'a fault does not wait for the slower turn, and takes along what is there');
  await f.wait(MINUTES5); assert.equal(f.sent.length, 1, 'and that slower turn is not a second request');
});

test('the list in a bug report says how each save ended, and never calls a failed one saved', () => {
  const save = result => trailLine({ what: 'save', name: 'saveMeeting', result, ago: 80 });
  assert.equal(save('ok'), '1 min before · save meeting · done'); assert.equal(save('unknown'), '1 min before · save meeting · no answer');
  for (const r of ['nothing', 'refused', 'invalid', 'network', 'unknown', 'failed', 'stopped', 'something new']) assert.doesNotMatch(save(r), /· (saved|done)$/);
  assert.equal(trailLine({ what: 'fault', name: 'TypeError', place: 'a.js:b', ago: 3 }), '3 s before · error: TypeError · a.js:b');
});

// ----- what was found in review (docs/TELEMETRY.md, section 11) -----
const sentAs = w => w.sent.flatMap(s => s.items.map(i => [i.name || 'fault', i.aid, i.screen].join(' ')));
for (const [how, end, kept] of [['fails', typeError, ['operation_failed A meetings', 'fault A meetings']], ['is refused by the database', () => nothingSaved('Gone'), ['operation_failed A meetings']], ['gets no answer', () => dataError({ message: 'Failed to fetch', name: 'UnknownOutcome' }), null], ['is saved', () => undefined, []]])
  test(`a save begun in one association that ${how} after they moved to another belongs to the first`, async () => {
    const w = make({ path: '/meetings' }); w.tm.place('A'); const done = w.tm.save('saveMeeting', 'op1'); w.at.path = '/round/r1'; w.tm.place('B'); w.tm.screen('/round/r1'); w.sent.length = 0;
    done(end()); if (!end()) w.tm.step('meeting_called', { aid: 'A', opId: 'op1' }); w.tm.flush(); await settle();
    const got = sentAs(w).filter(x => !x.startsWith('screen_viewed')); if (kept && kept.length) assert.deepEqual(got, kept); for (const x of got) assert.match(x, / A meetings$/);
    assert.deepEqual(w.tm.diagnostics().trail.map(x => x.what + ' ' + x.name), ['screen board'], 'nothing of A in a report about B');
  });
for (const next of ['', 'b@x.test'])
  test(`a save still under way when ${next ? 'someone else signs in' : 'they sign out'} is nobody else's`, async () => {
    const w = make(); w.tm.place('A'); const one = w.tm.save('saveMeeting', 'op1'), two = w.tm.save('saveRound', 'op2'), then = w.tm.here();
    w.tm.person(''); if (next) { w.tm.person(next, ALL); w.tm.place('A'); }
    const e = typeError(); one(e); const late = typeError(); late.opId = 'op2'; w.tm.fault(late, 'read'); w.tm.fault(typeError(), 'read', { at: then }); two();
    assert.equal(w.tm.step('round_published', { aid: 'A', opId: 'op2' }), true, 'nor counted the old way, under the next name');
    w.tm.person('c@x.test', ALL); w.tm.flush(); await settle(); await w.wait(MINUTES5); assert.deepEqual(names(w), []); assert.equal(w.storage.has('su-early'), false); assert.deepEqual(w.tm.diagnostics().trail, []);
  });

test('signing out sends what was waiting, under the name of who did it, and waits for nothing', async () => {
  const w = make(); w.tm.screen('/meetings'); const visit = w.tm.visitId(); w.tm.flush(); w.tm.person('');
  assert.equal(w.sent.length, 1, 'on its way before the next line runs'); assert.equal(w.sent[0].visit.id, visit || w.sent[0].visit.id); w.tm.person('b@x.test', ALL); w.tm.screen('/my'); w.tm.flush(); await settle(); await w.wait(MINUTES5);
  assert.notEqual(w.sent.at(-1).visit.id, w.sent[0].visit.id, 'the next person has a visit of their own'); assert.equal(names(w).length, 2);
  const lost = make({ how: async () => { throw new Error('offline'); } }); lost.tm.screen('/meetings'); lost.tm.flush(); lost.tm.person(''); lost.tm.person('b@x.test', ALL); lost.how = async () => ALL; await settle(); lost.tm.screen('/my'); await lost.wait(MINUTES5); assert.equal(lost.sent.at(-1).items.length, 1, 'what did not get through is not sent again as the next person');
  const thrown = make({ how: () => { throw new Error('no session'); } }); thrown.tm.screen('/meetings'); assert.doesNotThrow(() => { thrown.tm.flush(); thrown.tm.person(''); });
});

test('all eight ways the switches can stand: what is held, and what is sent', async () => {
  for (let k = 0; k < 8; k++) {
    const sw = { errors: !!(k & 1), usage: !!(k & 2), diagnostics: !!(k & 4) }, w = make({ sw, how: async () => sw }); w.tm.place('A');
    w.tm.screen('/meetings'); w.tm.save('saveMeeting', 'op1')(typeError()); w.tm.flush(); await settle(); await w.wait(MINUTES5);
    assert.deepEqual(names(w), [...(sw.usage ? ['screen_viewed'] : []), ...(sw.errors ? ['operation_failed', 'save'] : [])], JSON.stringify(sw));
    assert.equal(w.tm.diagnostics().trail.length > 0, sw.diagnostics, 'the steps before a report: only where one can attach them'); assert.equal(w.tm.recording(), k > 0);
    // Turned off while the app is open: what waits is let go at the next answer.
    if (sw.usage || sw.errors) { w.how = async () => ({ errors: false, usage: false }); w.tm.screen('/my'); w.tm.fault(typeError('y')); w.tm.flush(); await settle(); w.sent.length = 0; w.tm.screen('/stats'); w.tm.save('saveRound', 'op3')(typeError('z')); await w.wait(MINUTES5); assert.equal(w.sent.length, 0); }
  }
  const unknown = make({ sw: undefined, how: async () => ({}) }); unknown.tm.person('d@x.test', undefined); unknown.tm.screen('/my'); unknown.tm.fault(typeError()); await unknown.wait(MINUTES5); assert.equal(unknown.sent.length, 0, 'switches that could not be read are off');
});

test('someone under 18 is not in the usage, not even sent to be left out, and not in the old counts', async () => {
  const w = make({ sw: { ...ALL, out: true } }); w.tm.screen('/my'); assert.equal(w.tm.step('availability_saved', { aid: 'A' }), true); w.tm.save('saveMeeting', 'op1')(typeError()); await w.wait(MINUTES5); assert.deepEqual(names(w), ['operation_failed', 'save']);
  const told = make({ how: async () => ({ errors: true, usage: false, out: true }) }); told.tm.screen('/my'); told.tm.flush(); await settle(); assert.equal(told.tm.step('availability_saved'), true); told.tm.screen('/stats'); await told.wait(MINUTES5); assert.equal(told.sent.length, 1);
});

test('each go at a piece of work has its own number', async () => {
  const w = make({ path: '/round/r1' }); w.tm.place('A'); const runs = () => w.sent.flatMap(s => s.items).filter(i => i.run).map(i => [i.name, i.run]);
  w.tm.begin('board_started'); w.tm.step('minutes_saved'); w.at.path = '/meetings'; w.at.path = '/round/r1'; w.tm.begin('board_started');       // left and came back: the same go
  w.at.path = '/round/r2'; w.tm.begin('board_started'); const op = w.tm.save('saveRound', 'op1'); w.tm.step('board_saved'); w.at.path = '/round/r1'; op(); w.tm.step('round_published', { aid: 'A', opId: 'op1' });       // r2 ends while r1 is on screen
  w.tm.step('round_published', { aid: 'A' }); w.tm.begin('board_started');                                                                       // r1 ends, and is changed again
  w.at.path = '/meetings'; w.tm.begin('meeting_started', undefined, { again: true }); w.tm.begin('meeting_started', undefined, { again: true }); w.tm.step('meeting_called', { aid: 'A' }); w.tm.flush(); await settle();
  const r = runs(), [a, b] = [r[0][1], r[1][1]]; assert.deepEqual(r.map(x => x[0]), ['board_started', 'board_started', 'board_saved', 'round_published', 'round_published', 'board_started', 'meeting_started', 'meeting_started', 'meeting_called']);
  assert.notEqual(a, b); assert.equal(r[2][1], b); assert.equal(r[3][1], b); assert.equal(r[4][1], a); assert.ok(![a, b].includes(r[5][1])); assert.equal(r[8][1], r[7][1]); assert.notEqual(r[6][1], r[7][1]);
});

test('without signal the time is kept, and what is more than a day old is let go', async () => {
  const w = make(); w.at.online = false; w.tm.screen('/my'); await w.wait(3 * 3600000); w.tm.screen('/stats'); w.at.online = true; w.tm.flush(); await settle(); assert.deepEqual(w.sent[0].items.map(i => i.ago), [10800, 0]);
  const old = make(); old.at.online = false; old.tm.screen('/my'); await old.wait(25 * 3600000); old.at.online = true; old.tm.screen('/stats'); old.tm.flush(); await settle(); assert.equal(old.sent[0].items.length, 1); assert.equal(old.sent[0].visit.dropped, 1);
});

test('a service worker that cannot be registered, or cannot save its files, is a fault; without signal, or replaced by a newer one, it is not', async () => {
  const worker = () => { const l = {}; return { state: 'installing', addEventListener: (k, f) => { l[k] = f; }, go(s) { this.state = s; l.statechange(); } }; };
  const run = async f => { const w = make(); f(w.tm); await w.wait(5000); return w.sent.flatMap(s => s.items.map(i => i.fault + ' ' + i.op)); };
  assert.deepEqual(await run(t => watchWorker(null, t, () => true)), ['worker register']); assert.deepEqual(await run(t => watchWorker(null, t, () => false)), []);
  assert.deepEqual(await run(t => { const i = worker(); watchWorker({ installing: i, addEventListener() {} }, t, () => true); i.go('redundant'); }), ['worker install']);
  assert.deepEqual(await run(t => { const i = worker(); watchWorker({ installing: i, addEventListener() {} }, t, () => true); i.go('installed'); i.go('activated'); i.go('redundant'); }), []);
});

test('a missing line in the change history is only told as no change where the history could show one', () => {
  const at = '2026-12-28T03:00:00Z', base = { at, history_from: '2026-12-20T00:00:00Z', changes: [{ op_id: 'x', table: 'rounds', action: 'UPDATE', rows: 3 }], unnumbered: 0, last_kept: {} }, save = (name, more = {}) => ({ what: 'save', name, op: 'y', ago: 60, result: 'unknown', ...more });
  assert.equal(changed(save('saveRound', { op: 'x' }), base), '3 rounds changed'); assert.equal(changed(save('saveRound'), base), 'no change found in the history');
  assert.match(changed(save('saveAvailability'), base), /^not in the change history$/); assert.match(changed(save('saveAvailability'), { ...base, last_kept: { saveAvailability: '2026-12-28T02:59:01Z' } }), /last kept at .*: by this save or a later one/); assert.match(changed(save('saveProfile'), { ...base, last_kept: { saveProfile: '2026-12-27T02:59:01Z' } }), /before this/);
  assert.match(changed(save('saveRound'), { ...base, history_from: '2026-12-28T02:59:30Z' }), /too long ago/); assert.match(changed(save('saveRound'), { ...base, unnumbered: 2 }), /2 changes of theirs around then had no number/);
  for (const n of ['saveAvailability', 'saveProfile', 'uploadLogo', 'checkInMeeting']) assert.doesNotMatch(changed(save(n), base), /no change/);
});

test('every screen has a place among the words the database counts by', () => {
  const sql = readFileSync(new URL('../supabase/migrations/0075_small_exact_totals.sql', import.meta.url), 'utf8'), words = [.../when 'screens' then array\[([\s\S]*?)\]/.exec(sql)[1].matchAll(/'(\w+)'/g)].map(m => m[1]);
  const src = readFileSync(new URL('../js/telemetry.js', import.meta.url), 'utf8'), names = [...src.slice(src.indexOf('const SCREENS'), src.indexOf('export const screenOf')).matchAll(/\/, '(\w+)'\]/g)].map(m => m[1]); assert.ok(names.length > 20);
  assert.deepEqual([...new Set([...names, 'other'])].filter(x => !words.includes(x)), []); assert.equal(new Set(words).size, words.length); assert.ok(words.length < 63);
});
