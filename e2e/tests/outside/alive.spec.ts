import { test, expect } from '@playwright/test';
import { Given, When, Then, And } from '../../support/bdd';
import { IS_PRODUCTION } from '../../support/env';

// Is it up and does it answer, as a visitor sees it. Read-only, signed out, sends no email and starts no sign-in, so it also runs
// against production (docs/RELEASE-RUNBOOK.md, section 5, says what to do when one fails). An association's page needs the app, the
// database and the routing between addresses to work together.
const OWN = `https://pdcua${IS_PRODUCTION ? '' : '-staging'}.squareump.com.au`;

test.describe('Feature: the site is up and answers', () => {
  let errors: string[] = [];
  test.beforeEach(({ page }) => { errors = []; page.on('pageerror', e => errors.push(String(e))); });
  test.afterEach(() => expect(errors, 'script errors on the pages opened').toEqual([]));

  test('Scenario: the home page and sign-in open', async ({ page }) => {
    await When('the home page is opened', () => page.goto('/'));
    await Then('it shows itself', () => expect(page.locator('#landing')).toBeVisible());
    await When('sign-in is opened', () => page.goto('/signin'));
    await Then('a code by email can be asked for', () => expect(page.locator('#login-email')).toBeVisible());
    if (IS_PRODUCTION) await And('the test accounts\' password sign-in is not there', () => expect(page.locator('#pw-email')).toHaveCount(0));
  });

  test('Scenario: an association\'s own address shows that association, from the database', async ({ page }) => {
    const said = page.waitForResponse(r => r.url().endsWith('/rest/v1/rpc/association_site'));
    await When('its address is opened', () => page.goto(OWN));
    const org = await (await said).json();
    await Then('the database knows it', () => expect(org?.name, 'the association\'s name').toBeTruthy());
    await And('its page carries its name', () => expect(page.locator('body')).toContainText(org.name));
  });

  test('Scenario: the fixture service is there, and refuses a visitor', async ({ page }) => {
    await Given('a visitor with only the public key', () => page.goto('/version.json'));
    const status = await When('they ask it for something', () => page.evaluate(async () => {
      const { CONFIG } = await import('/js/config.js' as string);
      return (await fetch(`${CONFIG.supabase.url}/functions/v1/playhq`, { method: 'POST', headers: { apikey: CONFIG.supabase.anonKey, Authorization: `Bearer ${CONFIG.supabase.anonKey}`, 'Content-Type': 'application/json' }, body: '{"action":"linkStatus","associationId":"x"}' })).status;
    }));
    await Then('it answers no (404 would mean it is not deployed, 5xx that it is broken)', () => expect([400, 401, 403]).toContain(status));
  });
});
