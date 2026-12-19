// Where an association's fixtures come from (Settings › Fixtures), and the two ways to bring them in by hand from
// Allocate: Upload fixtures (PlayHQ's fixture report) and Add games.

import { h, toast, setChildren, busy, popup, ask, todayLocal } from './ui.js';
import { gamesFromReport, fixtureSource } from './fixtures.js';
import { planUpload, saveUpload, uploadSeason, seasonGames, gamesFromSections, saveHandGames, seasonIdOf } from './own-fixtures.js';
import { COMPS, fmtDay, groupKeyOf, suggestGroupName } from './logic.js';
import { seasonIsOver } from './added-dates.js';

const narrow = () => typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const groupLabel = key => (COMPS.find(c => c.key === key) || {}).label || key;
const svg = (d, size = 16) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p);
  return s;
};
export const FX_ICONS = {
  plus: () => svg('M12 5v14M5 12h14'),
  upload: () => svg('M12 16V4M7 9l5-5 5 5M4 20h16'),
  check: () => svg('M5 12l4 4 10-10'),
  bin: () => svg('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', 18),
  x: () => svg('M6 6l12 12M18 6L6 18'),
  file: () => svg('M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6', 18),
};

// ======================================================================================================
// Settings › Fixtures
// ======================================================================================================

// Shown in the Settings list beside "Fixtures".
export function fixturesSummary(org) {
  if (fixtureSource(org) === 'manual') return 'Upload or add by hand';
  return org.playhqLinked ? 'PlayHQ · connected' : org.playhqOrgId ? 'PlayHQ' : 'PlayHQ · not connected';
}

export async function fixturesSection(ctx, { redraw }) {
  const { store } = ctx;
  const org = store.org;
  const live = !!store.playhq;                          // the demo has no PlayHQ connection
  let status = { linked: !!org.playhqLinked, shared: false };
  if (live) { try { status = await store.playhq('linkStatus'); } catch (e) { status = { ...status, error: e.message || String(e) }; } }
  const source = fixtureSource(org);
  const ui = { pick: source, editing: false };
  const box = h('div', { class: 'fx-settings' });

  const setSource = async (next, quiet = false) => {
    await store.saveOrg({ fixtureSource: next, updatedAt: new Date().toISOString() });
    await ctx.refreshUser();
    if (!quiet) toast(next === 'manual' ? 'Fixtures now come in by upload or by hand' : 'Fixtures now come from PlayHQ', 'ok');
  };
  // After connecting, the next visit to Allocate fetches everything from PlayHQ at once.
  const fetchSoon = async () => {
    const season = store.getSeason ? await store.getSeason().catch(() => null) : null;
    if (season) await store.saveSeason({ ...season, updatedAt: '1970-01-01T00:00:00.000Z' });
  };

  function option(key, title, text) {
    const input = h('input', { type: 'radio', name: 'fx-source', value: key, checked: ui.pick === key });
    input.onchange = busy(input, async () => {
      ui.pick = key; ui.editing = false;
      // Upload or by hand takes effect at once; PlayHQ only once it is connected (or Square Ump's link is still there).
      if (key === 'manual' && fixtureSource(store.org) !== 'manual') await setSource('manual');
      if (key === 'playhq' && (status.linked || status.shared) && fixtureSource(store.org) !== 'playhq') { await setSource('playhq'); await fetchSoon(); }
      draw();
    });
    return h('label', { class: 'fx-opt' + (ui.pick === key ? ' on' : '') }, input,
      h('span', { class: 'fx-opt-text' }, h('strong', {}, title), h('span', {}, text)));
  }

  function connectForm(replacing) {
    const orgIn = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', inputmode: 'text', class: 'fx-mono', 'data-1p-ignore': 'true', 'data-lpignore': 'true' });
    const keyIn = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', 'data-1p-ignore': 'true', 'data-lpignore': 'true' });
    const show = h('button', { type: 'button', class: 'fx-show', 'aria-pressed': 'false', 'aria-label': 'Show the API key' }, 'Show');
    show.onclick = () => { const on = keyIn.type === 'password'; keyIn.type = on ? 'text' : 'password'; show.textContent = on ? 'Hide' : 'Show'; show.setAttribute('aria-pressed', String(on)); };
    const go = h('button', { type: 'submit', class: 'btn primary' }, 'Check and connect');
    const cancel = (replacing || (!status.linked && fixtureSource(store.org) === 'manual')) && h('button', { type: 'button', class: 'btn', onclick: () => {
      ui.editing = false; if (!status.linked && !status.shared) ui.pick = fixtureSource(store.org); draw();
    } }, 'Cancel');
    const form = h('form', { class: 'fx-connect', autocomplete: 'off', onsubmit: busy(go, async e => {
      e.preventDefault();
      const orgId = orgIn.value.trim(), key = keyIn.value.trim();
      if (!orgId || !key) { toast('Type both your Organisation ID and API key', 'err'); return; }
      // Sent once over HTTPS to Square Ump's server, which tries it with PlayHQ and only then stores it, encrypted.
      let res;
      try { res = await store.playhq('linkSave', { orgId, key }); } finally { keyIn.value = ''; keyIn.type = 'password'; }
      orgIn.value = '';
      status = res;
      if (fixtureSource(store.org) !== 'playhq') await setSource('playhq', true); else await ctx.refreshUser();
      await fetchSoon();
      ui.pick = 'playhq'; ui.editing = false;
      toast(res.name ? `Connected to PlayHQ: ${res.name}` : 'Connected to PlayHQ', 'ok');
      draw();
    }) },
    h('h3', {}, replacing ? 'Replace Your PlayHQ Key' : 'Connect PlayHQ'),
    h('p', { class: 'muted small' }, 'Ask PlayHQ for your association’s API key. It’s issued to your association, not to Square Ump.'),
    h('div', { class: 'fx-fields' },
      h('label', {}, 'Organisation ID', orgIn),
      h('label', {}, 'API Key', h('span', { class: 'fx-key' }, keyIn, show))),
    h('div', { class: 'fx-safe' },
      h('strong', {}, 'How Your Key Is Kept Safe'),
      h('ul', { class: 'plain' },
        ['Sent over an encrypted connection, then encrypted again before it’s stored.',
          'Never shown again, to you or anyone. Only the last 4 characters appear here.',
          'Used only to read your association’s fixtures. Only Full Admins can change or remove it.',
          'Remove it whenever you like and it’s deleted straight away.'].map(t => h('li', {}, FX_ICONS.check(), h('span', {}, t))))),
    h('div', { class: 'fx-actions' }, cancel, go),
    h('p', { class: 'muted small fx-right' }, 'We test the key with PlayHQ first and only save it if it works.'));
    if (!live) { go.disabled = true; form.append(h('p', { class: 'notice' }, 'PlayHQ can’t be connected in the demo.')); }
    return form;
  }

  function connected() {
    const when = status.addedAt ? new Date(status.addedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    const remove = h('button', { type: 'button', class: 'btn su-danger-outline' }, 'Remove key');
    remove.onclick = busy(remove, async () => {
      if (!await ask('Remove the PlayHQ key?\n\nThe key is deleted straight away and Square Ump stops syncing. Games already here stay, with their umpires. You can upload fixtures or add games instead.', { ok: 'Remove key', danger: true })) return;
      status = await store.playhq('linkRemove');
      await setSource('manual', true);
      ui.pick = 'manual';
      toast('PlayHQ key removed', 'ok');
      draw();
    });
    return h('div', { class: 'fx-linked' },
      h('p', { class: 'fx-badge' }, FX_ICONS.check(), fixtureSource(store.org) === 'playhq' ? 'Syncing from PlayHQ' : 'Connected to PlayHQ'),
      h('dl', { class: 'fx-kv' },
        h('dt', {}, 'Organisation ID'), h('dd', { class: 'fx-mono' }, '•••• •••• ' + (status.orgEnd || '')),
        h('dt', {}, 'API Key'), h('dd', { class: 'fx-mono' }, '•••• •••• ' + (status.keyEnd || '')),
        h('dt', {}, 'Added'), h('dd', {}, [when, status.addedBy && `by ${status.addedBy}`].filter(Boolean).join(' '))),
      h('div', { class: 'fx-actions fx-left' },
        h('button', { type: 'button', class: 'btn', onclick: () => { ui.editing = true; draw(); } }, 'Replace key'),
        remove));
  }

  function draw() {
    const playhq = ui.pick === 'playhq';
    setChildren(box,
      h('div', { class: 'card fx-card' },
        h('h2', {}, 'Fixtures'),
        h('p', { class: 'muted' }, 'Choose how your games get into Square Ump. You can change this at any time.'),
        status.error && h('p', { class: 'notice warn' }, `Couldn’t check the PlayHQ connection just now (${status.error}).`),
        h('div', { class: 'fx-opts', role: 'radiogroup', 'aria-label': 'Where fixtures come from' },
          option('playhq', 'Sync from PlayHQ', 'Games come in and stay up to date by themselves. Needs your association’s own PlayHQ API key.'),
          option('manual', 'Upload or add by hand', 'Upload PlayHQ’s fixture report, or type games in. Nothing to connect.')),
        playhq && status.linked && !ui.editing && connected(),
        playhq && status.linked && ui.editing && connectForm(true),
        playhq && !status.linked && status.shared && h('p', { class: 'notice' }, 'Fixtures come from PlayHQ with the key Square Ump set up for you. Connect your association’s own key below to take over from it.'),
        playhq && !status.linked && connectForm(false),
        !playhq && h('div', { class: 'fx-manual' },
          h('p', {}, 'Bring games in from ', h('strong', {}, 'Allocate'), ': ', h('strong', {}, 'Upload fixtures'), ' for PlayHQ’s fixture report, or ',
            h('strong', {}, 'Add games'), ' to type them in. To get availability before the fixtures are out, use ', h('strong', {}, 'Availabilities › Add dates'), '.'),
          status.linked
            ? h('p', { class: 'muted small' }, `Your PlayHQ key (ending ${status.keyEnd}) is still stored, but not used. `,
              (() => { const b = h('button', { type: 'button', class: 'link' }, 'Remove it'); b.onclick = busy(b, async () => {
                if (!await ask('Remove the PlayHQ key?\n\nIt’s deleted straight away.', { ok: 'Remove key', danger: true })) return;
                status = await store.playhq('linkRemove'); toast('PlayHQ key removed', 'ok'); draw();
              }); return b; })())
            : h('p', { class: 'muted small' }, 'No PlayHQ key is stored for your association.'),
          h('a', { class: 'btn primary', href: '/allocate' }, 'Go to Allocate'))));
    if (redraw) redraw();
  }
  draw();
  return box;
}

// ======================================================================================================
// Upload fixtures
// ======================================================================================================

export function openUploadFixtures({ store, onSaved }) {
  const today = todayLocal();
  const body = h('div', { class: 'fx-up' });
  const state = { report: null, file: '', plan: null, season: null, existing: [], keepMissing: true, compGroups: {}, newNames: {}, all: false };
  const p = popup('fx-pop', 'Upload fixtures', body);

  const fileIn = h('input', { type: 'file', accept: '.csv,text/csv', class: 'sr-only', 'aria-label': 'Choose PlayHQ’s fixture report' });
  // While a file is read and checked against the games already here, the drop box says so (same size: nothing jumps).
  const reading = name => {
    const dz = body.querySelector('.fx-drop');
    if (!dz) return;
    dz.style.minHeight = dz.offsetHeight + 'px';
    dz.classList.add('reading'); dz.setAttribute('aria-busy', 'true');
    setChildren(dz, h('span', { class: 'fx-drop-icon fx-spin', 'aria-hidden': 'true' }),
      h('strong', { role: 'status' }, `Reading ${name}…`),
      h('span', { class: 'muted small' }, 'Checking it against your games'), fileIn);
  };
  const failRead = msg => { drawPick(); toast(msg, 'err'); };
  const read = async file => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('That file is too big for a fixture report', 'err'); return; }
    reading(file.name);
    await new Promise(r => requestAnimationFrame(() => setTimeout(r)));     // let it show before the work starts
    let report;
    try { report = gamesFromReport(await file.text()); } catch (e) { failRead(e.message); return; }
    if (!report.games.length) { failRead('That report has no games in it'); return; }
    let stored;
    try {
      stored = store.getSeason ? await store.getSeason().catch(() => null) : null;
      state.season = uploadSeason(stored, report.season);
      state.existing = state.season.same ? await seasonGames(store, state.season.id) : [];
    } catch (e) { failRead('Couldn’t check it against your games. Try again.'); return; }
    state.report = report; state.file = file.name;
    const org = store.org || {};
    // Each competition goes in the group most of its grades are in now, else the group its name suggests.
    state.compGroups = {}; state.newNames = {};
    for (const c of report.comps) {
      const grades = [...new Set(report.games.filter(g => g.comp === c.name).map(g => g.grade))];
      const now = grades.map(gr => (org.gradeGroups || {})[gr]).filter(k => COMPS.some(x => x.key === k));
      const top = now.sort((a, b) => now.filter(x => x === b).length - now.filter(x => x === a).length)[0];
      state.compGroups[c.name] = top || guessGroupKey(c.name);
    }
    plan();
    drawCheck();
  };
  fileIn.onchange = () => read(fileIn.files[0]).finally(() => { fileIn.value = ''; });
  const plan = () => { state.plan = planUpload(state.report, state.existing, today, { keepMissing: state.keepMissing }); };

  function drawPick() {
    const drop = h('div', { class: 'fx-drop' },
      h('span', { class: 'fx-drop-icon' }, FX_ICONS.upload()),
      !narrow() && h('strong', {}, 'Drop the CSV here'),
      !narrow() && h('span', { class: 'muted small' }, 'or'),
      h('button', { type: 'button', class: 'btn', onclick: () => fileIn.click() }, 'Choose file'),
      h('span', { class: 'muted small' }, 'PlayHQ Advanced Fixture Report (.csv)'),
      fileIn);
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); read(e.dataTransfer.files[0]); });
    setChildren(body,
      h('p', {}, 'Bring in your games from PlayHQ.'),
      h('div', { class: 'fx-steps' }, h('strong', {}, 'Get the File From PlayHQ'),
        h('ol', {},
          h('li', {}, 'Open ', h('b', {}, 'Reports'), ' › ', h('b', {}, 'Competitions'), ' › ', h('b', {}, 'Advanced fixture report'), '.'),
          h('li', {}, 'Choose the season, ', h('b', {}, 'All Competitions'), ' and ', h('b', {}, 'All Grades'), ', then generate it.'),
          h('li', {}, 'Under ', h('b', {}, 'Generated Reports'), ', download the CSV.'))),
      drop,
      h('p', { class: 'muted small' }, 'Upload again whenever PlayHQ changes the fixtures. Games you added by hand are kept.'),
      h('div', { class: 'fx-foot' }, h('span'), h('button', { type: 'button', class: 'btn', onclick: () => p.close() }, 'Cancel')));
  }

  // One competition and the group its games go into: one of the association's groups, or a new one named here.
  const NEW = '__new';
  const newByComp = name => [...state.plan.added, ...state.plan.replaced.map(r => r.game)].filter(g => g.comp === name).length;
  function compRow(c, groups) {
    const isNew = state.compGroups[c.name] === NEW;
    const name = h('input', { type: 'text', value: state.newNames[c.name] || '', maxlength: '40', autocomplete: 'off',
      'aria-label': `New group name for ${c.name}`, oninput: e => { state.newNames[c.name] = e.target.value; } });
    const pick = h('select', { 'aria-label': `Group for ${c.name}`, onchange: e => {
      state.compGroups[c.name] = e.target.value;
      if (e.target.value === NEW && !state.newNames[c.name]) state.newNames[c.name] = suggestGroupName(c.name, (store.org || {}).name || '');
      drawCheck();
      if (e.target.value === NEW) body.querySelector(`input[aria-label="New group name for ${CSS.escape(c.name)}"]`)?.focus();
    } },
    groups.map(g => h('option', { value: g.key, selected: state.compGroups[c.name] === g.key }, g.name)),
    h('option', { value: NEW, selected: isNew }, '+ New group…'));
    return h('div', { class: 'fx-comp' },
      h('span', {}, c.name, h('span', { class: 'muted' }, ` · ${plural(newByComp(c.name), 'new upcoming game')}`)),
      h('div', { class: 'fx-comp-pick' }, pick, isNew && name));
  }
  // The groups to make for competitions given a new one (the same name twice is one group; an existing name is that group).
  function newGroupsFor(comps) {
    const groups = (store.org && store.org.groups) || [];
    const compGroups = {}, newGroups = [];
    for (const c of comps) {
      if (state.compGroups[c.name] !== NEW) { compGroups[c.name] = state.compGroups[c.name]; continue; }
      const nm = String(state.newNames[c.name] || '').trim().replace(/\s+/g, ' ');
      if (!nm) { toast(`Give the new group for ${c.name} a name.`, 'err'); return null; }
      const same = [...groups, ...newGroups].find(g => g.name.toLowerCase() === nm.toLowerCase());
      if (same) { compGroups[c.name] = same.key; continue; }
      let key = groupKeyOf(nm), n = 2;
      while ([...groups, ...newGroups].some(g => g.key === key)) key = `${groupKeyOf(nm)}-${n++}`;
      newGroups.push({ key, name: nm });
      compGroups[c.name] = key;
    }
    return { compGroups, newGroups };
  }

  function drawCheck() {
    const { plan: pl, report } = state;
    const nothing = !pl.added.length && !pl.changed.length && !pl.replaced.length && !(pl.missing.length && !state.keepMissing);
    const groups = (store.org && store.org.groups) || [];
    const comps = report.comps.filter(c => pl.upcomingByComp[c.name]);              // only competitions with games still to play
    const fresh = pl.added.length + pl.replaced.length;
    const tile = (n, label, cls) => h('div', { class: 'fx-tile ' + cls }, h('strong', {}, String(n)), h('span', {}, label));
    const row = (cls, title, text, extra) => h('li', { class: 'fx-row ' + cls }, h('strong', {}, title), h('span', {}, text), extra);
    const gameLine = g => `${g.home.name} v ${g.away.name} (${g.grade}, ${g.roundName}, ${fmtDay(g.days[0].date)})`;
    const rows = [
      ...pl.changed.map(c => row('chg', `Changed · ${c.game.grade} · ${c.game.roundName}`, `${c.game.home.name} v ${c.game.away.name}: ${c.notes.join('; ')}`)),
      ...pl.replaced.map(r => row('rep', `Replaces a game added by hand · ${r.game.grade}`, `${gameLine(r.game)}. PlayHQ’s copy takes its place and keeps its umpires.`)),
      ...pl.added.map(g => row('new', `New · ${g.grade} · ${g.roundName}`, `${g.home.name} v ${g.away.name}, ${fmtDay(g.days[0].date)}`)),
      ...pl.errors.map(e => row('err', 'Skipped', e)),
    ];
    const shown = state.all ? rows : rows.slice(0, 6);
    const missing = pl.missing.length > 0 && h('li', { class: 'fx-row miss' },
      h('strong', {}, `Not in this file · ${plural(pl.missing.length, 'game')}`),
      h('span', {}, `${gameLine(pl.missing[0])}${pl.missing.length > 1 ? ` and ${plural(pl.missing.length - 1, 'more', 'more')}` : ''}. A club’s report only has that club’s games, so these may still be on.`),
      h('div', { class: 'fx-radios', role: 'radiogroup', 'aria-label': 'Games not in this file' },
        [[true, 'Leave them as they are'], [false, 'Flag them as no longer in the fixture']].map(([v, t]) =>
          h('label', {}, h('input', { type: 'radio', name: 'fx-miss', checked: state.keepMissing === v, onchange: () => { state.keepMissing = v; plan(); drawCheck(); } }), t))));
    // Nothing to save when no game is new or changed and no competition is going into a different group.
    const gg = (store.org && store.org.gradeGroups) || {};
    const pickOf = c => state.compGroups[c];
    const regroup = groups.length > 0 && (comps.some(c => pickOf(c.name) === NEW)
      || pl.games.some(g => comps.some(c => c.name === g.comp) && pickOf(g.comp) && gg[g.grade] !== pickOf(g.comp)));
    const nothingToSave = nothing && !regroup;
    const save = h('button', { type: 'button', class: 'btn primary', disabled: nothingToSave }, nothingToSave ? 'Nothing to save' : 'Save fixtures');
    save.onclick = busy(save, async () => {
      const made = groups.length ? newGroupsFor(comps) : { compGroups: null, newGroups: [] };
      if (!made) return;
      await saveUpload(store, state.plan, { season: state.season, compGroups: made.compGroups, newGroups: made.newGroups, today });
      p.close();
      const n = pl.added.length + pl.replaced.length;
      toast(n || pl.changed.length ? `Fixtures saved: ${plural(n, 'new game')}${pl.changed.length ? `, ${pl.changed.length} changed` : ''}` : 'Fixtures saved', 'ok');
      if (onSaved) await onSaved();
    });
    setChildren(body,
      h('p', { class: 'fx-file' }, FX_ICONS.file(), h('span', {}, h('b', {}, state.file), state.season.name ? ` · ${state.season.name}` : ''),
        h('button', { type: 'button', class: 'link', onclick: () => { state.report = null; drawPick(); } }, 'Choose another file')),
      !state.season.same && state.existing.length === 0 && h('p', { class: 'notice' }, `This starts a new season, ${state.season.name}.`),
      h('div', { class: 'fx-tiles' },
        tile(fresh, 'New Upcoming Games', 'new'),
        tile(pl.changed.length, 'Changed', 'chg'), tile(pl.missing.length, 'Not in This File', 'miss')),
      comps.length > 0 && h('section', { class: 'fx-sec' },
        h('h3', {}, 'Competitions and Groups'),
        groups.length
          ? h('div', { class: 'fx-comps' }, comps.map(c => compRow(c, groups)))
          : h('p', { class: 'muted small' }, 'Your groups are set up from these competitions: ', comps.map(c => c.name).join(', '), '. You can rename or regroup them in Settings.')),
      h('section', { class: 'fx-sec' },
        h('h3', {}, 'What Changes'),
        nothing && !rows.length && !missing && h('p', { class: 'muted' }, 'Everything in this file is already here.'),
        h('ul', { class: 'plain fx-rows' }, shown, missing),
        rows.length > 6 && h('button', { type: 'button', class: 'link', onclick: () => { state.all = !state.all; drawCheck(); } }, state.all ? 'Show fewer' : `Show all ${rows.length} changes`)),
      h('div', { class: 'fx-foot' }, h('span'), h('span', { class: 'fx-btns' }, h('button', { type: 'button', class: 'btn', onclick: () => p.close() }, 'Cancel'), save)));
    p.dlg.querySelector('.rep-pop-head h2').textContent = 'Check the fixtures';
  }
  drawPick();
  return p;
}

// The group a competition's name suggests among the association's groups (Senior in "PDCA Senior Competition").
function guessGroupKey(name) {
  const n = String(name || '').toLowerCase();
  const hit = COMPS.find(c => n.includes(String(c.label || '').toLowerCase()));
  return (hit || COMPS[0] || {}).key;
}

// ======================================================================================================
// Add games
// ======================================================================================================

// `group`: the group of the board it is opened from. Games then go into that group only, and there is no second grade.
export async function openAddGames({ store, onSaved, group = null }) {
  const today = todayLocal();
  const org = store.org || {};
  const stored = store.getSeason ? await store.getSeason().catch(() => null) : null;
  const needSeason = seasonIsOver(stored, today);
  const knownGrades = Object.keys(org.gradeGroups || {}).filter(g => !group || org.gradeGroups[g] === group).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const blankGame = () => ({ home: '', away: '', ground: '' });
  const newSection = from => from
    ? { ...from, grade: '', games: [blankGame()], from: { group: from.group, round: from.round, twoDay: from.twoDay, day1: from.day1, day2: from.day2, time: from.time } }
    : { group: group || (COMPS[0] || {}).key, grade: '', round: '', twoDay: false, day1: '', day2: '', time: '', games: [blankGame()], from: null };
  const state = { sections: [newSection(null)], open: 0, season: '' };
  const body = h('div', { class: 'fx-add' });
  const foot = h('div', { class: 'fx-foot fx-dock' });
  const p = popup('fx-pop fx-add-pop', 'Add games', body);
  p.dlg.append(foot);                                   // the buttons stay in view while the games scroll
  const list = h('datalist', { id: 'fx-grades' }, knownGrades.map(g => h('option', { value: g })));

  const filled = x => x.home.trim() || x.away.trim() || x.ground.trim();
  const counts = () => {
    const secs = state.sections.filter(s => s.games.some(filled));
    return { grades: secs.length, games: secs.reduce((n, s) => n + s.games.filter(filled).length, 0) };
  };
  const changedCls = (s, k) => (s.from && s.from[k] !== s[k] ? ' fx-diff' : '');
  const addBtn = h('button', { type: 'button', class: 'btn primary' }, 'Add games');
  const drawFoot = () => {
    const c = counts();
    addBtn.textContent = c.games ? `Add ${plural(c.games, 'game')}` : 'Add games';
    setChildren(foot, h('span', { class: 'muted small' }, c.games ? `${plural(c.grades, 'grade')} · ${plural(c.games, 'game')}` : ''),
      h('span', { class: 'fx-btns' }, h('button', { type: 'button', class: 'btn', onclick: () => p.close() }, 'Cancel'), addBtn));
  };

  function section(s, i) {
    const label = s.grade.trim() || 'New grade';
    const n = s.games.filter(filled).length;
    const remove = state.sections.length > 1 && h('button', { type: 'button', class: 'fx-icon-btn', 'aria-label': `Remove ${label} and its games`, onclick: () => {
      state.sections.splice(i, 1); state.open = Math.min(state.open, state.sections.length - 1); draw();
    } }, FX_ICONS.bin());
    if (narrow() && i !== state.open) {
      return h('section', { class: 'fx-grade fx-grade-shut', 'aria-label': label },
        h('div', { class: 'fx-grade-sum' }, h('strong', {}, label, h('span', { class: 'muted' }, ` · ${plural(n, 'game')}`)),
          h('span', { class: 'muted small' }, [groupLabel(s.group), s.round, s.twoDay ? 'Two day' : 'One day'].filter(Boolean).join(' · ')),
          h('span', { class: 'muted small' }, [s.day1 && fmtDay(s.day1), s.twoDay && s.day2 && fmtDay(s.day2)].filter(Boolean).join(' & ') + (s.time ? ` · ${s.time}` : ''))),
        h('button', { type: 'button', class: 'btn fx-edit', onclick: () => { state.open = i; draw(); } }, 'Edit'));
    }
    const input = (k, attrs = {}) => {
      const el = h('input', { value: s[k] || '', ...attrs, class: (attrs.class || '') + changedCls(s, k) });
      el.oninput = () => {
        s[k] = el.value;
        if (k === 'grade') {                                       // a grade already here goes in its own group
          const g = (org.gradeGroups || {})[el.value.trim()];
          if (g && g !== s.group && !group) { s.group = g; draw(); el.focus(); return; }
          head.firstChild.textContent = el.value.trim() || 'New grade';
          const sec = el.closest('.fx-grade'); if (sec) sec.setAttribute('aria-label', el.value.trim() || 'New grade');
        }
        el.classList.toggle('fx-diff', !!(s.from && s.from[k] !== s[k]));
      };
      return el;
    };
    const groupPick = h('select', { class: changedCls(s, 'group').trim() || null }, COMPS.map(c => h('option', { value: c.key, selected: c.key === s.group }, c.label)));
    groupPick.onchange = () => { s.group = groupPick.value; groupPick.classList.toggle('fx-diff', !!(s.from && s.from.group !== s.group)); };
    const seg = h('div', { class: 'fx-seg' + changedCls(s, 'twoDay'), role: 'radiogroup', 'aria-label': 'Format' },
      [[false, 'One day'], [true, 'Two day']].map(([v, t]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(s.twoDay === v), class: s.twoDay === v ? 'on' : null,
        onclick: () => { s.twoDay = v; draw(); } }, t)));
    const head = h('h3', {}, label, h('span', { class: 'muted' }, ` · ${plural(n, 'game')}`));
    const gamesBox = h('div', { class: 'fx-games' },
      h('div', { class: 'fx-game-head', 'aria-hidden': 'true' }, h('span'), h('span', {}, 'Home Team'), h('span', {}, 'Away Team'), h('span', {}, 'Ground'), h('span')),
      s.games.map((x, j) => {
        const cell = (k, ph) => {
          const el = h('input', { value: x[k], 'aria-label': `Game ${j + 1} ${ph.toLowerCase()}` });
          el.oninput = () => {
            x[k] = el.value;
            // A new empty row appears as the last one is filled.
            if (j === s.games.length - 1 && filled(x)) { s.games.push(blankGame()); draw(); const again = body.querySelectorAll(`[data-sec="${i}"] .fx-game`)[j]; if (again) { const f = again.querySelectorAll('input')[['home', 'away', 'ground'].indexOf(k)]; f.focus(); f.setSelectionRange(f.value.length, f.value.length); } return; }
            drawFoot();
          };
          return h('label', { class: 'fx-cell' }, h('span', { class: 'fx-cell-label' }, ph), el);
        };
        return h('div', { class: 'fx-game' }, h('span', { class: 'fx-n' }, narrow() ? `Game ${j + 1}` : String(j + 1)),
          cell('home', 'Home Team'), cell('away', 'Away Team'), cell('ground', 'Ground'),
          s.games.length > 1 && (filled(x) || j < s.games.length - 1) ? h('button', { type: 'button', class: 'fx-icon-btn', 'aria-label': `Remove game ${j + 1}`, onclick: () => { s.games.splice(j, 1); draw(); } }, FX_ICONS.x()) : h('span'));
      }),
      h('button', { type: 'button', class: 'link fx-add-row', onclick: () => { s.games.push(blankGame()); draw(); } }, FX_ICONS.plus(), ` Add ${s.grade.trim() ? `a ${s.grade.trim()}` : 'a'} game`));
    return h('section', { class: 'fx-grade' + (i === state.sections.length - 1 && i > 0 ? ' fx-grade-new' : ''), 'aria-label': label, 'data-sec': String(i) },
      h('div', { class: 'fx-grade-head' }, head, remove),
      h('div', { class: 'fx-grade-body' },
        h('div', { class: group ? 'fx-row2' : 'fx-row3' },
          !group && h('label', {}, 'Group', groupPick),
          h('label', {}, 'Grade', input('grade', { list: 'fx-grades', required: true, autocomplete: 'off' })),
          h('label', {}, 'Round', input('round', { autocomplete: 'off' }))),
        h('div', { class: 'fx-row4' },
          h('div', { class: 'fx-field' }, h('span', {}, 'Format'), seg),
          h('label', {}, s.twoDay ? 'Day 1' : 'Date', input('day1', { type: 'date' })),
          s.twoDay && h('label', {}, 'Day 2', input('day2', { type: 'date', min: s.day1 || null })),
          h('label', {}, 'Start Time', input('time', { type: 'time', required: true }))),
        s.from && h('p', { class: 'muted small fx-copied' }, `Copied from ${state.sections[i - 1].grade.trim() || 'the grade above'}. Fields in blue were changed for this grade.`),
        gamesBox));
  }

  function draw() {
    const nameIn = needSeason && h('input', { value: state.season, oninput: e => { state.season = e.target.value; } });
    setChildren(body,
      list,
      needSeason && h('label', { class: 'fx-season' }, 'Season', nameIn, h('span', { class: 'muted small' }, 'Your current season has no dates left, so these games start a new one.')),
      state.sections.map(section),
      !group && h('button', { type: 'button', class: 'btn fx-add-grade', onclick: () => {
        state.sections.push(newSection(state.sections[state.sections.length - 1])); state.open = state.sections.length - 1; draw();
        const last = body.querySelector(`[data-sec="${state.open}"] input[list]`); if (last) last.focus();
      } }, FX_ICONS.plus(), ' Add another grade'));
    drawFoot();
  }

  addBtn.onclick = busy(addBtn, async e => {
    if (e) e.preventDefault();
    const secs = [];
    for (const [i, s] of state.sections.entries()) {
      const games = s.games.filter(filled).map(x => ({ home: x.home.trim(), away: x.away.trim(), ground: x.ground.trim() }));
      if (!games.length) continue;
      const where = s.grade.trim() || `grade ${i + 1}`;
      const fail = msg => { state.open = i; draw(); toast(msg, 'err'); return null; };
      if (!s.grade.trim()) return fail('Type the grade for each set of games');
      if (group && (org.gradeGroups || {})[s.grade.trim()] && org.gradeGroups[s.grade.trim()] !== group) return fail(`${where} belongs to another group. Add it from that group's board.`);
      if (!s.round.trim()) return fail(`Type the round for ${where}`);
      if (!s.day1) return fail(`Choose the date for ${where}`);
      if (!s.time) return fail(`Choose the start time for ${where}`);
      if (s.twoDay && (!s.day2 || s.day2 <= s.day1)) return fail(`Choose day 2 for ${where}, after day 1`);
      if (games.some(x => !x.home || !x.away)) return fail(`Each ${where} game needs a home and an away team`);
      secs.push({ group: s.group, grade: s.grade.trim(), round: s.round.trim(), twoDay: s.twoDay, day1: s.day1, day2: s.day2, time: s.time, games });
    }
    if (!secs.length) { toast('Type at least one game', 'err'); return; }
    if (secs.some(s => s.day1 < today)) { toast('Those dates have passed. Games can only be added for today or later.', 'err'); return; }
    let season;
    if (needSeason) {
      const name = state.season.trim();
      if (!name) { toast('Name the new season, e.g. Summer 2027/28', 'err'); return; }
      season = { id: `own-${seasonIdOf(name)}-${Date.now().toString(36)}`, name, manual: true, same: false };
    } else season = { id: stored.id, name: stored.name, ...(stored.playhqId ? { playhqId: stored.playhqId } : {}), same: true };
    const games = gamesFromSections(secs, store.org);
    await saveHandGames(store, games, secs, { season, today });
    p.close();
    toast(`${plural(games.length, 'game')} added`, 'ok');
    if (onSaved) await onSaved();
  });
  draw();
  return p;
}
