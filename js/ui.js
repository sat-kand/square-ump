// Tiny DOM helpers. Everything is built with textContent, never innerHTML,
// so team names or notes can never inject markup.

import { kindOf, plainError } from './errors.js';

// An error from not reaching the server (a request that got no answer, a dropped connection), as opposed to a real fault.
export const isNetworkError = e => kindOf(e) === 'network';

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  let deferredValue;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'value') deferredValue = v;           // set after <option>s exist
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'checked' || k === 'selected' || k === 'disabled' || k === 'open') el[k] = true;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = kid => {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(add);
    else el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  };
  kids.forEach(add);
  if (deferredValue !== undefined) el.value = deferredValue;
  return el;
}

// Replace a parent's children using the same rules as h() (arrays, null and false are fine).
export function setChildren(parent, ...kids) {
  const tmp = h('div', {}, ...kids);
  parent.replaceChildren(...tmp.childNodes);
}

// msg: words, or an error (shown in plain words: errors.js).
export function toast(msg, kind = 'ok') {
  if (msg instanceof Error) msg = plainError(msg);
  if (!msg) return;                                     // an error already handled (Reload after a clash): nothing to say
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: 'toast ' + kind }, msg);
  box.append(t);
  // In the top layer, so a message is never hidden behind an open window (like Add a Member); at the top of the screen then.
  const overModal = !!document.querySelector('dialog[open]');
  box.classList.toggle('over-modal', overModal);
  if (overModal) {
    // Only over an open window does it need the top layer; elsewhere a plain fixed box (Safari on iPhone stretched it to the full height).
    try { if (!box.hasAttribute('popover')) box.setAttribute('popover', 'manual'); if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); } catch { /* an older browser: the fixed box is enough */ }
  } else if (box.hasAttribute('popover')) { try { box.hidePopover(); } catch { /* not shown */ } box.removeAttribute('popover'); }
  setTimeout(() => { t.remove(); if (!box.children.length) try { box.hidePopover(); } catch { /* not shown */ } }, kind === 'err' || String(msg).length > 90 ? 8000 : 3500);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' }, text);
    document.body.append(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove(); return ok;
  }
}

// Writes a list taken out of the app in the change history (store.recordExport) beside the act, not before it: for what works without a connection,
// or what a browser allows only straight after the press (the clipboard, opening the mail program).
export const noteList = (store, ...a) => { Promise.resolve(store.recordExport(...a)).catch(e => console.warn('not recorded', e)); };

// One loading look everywhere: a small ring that only appears if loading takes a moment (no flash for quick pages).
export const spinner = (msg = 'Loading…') => h('div', { class: 'loading', role: 'status' }, h('span', { class: 'ring', 'aria-hidden': 'true' }), h('span', { class: 'sr-only' }, msg));

// Wrap an async click handler: disables the button, shows errors as toasts.
export function busy(btn, fn) {
  return async (...a) => {
    if (btn.disabled || btn.hasAttribute('aria-busy')) return;      // still at it, even if the page has enabled the button again meanwhile
    btn.disabled = true;
    btn.classList.add('is-busy');                          // a spinner on the button straight away, so the tap shows
    btn.setAttribute('aria-busy', 'true');
    try { await fn(...a); } catch (e) { console.error(e); toast(e, 'err'); } finally { if (btn.dataset.done !== '1') btn.disabled = false; btn.classList.remove('is-busy'); btn.removeAttribute('aria-busy'); }       // data-done: it did its job (a report sent), so it stays off
  };
}

export function nowLocal() { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
export function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function mapsLink(g) {
  if (g.lat != null && g.lng != null) return `https://www.google.com/maps?q=${g.lat},${g.lng}`;
  return g.ground ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(g.ground + ' ' + (g.address || ''))}` : null;
}

// A page with changes waiting for its Save button marks that bar data-unsaved (Settings). Leaving it asks first.
export const hasUnsaved = () => !!document.querySelector('main [data-unsaved]');
/** True to leave: the changes are then let go. */
export async function leaveUnsaved() {
  const ok = await ask('Your changes on this page are not saved.', { title: 'Leave without saving?', ok: 'Leave without saving', cancel: 'Keep editing', danger: true });
  if (ok) document.querySelectorAll('main [data-unsaved]').forEach(e => e.removeAttribute('data-unsaved'));
  return ok;
}

// Pages are real paths (/members, /join/bcdca). The server sends every path to index.html and this runs the screen.
export const routePath = () => location.pathname.replace(/\/+$/, '') || '/';
// Pages only an officer can open.
export const OFFICER_PATH = /^\/(allocate|availability|reports|members|member|settings|past|round|meetings|meeting)(\/|$)/;
// Pages that sit side by side (a round's tabs, a settings section, a profile and its edit form) share a parent. The app says
// which pages those are, so Back can skip over them.
let sameGroup = () => false;
export const setSameGroup = fn => { sameGroup = fn; };
export function navigate(path, { replace = false } = {}) {
  if (hasUnsaved()) {                                    // asked first; staying leaves the page exactly as it was
    const stay = () => document.querySelectorAll('.nav-pending').forEach(e => e.classList.remove('nav-pending'));
    if (!replace && location.pathname + location.search === path) { stay(); return; }       // the tab already open: nothing to leave
    leaveUnsaved().then(ok => { if (ok) navigate(path, { replace }); else stay(); });
    return;
  }
  // inApp marks pages reached from inside the app, so the installed app's Back arrow knows it can go back.
  // idx numbers each history entry; anchor is the entry of the page this one belongs under (the page it was opened from, or
  // that page's own anchor when it only sits beside it). Back steps to the anchor when that is the screen above (app-shell.js).
  if (location.pathname + location.search !== path) {
    const cur = history.state || {}, idx = Number.isInteger(cur.idx) ? cur.idx : 0;
    const beside = sameGroup(location.pathname, path.split('?')[0]);
    const anchor = beside ? (Number.isInteger(cur.anchor) ? cur.anchor : null) : idx;
    const under = beside ? cur.under : location.pathname;          // the anchor's address
    history[replace ? 'replaceState' : 'pushState'](replace ? history.state : { inApp: true, from: location.pathname, idx: idx + 1, anchor, under }, '', path);     // from: the page it was opened from
  }
  window.dispatchEvent(new Event('route'));
}

// A name must have something in it: a space alone is not a name. Spread onto first and last name fields.
export const NAME_RULE = { pattern: '.*\\S.*', title: 'Please enter a name (a space alone is not a name)' };

// ----- required fields -----
// Every form checks the same way: pressing save marks everything that still needs an answer in red at once, takes the person to
// the first, and each field loses its red as soon as it is filled in. A field with something wrong (not just empty) says what.
const isBlank = el => el.type === 'checkbox' ? !el.checked : !String(el.value || '').trim();
const shows = el => !el.disabled && el.getClientRects().length > 0;
const unmark = el => { el.classList.remove('field-bad'); el.removeAttribute('aria-invalid'); if (el.nextElementSibling && el.nextElementSibling.matches('.field-why')) el.nextElementSibling.remove(); };
// list: [[field, what is wrong ('' when it is only empty)]]. True when there is nothing to fix.
export function markFields(list) {
  for (const [el, why] of list) {
    unmark(el);
    el.classList.add('field-bad'); el.setAttribute('aria-invalid', 'true');
    if (why) el.after(h('span', { class: 'field-why', role: 'alert' }, why));
  }
  if (!list.length) return true;
  if (list.some(([, why]) => !why)) toast('Fill in the fields marked in red.', 'err');
  const first = list[0][0];
  first.scrollIntoView({ block: 'center' }); first.focus({ preventScroll: true });
  return false;
}
// Everything showing in a form or pop-up that is required and empty, or not in the right form (an email, a link).
export const checkFields = root => markFields([...root.querySelectorAll('input, select, textarea')].filter(shows)
  .map(el => [el, el.required && isBlank(el) ? '' : el.validity.valid ? null : el.title || el.validationMessage]).filter(([, why]) => why !== null));
// A rule for what someone types about themselves. problem(value) says what is wrong, or ''. What was saved before is left
// as it is, so an old value never stops another change.
export function holdTo(input, problem, was = '') {
  const check = () => input.setCustomValidity(input.value === was ? '' : problem(input.value));
  input.addEventListener('input', check); input.addEventListener('change', check);
  check();
  return input;
}
// Takes the place of the browser's own message, which points at one field at a time. Called once, when the app starts.
export function watchFields() {
  let busyForm = null;
  document.addEventListener('invalid', e => {
    e.preventDefault();
    const form = e.target.form;
    if (!form || busyForm === form) return;                 // one event for each field: they are all marked together
    busyForm = form; setTimeout(() => { busyForm = null; checkFields(form); });   // after the last of them: a microtask would run between two
  }, true);
  document.addEventListener('submit', e => { if (!checkFields(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);      // a space alone is not an answer
  for (const type of ['input', 'change']) document.addEventListener(type, e => { const el = e.target; if (el.classList && el.classList.contains('field-bad') && !isBlank(el) && el.validity.valid) unmark(el); }, true);
}

// Accreditation provider: a drop-down of the usual ones, with "Other…" to type any other. (A typed list of
// suggestions does not show in an installed app on some phones, so this is a real drop-down.) The returned element
// has a .value like an input, so forms read and set it the same way.
export const PROVIDERS = ['Cricket NSW', 'Cricket Australia', 'NSW Cricket Umpires & Scorers Association'];
export function providerInput(value = '', attrs = {}) {
  const { required, ...rest } = attrs;
  const other = h('input', { type: 'text', 'aria-label': 'Other accreditation provider', autocomplete: 'off' });
  const sel = h('select', { 'aria-label': 'Accreditation provider', required: !!required },
    h('option', { value: '' }, required ? 'Choose…' : 'None'), PROVIDERS.map(p => h('option', { value: p }, p)), h('option', { value: '__other' }, 'Other…'));
  const wrap = h('div', { class: 'provider-pick', ...rest }, sel, other);
  const sync = () => { other.hidden = sel.value !== '__other'; other.required = !!required && sel.value === '__other'; };
  Object.defineProperty(wrap, 'value', {
    get: () => (sel.value === '__other' ? other.value : sel.value),
    set: v => { v = (v || '').trim(); if (!v || PROVIDERS.includes(v)) { sel.value = v; other.value = ''; } else { sel.value = '__other'; other.value = v; } sync(); },
  });
  sel.addEventListener('change', () => { sync(); if (!other.hidden) other.focus(); });
  wrap.value = value;
  return wrap;
}

// A confirmation. In the website: the browser's own. In the installed app: a sheet from the bottom, like a native one
// (iPhone action sheet, Android dialog): the question, a clear action button (red when it removes something) and Cancel.
export function ask(message, { ok = 'OK', cancel = 'Cancel', danger = false, title = '' } = {}) {
  // On the website: the app's own confirm box (the same look as every other pop-up), not the browser's.
  if (!document.documentElement.classList.contains('app')) return new Promise(resolve => {
    const [first, ...rest] = String(message).split('\n\n');
    const dlg = h('dialog', { class: 'modal su-confirm', role: 'alertdialog', 'aria-label': title || first });
    let answer = false;
    const okBtn = h('button', { type: 'button', class: 'btn ' + (danger ? 'su-danger' : 'primary') + ' su-confirm-ok', onclick: () => { answer = true; dlg.close(); } }, ok);
    dlg.append(
      h('div', { class: 'su-confirm-text' }, h('h2', {}, title || first), title ? h('p', {}, first) : null, ...rest.map(t => h('p', { class: 'muted' }, t))),
      h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, cancel), okBtn));
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(answer); });
    document.body.append(dlg); dlg.showModal(); okBtn.focus();
  });
  return new Promise(resolve => {
    const prev = document.activeElement;
    const done = v => { back.classList.remove('in'); setTimeout(() => { back.close(); back.remove(); }, 180); if (prev && prev.focus) try { prev.focus({ preventScroll: true }); } catch { /* gone */ } resolve(v); };
        const [first, ...rest] = String(message).split('\n\n');
    const okBtn = h('button', { type: 'button', class: 'ask-btn ask-ok' + (danger ? ' danger' : ''), onclick: () => done(true) }, ok);
    // A modal dialog of its own, so it is above any pop-up that asked (a plain box would be behind it, out of reach).
    const back = h('dialog', { class: 'ask-back', oncancel: e => { e.preventDefault(); done(false); }, onclick: e => { if (e.target === back) done(false); } },
      h('div', { class: 'ask-sheet', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title || first },
        h('div', { class: 'ask-text' }, title ? h('strong', {}, title) : null, h('p', {}, first), ...rest.map(t => h('p', { class: 'muted' }, t))),
        okBtn,
        h('button', { type: 'button', class: 'ask-btn ask-cancel', onclick: () => done(false) }, cancel)));
    document.body.append(back);
    back.showModal();
    requestAnimationFrame(() => { back.classList.add('in'); okBtn.focus({ preventScroll: true }); });
  });
}

// A dismissable pop-up (tap outside, ×, or Escape closes it).
export function popup(cls, label, ...body) {
  const dlg = h('dialog', { class: `modal rep-pop ${cls}`, 'aria-label': label });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.append(h('div', { class: 'rep-pop-head' }, h('h2', {}, label), h('button', { type: 'button', class: 'todo-x', 'aria-label': 'Close', onclick: close }, '×')),
    h('div', { class: 'rep-pop-body' }, ...body));
  dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
  return { dlg, close };
}

// Hand a spreadsheet to the browser as a download (the mark at the start tells Excel how the letters are stored).
export function downloadCsv(name, text) {
  const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' })), download: name });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// The Filter button used above lists: shows how many filters are on.
export function filterButton(nOn, onclick, label = 'Filter') {
  return h('button', { type: 'button', class: 'btn rep-filter-btn' + (nOn ? ' on' : ''), onclick }, label, nOn ? h('span', { class: 'rep-filter-n' }, String(nOn)) : null);
}

// One Filter pop-up for a list: groups of pills, each with its count; tick as many as you like (nothing ticked = everyone).
// groups() is asked again after every tick, so the counts follow the other choices. A group with single: true is a
// pick-one (e.g. a sort order). onChange redraws the list behind the pop-up as the person ticks.
export function filterPopup({ title = 'Filter', groups, onChange, onClear }) {
  const box = h('div', {});
  const fill = () => {
    const gs = groups().filter(g => g && g.items && g.items.length);
    const anyOn = gs.some(g => !g.single && g.items.some(i => i.on));
    setChildren(box,
      gs.map(g => [h('h3', { class: g.cls || null }, g.title),
        h('div', { class: 'rep-pills' + (g.cls ? ' ' + g.cls : '') }, g.items.map(i => h('button', { type: 'button', class: 'rep-pill' + (i.on ? ' on' : ''), 'aria-pressed': String(!!i.on),
          onclick: () => { i.toggle(); onChange(); fill(); } },
          i.on && h('span', { class: 'rep-pill-tick', 'aria-hidden': 'true' }, '✓'), i.label, i.n != null && h('span', { class: 'rep-pill-n' }, String(i.n)))))]),
      h('div', { class: 'rep-filter-foot' },
        h('button', { type: 'button', class: 'btn small', disabled: !anyOn, onclick: () => { onClear(); onChange(); fill(); } }, 'Clear all'),
        h('button', { type: 'button', class: 'btn small primary', onclick: () => pop.close() }, 'Done')));
  };
  fill();
  const pop = popup('rep-filter', title, box);
  return pop;
}

// The top of every page, as on Allocate and Availabilities: a small grey line (what the page belongs to,
// or a link back), the title, and on the right anything about the whole page (a button, when it was updated).
export function pageHead({ eyebrow, under, back, title, sub, actions, cls = '' } = {}) {
  const top = back ? h('a', { class: 'eyebrow page-back back-btn', href: back.href }, '← ', back.label)
    : eyebrow ? h('div', { class: 'eyebrow' }, eyebrow) : null;
  const acts = [].concat(actions || []).filter(Boolean);
  return h('div', { class: ('page-head ' + cls).trim() },
    h('div', { class: 'page-title' }, top,
      h('div', { class: 'title-line' }, h('h1', {}, title), sub ? h('span', { class: 'muted small' }, sub) : null),
      under ? h('div', { class: 'muted small page-under' }, under) : null),
    acts.length ? h('div', { class: 'page-actions' }, acts) : null);
}

// A page's photo banner (the design system's page header): the page's own cricket photograph across the whole slim
// banner, its subject on the right, washed light on the left under the title; a page's tabs sit along its foot. The
// photos are stored with the app (img/banners/<photo>-<width>.webp) in three sizes, and the banner has a set height, so
// nothing moves as one loads. Allocate's photo is 3:1; the rest are 8:1 with their subject in the right fifth. focus
// moves the crop where a phone shows only part of a photo.
const BANNER_SET = { 'cricket-club': { widths: [800, 1400, 2172], h: 1 / 3 } };
const BANNER_WIDE = { widths: [1000, 2000, 3000], h: 1 / 8 };
export function pageBanner({ title, sub, photo, tabs, focus } = {}) {
  const set = BANNER_SET[photo] || BANNER_WIDE, mid = set.widths[1];
  return h('div', { class: 'su-banner' + (tabs ? ' su-banner-tabs' : ''), style: focus ? `--su-banner-focus:${focus}` : null },
    photo && h('img', { src: `/img/banners/${photo}-${mid}.webp`, srcset: set.widths.map(w => `/img/banners/${photo}-${w}.webp ${w}w`).join(', '),
      // A wide photo on a phone is cropped from its full height, so it is drawn several banner-heights wide.
      sizes: set === BANNER_WIDE ? '(min-width: 1024px) calc(100vw - 248px), 960px' : '(min-width: 1024px) calc(100vw - 248px), 100vw',
      alt: '', width: mid, height: Math.round(mid * set.h), decoding: 'async', fetchpriority: 'high' }),
    h('div', { class: 'su-banner-text' }, h('h1', {}, title), sub && h('p', {}, sub)), tabs);
}

// A page without a photo: on a wide screen its title sits in a blue bar at the top, in place of the white bar (the account
// menu sits on it); on a phone the title is on the page as usual.
// Takes a title, or pageHead's options (a page with buttons keeps them under the bar).
// `center`: the title in the middle (an umpire's own pages).
export function titleBar(opts) {
  const o = typeof opts === 'string' ? { title: opts } : opts;
  const c = o.center ? ' title-center' : '';
  // A page with buttons (My Profile) keeps its title and buttons side by side on the page.
  const pc = o.actions ? '' : c;
  // `sub` (a round's dates, say) shows after the title, in the blue bar and, in the installed app, in its top bar.
  const bar = h('div', { class: 'su-bluebar' + c },
    h('div', { class: 'su-bluebar-title' }, h('h1', {}, o.title), o.sub ? h('span', { class: 'su-bluebar-sub' }, o.sub) : null));
  const head = pageHead({ ...o, cls: ((o.cls || '') + pc).trim() });
  if (o.sub) {
    head.querySelector('h1').dataset.bar = `${o.title} · ${o.sub}`;
    const sub = head.querySelector('.title-line > span');
    if (sub) sub.classList.add('sub-in-bar');
  }
  return [bar, head];
}

// A page redrawn (or a sibling tab shown) keeps the photo already on screen, so the banner does not reload or flash.
export function keepBannerPhoto(from, to) {
  const was = from && from.querySelector && from.querySelector('.su-banner > img'), now = to && to.querySelector && to.querySelector('.su-banner > img');
  if (was && now && was.getAttribute('src') === now.getAttribute('src') && was !== now) {
    was.replaceWith(was.cloneNode(true));            // a page kept for later (the installed app) still has its own photo
    now.replaceWith(was);
  }
}

// Nothing to show yet: the one empty state every page uses. A dashed card with a heading, a line or two, and (if there is
// something to do) a button. Heading in Title Case; the button is a normal primary button made by the page.
export function emptyState(title, text, action) {
  return h('section', { class: 'su-empty su-empty-stack' }, h('h2', {}, title), h('p', {}, text), action || null);
}

// A heading over a run of cards, as "This Week" on Allocate: the name, a grey note beside it, a line under.
export function sectionHead(title, note, cls = '') {
  return h('div', { class: ('section-head ' + cls).trim() }, h('h2', {}, title), note ? h('span', { class: 'muted' }, note) : null);
}
