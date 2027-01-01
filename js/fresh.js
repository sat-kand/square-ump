// Lists other people add to while an admin has the app open (match reports, join requests, pull-outs): one rule for all of them.
// The page shows what is in memory at once. Each time it is opened or come back to, and what it shows was last read from the database
// FRESH_MS ago or more, it is read again behind the scenes and drawn again only if it changed. Nothing is read on a timer.
// How old it is counts from the last read that worked, for that association, person and list (fetchedAt, js/store-supabase.js): pointing at a
// link, showing a kept page or a read that failed never makes it look newer.

import { h } from './ui.js';

export const FRESH_MS = 20000;
const checks = new WeakMap();
/** The page calls this for the view it returns; the app calls entered() each time that view is shown. */
export const freshOnEntry = (view, check) => { checks.set(view, check); return view; };
export const entered = view => { const c = view && checks.get(view); return c ? c.enter() : Promise.resolve(); };

let bar = null;
export function hideFreshBar() { if (bar) { bar.remove(); bar = null; } }
function showBar(text, label, go) {
  hideFreshBar();
  bar = h('div', { class: 'refresh-bar', role: 'status' }, h('span', {}, text),
    h('button', { type: 'button', class: 'refresh-go', onclick: () => { hideFreshBar(); go(); } }, label),
    h('button', { type: 'button', class: 'refresh-x', 'aria-label': 'Dismiss', onclick: hideFreshBar }, '\u00d7'));
  document.body.append(bar);
}
const clock = at => new Date(at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
// Something started on the page that a redraw would lose: a chosen file, or words typed in a box. (Searches are kept by the page itself.)
const working = root => [...root.querySelectorAll('input[type=file]')].some(i => i.files && i.files.length)
  || [...root.querySelectorAll('textarea, input[type=text], input:not([type])')].some(i => i.value && i.value !== i.defaultValue);

// Drawn again in place: where they had scrolled to, and the button or row they were on, stay.
const nameOf = el => el.dataset.k || el.getAttribute('aria-label') || `${el.tagName} ${el.textContent}`;
async function inPlace(root, draw) {
  const el = root.contains(document.activeElement) ? document.activeElement : null, name = el && nameOf(el), y = scrollY;
  await draw();
  if (el && !el.isConnected) { const same = [...root.querySelectorAll(el.tagName)].find(x => nameOf(x) === name); if (same) same.focus({ preventScroll: true }); }
  if (scrollY !== y) scrollTo(0, y);
}

/**
 * root: the page. reads(): what to ask, [[name of the store's read, ...its arguments]]. sign(answers): a short text of what those answers
 * show; seen(): the same for what is drawn now. update(answers): draws them. age(): when what is in memory was read, if not the oldest of reads().
 * Returns { enter, refresh }: refresh asks whatever the age.
 */
export function keepFresh({ root, store, reads, sign, seen, update, age = null, now = Date.now }) {
  if (!store.refetch) return { enter: async () => {}, refresh: async () => {} };      // the demo: what is in this browser is all there is
  const readAt = age || (() => Math.min(...reads().map(r => store.fetchedAt(...r))));
  let under = null, shownAt = readAt();
  const show = async answers => {
    if (!root.isConnected) return;                         // they have gone to another page: it is drawn when they come back
    const at = readAt(), draw = async () => { await inPlace(root, () => update(answers)); shownAt = at; };
    if (sign(answers) === seen()) { shownAt = at; return; }
    if (working(root)) showBar('This list has changed.', 'Show', draw); else await draw();
  };
  const check = async () => {
    const list = reads();
    let answers;
    try { answers = await Promise.all(list.map(r => store.refetch(...r))); }
    catch (e) {
      console.warn('not checked for changes', e);
      if (root.isConnected) showBar(`This list is as it was at ${clock(readAt() || now())}. Newer changes could not be loaded.`, 'Try again', refresh);
      return;
    }
    hideFreshBar();
    await show(answers);
  };
  // One at a time: coming back while a check is under way waits for that one.
  const refresh = () => (under ||= check().catch(e => console.error(e)).finally(() => { under = null; }));
  const enter = async () => {
    if (now() - readAt() >= FRESH_MS) return refresh();
    if (readAt() > shownAt) await show(await Promise.all(reads().map(([name, ...args]) => store[name](...args))));      // read since, while they were on another page
  };
  return { enter, refresh };
}
