import { test, expect } from '../../fixtures/test';
import { MembersPage } from '../../pages/MembersPage';
import { Given, When, Then, And } from '../../support/bdd';
import { rememberConfig } from '../../support/seed';
import { UMP2 } from '../../support/test-data';

// As an admin I name my association's membership types and give one to a member.
test('Scenario: the officer adds a membership type, gives it to a member, renames it and removes it again', async ({ testOfficerPage: page }) => {
  test.setTimeout(180_000);
  const members = new MembersPage(page);
  const card = page.locator('.type-card'), form = page.locator('.rep-edit-form');
  const openTypes = async () => { await page.goto('/settings/membership-form'); await card.waitFor(); };
  const restore = await Given('the officer is signed in', async () => { await members.start(); return rememberConfig(page); });
  try {
    await When('they add the type E2E Life Member', async () => {
      await openTypes();
      await card.getByRole('button', { name: '+ Add type' }).click();
      await form.getByLabel('Name').fill('E2E Life Member');
      await form.getByRole('button', { name: 'Add type' }).click();
      await expect(page.locator('#toasts'), 'the message after saving').toContainText('Added "E2E Life Member"');
      await expect(card.getByRole('button', { name: 'Edit E2E Life Member' })).toBeVisible();
    });
    await And('they pick it on Sam Rivers\'s profile', async () => {
      await page.goto(`/member/${UMP2.pid}`);
      await page.getByLabel('Membership Type').selectOption({ label: 'E2E Life Member' });
      await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
    });
    await Then('the Members list shows it under Membership Type', async () => {
      await members.open();
      await expect(members.table.locator('thead')).toContainText('Membership Type');
      await expect(members.row(UMP2.name)).toContainText('E2E Life Member');
    });
    await When('they rename the type', async () => {
      await openTypes();
      await card.getByRole('button', { name: 'Edit E2E Life Member' }).click();
      await form.getByLabel('Name').fill('E2E Honorary');
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
    });
    await Then('the member shows the new name', async () => {
      await members.open();
      await expect(members.row(UMP2.name)).toContainText('E2E Honorary');
    });
    await When('they remove it', async () => {
      await openTypes();
      await card.getByRole('button', { name: 'Edit E2E Honorary' }).click();
      await expect(form).toContainText('1 member has this type');
      await form.getByRole('button', { name: 'Remove' }).click();
      await expect(page.getByText('Removed "E2E Honorary"')).toBeVisible();
    });
    await Then('the member is back on the default type', async () => {
      await members.open();
      await expect(members.row(UMP2.name).locator('.chip')).toHaveText('Member');
    });
  } finally { await restore(); }
});
