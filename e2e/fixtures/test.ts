import { test as base, expect, type Browser, type Page, type ViewportSize } from '@playwright/test';
import { authFile, BASE_URL, type Who } from '../support/env';
import { fakePlayhq } from '../support/fake-playhq';
import { TEST_ORG, type TestOrg } from '../support/test-data';

export const PHONE: ViewportSize = { width: 390, height: 844 };
export const DESKTOP: ViewportSize = { width: 1280, height: 900 };

type Pages = {
  /** Signed in, in the association they open by default (Parramatta for the officer and umpire). */
  officerPage: Page; umpirePage: Page; applicantPage: Page;
  /** Signed in and opened in the test association, whose PlayHQ is faked. */
  testOfficerPage: Page; testUmpirePage: Page;
  /** The officer's account on a phone, as the umpire they also are in the test association. */
  testOfficerAsUmpirePage: Page;
  /** The officer again, in a browser of its own: a second admin at work at the same time. */
  secondOfficerPage: Page;
};

/** A page signed in as one test account, in its own browser (so one test can have several people). Officers are on a desktop,
 *  everyone else on a phone, as they mostly are. Any uncaught script error on the page fails the test. */
const person = (who: Who, inTestAssociation = false, screen?: ViewportSize) =>
  async ({ browser, baseURL }: { browser: Browser; baseURL: string | undefined }, use: (page: Page) => Promise<void>) => {
    const context = await browser.newContext({
      storageState: authFile(who), baseURL, viewport: screen ?? (who === 'officer' ? DESKTOP : PHONE),
      // The test association: Sydney time, no service worker (so the fake PlayHQ sees the requests), and opened in it.
      ...(inTestAssociation ? { timezoneId: 'Australia/Sydney', serviceWorkers: 'block' as const } : {}),
    });
    if (inTestAssociation) {
      expect(TEST_ORG.id, 'this project says which test association it runs in').toBeTruthy();
      await context.route('**/functions/v1/playhq', fakePlayhq);
      await context.addInitScript(([origin, org]) => {
        if (location.origin === origin) try { localStorage.setItem('pdca-org', org); localStorage.setItem('pdca-org-picked', org); } catch { /* storage off */ }
      }, [new URL(BASE_URL).origin, TEST_ORG.id]);
    }
    const page = await context.newPage();
    const errors: string[] = [];
    // WebKit calls a request that was still on its way when the page was left or closed a script error, in these words (the second for the offline copy, asked for 1.5 seconds after opening). That none happens to a page left alone is a test of its own (tests/browsers).
    const left = (e: Error) => process.env.BROWSER === 'webkit' && /^(Fetch API cannot load https?: \/\S+|Cannot load https?: \/[\w.:-]+\/sw\.js) due to access control checks\.$/.test(String(e));
    page.on('pageerror', e => { if (!left(e)) errors.push(String(e)); });
    page.on('dialog', d => void d.accept());              // any box the browser itself shows
    // The app asks with its own confirm box (Remove, Clear all, I can't do this): answered yes as soon as it opens.
    await page.addInitScript(() => {
      new MutationObserver(() => { const b = document.querySelector('dialog.su-confirm[open] .su-confirm-ok') as HTMLButtonElement | null; if (b) b.click(); })
        .observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    });
    await use(page);
    await context.close();
    expect(errors, `no script errors on the ${who}'s pages`).toEqual([]);
  };

export const test = base.extend<Pages, { org: TestOrg | null; inOrg: void }>({
  // Which test association this project's tests run in (playwright.config.ts). A worker only ever runs one project.
  org: [null, { option: true, scope: 'worker' }],
  inOrg: [async ({ org }, use) => { if (org) Object.assign(TEST_ORG, org); await use(); }, { auto: true, scope: 'worker' }],
  officerPage: person('officer'),
  umpirePage: person('umpire'),
  applicantPage: person('applicant'),
  testOfficerPage: person('officer', true),
  testUmpirePage: person('umpire', true),
  testOfficerAsUmpirePage: person('officer', true, PHONE),
  secondOfficerPage: person('officer', true),
});

export { expect };
