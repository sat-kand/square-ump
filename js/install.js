// "Install app": Chrome, Edge and Samsung Internet on Android (and Chrome or Edge on a computer) can add the app in one tap.
// Safari on iPhone and iPad cannot be asked from a web page, so there the button shows the two taps it takes instead.
// The app is only ever installed from the main address (sites.js), so on an association's own address the menu item leads there.
// Nothing shows once the app is installed and opened from the home screen.
import { h } from './ui.js';
import { SITE, mainOrigin } from './sites.js';
import { watchWorker } from './telemetry.js';
import { isInstalled } from './device.js';

const ICON = '/img/brand/app-icon-192.png';
const NAME = 'Square Ump';

// A browser set to allow none (a private window, say) refuses: that is its owner's choice, not a fault. Only at the first try: where it worked before, it is one.
const blocked = e => !!e && e.name === 'SecurityError';

let deferred = window.__installPrompt || null;                  // it may have come before this file did (js/pre.js)
const listeners = new Set();
const changed = () => listeners.forEach(fn => { try { fn(); } catch { /* a removed banner */ } });
const HIDE_KEY = 'tu-install-hidden-until';

export { isInstalled };
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Phones and tablets only: on a computer the website is the way to use it.
export const isMobileDevice = () => isIOS() || /android|mobile/i.test(navigator.userAgent) || (matchMedia('(pointer: coarse)').matches && matchMedia('(max-width: 1100px)').matches);
const isAndroid = () => /android/i.test(navigator.userAgent);
export const canInstall = () => !SITE && !isInstalled() && isMobileDevice() && (!!deferred || isIOS() || (quiet && isAndroid() && !onPhone()));

// Android says it can be installed only while it is not. Some browsers never say, and Chrome can be late after an uninstall: after a
// few quiet seconds it is offered anyway, unless this phone is known to have the app.
const ON_PHONE_KEY = 'su-app-on-phone';
// Chrome on Android can also say whether this app is on the phone (manifest.webmanifest, related_applications).
const onPhone = yes => { try { if (yes === undefined) return !!localStorage.getItem(ON_PHONE_KEY); if (yes) localStorage.setItem(ON_PHONE_KEY, '1'); else localStorage.removeItem(ON_PHONE_KEY); } catch { /* private mode */ } return false; };
let quiet = false;
setTimeout(() => { quiet = true; if (!deferred) changed(); }, 4000);
if (deferred) onPhone(false);
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; onPhone(false); changed(); });
if (!deferred && navigator.getInstalledRelatedApps) navigator.getInstalledRelatedApps().then(a => { if (a.length && !deferred) { onPhone(true); changed(); } }, () => {});   // our own button instead of the browser's bar
window.addEventListener('appinstalled', () => { deferred = null; onPhone(true); showAgain(); changed(); });
// "Not now" is forgotten once the app has been installed, so the card comes back if it is uninstalled; and when they ask for it (?install=1).
function showAgain() { try { localStorage.removeItem(HIDE_KEY); } catch { /* private mode */ } }
const asked = new URLSearchParams(location.search).get('install') === '1';
if (asked) history.replaceState(history.state, '', location.pathname);
if (isInstalled()) onPhone(true);
if (asked || isInstalled()) showAgain();

// True once the check below has found a newer version being saved (the app then reloads itself onto it).
let checked = Promise.resolve(false);
export const newVersionComing = () => checked;

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const had = !!navigator.serviceWorker.controller, openedAt = Date.now();
  // Opened before (so it has a saved copy): look for a newer version at once, while the launch screen is still showing, so the
  // switch to it happens behind that screen. A first visit registers after the first screen is up, so it never slows it.
  // register() alone does not look for a newer copy of an app that is already registered (the browser does that later, on its own),
  // so ask now and wait for the answer; otherwise a new version turned up a few seconds after the launch screen had gone.
  if (had) checked = navigator.serviceWorker.register('/sw.js').then(async reg => { if (reg) watchWorker(reg); try { await reg.update(); } catch { /* offline: no newer copy to find */ } return !!(reg.installing || reg.waiting); }, () => { watchWorker(null); return false; });
  else {
    // After the page has loaded (boot.js loads the app, so the load event may well have gone by already).
    const reg = () => setTimeout(() => navigator.serviceWorker.register('/sw.js').then(r => r && watchWorker(r), e => blocked(e) || watchWorker(null)), 1500);
    if (document.readyState === 'complete') reg(); else addEventListener('load', reg);
  }
  // A newer version arrives while the app is still starting up: start again on it. Later on it waits for the next launch. The
  // installed app only restarts behind its launch screen, never once the person is looking at a page (all its code is loaded by then).
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const inApp = document.documentElement.classList.contains('app');
    if (had && Date.now() - openedAt < 20000 && (!inApp || document.getElementById('launch'))) location.reload();
  });
}

// Signing out removes the data kept for offline use, so the next person on this phone never sees it. Wait for it before
// leaving the page: a page that reloads first can stop it half done.
export async function clearOfflineData() {
  try { Object.keys(localStorage).filter(k => k.startsWith('tu-member-filters') || k === 'su-terms-ok').forEach(k => localStorage.removeItem(k)); } catch { /* nothing kept */ }
  try { navigator.serviceWorker && navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage('clear-data'); } catch { /* none */ }
  try { if ('caches' in window) await Promise.all((await caches.keys()).filter(k => k.startsWith('tu-data-')).map(k => caches.delete(k))); } catch { /* nothing kept */ }
}

// A session can end without the Sign out button (it expired, or the person signed out on another device or address), and
// the copy saved here must not outlive it. Run at start-up and whenever who is signed in changes. `stillStored`: the
// sign-in is kept but could not be renewed (no signal at a ground), so the offline copy stays.
export const savedFor = () => { try { return localStorage.getItem('tu-person') || ''; } catch { return ''; } };      // whose saved copy this is
export async function keepOfflineFor(user, stillStored = false) {
  const who = user ? user.email : '';
  if (!who && stillStored) return;
  let was = '';
  try { was = localStorage.getItem('tu-person') || ''; } catch { /* private mode */ }
  if (!who || (was && was !== who)) await clearOfflineData();
  try { if (who) localStorage.setItem('tu-person', who); else localStorage.removeItem('tu-person'); } catch { /* private mode */ }
}

export async function install() {
  if (SITE) { location.assign(`${mainOrigin()}/appointments?install=1`); return; }
  // Not ready yet: give the browser a moment. (It only allows its prompt within a few seconds of the tap.)
  if (!deferred && isAndroid()) await new Promise(done => { const t = setTimeout(end, 2500); function end() { clearTimeout(t); listeners.delete(end); done(); } listeners.add(end); });
  if (deferred) {
    const ev = deferred; deferred = null;
    try { await ev.prompt(); await ev.userChoice; } catch { /* the browser said no */ }
    changed();
    return;
  }
  steps(...(isIOS() ? IOS_STEPS() : ANDROID_STEPS()));
}

// Where the browser cannot be asked: the taps it takes.
const svg = s => { const t = document.createElement('template'); t.innerHTML = s; return t.content.firstChild; };
const IOS_STEPS = () => {
  const share = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return [[
    h('li', {}, 'Tap ', h('span', { class: 'ios-share' }, svg(share)), ' ', h('strong', {}, 'Share'), ' in Safari’s toolbar.'),
    h('li', {}, 'Scroll down and tap ', h('strong', {}, 'Add to Home Screen'), ', then ', h('strong', {}, 'Add'), '.')],
  'It then opens like an app, without the browser around it. Using Chrome on iPhone? The Share button is at the top right.'];
};
const ANDROID_STEPS = () => [[
  h('li', {}, 'Open your browser’s menu.'),
  h('li', {}, 'Tap ', h('strong', {}, 'Install app'), ' or ', h('strong', {}, 'Add to Home screen'), '.')],
'Menu says Open Square Ump? Then it is already on this phone.'];

function steps(list, note) {
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  const back = h('div', { class: 'install-sheet-back', onclick: e => { if (e.target === back) close(); } },
    h('div', { class: 'install-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'install-title' },
      h('h2', { id: 'install-title' }, 'Add Square Ump app'),
      h('ol', {}, ...list),
      h('p', { class: 'muted small' }, note),
      h('button', { type: 'button', class: 'btn primary', onclick: close }, 'Got it')));
  document.body.append(back);
  document.addEventListener('keydown', onKey);
  back.querySelector('button').focus();
}

// In the menu drawer, at the foot, while the app can be installed on this phone.
export function installDrawerItem(closeDrawer) {
  const dl = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14"/></svg>';
  const box = h('div', { class: 'drawer-install' },
    h('img', { src: ICON, alt: '', width: 40, height: 40 }),
    h('strong', {}, NAME),
    h('button', { type: 'button', class: 'su-btn su-btn-primary', onclick: () => { closeDrawer(); install(); } }, svg(dl), 'Install app'));
  let seen = false;
  const sync = () => { if (box.isConnected) seen = true; else if (seen) { listeners.delete(sync); return; } box.hidden = !canInstall(); };
  listeners.add(sync); sync();
  return box;
}

const cross = () => { const t = document.createElement('template'); t.innerHTML = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'; return t.content.firstChild; };

// What umpires see in a phone's browser: it slides up from the bottom like an app-store listing (icon, name,
// one big Install button).
// The cross ("Not now") hides it for a month.
export function installBanner() {
  const hidden = () => { try { return Number(localStorage.getItem(HIDE_KEY) || 0) > Date.now(); } catch { return false; } };
  const dismiss = () => { try { localStorage.setItem(HIDE_KEY, String(Date.now() + 30 * 864e5)); } catch { /* private mode */ } card.classList.remove('shown'); card.hidden = true; card.classList.remove('card'); };
  const label = () => 'Install app';
  const card = h('section', { class: 'install-card', 'aria-label': 'Install the app' },
    h('div', { class: 'install-head' },
      h('img', { class: 'install-icon', src: ICON, alt: '', width: 56, height: 56 }),
      h('div', { class: 'install-title' }, h('strong', {}, NAME)),
      h('button', { type: 'button', class: 'install-close', 'aria-label': 'Not now', title: 'Not now', onclick: dismiss }, cross())),
    h('button', { type: 'button', class: 'btn primary install-go', onclick: () => install() }, label()));
  let seen = false, ready = false, timer = 0;
  const sync = () => {
    if (card.isConnected) seen = true; else if (seen) { listeners.delete(sync); return; }
    // Never with the first paint: it waits until the page has settled, so nothing jumps.
    if (!ready) {
      card.hidden = true; card.classList.remove('card');
      if (!timer) timer = setTimeout(() => { ready = true; sync(); }, 1200);
      return;
    }
    const show = !hidden() && canInstall();
    card.hidden = !show;
    card.classList.toggle('card', show);          // only a card (and counted as one) while it shows
    card.querySelector('.install-go').textContent = label();
    if (show && !card.classList.contains('shown')) requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add('shown')));   // slides up
  };
  listeners.add(sync); sync();
  return card;
}
