// Dates the officer adds by hand: before PlayHQ has published a season's fixtures (even its first round), or for dates
// PlayHQ does not have yet (last rounds, finals). Umpires answer them like any other date. When PlayHQ publishes games
// on the same date they simply use those answers (see mergeAdded in logic.js); only an added date PlayHQ leaves empty
// while it has later games is put to the officer (see addedConflicts).

import { h, toast, setChildren, busy, popup, todayLocal, markFields } from './ui.js';
import { COMPS, fmtDay, mergeAdded, playhqEntries, firstGroup, groupKeyOf, restamp, stampDates } from './logic.js';
import { applyOrg } from './org-setup.js';
import { SCHEMA, UNFINISHED } from './rounds.js';
import { syncsFromPlayhq } from './fixtures.js';
import { changeSeason } from './safe-save.js';

const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const monthName = (y, m) => new Date(Date.UTC(y, m, 1)).toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const narrow = () => typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches;

// The groups dates can be added to: every group.
export const addableGroups = () => COMPS;

// No date to answer from today on: the next season can be started with the officer's own dates.
export const seasonIsOver = (season, today) => !season || !(season.calendar || []).some(e => e.dates.some(d => d >= today));

// A short id for a season the officer starts before PlayHQ has it.
const ownSeasonId = name => 'own-' + ((name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'season') + '-' + Date.now().toString(36);

// Season names follow the cricket year: September to March is Summer (Summer 2026/27), April to August is Winter (Winter 2027).
// The two offered for a new season: the one today falls in, and the next.
export function suggestSeasons(today) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const summer = from => `Summer ${from}/${String((from + 1) % 100).padStart(2, '0')}`;
  if (m >= 9) return [summer(y), `Winter ${y + 1}`];
  if (m <= 3) return [summer(y - 1), `Winter ${y}`];
  return [`Winter ${y}`, summer(y)];
}

// A calendar of two months (one on a phone) with arrows: ui holds the month shown (y, m). Days in `have` are fixed,
// days in `sel` are chosen; tapping a day from today on calls toggle.
function calendar(ui, { have = new Set(), sel, today, toggle, redraw }) {
  const shown = Array.from({ length: narrow() ? 1 : 2 }, (_, i) => { const t = new Date(Date.UTC(ui.y, ui.m + i, 1)); return [t.getUTCFullYear(), t.getUTCMonth()]; });
  const move = n => { const t = new Date(Date.UTC(ui.y, ui.m + n, 1)); ui.y = t.getUTCFullYear(); ui.m = t.getUTCMonth(); redraw(); };
  const month = (y, m) => {
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7;            // weeks start on Monday
    return h('div', { class: 'cal-month' },
      h('div', { class: 'cal-name' }, monthName(y, m)),
      h('div', { class: 'cal-grid cal-dow', 'aria-hidden': 'true' }, ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => h('span', {}, x))),
      h('div', { class: 'cal-grid' },
        Array.from({ length: lead }, () => h('span', {})),
        Array.from({ length: days }, (_, i) => {
          const d = iso(y, m, i + 1), fixed = have.has(d), on = sel.has(d), past = d < today;
          const label = `${fmtDay(d)}${fixed ? ', ' + (ui.from || 'From Uploaded Fixtures').toLowerCase() : on ? ', added' : ''}`;
          return h('button', { type: 'button', class: 'cal-day' + (fixed ? ' phq' : on ? ' on' : ''), 'data-date': d, 'aria-pressed': String(fixed || on), 'aria-label': label, title: label,
            disabled: fixed || past ? '' : null, onclick: () => toggle(d) }, String(i + 1));
        })));
  };
  return h('div', { class: 'cal-wrap' },
    h('button', { type: 'button', class: 'btn cal-nav', 'aria-label': 'Earlier month', onclick: () => move(-1) }, '‹'),
    shown.map(([y, m]) => month(y, m)),
    h('button', { type: 'button', class: 'btn cal-nav', 'aria-label': 'Later month', onclick: () => move(1) }, '›'));
}

// A season with dates added and taken off: changes is [{ key, on: [dates], off: [dates] }], one for each group. Everything else in it stays.
// Members are told about the dates that are new now: a pop-up, a notice on their home page and a count, until they answer.
export function withDates(season, changes, { today, newGroups = [] }) {
  const had = season.added || {}, added = { ...had };
  for (const { key, on, off } of changes) {
    const days = new Set(had[key] || []);
    on.forEach(d => days.add(d)); off.forEach(d => days.delete(d));
    if (days.size) added[key] = [...days].sort(); else delete added[key];
  }
  const next = { ...season, added, calendar: mergeAdded(season.calendar, added) };
  next.firstSeen = restamp(season, next.calendar);
  // A notice about dates that are no longer there goes too: nothing is left to tell members about.
  next.notices = (season.notices || []).filter(n => (n.groups || []).some(g => (added[g] || []).some(d => d >= today)));
  const fresh = Object.keys(added).filter(k => added[k].some(d => d >= today && !(had[k] || []).includes(d)));
  if (fresh.length) next.notices = [...next.notices, { id: 'n' + Date.now().toString(36), at: new Date().toISOString(), groups: fresh, newGroups: newGroups.filter(k => fresh.includes(k)) }].slice(-20);
  return next;
}

// The Add dates pop-up for a season under way: the officer's own dates, per group, beside PlayHQ's.
export function openAddDates({ store, season, comp = null, onSaved }) {
  const today = todayLocal();
  const groups = addableGroups().map(g => ({ ...g }));
  const made = [];                      // groups made here (a new competition, e.g. a Friday night league), saved with the dates
  const base = playhqEntries(season && season.calendar);
  const phq = k => new Set(base.filter(e => (e.comp || firstGroup()) === k).flatMap(e => e.dates));
  // A working copy of every group's added dates; nothing is saved until Save.
  const work = Object.fromEntries(groups.map(g => [g.key, new Set((season && season.added && season.added[g.key]) || [])]));
  const before = JSON.stringify(Object.fromEntries(groups.map(g => [g.key, [...work[g.key]].sort()])));
  const ui = { comp: groups.some(g => g.key === comp) ? comp : (groups[0] ? groups[0].key : null), naming: !groups.length };
  // Where the fixed dates came from: PlayHQ only when the association really syncs from it, otherwise its uploaded fixtures.
  ui.from = syncsFromPlayhq(store) ? 'From PlayHQ' : 'From uploaded fixtures';
  // Open on the month of the first upcoming date that matters, else this month.
  const first = (ui.comp ? [...work[ui.comp], ...phq(ui.comp)] : []).filter(d => d >= today).sort()[0] || today;
  ui.y = Number(first.slice(0, 4)); ui.m = Number(first.slice(5, 7)) - 1;

  const groupIn = h('input', { type: 'text', value: '', 'aria-label': 'New group name', autocomplete: 'off', maxlength: '40' });
  // A new group: named here, saved with its dates.
  const makeGroup = () => {
    const name = groupIn.value.trim().replace(/\s+/g, ' ');
    if (!name) { markFields([[groupIn, '']]); return; }
    if (groups.some(g => g.label.toLowerCase() === name.toLowerCase()) || COMPS.some(g => g.label.toLowerCase() === name.toLowerCase())) { toast(`There is already a group called ${name}.`, 'err'); return; }
    let key = groupKeyOf(name), n = 2;
    while (COMPS.some(g => g.key === key) || groups.some(g => g.key === key)) key = `${groupKeyOf(name)}-${n++}`;
    const g = { key, label: name, made: true };
    groups.push(g); made.push(g); work[key] = new Set();
    ui.comp = key; ui.naming = false; groupIn.value = '';
    draw();
  };
  groupIn.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); makeGroup(); } };
  const box = h('div', { class: 'add-dates' });
  const saveBtn = h('button', { type: 'button', class: 'btn primary' }, 'Save and notify');
  const summary = h('span', { class: 'muted small' });

  const toggle = d => { if (!ui.comp) return; const s = work[ui.comp]; if (s.has(d)) s.delete(d); else s.add(d); draw(); };
  const counts = () => {
    let add = 0, off = 0;
    const was = JSON.parse(before);
    for (const g of groups) { const a = new Set(was[g.key] || []); for (const d of work[g.key]) if (!a.has(d)) add++; for (const d of a) if (!work[g.key].has(d)) off++; }
    return { add, off };
  };
  function draw() {
    const { add, off } = counts();
    summary.textContent = add || off ? [add && `${add} date${add === 1 ? '' : 's'} to add`, off && `${off} to take off`].filter(Boolean).join(' · ') : 'Tap dates to add or remove them';
    saveBtn.disabled = !add && !off;
    const mk = made.filter(g => work[g.key].size);
    if (mk.length) summary.textContent = `New group ${mk.map(g => g.label).join(', ')} · ` + summary.textContent;
    setChildren(box,
      h('div', { class: 'rep-pills', role: 'group', 'aria-label': 'Group' }, groups.map(g => h('button', { type: 'button', class: 'rep-pill' + (g.key === ui.comp && !ui.naming ? ' on' : ''), 'aria-pressed': String(g.key === ui.comp && !ui.naming),
        onclick: () => { ui.comp = g.key; ui.naming = false; draw(); } }, g.label, work[g.key].size ? h('span', { class: 'rep-pill-n' }, String(work[g.key].size)) : null)),
        h('button', { type: 'button', class: 'rep-pill add-group' + (ui.naming ? ' on' : ''), 'aria-pressed': String(ui.naming), onclick: () => { ui.naming = true; draw(); setTimeout(() => groupIn.focus(), 0); } }, '+ New group')),
      ui.naming && h('div', { class: 'new-group' },
        h('label', { class: 'field add-season' }, h('span', {}, 'New group name'), groupIn),
        h('button', { type: 'button', class: 'btn', onclick: makeGroup }, 'Add group')),
      !ui.naming && h('div', { class: 'cal-tools' },
        ui.comp && phq(ui.comp).size > 0 && h('span', { class: 'cal-key muted small' }, h('span', { class: 'cal-swatch phq', 'aria-hidden': 'true' }), ui.from, h('span', { class: 'cal-swatch on', 'aria-hidden': 'true' }), 'Added')),
      ui.naming ? null : calendar(ui, { have: ui.comp ? phq(ui.comp) : new Set(), sel: ui.comp ? work[ui.comp] : new Set(), today, toggle, redraw: draw }));
  }

  const p = popup('add-dates-pop', 'Add dates', box,
    h('div', { class: 'add-dates-foot' }, summary, h('span', { class: 'savebar-btns' }, h('button', { type: 'button', class: 'btn', onclick: () => p.close() }, 'Cancel'), saveBtn)));
  saveBtn.onclick = busy(saveBtn, async () => {
    // New groups join the association's groups as they are now (kept by PlayHQ syncs while PlayHQ has no grades for them). One someone
    // else has made meanwhile with the same name is that group.
    const newGroups = made.filter(g => work[g.key].size), keyOf = new Map(groups.map(g => [g.key, g.key]));
    if (newGroups.length && store.saveOrg) {
      const at = new Date().toISOString();
      await store.saveOrg(org => {
        const list = [...(org.groups || COMPS.map(c => ({ key: c.key, name: c.label })))];
        for (const g of newGroups) {
          const same = list.find(x => (x.name || '').toLowerCase() === g.label.toLowerCase());
          let key = same ? same.key : g.key, n = 2;
          while (!same && list.some(x => x.key === key)) key = `${groupKeyOf(g.label)}-${n++}`;
          keyOf.set(g.key, key);
          if (!same) list.push({ key, name: g.label, addedAt: at, own: true });
        }
        return { groups: list, updatedAt: at };
      });
      applyOrg(store.org);
    }
    // The dates ticked and unticked here, put on the season as it is now: what someone else has added meanwhile stays.
    const was = JSON.parse(before), changes = groups.map(g => ({ key: keyOf.get(g.key), on: [...work[g.key]].filter(d => !(was[g.key] || []).includes(d)), off: (was[g.key] || []).filter(d => !work[g.key].has(d)) }));
    const next = await changeSeason(store, now => {
      if (!now || now.id !== season.id) throw new Error('Someone else has started another season meanwhile, so these dates were not saved. Close this and open Add dates again.');
      return withDates(now, changes, { today, newGroups: newGroups.map(g => keyOf.get(g.key)) });
    });
    const { add } = counts();
    p.close();
    toast(add ? `${add} date${add === 1 ? '' : 's'} added. Members are notified.` : 'Dates saved');
    if (onSaved) await onSaved(next);
  });
  draw();
  return p;
}

// A new season, step by step (no season yet, or the last one is over): its name, its availability groups, each group's
// dates, and which groups open for availability now. The groups become the association's groups in Settings.
const PLACEHOLDER = 'all';                                  // the "All grades" stand-in used before any group is named
export function openNewSeason({ store, season, onSaved }) {
  const today = todayLocal();
  const names = suggestSeasons(today);
  const oldGroups = ((store.org && store.org.groups) || []).filter(g => g.key !== PLACEHOLDER);
  let rowId = 0;
  const row = name => ({ id: ++rowId, name, dates: new Set(), open: true });
  const st = { step: 0, season: names[0], other: false, rows: [row('')], at: 0 };
  const cal = { y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) - 1 };
  const otherIn = h('input', { type: 'text', value: '', 'aria-label': 'Season name', autocomplete: 'off', maxlength: '40', placeholder: 'e.g. Summer 2026/27' });
  otherIn.oninput = () => paint();
  const body = h('div', { class: 'add-dates ns-body' });
  const status = h('span', { class: 'muted small' });
  const backBtn = h('button', { type: 'button', class: 'btn' });
  const nextBtn = h('button', { type: 'button', class: 'btn primary' });
  const STEPS = ['Season', 'Groups', 'Dates', 'Open'];
  const stepper = h('ol', { class: 'ns-steps', 'aria-label': 'Steps' });

  const named = () => st.rows.filter(r => r.name.trim());
  const seasonName = () => (st.other ? otherIn.value : st.season).trim().replace(/\s+/g, ' ');
  const tidy = n => n.trim().replace(/\s+/g, ' ');
  const dupe = () => { const seen = new Set(); for (const r of named()) { const k = tidy(r.name).toLowerCase(); if (seen.has(k)) return tidy(r.name); seen.add(k); } return null; };
  const missing = () => named().find(r => !r.dates.size);
  const anyOpen = () => named().some(r => r.open);
  const total = () => named().reduce((n, r) => n + r.dates.size, 0);

  // Only the footer and step marks change while typing, so the box being typed in keeps its place.
  function paint() {
    setChildren(stepper, STEPS.map((s, i) => h('li', { class: 'ns-step' + (i < st.step ? ' done' : i === st.step ? ' now' : ''), 'aria-current': i === st.step ? 'step' : null },
      h('span', { class: 'ns-mark', 'aria-hidden': 'true' }, i < st.step ? '✓' : String(i + 1)), h('span', { class: 'ns-label' }, s))));
    backBtn.textContent = st.step ? 'Back' : 'Cancel';
    nextBtn.textContent = st.step < 3 ? 'Next' : anyOpen() ? 'Save and notify' : 'Save';
    let ok = true, say = '';
    if (st.step === 0) ok = !!seasonName();
    if (st.step === 1) { const d = dupe(); ok = named().length > 0 && !d; say = d ? `There are two groups called ${d}.` : named().length ? `${named().length} group${named().length === 1 ? '' : 's'}` : 'Name at least one group'; }
    if (st.step === 2) { const m = missing(); ok = !m; say = m ? `Add dates for ${tidy(m.name)} to go on` : `${total()} date${total() === 1 ? '' : 's'} in ${named().length} group${named().length === 1 ? '' : 's'}`; }
    if (st.step === 3) say = `${total()} date${total() === 1 ? '' : 's'} in ${named().length} group${named().length === 1 ? '' : 's'}`;
    nextBtn.disabled = !ok;
    status.textContent = say;
  }

  function draw() {
    const views = [stepSeason, stepGroups, stepDates, stepOpen];
    setChildren(body, views[st.step]());
    paint();
  }
  const stepSeason = () => [
    h('p', { class: 'ns-label-big' }, 'Season'),
    h('div', { class: 'ns-options', role: 'radiogroup', 'aria-label': 'Season' }, names.map(n => h('label', { class: 'ns-option' + (!st.other && st.season === n ? ' on' : '') },
      h('input', { type: 'radio', name: 'ns-season', checked: !st.other && st.season === n, onchange: () => { st.season = n; st.other = false; draw(); } }), h('span', {}, n))),
      st.other && h('label', { class: 'ns-option on' }, h('input', { type: 'radio', name: 'ns-season', checked: true }), otherIn)),
    !st.other && h('button', { type: 'button', class: 'link ns-link', onclick: () => { st.other = true; draw(); setTimeout(() => otherIn.focus(), 0); } }, 'Use another name')];
  const stepGroups = () => {
    const taken = new Set(named().map(r => tidy(r.name).toLowerCase()));
    const picks = oldGroups.filter(g => !taken.has(tidy(g.name || '').toLowerCase()));
    const pick = name => { const empty = st.rows.find(r => !r.name.trim()); if (empty) empty.name = name; else st.rows.push(row(name)); draw(); };
    return [
      h('div', {}, h('p', { class: 'ns-label-big' }, 'Availability groups'), h('p', { class: 'muted small ns-sub' }, 'Umpires fill one availability sheet for each group.')),
      h('div', { class: 'ns-rows' }, st.rows.map((r, i) => h('div', { class: 'ns-row' },
        h('input', { type: 'text', value: r.name, maxlength: '40', autocomplete: 'off', 'aria-label': `Group ${i + 1} name`, placeholder: i === 0 ? 'e.g. Saturday Seniors' : 'e.g. Friday Night T20',
          oninput: e => { r.name = e.target.value; paint(); } }),
        st.rows.length > 1 && h('button', { type: 'button', class: 'todo-x', 'aria-label': `Remove group ${i + 1}`, onclick: () => { st.rows.splice(i, 1); draw(); } }, '×')))),
      h('button', { type: 'button', class: 'link ns-link', onclick: () => { st.rows.push(row('')); draw(); setTimeout(() => { const ins = body.querySelectorAll('.ns-row input'); ins[ins.length - 1].focus(); }, 0); } }, '+ Add another group'),
      picks.length > 0 && h('div', { class: 'ns-picks' }, h('span', { class: 'muted small' }, 'Last season’s groups:'),
        picks.map(g => h('button', { type: 'button', class: 'rep-pill add-group', onclick: () => pick(g.name) }, '+ ' + g.name))),
      h('div', { class: 'ns-tip' }, h('p', { class: 'ns-tip-title' }, 'How to group your availability sheets'),
        h('ul', {},
          h('li', {}, 'Put competition that play on the same day or time together.'),
          h('li', {}, 'For example: Saturday morning junior in one group, Saturday afternoon senior in another, Sunday competition in another, and a weeknight competition in its own.')))];
  };
  const stepDates = () => {
    const rows = named();
    const cur = rows[Math.min(st.at, rows.length - 1)];
    return [
      h('div', {}, h('p', { class: 'ns-label-big' }, 'Dates'), h('p', { class: 'muted small ns-sub' }, 'Tap the dates each group plays. Every group needs at least one date.')),
      h('div', { class: 'rep-pills', role: 'group', 'aria-label': 'Group' }, rows.map((r, i) => h('button', { type: 'button', class: 'rep-pill' + (r === cur ? ' on' : ''), 'aria-pressed': String(r === cur),
        onclick: () => { st.at = i; draw(); } }, tidy(r.name), r.dates.size ? h('span', { class: 'rep-pill-n' }, String(r.dates.size)) : h('span', { class: 'ns-need' }, 'No dates yet')))),
      calendar(cal, { sel: cur.dates, today, toggle: d => { if (cur.dates.has(d)) cur.dates.delete(d); else cur.dates.add(d); draw(); }, redraw: draw })];
  };
  const stepOpen = () => {
    const rows = named();
    const range = r => { const ds = [...r.dates].sort(); const f = d => fmtDay(d).replace(/^\w+,? /, ''); return ds.length > 1 ? `${f(ds[0])} to ${f(ds[ds.length - 1])}` : f(ds[0]); };
    return [
      h('p', { class: 'ns-sum' }, h('span', { class: 'muted' }, 'Season'), h('strong', {}, seasonName())),
      h('div', {}, h('p', { class: 'ns-label-big' }, 'Open for availability'),
        h('p', { class: 'muted small ns-sub' }, 'Open groups show on My availability straight away, and members are notified. Untick a group to set it up now and open it later.')),
      h('div', { class: 'ns-rows' }, rows.map(r => h('div', { class: 'ns-open-row' },
        h('div', {}, h('strong', {}, tidy(r.name)), h('p', { class: 'muted small' }, `${r.dates.size} date${r.dates.size === 1 ? '' : 's'} · ${range(r)}`)),
        h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: r.open, 'aria-label': `${tidy(r.name)} open for availability`, onchange: e => { r.open = e.target.checked; draw(); } }), ' Open for availability')))),
      anyOpen()
        ? h('p', { class: 'muted small' }, 'You can change this any time in Settings › Availability Sheet.')
        : h('p', { class: 'notice ns-warn' }, 'No groups are open, so nobody is notified. When you open a group later in Settings › Availability Sheet, you can notify members then.')];
  };

  backBtn.onclick = () => { if (!st.step) { p.close(); return; } st.step--; draw(); };
  const save = busy(nextBtn, async () => {
    const name = seasonName();
    const rows = named();
    const at = new Date().toISOString();
    // A group with the name of one the association already has keeps its key: its grades and past rounds stay with it.
    const byName = new Map(oldGroups.map(g => [tidy(g.name || '').toLowerCase(), g]));
    const used = new Set(oldGroups.map(g => g.key));
    const chosen = rows.map(r => {
      const old = byName.get(tidy(r.name).toLowerCase());
      let key = old && old.key;
      if (!key) { key = groupKeyOf(r.name); let n = 2; while (used.has(key) || key === PLACEHOLDER) key = `${groupKeyOf(r.name)}-${n++}`; used.add(key); }
      return { row: r, group: { ...(old || {}), key, name: tidy(r.name), addedAt: (old && old.addedAt) || at, own: true }, isNew: !old };
    });
    for (const c of chosen) { if (c.row.open) delete c.group.closed; else c.group.closed = true; }
    // Groups not chosen this season stay, closed, so their grades and past rounds keep their names; Settings can remove them.
    const keep = oldGroups.filter(g => !chosen.some(c => c.group.key === g.key)).map(g => ({ ...g, closed: true }));
    if (store.saveOrg) { await store.saveOrg({ groups: [...chosen.map(c => c.group), ...keep], updatedAt: at }); applyOrg(store.org); }
    const added = Object.fromEntries(chosen.map(c => [c.group.key, [...c.row.dates].sort()]));
    const next = { id: ownSeasonId(name), name, manual: true, after: season ? (season.playhqId || season.id) : null, added, notices: [],
      calendar: mergeAdded([], added), schema: SCHEMA, updatedAt: at };
    next.firstSeen = stampDates(next.calendar);
    const open = chosen.filter(c => c.row.open);
    if (open.length) next.notices = [{ id: 'n' + Date.now().toString(36), at, groups: open.map(c => c.group.key), newGroups: open.filter(c => c.isNew).map(c => c.group.key) }];
    await changeSeason(store, now => {
      if ((now && now.id) !== (season && season.id)) throw new Error(`Someone else has started ${(now && now.name) || 'another season'} meanwhile, so this one was not saved. Close this and look at it first.`);
      return next;
    });
    p.close();
    const n = total();
    toast(`${name} saved. ${n} date${n === 1 ? '' : 's'} added.${open.length ? ' Members are notified.' : ''}`, 'ok');
    if (onSaved) await onSaved(next);
  });
  nextBtn.onclick = () => {
    if (nextBtn.disabled) return;
    if (st.step === 1) { st.rows = named(); st.at = 0; }
    if (st.step < 3) { st.step++; draw(); return; }
    save();
  };

  const p = popup('add-dates-pop ns-pop', 'Add dates', stepper, body,
    h('div', { class: 'add-dates-foot' }, status, h('span', { class: 'savebar-btns' }, backBtn, nextBtn)));
  draw();
  return p;
}

// A new PlayHQ competition whose games fall on the dates of more than one of the officer's own groups: which group its
// grades go in. (With one such group it joins it on its own.)
export function openGroupChoice({ store, choice, onSaved }) {
  const label = key => (COMPS.find(c => c.key === key) || {}).label || key;
  let pick = choice.options[0];
  const list = h('div', { class: 'conflict-list' });
  const draw = () => setChildren(list, [...choice.options, '__new'].map(k => h('label', { class: 'conflict-row choice-row' },
    h('span', {}, h('input', { type: 'radio', name: 'group-choice', checked: pick === k, onchange: () => { pick = k; } }), ' ',
      h('strong', {}, k === '__new' ? 'A new group' : label(k)), k === '__new' && h('span', { class: 'muted' }, ` named ${choice.comp}`)))));
  const saveBtn = h('button', { type: 'button', class: 'btn primary' }, 'Save');
  const p = popup('added-conflicts-pop', 'New PlayHQ competition',
    h('p', {}, h('strong', {}, choice.comp), h('span', { class: 'muted' }, ` · ${choice.grades.length} grade${choice.grades.length === 1 ? '' : 's'} (${choice.grades.join(', ')})`)),
    h('p', { class: 'muted small' }, 'Its game dates are in more than one of your groups, so the app can’t tell where it belongs. Which group do its grades go in?'),
    list,
    h('div', { class: 'add-dates-foot' }, h('span', {}), h('span', { class: 'savebar-btns' }, h('button', { type: 'button', class: 'btn', onclick: () => p.close() }, 'Later'), saveBtn)));
  saveBtn.onclick = busy(saveBtn, async () => {
    const org = store.org || {};
    const groups = [...(org.groups || [])];
    let key = pick;
    if (pick === '__new') {
      key = groupKeyOf(choice.comp); let n = 2;
      while (groups.some(g => g.key === key)) key = `${groupKeyOf(choice.comp)}-${n++}`;
      groups.push({ key, name: choice.comp, addedAt: new Date().toISOString() });
    }
    const gradeGroups = { ...(org.gradeGroups || {}) };
    for (const gr of choice.grades) gradeGroups[gr] = key;
    const groupChoices = (org.groupChoices || []).filter(x => x.comp !== choice.comp);
    await store.saveOrg({ groups, gradeGroups, groupChoices, updatedAt: new Date().toISOString() });
    applyOrg(store.org);
    await changeSeason(store, now => now && { ...now, updatedAt: UNFINISHED });   // its games move with it on the next fetch
    p.close();
    toast(`${choice.comp} is in ${key === pick ? label(key) : choice.comp}`);
    if (onSaved) await onSaved();
  });
  draw();
  return p;
}
