import { test, expect, type Browser } from '@playwright/test';
import { ADMIN, DESKTOP, PHONE, UMPIRE, open, steady } from './demo';

// Bug reports and suggestions, on the demo: what anyone can send, and the platform owner's page (which the staging tests'
// accounts cannot open, as they are not the owner). SHOTS=<folder> keeps a picture of each step.

async function person(browser: Browser, baseURL: string | undefined, state: string, viewport: { width: number; height: number }, app = false) {
  const context = await browser.newContext({ storageState: state, viewport, baseURL, timezoneId: 'Australia/Sydney', locale: 'en-AU' });
  await steady(context);
  if (app) await context.addInitScript(() => sessionStorage.setItem('tu-app-preview', '1'));
  return context.newPage();
}
const shot = (page: import('@playwright/test').Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);

test('anyone can send a suggestion, and an empty one is not sent', async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL, UMPIRE, PHONE, true);
  await open(page, '/profile');
  await page.getByRole('button', { name: 'Report a bug or suggestion' }).click();
  const text = page.locator('.fb-pop textarea'), send = page.getByRole('button', { name: 'Send' });
  await send.click();
  await expect(text).toBeVisible();                                 // still open: nothing was typed
  await shot(page, '1-empty');
  await page.getByRole('button', { name: 'I have a suggestion' }).click();
  await text.fill('Could I copy last month’s availability to this month?');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Report a bug or suggestion' }).click();
  await expect(text).toHaveValue(/copy last month/);                // kept
  await shot(page, '2-form');
  await send.click();
  await expect(page.getByText('Your suggestion has been sent.')).toBeVisible();
  await shot(page, '3-sent');
});

test('the owner reads them and sets a status; an admin who is not the owner has no such page', async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL, ADMIN, DESKTOP);
  await open(page, '/feedback');
  await expect(page.getByText('Page not found.')).toBeVisible();
  await page.evaluate(async () => {
    const { S, go } = (window as any).__pdca;
    S.owner = { waiting: 2 };
    for (const f of [{ kind: 'bug', message: 'I tapped Send on my match report and it went back to the start.\nI had to type it all again.' }, { kind: 'idea', message: 'A <b>dark</b> theme please' }]) {
      await S.store.sendFeedback({ ...f, name: 'Dana Whitlock', page: 'Match report (/report/x/y/z)', device: 'iPhone, Safari, installed app, 390 × 844', version: '8a8b02d' });
      await new Promise(r => setTimeout(r, 5));
    }
    go('/allocate'); await new Promise(r => setTimeout(r, 300)); go('/feedback');
  });
  const row = page.locator('.fb-card .rep-row');
  await expect(row).toHaveCount(2);
  await expect(row.first()).toContainText('A <b>dark</b> theme please');            // shown as typed, never as markup
  await shot(page, '4-list');
  await page.locator('.who-menu summary').click();
  await expect(page.locator('.who-menu a[href="/feedback"]')).toContainText('2');
  await shot(page, '5-menu');
  await page.keyboard.press('Escape');
  await row.last().click();
  await shot(page, '6-report');
  await page.locator('.fb-pop select').selectOption('planned');
  await page.locator('.fb-pop').getByRole('button', { name: 'Save' }).click();
  await expect(row).toHaveCount(1);
  await page.getByRole('button', { name: /^Planned/ }).click();
  await expect(row).toContainText('I tapped Send');
  await page.setViewportSize(PHONE);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways slide').toBe(0);
  await shot(page, '7-phone');
});

test('admins in the installed app find it under More', async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL, ADMIN, PHONE, true);
  await open(page, '/more');
  const link = page.getByRole('button', { name: 'Report a bug or suggestion' });
  await link.scrollIntoViewIfNeeded();
  await shot(page, '8-more');
  await link.click();
  await expect(page.locator('.fb-pop textarea')).toBeVisible();
});
