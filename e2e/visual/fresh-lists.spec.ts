import { test, expect, type Page } from '@playwright/test';
import { ADMIN, steady } from './demo';

// The one rule for lists other people add to (js/fresh.js): match reports, join requests, pull-outs. Played on a small page with a store whose
// clock and answers the test sets. That each of the three pages uses it on the real site: tests/reports/match-reports.spec.ts and tests/fresh-lists.test.mjs.
test.use({ storageState: ADMIN });
async function list(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const { keepFresh, freshOnEntry, entered } = await import('/js/fresh.js' as string);
    const w = window as any, t = { now: 1_000_000, db: ['one'], memory: ['one'], readAt: 1_000_000, asked: 0, fail: false, slow: 0, drawn: 0 }; w.t = t;
    const store = { fetchedAt: () => t.readAt, list: async () => [...t.memory],
      refetch: async () => { t.asked++; const at = t.now, got = [...t.db]; if (t.slow) await new Promise(r => setTimeout(r, t.slow)); if (t.fail) throw new TypeError('Failed to fetch'); t.memory = got; t.readAt = at; return [...got]; } };
    const root = document.createElement('div'); root.id = 'list'; let shown: string[] = [];
    const draw = (rows: string[]) => { shown = rows; t.drawn++; const words = (root.querySelector('textarea') as HTMLTextAreaElement | null)?.value || ''; root.innerHTML = ''; for (const r of rows) { const b = document.createElement('button'); b.dataset.k = r; b.textContent = r; root.append(b); } const a = document.createElement('textarea'); a.value = words; a.defaultValue = ''; a.value = words; root.append(a); };
    draw(t.memory); document.body.replaceChildren(root);
    const check = keepFresh({ root, store, reads: () => [['list']], sign: ([a]: string[][]) => JSON.stringify(a), seen: () => JSON.stringify(shown), update: ([a]: string[][]) => draw(a), now: () => t.now });
    freshOnEntry(root, check); w.enter = () => entered(root); w.refresh = () => check.refresh(); w.root = root;
  });
}
const t = (page: Page, set: object = {}) => page.evaluate(s => { Object.assign((window as any).t, s); return { ...(window as any).t }; }, set);
const enter = (page: Page) => page.evaluate(() => (window as any).enter());
const rows = (page: Page) => page.locator('#list button').allInnerTexts();

test('Scenario: opened 19.999 seconds after it was read, nothing is asked; at 20 seconds and after, it is, and only what changed is drawn', async ({ context, page }) => {
  await steady(context); await list(page); await t(page, { db: ['one', 'two'], now: 1_019_999 }); await enter(page); expect((await t(page)).asked).toBe(0); expect(await rows(page)).toEqual(['one']);
  await t(page, { now: 1_020_000 }); await enter(page); expect((await t(page)).asked).toBe(1); expect(await rows(page)).toEqual(['one', 'two']);
  await t(page, { now: 1_060_000 }); const { drawn } = await t(page); await enter(page); const after = await t(page); expect(after.asked).toBe(2); expect(after.drawn, 'nothing new: not drawn again').toBe(drawn);
});

test('Scenario: opened again and again for more than a minute, it is asked once in 20 seconds, and never by itself', async ({ context, page }) => {
  await steady(context); await list(page); for (let s = 5; s <= 75; s += 5) { await t(page, { now: 1_000_000 + s * 1000 }); await enter(page); } expect((await t(page)).asked).toBe(3);
  await t(page, { now: 9_000_000 }); await page.waitForTimeout(300); expect((await t(page)).asked, 'open and left alone').toBe(3);
});

test('Scenario: a read that fails leaves the list, says how old it is, does not count as read, and can be tried again', async ({ context, page }) => {
  await steady(context); await list(page); await t(page, { now: 1_030_000, fail: true, db: ['one', 'two'] }); await enter(page);
  const bar = page.locator('.refresh-bar'); await expect(bar).toContainText(/as it was at .*could not be loaded/); expect(await rows(page)).toEqual(['one']);
  await t(page, { now: 1_031_000 }); await enter(page); expect((await t(page)).asked, 'asked again on the next visit, one second later').toBe(2);
  await t(page, { fail: false }); await bar.getByRole('button', { name: 'Try again' }).click(); await expect.poll(() => rows(page)).toEqual(['one', 'two']); await expect(bar).toHaveCount(0);
});

test('Scenario: come back to twice while it is being asked: one request. Refreshed by hand: asked whatever its age', async ({ context, page }) => {
  await steady(context); await list(page); await t(page, { now: 1_030_000, slow: 200 }); await page.evaluate(() => Promise.all([(window as any).enter(), (window as any).enter()])); expect((await t(page)).asked).toBe(1);
  await t(page, { now: 1_030_500 }); await page.evaluate(() => (window as any).refresh()); expect((await t(page)).asked).toBe(2);
});

test('Scenario: what they were on stays, and something they have begun is not drawn over', async ({ context, page }) => {
  await steady(context); await list(page); await page.locator('#list button').focus(); await t(page, { now: 1_030_000, db: ['zero', 'one'] }); await enter(page); await expect(page.locator('#list [data-k=one]')).toBeFocused();
  await page.locator('#list textarea').fill('half a note'); await t(page, { now: 1_060_000, db: ['zero', 'one', 'two'] }); await enter(page); expect(await rows(page)).toEqual(['zero', 'one']);
  const bar = page.locator('.refresh-bar'); await expect(bar).toContainText('has changed'); await expect(page.locator('#list textarea')).toHaveValue('half a note'); await bar.getByRole('button', { name: 'Show' }).click(); await expect.poll(() => rows(page)).toEqual(['zero', 'one', 'two']);
});

test('Scenario: read while they were on another page: shown on coming back, without asking', async ({ context, page }) => {
  await steady(context); await list(page); await t(page, { now: 1_030_000, db: ['one', 'two'], slow: 150 });
  await page.evaluate(() => { const w = window as any, p = w.enter(); w.root.remove(); return p; }); expect(await page.evaluate(() => (window as any).root.textContent)).toBe('one');
  await page.evaluate(() => { const w = window as any; document.body.append(w.root); return w.enter(); }); expect(await rows(page)).toEqual(['one', 'two']); expect((await t(page)).asked).toBe(1);
});
