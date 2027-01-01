import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { dayShown, OwnSite, PEOPLE, session, type Person } from '../../support/own-site';

// Without a signal the installed app opens and shows the appointment that was saved: this person's, in this association, with its day and
// ground. On the real build, in each engine. This is an engine on a computer, not an installed app on a phone: that is checked by hand.
const { ann, bob } = PEOPLE;
let site: OwnSite;
test.beforeAll(() => { site = new OwnSite(4180); });
test.beforeEach(async () => { site.reset(); await site.open(); });
test.afterEach(async () => { await site.close().catch(() => {}); });

const KEY = 'sb-localhost-auth-token';
/** The installed app of one person, on a device of its own. */
async function device(browser: Browser) {
  const context = await browser.newContext({ baseURL: site.url, viewport: { width: 390, height: 844 }, timezoneId: 'Australia/Sydney', locale: 'en-AU', serviceWorkers: 'allow' });
  await context.addInitScript(() => { try { sessionStorage.setItem('tu-app-preview', '1'); } catch { /* not in a frame */ } });
  return context;
}
const signIn = async (context: BrowserContext, p: Person) => { const page = await context.newPage(); await page.goto('/version.json'); await page.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, JSON.stringify(session(p))]); await page.close(); };
const settled = (page: Page) => page.waitForFunction(() => !!document.querySelector('main')?.dataset.path && !document.querySelector('main.busy, main .loading, #launch'), null, { timeout: 60_000 });
/** Opened from the home screen: a page of its own, with nothing in memory. */
async function open(context: BrowserContext, at?: Date) { for (const p of context.pages()) await p.close(); const page = await context.newPage(); if (at) await page.clock.setFixedTime(at); await page.goto('/appointments'); await settled(page); return page; }
/** Opened with a signal and looked at, until the service worker has this build and has saved what was read. */
async function visit(context: BrowserContext, p: Person) {
  await signIn(context, p); let page = await open(context); await shows(page, p);
  const ready = await page.evaluate(() => ('serviceWorker' in navigator ? Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise<boolean>(r => setTimeout(() => r(false), 30_000))]) : false));
  test.skip(!ready, 'this build of the browser runs no service worker');
  page = await open(context); await shows(page, p); await page.waitForTimeout(1500); return page;
}
const card = (page: Page, p: Person) => page.locator('.appts-page').locator('li, article, section, .card').filter({ hasText: `${p.home} v ${p.away}` }).last();
async function shows(page: Page, p: Person) {
  await expect(page.locator('main')).not.toContainText('Could not'); const main = page.locator('.appts-page');
  await expect(main).toContainText(p.home); await expect(main).toContainText(p.away); await expect(main).toContainText(p.ground); await expect(main).toContainText(dayShown().replace(/^\w+,? /, ''));
}
const note = (page: Page) => page.locator('#offline-note');

test.describe('Feature: the saved appointment opens without a signal', () => {
  test('Scenario: seen with a signal, then opened without one: the game, its day and ground, and when that was saved', async ({ browser }) => {
    const context = await device(browser); await visit(context, ann); await site.close();
    const page = await open(context); await shows(page, ann); await expect(page.locator('.appts-page')).toContainText(`${ann.ground} (second association)`);
    await expect(note(page)).toContainText(/You’re offline\. Showing what was saved on this device \d{1,2}:\d\d(am|pm), \d{1,2} \w+/); expect(await card(page, ann).count()).toBeGreaterThan(0); await context.close();
  });

  test('Scenario: the next day, and the sign-in has run out meanwhile: the same, with nothing asked of a server and nothing that can be changed', async ({ browser }) => {
    const context = await device(browser); const before = await visit(context, ann); await before.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, JSON.stringify(session(ann, { ranOut: true }))]); await site.close();
    const page = await open(context, new Date(Date.now() + 86_400_000)); await shows(page, ann); await expect(note(page)).toContainText('saved on this device');
    const tried = await page.evaluate(async () => { const s = (window as any).__pdca.S; try { await s.store.saveProfile({ name: 'x' }); return 'saved'; } catch (e) { return (e as { kind?: string }).kind; } }); expect(tried).toBe('network');
    expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!).expires_at * 1000 < Date.now() - 86_000_000, KEY), 'the sign-in is not made to last longer').toBe(true); expect(await page.evaluate(() => (window as any).__pdca.S.isAdmin)).toBe(false); await context.close();
  });

  test('Scenario: a signal again: what changed meanwhile shows, and the note goes', async ({ browser }) => {
    const context = await device(browser); await visit(context, ann); await site.close(); const page = await open(context); await shows(page, ann);
    for (const g of site.tables.games) if (g.home_name === ann.home) (g.game_days as { ground: string }[])[0].ground = 'Moved Oval'; await site.open();
    await page.evaluate(() => window.dispatchEvent(new Event('online'))); await expect(page.locator('.appts-page')).toContainText('Moved Oval', { timeout: 30_000 }); await expect(page.locator('.appts-page')).not.toContainText(ann.ground); await expect(note(page)).toHaveCount(0); await context.close();
  });

  test('Scenario: never opened with a signal: it says so, and shows nobody’s games', async ({ browser }) => {
    const context = await device(browser); await visit(context, bob); await signIn(context, ann); const online = await open(context); await online.evaluate(async () => { for (const k of await caches.keys()) if (k.startsWith('tu-data-')) await caches.delete(k); }); await site.close();
    const page = await open(context); const text = await page.locator('main').innerText(); for (const p of [ann, bob]) expect(text).not.toMatch(new RegExp(`${p.home}|${p.ground}`)); expect(text).toMatch(/Could not reach the server|offline|connection/i); await expect(note(page)).toBeVisible(); await context.close();
  });

  test('Scenario: an association with no round published yet, opened with a signal and then without: it says there are none, not that it failed', async ({ browser }) => {
    site.tables.rounds = []; site.tables.games = []; site.tables.appointments = []; const context = await device(browser); await signIn(context, ann); const first = await open(context), main = first.locator('main'); await expect(main).not.toContainText('Could not'); const seen = (await first.locator('.appts-page').innerText()).slice(0, 80);
    const ready = await first.evaluate(() => ('serviceWorker' in navigator ? Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise<boolean>(r => setTimeout(() => r(false), 30_000))]) : false)); test.skip(!ready, 'this build of the browser runs no service worker');
    await (await open(context)).waitForTimeout(1500); await site.close();
    const page = await open(context); await expect(page.locator('main')).not.toContainText(/Could not|went wrong/); await expect(page.locator('.appts-page')).toContainText(seen.split('\n')[0]); await expect(note(page)).toBeVisible(); await context.close();
  });

  test('Scenario: one association does not answer: the other’s appointments show, the page says whose are missing, and trying again brings them', async ({ browser }) => {
    site.silent = 'syn2'; const context = await device(browser); await context.addInitScript(() => { localStorage.setItem('pdca-org', 'syn'); localStorage.setItem('pdca-org-picked', 'syn'); }); await signIn(context, ann); const began = Date.now(), page = await open(context), main = page.locator('.appts-page'); expect(Date.now() - began, 'it waits some seconds, not half a minute').toBeLessThan(20_000);
    await expect(main).toContainText(ann.home); await expect(main).not.toContainText('(second association)'); await expect(main.locator('.missed-orgs')).toContainText('Could not load everything from Second Synthetic Association');
    site.silent = ''; await page.waitForTimeout(500); await main.getByRole('button', { name: 'Try again' }).click(); await expect(main).toContainText('(second association)', { timeout: 20_000 }); await expect(main.locator('.missed-orgs')).toHaveCount(0); await context.close();
  });

  test('Scenario: someone else signs in on the same device: only their own, and nothing of the first is left', async ({ browser }) => {
    const context = await device(browser); await visit(context, ann); await visit(context, bob);
    expect(await context.pages()[0].evaluate(async () => (await (await caches.open('tu-data-v2')).keys()).filter(r => r.url.includes('11111111')).length), 'the first person’s copy').toBe(0);
    await site.close(); const page = await open(context); await shows(page, bob); await expect(page.locator('main')).not.toContainText(ann.home); await context.close();
  });

  test('Scenario: signed out: the saved copy is gone, and without a signal there is nothing to see', async ({ browser, browserName }) => {
    const context = await device(browser); const page = await visit(context, ann); await page.evaluate(() => { (window as any).__pdca.go('/profile'); }); await settled(page); await page.getByRole('button', { name: 'Sign out' }).last().click();
    await page.locator('.ask-ok').click(); await page.waitForURL('**/', { timeout: 20_000 }); await page.waitForLoadState();
    await expect.poll(() => page.evaluate(async k => [localStorage.getItem(k), (await caches.keys()).filter(x => x.startsWith('tu-data-')).length], KEY).catch(() => null)).toEqual([null, 0]);
    await site.close(); for (const p of context.pages()) await p.close(); const after = await context.newPage();
    // Firefox was once seen to show its own "can't connect" page here, where the others open the app: written down, and nothing of hers is on it either.
    const opened = await after.goto('/appointments').then(() => true, e => { if (browserName === 'firefox' && /CONNECTION_REFUSED/.test(String(e))) return false; throw e; });
    test.info().annotations.push({ type: 'signed out, no signal', description: opened ? 'the app opened' : 'the browser’s own page' });
    if (opened) await settled(after); await expect(after.locator('body')).not.toContainText(ann.home); await expect(after.locator('.appts-page')).toHaveCount(0); await context.close();
  });
});
