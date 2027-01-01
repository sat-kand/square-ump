// Someone in several associations: what their pages ask about all of them goes as one request and comes apart again, each association keeping
// to its own rows (SR-1). One that fails never takes the others with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSupabaseStore } from '../js/store-supabase.js';

const SAT = '2099-01-03', AIDS = ['a', 'b', 'c'];
// 'same' is in the fixtures of two associations (one competition, two lists), with another umpire in each.
const row = (association_id, more) => ({ association_id, ...more });
const TABLES = {
  rounds: AIDS.map(x => row(x, { id: 'r', title: `Round of ${x}`, published: true, data: { publishedAlloc: { same: { [SAT]: [{ p: x === 'c' ? 'other' : 'me-' + x, n: x }] } } } })),
  games: ['a', 'b'].map(x => row(x, { id: 'same', round_id: 'r', grade: 'G', home_name: `Home ${x}`, away_name: 'Y', slots: 1, extra: {}, game_notes: [], game_days: [{ game_id: 'same', day_no: 1, date: SAT, ground: `Ground ${x}` }] })).concat(row('b', { id: 'not-mine', round_id: 'r', grade: 'G', home_name: 'Z', away_name: 'Z', slots: 1, extra: {}, game_notes: [], game_days: [] })),
  appointments: [row('a', { game_id: 'same', pid: 'me-a', date: SAT, slot_index: 0 }), row('b', { game_id: 'same', pid: 'me-b', date: SAT, slot_index: 0 }), row('b', { game_id: 'not-mine', pid: 'me-a', date: SAT, slot_index: 0 })],      // me-a is somebody else in b
  seasons: [row('a', { data: { id: 's1' } }), row('b', { data: { id: 's2' } }), row('a', { data: { id: 'old' } })],
  availability: [row('a', { season_id: 's1', email: 'me@x.test', data: { days: { a: 'yes' } } }), row('b', { season_id: 's1', email: 'me@x.test', data: { days: { old: 'yes' } } }), row('b', { season_id: 's2', email: 'me@x.test', data: { days: { b: 'no' } } })],
  match_reports: [row('b', { game_id: 'same', pid: 'me-b', email: 'me@x.test', data: {} })], report_reopens: [], meeting_attendance: [row('a', { meeting_id: 'm', email: 'me@x.test', reply: 'apology' })],
  meetings: [row('a', { id: 'm', title: 'Of a', meeting_date: SAT }), row('b', { id: 'm', title: 'Of b', meeting_date: SAT })], association_flags: [row('b', { key: 'x', enabled: true })], feature_flags: [{ key: 'x', enabled_by_default: false }],
};
async function opened({ fails = () => false } = {}) {
  const asked = [];
  const query = t => { const has = [], about = []; let most = Infinity;
    const q = { select: () => q, order: () => q, gte: () => q, range: () => q, limit: n => (most = n, q), eq: (k, v) => { if (k === 'association_id') about.push(v); has.push(r => r[k] === v); return q; }, in: (k, v) => { if (k === 'association_id') about.push(...v); has.push(r => v.includes(r[k])); return q; },
      then: (x, y) => Promise.resolve().then(() => { asked.push([t, about.join()]); return fails(t, about) ? { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } } : { data: (TABLES[t] || []).filter(r => has.every(f => f(r))).slice(0, most), error: null }; }).then(x, y) }; return q; };
  const gets = [], client = { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) }, from: query,
    rpc: async (fn, a, o) => { gets.push([fn, !!(o && o.get)]); asked.push([fn, a && a.ids ? a.ids.join() : a && a.aid]); return fails(fn, a.ids || []) ? { data: null, error: { code: '57014', message: 'x' } } : { data: fn === 'own_associations' ? a.ids.map(id => ({ id, name: id, config: {} })) : [], error: null }; } };
  return { s: await createSupabaseStore({ url: 'u', anonKey: 'k' }, { createClient: () => client }), asked, gets };
}
const everything = async v => { const [org, season, rounds, reports, , meets] = await Promise.all([v.getOrg(), v.getSeason(), v.listRounds(), v.listMyReports('me@x.test'), v.listMyReopens(), v.listMyMeetings('me@x.test')]); return { org, season, rounds, reports, meets }; };

test('[SR-1] three associations, one request for each kind of thing, and each gets only its own', async () => {
  const { s, asked } = await opened(), views = AIDS.map(id => s.memberView(id)), got = await Promise.all(views.map(everything));
  const count = {}; for (const [t, about] of asked) (count[t] ||= []).push(about);
  assert.deepEqual(count, { own_associations: ['a,b,c'], feature_flags: ['', '', ''], association_flags: ['a,b,c'], seasons: ['a,b,c'], rounds: ['a,b,c'], match_reports: ['a,b,c'], report_reopens: ['a,b,c'], meetings: ['a,b,c'], meeting_attendance: ['a,b,c'] });      // (feature_flags: the same address three times, which the browser’s shared fetch makes one)
  assert.deepEqual(got.map(x => [x.org.id, x.org.flags.x, x.season && x.season.id, x.rounds.map(r => r.title).join(), x.reports.length, x.meets.meetings.map(m => m.title).join(), x.meets.rows.length]),
    [['a', false, 's1', 'Round of a', 0, 'Of a', 1], ['b', true, 's2', 'Round of b', 1, 'Of b', 0], ['c', false, null, 'Round of c', 0, '', 0]]);
});

test('[SR-1] the same game and the same number of an umpire in two associations stay apart', async () => {
  const { s, asked } = await opened(), [a, b] = [s.memberView('a'), s.memberView('b')];
  const [ga, gb] = await Promise.all([a.gamesOfPerson('me-a', ['same']), b.gamesOfPerson('me-b', ['same'])]), flat = m => [...m.values()].flat().map(g => [g.id, g.home.name, g.ground, g.alloc[SAT].map(x => x.p).join()]);
  assert.deepEqual([flat(ga), flat(gb)], [[['same', 'Home a', 'Ground a', 'me-a']], [['same', 'Home b', 'Ground b', 'me-b']]]); assert.deepEqual(asked.map(x => x[1]), ['a,b', 'a,b', 'a,b']);
  const [x, y] = await Promise.all([a.getAvailability('s1', 'me@x.test'), b.getAvailability('s2', 'me@x.test')]); assert.deepEqual([x.days, y.days], [{ a: 'yes' }, { b: 'no' }]);
  assert.equal((await s.memberView('c').gamesOfPerson('nobody')).size, 0);
});

test('one association in trouble: the others show, and only it fails', async () => {
  const { s, asked } = await opened({ fails: (t, about) => t === 'rounds' && about.includes('b') }), got = await Promise.allSettled(AIDS.map(id => s.memberView(id).listRounds()));
  assert.deepEqual(got.map(x => x.status), ['fulfilled', 'rejected', 'fulfilled']); assert.deepEqual(got[2].value.map(r => r.title), ['Round of c']); assert.deepEqual(asked.map(x => x[1]), ['a,b,c', 'a', 'b', 'c']);
});

test('read once, kept until something is saved, here or there', async () => {
  const { s, asked } = await opened(); await s.memberView('a').listRounds(); await s.memberView('a').listRounds(); await s.memberView('b').listRounds(); assert.deepEqual(asked, [['rounds', 'a'], ['rounds', 'b']]);
  s.refreshData(); await s.memberView('a').listRounds(); assert.equal(asked.length, 3);
});

test('an association with no round published yet is asked in the way the phone can keep, so the page opens without a signal', async () => {
  const { s, gets } = await opened(); const v = s.memberView('none'); assert.deepEqual(await v.listRounds(), []); assert.deepEqual(gets, [['former_rounds', true]]);
});
