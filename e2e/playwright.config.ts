import { defineConfig } from '@playwright/test';
import { BASE_URL } from './support/env';
import { COMING_ORG, PLAYED_ORG, type TestOrg } from './support/test-data';

// Tests of the deployed STAGING site with real Supabase data (see README.md). Only the 'outside' project (read-only,
// signed out) is ever pointed at production, with SITE_URL.
// Officers are on a desktop and everyone else on a phone: the fixtures in fixtures/test.ts set the screen size per person.
//
// Three groups run side by side, each with a worker of its own and data no other group writes: Parramatta (smoke), and the two
// test associations. Inside a group the tests run one at a time. The test applicant's account is used by one group only, as an
// admin's rights and a request to join would show on each other's pages.
const COMING = /tests\/(allocation|availability|meetings|settings)\/.*\.spec\.ts|membership-(types|year)\.spec\.ts/;
const OWN_SITE = /browsers\/offline\.spec\.ts/;
const one = { workers: 1, fullyParallel: false };
export default defineConfig<{}, { org: TestOrg | null }>({
  testDir: './tests',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 3,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: BASE_URL,
    browserName: (process.env.BROWSER as 'chromium' | 'firefox' | 'webkit') || 'chromium',
    // Against a copy on this computer (e2e/local), the browser can reach nothing else: no test can quietly go to a hosted service.
    ...(process.env.LOCAL_ONLY && !/firefox|webkit/.test(process.env.BROWSER || '') ? { launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'] } } : {}),
    screenshot: 'on',                 // a picture of how every test ended, passed or failed
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    // Signs each test account in once and keeps the session, so tests start signed in.
    { name: 'sign in', ...one, testDir: './fixtures', testMatch: /auth\.setup\.ts/, grepInvert: process.env.BROWSER ? /applicant/ : undefined },      // the applicant's account belongs to the main run
    // Each clears and fills its test association: coming rounds from a fake PlayHQ and, in the first, played rounds and match reports.
    { name: 'played rounds', ...one, testDir: './fixtures', testMatch: /test-association\.setup\.ts/, use: { org: PLAYED_ORG }, dependencies: ['sign in'] },
    { name: 'coming rounds', ...one, testDir: './fixtures', testMatch: /test-association\.setup\.ts/, grepInvert: /played rounds/, use: { org: COMING_ORG }, dependencies: ['sign in'] },
    // Read-only checks from outside (signed out): also run against production by production-checks.yml.
    { name: 'outside', ...one, testMatch: /outside\/.*\.spec\.ts/ },
    // The real association (Parramatta): needs only the sign-in.
    { name: 'smoke', ...one, testMatch: /smoke\/.*\.spec\.ts/, dependencies: ['sign in'] },
    // The app's own records and the installed app, in each engine: read-only (staging-e2e.yml, "browsers").
    { name: 'browsers', ...one, testMatch: /browsers\/.*\.spec\.ts/, testIgnore: OWN_SITE, dependencies: ['sign in'] },
    // A build of its own on this machine, never staging (support/own-site.ts): only in the local journeys, in every engine, as staging has no part in it.
    { name: 'own site', ...one, testMatch: OWN_SITE },
    // Every other test runs in a test association: those listed in the second, all the rest (a new file too) in the first.
    { name: 'played rounds tests', ...one, testIgnore: [/smoke\//, /outside\//, /browsers\//, COMING], use: { org: PLAYED_ORG }, dependencies: ['played rounds'] },
    { name: 'coming rounds tests', ...one, testMatch: COMING, use: { org: COMING_ORG }, dependencies: ['coming rounds'] },
  ],
});
