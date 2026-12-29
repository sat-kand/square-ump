import { test, expect, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-ignore: plain JavaScript, shared with the unit tests
import { xlsx, csv } from '../../tests/make-xlsx.mjs';
import { ADMIN, DESKTOP, PHONE, open, steady } from './demo';

// The three imports in a real browser, on the demo with made-up people: what a refused file does (nothing), a file near the limits,
// Stop and carrying on, and pressing Import twice. SHOTS=<folder> keeps pictures.
const DB = 'pdca-umpires-demo-v2';
const people = (n: number) => [['First name', 'Last name', 'Email', 'Mobile'], ...Array.from({ length: n }, (_, i) => [`Madeup${i}`, `Person${i}`, `madeup${i}@example.test`, 400000000 + i])];
const asFile = (name: string, buffer: Buffer | string) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(buffer as Buffer) });
const stored = (page: Page) => page.evaluate(k => localStorage.getItem(k), DB);
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);

async function admin(browser: Browser, baseURL: string | undefined, viewport = DESKTOP) {
  const context = await browser.newContext({ storageState: ADMIN, viewport, baseURL, timezoneId: 'Australia/Sydney', locale: 'en-AU' });
  await steady(context);
  return context.newPage();
}
async function openMembers(page: Page) {
  await open(page, '/members');
  await page.locator('summary', { hasText: 'Bulk upload your membership list' }).click();
  return page.locator('.import-step').filter({ has: page.locator('input[type=file]') });
}

for (const [size, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`members on a ${size}: a refused file changes nothing, and a good one is shown before it is saved`, async ({ browser, baseURL }) => {
    const page = await admin(browser, baseURL, viewport), box = await openMembers(page), before = await stored(page);
    const file = box.locator('input[type=file]'), importBtn = box.locator('.btn.primary');
    for (const [f, says] of [
      [asFile('big.csv', Buffer.alloc(5 * 1024 * 1024 + 1, 0x61)), 'larger than 5 MB'],
      [asFile('rows.xlsx', xlsx(people(5001))), 'more than 5,000 rows'],
      [asFile('wide.csv', csv([Array.from({ length: 101 }, (_, i) => `h${i}`)])), 'more than 100 columns'],
      [asFile('bomb.xlsx', xlsx([{ name: 'S', rows: [['a']] }], { parts: { 'xl/worksheets/sheet1.xml': Buffer.alloc(60 * 1024 * 1024, 0x20) } })), 'too much to read'],
      [asFile('cut.xlsx', xlsx(people(20)).subarray(0, 700)), 'is damaged, or isn’t a spreadsheet'],
      [asFile('empty.csv', ''), 'empty'],
    ] as const) {
      await file.setInputFiles(f);
      await expect(box.getByRole('alert'), f.name).toContainText(says);
      await expect(importBtn).toBeDisabled();
    }
    await shot(page, `members-refused-${size}`);
    await file.setInputFiles(asFile('long.xlsx', xlsx([...people(2), ['L'.repeat(101), 'Long', 'long@example.test', '']])));
    await box.getByRole('button', { name: 'Check it' }).click();
    await expect(box).toContainText('Row 4, First name: 101 characters, and at most 100 fit.');
    await expect(importBtn).toBeDisabled();
    expect(await stored(page), 'nothing was saved').toBe(before);

    await file.setInputFiles(asFile('members.xlsx', xlsx(people(12))));
    await box.getByRole('button', { name: 'Check it' }).click();
    await expect(box.locator('.import-preview li').first()).toContainText('Madeup0 Person0');
    expect(await stored(page), 'shown, not saved').toBe(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sideways').toBe(true);
    await shot(page, `members-plan-${size}`);
    await importBtn.dblclick();                                                       // twice in a row is once
    await expect.poll(async () => ((await stored(page))!.match(/madeup\d+@example\.test/g) || []).filter((v, i, a) => a.indexOf(v) === i).length).toBe(12);
    await page.close();
  });
}

test('members: the page answers while 5,000 are read, Stop keeps what was saved, and the same file carries on', async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const page = await admin(browser, baseURL), box = await openMembers(page);
  await page.evaluate(() => { let last = performance.now(); (window as any).__hold = 0; const t = () => { const n = performance.now(); (window as any).__hold = Math.max((window as any).__hold, n - last); last = n; setTimeout(t, 5); }; t(); });
  await box.locator('input[type=file]').setInputFiles(asFile('all.xlsx', xlsx(people(5000))));
  await expect(box.getByRole('button', { name: 'Check it' })).toBeEnabled();
  expect(await page.evaluate(() => (window as any).__hold), 'milliseconds the page was held up').toBeLessThan(1000);

  // each save takes a moment, as it does on a real connection
  await page.evaluate(() => { const s = (window as any).__pdca.S.store, was = s.saveUmpire.bind(s); s.saveUmpire = async (u: unknown) => { await new Promise(r => setTimeout(r, 120)); return was(u); }; });
  const list = asFile('list.xlsx', xlsx(people(30)));
  const count = async () => new Set((await stored(page))!.match(/madeup\d+@example\.test/g) || []).size;
  await box.locator('input[type=file]').setInputFiles(list);
  await box.getByRole('button', { name: 'Check it' }).click();
  await box.getByRole('button', { name: 'Add 30 members and invite' }).click();
  await expect.poll(count).toBeGreaterThan(2);
  await expect(box.locator('.btn.primary')).toBeDisabled();      // pressing it again does nothing
  await box.locator('.btn.primary').dispatchEvent('click');
  await shot(page, 'members-running');
  await box.getByRole('button', { name: 'Stop' }).dispatchEvent('click');
  await expect(page.getByText(/^Stopped\. \d+ of 30 were saved/)).toBeAttached();
  const kept = await count(); expect(kept).toBeLessThan(30);
  const again = page.locator('.import-step').filter({ has: page.locator('input[type=file]') });
  await again.locator('input[type=file]').setInputFiles(list);
  await again.getByRole('button', { name: 'Check it' }).click();
  await again.getByRole('button', { name: `Add ${30 - kept} members and invite` }).click();
  await expect.poll(count, { timeout: 20_000 }).toBe(30);
  await expect(page.getByText(new RegExp(`${30 - kept} added`))).toBeAttached();
});

test('availability: a sheet too large is refused, a good one is shown before it is saved', async ({ browser, baseURL }) => {
  const page = await admin(browser, baseURL); await open(page, '/availability');
  const before = await stored(page);
  await page.getByRole('button', { name: /Bulk upload/ }).filter({ visible: true }).first().click();
  const pop = page.locator('.avail-import-pop'), file = pop.locator('input[type=file]');
  await file.setInputFiles(asFile('rows.csv', csv([['Name', 'Round 1'], ...Array.from({ length: 5001 }, (_, i) => [`P${i}`, 'Yes'])])));
  await expect(pop.getByRole('alert')).toContainText('more than 5,000 rows');
  await file.setInputFiles(asFile('ok.xlsx', xlsx([['Name', 'Email', 'Round 1'], ['Nobody Known', 'nobody@example.test', 'Yes']])));
  await expect(pop.getByRole('button', { name: 'Check it' })).toBeEnabled();
  await shot(page, 'availability');
  expect(await stored(page), 'nothing was saved').toBe(before);
});

test('[SR-20] availability: what the import remembers of the answers holds none of their words', async ({ browser, baseURL }) => {
  const page = await admin(browser, baseURL); await open(page, '/availability');
  await page.getByRole('button', { name: /Bulk upload/ }).filter({ visible: true }).first().click();
  const pop = page.locator('.avail-import-pop'), kept = () => page.evaluate(k => { const db = JSON.parse(localStorage.getItem(k)!); return (Object.values(db.orgs)[0] as any).org.availImport; }, DB);
  const day = await page.evaluate(async () => { const cal = (await (window as any).__pdca.S.store.getSeason()).calendar; return (cal.find((c: any) => c.comp === 'senior') || cal[0]).dates.at(-1); });
  const heading = new Date(day + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  await pop.locator('input[type=file]').setInputFiles(asFile('answers.xlsx', xlsx([['Name', 'Email', heading], ['Sample', 'umpire1@demo.test', 'No, away for surgery'], ['Other', 'umpire2@demo.test', 'Yes']])));
  await pop.getByRole('button', { name: 'Check it' }).click();
  for (const box of await pop.locator('.import-check input[type=checkbox]').all()) await box.check();
  await pop.getByRole('button', { name: /^Import/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: /^Import/ }).click();
  await expect.poll(async () => Object.keys((await kept())?.answers || {}).length).toBeGreaterThan(1);
  const now = await kept();
  for (const k of Object.keys(now.answers)) expect(k).toMatch(/^#[0-9a-z]+$/);
  expect(JSON.stringify(now)).not.toContain('surgery');
});

test('fixtures: another report, an Excel file and too many games are refused; a good one is shown before it is saved', async ({ browser, baseURL }) => {
  const page = await admin(browser, baseURL); await open(page, '/allocate');
  const before = await stored(page);
  await page.getByRole('button', { name: 'Upload fixtures' }).click();
  const pop = page.locator('.fx-pop'), file = pop.locator('input[type=file]');
  const head = ['Season', 'Game ID', 'Game Date', 'Time', 'Game Type', 'Grade', 'Round', 'Home Team', 'Away Team', 'Venue', 'Competition'];
  const game = (i: number) => ['Summer 2026/27', `made-up-${i}`, '30/01/2027', '13:30', 'One Day', 'Made-up A', 'Round 14', `Home ${i}`, `Away ${i}`, 'Oval 1', 'Made-up Seniors'];
  for (const [f, says] of [
    [asFile('members.xlsx', xlsx(people(3))), 'isn’t a CSV file'],
    [asFile('other.csv', csv([['Grade', 'Home'], ['A', 'B']])), 'isn’t the advanced fixture report'],
    [asFile('huge.csv', csv([head, ...Array.from({ length: 5001 }, (_, i) => game(i))])), 'more than 5,000 rows'],
  ] as const) { await file.setInputFiles(f); await expect(pop.getByRole('alert')).toContainText(says); }
  await shot(page, 'fixtures-refused');
  await file.setInputFiles(asFile('report.csv', csv([head, game(1), game(2)])));
  await expect(pop).toContainText('Made-up Seniors');
  await shot(page, 'fixtures-plan');
  expect(await stored(page), 'nothing was saved').toBe(before);
});
