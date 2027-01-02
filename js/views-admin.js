// Screens for the appointments officer.

import { telemetry } from './telemetry.js';
import { downloadCsv, markFields, h, NAME_RULE, toast, setChildren, busy, copyText, mapsLink, todayLocal, navigate, ask, popup, filterPopup, filterButton , pageHead, pageBanner, titleBar, keepBannerPhoto, noteList, sectionHead, emptyState } from './ui.js';
import { mainOrigin } from './sites.js';
import { ICONS, isAppMode } from './app-shell.js';
import {
  fmtDay, fmtRange, newSinceSaved, gradeShort, compareGrades, groupSections, allocFor, buildBusyMap, assignmentWarnings,
  bearerTitle, unlinkedBearers, slotOptions, recount, summarise, formatSummary, publishState, nameParts, fullName, compareMembers, seasonLoads, autoAllocate, applyChanges, umpireText, slotCount, isPicked, newPid, emailKey,
  joinFieldsFor, joinSettings, isReadOnly,
  roundPastWindow, roundLocked, roundLockedFrom, fmtWhen,
  availStatus, availKey, compLabel, compKeyOf, roundColumns, COMPS, reliabilityOf, publishedSnapshot, publishChecks, changedStamp, roundShort, firstGroup, membershipOf, isGone, standingOf, renewalPending, suspendedBefore, isNewMember, standings, memberTypes, MEMBERSHIP_LABEL, MEMBER_CHANGE, canUmpire, barred, 
} from './logic.js';
import { membershipYear, yearName, yearRange, membersCsv } from './membership-year.js';
import { saveReportPdf } from './report-pdf.js';
import { orgZone, nowIn, REOPEN_HOURS } from './reports.js';
import { plainError } from './errors.js';
import { can, isFullAdmin } from './perms.js';
import { applyWithdrawals, dismissWithdrawals } from './withdrawals.js';
import { applyPlayerUmpires, claimsFrom, playerUmpireAllowed } from './player-umpire.js';
import { mapAddedGame, followGameEdits, matchScore } from './pu-games.js';
import { saveGameEdits, onGame } from './game-edits.js';
import { changeGames, rememberGrades } from './safe-save.js';
import { keepFresh, freshOnEntry } from './fresh.js';
const puEnabled = store => playerUmpireAllowed(store.org) && !!(store.org.playerUmpire && store.org.playerUmpire.enabled);
const profileLink = (u, text) => h('a', { class: 'member-link', href: `/member/${encodeURIComponent(u.pid)}`, title: 'Open profile' }, text === undefined ? u.name : text);
import { applyImport, planAvailability, guessAvailColumns, answerCode, answerKey, answerPrint, calendarFor, choiceDates, roundOptions, AVAIL_FIELDS, ANSWER_CHOICES } from './import-availability.js';
import { planMembers, applyMembers, FILLABLE, MEMBER_FIELDS, VALUE_FIELDS, matchColumns, fieldTwice, notKept, providerGuess, headKey } from './import-members.js';
import { readSheet, oneImport, partWay } from './import-sheet.js';
import { openAddDates, openNewSeason, openGroupChoice, seasonIsOver } from './added-dates.js';
import { syncFixtures, visibleRounds, needsSync, pullNeedsSync, addDays, weekOf, upcomingRounds } from './rounds.js';
import { syncsFromPlayhq, mayFetch } from './fixtures.js';
import { openUploadFixtures, openAddGames, FX_ICONS } from './views-fixtures.js';
const homeMembers = { mship: [], openFilter: '', panel: false, draft: null, q: '', sort: null, year: null, yearShip: [], importOpen: false, comp: '', avail: { importOpen: true } };   // kept while the page is open


const roundHeading = r => `${r.comp ? compLabel(r.comp) + ' · ' : ''}${r.title}`;

// Every round, finished or not, stays open: an admin can change its umpires and save or publish it again at any time.
// A round already played has no Availability tab (unless that page is the one open).
function tabs(rid, active, email = true, played = false) {
  const t = [['', 'Assign'], ...(played && active !== '/availability' ? [] : [['/availability', 'Availability']]), ['/report', email ? 'Report & email' : 'Report']];
  return h('nav', { class: 'su-tabs round-tabs noprint', 'aria-label': 'Round' }, t.map(([p, label]) =>
    h('a', { class: 'su-tab' + (active === p ? ' on' : ''), 'aria-current': active === p ? 'page' : null, href: `/round/${rid}${p}` }, label)));
}
// A round's pages (Assign, Availability, Report): the round and its dates in the title bar, then its tabs.
const roundHead = (round, rid, active, email, cls = '') => [
  ...titleBar({ title: roundHeading(round), sub: fmtRange(round.dates), cls }),
  tabs(rid, active, email && !roundPlayed(round), roundPlayed(round))];
const roundPlayed = round => (round.end || '') < todayLocal();

// ---------------------------------------------------------------------------
// Allocate: one tile per competition showing its next round
// ---------------------------------------------------------------------------

// "Select grades" popup: tick the grades the committee wants umpires for. Only ticked grades are
// listed on the board, and the slot totals follow. `onDone` runs after saving.
async function openGradesModal({ store, round, chosenGames = new Set(), onDone }) {
  const [games, settings] = await Promise.all([store.listGames(round.id), store.getSettings()]);
  // Every grade of the group that plays this round, unticked until the officer ticks it.
  const live = games.filter(g => !g.removed && compKeyOf(g) === (round.comp || firstGroup()));
  const grades = [...new Set(live.map(g => g.grade))].sort(compareGrades);
  const count = gr => live.filter(g => g.grade === gr).length;
  // Umpires per game: what the board has, else 1.
  const perGame = g => (g.slots || 0) || 1;
  // A game turned on only because a player umpire chose it does not count as selecting its grade.
  const want = Object.fromEntries(grades.map(gr => [gr, live.some(g => g.grade === gr && isPicked(g) && !g.puOnly)]));
  const hasPu = g => Object.values(g.alloc || {}).some(arr => (arr || []).some(a => a && a.pu));
  const isPuGame = g => chosenGames.has(g.id) || hasPu(g);         // chosen right now, or in it as a player umpire
  const puGames = gr => live.filter(g => g.grade === gr && isPicked(g) && isPuGame(g)).length;
  const typeOf = gr => formatSummary(live.filter(g => g.grade === gr));              // the competition's match type: One Day / Two Day / T20

  const dlg = h('dialog', { class: 'modal', 'aria-label': 'Select grades' });
  const total = h('span', { class: 'muted' });
  const rows = grades.map(gr => {
    const cb = h('input', { type: 'checkbox', checked: want[gr], id: 'g-' + gr.replace(/\W+/g, '_') });
    cb.onchange = () => { want[gr] = cb.checked; showTotal(); };
    return { gr, cb, row: h('label', { class: 'grade-row' }, cb, h('span', { class: 'chip grade' }, gradeShort(gr)), h('span', { class: 'muted' }, `${count(gr)} game${count(gr) === 1 ? '' : 's'}`),
      h('span', { class: 'muted' }, typeOf(gr)),
      puGames(gr) > 0 && h('span', { class: 'chip pu' }, `${puGames(gr)} player umpire game${puGames(gr) === 1 ? '' : 's'}`)) };
  });
  function showTotal() {
    const picked = grades.filter(gr => want[gr]);
    const slots = picked.reduce((n, gr) => n + live.filter(g => g.grade === gr).reduce((m, g) => m + perGame(g) * g.days.length, 0), 0);
    total.textContent = picked.length ? `${picked.length} grade${picked.length === 1 ? '' : 's'} · ${slots} umpire slots` : 'No grades selected';
  }
  const setAll = on => { rows.forEach(r => { r.cb.checked = on; want[r.gr] = on; }); showTotal(); };
  const done = h('button', { class: 'btn primary', type: 'button' }, 'Done');
  done.onclick = busy(done, async () => {
    const wanted = g => {                                    // how many umpires a game gets, and whether it is there only for its player umpire
      const mine = !g.removed && (g.grade in want) && compKeyOf(g) === (round.comp || firstGroup());
      if (!mine) return null;
      if (want[g.grade]) return { slots: perGame(g), puOnly: false };                      // the grade is selected: every game
      if (isPuGame(g)) return { slots: g.slots || 1, puOnly: true };                       // a game a player umpire chose stays on by itself when its grade is unticked
      return { slots: 0, puOnly: !!g.puOnly };
    };
    const now = await needUmpires(store, round.id, games, wanted);
    const patch = { ...summarise(now), changedAt: changedStamp(round, now) };
    await store.saveRound({ id: round.id, ...patch });
    Object.assign(round, patch);
    await rememberGrades(store, settings.slotsByGrade, Object.fromEntries(grades.map(gr => [gr, want[gr] ? Math.max(...live.filter(g => g.grade === gr).map(perGame)) : 0])));   // for the next round
    dlg.close(); dlg.remove();
    if (onDone) await onDone();
  });
  const cancel = h('button', { class: 'btn', type: 'button', onclick: () => { dlg.close(); dlg.remove(); } }, 'Cancel');
  dlg.append(
    h('h2', {}, `${compLabel(round.comp || firstGroup())} · ${round.title}`),
    h('p', { class: 'muted' }, 'Tick the grades that need umpires.', games.some(g => !g.removed && g.puOnly) && ' A game a player umpire chose stays on the board until they withdraw.'),
    h('div', { class: 'row-between' }, total, h('span', {}, h('button', { class: 'link', type: 'button', onclick: () => setAll(true) }, 'All'), ' · ', h('button', { class: 'link', type: 'button', onclick: () => setAll(false) }, 'None'))),
    h('div', { class: 'grade-list' }, rows.map(r => r.row), !grades.length && h('p', { class: 'muted' }, 'No games in this round.')),
    h('div', { class: 'modal-actions' }, cancel, done));
  dlg.addEventListener('cancel', () => dlg.remove());
  document.body.append(dlg);
  showTotal();
  dlg.showModal();
}

// Before publishing someone who has said they are not available (ALC-4). The tick says what is being confirmed; without it there is only the way back.
function confirmNo(people) {
  return new Promise(resolve => {
    const one = people.length === 1, tick = h('input', { type: 'checkbox' }), go = h('button', { type: 'button', class: 'btn primary', disabled: true }, 'Publish anyway');
    const back = h('button', { type: 'button', class: 'btn', onclick: () => p.close() }, 'Back to the board');
    let yes = false;
    tick.onchange = () => { go.disabled = !tick.checked; };
    go.onclick = () => { yes = true; p.close(); };
    const p = popup('pub-check', 'Not available any more',
      h('p', {}, `${one ? 'This umpire has' : 'These umpires have'} said they are not available, so this was not published.`),
      h('ul', { class: 'plain pub-no' }, people.map(x => h('li', {}, h('strong', {}, x.name), x.games.map(t => h('span', { class: 'muted small' }, t))))),
      h('label', { class: 'inline pub-tick' }, tick, ` I have checked with ${one ? people[0].name : 'each of them'} and they will umpire`),
      h('p', { class: 'muted small' }, 'Their availability stays as they answered it.'),
      h('div', { class: 'modal-actions' }, back, go));
    p.dlg.addEventListener('close', () => resolve(yes));
    back.focus();
  });
}

// How many umpires games get, set on each game as it is stored now: who is on it, and anything else changed meanwhile, stays.
// wanted(game) gives { slots, puOnly }, or null to leave it. Returns every game of the round as it is now.
async function needUmpires(store, rid, games, wanted) {
  const differs = g => { const w = wanted(g); return w && (w.slots !== (g.slots || 0) || w.puOnly !== !!g.puOnly) ? w : null; };
  const ids = games.filter(differs).map(g => g.id);
  return ids.length ? changeGames(store, rid, ids, g => { const w = g && differs(g); return w ? { game: { ...g, ...w } } : null; }) : games;
}

const homeWeeks = { more: 0 };             // kept for this page load only

export async function viewAdminHome(ctx) {
  const { store, S } = ctx;
  const today = todayLocal();
  const wrap = h('div', { class: 'alloc-home su-redesign' });
  // Weeks loaded with "Load next week" stay loaded until the page is refreshed or the browser closed.
  const state = { rounds: [], season: null, avail: [], syncing: false, error: '', more: homeWeeks.more, dropouts: [] };

  const pullouts = all => JSON.stringify(all.map(w => [w.id, !!w.handled, !!w.dismissed, w.freed || 0]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  async function load() {
    // Umpires who pulled out of a published round, until the officer says 'Got it'.
    try { state.dropouts = await applyWithdrawals(store); } catch (e) { console.error('pull-outs', e); }
    try { state.pu = await applyPlayerUmpires(store, { today, enabled: puEnabled(store) }); } catch (e) { console.error('player umpires', e); }
    [state.rounds, state.season, state.pullouts] = await Promise.all([store.listRounds(), store.getSeason(), store.listWithdrawals().then(pullouts, () => '')]);
    state.avail = state.season ? await store.listAvailability(state.season.id) : [];
  }

  const startDay = Number.isInteger(store.org && store.org.weekStart) ? store.org.weekStart : 1;
  // A tile shows only its own week's days; a two-day game's second day next week is a note, not a date.
  function tile(r, week, cont = []) {
    const c = COMPS.find(x => x.key === r.comp) || { label: compLabel(r.comp) };
    const st = r.stats || { needed: 0, filled: 0 };
    const picked = r.picked || 0;
    const end = addDays(week, 6);
    const here = (r.dates || []).filter(d => d >= week && d <= end);
    const later = (r.dates || []).filter(d => d > end);
    const pub = publishState(r);
    // Games, not places: a two-day game is one game, filled only when every place on both days is.
    const n = st.gamesFilled ?? 0, of = st.games || 0;
    const pct = of ? Math.round(n / of * 100) : 0;
    return h('div', { class: 'card comp-tile su-tile' },
      h('a', { class: 'tile-body', href: `/round/${r.id}` },
        h('div', { class: 'su-tile-main' },
        h('div', { class: 'tile-top' },
          h('h2', {}, c.label),
          picked > 0 && h('span', { class: 'tag ' + (pub.key === 'live' ? 'ok' : pub.key === 'stale' ? 'warn' : '') }, pub.short)),
        Array.isArray(r.starts) && r.starts.length
          // One line per start day, so games on Saturday and on Sunday are not read as one two-day game.
          ? h('ul', { class: 'plain tile-starts' }, r.starts.map(s => h('li', {},
            h('strong', { class: 'tile-round' }, fmtDay(s.date)), ' ',
            // Date · round · count, on one line: the later day drops its weekday when it is the same as the start day's.
            h('span', { class: 'muted' }, (s.round ? `· ${roundShort(s.round)} · ` : '') + `${s.n} ${s.type ? s.type + ' ' : ''}game${s.n === 1 ? '' : 's'}`
              + (s.later.length ? `, ${s.later.length === 1 ? 'day 2' : 'then'} ${s.later.map(d => (fmtDay(d).split(',')[0] === fmtDay(s.date).split(',')[0] ? fmtDay(d).replace(/^\w+, /, '') : fmtDay(d)).replace(/ /g, '\u00a0')).join(' or ')}` : '')
              + (s.noLater ? ` (${s.noLater} with no day 2 in the fixtures yet)` : '')))))
          : h('ul', { class: 'plain tile-starts' }, h('li', {}, h('strong', { class: 'tile-round' }, here.map(d => fmtDay(d)).join(' & ')), ' ',
            h('span', { class: 'muted' }, r.formats || '', later.length ? ` · continues ${later.map(fmtDay).join(' & ')}` : ''))),
        picked
          ? h('div', { class: 'tile-stats' },
              h('div', { class: 'tile-count' }, h('span', {}, `${picked} grade${picked === 1 ? '' : 's'} selected`),
                h('span', {}, h('strong', {}, n), ` of ${of} games filled`)),
              h('div', { class: 'pbar' + (of && n >= of ? ' done' : ''), role: 'progressbar', 'aria-label': 'Games filled', 'aria-valuemin': 0, 'aria-valuemax': of, 'aria-valuenow': n }, h('span', { style: `width:${pct}%` })))
          : h('div', { class: 'tile-stats tile-choose' }, h('span', { class: 'su-status' }, ICONS.notStarted(), 'No grades chosen yet'))),
        // Opens the round with its grade picker showing (the whole tile opens the round).
        !picked && h('span', { class: 'go su-btn su-btn-accent su-btn-sm su-btn-pill', onclick: () => OPEN_GRADES.add(r.id) }, 'Choose grades', ICONS.arrow())),
      newlyAvailable(r),
      contLines(cont, week));
  }
  // Inside a group's tile: its two-day games from an earlier week whose second day is this week.
  const contLines = (cont, week) => cont.length > 0 && h('ul', { class: 'plain tile-cont' }, cont.map(r => h('li', { class: 'info-panel' },
    h('span', { class: 'info-i', 'aria-hidden': 'true' }, ICONS.info()),
    h('span', {}, `Day 2 of the two-day games from ${fmtDay(r.start)}, allocated ${weekOf(r.start, startDay) === addDays(week, -7) ? 'last week' : `in the week of ${fmtDay(weekOf(r.start, startDay))}`}.`))));
  // Answers that came in after the round was saved or published: the officer has not seen them while allocating.
  const names = list => list.length < 3 ? list.join(' and ') : list.length === 3 ? `${list[0]}, ${list[1]} and ${list[2]}` : `${list.slice(0, 3).join(', ')} and ${list.length - 3} more`;
  const newlyAvailable = r => {
    const n = newSinceSaved(r, state.avail);
    if (!n.available.length && !n.players.length) return null;
    return h('ul', { class: 'plain tile-cont tile-new' },
      n.available.length > 0 && h('li', { class: 'info-panel' }, h('span', { class: 'info-i', 'aria-hidden': 'true' }, ICONS.info()),
        h('span', {}, `New umpire${n.available.length === 1 ? '' : 's'} available since this was saved: ${names(n.available)}.`)),
      n.players.length > 0 && h('li', { class: 'info-panel' }, h('span', { class: 'info-i', 'aria-hidden': 'true' }, ICONS.info()),
        h('span', {}, `${names(n.players)} chose ${n.players.length === 1 ? 'a game' : 'games'} as ${n.players.length === 1 ? 'a player umpire' : 'player umpires'} since this was saved.`)));
  };
  // A group with only second days this week still gets its tile, so it sits with the group.
  const contTile = (comp, cont, week) => h('div', { class: 'card comp-tile cont-only' },
    h('h2', {}, compLabel(comp)), contLines(cont, week));
  const weekName = w => {
    const now = weekOf(today, startDay);
    return w === now ? 'This week' : w === addDays(now, 7) ? 'Next week' : w < now ? 'Started last week' : `Week of ${fmtDay(w)}`;
  };
  // Second days of two-day games that started in an earlier week, shown in their group's tile for the week they fall in.
  const continuing = week => upcomingRounds(state.rounds, today)
    .filter(r => weekOf(r.start, startDay) < week && (r.dates || []).some(d => d >= week && d <= addDays(week, 6)));
  const weekTiles = set => {
    const cont = continuing(set.week);
    const of = comp => cont.filter(r => (r.comp || firstGroup()) === (comp || firstGroup()));
    const used = new Set();
    const tiles = set.map(r => { const c = used.has(r.comp) ? [] : of(r.comp); used.add(r.comp); return tile(r, set.week, c); });
    const alone = [...new Set(cont.map(r => r.comp))].filter(c => !used.has(c)).map(c => contTile(c, of(c), set.week));
    return [...tiles, ...alone];
  };

  // "Fixtures updated 10 min ago": when the fixtures were last brought in from PlayHQ. Without PlayHQ: "Fixtures uploaded 6 min ago
  // by …", from the last fixture upload only (games added manually, or by a player umpire, don't count).
  const ago = iso => {
    const m = Math.round((Date.now() - Date.parse(iso || 0)) / 60000);
    if (!iso || !Number.isFinite(m)) return '';
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 60 * 24 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };
  const fixtureNote = s => {
    if (!s) return '';
    if (syncsFromPlayhq(store)) return Date.parse(s.updatedAt || 0) > 0 ? `Fixtures updated ${ago(s.updatedAt)}` : '';
    const up = s.uploaded;
    return up && Date.parse(up.at || 0) > 0 ? `Fixtures uploaded ${ago(up.at)}${up.by ? ` by ${up.by}` : ''}` : '';
  };
  function draw() {
    const shown = visibleRounds(state.rounds, today, state.more, startDay);
    setChildren(wrap,
      ...allocHead('upcoming'),
      h('div', { class: 'su-toolbar home-head' }, h('span', { class: 'su-toolbar-sub' }, state.season && state.season.name),
        h('span', { class: 'home-sync su-toolbar-note' }, state.syncing ? 'Updating fixtures…' : fixtureNote(state.season)),
        fixtureButtons()),
      state.error && h('p', { class: 'notice warn' }, state.error, ' ', h('button', { class: 'link', type: 'button', onclick: () => sync() }, 'Try again')),
      state.note && h('p', { class: 'notice', role: 'status' }, state.note),
      // A new PlayHQ competition on the dates of more than one of the officer's own groups: which one it joins.
      ((store.org && store.org.groupChoices) || []).map(ch => h('div', { class: 'notice warn added-conflicts' },
        h('span', {}, `PlayHQ has a new competition, ${ch.comp}. Choose its group.`), ' ',
        h('button', { class: 'btn small', type: 'button', onclick: () => openGroupChoice({ store, choice: ch, onSaved: () => (mayFetch(S) ? sync() : draw()) }) }, 'Choose'))),
      state.dropouts.length > 0 && h('section', { class: 'dropouts alert-bad' },
        h('button', { class: 'alert-head', type: 'button', 'aria-expanded': String(!!state.dropsOpen), onclick: () => { state.dropsOpen = !state.dropsOpen; draw(); } },
          h('strong', {}, `${state.dropouts.length} ${state.dropouts.length === 1 ? 'umpire has' : 'umpires have'} pulled out of published games`),
          h('span', { class: 'alert-toggle' }, state.dropsOpen ? 'Hide' : 'Review')),
        state.dropsOpen && h('div', { class: 'alert-body' },
          h('ul', { class: 'plain' }, state.dropouts.map(d => h('li', {}, h('strong', {}, d.name), ' can’t do ',
            d.shown.map((g, i) => [i ? ', ' : '', h('a', { href: `/round/${g.roundId}` }, `${g.label} (${fmtDay(g.date)})`)])))),
          h('p', { class: 'muted small' }, isReadOnly(store.org) ? 'Nothing can be changed here while the association is read-only, so please find another umpire yourself.' : 'Those places are now empty and the games are flagged on the board.'),
          !isReadOnly(store.org) && h('button', { class: 'btn small', type: 'button', onclick: async ev => { const b = ev.currentTarget; b.disabled = true; try { await dismissWithdrawals(store, state.dropouts); } catch (e) { console.error(e); toast(e, 'err'); b.disabled = false; return; } state.dropouts = []; draw(); } }, 'Got it'))),
      state.pu && (state.pu.added.length + state.pu.removed.length + state.pu.blocked.length) > 0 && h('div', { class: 'notice pu-note' },
        h('span', { class: 'tag info' }, 'Player umpires'),
        h('ul', { class: 'plain' },
          state.pu.added.map(x => h('li', {}, `${x.name} chose `, h('a', { href: `/round/${x.roundId}` }, `${x.label} (${fmtDay(x.date)})`), ' — added to the board')),
          state.pu.removed.map(x => h('li', {}, `${x.name} no longer wants `, h('a', { href: `/round/${x.roundId}` }, `${x.label} (${fmtDay(x.date)})`), ' — taken off')),
          state.pu.blocked.map(x => h('li', { class: 'warn-text' }, `${x.name} chose `, h('a', { href: `/round/${x.roundId}` }, `${x.label} (${fmtDay(x.date)})`), ', but both places are taken')))),
      shown.sets.map(set => h('section', { class: 'week' },
        sectionHead(weekName(set.week), `${fmtDay(set.week)} – ${fmtDay(addDays(set.week, 6))}`, 'week-head su-section-head'),
        h('div', { class: 'cards' }, weekTiles(set)))),
      // A group with nothing coming up has no tile; its tile appears once PlayHQ publishes its games. Only when no group
      // has any games at all does the page say so, so it is never left blank.
      !shown.sets.length && (state.syncing ? h('div', { class: 'su-empty' }, ICONS.info(), 'Loading fixtures…')
        : emptyState('No upcoming games yet', syncsFromPlayhq(store) ? 'They appear here once PlayHQ publishes them.'
          : 'Upload PlayHQ’s fixture report, or add games manually.')),
      shown.hasMore && h('div', { class: 'load-more' }, h('button', { class: 'su-btn su-btn-secondary', type: 'button', onclick: () => { state.more = ++homeWeeks.more; draw(); } }, 'Load next week')));
  }

  const fixtureButtons = () => fixtureBar(store, async () => { await load(); draw(); }, whoOf(S));

  async function sync() {
    if (state.syncing) return;
    state.syncing = true; state.error = state.note = ''; draw();
    try {
      await syncFixtures(store, { today, onLeft: n => { state.note = n === 1 ? '1 game came from PlayHQ in a form Square Ump can’t read, so it was left as it is.' : `${n || 'Some'} games came from PlayHQ in a form Square Ump can’t read, so they were left as they are.`; } });
      await load();
    } catch (e) {
      if (e.why === 'switched') return;                            // another association is on the screen now
      console.error(e);
      if (e.hint === 'playhq_running') state.note = 'The fixtures are being updated now, by you in another tab or by another admin. Open this page again in a minute to see them.';
      else state.error = `Could not update the fixtures. ${plainError(e)}`;
    }
    state.syncing = false; draw();
  }

  await load();
  draw();
  // First visit, or fixtures more than half a day old, or a competition has no round yet: fetch in the background.
  // A pull to refresh on this page (set by the app, see app.js) also fetches, unless that was done a moment ago.
  const pulled = !!S.pulledAt && Date.now() - S.pulledAt < 10000; S.pulledAt = 0;
  if (mayFetch(S) && (needsSync(state.season, state.rounds, today, Date.now(), store.org) || (pulled && pullNeedsSync(state.season)))) sync();
  // Who has pulled out, checked each time the page is opened or come back to (js/fresh.js). Only then are their places freed and the page read again.
  return freshOnEntry(wrap, keepFresh({ root: wrap, store, reads: () => [['listWithdrawals']], sign: ([all]) => pullouts(all), seen: () => state.pullouts, update: async () => { await load(); draw(); } }));
}

// Add games and (when fixtures don't come from PlayHQ) Upload fixtures, beside the season on Allocate.
// Who is uploading, for "Fixtures uploaded 6 min ago by …".
const whoOf = S => (S && ((S.umpire && S.umpire.name) || (S.user && ((S.user.user_metadata && S.user.user_metadata.name) || S.user.email)))) || '';
function fixtureBar(store, after, by = '') {
  return h('span', { class: 'fx-bar' },
    h('button', { type: 'button', class: 'su-btn su-btn-secondary su-btn-sm', onclick: () => openAddGames({ store, onSaved: after }) }, FX_ICONS.plus(), 'Add games'),
    !syncsFromPlayhq(store) && h('button', { type: 'button', class: 'su-btn su-btn-primary su-btn-sm', onclick: () => openUploadFixtures({ store, onSaved: after, by }) }, FX_ICONS.upload(), 'Upload fixtures'));
}

// Past allocations: finished rounds that were worked on (something allocated, or published), newest first.
// Allocate's banner and its two tabs: the rounds coming up, and the ones already played (Past Allocations).
function allocHead(on) {
  const tab = (key, href, label, icon) => h('a', { href, class: 'su-tab' + (on === key ? ' on' : ''), 'aria-current': on === key ? 'page' : null }, icon(), label);
  return [pageBanner({ title: 'Allocate', photo: 'cricket-club', tabs: h('nav', { class: 'su-tabs', 'aria-label': 'Allocate' },
    tab('upcoming', '/allocate', 'Upcoming', ICONS.availability), tab('past', '/allocate/past', 'Past allocations', ICONS.history)) })];
}

// Past Allocations: one season at a time (picked at the top, newest first), rounds under month headings, one slim row a round:
// the date, the round, the group and how many slots were filled. The Filter pop-up narrows by group and round.
// The choice is kept while the app is open, so coming back from a round shows the same list.
const pastUi = { season: '', comp: [], round: [] };
export async function viewPastAllocations(ctx) {
  const { store } = ctx;
  const today = todayLocal();
  const [rounds, reopens] = await Promise.all([store.listRounds(), store.listRoundReopens().catch(e => { console.error('round reopens', e); return []; })]);
  const zoneToday = nowIn(orgZone(store.org)).date;
  const openUntil = Object.fromEntries(reopens.map(x => [x.roundId, x.until]));
  const past = rounds.filter(r => (r.end || '') < today && (r.published || ((r.stats || {}).filled || 0) > 0))
    .sort((x, y) => (y.start || '').localeCompare(x.start || ''));
  const seasonKey = r => (r.season && (r.season.id || r.season.name)) || '';
  const seasons = [];                                                   // newest first, as the rounds are
  for (const r of past) { const k = seasonKey(r); if (!seasons.some(x => x.key === k)) seasons.push({ key: k, name: (r.season && r.season.name) || 'Earlier rounds' }); }
  if (!seasons.some(x => x.key === pastUi.season)) pastUi.season = seasons.length ? seasons[0].key : '';
  const wrap = h('div', { class: 'alloc-home su-redesign past-page' }, ...allocHead('past'));
  const body = h('div', {});
  wrap.append(body);
  const roundOf = r => r.title || '';
  // A group can play two round numbers on one date (Women's Round 6 beside Round 7): the round's `other` lists them as "Women: Round 6".
  const alsoOf = r => (r.other || '').split(' \u00b7 ').map(x => x.trim()).filter(Boolean);
  const roundNames = r => [...new Set([roundOf(r), ...alsoOf(r).map(x => x.replace(/^[^:]*:\s*/, ''))].filter(Boolean))];
  const passes = (r, ui = pastUi) => (!ui.comp.length || ui.comp.includes(r.comp || ''))
    && (!ui.round.length || roundNames(r).some(x => ui.round.includes(x)));
  const toggleIn = (list, k) => { const at = list.indexOf(k); if (at >= 0) list.splice(at, 1); else list.push(k); };
  const dayOf = iso => new Date(`${iso}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
  const monthOf = iso => new Date(`${iso}T00:00:00`).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
  const draw = () => {
    const inSeason = past.filter(r => seasonKey(r) === pastUi.season);
    const nOn = pastUi.comp.length + pastUi.round.length;
    const cnt = (k, test) => inSeason.filter(r => passes(r, { ...pastUi, [k]: [] }) && test(r)).length;
    const comps = [...new Set(inSeason.map(r => r.comp || ''))];
    const num = x => { const m = /^round\s*(\d+)$/i.exec(x.trim()); return m ? +m[1] : Infinity; };       // numbered rounds in order, then finals and the rest
    const firstStart = x => inSeason.filter(r => roundNames(r).includes(x)).map(r => r.start || '').sort()[0] || '';
    const roundsIn = [...new Set(inSeason.flatMap(roundNames))].sort((a, b) => num(a) - num(b) || firstStart(a).localeCompare(firstStart(b)));
    pastUi.round = pastUi.round.filter(x => roundsIn.includes(x));
    pastUi.comp = pastUi.comp.filter(c => comps.includes(c));
    const openFilter = () => filterPopup({
      groups: () => [
        { title: 'Group', items: comps.map(c => ({ label: c ? compLabel(c) : 'Other', n: cnt('comp', r => (r.comp || '') === c), on: pastUi.comp.includes(c), toggle: () => toggleIn(pastUi.comp, c) })) },
        { title: 'Round', items: roundsIn.map(x => ({ label: x || 'No round', n: cnt('round', r => roundNames(r).includes(x)), on: pastUi.round.includes(x), toggle: () => toggleIn(pastUi.round, x) })) }],
      onChange: draw, onClear: () => { pastUi.comp = []; pastUi.round = []; } });
    const pick = h('select', { class: 'su-select past-season', 'aria-label': 'Season', onchange: e => { pastUi.season = e.target.value; draw(); } },
      seasons.map(x => h('option', { value: x.key, selected: x.key === pastUi.season }, x.name)));
    const shown = inSeason.filter(r => passes(r));
    const months = [];
    for (const r of shown) { const m = monthOf(r.start); const last = months[months.length - 1]; if (last && last.m === m) last.rounds.push(r); else months.push({ m, rounds: [r] }); }
    const sameYear = new Set(shown.map(r => (r.start || '').slice(0, 4))).size < 2;
    const row = r => { const st = r.stats || { needed: 0, filled: 0 };
      return h('li', {}, h('a', { class: 'past-row', href: `/round/${r.id}` },
        h('span', { class: 'past-date' }, dayOf(r.start)),
        h('span', { class: 'past-tag' }, roundOf(r) || '\u2014'),
        h('span', { class: 'past-what' }, h('span', { class: 'past-group' }, r.comp ? compLabel(r.comp) : '\u2014'),
          roundPastWindow(r, [], zoneToday) && !roundLocked(r, [], zoneToday, openUntil[r.id]) && h('span', { class: 'past-lock' }, 'Open for editing'),
          (alsoOf(r).length || !r.published) ? h('span', { class: 'past-note' }, [...alsoOf(r), ...(r.published ? [] : ['Not published'])].join(' \u00b7 ')) : null),
        h('span', { class: 'past-n' }, `${st.filled || 0}/${st.needed || 0}`, h('span', { class: 'past-slots' }, ' slots')),
        h('span', { class: 'past-go', 'aria-hidden': 'true' }, ICONS.chevron()))); };
    setChildren(body,
      past.length ? h('div', { class: 'past-tools' }, seasons.length > 1 ? pick : h('strong', { class: 'past-one-season' }, seasons[0].name), filterButton(nOn, openFilter)) : null,
      !past.length ? emptyState('No past allocations yet', 'A round moves here once its last day has passed, if it was published or had umpires allocated.') : h('section', { class: 'card past-rounds' },
        past.length > 0 && !shown.length && h('div', { class: 'past-empty' }, h('p', { class: 'muted' }, 'No rounds match the filter.'),
          h('button', { type: 'button', class: 'btn small', onclick: () => { pastUi.comp = []; pastUi.round = []; draw(); } }, 'Clear filter')),
        months.map(({ m, rounds }) => [h('h3', { class: 'past-month' }, sameYear ? m.replace(/ \d{4}$/, '') : m),
          h('ul', { class: 'plain' }, rounds.map(row))])));
  };
  draw();
  return wrap;
}

// ---------------------------------------------------------------------------
// Allocation board
// ---------------------------------------------------------------------------

const OPEN_GRADES = new Set();                   // round ids whose grade picker opens as soon as the board does (tapped "Choose Grades" on a tile)
const DRAFTS = new Map();                         // round id → unsaved board changes (see viewBoard)
export async function viewBoard(ctx, rid) {
  const { store } = ctx;
  const mayPublish = can(ctx.S, 'publish');                    // without it: allocate and save; an admin who can publish sends it out
  // What does not change when the board is brought up to date is read at the same time, so the page is ready sooner.
  const early = Promise.all([store.listUmpires(), store.listRounds()]);
  try { await applyWithdrawals(store); } catch (e) { console.error('dropouts', e); }               // anyone who pulled out, first
  try { await applyPlayerUmpires(store, { today: todayLocal(), enabled: puEnabled(store) }); } catch (e) { console.error('player umpires', e); }   // games members chose themselves
  const [{ round, availList }, games, [umpires, rounds], settings] = await Promise.all([roundAndAnswers(store, rid), store.listGames(rid), early, store.getSettings()]);
  if (!round) return h('p', { class: 'notice warn' }, 'Round not found.');
  // A week after its last day the round is locked; only then is it worth asking whether a Full Admin has opened it again.
  const pastWindow = roundPastWindow(round, games, nowIn(orgZone(store.org)).date);
  const reopenUntil = pastWindow ? await store.getRoundReopen(rid).catch(e => { console.error('round reopen', e); return null; }) : null;
  const locked = pastWindow && roundLocked(round, games, nowIn(orgZone(store.org)).date, reopenUntil);
  // Anyone with availability can be picked (non-members in a group of their own); suspended or rejected
  // people are never offered, whatever their availability says.
  const pickable = umpires.filter(u => !barred(u));
  const B = { ui: { grades: false, warns: false }, round, games, umpires: pickable, settings, availByEmail: Object.fromEntries(availList.map(a => [a.email, a])) };
  const { claimOf, chosenGames } = claimsFrom(availList, umpires, puEnabled(store), settings);   // games player umpires chose: they come first
  // A game is a player umpire game only while someone has chosen it or is in it as one. Tidy up any
  // left marked from a choice that has since been given back.
  const puIn = g => Object.values(g.alloc || {}).some(arr => (arr || []).some(a => a && a.pu));
  for (const g of locked ? [] : games) {                  // a locked round is left exactly as it is
    if (!(g.puOnly || g.puGame) || chosenGames.has(g.id) || puIn(g)) continue;
    const anyone = Object.values(g.alloc || {}).some(arr => (arr || []).some(Boolean));
    if (g.puOnly && !anyone) { g.slots = 0; g.puOnly = false; }
    g.puGame = false;
    await store.saveGame(rid, g);
  }
  // Picking umpires is kept on this device until the officer presses Save or Publish: nothing goes to the cloud (and nothing is
  // checked against other people's changes) before then. What is kept is only the board's own fields of each game, plus the game as it
  // was first read, so that Save can tell what someone else changed in the meantime.
  // Kept for as long as the page is open (moving between the round's tabs keeps them); refreshing the browser starts again from
  // the last saved draft or the published version.
  const drafts = (DRAFTS.has(rid) ? DRAFTS : DRAFTS.set(rid, { games: {}, bases: {} })).get(rid);
  const persistDraft = () => {};
  const mineOf = g => ({ alloc: structuredClone(g.alloc || {}), slots: g.slots, changeNote: g.changeNote || '' });
  const unsaved = () => Object.keys(drafts.games).length || ((B && B.round && B.round.needsSave) ? 1 : 0);     // needsSave: a player umpire was put on or taken off a saved board
  // The saved games with this device's unsaved changes laid over them.
  const overlay = list => {
    for (const id of Object.keys(drafts.games)) {
      const g = list.find(x => x.id === id);
      if (!g) { delete drafts.games[id]; delete drafts.bases[id]; continue; }                // the game is gone: nothing to keep
      Object.assign(g, structuredClone(drafts.games[id]));
      if (store.setGameBase) store.setGameBase(rid, drafts.bases[id]);                     // changes by others are told apart from this copy
    }
    persistDraft();
    return list;
  };
  overlay(games);
  const hadDrafts = unsaved() > 0;
  // An umpire who has a later day of an earlier round's multi-day game (a Two Day game's second day lands in this round's week) is
  // busy that day here too, even if this round's game that day lasts one day: those earlier games count towards who is free.
  const myDates = new Set(games.flatMap(g => (g.days || []).map(d => d.date)));
  const carried = [];
  for (const r of rounds) {
    if (r.id === rid || !r.season || !round.season || r.season.id !== round.season.id) continue;
    if (!(r.starts || []).some(x => (x.later || []).some(d => myDates.has(d)))) continue;
    try { carried.push(...(await store.listGames(r.id)).filter(g => !g.removed && (g.days || []).some(d => myDates.has(d.date)))); } catch (e) { console.error('earlier round', e); }
  }
  const otherStats = rounds.filter(r => r.id !== rid && r.season && round.season && r.season.id === round.season.id).map(r => r.stats);
  const wrap = h('div', { class: 'assign-board su-redesign' });
  const FIXTURE_NOTE = /^(Teams changed|Ground:|Date\/time:)/, seenNotes = new Map(), seenSave = [];

  // Every change to the allocation is stamped, so the board can say whether what umpires can see is current.
  const applyStats = () => { const patch = { ...summarise(B.games), changedAt: changedStamp(B.round, B.games) }; Object.assign(B.round, patch); return patch; };
  const persistStats = async () => { const patch = applyStats(); await store.saveRound({ id: rid, ...patch }); };
  if (hadDrafts) applyStats();                   // unsaved changes already count towards "changed since published"
  // Only the grades the officer picked are listed; the rest of the competition stays out of the way.
  // Games taken out (replaced by an upload, or gone from PlayHQ) are not shown: the upload's check already listed them.
  const visible = () => B.games.filter(g => !g.removed && isPicked(g));
  // Redrawing keeps the screen where it was: whatever the officer was working on (the box they just used, else the first one in
  // view) stays at the same place on the screen, even when something above it appears or disappears (the warnings box, the chips).
  const draw = () => {
    const y = window.scrollY, act = document.activeElement;
    const slots = () => [...wrap.querySelectorAll('select.slot')];
    const anchor = act && act.matches && act.matches('select.slot') ? act : slots().find(s => { const t = s.getBoundingClientRect().top; return t >= 0 && t < innerHeight; });
    const key = anchor && anchor.getAttribute('aria-label'), top = anchor ? anchor.getBoundingClientRect().top : 0, had = anchor === act;
    setChildren(wrap, build());
    if (B.edit) refreshEdit();               // the editing bar is drawn afresh: its count and notes follow
    window.scrollTo(0, y);
    const now = key && slots().find(s => s.getAttribute('aria-label') === key);
    if (now) {
      const d = now.getBoundingClientRect().top - top;
      if (Math.abs(d) > 0.5) window.scrollBy(0, d);
      if (had) now.focus({ preventScroll: true });
    }
  };
  const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { console.error(e); toast(e, 'err'); draw(); } };

  // A "no longer available" note goes as soon as the officer puts someone new in that game.
  const DROPOUT = / is no longer available on /;
  const newPeople = (g, alloc) => Object.entries(alloc || {}).some(([date, arr]) => {
    const had = new Set(((g.alloc || {})[date] || []).filter(Boolean).map(a => a.p));     // someone new on that day
    return (arr || []).some(a => a && !had.has(a.p));
  });
  // A change is made here at once and kept on this device; the cloud hears about it at Save or Publish.
  function touch(g, before) {
    telemetry.begin('board_started');
    if (!drafts.bases[g.id]) drafts.bases[g.id] = before;
    drafts.games[g.id] = mineOf(g);
    persistDraft();
  }
  async function writeGame(g, patch) {
    if (patch.alloc && DROPOUT.test(g.changeNote || '') && newPeople(g, patch.alloc)) patch = { ...patch, changeNote: '' };
    const before = structuredClone(g);
    Object.assign(g, patch);
    touch(g, before);
    applyStats();
  }
  // Dismissing a note is not a change to the board: it is saved on its own and the button stays as it was. (A game that already has
  // unsaved changes just loses the note with them.)
  async function dismissNote(g) {
    seenNotes.delete(g.id);
    if (!g.changeNote) return;
    g.changeNote = '';
    if (!drafts.games[g.id]) await store.saveGame(rid, { ...g });
  }
  function writeGameFast(g, patch) {
    if (patch.alloc && DROPOUT.test(g.changeNote || '') && newPeople(g, patch.alloc)) patch = { ...patch, changeNote: '' };
    const before = structuredClone(g);
    Object.assign(g, patch);
    touch(g, before);
    applyStats();                                  // the counts and the "changed since published" note follow at once too
    draw();
    return Promise.resolve();
  }
  // Everything on the board read again from the cloud, so what others changed (even where it did not clash with this device's
  // changes) shows up. Used right after Save and Publish, when nothing is waiting on this device any more.
  async function reloadFromCloud() {
    if (store.refreshData) store.refreshData();
    const [fresh, round_, av, um] = await Promise.all([
      store.listGames(rid), store.getRound(rid), store.listAvailability((round.season && round.season.id) || 'manual'), store.listUmpires()]);
    B.games = overlay(fresh);
    if (round_) B.round = round_;
    B.availByEmail = Object.fromEntries(av.map(a => [a.email, a]));
    B.umpires = um.filter(u => !barred(u));
  }
  // Before Publish or Re-publish: has another admin changed the allocation since this board was opened? Their changes would go to
  // umpires too, so they are listed (fixture, day, slot, who put whom there) first, and the officer chooses.
  async function othersChanges() {
    const fresh = await (store.fromNetwork ? store.fromNetwork(() => store.listGames(rid)) : store.listGames(rid));
    const out = [];
    let by = '';
    for (const f of fresh) {
      const g = B.games.find(x => x.id === f.id);
      if (!g || f.removed || !isPicked(f)) continue;
      const who = (f.allocBy && f.allocBy.name) || 'Another admin';
      const dates = new Set([...Object.keys(g.alloc || {}), ...Object.keys(f.alloc || {})]);
      for (const date of [...dates].sort()) {
        const a = (g.alloc || {})[date] || [], b = (f.alloc || {})[date] || [];
        for (let i = 0; i < Math.max(a.length, b.length); i++) {
          const x = a[i] && a[i].p, y = b[i] && b[i].p;
          if (x === y) continue;
          by = by || who;
          out.push(`${gradeShort(f.grade)} ${f.home.name} v ${f.away.name}, ${fmtDay(date)}, umpire ${i + 1}: ${who} ${y ? `put ${b[i].n} there` : 'emptied it'}.`);
        }
      }
    }
    return { lines: out, by };
  }
  async function confirmOthersChanges() {
    const { lines, by } = await othersChanges();
    if (!lines.length) return true;
    const go = await ask([`${by} changed this board after you opened it.`, ...lines,
      isAppMode() ? 'Publish with their changes, or look at them first?' : 'OK publishes with their changes. Cancel shows them on the board first.'].join('\n\n'),
      { ok: 'Publish anyway', cancel: 'Review changes', title: 'Changed by someone else' });
    if (!go) { await reloadFromCloud(); draw(); }
    return go;
  }
  // What the round says of itself (saved, published) shows on the board only once the database has it: a save that fails leaves the
  // board as it was, never "Published" when umpires see nothing.
  const saveRoundState = async patch => { await store.saveRound({ id: rid, ...patch }); Object.assign(B.round, patch); };
  // Publishing: the database looks at everyone's answer once more, in the same step (ALC-4). Someone who has said no since stops it, until the
  // admin says they have checked with them. Who or where different by then: shown again. Cancel leaves the board, and what umpires see, as they were.
  async function publishNow() {
    for (let turn = 0, agreed = null; turn < 8; turn++) {
      const shown = publishedSnapshot(B.games);
      const r = await store.publishRound(rid, shown, publishChecks(B.games), agreed);
      if (r.published) { const now = await store.getRound(rid); if (now) B.round = now; return true; }
      if (r.changed) {                            // someone else has changed who is on a game in this very moment
        agreed = null;
        if (!await confirmOthersChanges()) return false;
        await reloadFromCloud(); continue;
      }
      if (!await confirmUnavailable(r.unavailable)) { await reloadFromCloud(); return false; }
      agreed = r.mark;
    }
    throw new Error('This board keeps changing, so it was not published. Reload the page and try again.');
  }
  // Each umpire who has said no, with their games and days: [{ name, games: ['U14: A v B, Sat 9 Jan'] }]. Back to the board is the answer given by doing nothing.
  const confirmUnavailable = list => {
    const by = new Map();
    for (const { game, day, p } of [...list].sort((a, b) => a.day.localeCompare(b.day))) {
      const g = B.games.find(x => x.id === game), a = g && allocFor(g, day).find(x => x && x.p === p);
      if (!by.has(p)) by.set(p, { name: (a && a.n) || 'An umpire', games: [] });
      if (g) by.get(p).games.push(`${gradeShort(g.grade)}: ${g.home.name} v ${g.away.name}, ${fmtDay(day)}`);
    }
    return confirmNo([...by.values()]);
  };
  let statsDue = false;                       // games were saved, the round's counts not yet: the next save finishes it
  // Save: send this device's changes to the cloud, checking each game against what others have saved since it was read.
  // Only a field both people changed asks anything. Returns how many games were saved.
  async function saveDraft() {
    let n = 0;
    for (const id of Object.keys(drafts.games)) {
      const g = B.games.find(x => x.id === id);
      if (!g) { delete drafts.games[id]; delete drafts.bases[id]; persistDraft(); continue; }
      let res;
      g.allocBy = { email: ctx.S.user.email, name: (ctx.S.umpire && ctx.S.umpire.name) || ctx.S.user.email, at: new Date().toISOString() };     // who saved it, so a clash can name them
      if (DROPOUT.test(g.changeNote || '')) g.changeNote = '';
      try { res = await store.saveGame(rid, { ...g }); }
      catch (e) {
        if (e && e.reload) { delete drafts.games[id]; delete drafts.bases[id]; persistDraft(); if (!e.quiet) await reloadFromCloud().then(draw).catch(() => {}); }     // they chose the other person's version, or the game is gone
        throw e;
      }
      if (res && res.theirs) Object.assign(g, res.merged);
      delete drafts.games[id]; delete drafts.bases[id]; persistDraft();
      n++; statsDue = true;
    }
    // "<name> is no longer available on <day>": the officer has seen it by the time the board is saved or published, so it goes.
    for (const g of B.games) {
      if (!DROPOUT.test(g.changeNote || '')) continue;
      g.changeNote = ''; seenNotes.delete(g.id);
      await store.saveGame(rid, { ...g });
    }
    if (statsDue || (B.round && B.round.needsSave)) {
      if (statsDue) await persistStats();
      await saveRoundState({ savedAt: new Date().toISOString(), needsSave: false });       // the main Allocate page tells who answered after this
      statsDue = false;
    }
    return n;
  }

  async function setAlloc(g, date, i, entry) {
    const alloc = structuredClone(g.alloc || {});
    const arr = (alloc[date] ||= []);
    while (arr.length <= i) arr.push(null);
    arr[i] = entry;
    await writeGameFast(g, { alloc });
  }


  // The player umpires who chose this game for this day.
  const claimantsOf = (g, date) => B.umpires.filter(u => claimOf(u.pid, date, compKeyOf(g)) === g.id);

  function collectWarnings() {
    const busy = buildBusyMap([...B.games, ...carried]), out = [];
    for (const g of visible()) {
      if (g.removed) continue;
      for (const d of g.days) {
        allocFor(g, d.date).forEach((a, i) => {
          if (!a) return;
          const u = B.umpires.find(x => x.pid === a.p);
          if (!u) { out.push({ g, d, text: `${a.n}: umpire not found in the umpire list` }); return; }
          const w = assignmentWarnings({ game: g, date: d.date, slotIndex: i, umpire: u, availByEmail: B.availByEmail, busy, claimOf, claimants: claimantsOf(g, d.date) });
          if (w.length) out.push({ g, d, text: `${u.name}: ${w.join('; ')}` });
        });
      }
    }
    return out;
  }

  // The warning sign: hovering shows the reasons on a laptop; tapping (or Enter) opens a small box with them, which closes by
  // itself after a few seconds, or when you tap elsewhere, scroll or press Escape.
  let openWarn = null;
  function warnIcon(msgs) {
    const icon = h('button', { type: 'button', class: 'warn-icon', title: msgs.join('\n'), 'aria-label': `Warning: ${msgs.join('. ')}` }, '\u26a0');
    icon.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      const wasMine = openWarn && openWarn.icon === icon;
      if (openWarn) openWarn.close();
      if (wasMine) return;
      const pop = h('div', { class: 'warn-pop', role: 'status' }, msgs.map(m => h('div', {}, m)));
      document.body.append(pop);
      const r = icon.getBoundingClientRect(), pw = pop.offsetWidth;
      pop.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - pw / 2, innerWidth - pw - 8))}px`;
      pop.style.top = `${Math.min(r.bottom + 6, innerHeight - pop.offsetHeight - 8)}px`;
      const timer = setTimeout(() => cur.close(), 6000);
      const away = ev => { if (!pop.contains(ev.target)) cur.close(); };
      const esc = ev => { if (ev.key === 'Escape') cur.close(); };
      const cur = openWarn = { icon, close() {
        clearTimeout(timer); pop.remove(); openWarn = null;
        document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc); removeEventListener('scroll', cur.close, true);
      } };
      document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc); addEventListener('scroll', cur.close, true);
    };
    return icon;
  }

  // The umpire list for one slot on a phone: a sheet over the lower part of the screen, with a search box.
  function pickerSheet({ title, sub, groups, opts, label, cur, sel }) {
    const dlg = h('dialog', { class: 'pick-sheet', 'aria-label': title });
    const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
    const choose = pid => { close(); if ((sel.value || '') === pid) return; sel.value = pid; sel.dispatchEvent(new Event('change')); };
    const q = h('input', { type: 'search', class: 'pick-q', placeholder: 'Search umpires', 'aria-label': 'Search umpires', autocomplete: 'off' });
    const list = h('div', { class: 'pick-list' });
    const row = (name, subText, pid, dim) => h('button', { type: 'button', class: 'pick-row' + (dim ? ' dim' : '') + ((cur ? cur.p : '') === pid ? ' on' : ''), onclick: () => choose(pid) },
      h('span', {}, h('span', { class: 'pn' }, name), subText && h('span', { class: 'ps' }, subText)), h('span', { class: 'pr', 'aria-hidden': 'true' }));
    const draw = () => {
      const t = q.value.trim().toLowerCase(), kids = [];
      if (!t) kids.push(row('\u2014 Unallocated \u2014', 'Clear this slot', '', false));
      if (cur && !opts.some(o => o.umpire.pid === cur.p) && (!t || cur.n.toLowerCase().includes(t))) kids.push(row(`${cur.n} (inactive)`, '', cur.p, false));
      for (const [k, name] of groups) {
        const items = opts.filter(o => o.group === k && (!t || o.umpire.name.toLowerCase().includes(t)));
        if (!items.length) continue;
        kids.push(h('div', { class: 'pick-head' }, name));
        items.forEach(o => kids.push(row(o.umpire.name, o.elsewhere ? 'Player umpire elsewhere' : '', o.umpire.pid, k === 'unavailable' || k === 'allocated' || k === 'none')));
      }
      if (!kids.length) kids.push(h('p', { class: 'muted pick-none' }, 'No umpire matches'));
      setChildren(list, ...kids);
    };
    q.addEventListener('input', draw);
    dlg.append(h('span', { class: 'pick-grip', 'aria-hidden': 'true' }),
      h('div', { class: 'pick-top' }, h('div', {}, h('strong', {}, title), h('div', { class: 'muted' }, sub)),
        h('button', { type: 'button', class: 'pick-x', 'aria-label': 'Close', onclick: close }, '\u2715')),
      h('div', { class: 'pick-qwrap' }, q), list);
    dlg.addEventListener('click', e => { if (e.target === dlg) close(); });         // the dimmed area above the sheet
    dlg.addEventListener('close', () => dlg.remove());
    draw(); document.body.append(dlg); dlg.showModal();
    const on = list.querySelector('.pick-row.on'); if (on) on.scrollIntoView({ block: 'center' });
  }

  function slotSelect(g, date, i, busyMap, loads) {
    const cur = allocFor(g, date)[i];
    const opts = slotOptions({ game: g, date, slotIndex: i, umpires: B.umpires, availByEmail: B.availByEmail, busy: busyMap, loads, claimOf, pending: u => renewalPending(store.org, u) });
    const multi = g.days.length > 1;
    // Two-day games: umpires free on every day come first, so one pick can cover both days.
    const GROUPS = multi
      ? [['chosen', 'Player umpire (chose this game)'], ['both', 'Available both days'], ['ok', 'Available this day only'], ['nonmember', 'Available non-member'], ['allocated', 'Already allocated'], ['none', 'No response yet'], ['unavailable', 'Unavailable']]
      : [['chosen', 'Player umpire (chose this game)'], ['ok', 'Available'], ['nonmember', 'Available non-member'], ['allocated', 'Already allocated'], ['none', 'No response yet'], ['unavailable', 'Unavailable']];
    const label = o => `${o.umpire.name}${o.elsewhere ? ' · player umpire elsewhere' : ''}`;
    const sel = h('select', { class: 'slot' + (cur ? '' : ' empty'), 'aria-label': `Umpire ${i + 1}, ${gradeShort(g.grade)} ${g.home.name}, ${fmtDay(date)}`,
      onchange: guard(async () => {
        const u = B.umpires.find(x => x.pid === sel.value);
        if (!u) { await setAlloc(g, date, i, null); return; }
        // Picking someone for Day 1 of a two-day game also fills the empty later days when that
        // umpire is free and clean there. Day 2 can still be changed on its own.
        const alloc = structuredClone(g.alloc || {});
        // Putting a player umpire back in the game they chose marks them as the player umpire again.
        const put = (dt) => { const arr = (alloc[dt] ||= []); while (arr.length <= i) arr.push(null); arr[i] = claimOf(u.pid, dt, compKeyOf(g)) === g.id ? { p: u.pid, n: u.name, pu: true } : { p: u.pid, n: u.name }; };
        put(date);
        const cleanPick = !assignmentWarnings({ game: g, date, slotIndex: i, umpire: u, availByEmail: B.availByEmail, busy: busyMap, claimOf }).length;
        if (cleanPick && g.days.length > 1 && date === g.days[0].date) {
          for (const d of g.days.slice(1)) {
            if (allocFor(g, d.date)[i]) continue;
            if (!assignmentWarnings({ game: g, date: d.date, slotIndex: i, umpire: u, availByEmail: B.availByEmail, busy: busyMap, claimOf }).length) { put(d.date); }
          }
        }
        await writeGameFast(g, { alloc });
      }) },
    h('option', { value: '' }, '— unallocated —'),
    GROUPS.map(([k, name]) => {
      const items = opts.filter(o => o.group === k);
      return items.length > 0 && h('optgroup', { label: name }, items.map(o => h('option', { value: o.umpire.pid, selected: !!cur && cur.p === o.umpire.pid }, label(o))));
    }));
    if (cur && !opts.some(o => o.umpire.pid === cur.p)) sel.append(h('option', { value: cur.p, selected: true }, `${cur.n} (inactive)`));
    if (cur) sel.title = cur.n;                                    // the full name, when a long one is cut short
    const warn = cur ? (() => {
      const u = B.umpires.find(x => x.pid === cur.p);
      return u ? assignmentWarnings({ game: g, date, slotIndex: i, umpire: u, availByEmail: B.availByEmail, busy: busyMap, claimOf, claimants: claimantsOf(g, date) }) : ['Umpire not in list'];
    })() : [];
    // What shows is a plain field with the person's initials and name; the phone's own list still opens on a tap,
    // because the real picker lies invisibly over it.
    const ini = cur ? (cur.n || '').split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() : '';
    // On a phone the phone's own list would fill the screen with no way out but picking someone, so a sheet of ours opens
    // instead: it can be closed (the X, a tap above it, or the back swipe) and searched. It hands the choice to the same <select>.
    const phone = typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches;
    const hit = phone && h('button', { type: 'button', class: 'slot-hit', 'aria-label': sel.getAttribute('aria-label') + (cur ? ': ' + cur.n : ': unallocated'),
      onclick: () => pickerSheet({ title: `Umpire ${i + 1}`, sub: `${gradeShort(g.grade)} ${g.home.name} \u00b7 ${fmtDay(date)}`, groups: GROUPS, opts, label, cur, sel }) });
    if (phone) sel.tabIndex = -1;
    const face = h('div', { class: 'slot-face' + (phone ? ' sheet' : '') + (cur ? '' : ' empty') + (warn.length ? ' warned' : '') },
      cur && h('span', { class: 'ini', 'aria-hidden': 'true' }, ini),
      h('span', { class: 'nm', 'aria-hidden': 'true' }, cur ? cur.n : 'Unallocated'),
      h('span', { class: 'caret', 'aria-hidden': 'true' }, '\u25be'), sel, hit);
    return h('div', { class: 'slot-wrap' }, face,
      // The tag follows the person, not the entry: it shows whenever the one who chose this game is in it.
      cur && (cur.pu || claimOf(cur.p, date, compKeyOf(g)) === g.id) && h('span', { class: 'chip pu', title: 'Chose this game themselves' }, 'Player umpire'),
      warn.length > 0 && warnIcon(warn));
  }

  // Games added manually from this board that fall in its week are shown at once: their grade is ticked in Select grades,
  // as if the officer had ticked it (so its other games this week show too).
  async function showAdded(added) {
    if (!Array.isArray(added) || !added.length) return;
    const ids = new Set(added.map(g => g.id));
    const [games, settings] = await Promise.all([store.listGames(rid), store.getSettings()]);
    const comp = B.round.comp || firstGroup();
    const grades = new Set(games.filter(g => ids.has(g.id) && !g.removed && compKeyOf(g) === comp).map(g => g.grade));
    if (!grades.size) return;
    const per = gr => (settings && settings.slotsByGrade && settings.slotsByGrade[gr]) || 1;
    const now = await needUmpires(store, rid, games, g => (g.removed || !grades.has(g.grade) || compKeyOf(g) !== comp ? null : { slots: g.slots || per(g.grade), puOnly: false }));
    if (now === games) return;
    await store.saveRound({ id: rid, ...summarise(now), changedAt: changedStamp(B.round, now) });
    await store.saveSettings(now => { const by = now.slotsByGrade || {}; return { slotsByGrade: { ...by, ...Object.fromEntries([...grades].map(gr => [gr, by[gr] || 1])) } }; });          // remembered for the next round, as Select grades does
  }

  // ---- Edit games: change or remove the games on this board, all in one list ----
  // ---- Edit games: the board itself turns into edit mode (no pop-up) ----
  // Each game's teams and ground become boxes (its date and start stay as they are); a bin removes a game, Undo brings it back. The umpire boxes are
  // greyed until Save changes or Cancel, so editing and allocating never mix. Umpires stay on an edited game.
  const onIt = g => onGame(g).map(a => a.n);
  const origOf = g => ({ home: g.home.name, away: g.away.name, ground: g.ground || '' });
  const editedHere = id => { const { was, now } = B.edit, w = was[id], n = now.get(id); return ['home', 'away', 'ground'].some(k => w[k] !== n[k]); };
  const editCounts = () => {
    const E = B.edit; let edited = 0;
    for (const g of B.games) if (E.now.has(g.id) && !E.gone.has(g.id) && editedHere(g.id)) edited++;
    return { edited, removed: E.gone.size };
  };
  // Leaving the board with edits not saved asks first (a link inside the app), or the browser asks (refresh, closing the tab).
  const editDirty = () => { if (!B.edit) return false; const { edited, removed } = editCounts(); return edited + removed > 0; };
  const onUnload = e => { if (editDirty()) { e.preventDefault(); e.returnValue = ''; } };
  const onLink = e => {
    const a = e.target.closest && e.target.closest('a[href^="/"]');
    if (!a || !editDirty() || !document.contains(wrap)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    ask('Leave without saving your changes to the games?', { ok: 'Leave', danger: true }).then(yes => { if (yes) { stopEdit(false); navigate(a.getAttribute('href')); } });
  };
  function startEdit() {
    const list = visible().filter(g => g.days && g.days.length);
    if (!list.length) { toast('No games on this board to edit', 'err'); return; }
    // was: what this page showed when editing began, to tell what someone else changes meanwhile.
    B.edit = { now: new Map(list.map(g => [g.id, origOf(g)])), was: Object.fromEntries(list.map(g => [g.id, { ...origOf(g), on: onGame(g).map(a => a.p) }])), gone: new Set(), ui: {} };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onLink, true);
    draw();
    refreshEdit();
  }
  function stopEdit(redraw = true) {
    B.edit = null;
    window.removeEventListener('beforeunload', onUnload);
    document.removeEventListener('click', onLink, true);
    if (redraw) draw();
  }
  // The bar's count, Save changes and the note about who is on a game being removed, without redrawing the board (typing keeps its place).
  function refreshEdit() {
    const E = B.edit; if (!E || !E.ui.counts) return;
    const { edited, removed } = editCounts(), n = edited + removed;
    for (const c of E.ui.counts) {
      c.textContent = n ? `${n} change${n === 1 ? '' : 's'}` : 'No changes yet';
      c.title = [edited && `${edited} game${edited === 1 ? '' : 's'} edited`, removed && `${removed} removed`].filter(Boolean).join(', ');
    }
    for (const b of E.ui.saves) b.disabled = !n;
    const lines = B.games.filter(g => E.gone.has(g.id)).map(g => {
      const who = onIt(g);
      return who.length ? h('p', {}, h('b', {}, who.join(', ')), ` ${who.length === 1 ? 'is' : 'are'} on ${g.home.name} v ${g.away.name}. Removing it takes ${who.length === 1 ? 'them' : 'them all'} off; once you re-publish, they no longer see it.`)
        : h('p', {}, `Removing ${g.home.name} v ${g.away.name}: nobody is on it.`);
    });
    setChildren(E.ui.warn, ...lines); E.ui.warn.hidden = !lines.length;
  }
  async function saveEdit() {
    const E = B.edit;
    const list = B.games.filter(g => E.now.has(g.id));
    // Every game needs both teams: each empty box is marked.
    if (!markFields([...document.querySelectorAll('.eg-home input:not(:disabled), .eg-away input:not(:disabled)')].filter(i => !i.value.trim()).map(i => [i, '']))) return;
    const edits = {};
    for (const g of list) {
      if (E.gone.has(g.id)) continue;
      const c = E.now.get(g.id);
      if (!editedHere(g.id)) continue;
      edits[g.id] = { home: c.home.trim(), away: c.away.trim(), ground: c.ground.trim() };
    }
    const { edited, removed } = editCounts();
    await saveDraft();
    // Changed by someone else meanwhile: what is there now is shown first. Going back keeps the board in edit mode, with everything entered.
    const overTheirs = (lines, by) => ask([`${by || 'Someone else'} changed ${lines.length === 1 ? 'this' : 'these'} after you started editing.`, ...lines].join('\n\n'), { ok: 'Save mine', cancel: 'Go back', title: 'Changed by someone else' });
    const lost = await saveGameEdits(store, { rid, edits, removals: [...E.gone], was: E.was, ask: overTheirs });
    await followGameEdits(store, { season: { id: (B.round.season && B.round.season.id) || 'manual' }, edits });     // a player umpire's choice shows the new details
    const n = edited - lost.length;
    toast([n && `${n} game${n === 1 ? '' : 's'} saved`, removed && `${removed} removed`, lost.length && `${lost.join(', ')}: taken off the board by someone else, so not changed`].filter(Boolean).join(', '), lost.length ? 'warn' : 'ok');
    stopEdit(false);
    await reloadFromCloud(); draw();
  }
  function editBar() {
    const E = B.edit;
    const counts = [h('span', { class: 'eg-count' }), h('span', { class: 'eg-count' })];
    const saves = [];
    const saveBtn = () => { const b = h('button', { class: 'btn primary', type: 'button' }, 'Save changes'); b.onclick = busy(b, guard(saveEdit)); saves.push(b); return b; };
    const cancel = () => h('button', { class: 'btn', type: 'button', onclick: guard(async () => {
      if (editDirty() && !await ask('Drop your changes to the games?', { ok: 'Drop changes', danger: true })) return;
      stopEdit();
    }) }, 'Cancel');
    const warn = h('div', { class: 'eg-warn', role: 'status', hidden: true });
    E.ui = { counts, saves, warn };
    return h('div', { class: 'eg-bar', role: 'region', 'aria-label': 'Editing games' },
      h('div', { class: 'eg-bar-top' },
        h('strong', {}, '✎ Editing games'),
        h('span', { class: 'eg-acts' }, counts[0], cancel(), saveBtn())),
      warn,
      // On a phone, Cancel and Save changes stay at the bottom of the screen.
      h('div', { class: 'eg-dock' }, counts[1], cancel(), saveBtn()));
  }
  function editRow(g, normal) {
    const E = B.edit, off = E.gone.has(g.id);
    const field = (k, label, cls) => {
      const val = E.now.get(g.id)[k], before = origOf(g)[k];
      const inp = h('input', { type: 'text', class: 'in' + (val !== before ? ' eg-ch' : ''), value: val, disabled: off, 'aria-label': `${label}, ${g.home.name} v ${g.away.name}`,
        oninput: e => {
          E.now.get(g.id)[k] = e.target.value;
          e.target.classList.toggle('eg-ch', e.target.value !== before);
          refreshEdit();
        } });
      return h('label', { class: 'eg-f ' + cls }, h('span', { class: 'eg-l' }, label), inp);
    };
    const act = off
      ? h('button', { class: 'link', type: 'button', onclick: () => { E.gone.delete(g.id); draw(); refreshEdit(); } }, 'Undo')
      : h('button', { class: 'icon-btn eg-bin', type: 'button', title: 'Remove this game', 'aria-label': `Remove ${g.home.name} v ${g.away.name}`, onclick: () => { E.gone.add(g.id); draw(); refreshEdit(); } }, FX_ICONS.bin());
    const ump = normal.querySelector('td.c-ump');
    const lock = h('div', { class: 'eg-lock', title: 'Umpires can be changed once you save or cancel the edits' }, ...ump.childNodes);
    lock.inert = true;
    return h('tr', { class: 'eg-row' + (off ? ' off' : '') },
      h('td', { class: 'c-grade' }, h('span', { class: 'chip grade' }, gradeShort(g.grade))),
      h('td', { class: 'c-fix' }, off ? h('div', { class: 'fixture' }, g.home.name, h('span', { class: 'muted' }, ' v '), g.away.name)
        : h('div', { class: 'eg-teams' }, field('home', 'Home team', 'eg-home'), h('span', { class: 'muted eg-v' }, 'v'), field('away', 'Away team', 'eg-away'))),
      h('td', { class: 'c-ground' }, !off && h('div', { class: 'eg-where' }, field('ground', 'Ground', 'eg-ground'),
        h('span', { class: 'muted eg-when' }, g.days.map(d => fmtDay(d.date)).join(' & '), g.days[0].time && ` · ${g.days[0].time}`))),
      h('td', { class: 'c-ump' }, lock),
      h('td', { class: 'c-eg' }, act));
  }

  // ---- past allocations: locked a week after the round's last day; a Full Admin can open it for 24 hours ----
  function lockBox() {
    const full = isFullAdmin(ctx.S);
    const change = (b, fn) => { b.onclick = busy(b, guard(async () => { await fn(); reloadBoard(); })); return b; };
    if (!locked) return h('div', { class: 'rep-lock open round-lock' },
      h('span', {}, h('strong', {}, 'Open for editing'), h('span', { class: 'muted small' }, ` until ${fmtWhen(reopenUntil)}`)),
      full && change(h('button', { type: 'button', class: 'btn small' }, 'Close editing now'), () => store.closeRound(rid)));
    return h('div', { class: 'rep-lock round-lock' },
      h('span', {}, h('strong', {}, 'Locked'), h('span', { class: 'muted small' }, ` since ${fmtDay(roundLockedFrom(B.round, B.games))}. ${full
        ? 'Allocations can be changed for a week after the last game.' : 'Allocations can be changed for a week after the last game. Ask a Full Admin to open it.'}`)),
      full && change(h('button', { type: 'button', class: 'btn small primary' }, 'Allow editing for 24 hours'),
        () => store.reopenRound(rid, new Date(Date.now() + REOPEN_HOURS * 3600e3).toISOString(), ctx.S.user && ctx.S.user.email)));
  }

  // ---- games a player umpire added themselves ----
  const sourceOf = x => (x.manual ? 'Added manually' : syncsFromPlayhq(store) ? 'PlayHQ' : 'Uploaded');
  const reloadBoard = () => navigate(`/round/${rid}`, { replace: true });
  function openMapAdded(g) {
    const day = g.days[0].date;
    const others = B.games.filter(x => x.id !== g.id && !x.removed && !x.addedBy && x.days.some(d => d.date === day))
      .map(x => ({ x, score: matchScore(g, x) })).sort((a, b) => b.score - a.score || compareGrades(a.x.grade, b.x.grade));
    let chosen = others[0] && others[0].score > 4 ? others[0].x.id : null;
    const q = h('input', { type: 'search', class: 'in', placeholder: `Search games on ${fmtDay(day)}`, 'aria-label': 'Search games', oninput: () => drawList() });
    const list = h('div', { class: 'map-games', role: 'radiogroup', 'aria-label': 'Games on the board' });
    const go = h('button', { class: 'btn primary', type: 'button', disabled: !chosen }, `Move ${(g.addedBy && g.addedBy.name || 'them').split(' ')[0]} to this game`);
    const drawList = () => {
      const t = q.value.trim().toLowerCase();
      const shown = others.filter(({ x }) => !t || `${x.grade} ${x.home.name} ${x.away.name}`.toLowerCase().includes(t));
      setChildren(list, shown.length ? shown.map(({ x, score }, i) => h('label', { class: 'map-game' + (chosen === x.id ? ' on' : '') },
        h('input', { type: 'radio', name: 'map-to', checked: chosen === x.id, onchange: () => { chosen = x.id; go.disabled = false; drawList(); } }),
        h('span', { class: 'map-game-main' }, h('span', { class: 'chip grade' }, gradeShort(x.grade)), ' ', h('b', {}, `${x.home.name} v ${x.away.name}`),
          h('small', {}, [x.ground, x.days[0].time].filter(Boolean).join(' · '))),
        h('span', { class: 'chip src' }, sourceOf(x)),
        i === 0 && score > 4 && !t && h('span', { class: 'chip ok' }, 'Likely match')))
        : h('p', { class: 'muted' }, `No other games on ${fmtDay(day)} on this board.`));
    };
    drawList();
    const p = popup('map-added-pop', 'Map to game already in board', h('div', { class: 'map-added' },
      h('p', {}, `${g.addedBy.name || 'A player umpire'} added `, h('b', {}, `${gradeShort(g.grade)} · ${g.home.name} v ${g.away.name}`), `, ${fmtDay(day)}. If it’s a game already on the board, choose it: ${(g.addedBy.name || 'they').split(' ')[0]} moves onto it and the added copy is removed.`),
      q, list,
      h('div', { class: 'row-end' }, h('button', { class: 'btn', type: 'button', onclick: () => p.close() }, 'Cancel'), go)));
    go.onclick = busy(go, async () => {
      const target = others.find(o => o.x.id === chosen);
      if (!target) return;
      await mapAddedGame(store, { game: g, target: target.x, rid, seasonId: round.season && round.season.id });
      p.close();
      toast(`${g.addedBy.name || 'The player umpire'} moved to ${target.x.home.name} v ${target.x.away.name}`, 'ok');
      reloadBoard();
    });
  }
  function gameRow(g, busyMap, loads) {
    if (B.edit && B.edit.now.has(g.id)) { const E = B.edit; B.edit = null; const normal = gameRow(g, busyMap, loads); B.edit = E; return editRow(g, normal); }
    const n = slotCount(g);
    return h('tr', { class: (gradeShort(g.grade).length > 3 ? 'long-grade ' : '') + (n && allocFor(g, g.days[0].date).some(a => !a) ? 'needs' : '') },
      h('td', { class: 'c-grade' }, h('span', { class: 'chip grade' }, gradeShort(g.grade))),
      h('td', { class: 'c-fix' }, h('div', { class: 'fixture' }, g.home.name, h('span', { class: 'muted' }, ' v '), g.away.name),
        // Any game a player umpire chose (or is in as one), whether or not its grade is ticked.
        (g.puOnly || chosenGames.has(g.id) || Object.values(g.alloc || {}).some(arr => (arr || []).some(x => x && x.pu)))
          && h('div', null, h('span', { class: 'chip pu', title: g.puOnly ? 'A player umpire chose this game, so it stays on the board even though its grade is not ticked' : 'A player umpire chose this game' }, 'Player umpire game'),
            g.addedBy && h('span', { class: 'chip added-by', title: 'A player umpire added this game themselves' }, `Added by ${g.addedBy.name || 'a player umpire'}`)),
        // A game a player umpire added: say it is a game already on the board (its details are changed with Edit games).
        g.addedBy && h('div', { class: 'added-acts' },
          h('button', { class: 'link', type: 'button', onclick: () => openMapAdded(g) }, 'Map to game already in board')),
        (g.changeNote || seenNotes.get(g.id)) && h('div', { class: 'change' }, '✎ ', g.changeNote || seenNotes.get(g.id), ' ',
          h('button', { class: 'link', type: 'button', onclick: guard(async () => { await dismissNote(g); draw(); }) }, 'dismiss'))),
      h('td', { class: 'c-ground' }, mapsLink(g) ? h('a', { href: mapsLink(g), target: '_blank', rel: 'noopener' }, g.ground || '—') : (g.ground || '—'),
        g.days[0].time && h('span', { class: 'muted time' }, g.days[0].time)),
      // The umpires: one picker per place. The 2nd umpire's place holds a small dashed "+ person" button until
      // it is wanted; then it is the 2nd picker, with an × to take it away again (set on the first day for all days).
      h('td', { class: 'c-ump' }, n ? g.days.map((d, di) => h('div', { class: 'day-block' },
          g.days.length > 1 && h('div', { class: 'day-label' }, h('strong', {}, `Day ${d.day}`), ` · ${fmtDay(d.date)}`),
          h('div', { class: 'slots' },
            Array.from({ length: n }, (_, i) => slotSelect(g, d.date, i, busyMap, loads)),
            // The + and × sit in a side column of their own (later days keep a blank of the same size, so the pickers line up).
            n === 1 && (di === 0 ? h('button', { class: 'slot-add', type: 'button', 'aria-label': 'Add 2nd umpire', title: 'Add 2nd umpire', onclick: () => setUmpires(g, 2) },
              h('span', { 'aria-hidden': 'true' }, '+'), personIcon())
              : h('span', { class: 'slot-add spacer', 'aria-hidden': 'true' })),
            n === 2 && (di === 0 ? h('button', { class: 'slot-remove', type: 'button', 'aria-label': 'Remove 2nd umpire', title: 'Remove 2nd umpire', onclick: () => setUmpires(g, 1) }, '×')
              : h('span', { class: 'slot-remove spacer', 'aria-hidden': 'true' })))))
          : h('span', { class: 'muted' }, 'No umpire needed')));
  }
  // One umpire or two. Taking the 2nd away clears whoever was in that place, asking first if someone was.
  const setUmpires = (g, want) => guard(async () => {
    const alloc = structuredClone(g.alloc || {});
    if (want < 2) {
      const named = g.days.map(d => (alloc[d.date] || [])[1]).filter(Boolean);
      if (named.length && !await ask(`Take ${named[0].n} off as 2nd umpire${g.days.length > 1 ? ' (all days)' : ''}?`, { ok: 'Take off', danger: true })) return;
      for (const d of g.days) if (alloc[d.date]) alloc[d.date] = alloc[d.date].slice(0, 1);
    }
    await writeGame(g, { slots: want, alloc });
    draw();
  })();
  const personIcon = () => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'person-icon');
    svg.innerHTML = '<circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4.5 20c.8-3.8 3.8-6 7.5-6s6.7 2.2 7.5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
    return svg;
  };

  function build() {
    const loads = seasonLoads([...otherStats, recount(B.games)]);
    const busyMap = buildBusyMap([...B.games, ...carried]);
    const st = recount(B.games);
    const warnings = collectWarnings();
    const sections = groupSections(visible());

    // Publishing is a button, not a tick box, so the state is always readable:
    // never published → Publish; published and current → Published <when>; changed since → Re-publish.
    const pub = publishState(B.round);
    const publishBtn = h('button', { class: 'btn pub-main ' + (pub.key === 'live' ? '' : 'primary'), type: 'button', title: pub.label },
      pub.key === 'stale' ? 'Re-publish' : pub.key === 'live' ? pub.label : 'Publish');
    publishBtn.disabled = pub.key === 'live';
    publishBtn.onclick = busy(publishBtn, guard(async () => {
      publishBtn.textContent = pub.key === 'stale' ? 'Re-publishing…' : 'Publishing…';      // the tap shows at once
      if (!await confirmOthersChanges()) { publishBtn.textContent = pub.key === 'stale' ? 'Re-publish' : 'Publish'; return; }
      await saveDraft();                         // this device's changes are checked against others' and saved first
      await reloadFromCloud();                   // ...and what others changed comes in, so it is in what gets published
      // Umpires see this copy until the next publish; the officer can keep working on the board meanwhile.
      if (!await publishNow()) { publishBtn.textContent = pub.key === 'stale' ? 'Re-publish' : 'Publish'; draw(); return; }
      const left = recount(B.games).needed - recount(B.games).filled;
      toast((pub.key === 'stale' ? 'Re-published: umpires can see the changes' : 'Published: umpires can see their allocations')
        + (left > 0 ? ` (${left} place${left === 1 ? '' : 's'} still empty)` : ''), 'ok');
      draw();
    }));
    const draftBtn = h('button', { class: 'btn pub-main primary', type: 'button', title: 'Save these changes so other admins can see them. Umpires only see them once published.' }, 'Save for review');
    draftBtn.onclick = busy(draftBtn, guard(async () => {
      const n = await saveDraft();
      await reloadFromCloud();
      if (!B.round.draftSavedAt) await saveRoundState({ draftSavedAt: new Date().toISOString() });
      telemetry.step('board_saved');
      toast('Saved for review: other admins can see it. Umpires will not until it is published.', 'ok');
      draw();
    }));
    // Saved and nothing changed since (an admin who cannot publish): the button says it is done, so no action looks waiting.
    const isSaved = !unsaved() && !!B.round.draftSavedAt && !mayPublish && pub.key !== 'live';
    if (isSaved) {
      draftBtn.textContent = '\u2713 Saved for review';
      draftBtn.classList.remove('primary');
      draftBtn.disabled = true;
      draftBtn.title = 'Saved. Other admins can see it. An admin who can publish sends it to umpires.';
    }
    // What umpires can see, beside the button. Once published the button itself says so (Published <when>).
    const pubStatus = pub.key === 'live' ? null
      : h('span', { class: 'chip pub-status' + (pub.key === 'stale' ? ' warn' : '') }, pub.key === 'stale' ? 'Changes not published yet' : 'Not published to umpires yet');
    const unpublishBtn = h('button', { class: 'link', type: 'button' }, 'Unpublish');
    unpublishBtn.onclick = guard(async () => {
      if (!await ask('Hide these allocations from umpires again?', { ok: 'Unpublish', danger: true })) return;
      // Still saved for review (nothing changed): the button goes back to Publish, or Saved for review for an admin who cannot publish.
      await saveRoundState({ published: false, draftSavedAt: B.round.draftSavedAt || new Date().toISOString() });
      toast('Unpublished: umpires can no longer see this round');
      draw();
    });

    const toggle = (label, field, hint, confirmFn) => {
      const cb = h('input', { type: 'checkbox', checked: !!B.round[field], onchange: guard(async () => {
        if (cb.checked && confirmFn && !await ask(confirmFn())) { cb.checked = false; return; }
        await saveRoundState({ [field]: cb.checked });
        toast(`${label}: ${cb.checked ? 'on' : 'off'}`);
      }) });
      return h('label', { class: 'toggle' }, cb, h('span', {}, h('strong', {}, label), h('small', { class: 'muted' }, hint)));
    };

    const nGrades = new Set(visible().filter(g => !g.puOnly).map(g => g.grade)).size;      // grades ticked: a game kept only for a player umpire is not a ticked grade
    const gradesBtn = h('button', { class: 'btn', type: 'button', 'data-act': 'grades', onclick: () => openGradesModal({ store, round: B.round, chosenGames, onDone: async () => {
        // The picker has just saved how many umpires each game needs: that wins over a slot count kept in this device's unsaved edits.
        const saved = await store.listGames(rid);
        for (const g of saved) if (drafts.games[g.id]) { drafts.games[g.id].slots = g.slots; if (drafts.bases[g.id]) drafts.bases[g.id].slots = g.slots; }
        [B.settings, B.round] = await Promise.all([store.getSettings(), store.getRound(rid)]); B.games = overlay(saved); draw(); } }) },
      'Select grades', nGrades > 0 && h('span', { class: 'count' }, String(nGrades)));
    // Add games and Edit games sit with Select grades. Upload fixtures is on the Allocate page; PlayHQ games are changed in PlayHQ.
    const addBtn = h('button', { class: 'btn', type: 'button', onclick: () => openAddGames({ store, group: B.round.comp || (COMPS[0] || {}).key,
      onSaved: async added => { await showAdded(added); await reloadFromCloud(); draw(); } }) }, FX_ICONS.plus(), 'Add games');
    const editBtn = !syncsFromPlayhq(store) && h('button', { class: 'btn', type: 'button', onclick: startEdit }, '✎ Edit games');

    const clearBtn = h('button', { class: 'btn danger', type: 'button' }, 'Clear all');
    clearBtn.onclick = guard(async () => {
      for (const g of B.games) {
        if (!Object.keys(g.alloc || {}).length) continue;
        const before = structuredClone(g);
        g.alloc = {}; touch(g, before);
      }
      applyStats(); draw();
    });
    const pct = st.needed ? Math.round(100 * st.filled / st.needed) : 0;
    // Umpires allocated: of the people who said they are available for these games, how many have a game. Where there are two-day
    // games, those free on every day are counted apart from those free on only some of the days.
    const pools = (() => {
      const games = visible();
      const dates = [...new Set(games.flatMap(g => g.days.map(d => d.date)))].sort();
      const comps = [...new Set(games.map(g => compKeyOf(g)))];
      const heldOver = buildBusyMap(carried);            // already on a game of an earlier round that runs into these days
      const held = (u, d, c) => ((heldOver[availKey(c, d)] || {})[u.pid] || []).length > 0;
      const free = (u, d) => comps.some(c => (availStatus(B.availByEmail, u, c, d) === 'yes' || claimOf(u.pid, d, c)) && !held(u, d, c));      // said yes, or chose a game as a player umpire, and is not already on an earlier round's game that day
      const onDays = new Map();               // umpire -> the days they have a game on
      for (const g of games) for (const [d, arr] of Object.entries(g.alloc || {})) for (const x of (arr || [])) if (x) (onDays.get(x.p) || onDays.set(x.p, new Set()).get(x.p)).add(d);
      const who = B.umpires.map(u => ({ u, days: dates.filter(d => free(u, d)).length })).filter(x => x.days > 0);
      // Someone free on every day only counts once they have a game on every day: a game on just one of them is still work to do.
      const row = (label, list, both) => {
        const got = x => { const n = (onDays.get(x.u.pid) || new Set()).size; return both ? n >= dates.length : n > 0; };
        const kindOf = u => dates.some(d => comps.some(c => claimOf(u.pid, d, c))) ? 'player' : canUmpire(u) ? 'member' : 'non';
        return { label, of: list.length, n: list.filter(got).length, todo: list.filter(x => !got(x)).map(x => {
          const mine = [...(onDays.get(x.u.pid) || [])].sort();
          return { u: x.u, dates: dates.filter(d => free(x.u, d)), kind: kindOf(x.u), partial: mine }; }) };
      };
      if (!games.length) return [];
      if (!games.some(g => g.days.length > 1)) return [row('', who, false)];
      return [row('Both days', who.filter(x => x.days === dates.length), true), row('One day only', who.filter(x => x.days < dates.length), false)];
    })();
    // Tapping an umpires bar lists who is still without a game, in a window that closes on a tap outside it, the cross, or Escape.
    const showTodo = (p) => {
      const dlg = h('dialog', { class: 'modal todo-pop', 'aria-label': 'Not yet allocated' });
      const close = () => { dlg.close(); dlg.remove(); };
      const kinds = [['member', 'Members'], ['non', 'Non-members'], ['player', 'Player umpires']];
      const part = p.todo.filter(x => x.partial.length);      // two-day umpires with a game on only some of their days
      const groups = list => kinds.map(([k, t]) => [t, list.filter(x => x.kind === k).sort((a, b) => compareMembers(a.u, b.u))]).filter(([, l]) => l.length).map(([t, l]) => [
        h('p', { class: 'todo-sec' }, `${t} · ${l.length}`), ...l.map(x => h('div', { class: 'todo-row' }, x.u.name))]);
      const partSec = () => part.length ? [h('p', { class: 'todo-sec' }, `Allocated one day only · ${part.length}`), ...part.sort((a, b) => compareMembers(a.u, b.u)).map(x => h('div', { class: 'todo-row' }, x.u.name, h('span', { class: 'todo-on' }, ' · on ' + x.partial.map(d => fmtDay(d)).join(', '))))] : [];
      const days = [...new Set(p.todo.flatMap(x => x.dates))].sort();
      const body = p.label === 'One day only'
        ? days.map(d => [h('p', { class: 'todo-day' }, fmtDay(d)), ...groups(p.todo.filter(x => x.dates.includes(d)))])
        : [...groups(p.todo.filter(x => !x.partial.length)), ...partSec()];
      dlg.append(h('div', { class: 'todo-head' }, h('h2', {}, `${p.todo.length} not yet allocated${p.label ? ' · ' + p.label : ''}`),
        h('button', { type: 'button', class: 'todo-x', 'aria-label': 'Close', onclick: close }, '\u00d7')), h('div', { class: 'todo-list' }, body));
      dlg.addEventListener('click', e => { if (e.target === dlg) close(); });       // a tap on the dim area round the box
      dlg.addEventListener('close', () => dlg.remove());
      document.body.append(dlg); dlg.showModal();
    };
    const fillRow = (n, of, text, p) => h('div', Object.assign({ class: 'summary fill' + (of && n === of ? ' done' : '') + (p && p.todo.length ? ' tappable' : '') },
      p && p.todo.length ? { role: 'button', tabindex: '0', onclick: () => showTodo(p), onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showTodo(p); } } } : {}),
      h('div', { class: 'pbar', 'aria-hidden': 'true' }, h('span', { style: `width:${of ? Math.round(100 * n / of) : 0}%` })),
      h('span', {}, h('strong', {}, String(n)), text));
    const openOf = s => s.games.reduce((n, g) => n + (g.removed ? 0 : g.days.reduce((m, d) => m + allocFor(g, d.date).filter(a => !a).length, 0)), 0);
    return [
      ...roundHead(B.round, rid, '', isFullAdmin(ctx.S)),
      h('div', { class: 'su-toolbar home-head' }, h('span', { class: 'su-toolbar-sub' }, B.round.season && B.round.season.name)),
      pastWindow && lockBox(),
      B.edit && editBar(),
      !B.edit && !locked && h('div', { class: 'board-tools' },
        h('div', { class: 'actions' }, gradesBtn, addBtn, editBtn, clearBtn),
        // Two steps, one button at a time: with changes only on this device it is Save for review (other admins can then see them);
        // once they are saved it turns into Publish / Re-publish (umpires see them), or says when it was published.
        h('div', { class: 'publish' }, (unsaved() || (!B.round.published && !B.round.draftSavedAt) || (!mayPublish && pub.key !== 'live')) ? draftBtn : publishBtn, mayPublish && B.round.published && unpublishBtn,
          pubStatus),
        h('div', { class: 'fills' },
          fillRow(st.filled, st.needed, ` of ${st.needed} slots filled`),
          pools.map(p => fillRow(p.n, p.of, ` of ${p.of} available umpires allocated${p.label ? ' · ' + p.label : ''}`, p)))),
      !B.edit && warnings.length > 0 && h('details', { class: 'warns', open: B.ui.warns, ontoggle: e => { B.ui.warns = e.target.open; } },
        h('summary', {}, h('span', { class: 'w-ico', 'aria-hidden': 'true' }, '\u26a0'), h('strong', {}, `${warnings.length} warning${warnings.length > 1 ? 's' : ''}`),
          h('span', { class: 'w-toggle' }, h('span', { class: 'show' }, 'Review'), h('span', { class: 'hide' }, 'Hide'))),
        h('ul', {}, warnings.map(w => h('li', {}, `${gradeShort(w.g.grade)} ${w.g.home.name} v ${w.g.away.name}, ${fmtDay(w.d.date)} — ${w.text}`)))),
      sections.map(s => h('section', { class: 'card board-sec', inert: locked || null },
        h('div', { class: 'sec-head' }, h('h2', {}, s.label),
          h('span', { class: 'muted small' }, fmtRange(s.dates), ' · ', (n => n ? `${n} open` : 'All filled')(openOf(s)))),
        h('div', { class: 'table-wrap' }, h('table', { class: 'board alloc-board' + (B.edit ? ' editing' : '') },        // stacks into cards on a phone
          h('thead', {}, h('tr', {}, ['Grade', 'Fixture', 'Ground', 'Umpires'].map(c => h('th', {}, c)))),
          h('tbody', {}, s.games.map(g => gameRow(g, busyMap, loads))))))),
      !sections.length && h('p', { class: 'muted' }, 'No grades selected yet. Press Select grades to choose the grades that need umpires.'),
    ];
  }

  // A "Teams changed" / ground / time note is shown once: it stays on screen while this page is open, and is cleared in the cloud as
  // soon as it has been drawn, so coming back to the page later does not show it again. (Games with unsaved picks are left alone.)
  for (const g of locked ? [] : B.games) {
    if (isPicked(g) && FIXTURE_NOTE.test(g.changeNote || '') && !drafts.games[g.id]) { seenNotes.set(g.id, g.changeNote); g.changeNote = ''; seenSave.push(g); }
  }
  draw();
  if (OPEN_GRADES.delete(rid)) { const b = wrap.querySelector('[data-act="grades"]'); if (b) b.click(); }
  for (const g of seenSave) Promise.resolve(store.saveGame(rid, { ...g })).catch(e => console.error('Could not clear a fixture note', e));
  return wrap;
}

// ---------------------------------------------------------------------------
// Availability overview
// ---------------------------------------------------------------------------

// A round and everyone's availability for its season (which season is known only from the round).
async function roundAndAnswers(store, rid) {
  const round = await store.getRound(rid);
  return { round, availList: round ? await store.listAvailability((round.season && round.season.id) || 'manual') : [] };
}

export async function viewAvailabilityOverview(ctx, rid) {
  const { store } = ctx;
  const [{ round, availList }, umpires, allGames, settings] = await Promise.all([roundAndAnswers(store, rid), store.listUmpires(), store.listGames(rid), store.getSettings().catch(() => null)]);
  if (!round) return h('p', { class: 'notice warn' }, 'Round not found.');
  const by = Object.fromEntries(availList.map(a => [a.email, a]));
  // Members, then people who are not members (yet) but gave availability; never suspended or rejected.
  const active = umpires.filter(u => canUmpire(u) || (!barred(u) && by[u.email] && Object.keys(by[u.email].days || {}).length)).sort(compareMembers);
  // Every playing date of the round, whether or not its grades are selected yet: availability is
  // about the day, and is what helps decide which grades to cover.
  const cols = roundColumns(allGames);
  // Player umpires: the game they chose shows in its competition's column; other competitions show
  // their answers as usual.
  const { pickOf } = claimsFrom(availList, umpires, puEnabled(store), settings);
  const multi = new Set(cols.map(c => c.comp)).size > 1;
  const colName = c => (multi ? `${compLabel(c.comp)} · ` : '') + fmtDay(c.date);
  const ICON = { yes: ['✓', 'ok'], no: ['✗', 'no'], none: ['–', 'none'] };
  const counts = c => { const n = { yes: 0, no: 0, none: 0, pu: 0 }; active.forEach(u => { n[pickOf(u.pid, c.date, c.comp) ? 'pu' : availStatus(by, u, c.comp, c.date)]++; }); return n; };
  // Available every day of the round, then some days, then non-members who gave availability (they are not on the
  // Members list, but they are available: above everyone below), then player umpires (chose a game here), then
  // not available, then no answer; by first name within each, members before non-members.
  const rank = u => {
    if (cols.some(c => pickOf(u.pid, c.date, c.comp))) return 2;
    const s = cols.map(c => availStatus(by, u, c.comp, c.date));
    const yes = s.filter(x => x === 'yes').length;
    if (!canUmpire(u) && yes) return cols.length && yes === cols.length ? 1.5 : 1.6;
    return cols.length && yes === cols.length ? 0 : yes ? 1 : s.includes('no') ? 3 : 4;
  };
  const ordered = [...active].sort((a, b) => rank(a) - rank(b) || Number(!canUmpire(a)) - Number(!canUmpire(b)) || compareMembers(a, b));

  // Any column can be sorted from its heading, like the Members list: first click one way, second the other, third back
  // to the order above. A date column goes "available first" (then player umpire, not available, no reply).
  const sort = { col: null, dir: 'asc' };
  const cellRank = (u, c) => pickOf(u.pid, c.date, c.comp) ? 1 : ({ yes: 0, no: 2, none: 3 })[availStatus(by, u, c.comp, c.date)];
  const place = new Map(ordered.map((u, i) => [u, i]));
  const shown = () => {
    if (sort.col === null) return ordered;
    const sign = sort.dir === 'desc' ? -1 : 1;
    const c = typeof sort.col === 'number' ? cols[sort.col] : null;
    const first = (a, b) => nameParts(a).firstName.localeCompare(nameParts(b).firstName, undefined, { sensitivity: 'base' }) || compareMembers(a, b);
    const by_ = c ? (a, b) => cellRank(a, c) - cellRank(b, c) : sort.col === 'first' ? first : compareMembers;
    return [...ordered].sort((a, b) => sign * by_(a, b) || place.get(a) - place.get(b));
  };
  const sortHead = (key, label) => {
    const on = sort.col === key ? sort.dir : '';
    return h('th', { 'aria-sort': on === 'asc' ? 'ascending' : on === 'desc' ? 'descending' : 'none' },
      h('button', { type: 'button', class: 'sort-btn' + (on ? ' on' : ''), title: `Sort by ${label}`, 'data-sort': String(key),
        onclick: () => { sort.col === key ? (sort.dir === 'asc' ? sort.dir = 'desc' : sort.col = null) : (sort.col = key, sort.dir = 'asc'); drawTable(); const b = card.querySelector(`[data-sort="${key}"]`); if (b) b.focus({ preventScroll: true }); } },
        label, h('span', { class: 'sort-arrow', 'aria-hidden': 'true' }, on === 'asc' ? '\u25b2' : on === 'desc' ? '\u25bc' : '\u21c5')));
  };
  // The first and last name are two cells but one link: the whole row opens the profile (one link, on the first name, read
  // out as the full name) and the two names light up together, so there is no separate underline on each.
  const row = u => h('tr', { class: 'm-row' + (canUmpire(u) ? '' : ' nonmember'), 'data-pid': u.pid,
      onclick: e => { if (!e.target.closest('a, button, select, input')) { const a = e.currentTarget.querySelector('a.member-link'); if (a) a.click(); } } },
    h('td', { class: 'm-first' }, h('a', { class: 'member-link', href: `/member/${encodeURIComponent(u.pid)}`, 'aria-label': `${u.name}, open profile` }, nameParts(u).firstName || u.name)),
    h('td', { class: 'm-last' }, nameParts(u).lastName && h('span', { class: 'm-name' }, nameParts(u).lastName), !canUmpire(u) && h('span', { class: 'chip warn tag' }, 'Non-member')),
    cols.map(c => {
      const p = pickOf(u.pid, c.date, c.comp);
      if (p) return h('td', { class: 'av pu', title: `Chose ${gradeShort(p.grade)}: ${p.label}` },
        h('span', { class: 'chip pu' }, 'Player umpire'), h('div', { class: 'muted small' }, `${gradeShort(p.grade)} \u00b7 ${p.label}`));
      const [t, k] = ICON[availStatus(by, u, c.comp, c.date)]; return h('td', { class: 'av ' + k }, h('span', { class: 'av-ico' }, t)); }),
    h('td', {}));
  const tableBox = h('div', { class: 'table-wrap' });
  const drawTable = () => setChildren(tableBox, h('table', { class: 'board sheet' },
    h('thead', {}, h('tr', {}, sortHead('first', 'First name'), sortHead('last', 'Last name'), cols.map((c, i) => sortHead(i, colName(c))), h('th', {}, ''))),
    h('tbody', {}, shown().map(row))));

  // Each date: how many are available, not available and have not replied (and chose a game, as player umpires).
  const card = h('div', { class: 'card ra-card' },
      h('div', { class: 'ra-sum' }, cols.map(c => { const n = counts(c); return h('div', { class: 'ra-tile' }, h('strong', {}, colName(c)), h('span', {}, `${n.yes} available \u00b7 ${n.no} not available \u00b7 ${n.none} no reply${n.pu ? ` \u00b7 ${n.pu} player umpire${n.pu === 1 ? '' : 's'}` : ''}`)); })),
      tableBox);
  drawTable();
  return h('div', { class: 'round-avail su-redesign' },
    ...roundHead(round, rid, '/availability', isFullAdmin(ctx.S)),
    card);
}

// ---------------------------------------------------------------------------
// Season availability: every umpire against every round / date of one competition
// ---------------------------------------------------------------------------

// The Availabilities photo (an umpire's hat on the grass): on a phone, the crop keeps the hat in view.
const AVAIL_FOCUS = '100% 50%';
let stayOnComp = null;                 // the group an officer added dates to: the page opens on it when it is drawn again
export async function viewSeasonAvailability(ctx) {
  const mayEmail = isFullAdmin(ctx.S);                // emailing members is for Full Admins only
  const { store } = ctx;
  const today = todayLocal();
  const [season, umpires] = await Promise.all([store.getSeason(), store.listUmpires()]);
  const again = () => navigate(location.pathname + location.search, { replace: true });
  // Nothing left to answer (no season yet, or the last one is over): the next season can start with the officer's own
  // dates, before PlayHQ has published even its first round.
  if (seasonIsOver(season, today)) {
    return h('div', { class: 'avail-page su-redesign' }, pageBanner({ title: 'Availabilities', photo: 'availabilities', focus: AVAIL_FOCUS }),
      emptyState('No dates yet', syncsFromPlayhq(store)
        ? 'When PlayHQ publishes the fixtures, their dates show here on their own. To get availability sooner, add the dates you know now.'
        : 'To get availability from umpires, add the competition dates now.',
      h('button', { type: 'button', class: 'su-btn su-btn-primary', onclick: () => openNewSeason({ store, season, onSaved: again }) }, 'Add dates')));
  }
  const seasonId = season.id || 'manual';
  const availList = await store.listAvailability(seasonId);
  const by = Object.fromEntries(availList.map(a => [a.email, a]));
  // Everyone whose availability is held, members first. Only active members can be appointed, so the
  // rest are marked: they still appear, because their answers came in with the season's import.
  let people = umpires.filter(u => !isGone(u)).sort((a, b) => Number(canUmpire(b)) - Number(canUmpire(a)) || compareMembers(a, b));
  const members = () => people.filter(canUmpire);
  const comps = COMPS.filter(c => season.calendar.some(e => (e.comp || firstGroup()) === c.key));
  // A season on, but every group removed: nothing for umpires to fill in until a group is added in Settings.
  if (!comps.length) {
    return h('div', { class: 'avail-page su-redesign' }, pageBanner({ title: 'Availabilities', photo: 'availabilities', focus: AVAIL_FOCUS }),
      emptyState('No groups yet', `${season.name || 'This season'} is on, but umpires have nothing to fill in. Add a group to put its dates on an availability sheet.`,
        h('button', { type: 'button', class: 'su-btn su-btn-primary', onclick: () => navigate('/settings/groups?add=1') }, 'Add group')));
  }
  const want = stayOnComp; stayOnComp = null;         // used once
  const wrap = h('div', { class: 'avail-page su-redesign' });
  const ui = { comp: (comps.find(c => c.key === want) || comps[0]).key, past: false, q: '', on: null, ans: [], mem: [], sort: null };   // on = only umpires available that date; ans/mem = Filter choices
  const ICON = { yes: '\u2713', no: '\u2717', none: '' };
  const KLASS = { yes: 'ok', no: 'no', none: 'none' };
  const NEXT = { none: 'yes', yes: 'no', no: 'none' };
  const openImport = () => popup('avail-import-pop', `Bulk upload ${compLabel(ui.comp)} availability`,
    availabilityImportCard({ store, season, comp: () => ui.comp, people: () => people, by: () => Object.values(by), reload, ui, bare: true }));
  const draw = () => { const v = h('div', {}, build()); keepBannerPhoto(wrap, v); wrap.replaceChildren(...v.childNodes); };
  // After adding dates the page is drawn again: it opens on the group the dates were added to, not the first.
  const addDates = () => openAddDates({ store, season, comp: ui.comp, onSaved: () => { stayOnComp = ui.comp; again(); } });
  const reload = async () => {
    const [us, list] = await Promise.all([store.listUmpires(), store.listAvailability(seasonId)]);
    people = us.filter(u => !isGone(u)).sort((a, b) => Number(canUmpire(b)) - Number(canUmpire(a)) || compareMembers(a, b));
    for (const k of Object.keys(by)) delete by[k];
    for (const a of list) by[a.email] = a;
    draw();
  };

  // The officer's change is saved straight away and marked, so it can be told apart from the umpire's own answer.
  async function setCell(u, date, value) {
    const rec = by[u.email] || { seasonId, email: u.email, name: u.name, days: {} };
    const key = availKey(ui.comp, date);
    const days = { ...(rec.days || {}) }, edited = { ...(rec.edited || {}) };
    if (value === 'none') delete days[key]; else days[key] = value;
    edited[key] = true;
    const at = new Date().toISOString();
    const next = { ...rec, seasonId, email: u.email, name: u.name, days, edited, updatedAt: at, officerAt: at };     // officerAt: not the umpire's own change
    await store.saveAvailability(next);
    by[u.email] = next;
  }

  function build() {
    // Every competition is laid out the same way: one column per playing date, upcoming dates first.
    const all = [...new Set(season.calendar.filter(e => (e.comp || firstGroup()) === ui.comp).flatMap(e => e.dates))].sort();
    const dates = ui.past ? all : all.filter(d => d >= today);
    const hasPast = all.some(d => d < today);
    if (ui.on && !dates.includes(ui.on)) ui.on = null;
    const st = (u, d) => availStatus(by, u, ui.comp, d);
    const answered = u => (by[u.email] && by[u.email].days && Object.keys(by[u.email].days).some(k => k.startsWith(ui.comp + ':')));
    const mem = members();
    // Someone who has said they don't do this competition (or only chooses their own games) has nothing to answer here.
    const optedOut = u => { const m = (by[u.email] || {}).modes; return !!m && (m.regular === false || (Array.isArray(m.comps) && !m.comps.includes(ui.comp))); };
    const missing = mem.filter(u => !answered(u) && !optedOut(u));
    const emails = missing.map(u => u.email);
    const others = people.filter(u => !canUmpire(u) && !barred(u) && answered(u));
    const q = ui.q.trim().toLowerCase();
    const shownPeople = [...mem, ...others];
    // Filter: answers (answered / not answered yet) and membership (member, or where a non-member stands). Ticks in one
    // group add together; the two groups narrow each other.
    const ansOf = u => missing.includes(u) ? 'no' : 'yes';
    const memOf = u => canUmpire(u) ? 'member' : membershipOf(u);
    const inAns = u => !ui.ans.length || ui.ans.includes(ansOf(u));
    const inMem = u => !ui.mem.length || ui.mem.includes(memOf(u));
    const filtered = shownPeople.filter(u => (!q || u.name.toLowerCase().includes(q)) && (!ui.on || st(u, ui.on) === 'yes') && inAns(u) && inMem(u));
    // Default order is the one the Assign board uses: first name, then last name. A heading's sort button sorts by that
    // column (A to Z or available first, then the reverse on the next tap); people with no answer stay at the end.
    const RANK = { yes: 0, no: 1 };
    const dirOf = key => (ui.sort && ui.sort.key === key ? ui.sort.dir : '');
    const sortOn = key => { const cur = dirOf(key); ui.sort = cur === 'asc' ? { key, dir: 'desc' } : cur === 'desc' ? null : { key, dir: 'asc' }; draw(); const b = wrap.querySelector(`[data-sort="${key}"]`); if (b) b.focus(); };
    const sortBtn = (key, label, title) => { const on = dirOf(key);
      return h('button', { type: 'button', class: 'sort-btn' + (on ? ' on' : ''), 'data-sort': key, title, 'aria-label': title, onclick: () => sortOn(key) },
        label, h('span', { class: 'sort-arrow', 'aria-hidden': 'true' }, on === 'asc' ? '\u25b2' : on === 'desc' ? '\u25bc' : '\u21c5')); };
    const rows = filtered.slice().sort((a, b) => {
      if (ui.sort) {
        const { key, dir } = ui.sort, sign = dir === 'desc' ? -1 : 1;
        if (key === 'first' || key === 'last') {
          const x = nameParts(a)[key === 'first' ? 'firstName' : 'lastName'] || '', y = nameParts(b)[key === 'first' ? 'firstName' : 'lastName'] || '';
          if (!x !== !y) return x ? -1 : 1;
          const c = x.localeCompare(y, undefined, { sensitivity: 'base' }) * sign; if (c) return c;
        } else {
          const x = RANK[st(a, key)] ?? 2, y = RANK[st(b, key)] ?? 2;
          if ((x === 2) !== (y === 2)) return x === 2 ? 1 : -1;
          if (x !== y) return (x - y) * sign;
        }
      }
      return compareMembers(a, b);
    });
    const months = [];
    for (const d of dates) { const m = new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { month: 'long', timeZone: 'UTC' }); if (months.length && months[months.length - 1][0] === m) months[months.length - 1][1]++; else months.push([m, 1]); }
    const dayHead = d => { const x = new Date(d + 'T00:00:00Z'); return [x.toLocaleDateString('en-AU', { weekday: 'short', timeZone: 'UTC' }), String(x.getUTCDate())]; };

    // Tapping anywhere in a name cell opens that person's profile, like a row on the Assign board.
    const openProfile = e => { if (!e.target.closest('a')) e.currentTarget.parentElement.querySelector('a.member-link').click(); };
    const cell = (u, d) => {
      const td = h('td', {});
      const btn = h('button', { type: 'button', class: 'avbtn' });
      const paint = () => {
        const v = st(u, d);
        td.className = 'av ' + KLASS[v] + (d < today ? ' past' : '');
        btn.textContent = ICON[v];
        btn.title = `${u.name}, ${fmtDay(d)}: ${v === 'yes' ? 'Available' : v === 'no' ? 'Not available' : 'No answer'}${by[u.email] && by[u.email].edited && by[u.email].edited[availKey(ui.comp, d)] ? ' (set by the officer)' : ''}${d < today ? '' : '. Click to change.'}`;
        btn.classList.toggle('edited', !!(by[u.email] && by[u.email].edited && by[u.email].edited[availKey(ui.comp, d)]));
      };
      if (d < today) btn.disabled = true;                 // the day has passed: answers are fixed for everyone (the database keeps them)
      else btn.onclick = async () => {
        try { await setCell(u, d, NEXT[st(u, d)]); } catch (e) { console.error(e); toast(e, 'err'); }
        paint();
      };
      paint();
      td.append(btn);
      return td;
    };

    const search = h('input', { type: 'search', placeholder: 'Find an umpire', value: ui.q, 'aria-label': 'Find an umpire', class: 'grid-search su-search' });
    search.oninput = () => { ui.q = search.value; draw(); const s2 = wrap.querySelector('.grid-search'); if (s2) { s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); } };
    const toggleIn = (list, k) => { const at = list.indexOf(k); if (at >= 0) list.splice(at, 1); else list.push(k); };
    const memKeys = [...new Set(shownPeople.map(memOf))];
    const nOn = ui.ans.length + ui.mem.length + (ui.past ? 1 : 0);
    const openFilter = () => filterPopup({
      groups: () => [
        { title: 'Answers', items: [['yes', 'Answered'], ['no', 'Not answered']].map(([k, t]) => ({ label: t, n: shownPeople.filter(u => ansOf(u) === k && inMem(u)).length, on: ui.ans.includes(k), toggle: () => toggleIn(ui.ans, k) })) },
        memKeys.length > 1 && { title: 'Membership', items: memKeys.map(k => ({ label: MEMBERSHIP_LABEL[k], n: shownPeople.filter(u => memOf(u) === k && inAns(u)).length, on: ui.mem.includes(k), toggle: () => toggleIn(ui.mem, k) })) },
        hasPast && { title: 'Dates', items: [{ label: 'Show past dates', on: ui.past, toggle: () => { ui.past = !ui.past; } }] }],
      onChange: draw, onClear: () => { ui.ans = []; ui.mem = []; ui.past = false; } });
    // Not answered yet: an email to them all (BCC), or the addresses copied when there are too many for a draft.
    const emailRest = async () => {
      const url = `mailto:?bcc=${encodeURIComponent(emails.join(','))}&subject=${encodeURIComponent(`${compLabel(ui.comp)} availability`)}&body=${encodeURIComponent('Hi,\n\nPlease mark your availability for the season in Square Ump.\n\nThanks')}`;
      if (url.length > 1900) { const ok = await copyText(emails.join(', ')); if (ok) noteList(store, 'availability', ui.comp || 'all', emails.length, 'copy'); toast(ok ? 'Too many for a draft, so the emails were copied. Paste them into BCC.' : 'Could not copy', ok ? 'warn' : 'err'); }
      else { noteList(store, 'availability', ui.comp || 'all', emails.length, 'email'); location.href = url; }
    };
    const emailLabel = `Email ${emails.length} not answered`;
    const moreBtn = h('button', { type: 'button', class: 'btn su-btn su-btn-outline tools-more', 'aria-label': 'More actions', onclick: () => {
      const p = popup('tools-menu', 'More', h('div', { class: 'menu-list' },
        mayEmail && emails.length > 0 && h('button', { type: 'button', class: 'menu-item', onclick: () => { p.close(); emailRest(); } }, emailLabel),
        h('button', { type: 'button', class: 'menu-item', onclick: () => { p.close(); addDates(); } }, 'Add dates'),
        h('button', { type: 'button', class: 'menu-item', onclick: () => { p.close(); openImport(); } }, `Bulk upload ${compLabel(ui.comp)}`)));
    } }, '\u22ef');

    const btn = (label, onclick) => h('button', { type: 'button', class: 'btn su-btn su-btn-outline tools-wide', onclick }, label);
    return [
      // The season's groups are the banner's tabs; the season's name sits under the title.
      pageBanner({ title: 'Availabilities', sub: `Umpire availability for ${season.name}`, photo: 'availabilities', focus: AVAIL_FOCUS,
        tabs: h('nav', { class: 'su-tabs noprint', 'aria-label': 'Groups' }, comps.map(c => h('button', { type: 'button', class: 'su-tab' + (c.key === ui.comp ? ' on' : ''),
          'aria-pressed': String(c.key === ui.comp), onclick: () => { ui.comp = c.key; ui.on = null; ui.mem = []; draw(); } }, c.label))) }),
      h('div', { class: 'page-tools su-toolbar noprint' },
        h('span', { class: 'su-search-wrap' }, ICONS.search(), search), filterButton(nOn, openFilter),
        h('span', { class: 'tools-gap' }),
        btn('Add dates', addDates), btn(`Bulk upload ${compLabel(ui.comp)}`, openImport),
        mayEmail && emails.length > 0 && btn(emailLabel, emailRest),
        moreBtn),
      h('div', { class: 'card season-card' },
        !dates.length ? h('p', { class: 'muted' }, 'No upcoming dates in this competition.')
          : h('div', { class: 'table-wrap season-grid' }, h('table', { class: 'board' },
            h('thead', {},
              h('tr', { class: 'months' }, h('th', { colspan: 2, class: 'namehead' }, ''), months.map(([m, n]) => h('th', { colspan: n }, m))),
              h('tr', {}, h('th', { class: 'namehead' }, sortBtn('first', 'First name', 'Sort by first name')), h('th', { class: 'namehead' }, sortBtn('last', 'Last name', 'Sort by last name')),
                dates.map(d => { const [w, n] = dayHead(d);
                  const on = dirOf(d);
                  return h('th', { class: d < today ? 'past' : '', 'aria-sort': on === 'asc' ? 'ascending' : on === 'desc' ? 'descending' : 'none' },
                    h('button', { type: 'button', class: 'sort-btn datebtn' + (on ? ' on' : ''), 'data-sort': d, title: 'Sort by ' + fmtDay(d), onclick: () => sortOn(d) },
                      h('span', { class: 'sub' }, w), h('span', {}, n), h('span', { class: 'sort-arrow', 'aria-hidden': 'true' }, on === 'asc' ? '\u25b2' : on === 'desc' ? '\u25bc' : '\u21c5'))); })),
            ),
            h('tbody', {}, rows.map(u => h('tr', { class: canUmpire(u) ? '' : 'nonmember' },
              h('td', { class: 'm-first m-tap', onclick: openProfile }, profileLink(u, nameParts(u).firstName || u.name)),
              h('td', { class: 'm-last m-tap', onclick: openProfile }, nameParts(u).lastName && h('span', { class: 'm-name' }, nameParts(u).lastName),
                !canUmpire(u) && h('span', { class: 'chip warn tag' }, MEMBERSHIP_LABEL[membershipOf(u)])),
              dates.map(d => cell(u, d)))),
              !rows.length && h('tr', {}, h('td', { class: 'muted', colspan: 2 }, 'Nobody matches'), dates.map(() => h('td', {})))))),
        ),
    ];
  }
  draw();
  return wrap;
}

// ---------------------------------------------------------------------------
// Report + email
// ---------------------------------------------------------------------------


export async function viewReport(ctx, rid) {
  const { store } = ctx;
  const [round, games, umpires] = await Promise.all([store.getRound(rid), store.listGames(rid), store.listUmpires()]);
  if (!round) return h('p', { class: 'notice warn' }, 'Round not found.');
  const sections = groupSections(games.filter(g => !g.removed && isPicked(g)));
  const st = recount(games);
  const pids = new Set(st.byUmpire ? Object.keys(st.byUmpire) : []);
  const emails = umpires.filter(u => pids.has(u.pid)).map(u => u.email);
  const subject = `Umpire allocations: ${round.title}`;
  const link = mainOrigin() + '/';
  const body = `Hi all,\n\nUmpire allocations for ${round.title} are attached/below.\n\nYou can also see your own appointments at ${link}\n\nThanks`;

  const heading = roundHeading(round);
  const save = h('button', { class: 'btn primary', type: 'button', onclick: () => {
    try {
      saveReportPdf({ heading, dates: round.dates || [], sections }); toast('PDF saved to your downloads', 'ok');
      // Written down beside it, not before it: this page works without a connection, and what is in the file is on the screen already.
      noteList(store, 'allocations', rid, games.length, 'pdf');
    }
    catch (e) { console.error(e); toast('Could not make the PDF. ' + plainError(e), 'err'); }
  } }, 'Download PDF');
  const copyEmails = h('button', { class: 'btn', type: 'button', onclick: async () => { const ok = (await copyText(emails.join(', '))); if (ok) noteList(store, 'allocations', rid, emails.length, 'copy'); toast(ok ? `${emails.length} email addresses copied` : 'Could not copy', ok ? 'ok' : 'err'); } }, `Copy umpire emails (${emails.length})`);
  const draft = h('button', { class: 'btn', type: 'button', onclick: async () => {
    const url = `mailto:?bcc=${encodeURIComponent(emails.join(','))}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    noteList(store, 'allocations', rid, emails.length, url.length > 1900 ? 'copy' : 'email');
    if (url.length > 1900) { await copyText(emails.join(', ')); toast('Too many addresses for a draft, so the emails were copied. Paste them into BCC.', 'warn'); location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`; }
    else location.href = url;
  } }, 'Open email draft');

  return h('div', { class: 'round-report su-redesign' },
    ...roundHead(round, rid, '/report', isFullAdmin(ctx.S), 'noprint'),
    h('div', { class: 'card rr-actions noprint' },
      !round.published && h('p', { class: 'notice' }, 'This round is not published yet, so umpires cannot see it in the app. Publish it from the Assign tab.'),
      // Emailing the umpires is for a round still to come: not one already played (Past Allocations).
      h('div', { class: 'rr-btns' }, save, isFullAdmin(ctx.S) && !roundPlayed(round) && [copyEmails, draft])),
    h('div', { class: 'report' }, sections.map(s => h('section', { class: 'report-section' },
      h('h2', {}, `${s.label} – ${fmtRange(s.dates)}`),
      // Phones and the installed app: one card a game (the Umpires column would be off the screen). Computers, printing and
      // the PDF keep the table.
      h('ul', { class: 'rr-cards' }, s.games.map(g => {
        const per = g.days.map(d => allocFor(g, d.date).map(a => (a && a.n ? a.n + (a.pu ? ' (Player umpire)' : '') : null)));
        const same = per.every(p => JSON.stringify(p) === JSON.stringify(per[0]));
        const lines = (g.days.length === 1 || same) ? [[null, per[0]]] : per.map((p, i) => [`Day ${g.days[i].day}`, p]);
        const none = () => h('span', { class: 'rr-none' }, h('span', { 'aria-hidden': 'true' }, '!'), 'No umpire yet');
        return h('li', { class: 'rr-game' },
          h('div', { class: 'rr-top' }, h('span', { class: 'rr-grade' }, gradeShort(g.grade)), h('span', { class: 'rr-ground' }, g.ground)),
          h('div', { class: 'rr-teams' }, g.home.name, h('span', { class: 'rr-v' }, 'v'), g.away.name),
          slotCount(g) > 0 && h('ul', { class: 'rr-umps' }, lines.map(([day, names]) => h('li', {}, day && h('span', { class: 'rr-day' }, day),
            h('span', {}, names.map((n, i) => [i > 0 && h('span', { class: 'rr-amp' }, ' & '), n ? h('span', { class: 'rr-name' }, n) : none()]))))));
      })),
      h('div', { class: 'table-wrap' }, h('table', { class: 'report-table' },
        h('thead', {}, h('tr', {}, ['', 'HOME TEAM', 'AWAY TEAM', 'GROUND', 'UMPIRES'].map(c => h('th', {}, c)))),
        h('tbody', {}, s.games.map(g => h('tr', {}, h('td', {}, gradeShort(g.grade)), h('td', {}, g.home.name.toUpperCase()), h('td', {}, g.away.name.toUpperCase()),
          h('td', {}, g.ground.toUpperCase()), h('td', { class: slotCount(g) && /—/.test(umpireText(g)) ? 'gap' : '' }, umpireText(g)))))))))));
}

// Choosing a file for an import: read within the limits, with how far it is on a large one. Another file chosen meanwhile stops the
// first. load gets the rows; a file that cannot be used says why where the columns would be, and leaves nothing behind.
function sheetReader({ out, clear, load }) {
  let job = null;
  return async f => {
    if (job) job.abort();
    if (!f) return;
    const mine = job = new AbortController();
    clear();
    const words = h('p', { class: 'muted small', role: 'status' }, `Reading ${f.name}…`);
    const slow = setTimeout(() => { if (job === mine) setChildren(out, words); }, 300);               // no flash for a quick one
    try {
      const { rows, sheet, sheets = [] } = await readSheet(f, { signal: mine.signal, onProgress: k => { words.textContent = `Reading ${f.name}… ${Math.round(k * 100)}%`; } });
      if (job !== mine) return;
      setChildren(out);
      load(rows);
      if (sheets.length > 1) out.prepend(h('p', { class: 'muted small' }, `Read from the sheet “${sheet}”, the first of ${sheets.length}. To use another, move it to the front or save it as a CSV file.`));
    } catch (e) {
      if (job === mine) setChildren(out, h('p', { class: 'notice warn', role: 'alert' }, plainError(e)));
    } finally { clearTimeout(slow); if (job === mine) job = null; }
  };
}
// Saving one: a Stop button beside the count while it runs, one at a time, and what is saved said plainly if it ends early.
// work({ store, signal, onProgress }) -> its counts. -> the counts, or null when it did not finish (already said).
async function runImport(store, kind, btn, work) {
  const stop = new AbortController();
  const stopBtn = h('button', { class: 'btn', type: 'button', onclick: () => { stop.abort(); stopBtn.disabled = true; stopBtn.textContent = 'Stopping…'; } }, 'Stop');
  let saved = 0, all = 0;
  btn.disabled = true;                                    // checking the file again just before this enabled it
  btn.after(' ', stopBtn);
  try {
    const res = await oneImport(store, kind, st => work({ store: st, signal: stop.signal, onProgress: (n, of, done) => { btn.textContent = `Importing… ${n} of ${of}`; saved = done; all = of; } }));
    if (!res.stopped) return res;
    toast('Stopped.' + partWay(saved, all), 'warn');
  } catch (e) { console.error(e); toast(plainError(e) + (e.why === 'busy' || e.hint === 'import_running' ? '' : partWay(saved, all)), 'err'); }
  finally { stopBtn.remove(); }
  return null;
}

// Bringing in the availability sheet an association already keeps for one group, so umpires do not answer twice.
// The same way as the membership list: an Excel or CSV file; each column matched to a
// field or a round (guessed, then whatever the admin chose last time); each different answer turned into Available,
// Not Available, Day 1 only, Day 2 only or left blank; then a preview of who is new, updated, unchanged or not a
// member before anything is written. The choices are kept for the association, so next season's sheet comes in the
// same way. `chooser`, when given, is shown above it (the group to import into).
export function availabilityImportCard({ store, season, comp, people, by, reload, ui, chooser = null, bare = false }) {
  const saved = () => (store.org && store.org.availImport) || { columns: {}, answers: {} };
  const file = h('input', { type: 'file', accept: '.xlsx,.csv,.tsv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const mapOut = h('div', { class: 'import-map' });
  const out = h('div', { class: 'import-out' });
  const checkBtn = h('button', { class: 'btn', type: 'button', disabled: true }, 'Check it');
  // Import names the group it brings in (Import Seniors), so it's clear which sheet it is.
  const importBtn = h('button', { class: 'btn primary', type: 'button', disabled: true }, `Import ${compLabel(comp())}`);
  const addNew = h('input', { type: 'checkbox', onchange: () => { if (plan) drawPlan(); } });
  let rows = null, head = [], choice = [], guesses = [], answers = {}, plan = null, showAll = false;
  let picks = {}, ticked = new Set();                 // the admin's say on the doubtful rows
  const cal = () => calendarFor(season, comp());
  const stale = () => { plan = null; picks = {}; ticked = new Set(); importBtn.disabled = true; importBtn.textContent = `Import ${compLabel(comp())}`; setChildren(out); };
  const sample = i => rows.slice(1).map(r => String(r[i] == null ? '' : r[i]).trim()).filter(Boolean).slice(0, 2).join(' · ');
  const roundName = e => `${e.label ? e.label + ': ' : ''}${e.dates.map(fmtDay).join(' + ')}`;

  const drawMap = () => {
    const c = cal();
    const { rounds, single } = roundOptions(c, head);
    const fieldSel = i => h('select', { class: 'in-sm', 'aria-label': `Field for ${head[i] || 'column ' + (i + 1)}`, onchange: e => { choice[i] = e.target.value; stale(); drawMap(); } },
      h('optgroup', { label: 'Who' }, AVAIL_FIELDS.map(([k, label]) => h('option', { value: k, selected: choice[i] === k }, label))),
      h('optgroup', { label: `Answers for ${compLabel(comp())}` }, rounds.map(o => h('option', { value: o.id, selected: choice[i] === o.id }, roundName(o)))),
      single.length > 0 && h('optgroup', { label: 'One date' }, single.map(o => h('option', { value: o.id, selected: choice[i] === o.id }, roundName(o)))),
      h('option', { value: '', selected: !choice[i] }, 'Not brought in'));
    const shown = head.map((hd, i) => i).filter(i => choice[i] || guesses[i]);
    const removed = head.map((hd, i) => i).filter(i => !choice[i] && head[i]);
    // The different answers in the round columns, each turned into what Square Ump keeps.
    const roundCols = head.map((hd, i) => i).filter(i => choiceDates(choice[i], c));
    const distinct = [...new Map(roundCols.flatMap(i => rows.slice(1).map(r => String(r[i] == null ? '' : r[i]).trim()))
      .filter(Boolean).map(v => [answerKey(v), v])).values()];
    let answerCard = null;
    if (distinct.length && distinct.length <= 30) {
      const sv = saved().answers || {};
      for (const v of distinct) { const k = answerKey(v); if (!(k in answers)) answers[k] = sv[answerPrint(k)] ?? (answerCode(v) ?? ''); }
      const unsure = distinct.filter(v => answerCode(v) === null);
      const chipFor = (v, code) => !code ? h('span', { class: 'chip muted-chip' }, 'Left blank')
        : answerCode(v) === code ? h('span', { class: 'chip ok' }, 'Understood') : h('span', { class: 'chip new' }, 'Your choice');
      const row = v => {
        const k = answerKey(v);
        const chip = h('span', { class: 'map-chip' }, chipFor(v, answers[k]));
        return h('li', { class: 'map-row' }, h('span', { class: 'map-from' }, v), h('span', { class: 'map-arrow', 'aria-hidden': 'true' }, '→'),
          h('span', { class: 'map-to' },
            h('select', { class: 'in-sm', 'aria-label': `What "${v}" means`, onchange: e => { answers[k] = e.target.value; setChildren(chip, chipFor(v, answers[k])); stale(); } },
              ANSWER_CHOICES.map(([c, label]) => h('option', { value: c, selected: answers[k] === c }, label))), chip));
      };
      answerCard = h('details', { class: 'value-map', 'data-field': 'answers', open: unsure.length > 0 },
        h('summary', {}, h('strong', {}, 'Answers in your sheet'), ' ',
          unsure.length ? h('span', { class: 'chip warn' }, `${unsure.length} not understood`) : h('span', { class: 'chip ok' }, 'All understood')),
        h('p', { class: 'muted small' }, 'What each answer means. Day 1 and Day 2 are the first and second day of a round. Your choices are kept for next time.'),
        h('div', { class: 'map-head muted small' }, h('span', {}, 'Answer in your sheet'), h('span'), h('span', {}, 'Means')),
        h('ul', { class: 'plain map-list' }, distinct.map(row)));
    }
    const has = f => choice.includes(f);
    setChildren(mapOut,
      h('h4', {}, 'Match your columns'),
      h('p', { class: 'muted small' }, `Each column of your sheet and what it holds: who the umpire is, or their answers for a ${compLabel(comp())} round. We guessed from the headings; change any that are wrong. Your choices are kept for next time.`),
      h('div', { class: 'map-head muted small' }, h('span', {}, 'Column in your sheet'), h('span'), h('span', {}, 'In Square Ump')),
      h('ul', { class: 'plain map-list' }, shown.map(i => h('li', { class: 'map-row', 'data-col': i },
        h('span', { class: 'map-from' }, h('strong', {}, head[i] || `Column ${i + 1}`), h('span', { class: 'muted small map-sample' }, sample(i))),
        h('span', { class: 'map-arrow', 'aria-hidden': 'true' }, '→'),
        h('span', { class: 'map-to' }, fieldSel(i),
          h('button', { class: 'link map-remove', type: 'button', 'aria-label': `Do not bring in ${head[i] || 'column ' + (i + 1)}`,
            onclick: () => { choice[i] = ''; guesses[i] = ''; stale(); drawMap(); } }, 'Remove'))))),
      removed.length > 0 && h('p', { class: 'muted small map-removed' }, 'Not brought in: ',
        removed.map((i, n) => [n ? ', ' : '', h('button', { class: 'link', type: 'button', title: 'Choose what this column holds',
          onclick: () => { choice[i] = guesses[i] || 'name'; guesses[i] = guesses[i] || choice[i]; stale(); drawMap(); } }, head[i])])),
      !(has('name') || has('firstName') || has('lastName') || has('email')) && h('p', { class: 'notice warn' }, 'Choose which column has the name or the email address.'),
      !roundCols.length && h('p', { class: 'notice warn' }, `No column is matched to a ${compLabel(comp())} round yet. Choose the round for each column of answers.`),
      answerCard);
  };

  const load = r => {
    rows = r; showAll = false; answers = {}; stale();
    if (!rows || rows.length < 2) { setChildren(mapOut, h('p', { class: 'notice warn' }, 'The sheet needs a heading row and at least one umpire.')); checkBtn.disabled = true; return; }
    if (!cal().dates.length) { setChildren(mapOut, h('p', { class: 'notice warn' }, `${compLabel(comp())} has no dates in the season calendar yet.`)); checkBtn.disabled = true; return; }
    head = rows[0].map(x => String(x == null ? '' : x).trim());
    choice = guessAvailColumns(head, cal(), saved().columns || {});
    guesses = [...choice];
    checkBtn.disabled = false;
    drawMap();
  };

  // What the import will do: first answers, changed answers, nothing to change, and people not on the Members list.
  const STATUS = { new: ['chip st-new', 'New'], updated: ['chip st-upd', 'Updated'], existing: ['chip st-old', 'No change'],
    stranger: ['chip warn', 'Not a member'], blank: ['chip muted-chip', 'No answers'] };
  const ORDER = { new: 0, updated: 1, stranger: 2, existing: 3, blank: 4, choose: 5 };
  const check = () => {
    plan = planAvailability({ rows, choice, answers, comp: comp(), season, members: people(), availability: by(), picks, ticked, today: todayLocal() });
    if (plan.error) { importBtn.disabled = true; setChildren(out, h('p', { class: 'notice warn' }, plan.error)); return; }
    drawPlan();
  };
  // How many people's answers Import would write.
  const writing = () => plan.added.length + plan.updated.length + (addNew.checked ? plan.notMembers.filter(p => p.email).length : 0)
    + plan.check.filter(p => p.accepted && (p.status === 'new' || p.status === 'updated')).length;
  const ANSWER = { yes: 'Available', no: 'Not available', '': 'No answer' };
  const again = id => { check(); const el = [...out.querySelectorAll('[data-who]')].find(x => x.dataset.who === id); const c = el && el.querySelector('select, input'); if (c) c.focus({ preventScroll: true }); };
  const doubt = p => {
    const why = { app: 'Would replace answers saved in the app', email: 'Email is not on your Members list', repeat: 'Two rows with different answers',
      namesake: `${(p.namesakes || []).length} members have this name` };
    const notes = [p.check.includes('email') && `Sheet: ${p.sheetEmail}. Members list: ${p.member.email}. Matched by name only.`,
      p.check.includes('repeat') && 'The later row is shown.',
      p.namesakes && (p.sheetEmail ? `${p.sheetEmail} is not on your Members list.` : 'The sheet has no email address.')].filter(Boolean);
    const tick = (!p.namesakes || (p.member && p.check.length > 1)) && h('input', { type: 'checkbox', checked: ticked.has(p.id), 'aria-label': `Bring in ${p.name}`,
      onchange: e => { if (e.target.checked) ticked.add(p.id); else ticked.delete(p.id); again(p.id); } });
    const who = p.namesakes && h('label', { class: 'small' }, 'Who is this?', h('select', { onchange: e => { picks[p.id] = e.target.value; ticked.delete(p.id); again(p.id); } },
      h('option', { value: '' }, 'Don\u2019t bring in'),
      p.namesakes.map(u => h('option', { value: u.email, selected: picks[p.id] === u.email }, `${u.name || p.name} · ${u.email}`))));
    return h('li', { class: 'import-doubt', 'data-who': p.id },
      h('span', { class: 'doubt-tick' }, tick),
      h('div', { class: 'doubt-person' }, h('strong', {}, p.name),
        h('div', {}, p.check.map(k => h('span', { class: 'chip warn' }, why[k]))),
        notes.length > 0 ? h('div', { class: 'muted small' }, notes.join(' ')) : h('div', { class: 'muted small' }, p.member.email), who),
      p.member && h('ul', { class: 'plain doubt-changes small' }, p.changed.slice(0, 6).map(c => h('li', {}, h('span', { class: 'muted' }, fmtDay(c.date)),
        h('span', {}, `${ANSWER[c.was]} → `, h('strong', {}, ANSWER[c.now])))),
        p.changed.length > 6 && h('li', { class: 'muted' }, `and ${p.changed.length - 6} more dates`)));
  };
  const drawPlan = () => {
    const list = plan.people.filter(p => !p.check.length).sort((a, b) => ORDER[a.status] - ORDER[b.status]);
    const n = writing();
    importBtn.disabled = !n && !plan.notMembers.length;
    importBtn.textContent = `Import ${compLabel(comp())}${n ? ` · ${n} ${n === 1 ? 'person' : 'people'}` : ''}`;
    const LIMIT = 10;
    const count = (n, label, cls) => h('span', { class: `import-count ${cls}` }, h('strong', {}, String(n)), ` ${label}`);
    const strangerNote = p => !addNew.checked ? 'Not on the Members list: skipped unless you add them above.'
      : p.email ? 'Not on the Members list: added as a non-member.' : 'Not on the Members list, and the sheet has no email address for them: skipped.';
    const nNoEmail = plan.notMembers.filter(p => !p.email).length;
    setChildren(out,
      h('p', { class: 'import-counts' }, count(plan.added.length, 'new', 'is-new'), count(plan.updated.length, 'updated', 'is-upd'),
        count(plan.unchanged.length, 'no change', 'is-old'), plan.notMembers.length > 0 && count(plan.notMembers.length, 'not a member', 'is-warn'),
        plan.check.length > 0 && count(plan.check.length, 'to check', 'is-warn')),
      h('p', { class: 'muted small' }, `New: first answers for these dates. Updated: some answers change. ${compLabel(comp())} answers for dates not in the sheet, and other groups, are left alone.`),
      plan.notMembers.length > 0 && h('label', { class: 'inline import-add' }, addNew,
        ` Add the ${plan.notMembers.length} not on the Members list as non-members${nNoEmail ? ` (${nNoEmail} cannot be: no email address in the sheet)` : ''}`),
      plan.check.length > 0 && h('section', { class: 'import-check' }, h('h4', {}, 'Check these first'),
        h('p', { class: 'muted small' }, 'Nothing here is brought in unless you tick it.'),
        h('ul', { class: 'plain' }, plan.check.map(doubt))),
      plan.check.length > 0 && list.length > 0 && h('h4', {}, 'Ready to bring in'),
      h('ul', { class: 'plain import-preview' }, (showAll ? list : list.slice(0, LIMIT)).map(p => h('li', { class: 'row-between', 'data-status': p.status },
        h('span', {}, h('strong', {}, p.name || p.email), ' ',
          h('span', { class: 'muted small' }, [p.email, p.yes && `Available ${p.yes}`, p.no && `Not available ${p.no}`].filter(Boolean).join(' · ')),
          p.status === 'updated' && h('div', { class: 'small upd-what' }, `Changes ${p.changes} answer${p.changes === 1 ? '' : 's'}`),
          p.status === 'stranger' && h('div', { class: 'small upd-what' }, strangerNote(p)),
          p.member && !canUmpire(p.member) && h('div', { class: 'muted small' }, `Membership: ${MEMBERSHIP_LABEL[membershipOf(p.member)]}`),
          p.unknown > 0 && h('div', { class: 'muted small' }, `${p.unknown} answer${p.unknown === 1 ? '' : 's'} not understood: left blank`)),
        h('span', { class: STATUS[p.status][0] }, STATUS[p.status][1])))),
      list.length > LIMIT && h('p', {}, h('button', { class: 'show-all', type: 'button', onclick: () => { showAll = !showAll; drawPlan(); } },
        showAll ? 'Show fewer' : `… Show all ${list.length}`)));
  };

  const readFile = sheetReader({ out: mapOut, load, clear: () => { rows = null; stale(); setChildren(mapOut); checkBtn.disabled = true; } });
  file.onchange = () => readFile(file.files && file.files[0]);
  checkBtn.onclick = check;

  importBtn.onclick = busy(importBtn, async () => {
    check();
    if (!plan || plan.error) return;
    const n = writing();
    if (!await ask(`Bring in ${compLabel(comp())} availability for ${n} ${n === 1 ? 'person' : 'people'}? Their answers for the dates in the sheet are replaced.`, { ok: `Import ${compLabel(comp())}` })) return;
    checkBtn.disabled = true; out.inert = true;
    try {
      importBtn.textContent = `Importing… 0 of ${plan.people.length}`;
      await new Promise(r => requestAnimationFrame(() => setTimeout(r)));      // show it before the work starts
      const res = await runImport(store, 'availability', importBtn, ({ store: st, ...run }) => applyImport(st, plan, { comp: comp(), season, addStrangers: addNew.checked, newPid, ...run }));
      if (!res) { file.value = ''; rows = null; plan = null; setChildren(out); setChildren(mapOut); await reload(); return; }
      // Keep the column and answer choices for this association's next sheet.
      const sv = saved();
      const columns = { ...(sv.columns || {}) };
      head.forEach((hd, i) => { if (hd) columns[answerKey(hd)] = choice[i] || ''; });
      const availImport = { columns, answers: { ...(sv.answers || {}), ...Object.fromEntries(Object.entries(answers).map(([k, v]) => [answerPrint(k), v])) } };
      await store.saveOrg({ availImport }).catch(e => console.error('import settings', e));
      if (store.org) try { store.org.availImport = availImport; } catch (e) { /* a copy in some stores */ }
      toast(`${res.saved} imported${res.added ? `, ${res.added} added as non-members` : ''}${res.unchanged ? `, ${res.unchanged} already up to date` : ''}${res.skipped ? `, ${res.skipped} skipped` : ''}${res.held ? `, ${res.held} left unticked` : ''}`, res.skipped ? 'warn' : 'ok');
      file.value = ''; rows = null; plan = null; setChildren(out); setChildren(mapOut);
      await reload();
    } catch (e) { console.error(e); toast(e, 'err'); }
    finally { out.inert = false; checkBtn.disabled = !rows; if (!plan) importBtn.textContent = `Import ${compLabel(comp())}`; else drawPlan(); }
  });

  if (bare) return h('div', { class: 'avail-import' }, chooser,
    h('div', { class: 'import-step' },
      h('p', { class: 'muted' }, `Bring in the availability sheet you already keep for ${compLabel(comp())}: one row per umpire, a column for each round. Only the dates in the sheet change; everything else is left alone.`),
      h('p', {}, h('label', {}, 'Choose a file (.xlsx or .csv) ', file)),
      mapOut,
      h('p', {}, checkBtn, ' ', importBtn), out));
  return h('details', { class: 'card import-card avail-import', open: ui.importOpen, ontoggle: e => { ui.importOpen = e.currentTarget.open; } },
    h('summary', {}, 'Bulk upload availability'),
    chooser,
    h('div', { class: 'import-step' },
      h('p', { class: 'muted' }, `Bring in the availability sheet you already keep for ${compLabel(comp())}: one row per umpire, a column for each round. Only the dates in the sheet change; everything else is left alone.`),
      h('p', {}, h('label', {}, 'Choose a file (.xlsx or .csv) ', file)),
      mapOut,
      h('p', {}, checkBtn, ' ', importBtn), out));
}

// ---------------------------------------------------------------------------
// Umpire list
// ---------------------------------------------------------------------------

const MEMBERS_FOCUS = '90% 50%';
export async function viewUmpires(ctx) {
  const { store } = ctx;
  const ui = homeMembers;                                // the filter and open cards stay while the page is open
  const FKEY = `tu-member-filters:${(store.org && store.org.id) || ''}`;
  const thisYear = membershipYear(store.org);
  if (ui.loadedFor !== FKEY || ui.year >= thisYear) ui.year = null;
  // The members, and the past year's list when one is picked (null: the year in progress).
  // Who the admins are is for Full Admins only (ADM-1), so only they can filter on it.
  const everyone = async () => (await store.listUmpires()).filter(u => !isGone(u));      // a deleted account stays on past games only
  let [members, past, officers] = await Promise.all([everyone(), ui.year ? store.listMembershipYear(ui.year) : null, isFullAdmin(ctx.S) ? store.listOfficers() : null]);
  const admins = officers && new Set(officers.map(o => o.email.toLowerCase()));
  const wrap = h('div', { class: 'members-page su-redesign' });
  const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { console.error(e); toast(e, 'err'); } };
  // The sort and filter choices are also kept on this device until they are cleared or the person signs out.
  if (ui.loadedFor !== FKEY) {
    ui.loadedFor = FKEY;
    try { const f = JSON.parse(localStorage.getItem(FKEY) || 'null'); if (f) { ui.mship = Array.isArray(f.mship) ? f.mship : []; ui.sort = f.sort || null; } } catch { /* none kept */ }
  }
  const keepFilters = () => { try {
    if (ui.mship.length || ui.sort) localStorage.setItem(FKEY, JSON.stringify({ mship: ui.mship, sort: ui.sort }));
    else localStorage.removeItem(FKEY);
  } catch { /* private mode */ } };
  const reload = async () => { members = await everyone(); draw(); };
  // Who is asking to join, checked each time the page is opened or come back to (js/fresh.js): that short list, and everyone only if it changed.
  const asking = list => JSON.stringify(list.filter(u => membershipOf(u) === 'applied').map(u => [u.pid, u.name || '', u.createdAt || '']).sort((a, b) => a[0].localeCompare(b[0])));
  const check = keepFresh({ root: wrap, store, reads: () => [['listJoinRequests']], sign: ([list]) => asking(list), seen: () => asking(members),
    age: () => Math.max(store.fetchedAt('listJoinRequests'), store.fetchedAt('listUmpires')),
    update: async () => { members = (await store.refetch('listUmpires')).filter(u => !isGone(u)); draw(); if (ctx.refreshPending) ctx.refreshPending(); } });

  // An email draft to a group: their addresses in BCC, so no one sees anyone else's.
  const emailBtn = (label, list) => h('button', { class: 'btn', type: 'button', disabled: !list.length, onclick: async () => {
    const emails = list.map(u => u.email);
    const subject = `${store.org.name || 'Umpires'}: `;
    const url = `mailto:?bcc=${encodeURIComponent(emails.join(','))}&subject=${encodeURIComponent(subject)}`;
    noteList(store, 'members', `members ${yearName(thisYear, store.org)}`, emails.length, url.length > 1900 ? 'copy' : 'email');
    if (url.length > 1900) {
      await copyText(emails.join(', '));
      toast('Too many addresses for a draft, so they were copied. Paste them into BCC.', 'warn');
      location.href = `mailto:?subject=${encodeURIComponent(subject)}`;
    } else location.href = url;
  } }, `${label} (${list.length})`);

  // Bringing in the lists an association already keeps: its membership file, then one availability
  // file per group. Both can be repeated; nothing a member typed themselves is overwritten.
  // The membership list an association already keeps, in its own shape: an Excel or CSV file, or rows pasted
  // from a sheet. Each column is matched to a field (guessed from its heading, then whatever the admin chose
  // last time), and a short list of accreditation providers can be translated. The choices are
  // kept for the association, so next season's file comes in the same way.
  function membershipImport() {
    const saved = (store.org && store.org.memberImport) || { columns: {}, values: {} };
    const file = h('input', { type: 'file', accept: '.xlsx,.csv,.tsv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const mapOut = h('div', { class: 'import-map' });
    const out = h('div', { class: 'import-out' });
    const checkBtn = h('button', { class: 'btn', type: 'button', disabled: true }, 'Check it');
    const importBtn = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Import');
    let rows = null, head = [], choice = {}, values = {}, plan = null, headless = false, showAll = false, guesses = {};
    const guessFor = i => guesses[i] || 'new';

    // A column is one of Square Ump's fields, one of the association's own fields (q:<key>), a new field of its
    // own ('new': added on import, named after the heading), or removed (''): not brought in.
    const ownQs = () => joinSettings(store.org).custom;
    const qKey = hd => 'q' + headKey(hd).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    const cols = () => { const c = {}; head.forEach((hd, i) => { const f = choice[i]; if (f && f !== 'new' && !f.startsWith('q:') && !(f in c)) c[f] = i; }); return c; };
    const customCols = () => head.map((hd, i) => choice[i] === 'new' ? { i, key: qKey(hd), label: hd, fresh: true }
      : (choice[i] || '').startsWith('q:') ? { i, key: choice[i].slice(2), label: (ownQs().find(q => q.key === choice[i].slice(2)) || {}).label || hd } : null)
      .filter(Boolean).filter((c, n, all) => all.findIndex(x => x.key === c.key) === n);
    const distinct = i => [...new Set(rows.slice(1).map(r => String(r[i] || '').trim()).filter(Boolean))];
    const drawMap = () => {
      const c = cols();
      const fieldSel = i => h('select', { class: 'in-sm', 'aria-label': `Field for ${head[i] || 'column ' + (i + 1)}`, onchange: e => { choice[i] = e.target.value; plan = null; importBtn.disabled = true; drawMap(); } },
        MEMBER_FIELDS.map(([k, label]) => h('option', { value: k, selected: choice[i] === k }, label)),
        ownQs().map(q => h('option', { value: 'q:' + q.key, selected: choice[i] === 'q:' + q.key }, q.label)),
        h('option', { value: 'new', selected: choice[i] === 'new' }, `New field: ${head[i] || 'column ' + (i + 1)}`));
      const unremove = i => { choice[i] = guessFor(i); plan = null; importBtn.disabled = true; drawMap(); };
      const removed = head.map((hd, i) => i).filter(i => !choice[i]);
      const sample = i => rows.slice(1).map(r => String(r[i] || '').trim()).filter(Boolean).slice(0, 2).join(' · ');
      // Short lists of answers, each turned into a value Square Ump keeps. Every row says whether that value is
      // one the association already has, or a new one the import adds.
      const STD_PROVIDERS = ['Cricket Australia', 'Cricket NSW', 'NSW Cricket Umpires & Scorers Association'];
      const known = () => [...new Set([...STD_PROVIDERS, ...members.map(u => (u.accreditationProvider || '').trim()).filter(Boolean)])];
      const isKnown = val => known().some(x => headKey(x) === headKey(val));
      const TEXT = {
        accreditationProvider: { title: 'Accreditation providers', to: 'Provider in Square Ump', have: 'Providers already in use',
          old: 'Already in use', fresh: 'New provider', summary: n => `${n} new provider name${n === 1 ? '' : 's'} will be saved on these members: `, after: '' },
      };
      const valueCards = VALUE_FIELDS.filter(f => f in c).map(f => {
        const vals = distinct(c[f]);
        if (!vals.length || vals.length > 20) return null;
        values[f] = values[f] || {};
        const T = TEXT[f], listId = `known-${f}`;
        const summary = h('p', { class: 'map-summary' });
        const chipFor = val => !val ? h('span', { class: 'chip muted-chip' }, 'Left blank')
          : isKnown(val) ? h('span', { class: 'chip ok' }, T.old) : h('span', { class: 'chip new' }, T.fresh);
        const drawSummary = () => {
          const fresh = [...new Set(Object.values(values[f]).filter(x => x && !isKnown(x)))];
          setChildren(summary, fresh.length ? [h('strong', {}, T.summary(fresh.length)), fresh.join(', '), '. ', T.after] : h('span', { class: 'muted' }, 'Nothing new will be added.'));
        };
        const row = v => {
          const k = headKey(v);
          if (!(k in values[f])) values[f][k] = (saved.values && saved.values[f] && k in saved.values[f]) ? saved.values[f][k] : providerGuess(v);
          const chip = h('span', { class: 'map-chip' });
          const removeBtn = h('button', { class: 'link map-remove', type: 'button', 'aria-label': `Do not add ${v}`,
            onclick: () => { values[f][k] = ''; input.value = ''; showChip(); drawSummary(); plan = null; importBtn.disabled = true; } }, 'Remove');
          const showChip = () => { setChildren(chip, chipFor(values[f][k])); removeBtn.hidden = !values[f][k] || isKnown(values[f][k]); };
          const input = h('input', { class: 'in-sm', value: values[f][k], list: listId, 'aria-label': `${T.to} for ${v}`,
            oninput: e => { const val = e.target.value.trim(); const hit = known().find(x => headKey(x) === headKey(val)); values[f][k] = hit || val; showChip(); drawSummary(); } });
          showChip();
          return h('li', { class: 'map-row' }, h('span', { class: 'map-from' }, v), h('span', { class: 'map-arrow', 'aria-hidden': 'true' }, '→'),
            h('span', { class: 'map-to' }, input, chip, removeBtn));
        };
        const rowsEl = vals.map(row);
        // Every answer is already one the association has: nothing to decide, so the card is not shown.
        if (vals.every(v => { const x = values[f][headKey(v)]; return x && isKnown(x); })) return null;
        drawSummary();
        const have = known();
        return h('div', { class: 'value-map', 'data-field': f },
          h('h4', {}, T.title),
          h('p', { class: 'muted small' }, `${T.have}: `, have.map(x => h('span', { class: 'chip ok' }, x))),
          h('datalist', { id: listId }, have.map(x => h('option', { value: x }))),
          h('div', { class: 'map-head muted small' }, h('span', {}, 'Answer in your sheet'), h('span'), h('span', {}, T.to)),
          h('ul', { class: 'plain map-list' }, rowsEl),
          summary);
      });
      setChildren(mapOut,
        h('h4', {}, 'Match your columns'),
        h('p', { class: 'muted small' }, 'Each column of your sheet and what it holds. We guessed from the headings; change any that are wrong. Your choices are kept for next time.'),
        h('div', { class: 'map-head muted small' }, h('span', {}, 'Column in your sheet'), h('span'), h('span', {}, 'Field in Square Ump')),
        h('ul', { class: 'plain map-list' }, head.map((hd, i) => choice[i] && h('li', { class: 'map-row', 'data-col': i },
          h('span', { class: 'map-from' }, h('strong', {}, hd || `Column ${i + 1}`), h('span', { class: 'muted small map-sample' }, sample(i))),
          h('span', { class: 'map-arrow', 'aria-hidden': 'true' }, '→'),
          h('span', { class: 'map-to' }, fieldSel(i),
            choice[i] === 'new' && h('span', { class: 'chip new' }, 'New field'),
            choice[i] === 'new' && h('button', { class: 'link map-remove', type: 'button', 'aria-label': `Do not bring in ${hd || 'column ' + (i + 1)}`,
              onclick: () => { choice[i] = ''; plan = null; importBtn.disabled = true; drawMap(); } }, 'Remove'))))),
        customCols().some(c => c.fresh) && h('p', { class: 'muted small' }, 'New fields are added to your association (Settings → Membership Form) and each member\'s answer is kept. Remove any you do not need.'),
        removed.length > 0 && h('p', { class: 'muted small map-removed' }, 'Not brought in: ',
          removed.map((i, n) => [n ? ', ' : '', h('button', { class: 'link', type: 'button', title: 'Bring this column in', onclick: () => unremove(i) }, head[i] || `Column ${i + 1}`)])),
        !('email' in c) && h('p', { class: 'notice warn' }, 'Choose which column has the email address.'),
        valueCards.filter(Boolean));
    };
    const load = r => {
      rows = r; plan = null; setChildren(out); importBtn.disabled = true;
      if (!rows || rows.length < 2) { setChildren(mapOut, h('p', { class: 'notice warn' }, 'The sheet needs a heading row and at least one member.')); checkBtn.disabled = true; return; }
      head = rows[0].map(x => String(x || '').trim());
      headless = head.some(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));       // no heading row: the old fixed order
      checkBtn.disabled = false;
      if (headless) { setChildren(mapOut, h('p', { class: 'muted small' }, 'No heading row, so each line is read as First name, Last name, email, mobile, accreditation no.')); return; }
      const guess = matchColumns(head, saved.columns || {});
      choice = {}; values = {};
      for (const [f, i] of Object.entries(guess)) choice[i] = f;
      // Columns with no field: one of the association's own fields by name, a saved choice, else a new field
      // (unless it was removed last time). Empty columns, and an active or inactive status, are left out.
      head.forEach((hd, i) => {
        if (choice[i]) return;
        const k = headKey(hd);
        const sv = (saved.columns || {})[k];
        if (sv !== undefined && sv !== 'new' && !(sv || '').startsWith('q:')) { choice[i] = ''; return; }
        const own = ownQs().find(q => headKey(q.label) === k);
        choice[i] = own ? 'q:' + own.key : (sv || '').startsWith('q:') && ownQs().some(q => 'q:' + q.key === sv) ? sv : (hd && !notKept(hd) && distinct(i).length ? 'new' : '');
      });
      guesses = { ...choice };
      checkBtn.disabled = false;
      drawMap();
    };
    const check = () => {
      const twice = headless ? '' : fieldTwice(choice);
      plan = twice ? { error: twice, people: [] } : planMembers({ rows, cols: headless ? undefined : cols(), values, members, memberTypes: memberTypes(store.org), custom: headless ? [] : customCols() });
      importBtn.disabled = !!plan.error;
      const added = plan.error ? 0 : plan.added.length;
      importBtn.textContent = added ? `Add ${added} member${added === 1 ? '' : 's'} and invite` : 'Import';
      if (plan.error) { setChildren(out, h('p', { class: 'notice warn' }, plan.error)); return; }
      drawPlan();
    };
    // What the import will do: new people, people already on the list whose record changes (and how), and people
    // already on the list with nothing to change. New first, then updated, then existing.
    const STATUS = { new: ['chip st-new', 'New'], updated: ['chip st-upd', 'Updated'], existing: ['chip st-old', 'Existing'] };
    const drawPlan = () => {
      const order = { new: 0, updated: 1, existing: 2 };
      const list = [...plan.people].sort((a, b) => order[a.status] - order[b.status]);
      const LIMIT = 10;
      const shownPeople = showAll ? list : list.slice(0, LIMIT);
      const count = (n, label, cls) => h('span', { class: `import-count ${cls}` }, h('strong', {}, String(n)), ` ${label}`);
      setChildren(out,
        h('p', { class: 'import-counts' }, count(plan.added.length, 'new', 'is-new'), count(plan.updated.length, 'updated', 'is-upd'), count(plan.unchanged.length, 'existing, no change', 'is-old')),
        plan.added.length > 0 && h('p', { class: 'muted small' }, `${plan.added.length === 1 ? '1 person will be added as a member' : `${plan.added.length} people will be added as members`} and sent an invitation to confirm their details.`),
        plan.updated.length > 0 && h('p', { class: 'muted small' }, 'Updated: the file fills in details these members have left blank, or changes their membership type. Details they already have stay as they keep them.'),
        plan.unknownTypes.length > 0 && h('p', { class: 'notice' }, `Not one of your membership types, so ignored: ${plan.unknownTypes.join(', ')}. New members come in as ${memberTypes(store.org).default}. To use one, add it in Settings › Membership Form first.`),
        plan.twice.length > 0 && h('p', { class: 'notice' }, `In the file more than once, so only the first row is used: ${plan.twice.slice(0, 3).join(', ')}${plan.twice.length > 3 ? ` and ${plan.twice.length - 3} more` : ''}.`),
        plan.oddDates.length > 0 && h('p', { class: 'notice' }, `Date of birth not understood, so left blank: ${plan.oddDates.slice(0, 3).join(', ')}${plan.oddDates.length > 3 ? ` and ${plan.oddDates.length - 3} more` : ''}.`),
        plan.bad.length > 0 && h('p', { class: 'notice warn' }, `${plan.bad.length} row(s) skipped: they need an email address and a name. First: ${plan.bad[0]}`),
        h('ul', { class: 'plain import-preview' }, shownPeople.map(p => h('li', { class: 'row-between', 'data-status': p.status },
          h('span', {}, h('strong', {}, p.name || p.email), ' ', h('span', { class: 'muted small' }, [p.email, p.phone, p.typeName, p.accreditationProvider].filter(Boolean).join(' · ')),
            p.status === 'updated' && h('div', { class: 'small upd-what' }, 'Adds: ', p.changes.join(', ')),
            p.kept && p.kept.length > 0 && h('div', { class: 'muted small' }, `Kept as they have it: ${p.kept.join(', ')}`)),
          h('span', { class: STATUS[p.status][0] }, STATUS[p.status][1])))),
        list.length > LIMIT && h('p', {}, h('button', { class: 'show-all', type: 'button', onclick: () => { showAll = !showAll; drawPlan(); } },
          showAll ? 'Show fewer' : `… Show all ${list.length}`)));
    };
    const readFile = sheetReader({ out: mapOut, load, clear: () => { rows = null; plan = null; showAll = false; setChildren(out); setChildren(mapOut); importBtn.disabled = checkBtn.disabled = true; } });
    file.onchange = () => readFile(file.files && file.files[0]);
    checkBtn.onclick = check;
    importBtn.onclick = busy(importBtn, guard(async () => {
      const label = importBtn.textContent;
      importBtn.textContent = 'Importing…';
      checkBtn.disabled = true;
      await new Promise(r => requestAnimationFrame(() => setTimeout(r)));   // show it before the work starts
      check();
      importBtn.textContent = 'Importing…';
      if (!plan || plan.error) { importBtn.textContent = label; checkBtn.disabled = false; return; }
      importBtn.textContent = `Importing… 0 of ${plan.people.length}`;
      // New fields from the sheet become the association's own fields (asked of new members too, optional). They are saved first:
      // if the association can't take them, no one has been added yet.
      const fresh = headless ? [] : customCols().filter(c => c.fresh && !ownQs().some(q => q.key === c.key));
      const res = await runImport(store, 'members', importBtn, async ({ store: st, ...run }) => {
        if (fresh.length) {
          const joining = { ...((store.org && store.org.joining) || {}), custom: [...ownQs(), ...fresh.map(c => ({ key: c.key, label: c.label, type: 'text', options: [], level: 'optional' }))] };
          await st.saveOrg({ joining }, { joining: (store.org && store.org.joining) || {} });
          if (store.org) try { store.org.joining = joining; } catch (e) { /* a copy */ }
        }
        return applyMembers(st, plan, { newPid, ...run });
      });
      if (!res) { importBtn.textContent = 'Import'; file.value = ''; rows = null; plan = null; setChildren(out); setChildren(mapOut); await reload(); return; }
      // Keep the column and answer choices for this association's next file.
      const columns = { ...(saved.columns || {}) };
      if (!headless) head.forEach((hd, i) => { if (hd) columns[headKey(hd)] = choice[i] === 'new' ? 'q:' + qKey(hd) : choice[i] || ''; });
      const vals = { ...(saved.values || {}) };
      for (const f of Object.keys(values)) vals[f] = { ...(vals[f] || {}), ...values[f] };
      const memberImport = { columns, values: vals };
      await store.saveOrg({ memberImport }).catch(e => console.error('import settings', e));
      if (store.org) try { store.org.memberImport = memberImport; } catch (e) { /* a copy in some stores */ }
      toast(`${res.added} added, ${res.updated} updated, ${res.unchanged} already up to date`, 'ok');
      importBtn.textContent = 'Import';
      file.value = ''; rows = null; plan = null; setChildren(out); setChildren(mapOut); checkBtn.disabled = true;
      await reload();
    }));
    return h('div', { class: 'import-step' },
      h('p', {}, h('label', {}, 'Choose a file (.xlsx or .csv) ', file)), mapOut,
      h('p', {}, checkBtn, ' ', importBtn), out);
  }

  // Adding one person by hand, in a pop-up: name and email. They are invited: they join, and share their own details,
  // when they accept.
  function addMemberModal() {
    const inp = (attrs) => h('input', { autocomplete: 'off', ...attrs });
    const first = inp({ required: true, ...NAME_RULE }), last = inp({ required: true, ...NAME_RULE }), email = inp({ type: 'email', required: true });
    const dlg = h('dialog', { class: 'modal add-member-modal', 'aria-label': 'Add a member' });
    const close = () => { dlg.close(); dlg.remove(); };
    const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Send invitation');
    const form = h('form', { class: 'add-member', onsubmit: busy(btn, guard(async e => {
      e.preventDefault();
      const key = emailKey(email.value);
      const had = members.find(u => u.email === key) || null;
      if (had && suspendedBefore(store.org, had)) { toast(`${had.name || key} was suspended in ${yearName(had.renewedYear, store.org)}. Open them from that year\u2019s list to lift it.`, 'warn'); return; }
      if (had && ['member', 'suspended'].includes(membershipOf(had))) { toast(`${had.name || key} is already a member.`, 'warn'); return; }
      if (had && membershipOf(had) === 'invited') { toast(`${had.name || key} is already invited.`, 'warn'); return; }
      const given = { firstName: first.value.trim(), lastName: last.value.trim() };
      const p = { email: key, ...given, name: had ? had.name : fullName(given.firstName, given.lastName), existing: had,
        ...(had && had.renewedYear ? {} : { joinedYear: thisYear }) };
      if (had) {
        p.status = 'updated';
        p.fills = Object.fromEntries(FILLABLE.filter(([k]) => given[k] && !String(had[k] || '').trim()).map(([k]) => [k, given[k]]));
      } else p.status = 'new';
      await applyMembers(store, { people: [p] }, { newPid, byHand: true });
      // Someone already known here (asked to join, or a member before) is a member straight away.
      toast(!had || ['unsent', 'declined'].includes(had.invite) ? `Invitation sent to ${p.name}` : `${p.name} added as a member`, 'ok');
      close();
      await reload();
    })) },
      h('h2', {}, 'Add a member'),
      h('div', { class: 'two-up' }, h('label', {}, 'First name', first), h('label', {}, 'Last name', last)),
      h('label', {}, 'Email', email),
      h('p', { class: 'muted small' }, 'They choose whether to join, and share their own details when they accept.'),
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), btn));
    dlg.append(form);
    dlg.addEventListener('cancel', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    first.focus();
  }

  // The list: waiting for approval first, then everyone else, by first name. Approving and rejecting is done in the
  // Join requests card above it (or on the member's profile); so is suspending.
  // One filter: membership type, which also covers where they stand (waiting, suspended...). With none ticked, rejected people and non-members stay off the list.
  // A past year has its own ticks, and shows the type each member had then (by its name now, or as it was if since removed).
  const types = memberTypes(store.org);
  const standing = u => {
    if (!past) return standingOf(store.org, u);
    const t = types.types.find(x => x.key === u.membership);
    return u.membership ? { key: u.membership, label: t ? t.name : u.typeName, chip: 'type' } : { key: 'member', label: types.default, chip: 'ok' };
  };
  // New: joined this year. It is a tag beside their type, so it has a filter choice of its own.
  const NEW = 'new-member', isNew = u => !past && isNewMember(store.org, u);
  const BEARER = 'office-bearer', titleOf = u => (past ? '' : bearerTitle(store.org, u.pid));
  const ADMIN = 'admin', isAdmin = u => !!admins && admins.has(String(u.email || '').toLowerCase());
  const hasKey = (u, k) => (k === NEW ? isNew(u) : k === BEARER ? !!titleOf(u) : k === ADMIN ? isAdmin(u) : standing(u).key === k);
  const inFilter = u => {
    const k = standing(u).key, ship = past ? ui.yearShip : ui.mship;
    return ship.length ? ship.some(x => hasKey(u, x)) : past || !['rejected', 'nonmember'].includes(k);
  };
  const nameOf = u => u.name || fullName(u.firstName, u.lastName);
  // The year button: the year in progress and every past year there is a list for, with how many members each had.
  const current = () => members.filter(u => !suspendedBefore(store.org, u));       // someone suspended does not carry over to a new year
  const onList = () => current().filter(u => ['member', 'suspended'].includes(membershipOf(u)));
  const people = n => `${n} member${n === 1 ? '' : 's'}`;
  const yearButton = () => {
    const b = h('button', { type: 'button', class: 'btn year-btn', 'aria-haspopup': 'dialog', onpointerenter: () => store.membershipYearCounts().catch(() => {}) },
      h('strong', {}, yearName(ui.year || thisYear, store.org)), h('span', { class: 'muted' }, past ? 'Past year' : 'Current'), h('span', { class: 'year-caret', 'aria-hidden': 'true' }, '\u25be'));
    b.onclick = busy(b, guard(async () => {
      const counts = (await store.membershipYearCounts()).filter(c => c.year < thisYear);
      const row = (year, n) => { const on = year === (ui.year || thisYear);
        return h('button', { type: 'button', class: 'year-row' + (on ? ' on' : ''), 'aria-pressed': String(on), onclick: () => { pop.close(); pick(year); } },
          h('strong', {}, yearName(year, store.org)), year === thisYear && h('span', { class: 'chip ok' }, 'Current'), h('span', { class: 'muted year-n' }, people(n))); };
      const pop = popup('year-pop', 'Membership year', row(thisYear, onList().length), counts.map(c => row(c.year, c.members)));
      const at = b.getBoundingClientRect();                          // under the button on a computer (see style.css)
      pop.dlg.style.setProperty('--x', `${at.left}px`); pop.dlg.style.setProperty('--y', `${at.bottom + 6}px`);
    }));
    return b;
  };
  const pick = guard(async year => {
    const y = year === thisYear ? null : year;
    past = y ? await store.listMembershipYear(y) : null;
    ui.year = y; ui.yearShip = [];
    draw();
    const b = wrap.querySelector('.year-btn'); if (b) b.focus({ preventScroll: true });
  });
  // Office bearers and their profiles. Saving goes into the association's settings, so linking is for a Full Admin.
  const later = new Set();                                       // notices closed with × : back the next time the page opens
  const saveBearer = (at, patch) => guard(async () => {
    const bearers = (store.org.bearers || []).map((b, i) => (i === at ? { ...b, ...patch(b) } : b));
    await store.saveOrg({ bearers, updatedAt: new Date().toISOString() });
    draw();
  })();
  const bearerNotices = () => (past || !isFullAdmin(ctx.S) ? [] : unlinkedBearers(store.org, members).filter(x => !later.has(x.at)).map(({ bearer, at, matches }) => {
    const link = u => saveBearer(at, () => ({ pid: String(u.pid), name: nameOf(u) }));
    const notThem = () => saveBearer(at, b => ({ not: [...(b.not || []), ...matches.map(u => String(u.pid))] }));
    const choose = () => {
      const pop = popup('list-acts', `${bearer.role}: ${bearer.name}`, matches.map(u => h('button', { type: 'button', class: 'btn', onclick: () => { pop.close(); link(u); } }, `${nameOf(u)} \u00b7 ${u.email}`)));
    };
    return h('div', { class: 'notice warn bearer-note', role: 'status' },
      h('p', {}, h('strong', {}, bearer.name), ' is listed as ', h('strong', {}, bearer.role), matches.length === 1 ? ' and is now a member.' : `. ${matches.length} members have this name.`),
      h('div', { class: 'bearer-note-acts' },
        h('button', { type: 'button', class: 'btn small primary', onclick: () => (matches.length === 1 ? link(matches[0]) : choose()) }, matches.length === 1 ? 'Link profile' : 'Choose profile'),
        h('button', { type: 'button', class: 'btn small', onclick: notThem }, matches.length === 1 ? 'Not the same person' : 'None of them')),
      h('button', { type: 'button', class: 'bearer-x', 'aria-label': 'Close', onclick: () => { later.add(at); draw(); } }, '\u00d7'));
  }));
  const change = (list, kind) => guard(async () => {
    for (const u of list) {
      Object.assign(u, MEMBER_CHANGE[kind](store.org, u));
      await store.saveUmpire({ ...u, updatedAt: new Date().toISOString() });
    }
    draw();
    if (ctx.refreshPending) ctx.refreshPending();                // the count beside My Organisation
  })();
  const draw = () => {
    keepFilters();
    const list = past || current();
    const n = fn => list.filter(fn).length;
    // Choices without counts; a membership nobody has is left out (unless it is ticked).
    const mshipOpts = past ? [...new Map(list.map(u => { const s = standing(u); return [s.key, s.label]; }))].sort((a, b) => a[1].localeCompare(b[1]))
      : [...standings(store.org), [NEW, 'New umpire'], [BEARER, 'Office bearers'], [ADMIN, 'Admin']].filter(([k]) => ui.mship.includes(k) || n(u => hasKey(u, k)) > 0);
    // Changed in place: an open Filter pop-up ticks this same list, so it must stay the one the page reads.
    const ship = past ? ui.yearShip : ui.mship;
    if (!past) for (let i = ship.length - 1; i >= 0; i--) if (!mshipOpts.some(o => o[0] === ship[i])) ship.splice(i, 1);
    const q = ui.q.trim().toLowerCase();
    // Default order: people waiting for approval first, then by first name. Clicking a column heading sorts by it
    // (A to Z, then Z to A on the next click); empty values stay at the end either way, and ties go by last then first name.
    const SORTS = {
      first: { label: 'First name', val: u => nameParts(u).firstName },
      last: { label: 'Last name', val: u => nameParts(u).lastName },
      membership: { label: 'Membership type', val: u => standing(u).label },
    };
    const titles = list.some(u => titleOf(u));                    // the column is there once someone is linked
    if (titles) SORTS.role = { label: 'Office bearer', val: titleOf };
    const text = (a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
    const sortBy = ui.sort && SORTS[ui.sort.key];
    const shown = list.filter(u => inFilter(u) && (!q || `${nameOf(u)} ${u.email}`.toLowerCase().includes(q)))
      .sort(sortBy
        ? (a, b) => {
            const x = sortBy.val(a), y = sortBy.val(b);
            if (!x !== !y) return x ? -1 : 1;                           // empty values last, whichever way it is sorted
            return (text(x, y) * (ui.sort.dir === 'desc' ? -1 : 1)) || compareMembers(a, b);
          }
        : past ? compareMembers : (a, b) => Number(membershipOf(b) === 'applied') - Number(membershipOf(a) === 'applied') || compareMembers(a, b));
    const sortOn = (key, dir) => { ui.sort = { key, dir: dir || (ui.sort && ui.sort.key === key && ui.sort.dir === 'asc' ? 'desc' : 'asc') }; draw(); const b = wrap.querySelector(`[data-sort="${key}"]`); if (b) b.focus(); };
    const sortHead = key => {
      const on = ui.sort && ui.sort.key === key ? ui.sort.dir : '';
      return h('th', { 'aria-sort': on === 'asc' ? 'ascending' : on === 'desc' ? 'descending' : 'none' },
        h('button', { type: 'button', class: 'sort-btn' + (on ? ' on' : ''), 'data-sort': key, title: `Sort by ${SORTS[key].label.toLowerCase()}`, onclick: () => sortOn(key) },
          SORTS[key].label, h('span', { class: 'sort-arrow', 'aria-hidden': 'true' }, on === 'asc' ? '\u25b2' : on === 'desc' ? '\u25bc' : '\u21c5')));
    };
    // One Filter pop-up: Membership Type, each choice with its count (ticks add together). Phones have no heading row, so the pop-up also holds the sort there.
    const nOn = ship.length;
    const toggleIn = (list, k) => { const at = list.indexOf(k); if (at >= 0) list.splice(at, 1); else list.push(k); };
    const matchQ = u => !q || `${nameOf(u)} ${u.email}`.toLowerCase().includes(q);
    const openFilter = () => filterPopup({
      title: window.matchMedia('(max-width: 640px)').matches ? 'Sort & filter' : 'Filter',   // only a phone's pop-up has the sort choices
      groups: () => [
        { title: 'Membership type', items: mshipOpts.map(([v, l]) => ({ label: l, n: n(u => matchQ(u) && hasKey(u, v)), on: ship.includes(v), toggle: () => toggleIn(ship, v) })) },
        { title: 'Sort By', single: true, cls: 'only-phone', items: Object.entries(SORTS).map(([k, st]) => { const on = ui.sort && ui.sort.key === k ? ui.sort.dir : '';
          return { label: st.label + (on === 'asc' ? ' A\u2192Z' : on === 'desc' ? ' Z\u2192A' : ''), on: !!on, toggle: () => { ui.sort = { key: k, dir: on === 'asc' ? 'desc' : 'asc' }; } }; }) }],
      onChange: draw, onClear: () => { ship.length = 0; } });

    const membershipCell = u => {
      const s = standing(u);
      return [h('span', { class: 'chip ' + s.chip }, s.label), isNew(u) && h('span', { class: 'chip new-tag' }, 'New')];
    };
    const search = h('input', { type: 'search', class: 'member-search', placeholder: 'Search name or email', value: ui.q, 'aria-label': 'Search members' });
    search.classList.add('su-search');
    search.oninput = () => { ui.q = search.value; draw(); const s2 = wrap.querySelector('.member-search'); if (s2) { s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); } };
    const COLS = ['first', 'last', ...(titles ? ['role'] : []), 'membership'];
    // People who have asked to join, with the details they gave (the list below keeps those off the page).
    const requests = past ? [] : members.filter(u => membershipOf(u) === 'applied').sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || compareMembers(a, b));
    const needApproval = joinSettings(store.org).membershipRequired;
    const asked = joinFieldsFor(store.org);
    // Only a Full Admin decides about their own request (the database refuses anyone else).
    const decides = u => u.email !== (ctx.S.user || {}).email || isFullAdmin(ctx.S);
    const notOwn = () => h('span', { class: 'muted small' }, 'Another admin decides about your own request.');
    const detail = (u, f) => (f.custom ? (u.answers || {})[f.key] : f.key === 'dob' && u.dob ? new Date(`${u.dob}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : u[f.key]);
    const asked_ = u => new Date(u.createdAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
    // Review: one pop-up for all the requests. The chosen one shows what they filled in (blank fields are left out),
    // with Approve and Reject; the others are a tap away.
    const openRequests = startPid => {
      let at = startPid || (requests[0] && requests[0].pid);
      const box = h('div', { class: 'req-pop' });
      const act = async (u, kind) => {
        await change([u], kind);
        requests.splice(requests.indexOf(u), 1);
        if (!requests.length) { pop.close(); return; }
        at = requests[0].pid; fill();
      };
      const fill = () => setChildren(box, requests.map(u => u.pid === at
        ? h('div', { class: 'req-one open', 'data-pid': u.pid },
            h('div', { class: 'req-name' }, profileLink(u), u.createdAt && h('span', { class: 'muted small' }, `asked ${asked_(u)}`)),
            h('div', { class: 'muted small' }, u.email),
            (() => { const filled = asked.filter(f => detail(u, f)); return filled.length
              ? h('dl', { class: 'request-details' }, filled.map(f => [h('dt', {}, f.label), h('dd', {}, detail(u, f))]))
              : h('p', { class: 'muted small' }, 'No other details given.'); })(),
            !decides(u) ? notOwn() : h('div', { class: 'req-acts' },
              h('button', { type: 'button', class: 'btn danger', onclick: () => act(u, 'reject') }, 'Reject'),
              h('button', { type: 'button', class: 'btn primary', onclick: () => act(u, 'approve') }, 'Approve')))
        : h('button', { type: 'button', class: 'req-one', 'data-pid': u.pid, onclick: () => { at = u.pid; fill(); } },
            h('span', {}, h('strong', {}, u.name), h('span', { class: 'muted small' }, ` ${u.email}${u.createdAt ? ' \u00b7 ' + asked_(u) : ''}`)), h('span', { class: 'muted', 'aria-hidden': 'true' }, '\u203a'))));
      fill();
      const pop = popup('req-popup', 'Join requests', box);
    };
    const requestsCard = () => h('section', { class: 'card join-requests' },
      h('h2', {}, 'Join Requests ', h('span', { class: 'chip warn' }, String(requests.length))),
      h('ul', { class: 'plain request-list' }, requests.map(u => h('li', { class: 'request', 'data-pid': u.pid },
        h('div', { class: 'request-main' }, h('strong', {}, u.name), h('div', { class: 'muted small' }, u.email, u.createdAt && ` \u00b7 asked ${asked_(u)}`)),
        h('div', { class: 'request-actions' },
          h('button', { type: 'button', class: 'btn small', onclick: () => openRequests(u.pid) }, 'Review'),
          decides(u) && h('button', { type: 'button', class: 'btn small primary', onclick: () => change([u], 'approve') }, 'Approve'))))));
    // On a phone the requests fold into one bar that opens the same pop-up.
    const requestsBar = () => h('button', { type: 'button', class: 'join-bar', onclick: () => openRequests() },
      h('strong', {}, `${requests.length} join request${requests.length === 1 ? '' : 's'}`),
      h('span', { class: 'join-bar-names' }, requests.map(u => nameParts(u).firstName || u.name).join(', ')), h('span', { 'aria-hidden': 'true' }, '\u203a'));
    // Downloading the list (written down first) and emailing the members: Full Admins only. Another admin with Members gets the Membership form, which is in Settings for a Full Admin. Side by side on a computer, under one button on a phone.
    const listActions = () => (!isFullAdmin(ctx.S) ? [h('a', { class: 'btn', href: '/settings/membership-form' }, 'Membership form')] : [
      h('button', { type: 'button', class: 'btn', disabled: !shown.length, onclick: guard(async () => { await store.recordExport('members', `members ${yearName(ui.year || thisYear, store.org)}`, shown.length); downloadCsv(`${store.org.name || 'Association'} members ${yearName(ui.year || thisYear, store.org).replace('/', '-')}.csv`.replace(/[^\w .-]+/g, ''),
        membersCsv(shown.map(u => ({ ...nameParts(u), email: u.email, type: standing(u).label })))); }) }, 'Download'),
      !past && emailBtn('Email these', shown)].filter(Boolean));
    const wide = listActions();
    wide.forEach(b => b.classList.add('tools-wide'));
    setChildren(wrap,
      pageBanner({ title: 'Members', photo: 'members-hats', focus: MEMBERS_FOCUS,
        tabs: h('div', { class: 'mem-bar', style: past ? 'visibility:hidden' : null }, h('button', { class: 'btn su-btn su-btn-primary add-member-btn', type: 'button', onclick: addMemberModal }, '+ Add a member')) }),
      requests.length > 0 && requestsCard(),
      requests.length > 0 && requestsBar(),
      h('div', { class: 'page-tools su-toolbar' }, yearButton(), h('span', { class: 'su-search-wrap' }, ICONS.search(), search), filterButton(nOn, openFilter, h('span', {}, h('span', { class: 'sf-sort' }, 'Sort & '), 'Filter')), h('span', { class: 'tools-gap' }), wide,
        wide.length > 0 && h('button', { type: 'button', class: 'btn tools-more', 'aria-label': 'More', onclick: () => {
          const acts = listActions(), pop = popup('list-acts', people(shown.length), acts);
          acts.forEach(b => b.addEventListener('click', () => pop.close()));
        } }, '\u22ef')),
      past && h('p', { class: 'notice warn year-note' }, `Members from ${yearRange(ui.year, store.org)}, with the type each one had that year. Changes you make now don\u2019t alter it.`),
      bearerNotices(),
      h('section', { class: 'card member-card' },
        shown.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'board members' + (titles ? ' with-role' : '') },        // stacks into cards on a phone
          h('thead', {}, h('tr', {}, COLS.map(sortHead), h('th', { class: 'm-go', 'aria-hidden': 'true' }))),
          // The whole row opens the profile: one link (on the first name, read out as the full name), the row lights up
          // as one on hover, and a chevron at the end says it goes somewhere.
          h('tbody', {}, shown.map(u => { const st = past ? 'member' : membershipOf(u), here = !past || members.some(m => m.pid === u.pid); return h('tr', { class: (here ? 'm-row ' : '') + (st === 'applied' ? 'needs' : ['suspended', 'rejected', 'nonmember', 'invited', 'declined'].includes(st) ? 'inactive' : ''), 'data-pid': u.pid,
              onclick: e => { if (!e.target.closest('a, button, select, input')) { const a = e.currentTarget.querySelector('a.member-link'); if (a) a.click(); } } },
            h('td', { class: 'm-first' }, here ? h('a', { class: 'member-link', href: `/member/${encodeURIComponent(u.pid)}`, 'aria-label': `${nameOf(u)}, open profile` }, nameParts(u).firstName || u.name) : h('span', { class: 'm-name' }, u.firstName)),
            h('td', { class: 'm-last' }, nameParts(u).lastName ? h('span', { class: 'm-name' }, nameParts(u).lastName) : ''),
            titles && h('td', { class: 'm-role' }, titleOf(u) ? h('span', { class: 'chip bearer' }, titleOf(u)) : ''),
            h('td', { class: 'm-type' }, membershipCell(u)),
            h('td', { class: 'm-go', 'aria-hidden': 'true' }, here ? '\u203a' : '')); }))))
          : h('p', { class: 'muted' }, list.length ? 'No one matches.' : 'No members yet. Add them one by one, bulk upload your membership list below, or send people the link from Settings so they can apply.')),
      !past && h('details', { class: 'card import-card', open: ui.importOpen || !members.length, ontoggle: e => { ui.importOpen = e.currentTarget.open; } },
        h('summary', {}, 'Bulk upload your membership list'),
        h('p', { class: 'muted' }, 'Add many members at once. Each person in the file becomes a member and is invited to confirm their details; anyone already on your list is updated, not added twice.'),
        membershipImport()));
  };
  draw();
  return freshOnEntry(wrap, check);
}
