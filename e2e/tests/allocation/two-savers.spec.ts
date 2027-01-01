import type { Page, Route } from '@playwright/test';
import { test, expect } from '../../fixtures/test';
import { AppShell } from '../../pages/AppShell';
import { api } from '../../support/api';
import { Given, When, Then, And } from '../../support/bdd';
import { EXTRA_UMPIRES, TEST_ORG } from '../../support/test-data';

// A member, someone's answers and the umpires each grade gets, changed by two admins at the same time, each in a browser of their own (MEM-7,
// MEM-8, AVL-4, ALC-2). Each saves through the app's own code, from what its page had read; what is stored is asked of the database itself.
const SAM = EXTRA_UMPIRES[0].email, AID = () => TEST_ORG.id, ORDERS = ['the first saves first', 'the second saves first', 'both are on their way at once'] as const;
const one = async <T>(p: Page, path: string) => (await api<T[]>(p, 'GET', path)).body[0];
/** Holds this person's next change at the door until the other's is through. */
const hold = async (p: Page, re: RegExp) => { let open = () => {}; const gate = new Promise<void>(r => { open = r; }); let came = () => {}; const there = new Promise<void>(r => { came = r; }); let done = false;
  await p.route(re, async (route: Route) => { if (done || !['POST', 'PATCH'].includes(route.request().method())) return route.continue(); done = true; came(); await gate; await route.continue(); }); return { there, open }; };
/** What the page does: read first, then (go) save a change of what it read. asked: what it was shown. */
type Win = { __pdca: { S: { store: any } }; __go: () => Promise<unknown>; __asked: string[] };
const ready = (p: Page, kind: 'member' | 'answers' | 'grades', change: Record<string, unknown>, goOn = true) => p.evaluate(async ([kind, change, email, goOn]) => {
  const w = window as unknown as Win, s = w.__pdca.S.store; w.__asked = []; s.onConflict = async (x: { lines: string[] }) => { w.__asked.push(...x.lines); return goOn; }; s.onMerged = null; s.forgetShared(); s.refreshData();      // the rows are put back behind the app's back: nothing from seconds ago
  if (kind === 'member') { const u = (await s.listUmpires()).find((x: { email: string }) => x.email === email); w.__go = () => s.saveUmpire({ ...u, ...change }); }
  else if (kind === 'answers') { const season = await s.getSeason(), a = (await s.getAvailability(season.id, email)) || { seasonId: season.id, email, days: {} }; w.__go = () => s.saveAvailability({ ...a, days: { ...a.days, ...change } }); }
  else { const { rememberGrades } = await import('/js/safe-save.js' as string); const was = (await s.getSettings()).slotsByGrade; w.__go = () => rememberGrades(s, was, change); }
}, [kind, change, SAM, goOn] as const);
const go = (p: Page) => p.evaluate(() => (window as unknown as Win).__go().then(() => 'saved', (e: { quiet?: boolean; message: string }) => (e.quiet ? 'went back' : e.message)));
const asked = (p: Page) => p.evaluate(() => (window as unknown as Win).__asked);

const CASES = [
  { kind: 'member' as const, of: 'a member: one suspends, the other changes the type', a: { suspended: true }, b: { membership: 'e2e-type' }, clash: [{ membership: 'e2e-first' }, { membership: 'e2e-second' }], third: { membership: 'e2e-third' }, re: /\/rest\/v1\/memberships/,
    now: async (p: Page) => { const m = await one<{ suspended: boolean | null; membership: string | null }>(p, `memberships?select=suspended,membership&association_id=eq.${AID()}&email=eq.${SAM}`); return [!!m.suspended, m.membership]; }, both: [true, 'e2e-type'], after: (v: unknown[]) => v[1], first: 'e2e-first', second: 'e2e-second' },
  { kind: 'answers' as const, of: 'someone’s answers: two days', a: { 'test-senior:2099-01-03': 'yes' }, b: { 'test-senior:2099-01-10': 'no' }, clash: [{ 'test-senior:2099-01-17': 'yes' }, { 'test-senior:2099-01-17': 'no' }], third: { 'test-senior:2099-01-17': 'maybe' }, re: /\/rest\/v1\/availability/,
    now: async (p: Page) => { const d = (await one<{ data: { days?: Record<string, string> } }>(p, `availability?select=data&association_id=eq.${AID()}&email=eq.${SAM}&order=updated_at.desc&limit=1`))?.data.days || {}; return ['03', '10', '17'].map(x => d[`test-senior:2099-01-${x}`]).filter((x, i) => i < 2 || x); }, both: ['yes', 'no'], after: (v: unknown[]) => v[2], first: 'yes', second: 'no' },
  { kind: 'grades' as const, of: 'the umpires each grade gets', a: { 'E2E One': 1 }, b: { 'E2E Two': 2 }, clash: [{ 'E2E Three': 1 }, { 'E2E Three': 2 }], third: { 'E2E Three': 3 }, re: /\/rpc\/save_settings/,
    now: async (p: Page) => { const g = (await one<{ data: { slotsByGrade?: Record<string, number> } }>(p, `association_settings?select=data&association_id=eq.${AID()}`))?.data.slotsByGrade || {}; return [g['E2E One'], g['E2E Two'], ...(g['E2E Three'] === undefined ? [] : [g['E2E Three']])]; }, both: [1, 2], after: (v: unknown[]) => v[2], first: 1, second: 2 },
];

test.describe('Feature: what two admins change at once is kept, or asked about', () => {
  for (const c of CASES) test(`Scenario: ${c.of}`, async ({ testOfficerPage: first, secondOfficerPage: second }) => {
    test.setTimeout(180_000);
    const q = `association_id=eq.${AID()}&email=eq.${SAM}`; let was: { m: any; a: any[]; s: any };
    await Given('both are signed in', async () => { await new AppShell(first).start(); await new AppShell(second).start();
      was = { m: await one(first, `memberships?select=suspended,membership&${q}`), a: (await api<any[]>(first, 'GET', `availability?select=*&${q}`)).body, s: await one(first, `association_settings?select=data&association_id=eq.${AID()}`) }; });
    const back = async () => {
      await api(first, 'PATCH', `memberships?${q}`, was.m);
      if (c.kind === 'answers') for (const r of (await api<any[]>(first, 'GET', `availability?select=*&${q}`)).body) { const had = was.a.find(x => x.season_id === r.season_id), days = Object.fromEntries(Object.entries((had || r).data.days || {}).filter(([k]) => had || !/:2099-/.test(k))); await api(first, 'PATCH', `availability?${q}&season_id=eq.${r.season_id}`, { data: { ...(had || r).data, days }, updated_at: new Date().toISOString() }); }
      if (c.kind === 'grades' && was.s) await api(first, 'PATCH', `association_settings?association_id=eq.${AID()}`, { data: was.s.data });
      else if (c.kind === 'grades') await api(first, 'PATCH', `association_settings?association_id=eq.${AID()}`, { data: {} });
    };
    try {
      for (const order of ORDERS) {
        await When(order, async () => {
          await back(); await ready(first, c.kind, c.a); await ready(second, c.kind, c.b);
          if (order === 'the first saves first') { expect(await go(first)).toBe('saved'); expect(await go(second)).toBe('saved'); }
          else if (order === 'the second saves first') { expect(await go(second)).toBe('saved'); expect(await go(first)).toBe('saved'); }
          else { const held = await hold(first, c.re), mine = go(first); await held.there; expect(await go(second)).toBe('saved'); held.open(); expect(await mine).toBe('saved'); await first.unrouteAll({ behavior: 'ignoreErrors' }); }
        });
        await Then('both changes are stored, and nobody was asked anything', async () => { expect(await c.now(first), order).toEqual(c.both); expect([...await asked(first), ...await asked(second)]).toEqual([]); });
      }
      await When('both change the same thing, and the second goes back when shown', async () => { await ready(first, c.kind, c.clash[0]); await ready(second, c.kind, c.clash[1], false); expect(await go(first)).toBe('saved'); expect(await go(second)).toBe(c.kind === 'grades' ? 'saved' : 'went back'); });
      await Then('they were shown the first one’s, and it stays', async () => { expect(await asked(second)).toHaveLength(1); expect(c.after(await c.now(first))).toBe(c.first); });
      await When('both are on their way with the same thing at once', async () => {
        await ready(first, c.kind, c.clash[1], false); await ready(second, c.kind, c.third); const held = await hold(first, c.re), mine = go(first); await held.there;
        expect(await go(second)).toBe('saved'); held.open(); expect(await mine).toBe(c.kind === 'grades' ? 'saved' : 'went back'); await first.unrouteAll({ behavior: 'ignoreErrors' });
      });
      await Then('the one that came late was shown the other’s, which stays', async () => { expect(await asked(first)).toHaveLength(1); expect(c.after(await c.now(first))).toBe(Object.values(c.third)[0]); });
      await When('they choose to save theirs', async () => { await ready(first, c.kind, c.clash[0]); await ready(second, c.kind, c.clash[1]); await go(first); expect(await go(second)).toBe('saved'); });
      await And('that is what is stored, with the rest as it was', async () => { const now = await c.now(first); expect(now[0]).toEqual(c.both[0]); expect(c.after(now)).toBe(c.second); });
    } finally { await test.step('clean up', async () => { for (const p of [first, second]) await p.unrouteAll({ behavior: 'ignoreErrors' }); await back(); expect(JSON.stringify(await c.now(first)), 'as it was').not.toMatch(/e2e/i); }); }
  });
});
