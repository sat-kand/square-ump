import { test, expect, type Page, type Route } from '@playwright/test';
import { ADMIN, PHONE, steady } from './demo';
import { watchSend } from '../support/send-watch';

// The staging test of a match report says how its send went (support/send-watch.ts). Here each way is played on purpose, so that what it
// says can be believed; and the app's own answer to "no answer": look whether it arrived before asking to send again.
test.use({ storageState: ADMIN });
const press = (page: Page) => page.evaluate(async () => { const box = document.createElement('div'); box.className = 'toast';
  try { const r = await fetch('/rest/v1/match_reports', { method: 'POST', body: '{"answers":"private words"}' }); box.textContent = r.ok ? 'Report sent' : 'This report has closed.'; } catch { box.textContent = 'No answer came back, a@b.test.'; }
  document.body.append(box); setTimeout(() => box.remove(), 50); });
const WAYS: [string, ((r: Route) => Promise<void>) | null, RegExp][] = [
  ['a refusal at once', r => r.fulfill({ status: 403, json: { code: '42501', message: 'private words' } }), /^Outcome: refused\. .*answer 403 42501 .*"This report has closed\."/],
  ['saved, but slowly', async r => { await new Promise(f => setTimeout(f, 5600)); await r.fulfill({ status: 201, body: '' }); }, /^Outcome: saved, but slowly\. .*answer 201/],
  ['the connection lost', r => r.abort('connectionreset'), /^Outcome: no answer: the connection was lost\. .*lost "net::ERR_CONNECTION_RESET"/],
  ['no answer in time', () => new Promise(() => {}), /^Outcome: no answer in time\./], ['saved', r => r.fulfill({ status: 201, body: '' }), /^Outcome: saved\./], ['never sent', null, /^Outcome: never sent\./]];
for (const [name, answer, says] of WAYS) test(`Scenario: the watch on a send tells apart: ${name}`, async ({ context, page }) => {
  await steady(context); if (answer) await page.route('**/rest/v1/match_reports', answer); await page.goto('/'); const w = await watchSend(page, '/rest/v1/match_reports');
  if (answer) void press(page).catch(() => {}); await page.waitForTimeout(name === 'saved, but slowly' ? 6200 : 700);
  const line = await w.tell(name.startsWith('saved'), null); expect(line).toMatch(says); expect(line, 'no answers and no addresses').not.toMatch(/private words|a@b/);
});

test('Scenario: a second try never hides how the first went', async ({ context, page }) => {
  await steady(context); let n = 0; await page.route('**/rest/v1/match_reports', r => (n++ ? r.fulfill({ status: 201, body: '' }) : r.fulfill({ status: 500, json: { code: '57014' } }))); await page.goto('/');
  const w = await watchSend(page, '/rest/v1/match_reports'); await press(page); await press(page); expect(await w.tell(true, 10)).toMatch(/^Outcome: refused\. .*500 57014 .*answer 201/);
});

const sending = async (page: Page, how: 'arrived' | 'lost') => { await page.goto('/'); return page.evaluate(async h => { const { arrived } = await import('/js/views-reports.js' as string);
  const mine = { gameId: 'g', pid: 'p', email: 'e', answers: { attended: 'yes', scores: { home: { runs: '1' } } } }; const sv = { listMyReports: async () => (h === 'arrived' ? [{ ...mine, answers: { scores: { home: { runs: '1' } }, attended: 'yes' } }] : [{ ...mine, answers: { attended: 'no' } }]) };
  return { lost: await arrived(sv, mine, 'unknown'), refused: await arrived(sv, mine, 'permission') }; }, how); };
test('Scenario: no answer, and it had arrived: taken as sent; an older report there, or a refusal: not', async ({ context, page }) => {
  await steady(context); await page.setViewportSize(PHONE); expect(await sending(page, 'arrived')).toEqual({ lost: true, refused: false }); expect(await sending(page, 'lost')).toEqual({ lost: false, refused: false });
});
