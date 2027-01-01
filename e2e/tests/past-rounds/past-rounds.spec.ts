import { test, expect } from '../../fixtures/test';
import { PastAllocationsPage } from '../../pages/PastAllocationsPage';
import { MatchReportsPage } from '../../pages/MatchReportsPage';
import { StatisticsPage } from '../../pages/StatisticsPage';
import { Given, When, Then, And } from '../../support/bdd';
import { snap } from '../../support/snap';
import { api } from '../../support/api';
import { TEST_ORG } from '../../support/test-data';

// Background: the test association setup has seeded three published, played rounds with games in each format, some with
// two umpires, and four match reports from the test umpire.
test.describe('Feature: played rounds in the test association', () => {
  test('Scenario: Past allocations lists the three played rounds, published and filled', async ({ testOfficerPage: page }) => {
    const past = new PastAllocationsPage(page);
    await Given('the officer is signed in', () => past.start());
    await When('they open Past allocations', () => past.open());
    const rows = await Then('it lists three rounds, each published with 5/5 slots filled', async () => {
      const rows = await past.rowTexts();
      expect(rows).toHaveLength(3);
      for (const r of rows) { expect(r).toContain('5/5'); expect(r).not.toContain('Not published'); expect(r, 'locked rounds carry no label').not.toContain('Open for editing'); }
      return rows;
    });
    await And('each row names its round', () =>
      expect(rows.every(r => /Round \d+/.test(r)), 'each row names its round').toBe(true));
  });

  test('Scenario: a round played over a week ago is locked, and a Full Admin can open it for 24 hours', async ({ testOfficerPage: page }) => {
    const past = new PastAllocationsPage(page);
    const lock = page.locator('.round-lock');
    await Given('the officer opens a played round from Past allocations', async () => { await past.start(); await past.open(); await past.rows.first().click(); });
    await Then('it says it is locked, and its umpires cannot be changed', async () => {
      await expect(lock).toContainText('Locked', { timeout: 30_000 });
      await expect(page.locator('.board-tools')).toHaveCount(0);
      await expect(page.locator('.board-sec').first()).toHaveAttribute('inert', '');
    });
    await When('they allow editing for 24 hours', () => lock.getByRole('button', { name: 'Allow editing for 24 hours' }).click());
    await Then('it is open for editing, with the usual tools', async () => {
      await expect(page.locator('.round-lock')).toContainText('Open for editing', { timeout: 30_000 });
      await expect(page.locator('.board-tools')).toBeVisible();
    });
    await When('they close editing now', () => page.locator('.round-lock').getByRole('button', { name: 'Close editing now' }).click());
    await Then('it is locked again', () => expect(page.locator('.round-lock')).toContainText('Locked', { timeout: 30_000 }));
  });

  // NOT-3: emailing the umpires is for a round still to come. Nothing is pressed: no mail program opens, and nothing is sent or copied.
  test('Scenario: a played round offers no umpire emails, and a round to come does, to a Full Admin only', async ({ testOfficerPage: page }) => {
    const past = new PastAllocationsPage(page), copy = page.getByRole('button', { name: /^Copy umpire emails/ }), draft = page.getByRole('button', { name: 'Open email draft' }), pdf = page.getByRole('button', { name: 'Download PDF' });
    const rounds = async (when: string) => (await api<{ id: string }[]>(page, 'GET', `rounds?select=id&association_id=eq.${TEST_ORG.id}&${when}&order=start_date`)).body.map(r => r.id);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
    const played = await Given('the three played rounds', async () => { await past.start(); return rounds(`end_date=lt.${today}`); }); expect(played).toHaveLength(3);
    await Then('the report of each has its PDF, and neither way to email the umpires', async () => {
      for (const id of played) { await past.goTo(`round/${id}/report`); await expect(pdf).toBeVisible(); await expect(copy, 'Copy umpire emails').toHaveCount(0); await expect(draft, 'Open email draft').toHaveCount(0); await expect(page.locator('.round-tabs')).not.toContainText('email'); }
    });
    const [next] = await rounds(`end_date=gt.${today}`);
    await When('a round still to come is opened', () => past.goTo(`round/${next}/report`));
    await Then('a Full Admin has both', async () => { await expect(copy).toBeVisible(); await expect(draft).toBeVisible(); await snap(page, 'the emails of a round to come'); });
    await And('an admin with Allocate alone has neither', async () => {
      await page.evaluate(() => { (window as any).__pdca.S.perms = ['allocate']; }); await past.goTo('allocate'); await past.goTo(`round/${next}/report`); await expect(pdf).toBeVisible(); await expect(copy).toHaveCount(0); await expect(draft).toHaveCount(0);
    });
  });

  test('Scenario: Match reports shows the sent reports', async ({ testOfficerPage: page }) => {
    const reports = new MatchReportsPage(page);
    await Given('the officer is signed in and match reports are on', () => reports.start());
    await When('they open Match reports', () => reports.open());
    await Then('reports are not off, and the sent ones show as Submitted', async () => {
      const text = await reports.mainText();
      expect(text).not.toContain('Match reports are off');
      expect(text).toContain('Submitted');
    });
  });

  test('Scenario: the umpire\'s Statistics count their played games by grade and their match reports', async ({ testUmpirePage: page }) => {
    const stats = new StatisticsPage(page);
    await Given('the umpire is signed in', () => stats.start());
    await When('they open My statistics', () => stats.open());
    await Then('their games are counted by grade, and four match reports are sent', async () => {
      const text = await stats.mainText();
      expect(text, '4 games in Grade A').toMatch(/Test Grade A\s+4\b/);
      expect(text, '2 games in Grade B').toMatch(/Test Grade B\s+2\b/);
      expect(text, '4 match reports sent').toMatch(/Match reports sent\s+4 of/);
    });
    await And('the Matches and Career tabs show', async () => {
      for (const tab of ['Matches', 'Career']) {
        await stats.openTab(tab);
        await snap(page, `Statistics, ${tab}`);
      }
    });
  });
});
