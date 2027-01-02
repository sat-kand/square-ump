// Screens about associations: choosing one, creating one, and its settings.
// Every association has its own umpires, officers, fixtures and allocations.

import { changeSeason } from './safe-save.js';
import { h, toast, busy, setChildren, todayLocal, ask, popup, checkFields, pageHead, titleBar, sectionHead, emptyState, navigate, hasUnsaved } from './ui.js';
import { openNewSeason, seasonIsOver } from './added-dates.js';
import { syncFixtures, UNFINISHED } from './rounds.js';
import { regroupStored } from './own-fixtures.js';
import { fixturesSection, fixturesSummary } from './views-fixtures.js';
import { fixtureApi, fetchSeasons, fetchCompetitions, mayFetch, playhqOn } from './fixtures.js';
import { playerUmpireAllowed, hasFlag } from './player-umpire.js';
import { emailKey, joinSettings, COMPS, DEFAULT_GROUPS, firstGroup, guessGroup, groupKeyOf, suggestGroupName, suggestGroups, compareGrades, gradeShort, fullName, standingOf, suggestMembers, bearerMatches, bearerLinked } from './logic.js';
import { applyOrg } from './org-setup.js';
import { orgTile, shrinkLogo, blobToDataUrl } from './org-logo.js';
import { isAppMode, ICONS } from './app-shell.js';
import { viewReportForm } from './views-reports.js';
import { plainError } from './errors.js';
import { memberTypesCard } from './views-member-types.js';
import { viewJoinForm } from './views-join-form.js';
import { reportForm, TIME_ZONES, orgZone } from './reports.js';
import { siteOrigin } from './sites.js';
import { PERMS, PERM_KEYS, permLabels, isFullAdmin, can } from './perms.js';

// A PlayHQ page link or the bare id -> the organisation id.
export function playhqIdFrom(text) {
  const m = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(text || '');
  return m ? m[0].toLowerCase() : '';
}

// The id format for a new association, for whoever sets one up.
// 'Parramatta District Cricket Association' -> 'parramatta-district-cricket-association-x7k2'
export function orgIdFrom(name, rand = Math.random) {
  const slug = (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'association';
  return `${slug}-${Math.floor(rand() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

// Officers only: name, PlayHQ organisation, who the officers are, and the link umpires join with.
let tabsScroll = 0;                                             // how far the Settings tabs were scrolled, kept across sections
export async function viewOrgSettings(ctx, section) {
  const { store, S } = ctx;
  const wrap = h('div');
  const draw = async () => setChildren(wrap, await build());
  let bgSync = null;                                           // the background PlayHQ update, if one is running
  const saved = new Set();                                     // sections saved since Settings was opened: their button says so

  // One Save for a section, however many cards it has, at the bottom of the screen. It is greyed out until something is
  // different from what was loaded (putting it back greys it again), and leaving the page with changes asks first (ui.js).
  // A part: { form, snap(): what it holds, was(): its settings as loaded, valid(), label?(), hidden?(): nothing here to save }.
  // `write` saves the changed ones; `loaded` lets the store leave alone what was not changed here (saveOrg).
  function saveBar(key, parts, write) {
    const was = new Map(parts.map(p => [p, p.snap()]));
    const loaded = Object.assign({}, ...parts.map(p => p.was()));
    const changed = () => parts.filter(p => p.snap() !== was.get(p));
    const btn = h('button', { class: 'btn primary', type: 'button' });
    const note = h('span', { class: 'muted small save-note' });
    const bar = h('div', { class: 'savebar settings-save' }, note, btn);
    let stored = false;                                        // written: what follows (a PlayHQ update) is not an unsaved change
    const update = () => {
      if (stored) return;
      const list = changed(), dirty = !!list.length;
      bar.hidden = parts.every(p => p.hidden && p.hidden());
      bar.toggleAttribute('data-unsaved', dirty);
      note.textContent = dirty ? 'Unsaved changes' : '';
      btn.disabled = !dirty;
      btn.textContent = dirty ? list.map(p => p.label && p.label()).find(Boolean) || 'Save' : saved.has(key) ? 'Saved' : 'Save';
    };
    const save = busy(btn, async () => {
      const list = changed();
      if (!list.length || !list.every(p => p.valid())) return;
      await write(list, () => { stored = true; saved.add(key); bar.removeAttribute('data-unsaved'); note.textContent = ''; }, btn, loaded);
      await draw();
    });
    btn.onclick = save;
    for (const p of parts) {
      for (const type of ['input', 'change', 'click']) p.form.addEventListener(type, () => setTimeout(update, 0));       // after the field's own handler
      p.form.addEventListener('submit', e => e.preventDefault());
      // Enter in a box saves (the form has no button of its own for the browser to press).
      p.form.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input:not([type=checkbox]):not([type=file])')) { e.preventDefault(); save(); } });
    }
    update();
    return bar;
  }

  // Player umpires: whether members may choose their own games, in which groups, and the line they see about it.
  function playerUmpirePart() {
    const org = store.org;
    if (!playerUmpireAllowed(org)) return null;           // switched on per association by the platform owner
    const p = org.playerUmpire || {};
    const on = h('input', { type: 'checkbox', checked: !!p.enabled });
    const text = h('textarea', { rows: 2 }, p.description || '');
    const chosen = Array.isArray(p.groups) ? p.groups : [];             // none until the officer ticks some
    const groupBoxes = COMPS.map(c => [c.key, h('input', { type: 'checkbox', checked: chosen.includes(c.key) })]);
    const title = h('input', { value: p.title || '', 'aria-label': 'Name for player umpiring' });
    const groupErr = h('p', { class: 'notice warn', hidden: true, role: 'alert' }, 'Choose at least one group, or switch player umpires off.');
    groupBoxes.forEach(([, bx]) => bx.addEventListener('change', () => { if (groupBoxes.some(([, x]) => x.checked)) groupErr.hidden = true; }));
    // Off clears and locks the groups; on lets them be ticked (at least one is needed to save).
    const syncBoxes = () => groupBoxes.forEach(([, bx]) => { if (!on.checked) bx.checked = false; bx.disabled = !on.checked; });
    on.addEventListener('change', () => { syncBoxes(); if (!on.checked) groupErr.hidden = true; });
    syncBoxes();
    const ticked = () => groupBoxes.filter(([, b]) => b.checked).map(([k]) => k);
    const patch = () => {
      const groups = ticked();
      // Switched on, or given a group it did not have: new to members who already answered.
      const added = on.checked && groups.length && (!p.enabled || !(p.groups || []).length || groups.some(k => !(p.groups || []).includes(k)));
      return { playerUmpire: { ...p, enabled: on.checked, groups, title: title.value.trim(), description: text.value.trim(),
        ...(added ? { addedAt: new Date().toISOString() } : {}) } };
    };
    const loaded = patch();
    const card = h('form', { class: 'card player-card' },
    h('h2', {}, 'Player umpires'),
    h('label', { class: 'inline' }, on, ' Let members choose their own games to umpire'),
    h('p', { class: 'muted small' }, 'In these groups:'),
    h('div', { class: 'row-gap' }, groupBoxes.map(([k, b]) => h('label', { class: 'inline' }, b, ' ', COMPS.find(c => c.key === k).label))),
    groupErr,
    h('label', {}, 'What it is called (leave empty for "Player umpire")', title),
    h('label', {}, 'Note for umpires (leave empty to show nothing)', text));
    return {
      form: card,
      snap: () => JSON.stringify([on.checked, ticked(), title.value.trim(), text.value.trim()]),
      valid: () => {                                        // switched on with nowhere to choose games: nothing for members to see
        const none = on.checked && !ticked().length;
        groupErr.hidden = !none;
        if (none) toast('Choose at least one group for player umpires', 'err');
        return !none;
      },
      patch,
      was: () => loaded,
    };
  }

  // Groups and grades: which grades are allocated together (Allocate tiles, availability, reports). Suggested
  // from the fixtures; the officer adjusts once.
  async function groupsPart() {
    const org = store.org;
    // The grades and competitions from the last fixture sync, as PlayHQ lists them. Before the first sync, from the games held.
    const seen = new Map(Object.entries(org.gradeComps || {}));
    if (!seen.size) {
      let lists = [];
      try { lists = await store.listFixtureLists(); } catch (e) { console.error(e); }
      for (const l of lists) for (const g of l.games || []) if (!g.removed && !seen.has(g.grade)) seen.set(g.grade, g.comp || '');
      for (const gr of Object.keys(org.gradeGroups || {})) if (!seen.has(gr)) seen.set(gr, '');
    }
    let grades = [...seen.keys()];
    let season = null;
    try { season = await store.getSeason(); } catch (e) { console.error(e); }
    const today = todayLocal();
    // Every grade needs a group, so the old All grades group stands in only while grades have none. Otherwise an
    // association can have no groups at all, until the officer adds one.
    const ui = {
      groups: (Array.isArray(org.groups) && org.groups.length ? org.groups : grades.length ? DEFAULT_GROUPS : []).map(g => ({ ...g })),
      gradeGroups: { ...(org.gradeGroups || {}) },
    };
    const groupOf = gr => ui.gradeGroups[gr] && ui.groups.some(g => g.key === ui.gradeGroups[gr]) ? ui.gradeGroups[gr]
      : (ui.groups.find(g => g.key === groupKeyOf(suggestGroupName(seen.get(gr) || '', org.name || ''))) || ui.groups[0]).key;
    // Groups with no grades (left from another association's fixtures, say) are not kept.
    if (grades.length) ui.groups = ui.groups.filter(g => g.own || grades.some(gr => groupOf(gr) === g.key));   // a group the officer made stays, grades or not
    if (!ui.groups.length && grades.length) ui.groups = DEFAULT_GROUPS.map(g => ({ ...g }));
    // Grades in their group's order, then by competition, then oldest / highest grade first.
    const gi = k => ui.groups.findIndex(g => g.key === k);
    grades = grades.sort((a, b) => gi(groupOf(a)) - gi(groupOf(b)) || (seen.get(a) || '').localeCompare(seen.get(b) || '') || compareGrades(a, b));
    const box = h('div');
    // Groups named from the competitions themselves, each grade in its competition's group.
    // Groups named after the competitions, each grade in its competition's group. Which grades need
    // umpires is left exactly as it is.
    const useSuggestions = async () => {
      if (!await ask('Put every grade back in the group of its competition? Grades you moved go back, and groups left empty are removed. Which grades need umpires stays as it is. Nothing changes until you tap Save.', { ok: 'Use competition groups' })) return;
      const sug = suggestGroups([...new Set(seen.values())].filter(Boolean), org.name || '',
        ui.groups);
      if (!sug.groups.length) return;
      const before = new Map(ui.groups.map(g => [g.key, g]));
      const now = new Date().toISOString();
      ui.groups = sug.groups.map(g => ({ ...g, ...(before.has(g.key) ? { ...(before.get(g.key).addedAt ? { addedAt: before.get(g.key).addedAt } : {}), ...(before.get(g.key).closed ? { closed: true } : {}), ...(before.get(g.key).own ? { own: true } : {}) } : { addedAt: now }) }));
      for (const g of before.values()) if (g.own && !ui.groups.some(x => x.key === g.key)) ui.groups.push(g);
      ui.gradeGroups = Object.fromEntries(grades.map(gr => [gr, sug.compGroup[seen.get(gr)] || ui.groups[0].key]));
      ui.groups = ui.groups.filter(g => g.own || Object.values(ui.gradeGroups).includes(g.key));
      grades.sort((a, b) => gi(groupOf(a)) - gi(groupOf(b)) || (seen.get(a) || '').localeCompare(seen.get(b) || '') || compareGrades(a, b));
      draw2();
      box.closest('form')?.dispatchEvent(new Event('input', { bubbles: true }));
    };
    // The grades of a group, as a pill: how many, and how many need umpires. Tapping it opens the list.
    const dirty = () => box.closest('form')?.dispatchEvent(new Event('input', { bubbles: true }));
    const gradesPill = g => {
      const mine = grades.filter(gr => groupOf(gr) === g.key);
      return h('button', { class: 'grade-pill' + (mine.length ? '' : ' empty'), type: 'button', disabled: !grades.length, 'aria-label': `Grades in ${g.name || 'this group'}`, onclick: () => gradesModal(g) },
        h('strong', {}, mine.length ? `${mine.length} grade${mine.length === 1 ? '' : 's'}` : grades.length ? '+ Add grades' : '0 grades'),
        grades.length > 0 && h('span', { class: 'pill-chev', 'aria-hidden': 'true' }, ' ›'));
    };
    // Which grades are in a group: move one out, or bring one in from another group. Grouping only: which grades
    // need umpires is chosen with the grade picker on Allocate.
    const gradesModal = g => {
      const mine = grades.filter(gr => groupOf(gr) === g.key);
      const move = Object.fromEntries(mine.map(gr => [gr, g.key]));
      const dlg = h('dialog', { class: 'modal grades-modal', 'aria-label': `Grades in ${g.name}` });
      const names = gr => h('span', { class: 'grade-names' }, h('span', {}, gr), seen.get(gr) && h('span', { class: 'muted small' }, seen.get(gr)));
      const rows = mine.map(gr => h('div', { class: 'grade-row grade-setting' },
        h('span', { class: 'grade-tick' }, h('span', { class: 'chip grade' }, gradeShort(gr)), names(gr)),
        ui.groups.length > 1 && h('select', { class: 'in-sm grade-move', 'aria-label': `Group for ${gr}`, onchange: e => { move[gr] = e.target.value; } },
          ui.groups.map(x => h('option', { value: x.key, selected: x.key === g.key }, x.key === g.key ? `In ${x.name || 'this group'}` : `Move to ${x.name || '(no name)'}`)))));
      const bring = new Set();
      const others = ui.groups.filter(x => x.key !== g.key).map(x => ({ x, list: grades.filter(gr => groupOf(gr) === x.key) })).filter(o => o.list.length);
      const bringCount = h('span', { class: 'muted small' });
      const showBring = () => { bringCount.textContent = bring.size ? `${bring.size} to bring in` : ''; };
      const otherBlock = others.length > 0 && h('details', { class: 'bring-grades', open: !mine.length },
        h('summary', {}, mine.length ? 'Bring grades in from another group' : 'Choose grades to bring into this group', ' ', bringCount),
        others.map(o => h('div', { class: 'bring-group' },
          h('h4', {}, `From ${o.x.name || '(no name)'}`),
          o.list.map(gr => h('label', { class: 'grade-tick grade-row' },
            h('input', { type: 'checkbox', 'aria-label': `Bring ${gr} into ${g.name || 'this group'}`, onchange: e => { e.target.checked ? bring.add(gr) : bring.delete(gr); showBring(); } }),
            h('span', { class: 'chip grade' }, gradeShort(gr)), names(gr))))));
      if (otherBlock) otherBlock.addEventListener('toggle', () => { if (otherBlock.open) requestAnimationFrame(() => otherBlock.scrollIntoView({ block: 'start', behavior: 'smooth' })); });
      const close = () => { dlg.close(); dlg.remove(); };
      const done = h('button', { class: 'btn primary', type: 'button', onclick: () => {
        for (const gr of mine) if (move[gr] !== g.key) ui.gradeGroups[gr] = move[gr];
        for (const gr of bring) ui.gradeGroups[gr] = g.key;
        grades.sort((a, b) => gi(groupOf(a)) - gi(groupOf(b)) || (seen.get(a) || '').localeCompare(seen.get(b) || '') || compareGrades(a, b));
        close(); draw2(); dirty();
      } }, 'Done');
      dlg.append(...[
        h('h2', {}, g.name || 'Grades'),
        h('p', { class: 'muted' }, mine.length ? 'The grades in this group. Members give one availability for all of them.'
          : 'No grades in this group yet. Tick the grades to move here from your other groups.'),
        mine.length > 0 && h('div', { class: 'grade-list' }, rows),
        otherBlock,
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'), done)].filter(Boolean));
      dlg.addEventListener('cancel', () => dlg.remove());
      document.body.append(dlg);
      dlg.showModal();
    };
    // A new group starts with no name: the officer types one. Its box gets the cursor.
    const addGroup = () => { ui.groups.push({ key: 'g' + Date.now().toString(36), name: '', own: true, addedAt: new Date().toISOString() }); draw2(); dirty(); box.querySelector('.group-row:last-child input')?.focus(); };
    // A group still holding upcoming dates keeps them on its availability sheet, so it stays.
    const hasDates = k => !!season && (season.calendar || []).some(e => (e.comp || firstGroup()) === k && (e.dates || []).some(d => d >= today));
    // About moving grades between groups: only while there are groups.
    const moveNote = h('p', { class: 'muted small' }, 'Moving a grade to another group moves its upcoming games there. Members\' availability is kept per group, so check it after moving grades.');
    const draw2 = () => {
      moveNote.hidden = !ui.groups.length;
      const savedGroups = (store.org && store.org.groups) || [];
      const used = k => grades.some(gr => groupOf(gr) === k);
      // The last group removed, not saved yet: it is only gone once Save is tapped, so say so rather than No Groups Yet.
      if (!ui.groups.length && savedGroups.length) {
        const names = savedGroups.map(g => g.name || 'Group');
        return setChildren(box,
          h('h3', {}, 'Groups'),
          h('p', { class: 'muted' }, `${names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]} will be removed when you save. Members then have no availability sheet to fill in.`),
          h('p', {}, h('button', { class: 'btn small', type: 'button', onclick: addGroup }, 'Add group')));
      }
      if (!ui.groups.length) {
        // No season (or it is over): the season comes first, through the Add dates steps.
        const over = seasonIsOver(season, today);
        return setChildren(box, emptyState('No groups yet', over
          ? 'Add a group to get availability from umpires. You choose the season and its dates as you go.'
          : `${(season && season.name) || 'This season'} is on, but umpires have nothing to fill in. Add a group to put its dates on an availability sheet.`,
        h('button', { type: 'button', class: 'su-btn su-btn-primary', onclick: over
          ? () => openNewSeason({ store, season, onSaved: () => navigate(location.pathname, { replace: true }) })
          : addGroup }, 'Add group')));
      }
      setChildren(box,
        h('h3', {}, 'Groups'),
        h('ul', { class: 'plain group-list' }, ui.groups.map((g, i) => h('li', { class: 'group-row' },
          h('input', { value: g.name, 'aria-label': `Group ${i + 1} name`, class: g.bad ? 'grp-bad' : null, 'aria-invalid': g.bad ? 'true' : null, oninput: e => {
            g.name = e.target.value;                        // rename it in the grade drop-downs as you type
            if (g.bad && g.name.trim()) { delete g.bad; e.target.classList.remove('grp-bad'); e.target.removeAttribute('aria-invalid'); if (!ui.groups.some(x => x.bad)) box.querySelector('.group-err')?.remove(); }
            box.querySelectorAll(`option[value="${g.key}"]`).forEach(o => { o.textContent = g.name || '(no name)'; });
          } }),
          gradesPill(g),
          h('label', { class: 'inline open-toggle', title: 'When off, members do not see this group on My availability' },
            h('input', { type: 'checkbox', 'aria-label': `${g.name || 'Group'} open for availability`, checked: !g.closed, onchange: e => { if (e.target.checked) delete g.closed; else g.closed = true; } }), ' Open for availability'),
          !used(g.key) && !hasDates(g.key) && h('button', { class: 'link', type: 'button', onclick: () => { ui.groups.splice(i, 1); draw2(); dirty(); } }, 'Remove')))),
        ui.groups.some(g => g.bad) && h('p', { class: 'group-err', role: 'alert' }, 'Give every group a name before saving.'),
        h('button', { class: 'btn small', type: 'button', onclick: addGroup }, 'Add group'),
        !grades.length && h('p', { class: 'muted' }, 'Grades appear here once fixtures have been loaded on Allocate.'),
        // Only for an association on PlayHQ, whose competitions are PlayHQ's. Otherwise the groups are the officer's own and this would undo them.
        playhqOn(org) && h('p', { class: 'row-gap' },
          h('button', { class: 'link', type: 'button', onclick: useSuggestions }, 'Regroup by competition')));
    };
    // From Add group on the Availabilities page: a new group, ready to name.
    if (!ui.groups.length && new URLSearchParams(location.search).has('add')) { ui.groups.push({ key: 'g' + Date.now().toString(36), name: '', own: true, addedAt: new Date().toISOString() }); }
    draw2();
    if (ui.groups.some(g => !g.name)) requestAnimationFrame(() => [...box.querySelectorAll('.group-row input:not([type=checkbox])')].find(i => !i.value)?.focus());
    // A group about to open (new, or ticked open again): Save tells members, so the button says so.
    const openingNow = () => {
      const wasOpen = new Map(((store.org && store.org.groups) || []).map(g => [g.key, !g.closed]));
      return ui.groups.filter(g => !g.closed && wasOpen.get(g.key) !== true);
    };
    const liveLine = h('p', { class: 'muted small playhq-check', role: 'status', 'aria-live': 'polite', hidden: true });
    const card = h('form', { class: 'card groups-card' },
      h('h2', {}, 'Availability sheet'),
      h('p', { class: 'muted' }, 'Group the grades. Umpires fill a separate availability sheet per group.'),
      liveLine,
      box,
      moveNote);
    let opened = [];
    let loaded;
    const patch = () => {
      const groups = ui.groups.map(g => ({ key: g.key, name: g.name.trim(), ...(g.addedAt ? { addedAt: g.addedAt } : {}), ...(g.closed ? { closed: true } : {}), ...(g.own ? { own: true } : {}) }));
      const gradeGroups = Object.fromEntries(grades.map(gr => [gr, groupOf(gr)]));
      // Groups members can now answer for: new and open, or closed before and open now. Members are told.
      opened = openingNow().map(g => g.key);
      return { groups, gradeGroups };
    };
    const after = async (saveBtn) => {
      applyOrg(store.org);
      // Rebuild the weeks and members' availability dates now, with games in their new groups.
      if (opened.length) await changeSeason(store, now => now && { ...now, notices: [...(now.notices || []), { id: 'n' + Date.now().toString(36), at: new Date().toISOString(), groups: opened, newGroups: opened }].slice(-20) });
      if (bgSync) await bgSync.catch(() => {});                 // let the background update finish first
      if (mayFetch(S) && store.mode !== 'demo') {     // the demo's made-up fixtures are rebuilt when Allocate opens
        // A status line that stays until the update finishes, so it never looks done while it is still working.
        const label = h('span', {}, 'Updating the availability dates from PlayHQ…');
        const status = h('p', { class: 'notice sync-status', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'spin-dot', 'aria-hidden': 'true' }), label);
        saveBtn.textContent = 'Updating…';
        saveBtn.before(status);
        try {
          await syncFixtures(store, { today: todayLocal(), onProgress: (n, of) => { label.textContent = `Updating the availability dates from PlayHQ… ${n} of ${of} grades`; } });
          toast('Availability dates and Allocate are up to date.', 'ok');
        } catch (err) {
          console.error(err);
          await changeSeason(store, now => now && { ...now, updatedAt: UNFINISHED });
          toast('Saved, but the dates could not be updated now. They will be next time Allocate opens.', 'warn');
        } finally { status.remove(); }
      } else if (store.playhq && store.mode !== 'demo') {         // fixtures uploaded or added manually: regrouped from what is stored
        saveBtn.textContent = 'Updating…';
        try { await regroupStored(store, todayLocal()); toast('Availability dates and Allocate are up to date.', 'ok'); }
        catch (err) { console.error(err); toast('Saved, but Allocate could not be regrouped just now. Save again to retry.', 'warn'); }
      } else {
        await changeSeason(store, now => now && { ...now, updatedAt: UNFINISHED });
        toast('Saved. Allocate will regroup the fixtures next time it opens.', 'ok');
      }
    };
    loaded = patch();
    if (!(org.groups || []).length) delete loaded.groups;     // only suggested so far: Save keeps them
    return {
      form: card, patch, after, was: () => loaded,
      seen, line: liveLine,
      snap: () => JSON.stringify([ui.groups.map(g => [g.key, (g.name || '').trim(), !!g.closed]), grades.length && ui.groups.length ? grades.map(groupOf) : []]),
      valid: () => {                                        // every group needs a name: nothing is saved until each has one
        for (const g of ui.groups) { if ((g.name || '').trim()) delete g.bad; else g.bad = true; }
        if (!ui.groups.some(g => g.bad)) return true;
        draw2(); box.querySelector('.grp-bad')?.focus(); return false;
      },
      label: () => (openingNow().length ? 'Save and notify' : null),
      hidden: () => !ui.groups.length && !((store.org && store.org.groups) || []).length,
    };
  }

  // The page shows the saved grades at once, then checks PlayHQ in the background: its grade list is two quick
  // requests. Only when the grades or competitions have changed, or the fixtures are more than a few minutes old,
  // are all the fixtures read again; the list is then redrawn (or, if something has been changed here, a line says so).
  async function checkPlayhq(seen, line, card) {
    if (!mayFetch(S) || store.mode === 'demo') return;
    const say = (t, spin) => { line.hidden = !t; setChildren(line, spin && h('span', { class: 'spin-dot', 'aria-hidden': 'true' }), t || ''); };
    say('Checking PlayHQ for the latest grades…', true);
    try {
      const api = fixtureApi(store), pc = store.org.playhqOrgId || 'own';
      const seasons = await fetchSeasons(api, pc);
      const cur = seasons.find(x => x.current) || seasons[0];
      if (!cur) throw new Error('No season found');
      const comps = await fetchCompetitions(api, pc, cur.id);
      const sig = JSON.stringify(comps.flatMap(c => c.grades.map(g => [g.name, c.name])).sort());
      const sigKey = `tu-grades-${store.org.id}`;
      let lastSig = null; try { lastSig = sessionStorage.getItem(sigKey); } catch (e) { /* private mode */ }
      const fresh = new Map(JSON.parse(sig));
      const same = sig === lastSig || ([...fresh].every(([g, c]) => seen.get(g) === c) && [...seen.keys()].every(g => fresh.has(g)));
      const season = await store.getSeason();
      const old = !season || Date.now() - Date.parse(season.updatedAt || 0) > 10 * 60 * 1000;
      if (same && !old) { say(''); return; }
      say('Getting the latest fixtures from PlayHQ…', true);
      await (bgSync = syncFixtures(store, { today: todayLocal(), onProgress: (n, of) => say(`Getting the latest fixtures from PlayHQ… ${n} of ${of} grades`, true) }).finally(() => { bgSync = null; }));
      try { sessionStorage.setItem(sigKey, sig); } catch (e) { /* private mode */ }
      if (!card.isConnected) return;
      if (same) { say(''); return; }
      if (!hasUnsaved()) { await draw(); toast('Grades updated from PlayHQ', 'ok'); }
      else say('PlayHQ has new or changed grades. Save or reload this page to see them.');
    } catch (e) {
      console.error(e);
      if (card.isConnected) say(`Could not reach PlayHQ just now. ${plainError(e)} Showing the grades from the last update.`);
    }
  }

  // Settings is split into sections. Desktop: the list on the left, one section on the right. Phone: the list
  // first; tapping a section opens it, with a way back. Each list item says what is set now.
  const SECTIONS = [
    { key: 'association', title: 'Association', icon: '🏏', app: 'association', tint: 'green' },
    { key: 'fixtures', title: 'Fixtures', icon: '📅', app: 'allocate', tint: 'blue' },
    { key: 'groups', title: 'Availability sheet', icon: '🗂', app: 'sheet', tint: 'blue' },
    { key: 'membership-form', title: 'Membership form', icon: '✉️', app: 'mail', tint: 'amber' },
    { key: 'match-reports', title: 'Match reports', icon: '📝', app: 'sheet', tint: 'green' },
  ];

  let officers = [];                                            // the admins, as last read (build)
  // Add an admin (o null) or change one: Full Admin, or the ticked permissions.
  function adminPopup(o) {
    const isNew = !o;
    const email = isNew ? h('input', { type: 'email', required: true, autocomplete: 'off' }) : null;
    const has = new Set(o && o.perms ? o.perms : PERM_KEYS);
    const fullBox = h('input', { type: 'checkbox', checked: isNew ? false : !(o && o.perms) });
    if (isNew) has.clear();
    const boxes = Object.fromEntries(PERMS.map(p => [p.key, h('input', { type: 'checkbox', checked: has.has(p.key) })]));
    const sync = changed => {
      if (changed === 'full') for (const b of Object.values(boxes)) b.checked = fullBox.checked;
      if (changed === 'publish' && boxes.publish.checked) boxes.allocate.checked = true;           // publishing is part of allocating
      if (changed === 'allocate' && !boxes.allocate.checked) boxes.publish.checked = false;
      if (changed !== 'full') fullBox.checked = false;
    };
    fullBox.onchange = () => sync('full');
    for (const [k, b] of Object.entries(boxes)) b.onchange = () => sync(k);
    const tick = (box, label, hint, cls = '') => h('label', { class: 'perm-tick ' + cls }, box, h('span', {}, h('strong', {}, label), hint ? h('small', { class: 'muted' }, hint) : null));
    const save = h('button', { class: 'btn primary', type: 'button' }, isNew ? 'Add admin' : 'Save');
    const remove = !isNew && h('button', { class: 'btn danger', type: 'button' }, 'Remove admin');
    const permList = h('div', { onchange: () => permList.classList.remove('missing') }, tick(fullBox, 'Full admin', 'Everything, including settings and admins', 'perm-full'),
      PERMS.map(x => tick(boxes[x.key], x.label, x.hint)));
    const p = popup('admin-pop', isNew ? 'Add admin' : 'Change admin',
      isNew ? h('label', {}, 'Email address', email) : h('p', { class: 'muted' }, o.email),
      permList,
      h('p', { class: 'admin-pop-btns' }, save, remove));
    save.onclick = busy(save, async () => {
      const perms = fullBox.checked ? null : PERM_KEYS.filter(k => boxes[k].checked);
      const none = perms && !perms.length, filled = checkFields(p.dlg);
      permList.classList.toggle('missing', !!none);
      if (none) toast('Tick at least one thing they can do', 'err');
      if (none || !filled) return;
      if (perms && store.permsReady === false) { toast('Permissions need the database update first. They can only be a Full Admin for now.', 'err'); return; }
      try {
        if (isNew) {
          const e = emailKey(email.value);
          if (officers.some(x => x.email === e)) { toast(`${e} is already an admin`, 'err'); return; }
          await store.addAdmin(e, perms);
          toast(`${e} is now an admin. They sign in at ${new URL(siteOrigin(store.org.site) || location.origin).host} with that email.`, 'ok');
        } else {
          await store.setAdminPerms(o.email, perms);
          toast('Saved', 'ok');
        }
      } catch (err) { toast(err, 'err'); return; }
      p.close(); await redrawAdmins();
    });
    if (remove) remove.onclick = busy(remove, async () => {
      if (!o.perms && officers.filter(x => !x.perms).length < 2) { toast('An association needs at least one Full Admin', 'err'); return; }
      if (!await ask(`Remove ${o.email} as an admin?`, { ok: 'Remove', danger: true })) return;
      try { await store.removeAdmin(o.email); } catch (err) { toast(err, 'err'); return; }
      p.close(); await redrawAdmins();
    });
  }

  const sortAdmins = list => list.sort((a, b) => (b.email === S.user.email) - (a.email === S.user.email) || a.email.localeCompare(b.email));
  async function redrawAdmins() {
    officers = sortAdmins(await store.listOfficers());
    wrap.querySelector('.admins-card')?.replaceWith(adminsCard());
  }
  function adminsCard() {
    const tags = perms => h('span', { class: 'perm-tags' }, permLabels(perms).map(l => h('span', { class: 'chip ' + (perms ? 'ok' : 'new') }, l)));
    const rowOf = o => {
      const me = o.email === S.user.email;
      const inner = [h('span', { class: 'admin-email' }, o.email, me ? h('span', { class: 'muted small' }, ' · you') : null), tags(o.perms)];
      return h('li', {}, me ? h('div', { class: 'admin-row' }, inner)
        : h('button', { type: 'button', class: 'admin-row', 'aria-label': `Change ${o.email}`, onclick: () => adminPopup(o) }, inner, h('span', { class: 'chev-r', 'aria-hidden': 'true' }, '›')));
    };
    return h('div', { class: 'card admins-card' }, h('h2', {}, 'Admins'),
      store.permsReady === false ? h('p', { class: 'notice warn' }, 'Admin permissions need a database update (migration 0013). Until then every admin is a Full Admin.') : null,
      h('ul', { class: 'plain admins-list' }, officers.map(rowOf)),
      h('button', { class: 'btn', type: 'button', onclick: () => adminPopup(null) }, '+ Add admin'));
  }

  function assocPart() {
    const org = store.org;
    const name = h('input', { required: true, value: org.name || '' });
    const zone = orgZone(org);
    const zones = TIME_ZONES.some(([k]) => k === zone) ? TIME_ZONES : [...TIME_ZONES, [zone, zone]];
    const tz = h('select', { 'aria-label': 'Time zone' }, zones.map(([k, t]) => h('option', { value: k, selected: k === zone }, t)));
    // The logo: shown as chosen straight away, saved with the rest of the page.
    let shown = org.logo || '', chosen = null;                  // chosen: a new picture waiting for Save
    const logoRow = h('div', { class: 'logo-row' });
    const drawLogo = () => setChildren(logoRow, orgTile({ name: org.name, logo: shown }, 76), h('div', { class: 'logo-actions' },
      h('label', { class: 'btn logo-pick' }, shown ? 'Change logo' : 'Upload logo', h('input', { type: 'file', class: 'sr-only', accept: 'image/png,image/jpeg,image/webp,image/svg+xml', onchange: pickLogo })),
      shown && h('button', { type: 'button', class: 'btn', onclick: () => { shown = ''; chosen = null; drawLogo(); } }, 'Remove')));
    const form = h('form', { class: 'card assoc-card' });
    const pickLogo = async e => {
      const file = e.target.files[0];
      if (!file) return;
      try { chosen = await shrinkLogo(file); shown = await blobToDataUrl(chosen); drawLogo(); form.dispatchEvent(new Event('input')); }
      catch (err) { toast(err, 'err'); e.target.value = ''; }
    };
    drawLogo();
    // Only where the owner has switched these emails on (docs/PULL-OUT-EMAIL.md). The database checks the address as well.
    const box = hasFlag(org, 'pull_out_email') ? h('input', { type: 'email', value: org.notifyEmail || '', maxlength: 120, autocomplete: 'off', pattern: '[^@\\s]+@[^@\\s]+\\.[A-Za-z]{2,}' }) : null;
    form.append(h('h2', {}, 'Association'), h('label', {}, 'Name', name), h('label', {}, 'Time zone', tz),
      ...(box ? [h('label', {}, 'Email when an umpire pulls out', box, h('span', { class: 'muted small' }, 'One address, such as your Appointments Officer’s. Leave it empty for no emails. Allocate always shows who pulled out.'))] : []), logoRow);
    const loaded = { name: name.value.trim(), logo: shown, ...(box ? { notifyEmail: box.value.trim() } : {}), ...(org.timezone ? { timezone: tz.value } : {}) };
    return {
      form,
      was: () => loaded,
      snap: () => JSON.stringify([name.value.trim(), tz.value, shown, box && box.value.trim()]),
      valid: () => checkFields(form),
      // The new picture is uploaded first; done(saved) tidies up whichever one is no longer shown.
      patch: async () => {
        const old = org.logo || '', logo = chosen ? await store.uploadLogo(chosen) : shown;
        return { patch: { name: name.value.trim(), timezone: tz.value, logo, ...(box ? { notifyEmail: box.value.trim() } : {}) }, done: async ok => {
          if (!ok) { if (chosen) store.removeLogo(logo).catch(() => {}); return; }
          if (old && old !== logo) store.removeLogo(old).catch(err => console.warn('old logo', err));      // nothing shows it any more
          await ctx.refreshUser(); ctx.redrawHeader();
        } };
      },
    };
  }

  // What the association's public page says. Only an association with an address of its own has one.
  function publicPart() {
    const org = store.org;
    if (!siteOrigin(org.site)) return null;
    const contact = org.contact || {};
    const people = (org.bearers || []).map(b => ({ ...b }));
    const who = h('input', { value: contact.name || '', maxlength: 80, autocomplete: 'off' });
    const mail = h('input', { type: 'email', value: contact.email || '', maxlength: 120, autocomplete: 'off' });
    const about = h('textarea', { rows: 5, maxlength: 1000, value: org.about || '' });
    // Office bearers: a role and a name for each. A row with one filled in needs the other; an empty row is left out.
    // A name can be linked to a member (pid): it then shows as a link to their profile, not a box; Remove the row to
    // change who it is. The members are read once, and only when they are needed: at the third
    // letter of a name, or for a name already there that is not linked. Typing is then matched on the device.
    let members = null, asked = null;
    const need = () => asked || (asked = store.listUmpires().then(all => (members = all)).catch(e => { asked = null; console.warn('members', e); return (members = []); }));
    const list = h('ul', { class: 'plain bearer-list' });
    const link = (b, u) => { b.pid = String(u.pid); b.name = u.name || fullName(u.firstName, u.lastName); list.dispatchEvent(new Event('input', { bubbles: true })); drawPeople(); };
    const drawPeople = () => setChildren(list, people.map((b, i) => {
      const both = () => { const must = !!(b.role.trim() || b.name.trim()); role.required = must; who2.required = must; };
      const role = h('input', { value: b.role, maxlength: 40, placeholder: 'President', 'aria-label': `Office bearer ${i + 1} role`, autocomplete: 'off', oninput: e => { b.role = e.target.value; both(); } });
      const who2 = h('input', { value: b.name, maxlength: 80, placeholder: 'Name', 'aria-label': `Office bearer ${i + 1} name`, autocomplete: 'off' });
      const offer = h('span', { class: 'bearer-offer' }), found = h('div', { class: 'bearer-found', hidden: true });
      // Linked: the name opens their profile. (If the member has since gone, the box is back so it can be linked again.)
      const linked = !!b.pid && (!members || bearerLinked(b, members));
      const field = linked ? h('div', { class: 'bearer-name' }, h('a', { class: 'bearer-member', href: `/member/${b.pid}` }, b.name))
        : h('div', { class: 'bearer-name' }, who2, offer, found);
      const close = () => { found.hidden = true; };
      const pick = u => h('button', { type: 'button', class: 'bearer-pick', onclick: () => link(b, u) },
        h('span', {}, h('strong', {}, u.name || fullName(u.firstName, u.lastName)), h('span', { class: 'muted small' }, u.email)),
        h('span', { class: 'chip ' + standingOf(store.org, u).chip }, standingOf(store.org, u).label));
      const show = (found_, title) => {
        setChildren(found, h('div', { class: 'bearer-found-head' }, h('span', { class: 'muted small' }, title),
          h('button', { type: 'button', class: 'bearer-x', 'aria-label': 'Close', onclick: () => { close(); who2.focus(); } }, '\u00d7')),
          found_.map(pick), h('p', { class: 'muted small' }, 'Not a member? Keep typing the name.'));
        found.hidden = !found_.length;
      };
      // Beside a name that is not linked and is a member's: the way to link it.
      const decorate = () => {
        const m = members ? bearerMatches({ name: b.name }, members) : [];
        setChildren(offer, m.length > 0 && h('button', { type: 'button', class: 'bearer-link', onclick: () => (m.length === 1 ? link(b, m[0]) : show(m, 'Members with this name')) },
          m.length === 1 ? 'Link profile' : `${m.length} matches`));
      };
      who2.oninput = async e => {
        b.name = e.target.value; delete b.pid; delete b.not; both();      // another name, so no longer that member
        if (b.name.trim().length < 3) { close(); setChildren(offer); return; }
        await need();
        if (who2.value !== b.name) return;                               // typed on since
        show(suggestMembers(members, b.name), 'Members with this name');
        decorate();
      };
      field.addEventListener('focusout', e => { if (!field.contains(e.relatedTarget)) setTimeout(() => { if (!field.contains(document.activeElement)) close(); }, 150); });
      field.addEventListener('keydown', e => { if (e.key === 'Escape' && !found.hidden) { e.stopPropagation(); close(); who2.focus(); } });
      both();
      if (!linked && members) decorate(); else if (!linked && b.name.trim()) need().then(decorate);
      return h('li', { class: 'bearer-row' }, role, field, h('button', { class: 'link', type: 'button', onclick: () => { people.splice(i, 1); drawPeople(); list.dispatchEvent(new Event('input', { bubbles: true })); } }, 'Remove'));
    }));
    drawPeople();
    const addPerson = h('button', { class: 'btn small', type: 'button', onclick: () => { people.push({ role: '', name: '' }); drawPeople(); list.lastChild.querySelector('input').focus(); } }, 'Add office bearer');
    const form = h('form', { class: 'card public-card' },
      h('h2', {}, 'Public page'),
      h('label', { class: 'about-label' }, 'About the association', h('span', { class: 'muted small' }, 'A few lines on your public page: who you are, the area you cover and how you look after your umpires.'), about),
      h('div', { class: 'two-up' }, h('label', {}, 'Contact name', who), h('label', {}, 'Contact email', mail)),
      h('h3', {}, 'Office bearers'), list, h('p', {}, addPerson));
    const patch = () => ({ about: about.value.trim(), contact: { name: who.value.trim(), email: mail.value.trim().toLowerCase() },
      bearers: people.map(b => ({ role: b.role.trim(), name: b.name.trim(), ...(b.pid ? { pid: b.pid } : {}), ...(b.not ? { not: b.not } : {}) })).filter(b => b.role && b.name) });
    const loaded = patch();
    return {
      form, patch, was: () => loaded,
      snap: () => JSON.stringify([about.value.trim(), who.value.trim(), mail.value.trim(), people.map(b => [b.role.trim(), b.name.trim(), b.pid || '']).filter(([r, n]) => r || n)]),
      valid: () => checkFields(form),
    };
  }

  async function build() {
    const org = store.org;
    // Admins and what each may do (perms null = Full Admin). Only a Full Admin sees Settings, except Match reports and Membership form.
    const [admins0] = await Promise.all([store.listOfficers(), section === 'groups' ? store.getSeason().catch(() => null) : null]);      // the season: the Availability Sheet asks for it next
    officers = sortAdmins(admins0);
    const admins = officers.map(o => o.email);
    const full = isFullAdmin(S);
    const list = SECTIONS.filter(x => (x.key !== 'fixtures' || playhqOn(org)) && (full || (x.key === 'match-reports' && can(S, 'reports')) || (x.key === 'membership-form' && can(S, 'members'))));
    const cur = list.find(x => x.key === section) || list[0];
    const join = joinSettings(org), pu = org.playerUmpire || {};
    const nGroups = Array.isArray(org.groups) ? org.groups.length : 0;
    const summary = {
      association: `${org.name || ''} · ${admins.length} admin${admins.length === 1 ? '' : 's'}`,
      fixtures: fixturesSummary(org),
      groups: (nGroups ? `${nGroups} group${nGroups === 1 ? '' : 's'}` : 'Group the grades') + (playerUmpireAllowed(org) && pu.enabled ? ' · Player umpires on' : ''),
      'membership-form': !join.open ? 'Closed to new members' : join.membershipRequired ? 'Open · you approve' : 'Open · no approval',
      'match-reports': (rf => rf.enabled ? `On · ${rf.questions.length} questions` : 'Off')(reportForm(org)),
    };

    const body = {
      association: () => {                                     // the admins sit under the association; they save in their own pop-up
        const assoc = assocPart(), page = publicPart();
        const bar = saveBar('association', [assoc, page].filter(Boolean), async (list, stored, _btn, loaded) => {
          let patch = {}, done = async () => {};
          if (list.includes(assoc)) ({ patch, done } = await assoc.patch());
          if (page && list.includes(page)) Object.assign(patch, page.patch());
          try { await store.saveOrg({ ...patch, updatedAt: new Date().toISOString() }, loaded); }
          catch (err) { await done(false); throw err; }
          stored();
          await done(true);
          toast('Saved', 'ok');
        });
        return [assoc.form, page && page.form, adminsCard(), bar];
      },
      groups: async () => {                                    // player umpires choose from the same groups
        const groups = await groupsPart(), pu = playerUmpirePart();
        const bar = saveBar('groups', [groups, pu].filter(Boolean), async (list, stored, btn, loaded) => {
          const g = list.includes(groups), p = !!pu && list.includes(pu);
          await store.saveOrg({ ...(g ? groups.patch() : {}), ...(p ? pu.patch() : {}), updatedAt: new Date().toISOString() }, loaded);
          stored();
          if (p) await ctx.refreshUser();
          if (g) await groups.after(btn);
          else toast('Saved', 'ok');
        });
        checkPlayhq(groups.seen, groups.line, groups.form);
        return [groups.form, pu && pu.form, bar];
      },
      fixtures: () => fixturesSection(ctx, { redraw: () => { const el = document.querySelector('.settings-link.active .settings-text .muted, .su-tab.on'); if (el && el.matches('.muted')) el.textContent = fixturesSummary(store.org); } }),
      'membership-form': () => viewJoinForm(ctx, memberTypesCard(ctx)),
      'match-reports': () => viewReportForm(ctx, { embedded: true }),
    };

    if (!isAppMode()) {
      // The website: the title, then a tab for each section. Each section has its own address. On a wide screen the title
      // sits in a blue bar at the top, where the white bar is on other pages.
      const tabsNav = h('nav', { class: 'su-tabs noprint', 'aria-label': 'Settings sections' },
        list.map(x => h('a', { href: `/settings/${x.key}`, class: 'su-tab' + (x === cur ? ' on' : ''), 'aria-current': x === cur ? 'page' : null, title: summary[x.key] || null,
          onclick: () => { tabsScroll = tabsNav.scrollLeft; } }, x.title)));
      // On a phone the tabs scroll sideways: the row stays where it was when a tab opens, and the open tab is kept in view.
      const keepTab = () => {
        if (!tabsNav.isConnected) { requestAnimationFrame(keepTab); return; }
        tabsNav.scrollLeft = tabsScroll;
        const on = tabsNav.querySelector('.su-tab.on');
        if (on) { const a = on.getBoundingClientRect(), b = tabsNav.getBoundingClientRect();
          if (a.left < b.left) tabsNav.scrollLeft -= b.left - a.left + 16; else if (a.right > b.right) tabsNav.scrollLeft += a.right - b.right + 16; }
      };
      requestAnimationFrame(keepTab);
      return h('div', { class: 'settings-page has-section su-redesign' },
        ...titleBar('Settings'),
        tabsNav,
        h('div', { class: 'settings-content', 'data-section': cur.key }, await body[cur.key]()));
    }
    const nav = h('nav', { class: 'settings-nav', 'aria-label': 'Settings sections' },
      h('ul', { class: 'plain' }, list.map(x => h('li', {},
        h('a', { href: `/settings/${x.key}`, class: 'settings-link' + (x === cur ? ' active' : ''), 'aria-current': x === cur ? 'page' : null },
          // In the installed app: a drawn icon on a coloured tile, as in a phone's own Settings.
          h('span', { class: `list-icon ${x.tint}`, 'aria-hidden': 'true' }, ICONS[x.app]()),
          h('span', { class: 'settings-text' }, h('strong', {}, x.title), h('span', { class: 'muted small' }, summary[x.key])),
          h('span', { class: 'settings-chev', 'aria-hidden': 'true' }, '›'))))));
    const content = h('div', { class: 'settings-content', 'data-section': cur.key },
      h('h1', { class: 'section-title' }, cur.title),                 // the big title of a section, in the installed app
      await body[cur.key]());
    return h('div', { class: 'settings-page' + (section ? ' has-section' : '') },
      pageHead({ title: 'Settings' }),
      h('div', { class: 'settings-layout' }, nav, content));
  }
  await draw();
  return wrap;
}
