import { test, expect } from '../../fixtures/test';
import { AppShell } from '../../pages/AppShell';
import { MyAvailabilityPage } from '../../pages/MyAvailabilityPage';
import { ProfilePage } from '../../pages/ProfilePage';
import { ORG_NAME } from '../../support/test-data';
import { api, type ApiResult } from '../../support/api';
import { ACCOUNTS } from '../../support/env';
import { BASELINE_MOBILE, changeMobile, restoreMobile, setMobile, type Stored } from '../../support/mobile';
import type { Page } from '@playwright/test';
import { Given, When, Then, And } from '../../support/bdd';
import { snap } from '../../support/snap';

// The test umpire on a phone, in the real Parramatta association.
test.describe(`Feature: the umpire's app in ${ORG_NAME}`, () => {
  test('Scenario: the umpire lands on My appointments or My availability', async ({ umpirePage }) => {
    const app = new AppShell(umpirePage);
    await When('the umpire opens the app signed in', () => app.start());
    await Then('they land on My appointments or My availability', async () => {
      await umpirePage.locator('.appts-page, .avail-card, .pending-card').first().waitFor({ timeout: 60_000 });
      expect(['/appointments', '/my']).toContain(app.path());
    });
  });

  test('Scenario: My availability shows groups or says none are open, never says officer, fits the phone', async ({ umpirePage }) => {
    const my = new MyAvailabilityPage(umpirePage);
    await Given('the umpire is signed in', () => my.start());
    await When('they open My availability', () => my.open());
    await Then('it shows groups to answer, or says none are open', async () =>
      expect(await my.showsGroupsOrSaysNoneOpen(), 'groups to answer, or a message that none are open').toBe(true));
    await And('it never says officer', async () => expect((await my.bodyText()).toLowerCase()).not.toContain('officer'));
    await And('it fits the phone, with no sideways scrolling', async () => expect(await my.fitsScreenWidth(), 'no sideways scrolling on a phone').toBe(true));
  });

  test(`Scenario: My profile lists ${ORG_NAME} once, as an approved member`, async ({ umpirePage }) => {
    const profile = new ProfilePage(umpirePage);
    await Given('the umpire is signed in', () => profile.start());
    await When('they open My profile', () => profile.open());
    await Then(`${ORG_NAME} is listed once, not waiting for approval`, async () => {
      const row = profile.orgRow(ORG_NAME);
      await expect(row).toHaveCount(1);
      await expect(row).not.toContainText('Waiting');
    });
    await And('the page never says officer', async () => expect((await profile.bodyText()).toLowerCase()).not.toContain('officer'));
  });

  test.describe('their mobile', () => {
    test.beforeEach(async ({ umpirePage }) => {
      await Given('the made-up umpire\'s mobile is the agreed one', () => setMobile(ownMobile(umpirePage), BASELINE_MOBILE));
    });
    test.afterEach(async ({ umpirePage }) => {
      await And('cleanup: the mobile is the agreed one again', () => restoreMobile(umpirePage, ownMobile(umpirePage)));
    });

    test('Scenario: an approved member can edit and save their own mobile', async ({ umpirePage }) => {
      const profile = new ProfilePage(umpirePage);
      await Given('the umpire is signed in', () => profile.start());
      await changeMobile(profile, ownMobile(umpirePage));
      await snap(umpirePage, 'profile with the new mobile');
    });
  });
});

/** The test umpire's own stored number, with their own session. Only ever a made-up test account. */
function ownMobile(page: Page): Stored {
  const email = ACCOUNTS.umpire.email.toLowerCase();
  const mine = `people?email=eq.${encodeURIComponent(email)}`;
  const one = (r: ApiResult<{ phone: string | null }[]>) => {
    expect(r.status, 'the test umpire\'s own line').toBe(200);
    expect(r.body).toHaveLength(1);
    return r.body[0].phone ?? '';
  };
  return {
    read: async () => one(await api(page, 'GET', `${mine}&select=phone`)),
    write: async phone => {
      expect(email, 'only a made-up test account is ever changed').toMatch(/@thirdumpire\.test$/);
      one(await api(page, 'PATCH', `${mine}&select=phone`, { phone }));
    },
  };
}
