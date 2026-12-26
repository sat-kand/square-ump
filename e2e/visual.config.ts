import { defineConfig } from '@playwright/test';

// Visual checks: pictures of the key screens compared with saved ones, so a change to the look is never a surprise.
// They run on the demo copy of the site (data in the browser, a fixed date), never on staging, so the pictures don't
// change with real data. The saved pictures are made by GitHub Actions (visual-checks.yml), because fonts are drawn
// slightly differently on each computer. See README.md.
const PORT = 4173;
export default defineConfig({
  testDir: './visual',
  snapshotPathTemplate: '{testDir}/screens/{arg}{ext}',
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 4 : undefined,          // GitHub's machines have four processors; Playwright would use two
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide' } },
  use: {
    baseURL: `http://localhost:${PORT}`,
    browserName: 'chromium',
    timezoneId: 'Australia/Sydney',
    locale: 'en-AU',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    ...(process.env.CHROME_PATH ? { launchOptions: { executablePath: process.env.CHROME_PATH } } : {}),
  },
  webServer: { command: `node scripts/demo-site.mjs ${PORT}`, url: `http://localhost:${PORT}/`, reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'setup', testMatch: /setup\.ts/ },
    { name: 'screens', testMatch: /\.spec\.ts/, dependencies: ['setup'] },
  ],
});
