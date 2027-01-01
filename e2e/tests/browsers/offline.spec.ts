import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { dayShown, OwnSite, PEOPLE, session, type Person } from '../../support/own-site';

// Without a signal the installed app opens and shows the appointment that was saved: this person's, in this association, with its day and
// ground. On the real build, in each engine. This is an engine on a computer, not an installed app on a phone: that is checked by hand.
const { ann, bob, ada } = PEOPLE;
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
const signIn = async (context: BrowserContext, p: Person, ranOut = false) => { const page = await context.newPage(); await page.goto('/version.json'); await page.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, JSON.stringify(session(p, { ranOut }))]); await page.close(); };
const settled = (page: Page) => page.waitForFunction(() => !!document.querySelector('main')?.dataset.path && !document.querySelector('main.busy, main .loading, #launch'), null, { timeout: 60_000 });
/** Opened from the home screen: a page of its own, with nothing in memory. start: without waiting for it to be drawn. */
async function start(context: BrowserContext, path = '/appointments', at?: Date) { for (const p of context.pages()) await p.close(); const page = await context.newPage(); if (at) await page.clock.setFixedTime(at); await page.goto(path); return page; }
async function open(context: BrowserContext, at?: Date, path?: string) { const page = await start(context, path, at); await settled(page); return page; }
/** Opened with a signal and looked at, until the service worker has this build and has saved what was read. */
async function visit(context: BrowserContext, p: Person) {
  await signIn(context, p); let page = await open(context); await shows(page, p);
  const ready = await page.evaluate(() => ('serviceWorker' in navigator ? Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise<boolean>(r => setTimeout(() => r(false), 30_000))]) : false));
  test.skip(!ready, 'this build of the browser runs no service worker');
  page = await open(context); await shows(page, p); await page.waitForTimeout(1500); return page;
}
/** What was pressed has ended, its own second tries included (the mark in the top bar is gone). */
const done = (page: Page) => page.waitForFunction(() => !document.documentElement.classList.contains('working') && !document.querySelector('main.busy'), null, { timeout: 60_000 });
const card = (page: Page, p: Person) => page.locator('.appts-page').locator('li, article, section, .card').filter({ hasText: `${p.home} v ${p.away}` }).last();
async function shows(page: Page, p: Person, within = 30_000) {
  const main = page.locator('.appts-page'); await expect(main).toContainText(p.home, { timeout: within }); await expect(page.locator('main')).not.toContainText('Could not');
  await expect(main).toContainText(p.away); await expect(main).toContainText(p.ground); await expect(main).toContainText(dayShown().replace(/^\w+,? /, ''));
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

// ----- the phone has a signal, but the server is in trouble: it refuses for a while, or never answers -----
const DAY = 86_400_000;
/** Everything kept of the reads, made this much older. */
const older = (page: Page, ms: number) => page.evaluate(async by => {
  const c = await caches.open('tu-data-v2');
  for (const r of await c.keys()) { const a = (await c.match(r, { ignoreVary: true }))!, h = new Headers(a.headers); h.set('x-su-saved', String(Number(h.get('x-su-saved')) - by)); await c.put(r, new Response(await a.text(), { status: 200, headers: h })); }
}, ms);

test.describe('Feature: the saved appointment while the server is in trouble', () => {
  for (const [why, trouble] of [
    ['the database refuses for now (503)', { status: 503, where: 'rest' }], ['the whole project is paused (540)', { status: 540, where: 'all', body: { message: 'Project paused' } }],
    ['the database takes too long (500)', { status: 500, where: 'rest', body: { code: '57014', message: 'canceling statement due to statement timeout' } }], ['too much is asked of it (429)', { status: 429, where: 'rest', body: { message: 'Too many requests' } }],
    ['nothing answers', { status: 'silent', where: 'all' }]] as [string, NonNullable<OwnSite['trouble']>][])
    test(`Scenario: ${why}: the saved appointment within 10 seconds, with when it was saved and that it may be out of date`, async ({ browser }) => {
      const context = await device(browser); await visit(context, ann); site.trouble = trouble;
      const page = await start(context); await shows(page, ann, 10_000);
      await expect(note(page)).toContainText(/saved on this device \d{1,2}:\d\d(am|pm), \d{1,2} \w+/); await expect(note(page)).toContainText('may be out of date'); await expect(note(page)).not.toContainText('You’re offline');
      site.trouble = null; await context.close();
    });

  for (const [why, status] of [['does not answer', 'silent'], ['refuses for now', 503], ['is paused', 540]] as [string, number | 'silent'][])
    test(`Scenario: the sign-in has run out and signing in ${why}: the saved appointment within 10 seconds, still signed in, and fresh again afterwards`, async ({ browser }) => {
      const context = await device(browser); await visit(context, ann); for (const p of context.pages()) await p.close(); site.trouble = { status, where: 'all' }; await signIn(context, ann, true);
      const page = await start(context); await shows(page, ann, 10_000); await expect(note(page)).toContainText('may be out of date');
      expect(await page.evaluate(k => !!localStorage.getItem(k), KEY), 'the sign-in is kept').toBe(true);
      site.trouble = null; await page.reload(); await shows(page, ann, 30_000); await expect(note(page)).toHaveCount(0); await context.close();
    });

  test('Scenario: the server is back: what changed meanwhile shows by itself, and the note goes', async ({ browser }) => {
    const context = await device(browser); await visit(context, ann); site.trouble = { status: 503, where: 'rest' };
    const page = await open(context); await shows(page, ann); await expect(note(page)).toBeVisible();
    for (const g of site.tables.games) if (g.home_name === ann.home) (g.game_days as { ground: string }[])[0].ground = 'Moved Oval'; site.trouble = null;
    await expect(page.locator('.appts-page')).toContainText('Moved Oval', { timeout: 45_000 }); await expect(note(page)).toHaveCount(0); await context.close();
  });

  test('Scenario: a server that answers, but slowly: the saved copy first, then what it says, and the note goes', async ({ browser }) => {
    const context = await device(browser); await visit(context, ann); for (const g of site.tables.games) if (g.home_name === ann.home) (g.game_days as { ground: string }[])[0].ground = 'Moved Oval'; site.slow = 6500;
    const page = await start(context); await shows(page, ann, 10_000); await expect(note(page)).toContainText('may be out of date'); site.slow = 0;
    await expect(page.locator('.appts-page')).toContainText('Moved Oval', { timeout: 45_000 }); await expect(note(page)).toHaveCount(0); await context.close();
  });

  test('Scenario: the sign-in runs out while the app is open, and can’t be renewed just now: their own pages still open, from the saved copy', async ({ browser }) => {
    const context = await device(browser); await visit(context, ann); let page = await open(context, undefined, '/my'); await expect(page.locator('main')).toContainText('Senior'); await page.waitForTimeout(1500);
    page = await open(context, undefined, '/profile'); await page.waitForTimeout(1000); site.trouble = { status: 503, where: 'all' }; await page.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, JSON.stringify(session(ann, { ranOut: true }))]);
    await page.evaluate(() => { (window as any).__pdca.S.store.clearMemory(); (window as any).__pdca.go('/appointments'); }); await expect(page.locator('.appts-page')).toContainText(ann.ground, { timeout: 30_000 });
    expect(await page.evaluate(k => !!localStorage.getItem(k), KEY)).toBe(true); site.trouble = null; await context.close();
  });

  test('Scenario: saved 14 days ago less a minute it shows; a minute more and it does not, and it is gone from the phone', async ({ browser }) => {
    const context = await device(browser); let page = await visit(context, ann); await older(page, 14 * DAY - 120_000); site.trouble = { status: 503, where: 'rest' };
    page = await open(context); await shows(page, ann); await page.waitForTimeout(1000);
    page = await open(context); await shows(page, ann);                     // trying in vain twice has not made it any newer
    await older(page, 180_000); page = await open(context); await expect(page.locator('main')).not.toContainText(ann.ground);
    await expect.poll(() => page.evaluate(async () => (await (await caches.open('tu-data-v2')).keys()).length)).toBe(0); await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible(); await context.close();
  });

  test('Scenario: the same without a signal at all: 14 days and no longer', async ({ browser }) => {
    const context = await device(browser); let page = await visit(context, ann); await older(page, 14 * DAY + 60_000); await site.close();
    page = await open(context); await expect(page.locator('main')).not.toContainText(ann.ground); await context.close();
  });

  for (const [why, status, body] of [['the sign-in is refused (401)', 401, { code: 'PGRST301', message: 'JWT expired' }], ['the right is refused (403)', 403, { code: '42501', message: 'permission denied for table rounds' }]] as [string, number, unknown][])
    test(`Scenario: ${why}: that is an answer, not an outage, so nothing saved is shown in its place`, async ({ browser }) => {
      const context = await device(browser); await visit(context, ann); site.trouble = { status, where: 'rest', body };
      const page = await open(context); await expect(page.locator('main')).not.toContainText(ann.ground); await expect(note(page)).toHaveCount(0); await context.close();
    });

  test('Scenario: turned down by an association, then the server is in trouble: that association’s saved appointment is not shown, the other’s is', async ({ browser }) => {
    const context = await device(browser); await visit(context, ann); const m = site.tables.memberships.find(x => x.association_id === 'syn2' && x.email === ann.email)!; Object.assign(m, { rejected: true, approved: false, active: false });
    for (const t of ['rounds', 'games', 'appointments']) site.tables[t] = site.tables[t].filter(x => x.association_id !== 'syn2');
    await open(context).then(p => p.waitForTimeout(1500)); site.trouble = { status: 503, where: 'rest' };
    const page = await open(context); await expect(page.locator('.appts-page')).toContainText(ann.home); await expect(page.locator('main')).not.toContainText('(second association)');
    expect(await page.evaluate(async () => { const c = await caches.open('tu-data-v2'); for (const r of await c.keys()) if ((await (await c.match(r, { ignoreVary: true }))!.text()).includes('(second association)')) return true; return false; }), 'nor is it left on the phone').toBe(false); await context.close();
  });

  test('Scenario: someone else’s saved appointment is never shown, in trouble either', async ({ browser }) => {
    const context = await device(browser); await visit(context, bob); await signIn(context, ann); site.trouble = { status: 503, where: 'rest' };
    const page = await open(context); const text = await page.locator('main').innerText(); expect(text).not.toMatch(new RegExp(`${bob.home}|${bob.ground}`)); await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible(); await context.close();
  });
});

test.describe('Feature: after trouble, Try again brings the person’s own page back', () => {
  for (const [path, sees] of [['/appointments', ann.ground], ['/my', 'availability'], ['/profile', ann.email]] as [string, string][])
    test(`Scenario: ${path}, nothing saved on this phone: it says the server could not be reached, and Try again shows the page`, async ({ browser }) => {
      const context = await device(browser); await signIn(context, ann); site.trouble = { status: 503, where: 'rest' };
      const page = await open(context, undefined, path); await expect(page.locator('main')).not.toContainText('Join an association'); const again = page.getByRole('button', { name: 'Try again' }); await expect(again).toBeVisible();
      await again.click(); await page.waitForTimeout(300); await done(page); await expect(again).toBeVisible(); await expect(page.locator('main')).not.toContainText('Join an association');
      site.trouble = null; await page.waitForTimeout(300); await again.click(); await expect(page.locator('main')).toContainText(new RegExp(sees, 'i'), { timeout: 30_000 }); await expect(page.locator('main')).not.toContainText('Join an association'); await expect(again).toHaveCount(0);
      expect(await page.evaluate(() => { const s = (window as any).__pdca.S; return [s.org && s.org.id, !!s.umpire, s.myOrgs.length]; })).toEqual([expect.any(String), true, 2]); await context.close();
    });

  for (const [path, sees] of [['/allocate', 'Allocate'], ['/members', 'Members'], ['/appointments', ada.ground], ['/', 'Allocate']])
    test(`Scenario: an admin at ${path}: Try again brings the admin’s own page back, in the association they run`, async ({ browser }) => {
      const context = await device(browser); await signIn(context, ada); site.trouble = { status: 503, where: 'rest' };
      const page = await open(context, undefined, path), again = page.getByRole('button', { name: 'Try again' }); await expect(again).toBeVisible(); await expect(page.locator('main')).not.toContainText(/Join an association|only for the association|do not have access/);
      site.trouble = null; await again.click(); await expect(page.locator('body')).toContainText(sees, { timeout: 30_000 }); await expect(again).toHaveCount(0);
      expect(await page.evaluate(() => { const s = (window as any).__pdca.S; return [s.org && s.org.id, s.isAdmin, s.perms, s.myOrgs.length]; })).toEqual(['syn', true, null, 2]); await context.close();
    });

  test('Scenario: what was being typed stays when the server comes back: the page waits, and says so', async ({ browser }) => {
    const context = await device(browser); await visit(context, ann); await open(context, undefined, '/profile/edit').then(p => p.waitForTimeout(1000)); site.trouble = { status: 503, where: 'rest' };
    const page = await open(context, undefined, '/profile/edit'), box = page.locator('main input[type=text], main input:not([type])').first(); await expect(note(page)).toBeVisible(); await box.fill('Typed meanwhile');
    site.trouble = null; await page.evaluate(() => window.dispatchEvent(new Event('online'))); await expect(note(page)).toContainText('Connected again'); await page.waitForTimeout(1000); await expect(box).toHaveValue('Typed meanwhile'); await context.close();
  });

  test('Scenario: only the person’s own membership could not be read: still not "Join an association"', async ({ browser }) => {
    const context = await device(browser); await signIn(context, ann); site.trouble = { status: 503, where: 'rest', only: /start_context|memberships/ };
    const page = await open(context); await expect(page.locator('main')).not.toContainText('Join an association'); site.trouble = null; await page.getByRole('button', { name: 'Try again' }).click(); await shows(page, ann, 30_000); await context.close();
  });

  test('Scenario: nothing saved and nothing answers: after a while it says so, without telling the person to sign out', async ({ browser }) => {
    const context = await device(browser); await signIn(context, ann); site.trouble = { status: 'silent', where: 'rest' }; const page = await start(context);
    await expect(page.locator('main')).toContainText('This is taking longer than it should', { timeout: 40_000 }); await expect(page.locator('main')).not.toContainText('sign out and sign in again');
    // Pressed while nothing answers yet: once it does, the page comes by itself, and the button may be gone before it is pressed.
    await Promise.all([page.waitForEvent('domcontentloaded'), page.getByRole('button', { name: 'Try again' }).click()]); site.trouble = null; await shows(page, ann, 60_000); await context.close();
  });
});
