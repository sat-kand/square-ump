import { test, expect, type Page } from '@playwright/test';
import { ADMIN, DESKTOP, OWN, PHONE, UMPIRE, open, steady } from './demo';

// Pictures of the key screens, on a computer, on a phone and in the installed app. A failure shows the old picture, the
// new one and the difference in the report: if the change was meant, make new saved pictures (see README.md).

type Way = { name: string; viewport: { width: number; height: number }; app?: boolean };
const WAYS: Way[] = [
  { name: 'desktop', viewport: DESKTOP },
  { name: 'phone', viewport: PHONE },
  { name: 'app', viewport: PHONE, app: true },
];

/** The first coming round on Allocate (the demo's rounds are named after their dates, which are fixed). */
async function firstRound(page: Page) {
  await open(page, '/allocate');
  const href = await page.locator('a[href^="/round/"]').first().getAttribute('href');
  expect(href, 'Allocate lists a round').toBeTruthy();
  return href!;
}

for (const way of WAYS) {
  test.describe(`officer · ${way.name}`, () => {
    test.use({ storageState: ADMIN, viewport: way.viewport });
    test.beforeEach(async ({ context }) => {
      await steady(context);
      if (way.app) await context.addInitScript(() => sessionStorage.setItem('tu-app-preview', '1'));
    });

    for (const [name, path] of [
      ['allocate', '/allocate'], ['past-allocations', '/allocate/past'], ['availabilities', '/availability'], ['reports', '/reports'],
      ['members', '/members'], ['meetings', '/meetings'], ['settings', '/settings'], ['membership-form', '/settings/membership-form'], ['match-report-settings', '/settings/match-reports'],
      ...(way.app ? [['more', '/more']] : []),
    ] as const) {
      test(name, async ({ page }) => {
        await open(page, path);
        await expect(page).toHaveScreenshot(`officer-${way.name}-${name}.png`, { fullPage: true });
      });
    }

    for (const [name, tab] of [['round-assign', ''], ['round-availability', '/availability'], ['round-report', '/report']] as const) {
      test(name, async ({ page }) => {
        const round = await firstRound(page);
        await open(page, round + tab);
        await expect(page).toHaveScreenshot(`officer-${way.name}-${name}.png`, { fullPage: true });
      });
    }

    test('member profile', async ({ page }) => {
      await open(page, '/members');
      await page.locator('a.member-link').first().click();
      await page.waitForURL(/\/member\//);
      await open(page, new URL(page.url()).pathname);
      await expect(page).toHaveScreenshot(`officer-${way.name}-member.png`, { fullPage: true });
    });
  });
}

for (const way of WAYS.filter(w => w.name !== 'desktop')) {
  test.describe(`umpire · ${way.name}`, () => {
    test.use({ storageState: UMPIRE, viewport: way.viewport });
    test.beforeEach(async ({ context }) => {
      await steady(context);
      if (way.app) await context.addInitScript(() => sessionStorage.setItem('tu-app-preview', '1'));
    });
    for (const [name, path] of [['appointments', '/appointments'], ['my-availability', '/my'], ['statistics', '/stats'], ['profile', '/profile']] as const) {
      test(name, async ({ page }) => {
        await open(page, path);
        await expect(page).toHaveScreenshot(`umpire-${way.name}-${name}.png`, { fullPage: true });
      });
    }
  });
}

for (const way of WAYS.slice(0, 2)) {
  test.describe(`signed out · ${way.name}`, () => {
    test.use({ viewport: way.viewport });
    test.beforeEach(async ({ context }) => { await steady(context); });
    for (const [name, path] of [['home', '/'], ['sign-in', '/signin'], ['association-page', OWN + '/'], ['association-join', OWN + '/join']] as const) {
      test(name, async ({ page }) => {
        await open(page, path);
        await expect(page).toHaveScreenshot(`public-${way.name}-${name}.png`, { fullPage: true });
      });
    }
  });
}
