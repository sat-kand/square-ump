import { readFileSync } from 'node:fs';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { ACCOUNTS, authFile, BASE_URL, type Who } from '../../support/env';
import { AppShell } from '../../pages/AppShell';

// The app's own record of screens and faults, and the installed app, in each browser engine (Chromium, Firefox, WebKit) with real sign-ins.
// What the app sends is caught here and answered as the database would, so staging gets no records from it but in the first test.
// WebKit is the engine of Safari, not Safari: this says nothing about an iPhone or its installed app.
type Item = { id: string; name?: string; fault?: string; screen?: string; ago: number };
type Sent = { by: string; visit: { id: string; mode?: string }; items: Item[] };
const LOG = '**/rest/v1/rpc/log_usage';
const personOf = (bearer: string) => JSON.parse(Buffer.from(bearer.split('.')[1] ?? '', 'base64url').toString() || '{}').email as string;

/** A browser of its own, signed in, with everything the app sends about its use written down. */
async function open(browser: Browser, who: Who, { answer = true, workers = false }: { answer?: boolean; workers?: boolean } = {}) {
  const context = await browser.newContext({ storageState: authFile(who), baseURL: BASE_URL, viewport: { width: 390, height: 844 }, serviceWorkers: workers ? 'allow' : 'block' });
  const sent: Sent[] = [];
  await context.route(LOG, async route => {
    const r = route.request(); if (r.method() !== 'POST') return route.continue();
    const { visit, items } = r.postDataJSON(); sent.push({ by: personOf(r.headers()['authorization'] ?? ''), visit, items });
    return answer ? route.fulfill({ json: { errors: true, usage: true }, headers: { 'access-control-allow-origin': '*' } }) : route.abort();
  });
  // The other tests use the same accounts: signing out here must not end their sessions.
  await context.route('**/auth/v1/logout**', route => route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } }));
  return { context, sent };
}
/** The app is put away, as when the phone is locked: the page is still there, and told that it can't be seen. */
const putAway = (page: Page) => page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete (document as unknown as Record<string, unknown>).visibilityState; });
const screens = (sent: Sent[]) => sent.flatMap(s => s.items).filter(i => i.name === 'screen_viewed').map(i => i.screen);
const drawn = (page: Page) => page.waitForFunction(() => !!document.querySelector('main')?.dataset.path && !document.querySelector('main.busy'), null, { timeout: 60_000 });
const start = async (context: BrowserContext) => { const page = await context.newPage(); const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); const app = new AppShell(page); await page.goto('/'); await drawn(page); return { page, app, errors }; };

test.describe('Feature: what the app records of its own use, in this browser', () => {
  test('Scenario: the database takes what this browser sends', async ({ browser }) => {
    const context = await browser.newContext({ storageState: authFile('umpire'), baseURL: BASE_URL, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const { page } = await start(context); const answered = page.waitForResponse(r => /rpc\/log_usage/.test(r.url()) && r.request().method() === 'POST'); await putAway(page);
    expect((await answered).status()).toBe(200); await context.close();
  });

  test('Scenario: screens wait, go together when the app is put away, and are not sent twice', async ({ browser }) => {
    const { context, sent } = await open(browser, 'umpire'); const { page, app, errors } = await start(context);
    await app.goTo('/my'); await app.goTo('/profile'); expect(sent.length, 'nothing is sent for a screen').toBe(0);
    await putAway(page); await expect.poll(() => sent.length).toBe(1); expect(screens(sent).length).toBeGreaterThanOrEqual(2); expect(sent[0]?.by).toBe(ACCOUNTS.umpire.email);
    await putAway(page); await page.waitForTimeout(500); expect(sent.length, 'nothing new, nothing sent').toBe(1);
    expect(JSON.stringify(sent.map(({ by, ...what }) => what)), 'no address of a person or a page').not.toMatch(/@|https?:|thirdumpire/); expect(errors).toEqual([]); await context.close();
  });

  // The page is told it is leaving, as the browser does it. What the browser itself lets through while it closes a page is not seen by the test tool in Chromium.
  test('Scenario: leaving the site takes what waits with it', async ({ browser }) => {
    const { context, sent } = await open(browser, 'umpire'); const { page } = await start(context);
    await page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); }); await expect.poll(() => sent.length).toBe(1); await context.close();
  });

  test('Scenario: signing out sends it under the name of who did it, and the next person starts with nothing', async ({ browser }) => {
    const { context, sent } = await open(browser, 'umpire'); const { page, app } = await start(context); await app.goTo('/profile');
    await page.evaluate(() => (document.querySelector('button.menu-signout') as HTMLButtonElement).click()); await page.waitForFunction(() => !document.querySelector('.who-name'));
    await expect.poll(() => sent.length).toBe(1); expect(sent[0]?.by).toBe(ACCOUNTS.umpire.email); expect(screens(sent)).toContain('my_profile');
    const before = new Set(sent.flatMap(s => s.items.map(i => i.id))), visit = sent[0]?.visit.id;
    // The officer signs in, in the same browser and the same tab (their session from the setup, so no password is typed here).
    const theirs = JSON.parse(readFileSync(authFile('officer'), 'utf8')) as Awaited<ReturnType<BrowserContext['storageState']>>;
    await context.addCookies(theirs.cookies); await page.evaluate(all => { for (const { name, value } of all) localStorage.setItem(name, value); }, theirs.origins.flatMap(o => o.localStorage));
    await new AppShell(page).start(); await putAway(page); await expect.poll(() => sent.length).toBeGreaterThan(1);
    for (const s of sent.slice(1)) { expect(s.by).toBe(ACCOUNTS.officer.email); expect(s.visit.id).not.toBe(visit); expect(s.items.some(i => before.has(i.id))).toBe(false); }
    await context.close();
  });

  test('Scenario: two tabs are two visits', async ({ browser }) => {
    const { context, sent } = await open(browser, 'umpire'); const a = await start(context), b = await start(context); await putAway(a.page); await putAway(b.page);
    await expect.poll(() => sent.length).toBe(2); expect(sent[0]?.visit.id).not.toBe(sent[1]?.visit.id); await context.close();
  });

  test('Scenario: a blocker keeps it back, and the app works as ever', async ({ browser }) => {
    const { context, sent } = await open(browser, 'umpire', { answer: false }); const { page, app, errors } = await start(context);
    for (let i = 0; i < 8; i++) { await app.goTo(i % 2 ? '/profile' : '/my'); await putAway(page); await page.waitForTimeout(150); }
    expect(sent.length, 'three times without an answer, then no more').toBeLessThanOrEqual(3); expect(app.path()).toBe('/profile'); expect(errors).toEqual([]); await context.close();
  });

  test('Scenario: no session storage: this page only, and nothing breaks', async ({ browser }) => {
    const { context, sent } = await open(browser, 'umpire'); await context.addInitScript(() => Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }));
    const { page, app, errors } = await start(context); await app.goTo('/profile'); await putAway(page); await expect.poll(() => sent.length).toBe(1); expect(errors).toEqual([]); await context.close();
  });

  test('Scenario: without signal nothing is tried; back online it goes, with the time it was', async ({ browser }) => {
    const { context, sent } = await open(browser, 'umpire'); const { page, app } = await start(context); await app.goTo('/profile'); await context.setOffline(true); await page.waitForTimeout(1500); await putAway(page); await page.waitForTimeout(500);
    expect(sent.length).toBe(0); await context.setOffline(false); await page.waitForTimeout(300); await putAway(page); await expect.poll(() => sent.length).toBe(1); expect(Math.max(...(sent[0]?.items ?? []).map(i => i.ago))).toBeGreaterThanOrEqual(1); await context.close();
  });

  test('Scenario: opened from the home screen, it says so', async ({ browser }) => {
    const { context, sent } = await open(browser, 'umpire');
    await context.addInitScript(() => { const real = window.matchMedia.bind(window); window.matchMedia = q => (/display-mode:\s*standalone/.test(q) ? ({ matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } as unknown as MediaQueryList) : real(q)); });
    const { page } = await start(context); await putAway(page); await expect.poll(() => sent.length).toBe(1); expect(sent[0]?.visit.mode).toBe('installed'); await context.close();
  });

  // What exactly shows, with a made-up appointment: offline.spec.ts. Here: the deployed site, with what this account really has.
  test('Scenario: saved on the phone, it opens without signal', async ({ browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'Playwright’s “offline” stops Firefox before its service worker is asked, and ends WebKit with an internal error: not shown there, on a real iPhone neither');
    const { context } = await open(browser, 'umpire', { workers: true }); const { page } = await start(context);
    const ready = await page.evaluate(() => ('serviceWorker' in navigator ? Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise<boolean>(r => setTimeout(() => r(false), 40_000))]) : false));
    test.skip(!ready, 'this build of the browser runs no service worker'); const app = new AppShell(page); await page.goto('/appointments'); await drawn(page); await page.waitForTimeout(3000); const list = page.locator('.appts-page'), before = await list.innerText();
    await context.setOffline(true); await page.goto('/appointments'); await drawn(page); await expect(page.locator('main')).not.toContainText('Could not'); await expect(page.locator('#offline-note')).toContainText('saved on this device');
    expect(app.path()).toBe('/appointments'); expect(await list.innerText(), 'the same as with a signal').toBe(before); await context.close();
  });

  for (const who of ['officer', 'umpire'] as const) test(`Scenario: left alone, the ${who}'s first page loads everything, twice, and nothing goes wrong`, async ({ browser }) => {
    const { context } = await open(browser, who, { workers: true }); const { page, errors } = await start(context); await page.waitForTimeout(6000); expect(errors).toEqual([]);
    await page.reload(); await drawn(page); await page.waitForTimeout(4000); expect(errors.filter(e => !/due to access control checks/.test(e)), 'what the reload cut off aside').toEqual([]); await context.close();
  });
});
