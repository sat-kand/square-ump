import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures/test';
import { AppShell } from '../../pages/AppShell';
import { AppointmentsPage } from '../../pages/AppointmentsPage';
import { MatchReportsPage } from '../../pages/MatchReportsPage';
import { ReportFormPage } from '../../pages/ReportFormPage';
import { ReportSettingsPage } from '../../pages/ReportSettingsPage';
import { StatisticsPage } from '../../pages/StatisticsPage';
import { Given, When, Then, And, But } from '../../support/bdd';
import { watchSend } from '../../support/send-watch';
import { closeAllReopens, removeReport, reopenReport, rememberConfig } from '../../support/seed';
import { api } from '../../support/api';
import { snap } from '../../support/snap';
import { ORG_NAME, TEST_ORG, UMP1 } from '../../support/test-data';

// Test Umpire is also an umpire in Parramatta, whose own report cards show on the same page: the cards of the test association are the ones without its name.
const ofTestAssociation = (page: Page) => page.locator('.rep-due:not(.sent)').filter({ hasNotText: ORG_NAME });

// The played rounds seeded by the test association setup: the latest week has a Two Day game with a report sent (e2e-past-7), a One Day
// game with two umpires and no reports (e2e-past-8), and a T20 game (e2e-past-6). Reports are due 2 days after a game, so all of them are closed.
const GAME = 'e2e-past-8';

test.describe('Feature: match reports', () => {
  test('Scenario: the officer previews the form and changes the questions', async ({ testOfficerPage: officer }) => {
    test.setTimeout(240_000);
    const settings = new ReportSettingsPage(officer);
    const restore = await rememberConfig(officer);
    try {
      await Given('match reports are on and the officer has the questions open in Settings', async () => {
        await new AppShell(officer).start();
        await settings.openQuestions();
        await expect(settings.switch, 'match reports are on').toBeChecked();
      });

      await When('the officer previews the form for a two-day game', () => settings.preview('Two-day game'));
      await Then('it has two innings for each team and times for both days', async () => {
        await expect(officer.locator('.rep-game')).toContainText('Preview');
        await expect(settings.box('Scores').locator('.rep-innings')).toHaveCount(4);
        await expect(settings.box('Start and end time').locator('input[type=time]')).toHaveCount(4);
      });
      await And('sending the preview shows what is missing without sending', async () => {
        await settings.send.click();
        await expect(settings.missing).toBeVisible();
      });

      await When('the officer previews the form for a one-day game', async () => {
        await settings.openQuestions();
        await settings.preview('One-day game');
      });
      await Then('it has one innings for each team and times for one day', async () => {
        await expect(settings.box('Scores').locator('.rep-innings')).toHaveCount(2);
        await expect(settings.box('Start and end time').locator('input[type=time]')).toHaveCount(2);
      });

      await When('they answer that they were not at the game', () => settings.box('Attended the game').locator('button', { hasText: 'No' }).click());
      await Then('no other question is asked', () => expect(officer.locator('.rep-qbox')).toHaveCount(1));

      await When('they were there, but play was abandoned with no play', async () => {
        await settings.box('Attended the game').locator('button', { hasText: 'Yes' }).click();
        await settings.box('Play status').locator('button', { hasText: 'Abandoned, no play' }).click();
      });
      await Then('only Match result, Incidents and Comments follow', async () => {
        const shown = await officer.locator('.rep-qbox legend').allInnerTexts();
        expect(shown.some(t => /Scores|Start and end|Who won/i.test(t)), `questions shown: ${shown}`).toBe(false);
        expect(shown.some(t => /Match result/i.test(t)) && shown.some(t => /incidents/i.test(t)), `questions shown: ${shown}`).toBe(true);
        await settings.send.click();
        await expect(settings.missing).not.toContainText('Scores');
        await snap(officer, 'the form for a game abandoned with no play');
      });

      await When('the officer looks at the questions', () => settings.openQuestions());
      await Then('the form has eight questions, and six more wait in the question bank', async () => {
        await expect(settings.questions).toHaveCount(8);
        await expect(settings.bank).toHaveCount(6);
      });

      await When('the officer adds a question from the bank', async () => {
        await settings.bankQuestion('Pitch condition').getByRole('button', { name: 'Add' }).click();
      });
      await Then('it joins the form', () => expect(settings.questions).toHaveCount(9));

      await When('the officer adds their own question', async () => {
        await officer.getByRole('button', { name: 'Add your own question' }).click();
        await settings.editForm.locator("input[aria-label='Question']").fill('Ground Ready on Time');
        await settings.editForm.locator('select').first().selectOption('yesno');
        await settings.editForm.locator('.rep-check', { hasText: 'Required' }).locator('input').check();
        await settings.editForm.getByRole('button', { name: 'Add question' }).click();
      });
      await Then('it is on the form', () => expect(settings.question('Ground Ready on Time')).toHaveCount(1));

      await When('the officer removes the bank question again', () => settings.question('Pitch condition').getByRole('button', { name: 'Remove' }).click());
      await Then('it goes back to the bank', async () => {
        await expect(settings.question('Pitch condition')).toHaveCount(0);
        await expect(settings.bankQuestion('Pitch condition')).toHaveCount(1);
      });

      await When('the officer edits General comments', () => settings.question('General comments').getByRole('button', { name: 'Edit' }).click());
      await Then('it is still asked when play was abandoned', () => expect(settings.editForm.locator('.rep-when input[type=checkbox]').last()).toBeChecked());
      await And('its wording can be changed', async () => {
        await settings.editForm.locator('.rep-when select').first().selectOption({ label: 'Depending on: Any incidents to report?' });
        await settings.editForm.locator('.rep-when-vals input').first().check();
        await settings.editForm.locator('.rep-when select').first().selectOption({ label: 'Always' });
        await settings.editForm.locator("input[aria-label='Question']").fill('Any General comments');
        await settings.editForm.getByRole('button', { name: 'Save question' }).click();
        await expect(settings.question('Any General comments')).toHaveCount(1);
      });

      await When('the officer edits Match result', () => settings.question('Match result').getByRole('button', { name: 'Edit' }).click());
      await Then('each choice says which games it is for', async () => {
        const fmts = await officer.locator('.rep-choice').evaluateAll(rs => rs.map(r => [(r.querySelector('.c-text') as HTMLInputElement).value, (r.querySelector('.c-fmt') as HTMLSelectElement).value]));
        expect(fmts, `choices ${JSON.stringify(fmts.slice(0, 3))}`).toEqual(expect.arrayContaining([['Outright win', 'twoDay'], ['Win', 'oneDay'], ['Draw', '']]));
        await snap(officer, 'the choices of Match result');
        await settings.editForm.getByRole('button', { name: 'Cancel' }).click();
      });

      await When('the officer sets no due date', () => settings.due.selectOption('none'));
      await Then('it is kept', async () => {
        await expect(settings.due).toHaveValue('none');
        await expect.poll(async () => (await api<{ config: { reportForm?: { dueDays?: number | null } } }[]>(officer, 'GET', `associations?select=config&id=eq.${TEST_ORG.id}`)).body?.[0]?.config.reportForm?.dueDays, 'saved, not only on the screen').toBe(null);
        await snap(officer, 'the questions');
      });
    } finally {
      await And('the association\'s settings are put back as they were', restore);
    }
  });

  test('Scenario: after the due date a report is closed, and the officer opens it for the umpire for 24 hours, then closes it again', async ({ testOfficerPage: officer, testUmpirePage: umpire }) => {
    test.setTimeout(300_000);
    const reports = new MatchReportsPage(officer);
    const appointments = new AppointmentsPage(umpire);
    const stats = new StatisticsPage(umpire);
    const form = new ReportFormPage(umpire);
    try {
      await Given('every game is past its due date, and nothing is open for edit', async () => {
        await Promise.all([new AppShell(officer).start(), new AppShell(umpire).start()]);
        await closeAllReopens(officer);
      });

      await When('Test Umpire opens My appointments and Statistics', async () => {
        await appointments.reload();
        await stats.open();
        await stats.openTab('Matches');
      });
      await Then('no card asks for a report, and the Matches tab shows the report as Closed', async () => {
        await expect(umpire.locator('.stats-matches .chip', { hasText: 'Report closed' }).first()).toBeVisible();
        await appointments.reload();
        await expect(ofTestAssociation(umpire)).toHaveCount(0);
        await snap(umpire, 'no report card past the due date');
      });

      await When('the officer opens the report of Test Umpire\'s game that has none', async () => {
        await reports.open();
        await reports.openReport(reports.row(UMP1.name, 'Overdue').first());
      });
      await Then('the officer sees it is closed', () => expect(reports.lock.filter({ hasText: 'Closed' })).toHaveCount(1));

      await When('the officer allows an edit for 24 hours', () => officer.getByRole('button', { name: 'Allow edit for 24 hours' }).click());
      await Then('the pop-up stays open and says Test Umpire can now edit', async () => {
        await expect(reports.note).toContainText('can now edit');
        await expect(reports.pop).toHaveCount(1);
        await expect(officer.locator('.rep-lock.open')).toContainText('Close editing now');
        await snap(officer, 'opened for 24 hours');
      });
      await And('the list behind it has refreshed', async () => {
        await reports.closePop();
        await expect(reports.rows.filter({ hasText: UMP1.name }).filter({ hasText: 'Not submitted' })).toHaveCount(1);
      });

      await Then('Test Umpire\'s card says it is open for edit, and the form says until when', async () => {
        await appointments.reload();
        await expect(umpire.locator('.rep-due .chip', { hasText: 'Open until' })).toHaveCount(1);
        await ofTestAssociation(umpire).locator('a', { hasText: 'Submit match report' }).first().click();
        await form.waitForForm();
        await expect(umpire.locator('.rep-game .chip', { hasText: 'Open for edits until' })).toHaveCount(1);
        await snap(umpire, 'open for edit');
      });

      await When('the officer closes editing early', async () => {
        await reports.open();
        await reports.openReport(reports.row(UMP1.name, 'Not submitted').first());
        await officer.getByRole('button', { name: 'Close editing now' }).click();
      });
      await Then('the pop-up stays open with a confirmation', async () => {
        await expect(reports.note).toContainText('no longer change');
        await expect(reports.pop).toHaveCount(1);
        await expect(reports.lock.filter({ hasText: 'Closed' })).toHaveCount(1);
        await reports.closePop();
      });
      await But('Test Umpire\'s card is gone', async () => {
        await appointments.reload();
        await expect(umpire.locator('.rep-due .chip', { hasText: 'Open until' })).toHaveCount(0);
      });
    } finally {
      await And('nothing is left open for edit', () => closeAllReopens(officer));
    }
  });

  test('Scenario: an umpire sends a match report and the officer sees it', async ({ testOfficerPage: officer, testUmpirePage: umpire }) => {
    test.setTimeout(420_000);
    const reports = new MatchReportsPage(officer);
    const appointments = new AppointmentsPage(umpire);
    const stats = new StatisticsPage(umpire);
    const form = new ReportFormPage(umpire);
    try {
      await Given('the officer has opened Test Umpire\'s report for the One Day game with two umpires', async () => {
        await Promise.all([new AppShell(officer).start(), new AppShell(umpire).start()]);
        await removeReport(officer, GAME, UMP1.pid);   // a run that was cut short can leave its report behind
        await closeAllReopens(officer);
        await reopenReport(officer, GAME, UMP1.pid);
      });

      await When('Test Umpire opens My appointments', () => appointments.reload());
      await Then('it asks for a report, on a card with padding inside it', async () => {
        const due = ofTestAssociation(umpire);
        await expect(due.first()).toBeVisible();
        expect(await due.first().evaluate(e => parseFloat(getComputedStyle(e).paddingLeft))).toBeGreaterThanOrEqual(12);
        await snap(umpire, 'the report card');
      });

      await When('they open the form and send it with nothing filled in', async () => {
        await ofTestAssociation(umpire).locator('a', { hasText: 'Submit match report' }).first().click();
        await form.waitForForm();
        await form.send.click();
      });
      await Then('it lists what is missing', async () => {
        await expect(form.missing).toBeVisible();
        await expect(form.missing).toContainText('Attended the game');
      });
      await And('a one-day game has one innings for each team in the scores', () => expect(form.box('Scores').locator('.rep-innings')).toHaveCount(2));

      await When('they answer a question and press Clear all', async () => {
        await form.option('Attended the game', 'Yes').click();
        await form.clearAll.click();
      });
      await Then('every answer is empty again', () => expect(form.answered).toHaveCount(0));

      await When('they fill the form in', async () => {
        await form.option('Attended the game', 'Yes').click();
        await form.fillTimes();
        await form.option('Play status', 'Played').click();
        expect(await form.fillRuns(), 'one innings for each team').toBe(2);
        await expect(form.box('Match result').locator('.rep-opt', { hasText: /^Win$/ }), 'a one-day game offers a plain Win').toHaveCount(1);
        await expect(form.box('Match result').locator('.rep-opt', { hasText: /^Outright win$/ })).toHaveCount(0);
        await form.option('Match result', 'Draw').click();
        await expect(umpire.locator('.rep-qbox', { hasText: 'Who won' }), 'a draw hides Who won').toHaveCount(0);
        await form.box('Match result').locator('.rep-opt', { hasText: /^Win$/ }).click();
        await form.box('Who won').locator('.rep-opt').first().click();
        await form.option('Any incidents to report?', 'Yes').click();
        await form.box('Any incidents to report?').locator('textarea').fill('Dissent after an lbw decision; spoke to the captain.');
        await snap(umpire, 'the form filled in');
      });
      await And('they send it', async () => {
        // Every time of it is written down, with what is stored in the end, so a send that stalls says how (support/send-watch.ts). Never sent twice here.
        const watch = await watchSend(umpire, '/rest/v1/match_reports');
        await form.send.click();
        const shown = await umpire.locator('.appts-page').waitFor({ timeout: 30_000 }).then(() => watch.at(), () => null);
        const stored = await api<unknown[]>(umpire, 'GET', `match_reports?select=game_id&association_id=eq.${TEST_ORG.id}&game_id=eq.${GAME}&pid=eq.${UMP1.pid}`).then(r => (r.status === 200 ? r.body.length > 0 : null), () => null);
        const story = await watch.tell(stored, shown);
        expect(shown, `the page moved on. ${story}`).not.toBeNull();
      });
      await Then('the card leaves My appointments', () => expect(ofTestAssociation(umpire)).toHaveCount(0));
      await And('the Matches tab on Statistics shows it as Submitted', async () => {
        await stats.open();
        await stats.openTab('Matches');
        await expect(umpire.locator('.stats-matches .chip', { hasText: 'Submitted' }).first()).toBeVisible();
      });

      await When('they edit the report while it is open', async () => {
        await umpire.locator('.stats-matches a', { hasText: 'Edit report' }).first().click();
        await form.waitForForm();
        await expect(form.box('Any incidents').locator('textarea'), 'editing opens the report with its answers').toHaveValue(/^Dissent/);
        await form.box('Any incidents').locator('textarea').fill('Dissent after an lbw decision. Edited later.');
        await form.send.filter({ hasText: 'Save changes' }).click();
        await umpire.locator('.appts-page').waitFor();
      });
      await Then('Back from there does not open the saved report again', async () => {
        await umpire.goBack();
        await umpire.locator('.stats-page').waitFor();
        await expect(umpire.locator('.rep-fill')).toHaveCount(0);
      });

      await Then('the officer sees no progress bar and no CSV button on Match reports', async () => {
        // Not loaded again: the officer has had the app open since before the report was sent. Opened as a person does, pointing at it first,
        // 20 seconds or more after the list was last read, it shows the report within 3 seconds.
        await reports.whenDue();
        expect(await reports.openWith('mouse', reports.rows.filter({ hasText: 'Needs attention' })), 'from opening the page to seeing the report').toBeLessThan(3000);
        await expect(reports.card).toBeVisible();
        await expect(officer.locator('.rep-progress, .pbar')).toHaveCount(0);
        await expect(officer.getByRole('button', { name: 'Download CSV' })).toHaveCount(0);
      });
      await And('the Filter pop-up counts each choice, with one needing attention, and has no All', async () => {
        await reports.openFilter();
        await expect(reports.pill('Needs attention').locator('.rep-pill-n')).toHaveText('1');
        await expect(reports.filter.locator('.rep-pill').filter({ hasText: /^All/ })).toHaveCount(0);
        await snap(officer, 'the Filter pop-up');
        await officer.keyboard.press('Escape');
      });
      await And('the incident marks the report Needs attention, with no timestamp in the list', async () => {
        const row = reports.rows.filter({ hasText: 'Needs attention' });
        await expect(row).toHaveCount(1);
        expect(await row.innerText()).not.toMatch(/\d{1,2}:\d\d\s?(am|pm)/i);
      });
      await And('the list shows the competition and round, with nothing about due dates', async () => {
        const first = await reports.rows.first().innerText();
        expect(first).toMatch(/Round \d/);
        expect(first).toContain('Senior');
        expect(await officer.locator('.rep-list').innerText()).not.toMatch(/Due |No due date|Edit open until/);
      });
      await And('an arrow with no week beyond it is dimmed, and tapping it does nothing', async () => {
        const dim = officer.locator('.rep-arrow.is-off').first();
        await expect(dim).toHaveCount(1);
        const before = await officer.locator('.rep-week-label').innerText();
        await dim.click({ force: true });
        await officer.waitForTimeout(300);
        expect(await officer.locator('.rep-week-label').innerText()).toBe(before);
        await expect(officer.locator('.nudge')).toHaveCount(0);
      });

      await When('the officer taps the report that needs attention', () => reports.openReport(reports.rows.filter({ hasText: 'Needs attention' })));
      await Then('they see the answers as Test Umpire last edited them', async () => {
        await expect(reports.pop).toContainText('Edited later');
        await snap(officer, 'the report');
        await reports.closePop();
      });
      await And('there are no Summary and Detail tabs', () => expect(officer.locator('.rep-toggle')).toHaveCount(0));

      await When('the officer turns on the Detailed view', async () => {
        await reports.detailSwitch.click();
        await reports.table.waitFor();
      });
      await Then('the table has a Round column, the appointment columns and a column for each question', async () => {
        await expect(reports.table.locator('thead')).toContainText('Round');
        const heads = await officer.locator('.rep-table th').allInnerTexts();
        for (const h of ['Umpire', 'Grade', 'Game', 'Venue', 'Player umpire', 'Partner', 'Attended the game', 'Scores']) expect(heads, `columns ${heads}`).toContain(h);
        expect(await reports.tableRows.count(), 'one row for each umpire').toBeGreaterThan(1);
        await expect(reports.table).toContainText('Dissent');
        await expect(officer.locator('.rep-card .rep-dv, .rep-card .btn'), 'the switch sits above the table, not inside its card').toHaveCount(0);
        await snap(officer, 'the Detailed view');
      });
      await And('tapping a row opens that report', async () => {
        await reports.tableRows.first().click();
        await reports.pop.waitFor();
        await expect(reports.pop.locator('.rep-facts')).toHaveCount(1);
        await reports.closePop();
      });

      const overdue = await reports.tableRows.filter({ hasText: 'Overdue' }).count();
      expect(overdue, 'the games with no report are overdue').toBeGreaterThan(0);
      await When('the officer filters to Needs attention', async () => {
        await reports.openFilter();
        await reports.pill('Needs attention').click();
      });
      await Then('one row is left, and the Filter button shows 1', async () => {
        await expect(reports.tableRows).toHaveCount(1);
        await expect(reports.filterCount).toHaveText('1');
      });
      await When('they tick Overdue as well', async () => {
        await reports.pill('Overdue').click();
        await expect(reports.tableRows).toHaveCount(1 + overdue);
      });
      await Then('the Filter button shows 2', () => expect(reports.filterCount).toHaveText('2'));
      await When('they clear the filters', async () => {
        await officer.locator('dialog.rep-filter').getByRole('button', { name: 'Clear all' }).click();
        await officer.locator('dialog.rep-filter').getByRole('button', { name: 'Done' }).click();
      });
      await Then('the Filter button shows none', () => expect(reports.filterCount).toHaveCount(0));
    } finally {
      await And('the report and the open edit are removed again', async () => {
        await removeReport(officer, GAME, UMP1.pid);
        await closeAllReopens(officer);
      });
    }
  });

  test('Scenario: with match reports turned off the reports already sent stay, and umpires are not asked for more', async ({ testOfficerPage: officer, testUmpirePage: umpire }) => {
    test.setTimeout(240_000);
    const settings = new ReportSettingsPage(officer);
    const reports = new MatchReportsPage(officer);
    const appointments = new AppointmentsPage(umpire);
    const restore = await rememberConfig(officer);
    try {
      await Given('the officer and Test Umpire are signed in', () => Promise.all([new AppShell(officer).start(), new AppShell(umpire).start()]));
      await When('the officer turns match reports off in Settings', async () => {
        await settings.open();
        // Wait for the setting to be saved (a fixed pause was sometimes too short on staging).
        const saved = officer.waitForResponse(r => /\/rest\/v1\/rpc\/save_association/.test(r.url()) && r.ok(), { timeout: 30_000 });
        await settings.switch.uncheck();
        await saved;
      });
      await Then('Match reports says they are off, and lists only the reports already sent', async () => {
        await reports.open();
        await expect(reports.offNote).toHaveCount(1);
        await expect(reports.rows.or(reports.tableRows)).toHaveCount(1);
        await snap(officer, 'match reports off');
      });
      await And('there is no Not submitted choice in the Filter', async () => {
        await reports.openFilter();
        await expect(officer.locator('dialog.rep-filter .rep-pill', { hasText: 'Not submitted' })).toHaveCount(0);
        await officer.keyboard.press('Escape');
      });
      await And('Test Umpire is not asked for reports', async () => {
        await appointments.reload();
        await expect(umpire.locator('.rep-due').filter({ hasNotText: ORG_NAME })).toHaveCount(0);
      });
    } finally {
      await And('match reports are put back as they were', restore);
    }
  });
});
