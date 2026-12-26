import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { DESKTOP, PHONE, TODAY, UMPIRE } from './demo';

// The saved sign-in carries the "closed" mark that steady() sets for every other check: taken out here.
const signedIn = () => {
  const state = JSON.parse(readFileSync(UMPIRE, 'utf8'));
  for (const o of state.origins) o.localStorage = o.localStorage.filter((x: { name: string }) => x.name !== 'su-privacy-notice');
  return state;
};
for (const [name, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`privacy change notice · ${name}: told, readable, closed for good`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport, storageState: signedIn() });
    const page = await context.newPage();
    await page.clock.setFixedTime(TODAY);
    await page.goto('/appointments');
    const note = page.locator('.policy-bar');
    await expect(note).toContainText('10 January 2027');
    await note.getByRole('link', { name: 'See what’s changing' }).click();
    await expect(page.getByText('What changes on 10 January 2027')).toBeVisible();
    await expect(note).toHaveCount(0);
    await page.goto('/appointments');
    await note.getByRole('button', { name: 'Dismiss' }).click();
    await page.reload();
    await expect(page.locator('#app .loading')).toHaveCount(0);
    await expect(note).toHaveCount(0);
    await context.close();
  });
}
