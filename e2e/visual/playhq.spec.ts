import { test, expect, type Browser } from '@playwright/test';
import { ADMIN, DESKTOP, PHONE, open, steady } from './demo';

// What an admin sees while the fixtures are updated from PlayHQ, on the demo with a made-up PlayHQ (no test calls the real one):
// slow, odd, already running, and read-only. The rules behind it are in tests/playhq-*.test.mjs and supabase/tests. SHOTS=<folder> keeps pictures.
type How = 'slow' | 'running' | 'empty' | 'whole';
async function allocate(browser: Browser, baseURL: string | undefined, viewport: { width: number; height: number }, how: How, plan = 'active') {
  const context = await browser.newContext({ storageState: ADMIN, viewport, baseURL, timezoneId: 'Australia/Sydney', locale: 'en-AU' });
  await steady(context);
  const page = await context.newPage();
  await open(page, '/profile');
  await page.evaluate(async ({ how, plan }) => {
    const { S, go } = (window as any).__pdca, w = window as any; w.how = how; w.asked = []; w.turns = 0;
    const org = S.store.org; Object.defineProperty(S.store, 'org', { configurable: true, get: () => Object.assign(org, { plan, flags: { ...org.flags, playhq: true }, playhqLinked: true, fixtureSource: 'playhq' }) });
    S.store.playhqTurn = async (_: string, __: string, done: boolean) => { if (!done) { w.turns++; if (w.how === 'running') throw Object.assign(new Error('The fixtures are being updated already. Try again in a minute.'), { hint: 'playhq_running' }); } };
    S.store.playhq = async (action: string, p: any) => {
      w.asked.push(action); await new Promise(r => setTimeout(r, 30));
      if (w.how === 'slow') throw new Error('PlayHQ is taking too long to answer. Nothing was changed. Try again in a few minutes.');
      if (action === 'seasons') return { seasons: [{ id: 'made-up', name: 'Made-up season', isCurrentSeason: true }] };
      if (action === 'competitions') return { competitionSeasons: [{ competition: { id: 'c', name: 'Made-up Seniors' }, grades: [{ id: 'g', name: 'Made-up A' }] }] };
      return { grades: { g: { matches: [], ...(w.how === 'empty' ? { held: ['x1', 'x2'] } : {}) } } };
    };
    const s = await S.store.getSeason(); await S.store.saveSeason({ ...s, updatedAt: '1970-01-01T00:00:00.000Z' });
    go('/allocate');
  }, { how, plan });
  return page;
}
const shot = (page: import('@playwright/test').Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
const asked = (page: import('@playwright/test').Page) => page.evaluate(() => (window as any).asked as string[]);

for (const [size, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`${size}: PlayHQ is slow. It is said, the games stay, and trying again asks once however often it is pressed`, async ({ browser, baseURL }) => {
    const page = await allocate(browser, baseURL, viewport, 'slow'), box = page.locator('.notice.warn', { hasText: 'taking too long' });
    await expect(box).toContainText('Could not update the fixtures. PlayHQ is taking too long to answer. Nothing was changed.');
    await expect(page.locator('.week').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sideways').toBe(true);
    await shot(page, `playhq-slow-${size}`);
    const n = (await asked(page)).length;
    await box.getByRole('button', { name: 'Try again' }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); b.click(); });
    await expect(box).toBeVisible(); expect((await asked(page)).length).toBe(n + 1);
  });

  test(`${size}: someone else is updating them. A quiet note, no error, and PlayHQ is not asked`, async ({ browser, baseURL }) => {
    const page = await allocate(browser, baseURL, viewport, 'running');
    await expect(page.getByRole('status').filter({ hasText: 'The fixtures are being updated now' })).toBeVisible();
    await expect(page.locator('.notice.warn', { hasText: 'Could not' })).toHaveCount(0); expect(await asked(page)).toEqual([]);
    await shot(page, `playhq-running-${size}`);
  });
}

test('games that can’t be read are said, and a read-only association asks for nothing', async ({ browser, baseURL }) => {
  const page = await allocate(browser, baseURL, DESKTOP, 'empty');
  await expect(page.getByText('2 games came from PlayHQ in a form Square Ump can’t read, so they were left as they are.')).toBeVisible();
  await shot(page, 'playhq-left');
  const shut = await allocate(browser, baseURL, DESKTOP, 'whole', 'suspended');
  await expect(shut.locator('.home-head')).toBeVisible(); await shut.waitForTimeout(500);
  expect(await asked(shut)).toEqual([]); expect(await shut.evaluate(() => (window as any).turns)).toBe(0);
});
