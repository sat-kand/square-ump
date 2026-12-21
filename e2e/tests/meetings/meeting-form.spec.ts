import { test, expect } from '../../fixtures/test';
import { AppShell } from '../../pages/AppShell';
import { Given, When, Then, And } from '../../support/bdd';
import { snap } from '../../support/snap';

// As an admin who missed some fields, I see all of them at once, not one message after another. Nothing is saved here.
test('Scenario: calling a meeting with fields left empty marks them all in red, and each clears as it is filled', async ({ testOfficerPage: page }) => {
  const app = new AppShell(page), form = page.locator('dialog.mt-form'), red = form.locator('.field-bad');
  await Given('the officer has a new meeting open', async () => {
    await app.start();
    await page.goto('/meetings');
    await page.getByRole('button', { name: 'New meeting' }).first().click();
    await form.waitFor();
  });
  await When('they press Call meeting without filling it in', () => form.getByRole('button', { name: 'Call meeting' }).click());
  await Then('the title, the date and the place are all marked in red, with one message', async () => {
    await expect(red).toHaveCount(3);
    await expect(page.getByText('Fill in the fields marked in red.')).toHaveCount(1);
    await snap(page, 'every empty field marked');
  });
  await When('they type a title', () => form.getByLabel('Title').fill('Monthly Meeting'));
  await Then('only the other two stay red', () => expect(red).toHaveCount(2));
  await And('the meeting is not saved', () => expect(form).toBeVisible());
});
