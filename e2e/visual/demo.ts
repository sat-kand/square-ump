import type { BrowserContext, Page } from '@playwright/test';

/** Every visual check runs on this day (a Wednesday in the season), so the demo's rounds and dates never move. */
export const TODAY = new Date('2026-12-16T10:00:00+11:00');
export const ADMIN = '.auth/visual-admin.json';
export const UMPIRE = '.auth/visual-umpire.json';
/** The demo association's own address (js/sites.js). */
export const OWN = 'http://pdca.localhost:4173';
export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1280, height: 900 };

/** The same "random" numbers every time, so the sample data comes out the same, and nothing loaded from other sites. */
export async function steady(context: BrowserContext) {
  await context.route(url => !/^https?:\/\/([a-z-]+\.)?localhost[:/]/.test(url.href), route => route.abort());      // nothing from outside (Google sign-in button and the like)
  await context.addInitScript(() => {
    localStorage.setItem('su-privacy-notice', '2027-01-10');      // closed: the saved pictures are of the screens themselves
    let s = 20261216;
    Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  });
}

/** Open a page, wait for the app to finish drawing it, and hide what changes on its own (the demo strip, toasts). */
export async function open(page: Page, path: string) {
  await page.clock.setFixedTime(TODAY);
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await page.locator('#app, #landing').filter({ visible: true }).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '.demo-banner, .toasts, #toasts { display: none !important; }' });
  await page.waitForTimeout(400);
}
