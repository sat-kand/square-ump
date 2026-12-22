import { test, expect, type Page } from '@playwright/test';
import { ADMIN, UMPIRE, open, steady } from './demo';

// No page slides sideways on a phone: nothing is wider than the screen, except inside a part that scrolls on its own
// (a table, the tabs of a page).

const WIDTHS = [360, 390, 430];

/** How far the page can slide, and what sticks out (to say so when the check fails). */
const slide = (page: Page) => page.evaluate(() => {
  const root = document.documentElement, wide = root.clientWidth;
  const by = root.scrollWidth - wide;
  const out = by <= 0 ? [] : [...document.querySelectorAll('body *')].filter(el => {
    const b = el.getBoundingClientRect();
    if (!b.width || b.right <= wide + 0.5) return false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return false;
    return true;
  }).map(el => `${el.tagName.toLowerCase()}.${el.getAttribute('class') || ''} to ${Math.round(el.getBoundingClientRect().right)}`);
  return { by, out: out.slice(0, 12) };
});

async function check(page: Page, path: string) {
  await open(page, path);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(100);
    expect.soft(await slide(page), `${path} at ${width}px`).toEqual({ by: 0, out: [] });
  }
}

const PAGES = {
  officer: ['/allocate', '/allocate/past', '/availability', '/reports', '/members', '/meetings', '/settings', '/settings/association', '/settings/groups', '/settings/membership-form', '/settings/match-reports', '/profile', '/profile/edit', '/appointments', '/my', '/stats'],
  umpire: ['/appointments', '/my', '/stats', '/profile', '/profile/edit'],
  'signed out': ['/', '/signin', '/terms', '/privacy'],
};

for (const [who, paths] of Object.entries(PAGES)) {
  test.describe(`${who} · no sideways slide`, () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(who === 'signed out' ? {} : { storageState: who === 'umpire' ? UMPIRE : ADMIN }) });
    test.beforeEach(async ({ context }) => { await steady(context); });
    for (const path of paths) test(path, async ({ page }) => { await check(page, path); });
    if (who !== 'officer') return;
    test('a round and a member', async ({ page }) => {
      await open(page, '/allocate');
      const round = (await page.locator('a[href^="/round/"]').first().getAttribute('href'))!;
      await open(page, '/members');
      const member = (await page.locator('a.member-link').first().getAttribute('href'))!;
      for (const path of [round, `${round}/availability`, `${round}/report`, member]) await check(page, path);
    });
  });
}
