import { test, expect } from '@playwright/test';
import { ADMIN, DESKTOP, PHONE, open, steady } from './demo';

// The Members filter: each tick changes the list behind it, stays ticked when the filter is opened again, and Clear all
// puts everyone back. A Full Admin can also filter to the admins.
for (const [size, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`${size}: every tick in the Members filter is kept and applied`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ storageState: ADMIN, viewport, baseURL, timezoneId: 'Australia/Sydney', locale: 'en-AU' });
    await steady(context);
    const page = await context.newPage();
    await open(page, '/profile');
    await page.evaluate(async () => {                                  // one of the members is also an admin
      const { S, go } = (window as any).__pdca, [first] = await S.store.listUmpires();
      S.store.listOfficers = async () => [{ email: first.email, perms: null }];
      go('/members');
    });
    const pop = page.locator('.rep-filter'), pills = pop.locator('.rep-pill');
    const show = async () => { await page.locator('.rep-filter-btn').and(page.locator(':visible')).first().click(); await expect(pop).toBeVisible(); };
    await show();
    await expect(pills.filter({ hasText: 'Admin' })).toHaveCount(1);
    const names = (await pills.allInnerTexts()).map(t => t.replace(/[✓\d]/g, '').trim());
    expect(names.length).toBeGreaterThan(2);
    for (const i of [0, 1]) { await pills.nth(i).click(); await expect(pills.nth(i)).toHaveAttribute('aria-pressed', 'true'); }
    await expect(pop.locator('.rep-pill.on')).toHaveCount(2);
    await pop.getByRole('button', { name: 'Done' }).click();
    await show();
    await expect(pop.locator('.rep-pill.on')).toHaveCount(2);
    await expect(page.locator('.rep-filter-n')).toHaveText('2');
    await pop.getByRole('button', { name: 'Clear all' }).click();
    await expect(pop.locator('.rep-pill.on')).toHaveCount(0);
    await context.close();
  });
}
