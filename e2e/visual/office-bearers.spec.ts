import { test, expect, type Page } from '@playwright/test';
import { ADMIN, DESKTOP, PHONE, open, steady } from './demo';

// Office bearers linked to member profiles, on the demo copy: suggested while typing, offered on the Members page when
// someone of that name is a member, and shown on the list and the profile.
test.use({ storageState: ADMIN });

const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const bearers = (page: Page) => page.evaluate(() => (window as any).__pdca.S.store.org.bearers || []);
// Two members of the sample data, as someone would have typed their names before linking was possible.
const typed = (page: Page) => page.evaluate(async () => {
  const { store } = (window as any).__pdca.S;
  const all = (await store.listUmpires()).filter((u: any) => u.approved || u.active).sort((a: any, b: any) => a.name.localeCompare(b.name));
  await store.saveOrg({ bearers: [{ role: 'President', name: all[0].name.toUpperCase() }, { role: 'Secretary', name: all[1].name }] });
  return all.slice(0, 2).map((u: any) => ({ name: u.name, pid: String(u.pid) }));
});

for (const [where, size] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test.describe(`Feature: office bearers and member profiles (${where})`, () => {
    test.beforeEach(async ({ context, page }) => { await steady(context); await page.setViewportSize(size); });

    test('Scenario: the admin is offered the link on the Members page', async ({ page }) => {
      await open(page, '/members');
      const [one, two] = await typed(page);
      await open(page, '/members');
      const notes = page.locator('.bearer-note');
      await expect(notes).toHaveCount(2);
      await expect(page.locator('table.members .chip.bearer')).toHaveCount(0);
      await shot(page, `${where}-notice`);
      await notes.first().getByRole('button', { name: 'Link profile' }).click();
      await expect(notes).toHaveCount(1);
      await expect(page.locator('table.members .chip.bearer')).toHaveText('President');
      await notes.first().getByRole('button', { name: 'Not the same person' }).click();
      await expect(notes).toHaveCount(0);
      expect(await bearers(page)).toEqual([{ role: 'President', name: one.name, pid: one.pid }, { role: 'Secretary', name: two.name, not: [two.pid] }]);
      await shot(page, `${where}-list`);
      await open(page, `/member/${one.pid}`);
      await expect(page.locator('.member-profile')).toContainText('Office bearer');
      await expect(page.locator('.member-profile')).toContainText('President');
      await shot(page, `${where}-profile`);
    });

    test('Scenario: names are suggested from the third letter and picked in Settings', async ({ page }) => {
      await open(page, '/members');
      const [one, two] = await typed(page);
      await open(page, '/settings');
      await expect(page.locator('.bearer-link')).toHaveCount(2);
      await shot(page, `${where}-settings-unlinked`);
      const name = page.getByLabel('Office bearer 2 name');
      await name.fill(two.name.slice(0, 2));
      await expect(page.locator('.bearer-found:visible')).toHaveCount(0);
      await name.fill(two.name.slice(0, 3));
      await expect(page.locator('.bearer-found:visible .bearer-pick').first()).toBeVisible();
      await name.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await shot(page, `${where}-settings-suggest`);
      await page.locator('.bearer-pick:visible', { hasText: two.name }).first().click();
      // Linked: the box gives way to a link to their profile.
      await expect(name).toHaveCount(0);
      const profile = page.locator('.bearer-member');
      await expect(profile).toHaveText(two.name);
      await expect(profile).toHaveAttribute('href', `/member/${two.pid}`);
      await expect(page.locator('.bearer-link')).toHaveCount(1);
      await page.locator('.settings-save').getByRole('button', { name: 'Save' }).click();
      await expect(page.locator('.settings-save').getByRole('button', { name: 'Saved' })).toBeVisible();
      expect((await bearers(page))[1]).toEqual({ role: 'Secretary', name: two.name, pid: two.pid });
      expect(one.pid).not.toBe(two.pid);
      await profile.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await shot(page, `${where}-settings-linked`);
      await profile.click();
      await expect(page).toHaveURL(new RegExp(`/member/${two.pid}$`));
      await expect(page.locator('.member-profile')).toContainText('Secretary');
    });
  });
}
