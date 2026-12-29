import { test, expect, type Browser } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PHONE, TODAY, UMPIRE, steady } from './demo';

// An office bearers' meeting is on a member's own list only while an office bearer is linked to them.
const KEY = 'pdca-umpires-demo-v2';
async function appointments(browser: Browser, baseURL: string | undefined, linked: boolean) {
  const state = JSON.parse(readFileSync(UMPIRE, 'utf8'));
  const item = state.origins[0].localStorage.find((x: { name: string }) => x.name === KEY), db = JSON.parse(item.value), [aid] = Object.keys(db.orgs);
  const me = Object.values<any>(db.orgs[aid].umpires).find(u => u.email === db.session);
  db.orgs[aid].org.bearers = [{ role: 'President', name: me.name, pid: linked ? me.pid : 'someone-else' }];
  const meeting = (id: string, title: string, audience: string) => ({ id, title, date: '2026-12-22', start: '19:30', end: '21:00', mode: 'in_person', venue: 'Club rooms', link: '', audience, agenda: '' });
  db.orgs[aid].meetings = { all: meeting('all', 'Monthly meeting', 'all'), board: meeting('board', 'Committee meeting', 'bearers') };
  item.value = JSON.stringify(db);
  const context = await browser.newContext({ storageState: state, viewport: PHONE, baseURL, timezoneId: 'Australia/Sydney', locale: 'en-AU' });
  await steady(context);
  const page = await context.newPage();
  await page.clock.setFixedTime(TODAY);
  await page.goto('/appointments');
  await expect(page.getByRole('heading', { name: 'Monthly meeting' })).toBeVisible();
  return page;
}

test('an office bearer has the office bearers’ meeting on their list', async ({ browser, baseURL }) => {
  const page = await appointments(browser, baseURL, true);
  await expect(page.getByRole('heading', { name: 'Committee meeting' })).toBeVisible();
});

test('another member does not', async ({ browser, baseURL }) => {
  const page = await appointments(browser, baseURL, false);
  await expect(page.getByRole('heading', { name: 'Committee meeting' })).toHaveCount(0);
});
