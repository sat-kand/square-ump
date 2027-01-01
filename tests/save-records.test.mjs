// A member, someone's answers, the umpires each grade gets, and a meeting: two people saving at once, in both orders and across each other, and
// an answer that never came (MEM-7, MEM-8, AVL-1, AVL-4, ALC-2, MTG-1). The store's own code on a small database that behaves as the real one
// does: a change reaches the rows that match, and says how many. The rules about who may are in supabase/tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSupabaseStore } from '../js/store-supabase.js';
import { BUSY, UNSURE, rememberGrades, onto } from '../js/safe-save.js';

const copy = x => structuredClone(x), KEYS = { memberships: ['association_id', 'email'], people: ['email'], availability: ['association_id', 'season_id', 'email'], meetings: ['association_id', 'id'], association_settings: ['association_id'], invite_details: ['association_id', 'email'] };
/** between: run just before the next change arrives. lose: the next change is made, and its answer is lost; drop: it never arrives. */
function database(tables = {}) {
  const db = { memberships: [], people: [], availability: [], meetings: [], association_settings: [], associations: [{ id: 'a', name: 'A', plan: 'active', config: {} }, { id: 'b', name: 'B', plan: 'active', config: {} }], ...copy(tables), sent: [], between: [], lose: 0, drop: 0, down: false };
  const NET = { data: null, count: null, error: { message: 'TypeError: Failed to fetch' } }, same = (t, x, y) => KEYS[t].every(k => x[k] === y[k]);
  const query = (t, op, body, o = {}) => {
    const has = []; let most = Infinity, from = 0;
    const run = async () => {
      const rows = (db[t] ||= []), hit = () => rows.filter(r => has.every(f => f(r)));
      if (op === 'select') { if (db.down) return NET; db.sent.push(['read', t]); return { data: hit().slice(from, from + most).map(copy), error: null }; }
      const b = db.between.shift(); if (b) await b(db); if (db.drop) { db.drop--; return NET; }
      db.sent.push([op, t, body && copy(body)]); let n = 0, error = null;
      if (op === 'update') for (const r of hit()) { Object.assign(r, copy(body)); n++; }
      if (op === 'delete') { const gone = hit(); n = gone.length; db[t] = rows.filter(r => !gone.includes(r)); }
      if (op === 'insert' || op === 'upsert') { const had = rows.find(r => same(t, r, body)); if (!had) { rows.push(copy(body)); n = 1; } else if (op === 'insert') error = { code: '23505', message: 'duplicate key value violates unique constraint' }; else if (!o.ignoreDuplicates) { Object.assign(had, copy(body)); n = 1; } }
      if (db.lose) { db.lose--; return { ...NET, error: { message: 'UnknownOutcome' } }; }
      return { data: null, error, count: o.count ? n : null };
    };
    const q = { eq: (k, v) => (has.push(r => r[k] === v), q), is: (k, v) => (has.push(r => (r[k] ?? null) === v), q), in: (k, v) => (has.push(r => v.includes(r[k])), q), lte: () => q, gte: () => q, order: () => q, limit: n => (most = n, q), range: (x, y) => (from = x, most = y - x + 1, q), setHeader: () => q, then: (x, y) => run().then(x, y) };
    return q;
  };
  db.open = async (me = 'admin@x.test', org = 'a') => {
    const client = { auth: { onAuthStateChange: f => { setTimeout(() => f('INITIAL_SESSION', { user: { email: me } }), 0); return { data: { subscription: { unsubscribe() {} } } }; } },
      from: t => ({ select: () => query(t, 'select'), insert: (b, o) => query(t, 'insert', b, o), upsert: (b, o) => query(t, 'upsert', b, o), update: (b, o) => query(t, 'update', b, o), delete: o => query(t, 'delete', null, o) }),
      rpc: async (fn, a) => {
        if (fn === 'own_associations') return { data: db.associations.filter(x => a.ids.includes(x.id)).map(copy), error: null };
        if (fn !== 'save_settings') return { data: null, error: null };
        const b = db.between.shift(); if (b) await b(db); let row = db.association_settings.find(x => x.association_id === a.aid); if (!row) db.association_settings.push(row = { association_id: a.aid, data: {} });       // as migration 0082 does it
        if (Object.keys(a.changes).some(k => JSON.stringify(row.data[k]) !== JSON.stringify(a.seen[k]))) return { data: 'changed', error: null }; Object.assign(row.data, copy(a.changes)); db.sent.push(['settings', copy(a.changes)]); return { data: 'saved', error: null };
      } };
    const s = await createSupabaseStore({ url: 'u', anonKey: 'k' }, { createClient: () => client }); await new Promise(r => setTimeout(r, 2)); await s.useOrg(org); s.onConflict = async x => { s.asked = [...(s.asked || []), ...x.lines]; return s.goes ?? false; }; return s;
  };
  return db;
}
const member = more => ({ association_id: 'a', email: 'ann@x.test', pid: 'p1', active: true, approved: true, membership: 'full', renewed_year: 2026, ...more }), ANN = 'ann@x.test';
const line = db => db.memberships.find(m => m.email === ANN);

// ===== a member
test('[MEM-7] [MEM-8] one admin suspends, another renews: both stay, in either order, and when they cross', async () => {
  const suspend = s => s.getUmpire(ANN).then(u => () => s.saveUmpire({ ...u, suspended: true })), renew = s => s.getUmpire(ANN).then(u => () => s.saveUmpire({ ...u, renewedYear: 2027 }));
  for (const how of ['suspend first', 'renew first', 'the other comes in between']) {
    const db = database({ memberships: [member()] }), one = await suspend(await db.open()), two = await renew(await db.open('other@x.test'));
    if (how === 'suspend first') { await one(); await two(); } else if (how === 'renew first') { await two(); await one(); } else { db.between.push(async () => { await two(); }); await one(); }
    assert.deepEqual([line(db).suspended, line(db).renewed_year, line(db).membership], [true, 2027, 'full'], how);
    for (const [op, , body] of db.sent.filter(x => x[0] === 'update')) assert.equal(Object.keys(body).length, 1, `${op}: only what was changed is sent`);
  }
});

test('[MEM-8] both change the same thing: it is shown, nothing is saved until they choose, and then theirs or mine', async () => {
  for (const goes of [false, true]) {
    const db = database({ memberships: [member()] }), s = await db.open(); s.goes = goes; const u = await s.getUmpire(ANN); line(db).membership = 'life';
    const save = s.saveUmpire({ ...u, membership: 'student' }); if (goes) await save; else await assert.rejects(save, e => e.quiet);
    assert.match(s.asked[0], /Membership: someone else changed it to life; you have student/); assert.equal(line(db).membership, goes ? 'student' : 'life');
  }
  // It changes once more between the question and the save: asked about again, not saved over.
  const db = database({ memberships: [member()] }), s = await db.open(); s.goes = true; const u = await s.getUmpire(ANN); line(db).membership = 'life'; db.between.push(d => { line(d).membership = 'honorary'; });
  await s.saveUmpire({ ...u, membership: 'student' }); assert.deepEqual(s.asked.map(x => /to (\w+);/.exec(x)[1]), ['life', 'honorary']); assert.equal(line(db).membership, 'student');
});

test('[MEM-9] taken off the list meanwhile: they are not put back, and the admin is told', async () => {
  const db = database({ memberships: [member()] }), s = await db.open(), u = await s.getUmpire(ANN); db.memberships = [];
  await assert.rejects(s.saveUmpire({ ...u, renewedYear: 2027 }), /was taken off the members list meanwhile/); assert.equal(db.memberships.length, 0);
});

test('what is stored can’t be looked at: nothing is saved, and it says so', async () => {
  const db = database({ memberships: [member()], availability: [{ association_id: 'a', season_id: 's', email: ANN, data: { seasonId: 's', email: ANN, days: {} }, updated_at: '2027-01-01T00:00:00Z' }] }), s = await db.open(), u = await s.getUmpire(ANN), a = await s.getAvailability('s', ANN); db.down = true; db.sent.length = 0;
  await assert.rejects(s.saveUmpire({ ...u, suspended: true }), { message: UNSURE }); await assert.rejects(s.saveAvailability({ ...a, days: { x: 'no' } }), { message: UNSURE }); assert.deepEqual(db.sent, []);
});

test('[MEM-3] two admins add the same person at once: one line, and the second’s details are put on it, not instead of it', async () => {
  const db = database(), s = await db.open(); db.between.push(d => d.memberships.push(member({ suspended: true }))); await s.saveUmpire({ pid: 'p2', email: ANN, name: 'Ann', active: true, membership: 'student' });
  assert.equal(db.memberships.length, 1); assert.deepEqual([line(db).pid, line(db).membership, line(db).suspended], ['p1', 'student', true]);
});

test('[PRO-1] a person’s own details: only what they changed on this device is sent', async () => {
  const own = { email: ANN, name: 'Ann', phone: '1', address: 'Old' }, db = database({ memberships: [member({ people: own })], people: [own] }), s = await db.open(ANN), u = await s.getUmpire(ANN);
  await s.saveUmpire({ ...u, phone: '2' }); assert.deepEqual(db.sent.filter(x => x[0] !== 'read'), [['update', 'people', { phone: '2' }]]);
  db.people[0].phone = '9'; db.sent.length = 0; await assert.rejects(s.saveUmpire({ ...u, phone: '3' }), e => e.quiet); assert.match(s.asked[0], /Phone: someone else changed it to 9; you have 3/); assert.equal(db.people[0].phone, '9', 'changed on another device: not written over unseen');
});

// ===== answers
const sheet = days => ({ association_id: 'a', season_id: 's', email: ANN, data: { seasonId: 's', email: ANN, days, picks: [{ gameId: 'g1' }] }, updated_at: '2027-01-01T00:00:00Z' });
test('[AVL-1] [AVL-4] the umpire and an admin answer different days at the same moment: both stay, on the open association and on another’s card', async () => {
  for (const via of ['open', 'card']) for (const how of ['before', 'between']) {
    const db = database({ availability: [sheet({ 'k:2099-01-03': 'yes' })] }), s = await db.open(ANN, via === 'open' ? 'a' : 'b'), v = via === 'open' ? s : s.memberView('a'), a = await v.getAvailability('s', ANN);
    const theirs = d => { const r = d.availability[0]; r.data.days['k:2099-01-10'] = 'no'; r.updated_at = '2027-01-01T00:00:05Z'; }; if (how === 'before') theirs(db); else db.between.push(theirs);
    await v.saveAvailability({ ...a, days: { ...a.days, 'k:2099-01-03': 'no' } });
    assert.deepEqual([db.availability[0].data.days, db.availability[0].data.picks], [{ 'k:2099-01-03': 'no', 'k:2099-01-10': 'no' }, [{ gameId: 'g1' }]], `${via}, ${how}`); assert.equal((await v.getAvailability('s', ANN)).days['k:2099-01-10'], 'no', 'and it shows');
  }
});
test('[AVL-4] the same day answered by both: asked, and nothing is saved when they go back', async () => {
  for (const via of ['open', 'card']) { const db = database({ availability: [sheet({})] }), s = await db.open(ANN, via === 'open' ? 'a' : 'b'), v = via === 'open' ? s : s.memberView('a'), a = await v.getAvailability('s', ANN); Object.assign(db.availability[0], { updated_at: '2027-01-01T00:00:09Z' }).data.days['k:2099-01-03'] = 'no';
    await assert.rejects(v.saveAvailability({ ...a, days: { 'k:2099-01-03': 'yes' } }), e => e.quiet); assert.match(s.asked[0], /they now say Not available; you chose Available/); assert.equal(db.availability[0].data.days['k:2099-01-03'], 'no'); }
});
test('[AVL-1] the first answers of two devices at once: neither is lost', async () => {
  const db = database(), s = await db.open(ANN); await s.getAvailability('s', ANN); db.between.push(d => d.availability.push(sheet({ 'k:2099-01-10': 'yes' }))); await s.saveAvailability({ seasonId: 's', email: ANN, days: { 'k:2099-01-03': 'no' } });
  assert.deepEqual(db.availability.map(x => x.data.days), [{ 'k:2099-01-10': 'yes', 'k:2099-01-03': 'no' }]);
});
test('someone who changes it every time: after five turns it says so, and the answer is not called saved', async () => {
  const db = database({ availability: [sheet({})] }), s = await db.open(ANN), a = await s.getAvailability('s', ANN); let n = 0; for (let i = 0; i < 6; i++) db.between.push(d => { d.availability[0].updated_at = new Date(1e12 + n++).toISOString(); });
  await assert.rejects(s.saveAvailability({ ...a, days: { 'k:2099-01-03': 'no' } }), { message: BUSY }); assert.deepEqual(db.availability[0].data.days, {}); assert.equal(n, 5);
});

// ===== umpires per grade
test('[ALC-2] two admins set different grades at once: both are remembered, with the other settings beside them', async () => {
  for (const how of ['one after the other', 'across']) { const db = database({ association_settings: [{ association_id: 'a', data: { slotsByGrade: { One: 1 }, puGames: { x: 'r' } } }] }), s = await db.open(), t = await db.open(), was = (await s.getSettings()).slotsByGrade;
    if (how === 'across') { db.between.push(() => rememberGrades(t, was, { Two: 2 })); await rememberGrades(s, was, { Three: 1 }); } else { await rememberGrades(t, was, { Two: 2 }); await rememberGrades(s, was, { Three: 1 }); }
    assert.deepEqual(db.association_settings[0].data, { slotsByGrade: { One: 1, Two: 2, Three: 1 }, puGames: { x: 'r' } }); assert.equal(s.asked, undefined); }
});
test('[ALC-2] the same grade: shown, and kept as theirs or changed to mine; the other grades are saved either way', async () => {
  for (const goes of [false, true]) { const db = database({ association_settings: [{ association_id: 'a', data: { slotsByGrade: { One: 1 } } }] }), s = await db.open(); s.goes = goes; const was = (await s.getSettings()).slotsByGrade; db.association_settings[0].data.slotsByGrade.One = 0;
    await rememberGrades(s, was, { One: 2, Two: 1 }); assert.match(s.asked.join(), /^One: someone else set 0 umpires a game for the next rounds; you have 2\.$/); assert.deepEqual(db.association_settings[0].data.slotsByGrade, { One: goes ? 2 : 0, Two: 1 }); }
});
test('a list kept by key: what was not changed here stays as it is now', () => {
  assert.deepEqual(onto({ a: [1], b: [2], d: [4] }, { a: [1], b: [0] }, { a: [9], c: [3] }), { a: [9], d: [4], c: [3] }); assert.deepEqual(onto(null, null, { a: 1 }), { a: 1 });
});

// ===== a meeting
const MEET = { title: 'Pre-season', date: '2099-02-01', start: '19:30', mode: 'in_person', venue: 'Hall', audience: 'all' };
test('[MTG-1] the answer is lost after the meeting was called: it is found, and there is one', async () => {
  const db = database(), s = await db.open(); db.lose = 1; const id = await s.saveMeeting({ ...MEET, newId: 'm1' }); assert.equal(id, 'm1'); assert.deepEqual(db.meetings.map(m => m.id), ['m1']);
});
test('[MTG-1] no signal to look with either: it says so; pressed again, still one, with what the form says by then', async () => {
  const db = database(), s = await db.open(), m = { ...MEET, newId: 'm1' }; db.lose = 1; db.down = true; await assert.rejects(s.saveMeeting(m), /may or may not have been saved/); db.down = false;
  await s.saveMeeting(m); assert.equal(db.sent.filter(x => x[0] === 'update').length, 0, 'the same again changes nothing'); assert.equal(await s.saveMeeting({ ...m, title: 'Pre-season night' }), 'm1'); assert.deepEqual(db.meetings.map(x => [x.id, x.title]), [['m1', 'Pre-season night']]);
});
test('[MTG-1] two presses at the same moment: one meeting; it never arrived: none, and the next press calls it; two forms: two meetings', async () => {
  const db = database(), s = await db.open(), m = { ...MEET, newId: 'm1' }; assert.deepEqual(await Promise.all([s.saveMeeting(m), s.saveMeeting(m)]), ['m1', 'm1']); assert.equal(db.meetings.length, 1);
  db.drop = 1; await assert.rejects(s.saveMeeting({ ...MEET, newId: 'm2' }), /Could not reach the server/); assert.equal(db.meetings.length, 1); await s.saveMeeting({ ...MEET, newId: 'm2' }); assert.deepEqual(db.meetings.map(x => [x.id, x.title]), [['m1', 'Pre-season'], ['m2', 'Pre-season']], 'alike, and on purpose');
});
