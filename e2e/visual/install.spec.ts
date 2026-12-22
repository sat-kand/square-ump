import { test, expect, devices, type Page } from '@playwright/test';
import { UMPIRE, ADMIN, OWN, steady } from './demo';
import { Given, When, Then, And } from '../support/bdd';

// Installing on an Android phone, with the browser's "this can be installed" stood in for (a test browser never sends it).
const { defaultBrowserType: _, ...android } = devices['Pixel 7'];
type Says = 'early' | 'never';
async function phone(page: Page, says: Says) {
  await page.addInitScript(s => {
    if (s !== 'early') return;
    // As Chrome does: once, before the app's own files have loaded.
    addEventListener('DOMContentLoaded', () => { const e: any = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = async () => { (window as any).prompted = true; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); dispatchEvent(e); });
  }, says);
}
const drawerInstall = async (page: Page) => { await page.locator('.hamburger').click(); return page.locator('dialog.nav-drawer .drawer-install'); };

test.describe('Feature: installing the app on Android', () => {
  test.use({ ...android, storageState: UMPIRE });
  test.beforeEach(async ({ context }) => { await steady(context); });

  test('Scenario: one tap on My Appointments opens the phone\'s own prompt', async ({ page }) => {
    await Given('a phone without the app, which says so before the app has loaded', async () => { await phone(page, 'early'); await page.goto('/appointments'); });
    await Then('the card is there', () => expect(page.locator('.install-card.shown')).toBeVisible({ timeout: 10_000 }));
    await When('they tap Install App', () => page.locator('.install-go').click());
    await Then('the phone\'s prompt opens', () => expect.poll(() => page.evaluate(() => (window as any).prompted)).toBe(true));
  });

  test('Scenario: the card and the menu item are there even when the browser says nothing', async ({ page }) => {
    await Given('a browser that never says the app can be installed', async () => { await phone(page, 'never'); await page.goto('/appointments'); });
    await Then('the card still comes', () => expect(page.locator('.install-card.shown')).toBeVisible({ timeout: 10_000 }));
    await When('they use the menu instead', async () => { await page.locator('.install-close').click(); await (await drawerInstall(page)).getByRole('button', { name: 'Install' }).click(); });
    await Then('it shows the taps it takes', () => expect(page.locator('.install-sheet')).toContainText('Open your browser’s menu', { timeout: 10_000 }));
  });

  test('Scenario: once the app is on the phone, the menu no longer offers it', async ({ page: first }) => {
    let page = first;
    await Given('a phone that has just installed it', async () => { await phone(page, 'early'); await page.goto('/appointments'); await page.waitForTimeout(500); await page.evaluate(() => dispatchEvent(new Event('appinstalled'))); });
    await When('the website is opened in the browser again, which no longer says it can be installed', async () => {
      const again = await page.context().newPage(); await again.goto('/appointments'); await again.waitForTimeout(5000); await page.close(); page = again;
    });
    await Then('neither the menu nor the card offers it', async () => { await expect(await drawerInstall(page)).toBeHidden(); await expect(page.locator('.install-card.shown')).toHaveCount(0); });
  });

  test('Scenario: uninstalled after "Not now", it is offered again', async ({ page }) => {
    await Given('a phone that said Not now, then had the app', async () => {
      await phone(page, 'early');
      await page.goto('/appointments'); await page.locator('.install-close').click({ timeout: 10_000 });
      await page.reload(); await page.waitForTimeout(2500); await expect(page.locator('.install-card.shown')).toHaveCount(0);
      await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
    });
    await When('it is uninstalled and My Appointments is opened', () => page.reload());
    await Then('the card is back', () => expect(page.locator('.install-card.shown')).toBeVisible({ timeout: 10_000 }));
  });

  test('Scenario: it is offered on My Appointments, not on My Availability', async ({ page }) => {
    await When('My Availability is open', async () => { await phone(page, 'early'); await page.goto('/my'); await page.waitForTimeout(2500); });
    await Then('there is no card, and the menu offers it', async () => { await expect(page.locator('.install-card')).toHaveCount(0); await expect(await drawerInstall(page)).toBeVisible(); });
    await And('the account menu does not', async () => { await page.keyboard.press('Escape'); await page.locator('.who-menu summary').click(); await expect(page.locator('.who-menu')).not.toContainText(/install/i); });
  });
});

test('An association\'s public page has no install button', async ({ browser }) => {
  const context = await browser.newContext({ ...android }); await steady(context);
  const page = await context.newPage();
  await page.goto(OWN + '/');
  await expect(page.locator('.site-page')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/install/i);
  await context.close();
});

test('A computer is never offered it', async ({ browser }) => {
  const context = await browser.newContext({ storageState: ADMIN }); await steady(context);
  const page = await context.newPage();
  await page.goto('/allocate');
  await expect(page.locator('body')).not.toContainText(/install/i);
  await context.close();
});
