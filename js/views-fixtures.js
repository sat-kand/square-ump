// Where an association's fixtures come from (Settings › Fixtures), and the two ways to bring them in by hand from
// Allocate: Upload fixtures (PlayHQ's fixture report) and Add games.

import { h, toast, setChildren, busy, popup, ask, todayLocal, markFields } from './ui.js';
import { plainError } from './errors.js';
import { gamesFromReport, fixtureSource } from './fixtures.js';
import { readSheet, oneImport } from './import-sheet.js';
import { planUpload, saveUpload, uploadSeason, gamesFromSections, saveHandGames, seasonIdOf, nameKey } from './own-fixtures.js';
import { seasonGames, UNFINISHED } from './rounds.js';
import { COMPS, fmtDay, groupKeyOf, suggestGroupName, guessGroup } from './logic.js';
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
  arrow: () => svg('M5 12h14M13 6l6 6-6 6', 18),
  file: () => svg('M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6', 18),
};

// ======================================================================================================
// Settings › Fixtures
// ======================================================================================================

// Shown in the Settings list beside "Fixtures".
export function fixturesSummary(org) {
  if (fixtureSource(org) === 'manual') return 'Upload or add manually';
  return org.playhqLinked ? 'PlayHQ · connected' : 'PlayHQ · not connected';
}

export async function fixturesSection(ctx, { redraw }) {
  const { store } = ctx;
  const org = store.org;
  const live = !!store.playhq;                          // the demo has no PlayHQ connection
  let status = { linked: !!org.playhqLinked };
  if (live) { try { status = await store.playhq('linkStatus'); } catch (e) { status = { ...status, error: plainError(e) }; } }
  const source = fixtureSource(org);
  const ui = { pick: source, editing: false };
  const box = h('div', { class: 'fx-settings' });

  const setSource = async (next, quiet = false) => {
    await store.saveOrg({ fixtureSource: next, updatedAt: new Date().toISOString() });
    await ctx.refreshUser();
    if (!quiet) toast(next === 'manual' ? 'Fixtures are now uploaded or added manually' : 'Fixtures now come from PlayHQ', 'ok');
  };
  // After connecting, the next visit to Allocate fetches everything from PlayHQ at once.
  const fetchSoon = async () => {
    const season = store.getSeason ? await store.getSeason().catch(() => null) : null;
    if (season) await store.saveSeason({ ...season, updatedAt: UNFINISHED });
  };

  function option(key, title, text) {
    const input = h('input', { type: 'radio', name: 'fx-source', value: key, checked: ui.pick === key });
    input.onchange = busy(input, async () => {
      ui.pick = key; ui.editing = false;
      // Upload or add manually takes effect at once; PlayHQ only once it is connected.
      if (key === 'manual' && fixtureSource(store.org) !== 'manual') await setSource('manual');
      if (key === 'playhq' && status.linked && fixtureSource(store.org) !== 'playhq') { await setSource('playhq'); await fetchSoon(); }
      draw();
    });
    return h('label', { class: 'fx-opt' + (ui.pick === key ? ' on' : '') }, input,
      h('span', { class: 'fx-opt-text' }, h('strong', {}, title), h('span', {}, text)));
  }

  function connectForm(replacing) {
    const orgIn = h('input', { type: 'text', required: true, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', inputmode: 'text', class: 'fx-mono', 'data-1p-ignore': 'true', 'data-lpignore': 'true' });
    const keyIn = h('input', { type: 'password', required: true, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', 'data-1p-ignore': 'true', 'data-lpignore': 'true' });
    const show = h('button', { type: 'button', class: 'fx-show', 'aria-pressed': 'false', 'aria-label': 'Show the API key' }, 'Show');
    show.onclick = () => { const on = keyIn.type === 'password'; keyIn.type = on ? 'text' : 'password'; show.textContent = on ? 'Hide' : 'Show'; show.setAttribute('aria-pressed', String(on)); };
    const go = h('button', { type: 'submit', class: 'btn primary' }, 'Check and connect');
    const cancel = (replacing || (!status.linked && fixtureSource(store.org) === 'manual')) && h('button', { type: 'button', class: 'btn', onclick: () => {
      ui.editing = false; if (!status.linked) ui.pick = fixtureSource(store.org); draw();
    } }, 'Cancel');
    const form = h('form', { class: 'fx-connect', autocomplete: 'off', onsubmit: busy(go, async e => {
      e.preventDefault();
      const orgId = orgIn.value.trim(), key = keyIn.value.trim();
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
    h('h3', {}, replacing ? 'Replace your PlayHQ key' : 'Connect PlayHQ'),
    h('p', { class: 'muted small' }, 'Ask PlayHQ for your association’s API key. It’s issued to your association, not to Square Ump.'),
    h('div', { class: 'fx-fields' },
      h('label', {}, 'Organisation ID', orgIn),
      h('label', {}, 'API key', h('span', { class: 'fx-key' }, keyIn, show))),
    h('div', { class: 'fx-safe' },
      h('strong', {}, 'How your key is kept safe'),
      h('ul', { class: 'plain' },
        ['Sent over an encrypted connection, then encrypted again before it’s stored.',
          'Never shown again, to you or anyone. Only the last 4 characters appear here.',
          'Used only to read your association’s fixtures. Only Full Admins can change or remove it.',
          'Remove it whenever you like and it’s deleted straight away.'].map(t => h('li', {}, FX_ICONS.check(), h('span', {}, t))))),
    h('div', { class: 'fx-actions' }, cancel, go),
    h('p', { class: 'muted small fx-right' }, 'We test the key with PlayHQ first and only save it if it works.'));
    if (org.plan === 'suspended') go.disabled = true;           // read-only: the server refuses it too, and the page says so at the top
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
        h('dt', {}, 'API key'), h('dd', { class: 'fx-mono' }, '•••• •••• ' + (status.keyEnd || '')),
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
          option('manual', 'Upload or add manually', 'Upload PlayHQ’s fixture report, or type games in. Nothing to connect.')),
        playhq && status.linked && !ui.editing && connected(),
        playhq && status.linked && ui.editing && connectForm(true),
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

export function openUploadFixtures({ store, onSaved, by = '' }) {
  const today = todayLocal();
  const body = h('div', { class: 'fx-up' });
  const state = { report: null, file: '', plan: null, season: null, existing: [], keepMissing: true, skipNames: new Set(), compGroups: {}, newNames: {}, all: false, err: null };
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
  // Why a file can't be used stays in the pop-up, above the drop area, until another file is chosen.
  const failRead = err => { state.err = err; drawPick(); body.querySelector('.fx-err')?.scrollIntoView({ block: 'nearest' }); };
  let job = null;
  const read = async file => {
    if (!file) return;
    const name = file.name || 'This file';
    if (job) job.abort();
    const mine = job = new AbortController();
    state.err = null;
    reading(name);
    await new Promise(r => requestAnimationFrame(() => setTimeout(r)));     // let it show before the work starts
    let report;
    try { report = gamesFromReport((await readSheet(file, { kinds: ['csv'], commas: true, signal: mine.signal })).rows); } catch (e) {
      if (job !== mine) return;                                             // another file was chosen meanwhile
      failRead(e.why === 'kind' ? { file: name, kind: 'notcsv' } : e.why === 'big' ? { file: name, kind: 'big' } : e.columns ? { file: name, kind: 'columns', ...e.columns } : { file: name, kind: 'other', text: plainError(e) }); return; }
    if (job !== mine) return;
    if (!report.games.length) { failRead({ file: name, kind: 'nogames' }); return; }
    let stored;
    try {
      stored = store.getSeason ? await store.getSeason().catch(() => null) : null;
      state.season = uploadSeason(stored, report.season);
      state.existing = state.season.same ? await seasonGames(store, state.season.id) : [];
    } catch (e) { failRead({ file: name, kind: 'other', text: 'Couldn’t check it against your games. Try again.' }); return; }
    state.report = report; state.file = file.name;
    const org = store.org || {};
    // Each competition goes in the group most of its grades are in now, else the group whose name matches its own words
    // (Juniors for "PDCA Junior Competition"), else a new group named from those words.
    state.compGroups = {}; state.newNames = {};
    for (const c of report.comps) {
      const grades = [...new Set(report.games.filter(g => g.comp === c.name).map(g => g.grade))];
      const now = grades.map(gr => (org.gradeGroups || {})[gr]).filter(k => COMPS.some(x => x.key === k));
      const top = now.sort((a, b) => now.filter(x => x === b).length - now.filter(x => x === a).length)[0];
      state.compGroups[c.name] = top || guessGroup(c.name) || (COMPS.length ? NEW : (COMPS[0] || {}).key);
      if (state.compGroups[c.name] === NEW) state.newNames[c.name] = suggestGroupName(c.name, org.name || '');
    }
    plan();
    drawCheck();
  };
  fileIn.onchange = () => read(fileIn.files[0]).finally(() => { fileIn.value = ''; });
  const plan = () => { state.plan = planUpload(state.report, state.existing, today, { keepMissing: state.keepMissing, skipNames: state.skipNames }); };

  // The reason a file can't be used: which file, what is wrong, and what to do next.
  function errorBox(err) {
    const mark = ok => h('span', { class: 'fx-err-mark ' + (ok ? 'ok' : 'no'), 'aria-hidden': 'true' }, ok ? '✓' : '✕');
    const parts = {
      columns: () => [`${err.file} isn’t the advanced fixture report`,
        h('p', {}, `Square Ump needs these ${err.found.length + err.missing.length} columns. ${err.missing.length} ${err.missing.length === 1 ? 'is' : 'are'} missing:`),
        h('ul', { class: 'fx-err-cols' },
          ...err.found.map(n => h('li', { class: 'ok' }, mark(true), n)),
          ...err.missing.map(m => h('li', { class: 'no' }, mark(false), h('span', {}, h('b', {}, m.name), ' is missing',
            m.near && h('small', {}, 'Your file has ', h('b', {}, m.near), ' instead, so it comes from a different PlayHQ report.'))))),
        h('p', {}, 'Download the Advanced fixture report with the steps above, then choose it here.')],
      nogames: () => [`${err.file} has no games`,
        h('p', {}, 'It has the right columns, but every row is a bye or has no teams.'),
        h('p', {}, 'Check you chose ', h('b', {}, 'All competitions'), ' and ', h('b', {}, 'All grades'), ' before generating the report.')],
      notcsv: () => [`${err.file} isn’t a CSV file`,
        h('p', {}, 'Under ', h('b', {}, 'Generated reports'), ' in PlayHQ, download the report as ', h('b', {}, 'CSV'), ', then choose it here.')],
      big: () => [`${err.file} is too big for a fixture report`,
        h('p', {}, 'Check it’s the Advanced fixture report, downloaded as CSV, then choose it here.')],
      other: () => [`Couldn’t use ${err.file}`, h('p', {}, err.text)],
    };
    const [title, ...rest] = (parts[err.kind] || parts.other)();
    return h('div', { class: 'fx-err', role: 'alert' }, h('h3', {}, h('span', { class: 'fx-err-icon', 'aria-hidden': 'true' }, '!'), title), ...rest);
  }

  function drawPick() {
    const err = state.err;
    // After a file that can't be used, the drop area is one line, so the reason and the next step both fit.
    const drop = err
      ? h('div', { class: 'fx-drop fx-drop-slim' },
        !narrow() && h('span', { class: 'muted' }, 'Drop another CSV here, or'),
        h('button', { type: 'button', class: 'btn', onclick: () => fileIn.click() }, 'Choose another file'),
        fileIn)
      : h('div', { class: 'fx-drop' },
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
      h('div', { class: 'fx-steps' }, h('strong', {}, 'Get the File From your competition’s PlayHQ admin'),
        h('ol', {},
          h('li', {}, 'Open ', h('b', {}, 'Reports'), ' › ', h('b', {}, 'Legacy reports'), ' › ', h('b', {}, 'Competitions'), ' › ', h('b', {}, 'Advanced fixture report'), '.'),
          h('li', {}, 'Choose the season, ', h('b', {}, 'All competitions'), ' and ', h('b', {}, 'All grades'), ', then generate it.'),
          h('li', {}, 'Under ', h('b', {}, 'Generated reports'), ', download the CSV.'))),
      err && errorBox(err),
      drop,
      h('p', { class: 'muted small' }, 'Upload again whenever PlayHQ changes the fixtures. Games added manually are kept.'),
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
      if (!nm) { markFields([...document.querySelectorAll('.fx-comp-pick input')].filter(i => !i.value.trim()).map(i => [i, ''])); return null; }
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
      ...pl.replaced.map(r => row('rep', `Replaces a game added manually · ${r.game.grade}`, `${gameLine(r.game)}. PlayHQ’s copy takes its place and keeps its umpires.`)),
      ...pl.added.map(g => row('new', `New · ${g.grade} · ${g.roundName}`, `${g.home.name} v ${g.away.name}, ${fmtDay(g.days[0].date)}`)),
      ...pl.errors.map(e => row('err', 'Skipped', e)),
    ];
    const shown = state.all ? rows : rows.slice(0, 6);
    const missing = pl.missing.length > 0 && h('li', { class: 'fx-row miss' },
      h('strong', {}, `Not in this file · ${plural(pl.missing.length, 'game')}`),
      h('span', {}, `${gameLine(pl.missing[0])}${pl.missing.length > 1 ? ` and ${plural(pl.missing.length - 1, 'more', 'more')}` : ''}. A club’s report only has that club’s games, so these may still be on.`),
      h('div', { class: 'fx-radios', role: 'radiogroup', 'aria-label': 'Games not in this file' },
        [[true, 'Leave them as they are'], [false, 'Remove them']].map(([v, t]) =>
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
      await oneImport(store, 'fixtures', st => saveUpload(st, state.plan, { season: state.season, compGroups: made.compGroups, newGroups: made.newGroups, today, by }));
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
        tile(fresh, 'New upcoming games', 'new'),
        pl.changed.length > 0 && tile(pl.changed.length, 'Changed', 'chg'), pl.missing.length > 0 && tile(pl.missing.length, 'Upcoming games not in this file', 'miss')),
      pl.nameMatches.length > 0 && h('section', { class: 'fx-sec' },
        h('h3', {}, 'Match names'),
        h('p', { class: 'muted small' }, 'Games added manually use grade names this file doesn’t. Match them so they join the file’s games instead of sitting beside them.'),
        h('div', { class: 'fx-names' }, pl.nameMatches.map(m => {
          const key = nameKey('g', m.from);
          const pick = h('select', { 'aria-label': `Grade ${m.from}`, onchange: e => {
            if (e.target.value === 'mine') state.skipNames.add(key); else state.skipNames.delete(key);
            plan(); drawCheck();
          } }, h('option', { value: 'file', selected: !m.skipped }, m.to), h('option', { value: 'mine', selected: m.skipped }, `Keep ${m.from}`));
          return h('div', { class: 'fx-name' }, h('span', {}, 'Grade ', h('b', {}, m.from)), FX_ICONS.arrow(), pick);
        }))),
      comps.length > 0 && h('section', { class: 'fx-sec' },
        h('h3', {}, 'Competitions and groups'),
        groups.length
          ? h('div', { class: 'fx-comps' }, comps.map(c => compRow(c, groups)))
          : h('p', { class: 'muted small' }, 'Your groups are set up from these competitions: ', comps.map(c => c.name).join(', '), '. You can rename or regroup them in Settings.')),
      h('section', { class: 'fx-sec' },
        h('h3', {}, 'What changes'),
        nothing && !rows.length && !missing && h('p', { class: 'muted' }, 'Everything in this file is already here.'),
        h('ul', { class: 'plain fx-rows' }, shown, missing),
        rows.length > 6 && h('button', { type: 'button', class: 'link', onclick: () => { state.all = !state.all; drawCheck(); } }, state.all ? 'Show fewer' : `Show all ${rows.length} changes`)),
      h('div', { class: 'fx-foot' }, h('span'), h('span', { class: 'fx-btns' }, h('button', { type: 'button', class: 'btn', onclick: () => p.close() }, 'Cancel'), save)));
    p.dlg.querySelector('.rep-pop-head h2').textContent = 'Check the fixtures';
  }
  drawPick();
  return p;
}

// ======================================================================================================
// Add games
// ======================================================================================================

// Grades written differently by hand and by PlayHQ ("Under 14 Blue", "U14 Blue") read the same here.
const gradeKey = n => String(n || '').toLowerCase().replace(/\bunder\b/g, 'u').replace(/\bgrade\b/g, '').replace(/[^a-z0-9]+/g, '');
const tidy = n => String(n || '').trim().replace(/\s+/g, ' ');
const sameName = (a, b) => tidy(a).toLowerCase() === tidy(b).toLowerCase();

// `group`: the group of the board it is opened from. The form is the same as on Allocate, but the group is shown, not chosen.
export async function openAddGames({ store, onSaved, group = null }) {
  const today = todayLocal();
  const org = store.org || {};
  const stored = store.getSeason ? await store.getSeason().catch(() => null) : null;
  const needSeason = seasonIsOver(stored, today);
  const knownGrades = Object.keys(org.gradeGroups || {}).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const gradesOf = key => knownGrades.filter(g => (org.gradeGroups || {})[g] === key);
  const blankGame = () => ({ home: '', away: '', ground: '' });
  const newSection = from => from
    ? { ...from, grade: '', gradeNew: false, games: [blankGame()], from: { group: from.group, round: from.round, twoDay: from.twoDay, day1: from.day1, day2: from.day2, time: from.time } }
    : { group: group || (COMPS[0] || {}).key, grade: '', gradeNew: false, round: '', twoDay: false, day1: '', day2: '', time: '', games: [blankGame()], from: null };
  const state = { sections: [newSection(null)], open: 0, season: '', miss: new Set() };
  const body = h('div', { class: 'fx-add' });
  const foot = h('div', { class: 'fx-foot fx-dock' });
  const p = popup('fx-pop fx-add-pop', 'Add games', body);
  p.dlg.append(foot);                                   // the buttons stay in view while the games scroll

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
  // A box that still needs filling after Add games is pressed is marked until the person fills it.
  const isBad = (i, k) => state.miss.has(`${i}|${k}`);
  const mark = (el, i, k) => { if (isBad(i, k)) { el.classList.add('fx-bad'); el.setAttribute('aria-invalid', 'true'); } return el; };
  const clearBad = (el, i, k) => { state.miss.delete(`${i}|${k}`); el.classList.remove('fx-bad'); el.removeAttribute('aria-invalid'); };

  function section(s, i) {
    const label = s.grade.trim() || 'New grade';
    const n = s.games.filter(filled).length;
    const needs = [...state.miss].some(k => k.startsWith(`${i}|`));
    const remove = state.sections.length > 1 && h('button', { type: 'button', class: 'fx-icon-btn', 'aria-label': `Remove ${label} and its games`, onclick: () => {
      state.sections.splice(i, 1); state.miss = new Set(); state.open = Math.min(state.open, state.sections.length - 1); draw();
    } }, FX_ICONS.bin());
    if (narrow() && i !== state.open) {
      return h('section', { class: 'fx-grade fx-grade-shut', 'aria-label': label },
        h('div', { class: 'fx-grade-sum' }, h('strong', {}, label, h('span', { class: 'muted' }, ` · ${plural(n, 'game')}`), needs && h('span', { class: 'fx-needs' }, 'Needs details')),
          h('span', { class: 'muted small' }, [groupLabel(s.group), s.round, s.twoDay ? 'Two day' : 'One day'].filter(Boolean).join(' · ')),
          h('span', { class: 'muted small' }, [s.day1 && fmtDay(s.day1), s.twoDay && s.day2 && fmtDay(s.day2)].filter(Boolean).join(' & ') + (s.time ? ` · ${s.time}` : ''))),
        h('button', { type: 'button', class: 'btn fx-edit', onclick: () => { state.open = i; draw(); } }, 'Edit'));
    }
    const input = (k, attrs = {}) => {
      const el = h('input', { value: s[k] || '', ...attrs, class: (attrs.class || '') + changedCls(s, k) });
      el.oninput = () => {
        s[k] = el.value; clearBad(el, i, k);
        el.classList.toggle('fx-diff', !!(s.from && s.from[k] !== s[k]));
      };
      return mark(el, i, k);
    };
    const head = h('h3', {}, label, h('span', { class: 'muted' }, ` · ${plural(n, 'game')}`));

    // Group: chosen on Allocate, shown (not changeable) on a group's board.
    const groupBox = group
      ? h('span', { class: 'fx-group-name' }, groupLabel(s.group))
      : (() => {
        const sel = h('select', { class: changedCls(s, 'group').trim() || null }, COMPS.map(c => h('option', { value: c.key, selected: c.key === s.group }, c.label)));
        sel.onchange = () => {
          s.group = sel.value; s.grade = ''; s.gradeNew = false;
          draw();
        };
        return sel;
      })();

    // Grade: one of the grades already in this group (PlayHQ's names), or a new one typed here.
    const here = gradesOf(s.group);
    const typing = s.gradeNew || !here.length;
    const sug = h('div', { class: 'fx-sug' });
    const showSug = () => {
      const v = tidy(s.grade), near = v && here.find(g => !sameName(g, v) && gradeKey(g) === gradeKey(v));
      if (!near || s.keepMine === v.toLowerCase()) { setChildren(sug); return; }
      setChildren(sug, h('span', {}, 'This group already has ', h('b', {}, near), '. Use that so the games stay together?'),
        h('button', { type: 'button', class: 'btn small', onclick: () => { s.grade = near; s.gradeNew = false; clearBad(gradeEl, i, 'grade'); draw(); } }, `Use ${near}`),
        h('button', { type: 'button', class: 'btn small', onclick: () => { s.keepMine = v.toLowerCase(); showSug(); } }, 'Keep my name'));
    };
    let gradeEl;
    if (typing) {
      gradeEl = h('input', { value: s.grade, autocomplete: 'off', required: true, 'aria-label': 'Grade' });
      gradeEl.oninput = () => {
        s.grade = gradeEl.value; clearBad(gradeEl, i, 'grade');
        const known = (org.gradeGroups || {})[tidy(s.grade)];
        if (known && known !== s.group && !group) { s.group = known; draw(); gradeEl.focus(); return; }   // on Allocate a grade already in a group goes in that group
        head.firstChild.textContent = tidy(s.grade) || 'New grade';
        const sec = gradeEl.closest('.fx-grade'); if (sec) sec.setAttribute('aria-label', tidy(s.grade) || 'New grade');
        showSug();
      };
    } else {
      gradeEl = h('select', { 'aria-label': 'Grade' },
        h('option', { value: '', selected: !s.grade }, 'Choose'),
        here.map(g => h('option', { value: g, selected: s.grade === g }, g)),
        h('option', { value: '__new' }, '+ New grade…'));
      gradeEl.onchange = () => {
        if (gradeEl.value === '__new') { s.gradeNew = true; s.grade = ''; draw(); const f = body.querySelector(`[data-sec="${i}"] input[aria-label="Grade"]`); if (f) f.focus(); return; }
        s.grade = gradeEl.value; clearBad(gradeEl, i, 'grade'); draw();
      };
    }
    mark(gradeEl, i, 'grade');
    showSug();
    const gradeField = h('label', {}, 'Grade', gradeEl, sug,
      typing && here.length > 0 && h('button', { type: 'button', class: 'link small', onclick: () => { s.gradeNew = false; s.grade = ''; draw(); } }, 'Choose from your grades'));

    // Round: typed as the person likes (8, R8, Round-8); it is saved as PlayHQ names it, Round 8.
    const seg = h('div', { class: 'fx-seg' + changedCls(s, 'twoDay'), role: 'radiogroup', 'aria-label': 'Format' },
      [[false, 'One day'], [true, 'Two day']].map(([v, t]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(s.twoDay === v), class: s.twoDay === v ? 'on' : null,
        onclick: () => { s.twoDay = v; draw(); } }, t)));
    const gamesBox = h('div', { class: 'fx-games' },
      h('div', { class: 'fx-game-head', 'aria-hidden': 'true' }, h('span'), h('span', {}, 'Home team'), h('span', {}, 'Away team'), h('span', {}, 'Ground'), h('span')),
      s.games.map((x, j) => {
        const cell = (k, ph) => {
          const el = h('input', { value: x[k], 'aria-label': `Game ${j + 1} ${ph.toLowerCase()}` });
          el.oninput = () => {
            x[k] = el.value; clearBad(el, i, `g${j}${k}`);
            // A new empty row appears as the last one is filled.
            if (j === s.games.length - 1 && filled(x)) { s.games.push(blankGame()); draw(); const again = body.querySelectorAll(`[data-sec="${i}"] .fx-game`)[j]; if (again) { const f = again.querySelectorAll('input')[['home', 'away', 'ground'].indexOf(k)]; f.focus(); f.setSelectionRange(f.value.length, f.value.length); } return; }
            drawFoot();
          };
          mark(el, i, `g${j}${k}`);
          return h('label', { class: 'fx-cell' }, h('span', { class: 'fx-cell-label' }, ph), el);
        };
        return h('div', { class: 'fx-game' }, h('span', { class: 'fx-n' }, narrow() ? `Game ${j + 1}` : String(j + 1)),
          cell('home', 'Home team'), cell('away', 'Away team'), cell('ground', 'Ground'),
          s.games.length > 1 ? h('button', { type: 'button', class: 'fx-icon-btn', 'aria-label': `Remove game ${j + 1}`, onclick: () => { s.games.splice(j, 1); state.miss = new Set(); draw(); } }, FX_ICONS.x()) : h('span'));
      }),
      h('button', { type: 'button', class: 'link fx-add-row', onclick: () => { s.games.push(blankGame()); draw(); } }, FX_ICONS.plus(), ` Add ${s.grade.trim() ? `a ${s.grade.trim()}` : 'a'} game`));
    return h('section', { class: 'fx-grade' + (i === state.sections.length - 1 && i > 0 ? ' fx-grade-new' : ''), 'aria-label': label, 'data-sec': String(i) },
      h('div', { class: 'fx-grade-head' }, head, remove),
      h('div', { class: 'fx-grade-body' },
        h('div', { class: 'fx-row3' },
          h('label', {}, 'Group', groupBox),
          gradeField,
          h('label', {}, 'Round', input('round', { autocomplete: 'off', required: true }))),
        h('div', { class: 'fx-row4' },
          h('div', { class: 'fx-field' }, h('span', {}, 'Format'), seg),
          h('label', {}, s.twoDay ? 'Day 1' : 'Date', input('day1', { type: 'date' })),
          s.twoDay && h('label', {}, 'Day 2', input('day2', { type: 'date', min: s.day1 || null })),
          h('label', {}, 'Start time', input('time', { type: 'time', required: true }))),
        s.from && h('p', { class: 'muted small fx-copied' }, `Copied from ${state.sections[i - 1].grade.trim() || 'the grade above'}. Fields in blue were changed for this grade.`),
        gamesBox));
  }

  function draw() {
    const nameIn = needSeason && h('input', { value: state.season, oninput: e => { state.season = e.target.value; } });
    setChildren(body,
      needSeason && h('label', { class: 'fx-season' }, 'Season', nameIn, h('span', { class: 'muted small' }, 'Your current season has no dates left, so these games start a new one.')),
      state.sections.map(section),
      h('button', { type: 'button', class: 'btn fx-add-grade', onclick: () => {
        state.sections.push(newSection(state.sections[state.sections.length - 1])); state.open = state.sections.length - 1; draw();
        const last = body.querySelector(`[data-sec="${state.open}"] select[aria-label="Grade"], [data-sec="${state.open}"] input[aria-label="Grade"]`); if (last) last.focus();
      } }, FX_ICONS.plus(), ' Add another grade'));
    drawFoot();
  }

  addBtn.onclick = busy(addBtn, async e => {
    if (e) e.preventDefault();
    // Everything that is still needed is marked at once, not one box at a time.
    const miss = new Set(); let msg = '';
    const secs = [];
    for (const [i, s] of state.sections.entries()) {
      const games = s.games.filter(filled).map(x => ({ home: x.home.trim(), away: x.away.trim(), ground: x.ground.trim() }));
      const grade = tidy(s.grade);
      if (!grade) miss.add(`${i}|grade`);
      else if (group && (org.gradeGroups || {})[grade] && org.gradeGroups[grade] !== group) { miss.add(`${i}|grade`); msg = `${grade} belongs to another group. Add it from that group's board.`; }
      if (!s.round.trim()) miss.add(`${i}|round`);
      if (!s.day1) miss.add(`${i}|day1`);
      else if (s.day1 < today) { miss.add(`${i}|day1`); msg = 'Games can only be added for today or later.'; }
      if (!s.time) miss.add(`${i}|time`);
      if (s.twoDay && (!s.day2 || s.day2 <= s.day1)) { miss.add(`${i}|day2`); if (s.day2) msg = 'Day 2 must be after day 1.'; }
      s.games.forEach((x, j) => { if (filled(x)) { if (!x.home.trim()) miss.add(`${i}|g${j}home`); if (!x.away.trim()) miss.add(`${i}|g${j}away`); if (!x.ground.trim()) miss.add(`${i}|g${j}ground`); } });
      if (!games.length) { miss.add(`${i}|g0home`); miss.add(`${i}|g0away`); miss.add(`${i}|g0ground`); continue; }   // a grade needs a game, or to be removed
      const known = knownGrades.find(g => sameName(g, grade));
      secs.push({ group: s.group, grade: known || grade, round: tidy(s.round), twoDay: s.twoDay, day1: s.day1, day2: s.day2, time: s.time, games });
    }
    const seasonBox = () => (needSeason && !state.season.trim() ? body.querySelector('.fx-season input') : null);
    if (miss.size) {
      state.miss = miss;
      state.open = Math.min(...[...miss].map(k => +k.split('|')[0]));
      draw();
      if (seasonBox()) seasonBox().classList.add('field-bad');
      toast(msg || 'Fill in the fields marked in red.', 'err');
      const first = body.querySelector('.fx-bad'); if (first) { first.scrollIntoView({ block: 'center' }); const f = first.matches('input,select') ? first : first.querySelector('button'); if (f) f.focus({ preventScroll: true }); }
      return;
    }
    if (seasonBox()) { markFields([[seasonBox(), '']]); return; }
    let season;
    if (needSeason) {
      const name = state.season.trim();
      season = { id: `own-${seasonIdOf(name)}-${Date.now().toString(36)}`, name, manual: true, same: false };
    } else season = { id: stored.id, name: stored.name, ...(stored.playhqId ? { playhqId: stored.playhqId } : {}), same: true };
    const games = gamesFromSections(secs, store.org);
    await saveHandGames(store, games, secs, { season, today });
    p.close();
    toast(`${plural(games.length, 'game')} added`, 'ok');
    if (onSaved) await onSaved(games);                 // the games just added, so a board can show the ones in its week
  });
  draw();
  return p;
}
