import { test, expect, type Page } from '@playwright/test';
import { ADMIN, DESKTOP, PHONE, open, steady } from './demo';

// A save that fails is never shown as done, on the demo copy: the database's answer is played by the page's own store.
test.use({ storageState: ADMIN });

const answer = (page: Page, how: 'lost' | 'fine') => page.evaluate(h => {
  const s = (window as any).__pdca.S.store; s.wasSaveRound ||= s.saveRound;
  s.saveRound = h === 'fine' ? s.wasSaveRound : async () => { throw Object.assign(new Error('x'), { kind: 'unknown' }); };
}, how);

for (const [where, size] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`Scenario: publishing gets no answer, so the board does not say Published (${where})`, async ({ context, page }) => {
    await steady(context); await page.setViewportSize(size);
    await open(page, '/allocate');
    // A round to come with an umpire on it, saved and not published yet.
    const rid = await page.evaluate(async () => { const s = (window as any).__pdca.S.store, [u] = await s.listUmpires();
      for (const r of (await s.listRounds()).filter((x: any) => x.end >= '2026-12-16' && !x.published)) {
        const g = (await s.listGames(r.id)).find((x: any) => !x.removed && x.slots > 0); if (!g) continue;
        await s.saveGame(r.id, { ...g, alloc: { [g.days[0].date]: [{ p: u.pid, n: u.name }] } });
        await s.saveRound({ id: r.id, needsSave: false, savedAt: '2026-12-15T00:00:00Z', draftSavedAt: '2026-12-15T00:00:00Z' }); return r.id;
      } throw new Error('no round to publish in the sample data'); });
    await open(page, `/round/${rid}`);
    const publish = page.locator('.pub-main').filter({ hasText: /^(Re-p|P)ublish/ });
    await expect(publish).toBeEnabled();
    const before = await publish.textContent();

    await answer(page, 'lost');
    await publish.click();
    await expect(page.locator('.toast.err')).toHaveCount(1);
    await expect(publish).toHaveText(before!); await expect(publish).toBeEnabled();
    await expect(page.locator('.toast.err')).toContainText('may or may not have been saved');
    await expect(page.getByText(/^Published: umpires can see/)).toHaveCount(0);
    expect(await page.evaluate(async id => !!(await (window as any).__pdca.S.store.getRound(id)).published, rid)).toBe(false);

    await answer(page, 'fine');
    await publish.click();
    await expect(page.locator('.toast.ok').filter({ hasText: /ublished: umpires can see/ })).toHaveCount(1);
    expect(await page.evaluate(async id => (await (window as any).__pdca.S.store.getRound(id)).published, rid)).toBe(true);
  });
}

test('Scenario: a meeting that is not deleted says why, and stays', async ({ context, page }) => {
  await steady(context); await page.setViewportSize(PHONE);
  await open(page, '/meetings');
  const mid = await page.evaluate(async () => { const s = (window as any).__pdca.S.store;
    const id = await s.saveMeeting({ title: 'Season review', date: '2027-01-20', start: '18:00', end: '19:00', mode: 'in_person', venue: 'Clubhouse', audience: 'all' });
    s.deleteMeeting = async () => { throw Object.assign(new Error('Nothing was removed. It may be gone already, or your access has changed. Reload the page and look.'), { kind: 'nothing' }); }; return id; });
  await page.evaluate(id => (window as any).__pdca.go(`/meeting/${id}`), mid);
  await page.getByRole('button', { name: /^Delete/ }).first().click();
  await page.locator('dialog[open], .ask-back').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.toast.err')).toContainText('Nothing was removed');
  await expect(page.getByText('Meeting deleted')).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe(`/meeting/${mid}`);
});
