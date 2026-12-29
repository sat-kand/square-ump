import { expect, type Page } from '@playwright/test';
import type { ProfilePage } from '../pages/ProfilePage';
import { When, Then, And } from './bdd';

// Changing a mobile number and proving it was kept (README, "Tests that change data"). Both numbers are ones ACMA
// reserves for fiction, so neither is anyone's.
export const BASELINE_MOBILE = '0491 570 006';
export const CHANGED_MOBILE = '0491 570 156';

/** Where the number is kept, asked directly, not what a screen happens to show. */
export type Stored = { read(): Promise<string>; write(value: string): Promise<void> };

export async function setMobile(stored: Stored, value: string): Promise<void> {
  await stored.write(value);
  expect(await stored.read(), `the stored mobile is now ${value}`).toBe(value);
}

/** From the baseline, save the other number in the app, then prove it two ways: the stored line, and a fresh load. */
export async function changeMobile(profile: ProfilePage, stored: Stored): Promise<void> {
  await When('they save a different mobile number', async () => {
    await profile.openEdit();
    await expect(profile.mobile, 'the form starts from the baseline').toHaveValue(BASELINE_MOBILE);
    const msg = (await profile.saveMobile(CHANGED_MOBILE)).toLowerCase();
    expect(msg).toContain('saved');
    expect(msg, 'the database rules let a member edit their own details').not.toContain('security');
    await profile.backOnProfile();
  });
  await Then('the new number is stored', async () => expect(await stored.read()).toBe(CHANGED_MOBILE));
  await And('it is still there when the app is loaded afresh', async () => {
    await profile.reload();
    await profile.openEdit();
    await expect(profile.mobile).toHaveValue(CHANGED_MOBILE);
  });
}

/** For afterEach: it runs after a failure or a timeout too, and what goes wrong here is reported beside the test's own error. */
export async function restoreMobile(page: Page, stored: Stored): Promise<void> {
  try {
    // A save still on its way finishes first, so it cannot land after the number is put back.
    await expect(page.locator('form button[aria-busy]'), 'cleanup: no save still under way').toHaveCount(0);
  } finally {
    await setMobile(stored, BASELINE_MOBILE);
  }
}
