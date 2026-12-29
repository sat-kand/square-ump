import { test, expect } from '@playwright/test';
import { ADMIN, DESKTOP, PHONE, open, steady } from './demo';

// Downloading or emailing the members list, on the demo with a made-up answer from the database: it is written down first, and when that can't be done there is no file.
for (const [size, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`${size}: a download is written down once, then made; refused or without a signal there is no file and it is said`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ storageState: ADMIN, viewport, baseURL, timezoneId: 'Australia/Sydney', locale: 'en-AU', acceptDownloads: true });
    await steady(context);
    const page = await context.newPage(), files: string[] = []; page.on('download', d => files.push(d.suggestedFilename()));
    await open(page, '/profile');
    await page.evaluate(() => {
      const { S, go } = (window as any).__pdca, w = window as any; w.said = [];
      S.store.recordExport = async (...a: any[]) => { w.said.push(a); if (w.no) throw w.no; };
      go('/members');
    });
    const button = page.getByRole('button', { name: 'Download', exact: true }).and(page.locator(':visible'));
    if (!await button.count()) await page.getByRole('button', { name: 'More', exact: true }).and(page.locator(':visible')).first().click();
    await expect(button.first()).toBeVisible();
    await button.first().click(); await expect.poll(() => files.length).toBe(1);
    const said = await page.evaluate(() => (window as any).said as any[]);
    expect(said).toHaveLength(1); expect(said[0][0]).toBe('members'); expect(said[0][2]).toBeGreaterThan(0); expect(JSON.stringify(said)).not.toContain('@');
    const email = page.getByRole('button', { name: /^Email these/ }).and(page.locator(':visible'));
    if (!await email.count()) await page.getByRole('button', { name: 'More', exact: true }).and(page.locator(':visible')).first().click();
    await email.first().click(); await expect.poll(() => page.evaluate(() => (window as any).said.length)).toBe(2);
    const sent = await page.evaluate(() => (window as any).said[1] as any[]);
    expect(sent[0]).toBe('members'); expect(sent[2]).toBeGreaterThan(0); expect(['email', 'copy']).toContain(sent[3]); expect(JSON.stringify(sent), 'how many, never who').not.toContain('@');
    await page.evaluate(() => { (window as any).no = Object.assign(new Error('Too many downloads today. Try again tomorrow.'), { code: '23514' }); });
    if (!await button.count()) await page.getByRole('button', { name: 'More', exact: true }).and(page.locator(':visible')).first().click();
    await button.first().click(); await expect(page.locator('.toast.err', { hasText: 'Too many downloads today' })).toBeAttached();       // (messages are hidden while pictures are taken)
    await page.waitForTimeout(300); expect(files).toHaveLength(1);
    await context.close();
  });
}
