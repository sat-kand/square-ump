import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { ADMIN, DESKTOP, PHONE, open, steady } from './demo';

// Publishing someone who has said no since (ALC-4), on the demo copy: what the admin is shown, by keyboard and by eye. SHOTS=<folder> keeps pictures.
test.use({ storageState: ADMIN });
for (const [where, size] of [['desktop', DESKTOP], ['phone', PHONE]] as const) test(`Scenario: someone on the board is not available any more (${where})`, async ({ context, page }) => {
  await steady(context); await page.setViewportSize(size); await open(page, '/allocate');
  const rid = await page.evaluate(async () => { const s = (window as any).__pdca.S.store, { availKey, compKeyOf } = await import('/js/logic.js' as string), us = (await s.listUmpires()).filter((u: any) => u.active).slice(0, 2);
    for (const r of (await s.listRounds()).filter((x: any) => x.end >= '2026-12-16' && !x.published)) { const gs = (await s.listGames(r.id)).filter((x: any) => !x.removed && x.slots > 0).slice(0, 2); if (gs.length < 2) continue;
      for (const [i, g] of gs.entries()) { const d = g.days[0].date; await s.saveGame(r.id, { ...g, alloc: { [d]: [{ p: us[i].pid, n: us[i].name }] } }); await s.saveAvailability({ seasonId: r.season?.id || 'manual', email: us[i].email, days: { [availKey(compKeyOf(g), d)]: 'no' } }); }
      await s.saveRound({ id: r.id, needsSave: false, savedAt: '2026-12-15T00:00:00Z', draftSavedAt: '2026-12-15T00:00:00Z' }); return r.id; } throw new Error('no round'); });
  await open(page, `/round/${rid}`); await page.locator('.pub-main').click(); const box = page.locator('dialog.pub-check[open]');
  await expect(box.locator('.pub-no li')).toHaveCount(2); await expect(box.getByRole('button', { name: 'Back to the board' })).toBeFocused(); const go = box.getByRole('button', { name: 'Publish anyway' }); await expect(go).toBeDisabled();
  expect((await new AxeBuilder({ page }).include('dialog.pub-check').analyze()).violations.map(v => v.id)).toEqual([]); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/publish-${where}.png` });
  const published = () => page.evaluate(async id => !!(await (window as any).__pdca.S.store.getRound(id)).published, rid);
  await page.keyboard.press('Escape'); await expect(box).toHaveCount(0); expect(await published()).toBe(false); await expect(page.locator('.pub-main')).toHaveText('Publish');
  await page.locator('.pub-main').click(); await box.locator('input[type=checkbox]').focus(); await page.keyboard.press('Space'); await go.click(); await expect(page.locator('.pub-main')).toHaveText(/^Published/); expect(await published()).toBe(true);
});
