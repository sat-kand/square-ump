import { test, expect, type Browser, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ADMIN, DESKTOP, PHONE, UMPIRE, open, steady } from './demo';

// Reporting a problem, on the demo copy: the reference, the technical details someone may attach, and what is said when it does not get through.
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
async function person(browser: Browser, baseURL: string | undefined, state: string, viewport: { width: number; height: number }) {
  const context = await browser.newContext({ storageState: state, viewport, baseURL, timezoneId: 'Australia/Sydney', locale: 'en-AU' });
  await steady(context); return context.newPage();
}
const form = (page: Page) => page.locator('.fb-pop');
const start = async (page: Page) => { await page.evaluate(async () => { const { openFeedback } = await import('/js/views-feedback.js' as any); const { S } = (window as any).__pdca; openFeedback({ store: S.store, S }); }); await form(page).locator('textarea').fill('The board went blank'); };
const kept = (page: Page) => page.evaluate(async () => (window as any).__pdca.S.store.listFeedback());

for (const [where, size] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`Scenario: details are theirs to attach, shown first, and never ticked for them (${where})`, async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL, UMPIRE, size);
    await open(page, '/my'); await start(page);
    const box = form(page).getByRole('checkbox', { name: /Attach technical details/ });
    await expect(box).not.toBeChecked();
    await form(page).getByText('See what is attached').click();
    await expect(form(page).locator('.fb-trail')).toContainText('opened my availability');
    await shot(page, `${where}-form`);
    expect((await new AxeBuilder({ page }).include('.fb-pop').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
    await form(page).getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('.fb-ref strong')).toHaveText(/^SU-/); await shot(page, `${where}-sent`);
    expect((await kept(page))[0].details, 'not ticked: nothing goes with it').toBeNull();
    await page.getByRole('button', { name: 'Done' }).click();

    await start(page); await form(page).getByRole('checkbox').check(); await form(page).getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('.fb-ref')).toBeVisible();
    const d = (await kept(page))[0].details; expect(d.trail.length).toBeGreaterThan(0); expect(JSON.stringify(d)).not.toMatch(/went blank|@|http/);
  });
}

test('Scenario: a report that does not get through is never called sent, and is kept', async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL, UMPIRE, PHONE);
  await open(page, '/my');
  await page.evaluate(() => { const w = window as any, s = w.__pdca.S.store; w.was = s.sendFeedback.bind(s); w.press = []; s.sendFeedback = async (f: any) => { w.press.push(f.press); throw Object.assign(new Error('x'), { kind: w.kind }); }; w.kind = 'network'; });
  await start(page); const send = form(page).getByRole('button', { name: 'Send' });
  await send.click(); await expect(form(page).locator('.fb-problem')).toContainText('Not sent: there is no connection'); await expect(page.locator('.fb-done')).toHaveCount(0);
  await expect(form(page).getByRole('link', { name: 'Email it instead' })).toHaveAttribute('href', /^mailto:support@squareump\.com\.au.*went%20blank/); await shot(page, 'phone-not-sent');
  await page.evaluate(() => { (window as any).kind = 'unknown'; }); await send.click(); await expect(form(page).locator('.fb-problem')).toContainText('may or may not have been sent');
  await expect(form(page).locator('textarea')).toHaveValue('The board went blank');
  await page.evaluate(() => { const w = window as any; w.__pdca.S.store.sendFeedback = async (f: any) => { w.press.push(f.press); return w.was(f); }; }); await send.click(); await expect(page.locator('.fb-ref')).toBeVisible();
  const press = await page.evaluate(() => (window as any).press); expect(new Set(press).size, 'the same report each time, so it counts once').toBe(1); expect(press).toHaveLength(3);
});

test('Scenario: going to another association leaves the last one out of the details', async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL, ADMIN, DESKTOP);
  await open(page, '/allocate');
  const lines = await page.evaluate(async () => { const { telemetry } = await import('/js/telemetry.js' as any); telemetry.screen('/reports'); const before = telemetry.diagnostics().trail.length; telemetry.place('another'); return [before, telemetry.diagnostics().trail.length]; });
  expect(lines[0]).toBeGreaterThan(0); expect(lines[1]).toBe(0);
});

test('Scenario: the owner opens the details of one report by its reference, saying why', async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL, ADMIN, DESKTOP);
  await open(page, '/allocate'); await start(page); await form(page).getByRole('checkbox').check(); await form(page).getByRole('button', { name: 'Send' }).click();
  const ref = (await page.locator('.fb-ref strong').textContent())!; await page.getByRole('button', { name: 'Done' }).click();
  await page.evaluate(() => { const { S, go } = (window as any).__pdca; S.owner = { waiting: 1 }; go('/feedback'); });
  await page.locator('.fb-card .rep-row').first().click(); await expect(form(page)).toContainText(ref);
  const why = form(page).getByLabel(/why are you opening them/); await why.fill(''); await form(page).getByRole('button', { name: 'Open' }).click(); await expect(form(page).locator('.field-why')).toBeVisible();
  await why.fill('Ticket 12'); await form(page).getByRole('button', { name: 'Open' }).click();
  await expect(form(page).locator('.fb-look')).toContainText('opened allocate'); await shot(page, 'owner-details');
});
