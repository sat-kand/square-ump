import { test, expect, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { ADMIN, DESKTOP, PHONE, UMPIRE, TODAY, steady } from './demo';

// Minutes: an admin writes them from the agenda and publishes; members read them from the association on their profile.
const KEY = 'pdca-umpires-demo-v2';
type Db = { orgs: Record<string, any>; session: string };
async function open(browser: Browser, baseURL: string | undefined, who: string, path: string, change: (x: any, db: Db) => void, viewport = DESKTOP): Promise<Page> {
  const state = JSON.parse(readFileSync(who, 'utf8'));
  const item = state.origins[0].localStorage.find((x: { name: string }) => x.name === KEY), db: Db = JSON.parse(item.value), x = Object.values(db.orgs)[0];
  const meeting = (id: string, title: string, date: string, audience = 'all') => ({ id, title, date, start: '09:30', mode: 'in_person', venue: 'Club rooms', link: '', audience, agenda: '1. Welcome\n2. Finals appointments\n- Next meeting' });
  x.meetings = { now: meeting('now', 'Monthly meeting', '2026-12-16'), old: meeting('old', 'Season launch', '2026-10-06'), last: meeting('last', 'Last year AGM', '2025-09-02'), board: meeting('board', 'Committee', '2026-11-01', 'bearers') };
  const at = (mid: string, email: string, more: object) => ({ [`${mid}__${email}`]: { meetingId: mid, email, reply: '', attended: '', officerStatus: '', ...more } });
  x.attendance = { ...at('old', 'umpire1@demo.test', { attended: 'in_person' }), ...at('old', 'umpire2@demo.test', { reply: 'apology' }), ...at('now', 'umpire2@demo.test', { attended: 'in_person' }) };
  x.minutes = { old: { items: [{ title: 'Finals', text: 'Six games are needed.' }], version: 1, saved_by: 'Ada Admin', saved_at: '2026-10-07T00:00:00Z', published_at: '2026-10-08T00:00:00Z' } };
  change(x, db);
  item.value = JSON.stringify(db);
  const context = await browser.newContext({ storageState: state, viewport, baseURL, timezoneId: 'Australia/Sydney', locale: 'en-AU' });
  await steady(context);
  const page = await context.newPage();
  await page.clock.setFixedTime(TODAY);
  await page.goto(path);
  return page;
}
const shot = async (page: Page, name: string) => { if (!process.env.SHOTS) return; await page.addStyleTag({ content: '.demo-banner, #toasts { display: none !important; }' }); await page.waitForTimeout(900); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: name.endsWith('phone') }); };

for (const [size, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`${size}: minutes start from the agenda, are saved for review, then published`, async ({ browser, baseURL }) => {
    const page = await open(browser, baseURL, ADMIN, '/meeting/now', () => {}, viewport);
    await page.getByRole('button', { name: 'Minutes', exact: true }).click();
    const headings = page.getByRole('textbox', { name: 'Heading' }), notes = page.getByRole('textbox', { name: 'Notes' });
    await expect(headings).toHaveCount(3);
    await expect(headings.nth(1)).toHaveValue('Finals appointments');
    await page.getByRole('button', { name: 'Save for review' }).click();
    await expect(page.getByText('Write some notes first.')).toBeVisible();
    await notes.nth(1).fill('Out on 1 March.');
    await page.getByRole('button', { name: '+ Add item' }).click();
    await notes.nth(3).fill('No heading yet');
    await page.getByRole('button', { name: 'Save for review' }).click();
    await expect(headings.nth(3)).toHaveClass(/field-bad/);
    await headings.nth(3).fill('Other business');
    await shot(page, `minutes-write-${size}`);
    await page.getByRole('button', { name: 'Save for review' }).click();
    await expect(page.locator('.mt-minutes').getByText('For review')).toBeVisible();
    await expect(page.locator('.mt-min-names')).toContainText('Attended (1)');
    await shot(page, `minutes-review-${size}`);
    await page.locator('.mt-minutes').getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByRole('alertdialog')).toContainText('Your members can read them');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Publish' }).click();
    await expect(page.locator('.mt-minutes').getByText('Published', { exact: true })).toBeVisible();
    await page.goto('/meetings');
    await expect(page.locator('.mt-row', { hasText: 'Season launch' })).toContainText('Minutes published');
    await expect(page.locator('.mt-row', { hasText: 'Last year AGM' })).toContainText('No minutes');
    await shot(page, `minutes-list-${size}`);
  });

  test(`${size}: a member reads the agenda, names and minutes from their profile`, async ({ browser, baseURL }) => {
    const page = await open(browser, baseURL, UMPIRE, '/profile', () => {}, viewport);
    await expect(page.locator('.org-open')).toHaveCount(1);
    await shot(page, `assoc-profile-${size}`);
    await page.locator('.org-open').first().click();
    await expect(page.locator('.mt-row')).toHaveCount(1);
    await expect(page.locator('.mt-row')).toContainText('You attended in person');
    await shot(page, `assoc-page-${size}`);
    await page.getByLabel('Year').selectOption({ label: '2025/26' });
    await expect(page.locator('.mt-row')).toContainText('Last year AGM');
    await page.getByLabel('Year').selectOption({ label: '2026/27' });
    await page.locator('.mt-row').click();
    const card = page.locator('.past-meeting');
    await expect(card).toContainText('2. Finals appointments');
    await expect(card).toContainText('Attended (1)');
    await expect(card).toContainText('Apologies (1)');
    await expect(card).toContainText('Six games are needed.');
    await shot(page, `assoc-meeting-${size}`);
  });
}

test('a committee meeting shows to an office bearer, not to another member', async ({ browser, baseURL }) => {
  const bearer = (me: string) => (x: any, db: Db) => { x.org.bearers = [{ role: 'President', name: 'B', pid: x.umpires[me || db.session].pid }]; };
  const yes = await open(browser, baseURL, UMPIRE, '/profile', bearer(''));
  await yes.locator('.org-open').first().click();
  await expect(yes.locator('.mt-row', { hasText: 'Committee' })).toHaveCount(1);
  const no = await open(browser, baseURL, UMPIRE, '/profile', bearer('umpire2@demo.test'));
  await no.locator('.org-open').first().click();
  await expect(no.locator('.mt-row')).toHaveCount(1);
});

test('someone who left still opens the association, and what was held until then', async ({ browser, baseURL }) => {
  const page = await open(browser, baseURL, UMPIRE, '/profile', (x, db) => {
    Object.assign(x.umpires[db.session], { approved: false, active: false, nonMember: true, leftOn: '2026-11-20' });
    x.meetings.late = { ...x.meetings.old, id: 'late', title: 'After they left', date: '2026-12-01' };
  }, PHONE);
  await expect(page.getByRole('heading', { name: 'Past associations' })).toBeVisible();
  await expect(page.locator('.org-row')).toContainText('Left in November 2026');
  await shot(page, 'assoc-left-profile');
  await page.locator('.org-open').click();
  await expect(page.locator('.mt-row')).toHaveCount(1);
  await expect(page.locator('.mt-row')).toContainText('Season launch');
  await expect(page.getByRole('button', { name: /Leave/ })).toHaveCount(0);
});

test('installed app: Back goes meeting, association, profile, and Profile stays the lit tab', async ({ browser, baseURL }) => {
  const page = await open(browser, baseURL, UMPIRE, '/profile?app=1', () => {}, PHONE);
  await page.locator('.org-open').click();
  await expect(page.locator('.tabbar .tab.on')).toContainText('Profile');
  await shot(page, 'app-assoc-phone');
  await page.locator('.mt-row').click();
  await expect(page.locator('.past-meeting')).toBeVisible();
  await shot(page, 'app-meeting-phone');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('.mt-row')).toHaveCount(1);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'My associations' })).toBeVisible();
});

test('installed app: Back goes up one screen after a visit to another tab, by the arrow or the phone', async ({ browser, baseURL }) => {
  const page = await open(browser, baseURL, UMPIRE, '/profile?app=1', () => {}, PHONE);
  const tab = (name: string) => page.locator('.tabbar .tab', { hasText: name }).click();
  const viaAppointments = async () => {
    await page.locator('.org-open').click();
    await page.locator('.mt-row').click();
    await expect(page.locator('.past-meeting')).toBeVisible();
    await tab('Appointments');
    await expect(page).toHaveURL(/\/appointments$/);
    await tab('Profile');
    await expect(page.locator('.past-meeting')).toBeVisible();
  };
  await viaAppointments();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/association\/[^/]+$/);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await viaAppointments();
  await page.goBack();
  await expect(page).toHaveURL(/\/association\/[^/]+$/);
  await expect(page.locator('.mt-row')).toHaveCount(1);
  await page.goBack();
  await expect(page).toHaveURL(/\/profile$/);
});

for (const [size, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`${size}: a meeting downloads as a PDF: the agenda, or the minutes with who attended and apologised only`, async ({ browser, baseURL }) => {
    const page = await open(browser, baseURL, ADMIN, '/meeting/old', () => {}, viewport);
    const read = async () => {
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PDF' }).and(page.locator(':visible')).first().click()]);
      return { name: file.suggestedFilename(), text: readFileSync((await file.path())!, 'latin1') };
    };
    const had = await read();
    expect(had.name).toBe('season-launch-2026-10-06.pdf');
    for (const words of ['Season launch minutes', 'Attended \\(1\\)', 'Apologies \\(1\\)', 'Finals', 'Six games are needed.']) expect(had.text).toContain(words);
    expect(had.text).not.toContain('@');
    await page.goto('/meeting/now');
    const soon = await read();
    expect(soon.text).toContain('Finals appointments');
    expect(soon.text).not.toContain('Attended');
  });
}
