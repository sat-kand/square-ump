// What the app shows once an account was deleted, an association closed or an invoice is overdue. The database refuses by itself (supabase/tests/lifecycle.sql).
import test from 'node:test';
import assert from 'node:assert/strict';
import { barred, canUmpire, isGone, isReadOnly, joinSettings, membershipOf, MEMBERSHIP_LABEL, MEMBERSHIP_CHIP, standings } from '../js/logic.js';
import { loadMyGames } from '../js/views-stats.js';

const gone = { pid: 'p9', email: 'deleted-0123456789abcdef0123@deleted.invalid', name: 'Kim Long', active: false, approved: false, nonMember: true };
test('[PRO-9] a deleted account is a name on past games: no member, not offered for a game, no filter of its own', () => {
  assert.ok(isGone(gone)); assert.ok(!isGone({ email: 'deleted@deleted.invalid.com' })); assert.ok(!isGone(null)); assert.ok(!isGone({}));
  assert.equal(membershipOf(gone), 'gone'); assert.equal(membershipOf({ ...gone, approved: true, active: true }), 'gone', 'whatever else the row says');
  assert.ok(barred(gone)); assert.ok(!canUmpire(gone)); assert.equal(MEMBERSHIP_LABEL.gone, 'Account deleted'); assert.ok(MEMBERSHIP_CHIP.gone);
  assert.ok(!standings({}).some(([k]) => k === 'gone'));
});
test('[SUB-2] read-only is what the database says, or a plan that is not open', () => {
  for (const plan of ['trial', 'active']) { assert.ok(!isReadOnly({ plan })); assert.ok(isReadOnly({ plan, readOnly: true })); }
  for (const plan of ['suspended', 'closed', 'new-word']) assert.ok(isReadOnly({ plan }));
  assert.ok(!isReadOnly(null));
});
test('[ASC-7] an umpire of a closed association still finds their games, reports and pull-outs, and other years', async () => {
  const org = { id: 'x', name: 'Gone CA', plan: 'closed', season: 's1', timezone: 'Australia/Sydney' }, asked = [];
  const day = d => ({ date: d, slots: 2 }), game = (id, d) => ({ id, grade: '1st', home: { name: 'A' }, away: { name: 'B' }, days: [day(d)] });
  const games = { r1: [game('g1', '2025-11-01')], r2: [game('g2', '2026-02-07'), game('g3', '2026-02-07')] };
  const view = { org, getUmpire: async () => ({ pid: 'p1', email: 'a@x.test' }), getSeason: async () => null, listMyReports: async () => [{ gameId: 'g1', email: 'a@x.test' }], listReopens: async () => [],
    listRounds: async () => [{ id: 'r1', published: true, publishedAlloc: { g1: { '2025-11-01': [{ p: 'p1' }] } } }, { id: 'r2', published: true, publishedAlloc: { g2: { '2026-02-07': [{ p: 'p1' }] } } }],
    gamesOfPerson: async (pid, ids) => new Map(Object.entries(games).map(([r, l]) => [r, l.filter(g => ids.includes(g.id))])), getAvailability: async (s, e) => { asked.push([s, e]); return { declined: [{ gameId: 'g3', date: '2026-02-07' }] }; } };
  const got = await loadMyGames({ listMyOrgs: async () => [org], memberView: () => view }, 'a@x.test', '2027-01-02');
  assert.deepEqual(asked, [['s1', 'a@x.test']]); assert.equal(got.pulls.length, 1); assert.deepEqual(got.orgs, [['x', 'Gone CA']]); assert.equal(got.games.length, 2);
});
test('[SUB-2] an unpaid association, or one that is closed or suspended, takes nobody new', () => {
  assert.equal(joinSettings({ plan: 'active', joining: { open: true } }).open, true);
  for (const plan of ['active', 'suspended', 'closed']) assert.equal(joinSettings({ plan, readOnly: true, joining: { open: true } }).open, false);      // read_only comes with every one of them (migration 0086)
});
