// Match reports: the admin's Reports page (who has sent theirs, a week at a time, as a list or one table), the form's
// questions (picked from the question bank or written by the admin), and the umpire's own report after a game.

import { telemetry } from './telemetry.js';
import { isFullAdmin, can } from './perms.js';
import { keepFresh, freshOnEntry } from './fresh.js';
import { kindOf, plainError } from './errors.js';
import { flatten } from './merge.js';
import { h, setChildren, toast, busy, noteList, ask, todayLocal, nowLocal, popup, markFields, filterPopup, filterButton , pageHead, titleBar, pageBanner, sectionHead, emptyState } from './ui.js';
import { fmtDay, fmtWhen, isReadOnly, gradeShort, compKeyOf, compLabel, COMPS, publishedAllocFor, membershipOf, compareMembers, fullName, gamesOfMember, isGone } from './logic.js';
import {
  QUESTION_BANK, REPORT_TYPES, typeLabel, reportForm, bankQuestion, cleanQuestion, questionProblem, newQuestionId, questionParts, isHidden, shownParts, askedAnswers, conditionOf,
  missingParts, needsAttention, answerLines, weekLabel, addDays, appointedUmpires, weeksToLook, weekWalk, weekOf, inWeek, reportGamesFor, reportOpen, startOfLastDay, isClosed, reopenUntil, deviceZone, SENT_TILE_DAYS, REOPEN_HOURS, nowIn, orgZone,
  detailColumns, lastDayOf, firstDayOf, dueDate, isOverdue, dueText, gameTitle, reportKey, DEFAULT_QUESTIONS, GAME_FORMATS, optionsFor, isTwoDay,
} from './reports.js';

// The Match Reports photo (a ball on a scorebook): on a phone, the crop keeps the ball in view.
const REP_FOCUS = '90% 50%';
// Wide enough for the week picker and every control along the banner's foot.
let WEEK_IN_BANNER = null;                               // made when the page first opens (the tests load this file without a window)
const ui = { week: '', comps: [], rounds: [], statuses: [], mode: 'summary' };
try { Object.assign(ui, JSON.parse(sessionStorage.getItem('tu-reports-ui') || '{}')); } catch { /* fresh */ }
if (!Array.isArray(ui.comps)) ui.comps = []; if (!Array.isArray(ui.statuses)) ui.statuses = []; if (!Array.isArray(ui.rounds)) ui.rounds = [];
delete ui.comp; delete ui.status;
const keepUi = () => { try { sessionStorage.setItem('tu-reports-ui', JSON.stringify(ui)); } catch { /* private mode */ } };

// A window that closes with its cross, a tap outside it or Escape (the page behind does not scroll).
const dates = g => (g.days || []).map(d => fmtDay(d.date)).join(' + ');
const venue = g => g.ground || 'Ground TBC';
// The round's name as the fixtures give it ("Round 5", "Semi Finals"); the round's own title when a game has none.
const roundOf = (g, r) => (g && g.roundName) || (r && r.title) || '';
const statusOf = (rep, g, form, today, reopen = '') => !rep ? (isClosed(g, form, today, reopen) ? 'overdue' : 'due') : needsAttention(rep) ? 'attention' : 'sent';
const STATUS = {
  sent: ['ok', '✓ Submitted'], attention: ['warn', '⚑ Needs attention'], due: ['muted-chip', 'Not submitted'], overdue: ['no', 'Overdue'],
};
const chip = s => h('span', { class: `chip rep-st ${STATUS[s][0]}` }, STATUS[s][1]);

// ======================= the admin's Reports page =======================
// The reads the page makes first. Run ahead of time (see app.js), they are in memory by the click; run by the page
// itself, the reopens read goes alongside the others and not after them. Games and reports are read for the week on screen only: which weeks there
// are to look through comes from the rounds, and an older week is read when it is asked for.
const weekStartOf = org => (Number.isInteger(org && org.weekStart) ? org.weekStart : 1);
const firstReads = async store => {
  const [rounds, umpires, reopens] = await Promise.all([store.listRounds(), store.listUmpires(), store.listReopens().catch(() => [])]);
  return { rounds, umpires, reopens };
};
/** Who was on what in one week: every game with a day in it, and of those the ones that ended in it. moved: the weeks the others ended in. */
async function weekLines(store, rounds, wk, today, weekStart) {
  const all = appointedUmpires({ rounds, gamesByRound: await store.gamesInDays(wk, addDays(wk, 6)), allocOf: publishedAllocFor });
  const lines = all.filter(l => inWeek(l, wk, weekStart));
  return { lines, over: lines.some(l => lastDayOf(l.g) <= today), moved: [...new Set(all.map(l => lastDayOf(l.g)).filter(d => d <= today).map(d => weekOf(d, weekStart)))].filter(w => w !== wk) };
}
export async function warmReports(store) {
  const org = store.org, { rounds } = await firstReads(store);
  if (!reportForm(org).enabled) return;
  const weekStart = weekStartOf(org), today = nowIn(orgZone(org)).date, wk = weeksToLook(rounds, today, weekStart)[0];
  if (wk) await Promise.all([weekLines(store, rounds, wk, today, weekStart), store.listReports(wk, addDays(wk, 6)).catch(() => {})]);
}

export async function viewReports(ctx) {
  const { store, S } = ctx;
  const form = reportForm(store.org);
  const today = nowIn(orgZone(store.org)).date;
  const weekStart = weekStartOf(store.org);
  const off = !form.enabled;                              // off: no new reports are asked for, but the ones sent stay here
  // The photo banner is the page's header. Report Settings opens the questions in Settings (Full Admins, and admins who may handle reports); when reports are off the note below has its own button.
  const mayEdit = !off && can(S, 'reports');
  const offNote = off && h('section', { class: 'card rep-off-note' }, h('div', {}, h('strong', {}, 'Match reports are off'),
    h('p', { class: 'muted small' }, 'Umpires are not being asked for new reports. The reports already sent are below.')),
    h('a', { class: 'btn su-btn su-btn-outline', href: '/settings/match-reports' }, 'Open settings'));

  const { umpires, reopens: firstReopens, rounds: firstRounds } = await firstReads(store);
  let rounds = firstRounds, check = null;
  const asked = new Set();                               // reports whose game was looked for and is still not here
  const cache = new Map();                              // each week's reports, read once while the page is open
  const reportsOf = async wk => {
    if (!cache.has(wk)) {
      try { cache.set(wk, { list: await store.listReports(wk, addDays(wk, 6)), missing: false }); }
      catch (e) { if (/match_reports|does not exist|schema cache/i.test(String(e.detail || e.message))) cache.set(wk, { list: [], missing: true }); else throw e; }
    }
    return cache.get(wk);
  };
  const linesIn = new Map();                             // who was on what, week by week, as they are opened
  const look = async wk => {
    if (!linesIn.has(wk)) { const got = await weekLines(store, rounds, wk, today, weekStart); linesIn.set(wk, got); got.moved.forEach(w => walk.add(w)); }
    return linesIn.get(wk);
  };
  const walk = weekWalk(weeksToLook(rounds, today, weekStart), {
    // Reports off: only the weeks that have a report in them.
    has: async wk => { const { lines, over } = await look(wk); if (!over || !off) return over;
      const sent = new Set((await reportsOf(wk)).list.map(r => reportKey(r.gameId, r.pid))); return lines.some(l => sent.has(reportKey(l.g.id, l.pid))); },
    // The newest may then be long ago, so the database is asked where to look instead of reading every week in between.
    jump: off && (async wk => { const d = await store.getLastReportDay(addDays(wk, 6)).catch(() => null); return d && weekOf(d, weekStart); }),
  });
  if (!await walk.at(ui.week)) ui.week = await walk.newest();
  if (!ui.week) {
    ui.week = '';
    return h('div', { class: 'reports-page su-redesign' }, pageBanner({ title: 'Match reports', photo: 'match-reports', focus: REP_FOCUS }), offNote, emptyState(off ? 'No reports yet' : 'No finished games yet',
      off ? 'Reports that umpires sent will show here, a week at a time.' : 'Reports show here, a week at a time, once a published round has been played.'));
  }
  const uBy = new Map(umpires.map(u => [String(u.pid), u]));
  const root = h('div', { class: 'reports-page su-redesign' });
  // The page's controls sit along the banner's foot (as Allocate's tabs do). The week picker joins them on wide screens
  // and sits under the banner on narrower ones: there is one picker, moved as the window changes size.
  const tools = h('div', { class: 'rep-bar' });
  const banner = pageBanner({ title: 'Match reports', photo: 'match-reports', focus: REP_FOCUS, tabs: tools });
  const weekSlot = h('div', { class: 'rep-week-slot' }), weekRow = h('div', { class: 'rep-week-row' });
  let weekNav = null;
  const placeWeek = () => { if (!weekNav) return; const [to, from] = WEEK_IN_BANNER.matches ? [weekSlot, weekRow] : [weekRow, weekSlot]; setChildren(from); setChildren(to, weekNav); };
  WEEK_IN_BANNER = WEEK_IN_BANNER || matchMedia('(min-width: 1200px)');
  WEEK_IN_BANNER.onchange = placeWeek;
  let reopens = firstReopens;
  const loadReopens = async () => { try { reopens = await store.listReopens(); } catch { reopens = []; } };
  ctx.reportsReload = async () => { cache.clear(); await loadReopens(); return draw(); };
  async function draw() {
    const [{ list: reports, missing: tableMissing }, { lines }] = await Promise.all([reportsOf(ui.week), look(ui.week)]);
    const repOf = new Map(reports.map(r => [reportKey(r.gameId, r.pid), r]));
    const week = lines.map(l => {
      const u = uBy.get(l.pid) || null;
      const rep = repOf.get(reportKey(l.g.id, l.pid)) || null;
      const comp = compKeyOf(l.g);
      const reopen = reopenUntil(reopens, l.g.id, l.pid);
      return { ...l, u, rep, comp, reopen, rnd: roundOf(l.g, l.r), name: (u && (u.name || fullName(u.firstName, u.lastName))) || l.name || 'Unknown umpire', status: statusOf(rep, l.g, form, today, reopen),
        kind: l.player ? 'Player umpire' : u && membershipOf(u) === 'member' ? 'Member' : 'Non-member' };
    }).filter(x => !off || x.rep).sort((a, b) => firstDayOf(a.g).localeCompare(firstDayOf(b.g)) || gradeShort(a.g.grade).localeCompare(gradeShort(b.g.grade), undefined, { numeric: true })
      || gameTitle(a.g).localeCompare(gameTitle(b.g)) || compareMembers(a.u || { name: a.name }, b.u || { name: b.name }));
    const comps = [...new Set(week.map(x => x.comp))].sort((a, b) => COMPS.findIndex(c => c.key === a) - COMPS.findIndex(c => c.key === b));
    // Statuses do not overlap (a report needing attention is not also "Submitted"), so ticking several simply adds them together.
    const statusList = [['sent', 'Submitted'], ['attention', 'Needs attention'], ['due', 'Not submitted'], ['overdue', 'Overdue']].filter(([k]) => !(off && (k === 'due' || k === 'overdue')));
    ui.comps = ui.comps.filter(c => comps.includes(c));
    ui.statuses = ui.statuses.filter(k => statusList.some(([s]) => s === k));
    const rnds = [...new Set(week.map(x => x.rnd).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    ui.rounds = ui.rounds.filter(r => rnds.includes(r));
    const inComps = x => (!ui.comps.length || ui.comps.includes(x.comp)) && (!ui.rounds.length || ui.rounds.includes(x.rnd));
    const inStatuses = x => !ui.statuses.length || ui.statuses.includes(x.status);
    const inComp = week.filter(inComps);
    const shown = inComp.filter(inStatuses);
    const damaged = week.filter(x => x.rep && x.rep.damaged).length;
    keepUi();
    const redraw = () => { keepUi(); root.classList.add('busy'); return draw().then(() => { check.enter(); }).catch(e => toast(e, 'err')).finally(() => root.classList.remove('busy')); };

    const weeks = walk.weeks, i = weeks.indexOf(ui.week);
    const hint = h('span', { class: 'muted small rep-week-hint' }, i === 0 ? 'Latest week' : 'Week');
    const arrow = (label, glyph, to, none) => {
      const b = h('button', { type: 'button', class: 'btn su-btn su-btn-outline rep-arrow' + (to == null ? ' is-off' : ''), 'aria-label': label, 'aria-disabled': to == null ? 'true' : null, title: to == null ? null : label,
        onclick: async () => {
          if (to == null || root.classList.contains('busy')) return;                          // nothing there: no response
          root.classList.add('busy');
          try { const wk = await walk.step(ui.week, to); if (wk) ui.week = wk; } catch (e) { toast(e, 'err'); } finally { root.classList.remove('busy'); }
          redraw();                                          // none after all: the arrow goes off
        } }, glyph);
      return b;
    };
    const nav = weekNav = h('div', { class: 'rep-week' },
      arrow('Earlier week', '\u2039', i < weeks.length - 1 ? 1 : null, 'No earlier weeks with games'),
      h('div', { class: 'rep-week-label' }, hint, h('strong', {}, weekLabel(ui.week))),
      arrow('Later week', '\u203a', i > 0 ? -1 : null, 'No later weeks with games'));
    const detailed = ui.mode === 'detail';
    const toggle = h('label', { class: 'rep-dv' },
      h('input', { type: 'checkbox', role: 'switch', checked: detailed, onchange: e => { ui.mode = e.target.checked ? 'detail' : 'summary'; redraw(); } }),
      h('span', { class: 'rep-dv-track', 'aria-hidden': 'true' }), 'Detailed view');
    const nActive = ui.comps.length + ui.rounds.length + ui.statuses.length;
    const toggleIn = (list, k) => { const at = list.indexOf(k); if (at >= 0) list.splice(at, 1); else list.push(k); };
    const openFilter = () => filterPopup({
      groups: () => [
        comps.length > 1 && { title: 'Competition', items: comps.map(c => ({ label: compLabel(c), n: week.filter(x => x.comp === c && inStatuses(x) && (!ui.rounds.length || ui.rounds.includes(x.rnd))).length, on: ui.comps.includes(c), toggle: () => toggleIn(ui.comps, c) })) },
        rnds.length > 1 && { title: 'Round', items: rnds.map(r => ({ label: r, n: week.filter(x => x.rnd === r && inStatuses(x) && (!ui.comps.length || ui.comps.includes(x.comp))).length, on: ui.rounds.includes(r), toggle: () => toggleIn(ui.rounds, r) })) },
        { title: 'Status', items: statusList.map(([k, t]) => ({ label: t, n: week.filter(x => x.status === k && inComps(x)).length, on: ui.statuses.includes(k), toggle: () => toggleIn(ui.statuses, k) })) }],
      onChange: redraw, onClear: () => { ui.comps = []; ui.rounds = []; ui.statuses = []; } });
    const filterBtn = filterButton(nActive, openFilter);

    const missingEmails = off ? [] : [...new Set(inComp.filter(x => !x.rep && x.u && x.u.email && !isGone(x.u)).map(x => x.u.email))];
    const mailHref = `mailto:?bcc=${encodeURIComponent(missingEmails.join(','))}&subject=${encodeURIComponent('Match report reminder')}&body=${encodeURIComponent('Hi,\n\nPlease fill in your match report in Square Ump (My Appointments).\n\nThanks')}`;
    const mayMail = isFullAdmin(ctx.S) && missingEmails.length > 0, mailLabel = `Email ${missingEmails.length} not submitted`;
    const noteMail = () => noteList(store, 'reports', `week of ${ui.week}`, missingEmails.length, 'email');
    const mailBtn = mayMail && h('a', { class: 'btn su-btn su-btn-outline rep-wide-only', href: mailHref, onclick: noteMail }, mailLabel);
    const settingsBtn = mayEdit && h('a', { class: 'btn su-btn su-btn-outline rep-wide-only', href: '/settings/match-reports' }, 'Report settings');
    // Phones: Email and Report Settings fold into one More button.
    const moreBtn = (mayMail || mayEdit) && h('button', { type: 'button', class: 'btn su-btn su-btn-outline tools-more rep-narrow-only', 'aria-label': 'More actions', onclick: () => {
      const p = popup('tools-menu', 'More', h('div', { class: 'menu-list' },
        mayMail && h('a', { class: 'menu-item', href: mailHref, onclick: () => { noteMail(); p.close(); } }, mailLabel),
        mayEdit && h('a', { class: 'menu-item', href: '/settings/match-reports', onclick: () => p.close() }, 'Report settings')));
    } }, '\u22ef');
    const cols = detailColumns(form, reports);

    const body = !shown.length ? h('p', { class: 'muted rep-none' }, 'Nothing to show for this filter.')
      : detailed ? detailTable(shown, cols, x => showReport(ctx, x, form, today)) : summaryList(ctx, shown, form, today);
    setChildren(tools, weekSlot, h('span', { class: 'tools-gap' }), toggle, filterBtn, mailBtn, settingsBtn, moreBtn);
    placeWeek();
    // The banner stays put between weeks (no photo reload); only what changes is drawn again.
    if (!root.firstChild) setChildren(root, banner, offNote, h('div', { class: 'rep-notice' }), weekRow, h('div', { class: 'card rep-card' }));
    setChildren(root.querySelector('.rep-notice'), tableMissing && h('p', { class: 'notice warn' }, 'The reports table is not set up in the database yet (migration 0011), so no reports can be sent or shown. Until then this shows who was appointed.'),
      damaged > 0 && h('p', { class: 'notice warn' }, `${damaged} ${damaged === 1 ? 'report has parts' : 'reports have parts'} that couldn't be shown.`));
    const cardEl = root.querySelector('.rep-card');
    cardEl.classList.toggle('wide', detailed);
    setChildren(cardEl, body);
  }
  await draw();
  // Shown at once from memory, and checked each time the page is opened or come back to (js/fresh.js).
  check = keepFresh({ root, store, reads: () => [['listReports', ui.week, addDays(ui.week, 6)], ['listReopens']], sign: a => JSON.stringify(a),
    seen: () => JSON.stringify([cache.has(ui.week) ? cache.get(ui.week).list : [], reopens]),
    update: async ([list, open]) => {
      cache.set(ui.week, { list, missing: false }); reopens = open;
      // A report for a game this page does not know (a round published since): who is on what is read again too.
      const { lines } = await look(ui.week);
      if (list.some(r => !lines.some(l => reportKey(l.g.id, l.pid) === reportKey(r.gameId, r.pid)) && !asked.has(reportKey(r.gameId, r.pid)))) {
        list.forEach(r => asked.add(reportKey(r.gameId, r.pid)));
        await Promise.all([store.refetch('listRounds'), store.refetch('gamesInDays', ui.week, addDays(ui.week, 6))]);
        rounds = await store.listRounds(); linesIn.clear(); weeksToLook(rounds, today, weekStart).forEach(w => walk.add(w));
      }
      await draw();
    } });
  return freshOnEntry(root, check);
}

function summaryList(ctx, rows, form, today) {
  return h('ul', { class: 'plain rep-list' }, rows.map(x => h('li', {},
    h('button', { type: 'button', class: 'rep-row', 'data-k': reportKey(x.g.id, x.pid), onclick: () => showReport(ctx, x, form, today) },
      h('span', { class: 'rep-who' }, h('strong', {}, x.name),
        h('span', { class: 'muted small' }, [`${gradeShort(x.g.grade)} · ${gameTitle(x.g)}`, compLabel(x.comp), x.rnd, x.player && 'Player umpire'].filter(Boolean).join(' · '))),
      h('span', { class: 'rep-state' }, chip(x.status))))));
}

function showReport(ctx, x, form, today) {
  const { store, S } = ctx;
  const box = h('div', {});
  let note = '';                                           // feedback after opening or closing editing: it stays until the admin closes the pop-up
  // After the due date a report is closed. An admin can open one report again for 24 hours (to correct a mistake), or close it early.
  const change = async (fn, msg) => {
    await fn();
    x.reopen = reopenUntil(await store.listReopens().catch(() => []), x.g.id, x.pid);
    x.status = statusOf(x.rep, x.g, form, today, x.reopen);
    note = typeof msg === 'function' ? msg() : msg;
    fill();
    if (ctx.reportsReload) ctx.reportsReload();             // the list behind refreshes; this pop-up stays put
  };
  const fill = () => {
    const qs = x.rep ? (x.rep.questions && x.rep.questions.length ? x.rep.questions : form.questions) : [];
    const facts = h('dl', { class: 'rep-facts' },
      [['Game', `${gradeShort(x.g.grade)} · ${gameTitle(x.g)}`], ['Competition', compLabel(x.comp)], ...(x.rnd ? [['Round', x.rnd]] : []), ['Date', dates(x.g)], ['Venue', venue(x.g)], ['Umpire', `${x.name} · ${x.kind}`],
        ['Partner', x.partners.join(', ') || '—']].map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
    const answers = x.rep
      ? h('dl', { class: 'rep-answers' }, qs.filter(q => !isHidden(q, x.rep.answers, qs, x.g)).map(q => {
        const ls = answerLines(q, x.rep.answers, x.g);
        return [h('dt', {}, q.label), h('dd', {}, ls.length ? ls.map(t => h('div', {}, t)) : h('span', { class: 'muted' }, '—'))];
      }))
      : h('p', { class: 'muted' }, isClosed(x.g, form, today, x.reopen) ? `Not submitted. It was due ${fmtDay(dueDate(x.g, form))} and is now closed.` : dueDate(x.g, form) ? `Not submitted yet. Due ${fmtDay(dueDate(x.g, form))}.` : 'Not submitted yet.');
    const lockBox = !form.enabled ? null : x.reopen
      ? h('div', { class: 'rep-lock open' }, h('span', {}, h('strong', {}, 'Open for edits'), h('span', { class: 'muted small' }, ` until ${fmtWhen(x.reopen)}`)),
        (b => { b.onclick = busy(b, () => change(() => store.closeReport(x.g.id, x.pid), () => `Editing closed. ${x.name} can no longer change this report.`)); return b; })(h('button', { type: 'button', class: 'btn small' }, 'Close editing now')))
      : isClosed(x.g, form, today)
        ? h('div', { class: 'rep-lock' }, h('span', {}, h('strong', {}, 'Closed'), h('span', { class: 'muted small' }, ` since ${fmtDay(dueDate(x.g, form))}. ${x.name} cannot change it.`)),
          (b => { b.onclick = busy(b, () => change(() => store.reopenReport(x.g.id, x.pid, new Date(Date.now() + REOPEN_HOURS * 3600e3).toISOString(), S.user.email), () => `${x.name} can now edit this report until ${fmtWhen(x.reopen)}.`)); return b; })(h('button', { type: 'button', class: 'btn small primary' }, 'Allow edit for 24 hours')))
        : null;
    setChildren(box, chip(x.status), facts, answers,
      lockBox,
      note && h('p', { class: 'rep-note', role: 'status' }, '\u2713 ', note),
      x.rep && h('p', { class: 'muted small' }, `Sent ${fmtWhen(x.rep.submittedAt)}${x.rep.updatedAt && x.rep.updatedAt !== x.rep.submittedAt ? ` · changed ${fmtWhen(x.rep.updatedAt)}` : ''}`),
      x.rep && isFullAdmin(ctx.S) && h('div', { class: 'modal-actions' }, (() => {
        const b = h('button', { type: 'button', class: 'btn danger' }, 'Remove report');
        b.onclick = () => removeReport(ctx, x, () => pop.close());
        return b;
      })()));
  };
  const pop = popup('rep-view', x.name, box);
  fill();
}

// Removing a report, with the reason: kept with a copy of the report in the change history.
function removeReport(ctx, x, done) {
  const why = h('textarea', { rows: 3, required: true, minlength: 3, maxlength: 500 });
  const go = h('button', { type: 'submit', class: 'btn danger' }, 'Remove report');
  const pop = popup('rep-edit', `Remove ${x.name}'s report?`, h('form', { class: 'rep-edit-form', onsubmit: busy(go, async e => {
    e.preventDefault();
    try { await ctx.store.deleteReport(x.g.id, x.pid, why.value.trim()); }
    catch (err) { console.error(err); toast(err, 'err'); return; }
    pop.close(); done(); toast('Report removed', 'ok'); if (ctx.reportsReload) await ctx.reportsReload();
  }) },
    h('p', {}, 'They can fill it in again from My appointments.'),
    h('label', {}, 'Reason', why),
    h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => pop.close() }, 'Cancel'), go)));
}

const APPT_COLS = ['Umpire', 'Report', 'Competition', 'Round', 'Grade', 'Game', 'Date', 'Venue', 'Player umpire', 'Partner'];
function detailTable(rows, cols, open) {
  return h('div', { class: 'rep-scroll' }, h('table', { class: 'rep-table' },
    h('thead', {}, h('tr', {}, APPT_COLS.map((c, i) => h('th', { class: i === 0 ? 'stick' : '' }, c)), cols.map(q => h('th', { class: 'ans' }, q.label)))),
    h('tbody', {}, rows.map(x => h('tr', { class: (x.rep ? '' : 'not-sent') + ' rep-tap', tabindex: '0', role: 'button', 'aria-label': `Open ${x.name}'s report`,
      onclick: () => open(x), onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(x); } } },
      h('td', { class: 'stick' }, h('strong', {}, x.name), h('div', { class: 'muted small' }, x.kind)),
      h('td', {}, chip(x.status), x.rep && h('div', { class: 'muted small' }, fmtWhen(x.rep.updatedAt || x.rep.submittedAt))),
      h('td', {}, compLabel(x.comp)), h('td', { class: 'nowrap' }, x.rnd || '\u2014'), h('td', { class: 'nowrap' }, gradeShort(x.g.grade)), h('td', { class: 'wide' }, gameTitle(x.g)), h('td', { class: 'nowrap' }, (x.g.days || []).map(d => h('div', {}, fmtDay(d.date)))),
      h('td', {}, venue(x.g)), h('td', {}, x.player ? 'Yes' : 'No'), h('td', { class: 'nowrap' }, x.partners.join(', ') || '—'),
      cols.map(q => {
        if (!x.rep) return h('td', { class: 'ans muted' }, '—');
        const qs = x.rep.questions || cols;
        if (!qs.some(y => y.id === q.id) && !(q.id in (x.rep.answers || {}))) return h('td', { class: 'ans muted' }, '—');
        const ls = isHidden(q, x.rep.answers, qs, x.g) ? [] : answerLines(q, x.rep.answers, x.g);
        return h('td', { class: 'ans' + (q.type === 'longtext' || q.detail ? ' long' : '') + (q.type === 'yesno' && q.detail && ls[0] === 'Yes' ? ' flag' : '') }, ls.length ? ls.map(t => h('div', {}, t)) : h('span', { class: 'muted' }, '—'));
      }))))));
}
// ======================= the questions (admin) =======================
const qSub = q => [typeLabel(q.type) === q.label ? '' : typeLabel(q.type), q.perDay && 'Each Day', q.perTeam && 'Each team', q.required && 'Required', q.type === 'choice' && `${(q.options || []).length} choices`, q.type === 'choice' && Object.keys(q.optionFormats || {}).length > 0 && 'Some depend on the game', q.type === 'yesno' && q.detail && 'Asks for details on yes', conditionOf(q) && 'Depends on an answer', q.noPlay && !['attended', 'playStatus'].includes(q.bank) && 'Asked when abandoned']
  .filter(Boolean).join(' · ');
// The questions on a form, numbered, each with up, down, Edit and Remove. Shared with the membership form (views-join-form.js).
// sub: the line under a question; own: whether the association wrote it.
const questionText = (q, { sub, own }) => h('div', { class: 'rep-q-text' }, h('strong', {}, q.label), h('span', { class: 'muted small' }, sub(q)), own && own(q) ? h('span', { class: 'chip new' }, 'Your own') : null);
export const formQuestions = (qs, o) => h('ol', { class: 'plain rep-qs' }, qs.map((q, i) => h('li', { class: 'rep-q' },
  h('span', { class: 'rep-q-n' }, String(i + 1)),
  questionText(q, o),
  h('div', { class: 'rep-q-tools' },
    h('button', { type: 'button', class: 'btn small icon', 'aria-label': `Move ${q.label} up`, disabled: i === 0, onclick: () => o.move(i, -1) }, '↑'),
    h('button', { type: 'button', class: 'btn small icon', 'aria-label': `Move ${q.label} down`, disabled: i === qs.length - 1, onclick: () => o.move(i, 1) }, '↓'),
    o.fixed && o.fixed(q) ? h('span', { class: 'muted small' }, 'Always required') : [
      h('button', { type: 'button', class: 'btn small', onclick: () => o.edit(q) }, 'Edit'),
      h('button', { type: 'button', class: 'btn small danger', onclick: () => o.remove(q) }, 'Remove')]))));
// The question bank: what can be added. drop: deletes one of the association's own for good.
export const bankQuestions = (qs, o) => h('ul', { class: 'plain rep-qs bank' }, qs.map(q => h('li', { class: 'rep-q' },
  questionText(q, o),
  h('div', { class: 'rep-q-tools' }, o.drop && o.own(q) && h('button', { type: 'button', class: 'btn small danger', onclick: () => o.drop(q) }, 'Delete'),
    h('button', { type: 'button', class: 'btn small', onclick: () => o.add(q) }, 'Add')))));

export async function viewReportForm(ctx, { embedded = false } = {}) {
  const { store } = ctx;
  let form = reportForm(store.org);
  const root = h('div', { class: 'reports-page rep-form-page' });
  const save = async (next, msg = 'Saved') => {
    const prev = form;
    form = next;
    draw();
    const kept = f => ({ enabled: f.enabled, dueDays: f.dueDays, questions: f.questions.map(cleanQuestion) });
    try {
      await store.saveOrg({ reportForm: kept(form),
        ...(store.org.timezone ? {} : { timezone: deviceZone() || orgZone(store.org) }) },          // the time zone is kept once match reports are set up (Settings > Association changes it)
      { reportForm: kept(prev) });
      toast(msg, 'ok');
    } catch (e) { form = prev; draw(); toast(e, 'err'); }
  };
  const setQs = (qs, msg) => save({ ...form, questions: qs }, msg);
  function draw() {
    const qs = form.questions;
    const unused = QUESTION_BANK.filter(b => !qs.some(q => q.bank === b.id));
    const move = (i, d) => { const n = [...qs]; [n[i], n[i + d]] = [n[i + d], n[i]]; setQs(n, 'Order saved'); };
    const enabled = h('input', { type: 'checkbox', checked: form.enabled, onchange: e => save({ ...form, enabled: e.target.checked }, e.target.checked ? 'Match reports are on' : 'Match reports are off') });
    const due = h('select', { 'aria-label': 'Reports due', onchange: e => save({ ...form, dueDays: e.target.value === 'none' ? null : Number(e.target.value) }) },
      [0, 1, 2, 3, 5, 7, null].map(n => h('option', { value: n == null ? 'none' : String(n), selected: n === form.dueDays }, dueText({ dueDays: n }))));
    setChildren(root,
      !embedded && pageHead({ back: { href: '/reports', label: 'Match reports' }, title: 'Report questions' }),
      h('section', { class: 'card rep-settings' },
        h('label', { class: 'rep-switch' }, enabled, h('span', {}, h('strong', {}, 'Ask umpires for match reports'), h('span', { class: 'muted small' }, 'Every umpire on a published game, once it is over'))),
        h('label', { class: 'rep-due-set' }, h('span', {}, 'Due'), due),
        h('p', { class: 'muted small rep-due-help' }, 'Umpires can send or change a report until the due date, then it locks. From the Reports page you can open one report again for 24 hours.'),
        h('div', { class: 'rep-preview-btns' }, h('span', { class: 'small muted' }, 'Preview as an umpire'),
          h('a', { class: 'btn small', href: '/settings/match-reports/preview/1' }, 'One-day game'), h('a', { class: 'btn small', href: '/settings/match-reports/preview/2' }, 'Two-day game'))),
      h('section', { class: 'card' },
        h('div', { class: 'row-between' }, h('h2', {}, `Questions on the Form · ${qs.length}`),
          h('button', { class: 'btn primary', type: 'button', onclick: () => editQuestion(null) }, 'Add your own question')),
        qs.length ? formQuestions(qs, { sub: qSub, own: q => !q.bank, move, edit: editQuestion, remove: async q => {
          if (!await ask(`Remove "${q.label}" from the form?${q.bank ? '\n\nIt stays in the question bank, so you can add it back.' : ''}`, { ok: 'Remove', danger: true })) return;
          setQs(qs.filter(x => x.id !== q.id), 'Question removed');
        } }) : h('p', { class: 'muted' }, 'No questions yet. Add some from the question bank below, or write your own.')),
      h('section', { class: 'card' },
        h('h2', {}, 'Question bank'),
        h('p', { class: 'muted small' }, 'Ready-made questions. Add one and it goes to the end of the form; you can edit it there.'),
        unused.length ? bankQuestions(unused, { sub: qSub, add: b => setQs([...qs, bankQuestion(b.id)], `Added "${b.label}"`) }) :
          h('p', { class: 'muted' }, 'Every question in the bank is on the form.'),
        qs.length === 0 && h('button', { class: 'btn', type: 'button', onclick: () => setQs(DEFAULT_QUESTIONS(), 'Questions added') }, 'Use the standard questions')));
  }

  function editQuestion(orig) {
    const q = orig ? structuredClone(orig) : { id: newQuestionId(form.questions.map(x => x.id)), label: '', type: 'text' };
    const fromBank = !!q.bank;
    const label = h('input', { type: 'text', value: q.label, required: true, maxlength: 80, 'aria-label': 'Question' });
    const help = h('input', { type: 'text', value: q.help || '', maxlength: 140 });
    const type = h('select', { disabled: fromBank }, REPORT_TYPES.map(([k, t]) => h('option', { value: k, selected: k === q.type }, t)));
    // Choices: one row each, with the games it is offered for (Outright win: two-day games only).
    const choiceRows = h('div', { class: 'rep-choices' });
    const choiceRow = (text = '', fmt = '') => {
      const row = h('div', { class: 'rep-choice' },
        h('input', { type: 'text', value: text, maxlength: 60, 'aria-label': 'Choice', class: 'c-text' }),
        h('select', { 'aria-label': 'Offered for', class: 'c-fmt' }, GAME_FORMATS.map(([k, t]) => h('option', { value: k, selected: k === fmt }, t))),
        h('button', { type: 'button', class: 'btn small icon danger', 'aria-label': 'Remove this choice', onclick: () => row.remove() }, '\u00d7'));
      return row;
    };
    for (const o of (q.options || [])) choiceRows.append(choiceRow(o, (q.optionFormats || {})[o] || ''));
    if (!(q.options || []).length) choiceRows.append(choiceRow(), choiceRow());
    const addChoice = h('button', { type: 'button', class: 'btn small', onclick: () => { const r = choiceRow(); choiceRows.append(r); r.querySelector('input').focus(); } }, 'Add a choice');
    const readChoices = () => [...choiceRows.querySelectorAll('.rep-choice')].map(r => [r.querySelector('.c-text').value.trim(), r.querySelector('.c-fmt').value]).filter(([t]) => t);
    const detail = h('input', { type: 'text', value: q.detail || '', maxlength: 80 });
    const req = h('input', { type: 'checkbox', checked: !!q.required });
    const perDay = h('input', { type: 'checkbox', checked: !!q.perDay });
    const perTeam = h('input', { type: 'checkbox', checked: !!q.perTeam });
    const choiceBox = h('div', { class: 'rep-choice-box' }, h('span', { class: 'rep-lab' }, 'Choices'), h('span', { class: 'muted small' }, 'Pick which games each choice is offered for: all games, two-day games only, or one-day games only.'), choiceRows, h('div', {}, addChoice));
    const detailBox = h('label', {}, 'When the answer is Yes, also ask', detail);
    const teamBox = h('label', { class: 'rep-check' }, perTeam, h('span', {}, 'Ask for each team'));
    // When it is asked: always, or only when an earlier question has (or has not) a given answer.
    const builtIn = ['attended', 'playStatus'].includes(q.bank);
    const at = orig ? form.questions.findIndex(x => x.id === q.id) : form.questions.length;
    const sources = form.questions.slice(0, at).filter(x => ['yesno', 'choice', 'team'].includes(x.type));
    const cond = conditionOf(q) || {};
    const condSrc = sources.find(x => x.id === cond.q || x.bank === cond.q);
    const whenQ = h('select', { 'aria-label': 'Asked when' }, h('option', { value: '' }, 'Always'), sources.map(x => h('option', { value: x.id, selected: condSrc && condSrc.id === x.id }, `Depending on: ${x.label}`)));
    const whenNot = h('select', { 'aria-label': 'Is or is not' }, h('option', { value: '' , selected: !cond.not }, 'Asked when the answer is'), h('option', { value: 'not', selected: !!cond.not }, 'Not asked when the answer is'));
    const whenVals = h('div', { class: 'rep-when-vals' });
    const valuesOf = x => x.type === 'yesno' ? [['yes', 'Yes'], ['no', 'No']] : x.type === 'team' ? [['home', 'Home team'], ['away', 'Away team']] : (x.options || []).map(o => [o, o]);
    const drawVals = (keep = []) => {
      const x = sources.find(y => y.id === whenQ.value);
      whenNot.hidden = !x;
      setChildren(whenVals, x ? valuesOf(x).map(([v, t]) => h('label', { class: 'rep-check' }, h('input', { type: 'checkbox', value: v, checked: keep.includes(v) }), h('span', {}, t))) : []);
    };
    whenQ.onchange = () => drawVals([]);
    drawVals(condSrc ? cond.values || [] : []);
    const noPlay = h('input', { type: 'checkbox', checked: !!q.noPlay });
    const whenBox = builtIn ? h('p', { class: 'muted small rep-when' }, 'Attended and Play Status decide which other questions are asked: an umpire who was not there, or a day with no play, skips that day\'s questions. A Play Status choice such as No Play, Washed out or Abandoned, no play counts as no play.')
      : h('div', { class: 'rep-when' }, h('span', { class: 'rep-lab' }, 'When it is asked'),
        h('span', { class: 'muted small' }, 'Not asked for a day the umpire wasn\'t there. Not asked for a day with no play unless ticked below.'),
        sources.length ? whenQ : null, whenNot, whenVals,
        h('label', { class: 'rep-check' }, noPlay, h('span', {}, 'Still ask when play was abandoned')));
    const err = h('p', { class: 'form-err', role: 'alert', hidden: true });
    const sync = () => {
      choiceBox.hidden = type.value !== 'choice'; [...choiceRows.querySelectorAll('.c-text')].slice(0, 2).forEach(i => { i.required = !choiceBox.hidden; });       // two are needed, marked together with an empty question detailBox.hidden = type.value !== 'yesno'; teamBox.hidden = type.value === 'team';
      if (perDay.checked) perTeam.checked = false;
    };
    perDay.onchange = () => { if (perDay.checked) perTeam.checked = false; };
    perTeam.onchange = () => { if (perTeam.checked) perDay.checked = false; };
    type.onchange = sync; sync();
    const btn = h('button', { class: 'btn primary', type: 'submit' }, orig ? 'Save question' : 'Add question');
    const pop = popup('rep-edit', orig ? 'Edit question' : 'Add your own question',
      h('form', { class: 'rep-edit-form', onsubmit: e => {
        e.preventDefault();
        const ch = readChoices();
        const next = { ...q, label: label.value, help: help.value, type: type.value, options: ch.map(c => c[0]), optionFormats: Object.fromEntries(ch.filter(c => c[1])), detail: detail.value,
          required: req.checked, perDay: perDay.checked, perTeam: perTeam.checked && type.value !== 'team' };
        delete next.hideWhen; delete next.when;
        if (!builtIn) {
          next.noPlay = noPlay.checked;
          const vals = [...whenVals.querySelectorAll('input:checked')].map(i => i.value);
          if (whenQ.value && !vals.length) { err.textContent = 'Tick at least one answer it depends on, or choose Always.'; err.hidden = false; return; }
          if (whenQ.value) next.when = { q: whenQ.value, values: vals, not: whenNot.value === 'not' };
        }
        const problem = questionProblem(next, form.questions);
        if (problem) { err.textContent = problem; err.hidden = false; if (type.value === 'choice' && ch.length < 2) markFields([...choiceRows.querySelectorAll('.c-text')].filter(i => !i.value.trim()).map(i => [i, ''])); return; }
        const clean = cleanQuestion(next);
        pop.close();
        setQs(orig ? form.questions.map(x => (x.id === q.id ? clean : x)) : [...form.questions, clean], orig ? 'Question saved' : 'Question added');
      } },
        h('label', {}, 'Question', label),
        h('label', {}, 'Help Text (optional)', help),
        h('label', {}, 'Answer type', type, fromBank && h('span', { class: 'muted small' }, 'Fixed for a question from the bank.')),
        choiceBox, detailBox,
        h('div', { class: 'rep-checks' },
          h('label', { class: 'rep-check' }, req, h('span', {}, 'Required')),
          h('label', { class: 'rep-check' }, perDay, h('span', {}, 'Ask for each day', h('span', { class: 'muted small' }, ' (two-day games)'))),
          teamBox),
        whenBox,
        err,
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => pop.close() }, 'Cancel'), btn)));
    label.focus();
  }
  draw();
  return root;
}

// ======================= the umpire's side =======================
/** All the associations of one page get the same few seconds: one that is slow, or does not answer, does not keep the others from showing. missed: the
 *  ids of those left out, for the page to say so (missedNote). An answer that comes later is kept in memory, so trying again shows it at once. */
export function patience(ms = 8000) {
  const missed = new Set(), over = new Promise(r => { const t = setTimeout(r, ms); if (t && t.unref) t.unref(); });
  return { missed, read: (id, p) => Promise.race([p, over.then(() => { throw Object.assign(new Error('No answer yet'), { kind: 'network' }); })]).catch(e => { missed.add(id); throw e; }) };
}
export const missedNote = (ctx, missed) => missed.size > 0 && h('p', { class: 'notice warn missed-orgs', role: 'alert' },
  `Could not load everything from ${((ctx.S && ctx.S.myOrgs) || []).filter(o => missed.has(o.id)).map(o => o.name).join(' and ') || 'your associations'}. Something may be missing here. `, h('button', { class: 'link', type: 'button', onclick: () => ctx.again() }, 'Try again'));
// Every association this person umpires in, read as them: the open one, then any others they are a member of.
// each: what to do with one as soon as it is there, so that none waits for another.
export async function readers(ctx, wait = patience(), each = null) {
  const { store, S } = ctx;
  const out = [], doing = [], add = x => { out.push(x); if (each) doing.push(each(x)); return x; };
  if (S.umpire && store.org && membershipOf(S.umpire) === 'member') add({ id: store.org.id, sv: store, org: store.org, pid: S.umpire.pid });
  try {
    const others = (store.listStandings && store.memberView ? await store.listStandings(S.user.email) : [])
      .filter(st => st.u && membershipOf(st.u) === 'member' && !out.some(x => x.id === st.orgId));
    await Promise.all(others.map(async st => {
      const sv = store.memberView(st.orgId);
      try { const o = sv.getOrg ? await wait.read(st.orgId, sv.getOrg()) : null; if (o) add({ id: st.orgId, sv, org: o, pid: st.u.pid }); } catch (e) { console.warn('association', st.orgId, e); }
    }));
  } catch (e) { console.warn('reports: other associations', e); }
  await Promise.all(doing);
  return out;
}
async function gamesOf(sv, pid) {
  const rounds = (await sv.listRounds()).filter(r => r.published);
  // Only the games this person is appointed to (not the whole season's), each round's list by its id.
  const all = rounds.length ? await gamesOfMember(sv, pid, rounds) : new Map();
  return { rounds, by: new Map(rounds.map(r => [r.id, all.get(r.id) || []])) };
}

// Did a report whose sending got no answer arrive after all? Yes only when the one stored has these very answers.
export async function arrived(sv, report, kind) {
  if (kind !== 'unknown' && kind !== 'network') return false;
  const flat = a => JSON.stringify(Object.entries(flatten(a)).sort(([x], [y]) => (x < y ? -1 : 1)));
  try { const now = (await sv.listMyReports(report.email)).find(r => r.gameId === report.gameId && String(r.pid) === String(report.pid)); return !!now && flat(now.answers) === flat(report.answers); }
  catch { return false; }
}

// My Appointments: the reports that want attention (not sent yet and still open, opened again by an admin, or sent in the last
// few days) as cards at the top. Every other game is on the Matches tab of Statistics, with its report status.
// started: an optional Set, filled with "association|game" for every game of theirs whose report has opened (sent or not), so the
// list of games to come can leave those out: a game is in one place or the other.
export async function reportsDueSection(ctx, started, wait = patience()) {
  const { S } = ctx;
  const cards = [];
  await readers(ctx, wait, async x => {                                  // each association at the same time
    try {
      const { date: today, time: now } = nowIn(orgZone(x.org));         // each association's own clock
      const form = reportForm(x.org);
      if (!form.enabled || !x.sv.listMyReports) return;
      const [{ rounds, by }, mySent] = await wait.read(x.id, Promise.all([gamesOf(x.sv, x.pid), x.sv.listMyReports(S.user.email)]));
      const mine = reportGamesFor(appointedUmpires({ rounds, gamesByRound: by, allocOf: publishedAllocFor }), x.pid, today, { now });
      if (started) for (const l of mine) started.add(`${x.id}|${l.g.id}`);
      if (!mine.length) return;
      const sent = new Map(mySent.map(r => [r.gameId, r]));
      let reopens = [];
      if (x.sv.listMyReopens) { try { reopens = await x.sv.listMyReopens(); } catch { /* table not there yet */ } }
      for (const l of mine) {
        const rep = sent.get(l.g.id);
        const ru = reopenUntil(reopens, l.g.id, x.pid);
        const closed = isClosed(l.g, form, today, ru);
        if (rep) continue;                          // sent: the card goes; a report is edited from Past Allocations
        if (!ru && closed) continue;
        cards.push(h('li', { class: 'rep-due' + (rep ? ' sent' : ''), 'data-sort': lastDayOf(l.g) },
          h('div', { class: 'row-between' }, h('span', { class: 'muted small' }, `${dates(l.g)} · ${gradeShort(l.g.grade)}${roundOf(l.g, l.r) ? ' · ' + roundOf(l.g, l.r) : ''}${x.id !== (ctx.store.org && ctx.store.org.id) ? ' · ' + x.org.name : ''}`),
            ru ? h('span', { class: 'chip warn' }, `Open until ${fmtWhen(ru)}`) : rep ? h('span', { class: 'chip ok' }, '✓ Submitted') : h('span', { class: 'chip warn' }, dueDate(l.g, form) ? `Due ${fmtDay(dueDate(l.g, form))}` : 'Report due')),
          h('strong', { class: 'rep-due-title' }, gameTitle(l.g)),
          h('span', { class: 'muted small' }, venue(l.g), l.partners.length ? ` · With ${l.partners.join(', ')}` : ''),
          h('a', { class: 'btn ' + (rep ? '' : 'primary') + ' rep-due-go', href: `/report/${encodeURIComponent(x.id)}/${encodeURIComponent(l.r.id)}/${encodeURIComponent(l.g.id)}` },
            rep ? (closed ? 'View my report' : 'Edit my report') : 'Submit match report')));
      }
    } catch (e) { console.warn('reports due', x.id, e); }
  });
  if (!cards.length) return null;
  cards.sort((a, b) => (a.classList.contains('sent') - b.classList.contains('sent')) || b.dataset.sort.localeCompare(a.dataset.sort));
  return h('section', { class: 'rep-due-sec' }, sectionHead('Match reports'), h('ul', { class: 'plain rep-due-list' }, cards));
}

// The Matches tab of Statistics: where the match report for each game stands, with a way to fill it in, change it or read it.
// Load once for an association (the person's own reports and any reopenings), then ask for each game.
export async function loadReportStates(sv, org, email, pid) {
  const form = reportForm(org);
  if (!form.enabled || !sv.listMyReports) return null;
  const [sent, reopens] = await Promise.all([sv.listMyReports(email).catch(() => null), sv.listMyReopens ? sv.listMyReopens().catch(() => []) : []]);      // reopens: the table may not be there yet
  if (!sent) return null;
  return { form, pid, orgId: org.id, zone: orgZone(org), sent: new Map(sent.map(r => [r.gameId, r])), reopens, readOnly: isReadOnly(org) };
}
export function reportBadge(states, roundId, g) {
  if (!states) return null;
  const { date: today, time: now } = nowIn(states.zone);
  if (!reportOpen(g, today, now)) return null;
  const rep = states.sent.get(g.id), ru = reopenUntil(states.reopens, g.id, states.pid), closed = isClosed(g, states.form, today, ru);
  let [cls, text, act] = ru ? (rep ? ['ok', '✓ Submitted', 'Edit report'] : ['warn', 'Open for edit', 'Submit match report'])
    : rep ? ['ok', '✓ Submitted', closed ? 'View report' : 'Edit report']
    : closed ? ['no', 'Report closed', null] : ['warn', 'Report due', 'Submit match report'];
  if (states.readOnly) act = rep ? 'View report' : null;                                            // nothing can be sent there now
  const href = `/report/${encodeURIComponent(states.orgId)}/${encodeURIComponent(roundId)}/${encodeURIComponent(g.id)}`;
  return h('span', { class: 'rep-badge' }, h('span', { class: `chip ${cls}` }, text), ru && !closed ? h('span', { class: 'muted small' }, ` until ${fmtWhen(ru)}`) : null,
    act && h('a', { class: 'btn small', href }, act));
}

// The report form for one game.
export async function viewUmpireReport(ctx, orgId, roundId, gameId) {
  const { store, S } = ctx;
  let x = (await readers(ctx)).find(r => r.id === orgId);
  // One they were in before, or that has closed: their own reports are still theirs to read (REP-2). The database gives nothing else.
  if (!x && store.memberView) try { const sv = store.memberView(orgId), [org, u] = await Promise.all([sv.getOrg(), sv.getUmpire(S.user.email)]); if (org && u) x = { id: orgId, sv, org, pid: u.pid }; } catch (e) { console.warn('past association', e); }
  const nope = msg => h('div', { class: 'narrow-page rep-fill su-redesign' }, ...titleBar({ title: 'Match report', center: true }), h('section', { class: 'card' }, h('p', { class: 'muted' }, msg)));
  if (!x) return nope('You are not a member of that association.');
  const form = reportForm(x.org);
  if (!form.enabled) return nope('This association is not asking for match reports.');
  const [rounds, games, sent, reopens] = await Promise.all([x.sv.listRounds(), x.sv.listGames(roundId), x.sv.listMyReports(S.user.email),
    x.sv.listMyReopens ? x.sv.listMyReopens().catch(() => []) : []]);                    // reopens: the table may not be there yet
  const round = rounds.find(r => r.id === roundId && r.published);
  const g = round && games.find(y => y.id === gameId);
  const line = g && appointedUmpires({ rounds: [round], gamesByRound: new Map([[round.id, [g]]]), allocOf: publishedAllocFor }).find(l => String(l.pid) === String(x.pid));
  if (!line) return nope('This game is not one of yours.');
  const { date: today, time: nowT } = nowIn(orgZone(x.org));
  if (!reportOpen(g, today, nowT)) { const o = startOfLastDay(g); return nope(`You can fill in this report once the game starts (${fmtDay(o.date)}${o.time ? ' at ' + o.time : ''}).`); }
  const had = sent.find(r => r.gameId === g.id) || null;
  const ru = reopenUntil(reopens, g.id, x.pid);
  return renderReport(ctx, { x, orgId, form, round, g, line, had, today, ru, closed: isReadOnly(x.org) || isClosed(g, form, today, ru) });
}

// The admin's preview of the form, as an umpire sees it for a one-day or a two-day game. Nothing is saved.
export async function viewReportPreview(ctx, days) {
  const form = reportForm(ctx.store.org);
  const two = String(days) === '2';
  const d = n => addDays(nowIn(orgZone(ctx.store.org)).date, -n);
  const g = { id: 'preview', grade: 'Senior B1', home: { name: 'Hillcrest' }, away: { name: 'Stonegate' }, ground: 'Sample Oval', matchType: two ? 'Two Day' : 'One Day',
    days: two ? [{ day: 1, date: d(8) }, { day: 2, date: d(7) }] : [{ day: 1, date: d(7) }] };
  return renderReport(ctx, { x: { id: ctx.store.org.id, org: ctx.store.org, pid: 'preview' }, orgId: 'preview', form, round: { id: 'preview' }, g, line: { partners: ['Sam Rivers'], player: false }, had: null, today: nowIn(orgZone(ctx.store.org)).date, preview: two ? 'two' : 'one' });
}

function renderReport(ctx, { x, orgId, form, round, g, line, had, today, preview, ru = '', closed = false }) {
  const { store, S } = ctx;
  const gameId = g.id;
  const qs = form.questions;                          // a sent report can always be edited, against today's questions
  const DRAFT = `tu-report-draft:${orgId}:${gameId}:${x.pid}`;
  let answers = structuredClone((had && had.answers) || {});
  if (!preview) try { const d = JSON.parse(localStorage.getItem(DRAFT) || 'null'); if (d) answers = { ...answers, ...d }; } catch { /* none */ }
  const keep = () => { if (preview) return; telemetry.begin('report_started', orgId); try { localStorage.setItem(DRAFT, JSON.stringify(answers)); } catch { /* full or private */ } };

  const head = h('section', { class: 'card rep-game' },
    h('div', { class: 'muted small' }, `${dates(g)} · ${gradeShort(g.grade)}${roundOf(g, round) ? ' · ' + roundOf(g, round) : ''}${x.id !== (store.org && store.org.id) ? ' · ' + x.org.name : ''}`),
    h('h2', { class: 'rep-game-title' }, gameTitle(g)),
    h('div', { class: 'muted small' }, venue(g), line.partners.length ? ` · With ${line.partners.join(', ')}` : '', line.player ? ' · Player umpire game' : ''),
    preview && h('div', { class: 'small rep-game-due' }, h('span', { class: 'chip new' }, 'Preview'), h('span', { class: 'muted' }, ' This is how umpires see the form for a ' + (preview === 'two' ? 'two-day' : 'one-day') + ' game. Nothing is saved.')),
    !preview && h('div', { class: 'small rep-game-due' }, had ? h('span', { class: 'chip ok' }, `✓ Sent ${fmtWhen(had.updatedAt || had.submittedAt)}`) : null,
      ru ? h('span', { class: 'chip warn' }, `Open for edits until ${fmtWhen(ru)}`)
        : closed ? h('span', { class: 'chip no' }, `Closed: it was due ${fmtDay(dueDate(g, form))}`)
        : had ? h('span', { class: 'muted' }, dueDate(g, form) ? ` You can edit it until ${fmtDay(dueDate(g, form))}.` : ' You can edit it at any time.')
        : dueDate(g, form) ? h('span', { class: 'muted' }, ` Due ${fmtDay(dueDate(g, form))}.`) : null));

  // After the due date the report is closed: what they sent (if they did) can be read, not changed, unless an admin opens it again.
  if (closed && !preview) {
    const aq = had && had.questions && had.questions.length ? had.questions : qs;
    return h('div', { class: 'narrow-page rep-fill su-redesign' }, ...titleBar({ title: 'Match report', center: true }), head, h('section', { class: 'card' },
      h('h2', {}, had ? 'Your report' : 'Report closed'),
      had && h('dl', { class: 'rep-answers' }, aq.filter(q => !isHidden(q, had.answers, aq, g)).map(q => {
        const ls = answerLines(q, had.answers, g);
        return [h('dt', {}, q.label), h('dd', {}, ls.length ? ls.map(t => h('div', {}, t)) : h('span', { class: 'muted' }, '—'))];
      }))));
  }

  const list = h('div', { class: 'rep-questions' });
  const err = h('div', { class: 'notice err rep-missing', role: 'alert', hidden: true });
  const set = (q, part, v, redraw = false) => {
    if (part) answers[q.id] = { ...(answers[q.id] && typeof answers[q.id] === 'object' ? answers[q.id] : {}), [part]: v };
    else answers[q.id] = v;
    keep();
    if (redraw) drawQs();
    if (!err.hidden) showMissing(false);
  };
  const get = (q, part) => { const v = answers[q.id]; return part ? (v && typeof v === 'object' ? v[part] : undefined) : v; };
  // Each kind of answer, for one part (a day or a team) or the whole question.
  const control = (q, part, name) => {
    const v = get(q, part);
    const choose = (opts, cls = '') => h('div', { class: 'rep-opts ' + cls, role: 'group', 'aria-label': name },
      opts.map(([val, text]) => h('button', { type: 'button', class: 'rep-opt' + (v === val ? ' on' : ''), 'aria-pressed': String(v === val),
        onclick: () => set(q, part, v === val && !q.required ? undefined : val, true) }, text)));
    switch (q.type) {
      case 'yesno': return choose([['yes', 'Yes'], ['no', 'No']], 'two');
      case 'choice': return choose(optionsFor(q, g).map(o => [o, o]));
      case 'team': return choose([['home', (g.home && g.home.name) || 'Home'], ['away', (g.away && g.away.name) || 'Away']], 'two');
      case 'rating': return h('div', {}, choose([1, 2, 3, 4, 5].map(n => [String(n), String(n)]), 'five'), h('div', { class: 'rep-scale muted small' }, h('span', {}, 'Poor'), h('span', {}, 'Excellent')));
      case 'time': {
        const t = { ...(v || {}) };
        const inp = k => h('input', { type: 'time', value: t[k] || '', 'aria-label': `${name}: ${k === 'start' ? 'start' : 'end'} time`, oninput: e => { t[k] = e.target.value; set(q, part, { ...t }); } });
        return h('div', { class: 'rep-two' }, h('label', {}, h('span', { class: 'small muted' }, 'Start time'), inp('start')), h('label', {}, h('span', { class: 'small muted' }, 'End time'), inp('end')));
      }
      case 'score': {
        const s = { ...(v || {}) };
        const two = isTwoDay(g);
        const innings = (key, title) => {
          const o = key ? { ...(s[key] || {}) } : s;
          const upd = () => { if (key) s[key] = { ...o }; set(q, part, { ...s }); };
          const inp = (k, t) => h('label', {}, h('span', { class: 'small muted' }, t), h('input', { type: 'text', inputmode: k === 'overs' ? 'decimal' : 'numeric', value: o[k] ?? '',
            'aria-label': `${name}${title ? ', ' + title : ''}: ${t}`, oninput: e => { o[k] = e.target.value.trim(); upd(); } }));
          const dec = h('input', { type: 'checkbox', checked: !!o.declared, onchange: e => { o.declared = e.target.checked; upd(); } });
          return h('div', { class: 'rep-innings' }, title && h('div', { class: 'rep-part-label' }, title),
            h('div', { class: 'rep-three' }, inp('runs', 'Runs'), inp('wickets', 'Wickets'), inp('overs', 'Overs')),
            h('label', { class: 'rep-check small' }, dec, h('span', {}, 'Declared')));
        };
        return two ? h('div', {}, innings(null, '1st innings'), innings('second', '2nd Innings (if batted)')) : innings(null, '');
      }
      case 'number': return h('input', { type: 'number', inputmode: 'numeric', min: 0, value: v ?? '', class: 'rep-num', 'aria-label': name, oninput: e => set(q, part, e.target.value) });
      case 'longtext': return h('textarea', { rows: 3, 'aria-label': name, oninput: e => set(q, part, e.target.value) }, v || '');
      default: return h('input', { type: 'text', value: v || '', 'aria-label': name, oninput: e => set(q, part, e.target.value) });
    }
  };
  function drawQs() {
    let n = 0;
    setChildren(list, qs.map(q => [q, shownParts(q, g, answers, qs)]).filter(([, parts]) => parts !== false).map(([q, parts]) => {
      n++;
      const yes = q.type === 'yesno' && q.detail && (parts ? parts.some(p => get(q, p.key) === 'yes') : get(q) === 'yes');
      return h('fieldset', { class: 'card rep-qbox', 'data-q': q.id },
        h('legend', {}, `${n}. ${q.label}`, q.required && h('span', { class: 'req', 'aria-label': 'required' }, ' *')),
        q.help && h('p', { class: 'muted small' }, q.help),
        parts ? parts.map(p => h('div', { class: 'rep-part', 'data-part': p.key }, h('div', { class: 'rep-part-label' }, p.label, p.sub && h('span', { class: 'muted' }, ` · ${p.sub}`)), control(q, p.key, `${q.label}, ${p.label}`)))
          : control(q, null, q.label),
        yes && h('label', { class: 'rep-detail' }, h('span', {}, q.detail, h('span', { class: 'req' }, ' *')),
          h('textarea', { rows: 3, oninput: e => { answers[q.id + '__detail'] = e.target.value; keep(); } }, answers[q.id + '__detail'] || '')));
    }));
  }
  // What is still to answer: listed, and each marked in red, when they try to send; then kept up to date (and gone) as they answer.
  function showMissing(scroll) {
    const miss = missingParts({ ...form, questions: qs }, g, answers);
    list.querySelectorAll('.missing').forEach(el => el.classList.remove('missing'));
    for (const x of miss) {
      const box = [...list.children].find(el => el.dataset.q === x.q);
      const el = box && (x.detail ? box.querySelector('.rep-detail') : x.part != null ? [...box.querySelectorAll('.rep-part')].find(p => p.dataset.part === String(x.part)) : box);
      if (el) el.classList.add('missing');
    }
    err.hidden = !miss.length;
    if (miss.length) setChildren(err, h('strong', {}, 'Still to answer: '), miss.slice(0, 6).map(x => x.label).join(', '), miss.length > 6 ? ` and ${miss.length - 6} more` : '');
    if (miss.length && scroll) { toast('Answer the questions marked in red.', 'err'); list.querySelector('.missing')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    return miss.length;
  }
  list.addEventListener('input', () => { if (!err.hidden) showMissing(false); });
  drawQs();
  const failed = h('p', { class: 'notice err rep-failed', role: 'alert', hidden: true });
  const clear = h('button', { class: 'btn wide', type: 'button' }, 'Clear all');
  clear.onclick = async () => {
    if (!await ask('This removes every answer on this form. Your sent report is not changed until you save.', { ok: 'Clear all', danger: true, title: 'Clear all answers?' })) return;
    answers = {}; keep(); try { localStorage.removeItem(DRAFT); } catch { /* fine */ }
    err.hidden = true; drawQs(); window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const send = h('button', { class: 'btn primary wide', type: 'button' }, preview ? 'Submit report (preview only)' : had ? 'Save changes' : 'Submit report');
  if (preview) { send.onclick = () => { showMissing(true); toast('Preview only. Nothing was sent.'); }; }
  else send.onclick = busy(send, async () => {
    if (showMissing(true)) return;
    const clean = Object.fromEntries(Object.entries(askedAnswers(qs, g, answers)).filter(([, v]) => v !== undefined && v !== ''));
    const report = {
      gameId: g.id, roundId: round.id, pid: x.pid, email: S.user.email, name: (S.umpire && S.umpire.name) || '',
      date: lastDayOf(g), answers: clean, questions: qs.map(cleanQuestion),
      game: { round: roundOf(g, round), comp: compKeyOf(g), grade: g.grade, home: g.home && g.home.name, away: g.away && g.away.name, ground: g.ground || '', days: (g.days || []).map(d => d.date) },
      submittedAt: had ? had.submittedAt : new Date().toISOString(),
    };
    failed.hidden = true;
    try { await x.sv.saveReport(report); } catch (e) {
      // No answer: it may have arrived all the same. Looked up before they are asked to send it again.
      if (!await arrived(x.sv, report, kindOf(e))) {
        const said = e.code === '42501' ? new Error('This report has closed. Ask your admin to open it again.') : e;
        setChildren(failed, h('strong', {}, 'Not sent yet. '), plainError(said)); failed.hidden = false;      // stays by the button: the message at the top goes after a few seconds
        throw said;
      }
    }
    try { localStorage.removeItem(DRAFT); } catch { /* fine */ }
    toast(had ? 'Report updated' : 'Report sent. Thank you!', 'ok');
    // The button shows it is done (it stays off) until the page changes, so it never looks as if the tap did nothing.
    send.dataset.done = '1'; send.textContent = had ? '\u2713 Changes saved' : '\u2713 Report sent'; clear.disabled = true;
    // On to My Appointments, and the form is not left in the history, so Back never opens a sent report again: opened from
    // Appointments, it steps back to it; opened from anywhere else (Statistics, a link), it is replaced by Appointments.
    if (history.state && history.state.from === '/appointments') history.back(); else ctx.go('/appointments', { replace: true });
  });
  return h('div', { class: 'narrow-page rep-fill su-redesign' }, ...titleBar({ title: 'Match report', center: true }), head, list, err,
    failed, h('div', { class: 'savebar rep-send' }, send, clear, preview ? h('p', { class: 'muted small' }, 'Preview: nothing is saved or sent.') : null));
}

