// The installed app on a phone looks and behaves like a native app ("app mode"); the website is unchanged.
// - a bottom tab bar with icons, and a slim top bar: a back arrow on inner pages, the page title once the
//   page's own big title has scrolled away, and the account button;
// - menus open as sheets from the bottom; pages slide in; a skeleton while loading; pull down to refresh;
// - native touch: no grey tap flash, no double-tap zoom, no long-press link menu on the bars, no zoom on typing.
// App mode is on when the app is opened from the home screen on a phone-sized screen. To preview it in a
// browser, open any page with ?app=1 (and ?app=0 to switch the preview off again).
import { h, pageHead, sectionHead } from './ui.js';
import { orgTile, orgLabel } from './org-logo.js';

const PHONE = '(max-width: 640px)';
const STANDALONE = '(display-mode: standalone)';
const PREVIEW_KEY = 'tu-app-preview';

export function isAppMode() {
  let preview = false;
  try { preview = sessionStorage.getItem(PREVIEW_KEY) === '1'; } catch { /* private mode */ }
  const installed = matchMedia(STANDALONE).matches || navigator.standalone === true;
  return (installed || preview) && matchMedia(PHONE).matches;
}

// Installed (or previewed as installed) at any width: the installed app keeps its own menus, never the browser's drawer.
export function isInstalled() {
  let preview = false;
  try { preview = sessionStorage.getItem(PREVIEW_KEY) === '1'; } catch { /* private mode */ }
  return matchMedia(STANDALONE).matches || navigator.standalone === true || preview;
}

export function setupAppMode(onChange, onRefresh) {
  try {
    const q = new URLSearchParams(location.search).get('app');
    if (q === '1') sessionStorage.setItem(PREVIEW_KEY, '1');
    if (q === '0') sessionStorage.removeItem(PREVIEW_KEY);
  } catch { /* private mode */ }
  let was = null;
  const sync = () => {
    const on = isAppMode();
    document.documentElement.classList.toggle('app', on);
    document.documentElement.classList.toggle('installed', isInstalled());
    if (was !== null && on !== was) onChange();
    was = on;
  };
  sync();
  matchMedia(PHONE).addEventListener('change', sync);
  matchMedia(STANDALONE).addEventListener('change', sync);
  pullToRefresh(onRefresh);
}

const svg = paths => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`; return t.content.firstChild; };
export const ICONS = {
  allocate: () => svg('<path d="M9 4h6a1 1 0 0 1 1 1v1H8V5a1 1 0 0 1 1-1Z"/><path d="M16 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/><path d="m9 13 2 2 4-4"/>'),
  meetings: () => svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="12" cy="14" r="1.8"/><path d="M8.8 19c.5-1.6 1.7-2.5 3.2-2.5s2.7.9 3.2 2.5"/>'),
  availability: () => svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="m9.5 15 1.8 1.8 3.4-3.6"/>'),
  members: () => svg('<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="17" cy="9.5" r="2.5"/><path d="M15.8 14.6c2.3.2 4 1.8 4.6 4.9"/>'),
  feedback: () => svg('<path d="M4 5h16v11H10l-4 4v-4H4z"/><path d="M8 9h8M8 12.3h5"/>'),
  profile: () => svg('<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.8-3.8 3.7-6 7.5-6s6.7 2.2 7.5 6"/>'),
  more: () => svg('<circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none"/>'),
  back: () => svg('<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>'),
  history: () => svg('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4l2.8 1.8"/>'),
  settings: () => svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>'),
  swap: () => svg('<path d="M7 7h12l-3.5-3.5M17 17H5l3.5 3.5"/>'),
  signout: () => svg('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 16l-4-4 4-4M6 12h10"/>'),
  association: () => svg('<path d="M12 3 4 6.5V12c0 4.3 3.4 7.7 8 9 4.6-1.3 8-4.7 8-9V6.5Z"/><path d="m9 12 2 2 4-4"/>'),
  mail: () => svg('<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m4 7 8 6 8-6"/>'),
  player: () => svg('<circle cx="12" cy="7" r="3"/><path d="M6 21v-2a6 6 0 0 1 12 0v2"/><path d="M17.5 4.5 20 2"/>'),
  sheet: () => svg('<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  chevron: () => svg('<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>'),
  menu: () => svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  close: () => svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  stats: () => svg('<path d="M4 20h16"/><path d="M7 16v-5M12 16V7M17 16v-8"/>'),
  expand: () => svg('<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>'),
  info: () => svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r=".6" fill="currentColor"/>'),
  search: () => svg('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>'),
  fold: () => svg('<path d="m11.5 7-5 5 5 5M17.5 7l-5 5 5 5"/>'),
  arrow: () => svg('<path d="M5 12h13M13 6.5 18.5 12 13 17.5"/>'),
  notStarted: () => svg('<circle cx="12" cy="12" r="8.5"/><path d="m9 9 6 6M15 9l-6 6"/>'),
};

// The tabs: officers get Allocate, Availability, Members and More; umpires get Availability and Profile.
const TOP_ADMIN = { '/allocate': 1, '/allocate/past': 1, '/past': 1, '/availability': 1, '/reports': 1, '/members': 1, '/more': 1 };
const TOP_UMPIRE = { '/': 1, '/associations': 1, '/appointments': 1, '/my': 1, '/stats': 1, '/profile': 1 };
export const isTopPage = (path, isAdmin) => !!(isAdmin ? TOP_ADMIN : TOP_UMPIRE)[path];

// The screen one level up from this one: where Back goes, whatever was looked at before (another tab, another page).
export function parentOf(path, isAdmin) {
  const you = isAdmin ? '/more' : '/profile';
  if (/^\/member\//.test(path)) return '/members';
  if (/^\/round\//.test(path) || path === '/past') return '/allocate';   // a round's board, its Availability and its Report: back to Allocate
  if (/^\/settings\/match-reports\/preview\//.test(path)) return '/settings/match-reports';
  if (/^\/settings\/./.test(path)) return '/settings';
  if (/^\/meeting\//.test(path)) return path.endsWith('/sheet') ? path.replace(/\/sheet$/, '') : '/meetings';
  if (/^\/reports\//.test(path)) return '/reports';
  if (/^\/report\//.test(path)) return '/appointments';
  if (/^\/(feedback|terms|privacy)$/.test(path)) return you;
  if (/^\/(settings|meetings)$/.test(path) || (['/my', '/profile', '/appointments', '/stats'].includes(path) && isAdmin)) return '/more';
  if (/^\/(availability|reports|members|appointments)(\/|$)/.test(path)) return '/allocate';
  if (path === '/profile/edit') return '/profile';
  if (/^\/association\//.test(path)) return path.includes('/meeting/') ? path.replace(/\/meeting\/.*$/, '') : '/profile';
  if (/^\/(join\/|associations$)/.test(path)) return '/my';            // joining is started from My Availability
  return '/';
}
// Is this address the screen above? Past rounds are a tab of Allocate, so they count for a round opened from there.
export const isUp = (address, parent) => address === parent || (parent === '/allocate' && /^\/(allocate\/past|past)$/.test(address));

// Each tab remembers the page it was left on; tapping the tab you are already on goes back to its home.
const lastIn = new Map();
const tabsFor = isAdmin => isAdmin
  ? [['/allocate', /^\/(allocate|allocate\/past|past)$|^\/round\//], ['/availability', /^\/availability$/], ['/reports', /^\/reports(\/|$)/], ['/members', /^\/(members|member\/)/],
    ['/more', /^\/(more|settings|my|profile|association|appointments|report|stats)(\/|$)/]]
  : [['/appointments', /^\/(appointments$|report\/)/], ['/my', /^\/(my)?$/], ['/stats', /^\/stats$/], ['/profile', /^\/(profile|association\/)/]];
export function rememberTab(path, isAdmin) {
  const t = tabsFor(isAdmin).find(([, re]) => re.test(path));
  // A member's profile is never what the Members tab returns to (it may have been opened from Availability or a round): that tab opens on the list.
  if (t) { if (t[0] === '/members' && path !== '/members') lastIn.delete('/members'); else lastIn.set(t[0], path + location.search); }
}

// isNew: signed in but in no association yet. Their two pages: the associations to join, and their profile (with Sign out).
export function tabBar({ path, isAdmin, isNew = false, pending, newDates = 0, go, allowed = () => true }) {
  const tab = (href, label, icon, active, badge) => h('a', { href, class: 'tab' + (active ? ' on' : ''), 'aria-current': active ? 'page' : null,
      onclick: e => { e.preventDefault(); const on = e.currentTarget.classList.contains('on');     // read now: the bar is kept between pages
        if (on && location.pathname === href) scrollTo({ top: 0, behavior: 'smooth' }); else { e.currentTarget.classList.add('nav-pending'); go(on ? href : (lastIn.get(href) || href)); } } },
    h('span', { class: 'tab-icon' }, icon(), badge > 0 && h('span', { class: 'tab-badge', 'aria-label': `${badge} waiting` }, badge > 9 ? '9+' : badge)), h('span', { class: 'tab-label' }, label));
  const on = href => tabsFor(isAdmin).find(([h0]) => h0 === href)[1].test(path);
  const tabs = isNew
    ? [tab('/associations', 'Join', ICONS.members, !/^\/(profile|stats|report\/|terms|privacy)/.test(path)),
      tab('/profile', 'Profile', ICONS.profile, /^\/(profile|stats|report\/|association\/)/.test(path))]
    : isAdmin
    ? [tab('/allocate', 'Allocate', ICONS.allocate, on('/allocate')),
      tab('/availability', 'Availabilities', ICONS.availability, on('/availability')),
      tab('/reports', 'Reports', ICONS.sheet, on('/reports')),
      tab('/members', 'Members', ICONS.members, on('/members'), pending),
      tab('/more', 'More', ICONS.more, on('/more'))].filter(t => allowed(t.getAttribute('href')))     // only the pages this admin may use
    : [tab('/appointments', 'Appointments', ICONS.allocate, on('/appointments')),
      tab('/my', 'Availability', ICONS.availability, on('/my'), newDates),
      tab('/stats', 'Statistics', ICONS.stats, on('/stats')),
      tab('/profile', 'Profile', ICONS.profile, on('/profile'))];
  return h('nav', { id: 'tabbar', class: 'tabbar', 'aria-label': 'Main', 'data-sig': tabs.map(t => t.getAttribute('href')).join() + '|' + pending + '|' + newDates }, ...tabs);
}

export function backButton(path, go, isAdmin) {
  return h('button', { type: 'button', class: 'app-back', 'aria-label': 'Back', onclick: () => {
    // Back goes up one screen. If that screen is where this page was opened from, step back to it (it keeps its place);
    // otherwise (reached by way of another tab) put it in this page's place.
    const st = history.state, up = parentOf(path, isAdmin);
    if (st && st.inApp && Number.isInteger(st.anchor) && st.anchor < st.idx && isUp(st.under, up)) history.go(st.anchor - st.idx);
    else go(up, { replace: true });
  } }, ICONS.back());
}

// After a page is drawn (installed app on a phone): the landing page keeps the logo in the top bar and its own big title. Every other
// page puts its title in the top bar instead (a page that names itself with data-bar, a section's name, a member's or a round's name)
// and loses the big one; whatever sits beside the title on the page (a season, a count) and its buttons stay.
let barTitle = '';
// The top bar is drawn again now and then (a name or a count changed) without the page being drawn again: it keeps its title.
export const restoreTitle = header => { const t = header.querySelector('.app-title'); if (t) t.textContent = barTitle; };
let watching = null, lastLanding = false;
export function afterRender(main, header, landing) {
  lastLanding = landing;
  // A page that draws itself again in place (Statistics once its numbers are in) brings a new big title: it goes to the bar too, before it is painted.
  if (!watching) watching = new MutationObserver(list => {
    if (list.some(m => [...m.addedNodes].some(n => n.nodeType === 1 && (n.matches('h1') || n.querySelector('h1'))))) place(main, header, lastLanding);
  }).observe(main, { childList: true, subtree: true }) || true;
  place(main, header, landing);
}
// Pages that open with a photo banner: on desktop the account menu sits on the banner instead of in a white bar.
// Known from the address too, so the first paint of such a page (its loading spinner) already has the right layout.
export const BANNER_PATH = /^\/(allocate(\/past)?|past|availability|reports|members|appointments|settings(\/[a-z-]+)?|round\/[^/]+(\/(availability|report))?)$/;
function place(main, header, landing) {
  document.documentElement.classList.toggle('has-banner', !!main.querySelector('.su-banner, .su-bluebar'));
  const t = header.querySelector('.app-title');
  main.querySelectorAll('.in-bar, .bar-only').forEach(e => e.classList.remove('in-bar', 'bar-only'));     // pages are kept and shown again: work it out afresh
  const on = document.documentElement.classList.contains('app');
  const h1 = on ? [...main.querySelectorAll('h1')].find(x => x.offsetParent !== null) : null;
  const text = h1 ? (h1.dataset.bar || h1.textContent).trim() : '';
  barTitle = text;
  if (t) t.textContent = text;
  header.classList.toggle('titled', !!text && !landing);
  if (!text || landing || h1.classList.contains('keep-h1')) return;
  h1.classList.add('in-bar');
  const head = h1.closest('.page-head');
  if (head && ![...head.querySelectorAll('.page-actions, .page-under, .eyebrow, .title-line > :not(h1)')].some(el => el.offsetParent !== null && (el.textContent.trim() || el.querySelector('input, select, button')))) head.classList.add('bar-only');
}

// Pull down at the top of a page to refresh it (an installed app on iPhone has no browser refresh).
function pullToRefresh(onRefresh) {
  let y0 = null, dy = 0, ind = null, busy = false;
  const reset = () => { y0 = null; dy = 0; if (ind) { ind.style.transform = ''; ind.classList.remove('ready', 'pulling'); } };
  addEventListener('touchstart', e => {
    if (busy || !document.documentElement.classList.contains('app') || scrollY > 0 || e.touches.length !== 1) return;
    if (e.target.closest('input, textarea, select, .tabbar, details[open], .install-sheet, .col-pop, dialog')) return;
    y0 = e.touches[0].clientY;
    if (!ind) { ind = h('div', { class: 'ptr', 'aria-hidden': 'true' }, h('span', { class: 'ptr-ring' })); document.body.append(ind); }
    const bar = document.getElementById('top'); if (bar) ind.style.top = bar.getBoundingClientRect().bottom + 'px';    // comes out from under the top bar
  }, { passive: true });
  addEventListener('touchmove', e => {
    if (y0 === null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    if (scrollY > 0) { reset(); return; }
    const pull = Math.min(dy * 0.5, 80);
    ind.style.transform = `translate(-50%, ${pull}px) rotate(${pull * 4}deg)`;
    ind.classList.toggle('ready', pull >= 60);
    ind.classList.toggle('pulling', pull > 6);      // hidden until they actually pull
  }, { passive: true });
  addEventListener('touchend', () => {
    if (y0 === null) return;
    const go = Math.min(dy * 0.5, 80) >= 60;
    if (!go) { reset(); return; }
    // Refresh in place: the one spinner stays until the page has its new data, then goes (no reload, no second spinner).
    busy = true; y0 = null;
    ind.classList.add('spinning', 'pulling'); ind.style.transform = 'translate(-50%, 56px)';
    Promise.resolve().then(() => (onRefresh ? onRefresh() : location.reload())).catch(() => {})
      .finally(() => { ind.classList.remove('spinning'); reset(); busy = false; });
  });
}

// The officer's More tab: a native list of everything else, in groups, each row with an icon and a chevron.
export function viewMore({ S, org, report, others, switchTo, signOut, install, allowed = () => true }) {
  const row = (icon, label, opts = {}) => {
    const inner = [opts.org ? orgTile(opts.org, 32) : h('span', { class: `list-icon ${opts.tint || 'green'}` }, icon()), h('span', { class: 'list-label' }, label, opts.sub && h('span', { class: 'list-sub' }, opts.sub)),
      opts.badge > 0 && h('span', { class: 'list-badge' }, opts.badge), !opts.danger && h('span', { class: 'list-chev' }, ICONS.chevron())];
    return h('li', {}, opts.href ? h('a', { class: 'list-row', href: opts.href }, inner)
      : h('button', { type: 'button', class: 'list-row' + (opts.danger ? ' danger' : ''), onclick: opts.onclick }, inner));
  };
  const group = (title, rows) => rows.filter(Boolean).length ? h('section', { class: 'list-group' }, title && h('h2', { class: 'list-title' }, title), h('ul', { class: 'list' }, rows.filter(Boolean))) : null;
  const name = (S.umpire && S.umpire.name) || S.user.email;
  return h('div', { class: 'more-page' },
    pageHead({ title: 'More' }),
    h('div', { class: 'more-who' }, orgTile(org, 48),
      h('div', {}, h('strong', {}, (org && org.name) || ''), h('span', { class: 'list-sub' }, `${name} · Officer`))),
    group('Association', [allowed('/meetings') && row(ICONS.meetings, 'Meetings', { href: '/meetings' }), allowed('/settings') && row(ICONS.settings, 'Settings', { href: '/settings', tint: 'grey' })]),
    group('You', [row(ICONS.allocate, 'My appointments', { href: '/appointments', tint: 'blue' }), row(ICONS.availability, 'My availability', { href: '/my', tint: 'blue' }), row(ICONS.stats, 'My statistics', { href: '/stats', tint: 'blue' }), row(ICONS.profile, 'My profile', { href: '/profile', tint: 'blue', sub: S.user.email })]),
    others.length > 0 && group('Switch association', others.map(o => row(null, o.name, { org: o, onclick: () => switchTo(o.id) }))),
    group('Help', [row(ICONS.feedback, 'Report a bug or suggestion', { onclick: report }), S.owner && row(ICONS.sheet, 'Feedback', { href: '/feedback', tint: 'blue', badge: S.owner.waiting })]),
    group('', [install && row(ICONS.allocate, 'Install App', { onclick: install }), row(ICONS.signout, 'Sign out', { tint: 'red', danger: true, onclick: signOut })]),
    group('About', [row(ICONS.history, 'Terms of use', { href: '/terms', tint: 'grey' }), row(ICONS.profile, 'Privacy policy', { href: '/privacy', tint: 'grey' })]));
}

// Umpires in the app: their account (sign out) sits at the foot of the Profile tab, as in most apps, so there is
// no second profile button in the top bar.
export function accountList({ email, report, owner, signOut, switchTo = [] }) {
  return h('section', { class: 'list-group app-account' }, h('h2', { class: 'list-title' }, 'Account'),
    h('ul', { class: 'list' },
      h('li', {}, h('div', { class: 'list-row static' }, h('span', { class: 'list-icon blue' }, ICONS.profile()), h('span', { class: 'list-label' }, 'Signed in as', h('span', { class: 'list-sub' }, email)))),
      ...switchTo.map(o => h('li', {}, h('button', { type: 'button', class: 'list-row', onclick: o.onclick }, orgTile(o.org, 32), h('span', { class: 'list-label' }, 'Switch to ' + o.org.name)))),
      h('li', {}, h('button', { type: 'button', class: 'list-row', onclick: report }, h('span', { class: 'list-icon green' }, ICONS.feedback()), h('span', { class: 'list-label' }, 'Report a bug or suggestion'))),
      owner && h('li', {}, h('a', { class: 'list-row', href: '/feedback' }, h('span', { class: 'list-icon blue' }, ICONS.sheet()), h('span', { class: 'list-label' }, 'Feedback'), owner.waiting > 0 && h('span', { class: 'list-badge' }, String(owner.waiting)))),
      h('li', {}, h('button', { type: 'button', class: 'list-row danger', onclick: signOut }, h('span', { class: 'list-icon red' }, ICONS.signout()), h('span', { class: 'list-label' }, 'Sign out')))),
    h('p', { class: 'app-legal' }, h('a', { href: '/terms' }, 'Terms of use'), ' · ', h('a', { href: '/privacy' }, 'Privacy policy')));
}

// In a browser (not the installed app), the page links live in a drawer that slides in from the left, opened by the
// hamburger at the top left. groups: [{ head?, org?, items: [{ href?, label, icon, badge?, onclick? }] }]. The current page is tinted.
export function navDrawer({ path, groups, go, foot }) {
  const isOn = href => href && (href === '/allocate' ? /^\/allocate$|^\/round\//.test(path) : path === href || path.startsWith(href + '/'));
  const waiting = groups.filter(Boolean).flatMap(g => g.items).reduce((n, it) => n + (it.badge || 0), 0);   // e.g. join requests, shown on the button too
  const close = () => { dlg.classList.remove('shown'); setTimeout(() => { if (dlg.open) dlg.close(); dlg.remove(); }, 180); };
  const row = it => {
    const on = isOn(it.href);
    const inner = [h('span', { class: 'drawer-icon' }, it.icon()), h('span', { class: 'drawer-label' }, it.label),
      it.badge > 0 && h('span', { class: 'badge', 'aria-label': `${it.badge} waiting` }, it.badge)];
    return it.href
      ? h('a', { href: it.href, class: 'drawer-item' + (on ? ' on' : ''), 'aria-current': on ? 'page' : null,
          onclick: e => { e.preventDefault(); close(); if (!on || location.pathname !== it.href) go(it.href); } }, ...inner)
      : h('button', { type: 'button', class: 'drawer-item', onclick: () => { close(); it.onclick(); } }, ...inner);
  };
  const dlg = h('dialog', { class: 'nav-drawer', 'aria-label': 'Menu' },
    h('div', { class: 'drawer-top' }, h('button', { type: 'button', class: 'drawer-close', 'aria-label': 'Close menu', onclick: close }, ICONS.close())),
    h('nav', { class: 'drawer-body', 'aria-label': 'Main' }, groups.filter(g => g && g.items.length).map((g, i) => h('div', { class: 'drawer-group' },
      i > 0 && h('hr', { class: 'drawer-rule' }), g.head && h('div', { class: 'drawer-head' + (g.top ? ' drawer-org' : '') }, g.org ? orgLabel(g.org, 36) : g.head), g.items.map(row)))),
    foot && foot(close),
    h('p', { class: 'drawer-legal', onclick: e => { if (e.target.closest('a')) close(); } }, h('a', { href: '/terms' }, 'Terms of use'), ' · ', h('a', { href: '/privacy' }, 'Privacy policy')));
  dlg.addEventListener('click', e => { if (e.target === dlg) close(); });            // a tap on the dimmed page closes it
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });              // Escape
  const shown = waiting > 9 ? '9+' : String(waiting);
  const btn = h('button', { type: 'button', class: 'hamburger', 'aria-label': waiting > 0 ? `Open menu, ${shown} waiting` : 'Open menu', 'aria-haspopup': 'dialog',
    onclick: () => { for (const d of document.querySelectorAll('dialog.nav-drawer')) if (d !== dlg) d.remove(); if (!dlg.isConnected) document.body.append(dlg); dlg.showModal(); requestAnimationFrame(() => dlg.classList.add('shown')); } }, ICONS.menu(),
    waiting > 0 && h('span', { class: 'hamburger-badge', 'aria-hidden': 'true' }, shown));      // read out in the button's name
  return btn;
}
