import { test as setup, expect } from '@playwright/test';
import { ADMIN, DESKTOP, TODAY, UMPIRE, steady } from './demo';

// Signs in to the demo as the officer, loads the sample data, and keeps the session for the officer and for an umpire.
setup('demo with sample data', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: DESKTOP });
  await steady(context);
  const page = await context.newPage();
  await page.clock.setFixedTime(TODAY);
  await page.goto('/signin');
  await page.getByLabel('Email Address').fill('admin@demo.test');
  await page.getByRole('button', { name: /^Sign in/ }).click();
  await page.waitForURL(url => !url.pathname.startsWith('/signin'));
  await page.getByRole('button', { name: 'Load sample data' }).click();
  await expect(page.getByText(/Loaded sample umpires/)).toBeVisible({ timeout: 30_000 });
  await context.storageState({ path: ADMIN });
  // The same browser data, signed in as a sample umpire instead.
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('pdca-umpires-demo-v2')!);
    db.session = 'umpire1@demo.test';
    localStorage.setItem('pdca-umpires-demo-v2', JSON.stringify(db));
  });
  await context.storageState({ path: UMPIRE });
  await context.close();
});
