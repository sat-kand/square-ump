import { test, expect, type Browser } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PHONE, TODAY, UMPIRE, steady } from './demo';

// A meeting that is on now, for a sample umpire of the demo. Its online link goes to another site, which is not really opened.
const KEY = 'pdca-umpires-demo-v2', LINK = 'https://meet.example/room';
async function atMeeting(browser: Browser, baseURL: string | undefined) {
  const state = JSON.parse(readFileSync(UMPIRE, 'utf8'));
  const item = state.origins[0].localStorage.find((x: { name: string }) => x.name === KEY), db = JSON.parse(item.value), [aid] = Object.keys(db.orgs);
  db.orgs[aid].meetings = { now: { id: 'now', title: 'Umpires’ briefing', date: '2026-12-16', start: '09:45', end: '11:00', mode: 'both', venue: 'Club rooms', link: LINK, audience: 'all', agenda: '' } };
  db.orgs[aid].meetingKeys = { now: 'made-up-code' }; db.orgs[aid].attendance = {};
  item.value = JSON.stringify(db);
  const context = await browser.newContext({ storageState: state, viewport: PHONE, baseURL, timezoneId: 'Australia/Sydney', locale: 'en-AU' });
  await steady(context);
  await context.route(LINK, route => route.fulfill({ contentType: 'text/html', body: '<h1>The meeting</h1>' }));
  const page = await context.newPage();
  await page.clock.setFixedTime(TODAY);
  const attended = () => page.evaluate(([key, aid]) => Object.values(JSON.parse(localStorage.getItem(key)!).orgs[aid].attendance || {}).map((r: any) => r.attended), [KEY, aid] as const);
  return { page, aid, attended };
}

test('[SR-8] an online meeting opens in a window that has no hold on the app', async ({ browser, baseURL }) => {
  const { page } = await atMeeting(browser, baseURL);
  await page.goto('/appointments');
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Join online meeting' }).click();
  const meeting = await opened;
  await meeting.waitForURL(LINK);
  await expect(meeting.getByRole('heading', { name: 'The meeting' })).toBeVisible();
  expect(await meeting.evaluate(() => window.opener)).toBeNull();
});

test('[SR-9] opening a check-in link records nothing until the person says they are there', async ({ browser, baseURL }) => {
  const { page, aid, attended } = await atMeeting(browser, baseURL);
  await page.goto(`/checkin/${aid}/now/made-up-code`);
  const here = page.getByRole('button', { name: 'Mark my attendance' });
  await expect(here).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(await attended()).toEqual([]);
  await here.click();
  await expect(page.getByRole('heading', { name: 'You are checked in' })).toBeVisible();
  expect(await attended()).toEqual(['in_person']);
});
