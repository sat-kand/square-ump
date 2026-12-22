import { test, expect } from '../../fixtures/test';
import { MembersPage } from '../../pages/MembersPage';
import { api } from '../../support/api';
import { Given, When, Then, And } from '../../support/bdd';
import { TEST_ORG, UMP3, EXTRA_UMPIRES } from '../../support/test-data';

// As an admin I see who still has to renew this year, and mark someone as renewed who paid outside Square Ump.
test('Scenario: a member who has not renewed shows as Renewal pending until the officer marks them as renewed', async ({ testOfficerPage: page }) => {
  test.setTimeout(120_000);
  const members = new MembersPage(page);
  const mine = `memberships?association_id=eq.${TEST_ORG.id}&email=eq.${EXTRA_UMPIRES[1].email}`;
  let year = 0;
  const renewed = async (y: number) => expect((await api(page, 'PATCH', mine, { renewed_year: y })).status).toBeLessThan(300);
  await Given('Jo Carter last renewed for the year before this one', async () => {
    await members.start();
    year = (await api<{ renewed_year: number }[]>(page, 'GET', `${mine}&select=renewed_year`)).body[0].renewed_year;
    const now = Number((await api<{ year: number }[]>(page, 'POST', 'rpc/membership_year_counts', { aid: TEST_ORG.id })).body[0].year);
    year = Math.max(year, now);
    await renewed(year - 1);
  });
  try {
    await Then('the Members list says so, and the filter lists only the people waiting', async () => {
      await members.open();
      await expect(members.row(UMP3.name).locator('.chip')).toHaveText('Renewal pending');
      await page.getByRole('button', { name: /^Filter/ }).click();
      await page.locator('.rep-pill', { hasText: 'Renewal pending' }).click();
      await page.getByRole('button', { name: 'Done' }).click();
      await expect(members.memberRows.filter({ hasNotText: 'Renewal pending' })).toHaveCount(0);
      await expect(members.row(UMP3.name)).toBeVisible();
      await page.getByRole('button', { name: /^Filter/ }).click();
      await page.getByRole('button', { name: 'Clear all' }).click();
      await page.getByRole('button', { name: 'Done' }).click();
    });
    await When('the officer marks them as renewed on their profile', async () => {
      await members.row(UMP3.name).getByRole('link').click();
      await page.getByRole('button', { name: 'Mark as renewed' }).click();
      await page.locator('.rep-edit').getByRole('button', { name: 'Mark as renewed' }).click();
      await expect(page.getByText(/^Renewed for /)).toBeVisible();
    });
    await Then('their profile and the Members list show Member again', async () => {
      await expect(page.getByRole('button', { name: 'Mark as renewed' })).toHaveCount(0);
      await members.open();
      await expect(members.row(UMP3.name).locator('.chip')).toHaveText('Member');
    });
    await And('the year button shows this year', async () => {
      await page.locator('.year-btn').click();
      await expect(page.locator('.year-row.on')).toContainText('Current');
    });
  } finally { await renewed(year); }
});
