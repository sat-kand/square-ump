import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures/test';
import { AppShell } from '../../pages/AppShell';
import { api } from '../../support/api';
import { Given, When, Then, And } from '../../support/bdd';
import { snap } from '../../support/snap';
import { TEST_ORG } from '../../support/test-data';

// MTG-1: one form calls one meeting, whatever becomes of the answer. What is stored is asked of the database itself.
const TITLE = 'E2E one meeting', DAY = '2099-02-07', where = () => `association_id=eq.${TEST_ORG.id}`;
const stored = async (p: Page) => (await api<{ id: string }[]>(p, 'GET', `meetings?select=id&${where()}&title=eq.${encodeURIComponent(TITLE)}`)).body;
const keys = async (p: Page) => { const ids = (await stored(p)).map(m => m.id); return ids.length ? (await api<unknown[]>(p, 'GET', `meeting_keys?select=meeting_id&${where()}&meeting_id=in.(${ids.join()})`)).body.length : 0; };
const clear = (p: Page) => api(p, 'DELETE', `meetings?${where()}&title=eq.${encodeURIComponent(TITLE)}`);
const fill = async (p: Page) => {
  await new AppShell(p).goTo('meetings'); await p.getByRole('button', { name: 'New meeting' }).first().click(); const form = p.locator('dialog.mt-form'); await form.waitFor();
  await form.getByLabel('Title').fill(TITLE); await form.getByLabel('Date').fill(DAY); await form.getByLabel('Where').fill('Made Up Hall'); return { form, call: form.getByRole('button', { name: 'Call meeting' }) };
};

test.describe('Feature: one press of Call meeting makes one meeting', () => {
  test.beforeEach(async ({ testOfficerPage: page }) => { await new AppShell(page).start(); await clear(page); });
  test.afterEach(async ({ testOfficerPage: page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); await clear(page); expect(await stored(page), 'nothing is left behind').toEqual([]); });

  test('Scenario: pressed twice quickly', async ({ testOfficerPage: page }) => {
    const { form, call } = await Given('a meeting is filled in', () => fill(page));
    await When('Call meeting is pressed twice', () => call.dblclick());
    await Then('there is one, with one check-in code', async () => { await expect(form).toHaveCount(0); await expect(page).toHaveURL(/\/meeting\//); expect(await stored(page)).toHaveLength(1); expect(await keys(page)).toBe(1); });
  });

  test('Scenario: it was saved, and the answer never came', async ({ testOfficerPage: page }) => {
    // The save goes through and its answer is thrown away, as on a phone that loses its signal at that moment. blind: nor can it be looked up.
    let blind = false, lost = 0;
    await page.route(/\/rest\/v1\/meetings\?|\/rest\/v1\/meetings$/, async route => {
      const post = route.request().method() === 'POST'; if (post && lost < 1) { lost++; await route.fetch(); return route.abort('connectionreset'); }
      return blind && !post ? route.abort('connectionreset') : route.continue();
    });
    const { form } = await Given('a meeting is filled in', () => fill(page));
    await When('Call meeting is pressed and the answer is lost', () => form.getByRole('button', { name: 'Call meeting' }).click());
    await Then('the app finds it and opens it, and there is one', async () => { await expect(page).toHaveURL(/\/meeting\//); await expect(form).toHaveCount(0); expect(await stored(page)).toHaveLength(1); });
    await clear(page); lost = 0;
    const second = await Given('another is filled in, and this time there is no signal to look with either', async () => { const f = await fill(page); blind = true; return f; });
    await When('Call meeting is pressed', () => second.call.click());
    await Then('it says that it may or may not have been saved, and keeps what was typed', async () => { await expect(second.form.locator('.mt-err')).toContainText('may or may not have been saved'); await expect(second.form.getByLabel('Title')).toHaveValue(TITLE); await snap(page, 'no answer came back'); });
    blind = false;
    await When('the signal is back and it is pressed again', () => second.call.click());
    await Then('there is one meeting, with one check-in code', async () => { await expect(page).toHaveURL(/\/meeting\//); expect(await stored(page)).toHaveLength(1); expect(await keys(page)).toBe(1); });
  });

  test('Scenario: two that are alike, on purpose', async ({ testOfficerPage: page }) => {
    for (const n of [1, 2]) { const { form, call } = await When(`meeting ${n} is called`, () => fill(page)); await call.click(); await expect(form).toHaveCount(0); await expect(page).toHaveURL(/\/meeting\//); }
    await Then('there are two', async () => { expect(await stored(page)).toHaveLength(2); });
  });
});
