import type { Page, Route } from '@playwright/test';
import { test, expect } from '../../fixtures/test';
import { AppShell } from '../../pages/AppShell';
import { RoundPage } from '../../pages/RoundPage';
import { api } from '../../support/api';
import { rememberAvailability } from '../../support/availability';
import { Given, When, Then, And } from '../../support/bdd';
import { rememberConfig, resetRound } from '../../support/seed';
import { snap } from '../../support/snap';
import { ACCOUNTS } from '../../support/env';
import { TEST_ORG, TWO_DAY_HOME, UMP1 } from '../../support/test-data';

// Two admins at work at the same time, each in a browser of their own; what is stored is asked of the database itself.
type Season = { id: string; data: { added?: Record<string, string[]>; notices?: unknown[] } };
const season = async (p: Page) => (await api<Season[]>(p, 'GET', `seasons?select=id,data&association_id=eq.${TEST_ORG.id}&order=updated_at.desc&limit=1`)).body[0];
const firstRound = async (p: Page) => (await api<{ id: string }[]>(p, 'GET', `rounds?select=id&association_id=eq.${TEST_ORG.id}&published=eq.false&order=start_date&limit=1`)).body[0].id;
const stored = async (p: Page, id: string) => { const g = (await api(p, 'GET', `games?select=game_days(ground),appointments(pid)&association_id=eq.${TEST_ORG.id}&id=eq.${id}`)).body[0]; return { ground: g.game_days[0].ground, on: g.appointments.map((a: { pid: string }) => a.pid) }; };
/** Holds this person's next save at the door until the other's is through, so the two overlap. */
const hold = async (p: Page, re: RegExp) => { let open = () => {}; const gate = new Promise<void>(r => { open = r; }); let arrived = () => {}; const there = new Promise<void>(r => { arrived = r; }); let done = false;
  await p.route(re, async (route: Route) => { if (done || route.request().method() !== 'POST') return route.continue(); done = true; arrived(); await gate; await route.continue(); }); return { there, open }; };

test.describe('Feature: two admins change the same things at the same time', () => {
  test('Scenario: one changes the ground while the other allocates, in either order and overlapping: both are kept', async ({ testOfficerPage: one, secondOfficerPage: two }) => {
    test.setTimeout(300_000);
    const a = new RoundPage(one), b = new RoundPage(two); let round = '', restore = async () => {}, game = '', ground = '';
    try {
      await Given('both have the same round open, in an association that adds its own fixtures', async () => {
        await new AppShell(one).start(); restore = await rememberConfig(one); round = await firstRound(one);
        const cfg = (await api(one, 'GET', `associations?select=config&id=eq.${TEST_ORG.id}`)).body[0].config;
        expect((await api(one, 'PATCH', `associations?id=eq.${TEST_ORG.id}`, { config: { ...cfg, fixtureSource: 'manual' } })).status).toBeLessThan(300);
        game = (await api<{ id: string }[]>(one, 'GET', `games?select=id&association_id=eq.${TEST_ORG.id}&round_id=eq.${round}&home_name=like.*Grade%20A%20Home%201`)).body[0].id; ground = (await stored(one, game)).ground;
      });
      for (const order of ['the umpire is saved first', 'the ground is saved first', 'both are on their way at once'] as const) {
        await When(`${order}`, async () => {
          await api(one, 'DELETE', `appointments?association_id=eq.${TEST_ORG.id}&game_id=eq.${game}`);
          await api(one, 'PATCH', `game_days?association_id=eq.${TEST_ORG.id}&game_id=eq.${game}`, { ground });
          for (const p of [one, two]) { await p.goto(`/round/${round}`); await p.locator('select.slot').first().waitFor({ state: 'attached' }); }
          const label = (await b.slots()).find(s => /Grade A Home 1\b/.test(s.label))!.label;
          await a.editGames(); await a.groundBox(label).fill('Changed Oval'); await b.pick(label, UMP1.pid);
          if (order === 'the ground is saved first') { await a.saveEdits(); await expect(a.toast).toContainText('1 game saved'); await b.save(); }
          else if (order === 'the umpire is saved first') { await b.save(); await a.saveEdits(); await expect(a.toast).toContainText('1 game saved'); }
          else { const held = await hold(one, /\/rpc\/save_games/); await a.saveEdits(); await held.there; await b.save(); held.open(); await expect(a.toast).toContainText('1 game saved'); }
        });
        await Then('the database has the new ground and the umpire', async () => expect(await stored(one, game), order).toEqual({ ground: 'Changed Oval', on: [UMP1.pid] }));
        await And('both boards show them when they are opened again', async () => {
          for (const p of [one, two]) { await p.reload(); await p.locator('select.slot').first().waitFor({ state: 'attached' }); const row = p.locator('tr', { hasText: /Grade A Home 1\b/ }).first(); await expect(row).toContainText('Changed Oval'); await expect(row.locator('select.slot').first()).toHaveValue(UMP1.pid); }
        });
      }
      await snap(one, 'the ground of one and the umpire of the other');
    } finally {
      await test.step('clean up', async () => { if (round) await resetRound(one, round); if (game) await api(one, 'PATCH', `game_days?association_id=eq.${TEST_ORG.id}&game_id=eq.${game}`, { ground }); await restore(); });
    }
  });

  test('Scenario: both give the same game another ground: the second is shown the first, and what they typed stays', async ({ testOfficerPage: one, secondOfficerPage: two }) => {
    test.setTimeout(240_000);
    const a = new RoundPage(one), b = new RoundPage(two); let round = '', restore = async () => {}, game = '', ground = '';
    // Its confirm box is answered by this test, not by the fixture (which says yes to all).
    await one.addInitScript(() => { const real = HTMLButtonElement.prototype.click; HTMLButtonElement.prototype.click = function () { if (this.matches('.su-confirm-ok')) return; real.call(this); }; });
    try {
      await new AppShell(one).start(); restore = await rememberConfig(one); round = await firstRound(one);
      const cfg = (await api(one, 'GET', `associations?select=config&id=eq.${TEST_ORG.id}`)).body[0].config; await api(one, 'PATCH', `associations?id=eq.${TEST_ORG.id}`, { config: { ...cfg, fixtureSource: 'manual' } });
      game = (await api<{ id: string }[]>(one, 'GET', `games?select=id&association_id=eq.${TEST_ORG.id}&round_id=eq.${round}&home_name=like.*Grade%20A%20Home%201`)).body[0].id; ground = (await stored(one, game)).ground;
      for (const p of [one, two]) { await p.goto(`/round/${round}`); await p.locator('select.slot').first().waitFor({ state: 'attached' }); }
      const label = (await b.slots()).find(s => /Grade A Home 1\b/.test(s.label))!.label, clash = one.locator('dialog.su-confirm[open]');
      await When('both have typed one, and the second admin saves first', async () => { await a.editGames(); await a.groundBox(label).fill('Mine'); await b.editGames(); await b.groundBox(label).fill('Theirs'); await b.saveEdits(); await expect(b.toast).toContainText('1 game saved'); });
      await Then('the other is told what it is now, before anything is saved', async () => { await a.saveEdits(); await expect(clash).toContainText('the ground is now “Theirs”. You entered “Mine”'); await snap(one, 'what someone else changed'); expect((await stored(one, game)).ground).toBe('Theirs'); });
      await And('going back keeps what they typed', async () => { await clash.getByRole('button', { name: 'Go back' }).click(); await expect(a.groundBox(label)).toHaveValue('Mine'); expect((await stored(one, game)).ground).toBe('Theirs'); });
      await And('saving over it, having seen it, keeps theirs of the two', async () => { await a.saveEdits(); await clash.getByRole('button', { name: 'Save mine' }).click(); await expect.poll(async () => (await stored(one, game)).ground).toBe('Mine'); });
    } finally {
      await test.step('clean up', async () => { if (game) await api(one, 'PATCH', `game_days?association_id=eq.${TEST_ORG.id}&game_id=eq.${game}`, { ground }); await restore(); });
    }
  });

  test('Scenario: each adds a date, one after the other and then overlapping: every date and notice is kept', async ({ testOfficerPage: one, secondOfficerPage: two }) => {
    test.setTimeout(240_000);
    await new AppShell(one).start(); await new AppShell(two).start(); const before = await season(one);
    const openDates = async (p: Page) => { await p.goto('/availability'); await p.getByRole('button', { name: /Add dates/ }).first().click(); await p.locator('.add-dates').waitFor(); };
    const free = async (p: Page) => p.locator('.cal-day:not([disabled]):not(.phq):not(.on)').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.date!));
    const save = (p: Page) => p.getByRole('button', { name: 'Save and notify' }).click();
    const added = async () => Object.values((await season(one)).data.added || {}).flat();
    try {
      for (const how of ['one after the other', 'overlapping'] as const) {
        const had = await season(one); await openDates(one); await openDates(two); const days = await free(one), [x, y] = [days[0], days[1]];
        await When(`each ticks a date of their own and saves, ${how}`, async () => {
          await one.locator(`[data-date="${x}"]`).click(); await two.locator(`[data-date="${y}"]`).click();
          if (how === 'overlapping') { const held = await hold(one, /\/(rpc\/save_season|seasons)/); await save(one); await held.there; await save(two); await expect(two.locator('.toast').last()).toContainText('Members are notified'); held.open(); }
          else { await save(two); await expect(two.locator('.toast').last()).toContainText('Members are notified'); await save(one); }
          await expect(one.locator('.toast').last()).toContainText('Members are notified');
        });
        await Then('both dates are stored, each with its notice', async () => { expect(await added()).toEqual(expect.arrayContaining([x, y])); expect((await season(one)).data.notices?.length).toBe((had.data.notices?.length || 0) + 2); });
        await And('both admins see both when they open it again', async () => { for (const p of [one, two]) { await openDates(p); for (const d of [x, y]) await expect(p.locator(`[data-date="${d}"]`)).toHaveClass(/\bon\b/); } });
      }
    } finally {
      await test.step('clean up', async () => { expect((await api(one, 'PATCH', `seasons?association_id=eq.${TEST_ORG.id}&id=eq.${before.id}`, { data: before.data })).status).toBeLessThan(300); expect((await season(one)).data).toEqual(before.data); });
    }
  });
});

test.describe('Feature: an umpire says no after the board was filled', () => {
  test('Scenario: publishing stops and says who; back to the board publishes nothing; confirming publishes; any change asks again', async ({ testOfficerPage: officer, testUmpirePage: umpire }) => {
    test.setTimeout(300_000);
    const board = new RoundPage(officer); let round = '', restore = async () => {};
    await new AppShell(officer).start(); await new AppShell(umpire).start();
    const s = await season(officer); const days: Record<string, 'yes' | 'no'> = {};
    const says = async (key: string, v: 'yes' | 'no') => { days[key] = v; const r = await api(umpire, 'POST', `availability?on_conflict=association_id,season_id,email`, { association_id: TEST_ORG.id, season_id: s.id, email: ACCOUNTS.umpire.email, data: { seasonId: s.id, email: ACCOUNTS.umpire.email, days } });
      if (r.status === 409) expect((await api(umpire, 'PATCH', `availability?association_id=eq.${TEST_ORG.id}&season_id=eq.${s.id}&email=eq.${ACCOUNTS.umpire.email}`, { data: { seasonId: s.id, email: ACCOUNTS.umpire.email, days } })).status).toBe(200); else expect(r.status).toBeLessThan(300); };
    const roundNow = async () => (await api<{ published: boolean; data: { publishedAlloc?: unknown; publishedAt?: string; publishChecked?: { places: number } } }[]>(officer, 'GET', `rounds?select=published,data&association_id=eq.${TEST_ORG.id}&id=eq.${round}`)).body[0];
    const shownTo = async (games: string) => { await umpire.goto('/appointments'); await new AppShell(umpire).start(); await umpire.goto('/appointments'); await umpire.locator('.appts-page').waitFor(); return umpire.locator('.appts-page').getByText(games).count(); };
    try {
      restore = await rememberAvailability(umpire);
      const game = (await api<{ round_id: string; game_days: { date: string }[] }[]>(officer, 'GET', `games?select=round_id,game_days(date)&association_id=eq.${TEST_ORG.id}&home_name=like.*Grade%20A%20${encodeURIComponent(TWO_DAY_HOME)}`)).body[0];
      round = game.round_id; const comp = (await api<{ comp: string }[]>(officer, 'GET', `rounds?select=comp&association_id=eq.${TEST_ORG.id}&id=eq.${round}`)).body[0].comp, [d1, d2] = game.game_days.map(d => `${comp}:${d.date}`).sort();
      const slots = await Given('Test Umpire is available on both days of a two-day game, and is put on it', async () => {
        await resetRound(officer, round); await says(d1, 'yes'); await says(d2, 'yes');
        await officer.goto(`/round/${round}`); const mine = (await board.slots()).filter(x => x.label.includes(`Grade A ${TWO_DAY_HOME}`)); expect(mine).toHaveLength(2);
        for (const m of mine) await board.pick(m.label, UMP1.pid); await board.save(); return mine;
      });
      await When('they say no to the second day, and the officer publishes', async () => { await says(d2, 'no'); await board.mainButton.click(); });
      await Then('nothing is published, and the officer is shown who, the game and the day', async () => {
        await expect(board.notAvailable).toContainText(UMP1.name); await expect(board.notAvailable).toContainText(TWO_DAY_HOME); await expect(board.notAvailable.locator('.pub-no .muted')).toHaveCount(1);
        await expect(board.notAvailable.getByRole('button', { name: 'Publish anyway' })).toBeDisabled(); await expect(board.notAvailable.getByRole('button', { name: 'Back to the board' })).toBeFocused();
        await snap(officer, 'not available any more'); expect((await roundNow()).published).toBe(false);
      });
      await And('back to the board keeps the umpire there and publishes nothing', async () => {
        await board.notAvailable.getByRole('button', { name: 'Back to the board' }).click(); await expect(board.mainButton).toHaveText(/^Publish/); await expect(board.slotPicker(slots[1].label)).toHaveValue(UMP1.pid);
        expect((await roundNow()).published).toBe(false); expect(await shownTo(TWO_DAY_HOME), 'the umpire sees no appointment').toBe(0);
      });
      await When('the officer has checked with them, but they say no to the first day as well meanwhile', async () => { await board.mainButton.click(); await board.notAvailable.locator('input[type=checkbox]').check(); await says(d1, 'no'); await board.notAvailable.getByRole('button', { name: 'Publish anyway' }).click(); });
      await Then('it asks again, with both days', async () => { await expect(board.notAvailable.locator('.pub-no .muted')).toHaveCount(2); expect((await roundNow()).published).toBe(false); });
      await And('confirming that publishes it, and their answers stay as they were', async () => {
        await board.notAvailable.locator('input[type=checkbox]').check(); await board.notAvailable.getByRole('button', { name: 'Publish anyway' }).click(); await expect(board.mainButton).toHaveText(/^Published/);
        const now = await roundNow(); expect(now.published).toBe(true); expect(now.data.publishChecked?.places).toBe(2); expect(await shownTo(TWO_DAY_HOME), 'the umpire sees it').toBeGreaterThan(0);
        expect((await api(officer, 'GET', `availability?select=data&association_id=eq.${TEST_ORG.id}&season_id=eq.${s.id}&email=eq.${ACCOUNTS.umpire.email}`)).body[0].data.days).toMatchObject({ [d1]: 'no', [d2]: 'no' });
      });
      await When('they say yes again and the officer publishes a change', async () => { await says(d1, 'yes'); await says(d2, 'yes'); await officer.reload(); await board.slots(); await board.pick(slots[1].label, ''); await board.save(); await board.publish(/^Re-published: umpires can see the changes/); });
      await Then('nothing is asked', async () => { const now = await roundNow(); expect(now.data.publishChecked).toBeUndefined(); });
    } finally {
      await test.step('clean up', async () => { if (round) await resetRound(officer, round); await restore(); });
    }
  });
});
