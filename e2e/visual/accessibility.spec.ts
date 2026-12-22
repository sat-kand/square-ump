import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ADMIN, DESKTOP, OWN, PHONE, UMPIRE, open, steady } from './demo';

// Accessibility (WCAG 2.2 AA, as far as a scan can tell): every key screen is checked with axe, on a computer and a phone.
// Keyboard use and what a screen reader says still need a person to try them.
const SCREENS: [string, string, string][] = [
  ['officer', 'allocate', '/allocate'], ['officer', 'past-allocations', '/allocate/past'], ['officer', 'availabilities', '/availability'],
  ['officer', 'reports', '/reports'], ['officer', 'members', '/members'], ['officer', 'meetings', '/meetings'], ['officer', 'settings', '/settings'],
  ['officer', 'match-report-settings', '/settings/match-reports'],
  ['umpire', 'appointments', '/appointments'], ['umpire', 'my-availability', '/my'], ['umpire', 'statistics', '/stats'], ['umpire', 'profile', '/profile'],
  ['public', 'home', '/'], ['public', 'sign-in', '/signin'],
  ['public', 'association-page', OWN + '/'], ['public', 'association-join', OWN + '/join'],
];

for (const [name, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test.describe(`accessibility · ${name}`, () => {
    test.use({ viewport });
    for (const [who, screen, path] of SCREENS) {
      test(`${who} ${screen}`, async ({ browser, baseURL }) => {
        const context = await browser.newContext({ baseURL, viewport, storageState: who === 'officer' ? ADMIN : who === 'umpire' ? UMPIRE : undefined });
        await steady(context);
        const page = await context.newPage();
        await open(page, path);
        const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('.demo-banner').analyze();
        const found = scan.violations.map(v => `${v.id} (${v.impact}): ${v.help} — ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(' | ')}${v.nodes.length > 3 ? ` +${v.nodes.length - 3} more` : ''}`);
        expect(found, 'accessibility problems').toEqual([]);
        await context.close();
      });
    }
  });
}
