import { test, expect } from '../../fixtures/test';
import { Given, When, Then, And } from '../../support/bdd';
import { rememberConfig } from '../../support/seed';
import { TEST_ORG } from '../../support/test-data';

// As an admin I give my association a logo, and umpires see it beside the association's name.
test('Scenario: the officer uploads a logo, an umpire sees it, and it is removed again', async ({ testOfficerPage: page, testUmpirePage: ump }) => {
  test.setTimeout(120_000);
  const card = page.locator('.assoc-card'), save = page.locator('.settings-save').getByRole('button', { name: /^Saved?$/ });
  const inSidebar = page.locator('.side-org-name .org-tile');
  const drawn = (img: import('@playwright/test').Locator) => img.evaluate((el: HTMLImageElement) => el.decode().then(() => el.naturalWidth));
  const openSettings = async () => { await page.goto('/settings/association'); await card.waitFor(); };
  const restore = await Given('the officer is signed in', async () => { await openSettings(); return rememberConfig(page); });
  try {
    await When('they choose a picture and save', async () => {
      const png = await page.evaluate(() => {                                    // a wide picture with blank edges
        const c = document.createElement('canvas'); c.width = 900; c.height = 500;
        const g = c.getContext('2d')!; g.fillStyle = '#0F3D2E'; g.fillRect(200, 100, 500, 300);
        return c.toDataURL('image/png').split(',')[1];
      });
      await card.locator('input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
      await expect(card.locator('.org-tile img')).toBeVisible();
      await save.click();
      await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
    });
    await Then('the sidebar shows it, small and trimmed', async () => {
      expect(await drawn(inSidebar.locator('img'))).toBe(192);
    });
    await And('an umpire sees it on My availability', async () => {
      await ump.goto('/my');
      const tile = ump.locator('.avail-card', { hasText: TEST_ORG.name }).first().locator('.org-tile img').first();
      await expect(tile).toBeVisible();
      expect(await drawn(tile)).toBe(192);
    });
    await When('the officer removes it', async () => {
      await card.getByRole('button', { name: 'Remove' }).click();
      const saving = page.waitForResponse(r => r.url().includes('/rest/v1/rpc/save_association') && r.request().method() === 'POST');
      await save.click();
      expect((await saving).ok(), 'saved before the page is left').toBe(true);
      await expect(card.getByText('Upload logo')).toBeVisible();
    });
    await Then('the initials are back', async () => {
      await openSettings();
      await expect(inSidebar).toBeVisible();
      await expect(inSidebar.locator('img')).toHaveCount(0);
    });
  } finally { await restore(); }
});
