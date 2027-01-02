import { viewLegal, viewGate, termsState, termsAgain, noteAgreed, useLegal, legalNext, announceLegal } from './legal.js';
import { plainError } from './errors.js';
import { telemetry, watchFaults } from './telemetry.js';
import { canOpen, adminHome, isFullAdmin } from './perms.js';
const LEGAL_PATH = /^\/(terms|privacy)$/;
// Their own title and description, or search engines take one for a copy of the other.
const LEGAL_PAGES = {
  '/terms': ['Terms of use | Square Ump', 'The terms for using Square Ump, the umpire allocation app for cricket associations.'],
  '/privacy': ['Privacy policy | Square Ump', 'What Square Ump collects about you, who can see it and how to ask for a copy or have it deleted.'],
};
const ABOUT = document.querySelector('meta[name=description]')?.content;
import { registerServiceWorker, newVersionComing, installDrawerItem, clearOfflineData, canInstall, install as installApp, keepOfflineFor, savedFor } from './install.js';
import { applyOrg } from './org-setup.js';
import { setupAppMode, isAppMode, tabBar, backButton, afterRender, restoreTitle, isTopPage, rememberTab, parentOf, isUp, viewMore, accountList, navDrawer, ICONS, isInstalled, BANNER_PATH } from './app-shell.js';
import { viewMember, viewMyProfile, viewPersonProfile } from './views-member.js';
import { CONFIG, DEMO_ORG } from './config.js';
import { logo } from './brand.js';
import { orgTile, orgLabel } from './org-logo.js';
import { serverThere } from './device.js';
import { h, setChildren, spinner, toast, navigate, setSameGroup, routePath, ask, isNetworkError, OFFICER_PATH, todayLocal, keepBannerPhoto, watchFields, hasUnsaved, leaveUnsaved } from './ui.js';
import { createDemoStore } from './store-demo.js';
import { seedDemo } from './demo-seed.js';
import { viewLogin, viewProfile, viewMy, viewAppointments } from './views-umpire.js';
import { viewMeetings, viewMeeting, viewMeetingSheet, viewCheckIn } from './views-meetings.js';
import { viewStats, warmStats } from './views-stats.js';
import { viewFeedback, openFeedback } from './views-feedback.js';
import { viewOrgSettings } from './views-org.js';
import { viewAssociations, viewJoin } from './views-join.js';
import { SITE, mainOrigin, siteOrigin } from './sites.js';
import { viewSite } from './views-site.js';
import { viewAssociation, viewPastMeeting } from './views-association.js';
import { membershipOf, hasLapsed, startingOrg, fmtWhen } from './logic.js';
import { newDatesAcross, totalOf, unviewed, markViewed } from './notify.js';
import { entered, hideFreshBar } from './fresh.js';
import { viewReports, viewReportPreview, viewUmpireReport, warmReports } from './views-reports.js';
import { viewAdminHome, viewPastAllocations, viewBoard, viewAvailabilityOverview, viewSeasonAvailability, viewReport, viewUmpires } from './views-admin.js';

const S = { store: null, user: null, org: null, isAdmin: false, umpire: null };      // unknown: why who they are here could not be read; until it is, no page says what they are not
const ORG_KEY = 'pdca-org';            // the association this browser last used
const PICK_KEY = 'pdca-org-picked';   // the one they chose themselves (an automatic choice is not remembered over an association they officiate)
const VISIT_KEY = 'su-org-visit';     // the one open in this run of the app: it holds through a reload, not into the next launch (see startingOrg)
const visiting = () => { try { return sessionStorage.getItem(VISIT_KEY); } catch (e) { return null; } };
const visit = id => { try { sessionStorage.setItem(VISIT_KEY, id); } catch (e) { /* private mode */ } };
const pickedOrg = () => { try { const id = localStorage.getItem(ORG_KEY); return id && localStorage.getItem(PICK_KEY) === id ? id : null; } catch (e) { return null; } };
// Links shared before pages had real paths (/#/join/bcdca) still work.
if (/^#\/(?![/\\])./.test(location.hash)) history.replaceState(null, '', location.hash.slice(1));
const CHECKIN_KEY = 'su-checkin-next';  // a meeting check-in opened before signing in
const NEXT_KEY = 'pdca-join-next';      // an association's join link opened before signing in: where to go once they have
const main = document.getElementById('app');
// An association's own address (sites.js). The app is only ever installed from the main one.
const AFTER_KEY = 'su-site-after';      // where they were going on it when they signed in: Google brings them back to /
if (SITE) document.querySelectorAll('link[rel=manifest], meta[name$=mobile-web-app-capable]').forEach(e => e.remove());
let siteAsked = null;
const siteOrg = () => (siteAsked ||= S.store.getSite(SITE).catch(e => { siteAsked = null; throw e; }));
const leaveTo = path => { restarting = true; location.replace(mainOrigin() + path + (S.siteId ? `?org=${encodeURIComponent(S.siteId)}` : '')); };
// Sent on from an association's address: that association comes first here.
{ const q = new URLSearchParams(location.search), id = !SITE && q.get('org');
  if (id) { try { localStorage.setItem(ORG_KEY, id); localStorage.setItem(PICK_KEY, id); } catch { /* private mode */ } visit(id); history.replaceState(history.state, '', location.pathname); } }
if (BANNER_PATH.test(location.pathname)) document.documentElement.classList.add('has-banner');
const header = document.getElementById('top');
// Dev and staging builds carry data-env (scripts/build.mjs): a DEV or STAGING label in the top bar, so a developer always
// knows which site this is. Production has none, so nothing is added there.
const ENV = document.documentElement.dataset.env || '';
const envTag = (cls = '') => ENV && h('span', { class: `env-tag env-${ENV} ${cls}`.trim(), title: ENV === 'dev' ? 'Dev site: work in progress, staging data' : 'Staging site: for testing, staging data' }, ENV.toUpperCase());
let renderId = 0;

const go = (path, opts) => navigate(path, opts);

async function loadUser(user) {
  S.user = user; S.landing = undefined; S.isAdmin = false; S.umpire = null; S.org = null; S.myOrgs = []; S.officerIn = []; S.pending = 0; S.owner = null; S.siteId = ''; S.siteStanding = null; S.unknown = null;
  const lost = e => { S.unknown ||= e; };
  await S.store.useOrg(null);
  if (!user) { telemetry.person(''); return; }
  if (S.store.startContext) await S.store.startContext(user.email);          // everything about who they are, in one request (the store drops it again afterwards)
  telemetry.person(user.email, S.store.telemetrySwitches && S.store.telemetrySwitches());
  S.owner = S.store.getOwner ? S.store.getOwner() : null;                    // the platform owner: { waiting: new reports }
  try {
    // Someone is only ever "in" an association they have asked to join (or are an officer of): a link or a
    // remembered choice for any other one means nothing until they have joined it.
    // The two reads that need only the email go out together, not one after the other.
    const standingsP = (S.store.listStandings ? S.store.listStandings(user.email) : Promise.resolve(null)).catch(e => { lost(e); return null; });
    S.myOrgs = await S.store.listMyOrgs(user.email);             // every association they are an officer or member of (or waiting to join): the switcher
    const found = await standingsP, standings = found || [];
    if (found) S.myOrgs = S.myOrgs.filter(o => found.some(st => st.orgId === o.id));       // not one whose list they have dropped off
    const mine = S.myOrgs.map(o => o.id);
    S.officerIn = standings.filter(st => st.officer).map(st => st.orgId);
    if (SITE) {
      // An association's own address: its admins work here on that association. Anyone else only joins here (see siteStep).
      const own = S.myOrgs.find(o => o.site === SITE) || await siteOrg();
      S.siteId = own ? own.id : '';
      S.siteStanding = standings.find(st => st.orgId === S.siteId) || null;
      if (!S.siteStanding || !S.siteStanding.officer) return;
    }
    // Nobody has to pick one: My page shows them all. Open one they officiate first (by name), else the first by name, until they choose another.
    S.myOrgs.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const picked = pickedOrg(), first = visiting() || picked;
    if (!S.officerIn.length) S.myOrgs.sort((a, b) => (b.id === first) - (a.id === first));       // an umpire sent on from an association's address: that one first
    let id = SITE ? (mine.includes(S.siteId) ? S.siteId : null) : startingOrg({ visit: visiting(), picked, orgs: S.myOrgs, officerIn: S.officerIn });
    if (SITE && !id) { const o = S.myOrgs.find(x => S.officerIn.includes(x.id)) || S.myOrgs[0]; id = o ? o.id : null; }
    // An umpire's page is built around an association they are a member of, never one they are still waiting to
    // join (the others, waiting ones included, show on the same page below it).
    const memberOf = standings.filter(st => st.u && membershipOf(st.u) === 'member').map(st => st.orgId);
    const st = standings.find(x => x.orgId === id);
    if (id && memberOf.length && !memberOf.includes(id) && !(st && st.officer)) id = S.myOrgs.map(o => o.id).find(x => memberOf.includes(x)) || id;
    S.org = id ? await S.store.useOrg(id) : null;
    if (S.org && S.store.listStandings) S.store.listStandings(user.email).catch(() => {});      // kept for the first page (choosing the association emptied the memory): still from the start-up answer
    applyOrg(S.org);
    if (id && !S.org) localStorage.removeItem(ORG_KEY);
  } catch (e) { lost(e); console.warn('association load failed', e); }
  telemetry.place(S.org && S.org.id);
  if (!S.org) return;
  localStorage.setItem(ORG_KEY, S.org.id);
  // Who they are here: all three reads go out together (permissions are null for anyone who is not an officer).
  const [isAdmin, umpire, perms] = await Promise.all([
    // Not answered: go by the standings read above, so a dropped connection never turns an admin into an umpire. The database still decides what they may do.
    S.store.isAdmin(user.email).catch(e => { console.warn('admin check failed', e); return S.officerIn.includes(S.org.id); }),
    S.store.getUmpire(user.email).catch(e => { lost(e); console.warn('umpire load failed', e); return null; }),
    S.store.getMyPerms ? S.store.getMyPerms(user.email).catch(e => { console.warn('permissions', e); return []; }) : []]);
  S.isAdmin = !!isAdmin && !savedOpen; S.umpire = hasLapsed(umpire) || (umpire && umpire.invite === 'declined') ? null : umpire;
  S.perms = S.isAdmin ? perms || null : null;           // what this admin may do: null is a Full Admin
  if (S.isAdmin && S.store.permsUnread) lost(S.store.permsUnread);
  if (S.isAdmin) await refreshPending(true);
}
// People waiting to join the open association, for the officer's badge and banner.
async function refreshPending(quiet) {
  if (!S.isAdmin || !S.store.listJoinRequests) { S.pending = 0; return; }
  try { S.pending = (await S.store.listJoinRequests()).filter(u => membershipOf(u) === 'applied').length; } catch (e) { console.warn('join requests', e); S.pending = 0; }
  if (!quiet) drawHeader();
}
// New dates a member has not answered (see notify.js): the count on their availability tab and menu item, and, the first
// time they open My Appointments or My Availability after the officer added dates, a pop-up.
// Every association this person is a member of, read as a member: the open one first.
async function memberPlaces() {
  const email = S.user && S.user.email, out = [];
  if (!email) return out;
  if (S.umpire && S.org && membershipOf(S.umpire) === 'member') out.push({ orgId: S.org.id, orgName: S.org.name, org: null, view: S.store, email: S.umpire.email || email });
  try {
    const others = (S.store.listStandings && S.store.memberView ? await S.store.listStandings(email) : [])
      .filter(st => st.u && membershipOf(st.u) === 'member' && !(S.org && st.orgId === S.org.id));
    const found = await Promise.all(others.map(async st => {
      const view = S.store.memberView(st.orgId), org = await view.getOrg();
      return org && { orgId: st.orgId, orgName: org.name || st.orgId, org, view, email: st.u.email || email };
    }));
    out.push(...found.filter(Boolean));
  } catch (e) { console.warn('associations', e); }
  return out;
}
// Dates that need this member's answer, in every association: the count on the tab, the notice and the pop-up.
async function newDatesAll() {
  S.newDatesAllList = S.user ? await newDatesAcross(await memberPlaces(), S.user.email, todayLocal()) : [];
  S.newDatesList = unviewed(S.newDatesAllList, S.user && S.user.email);
  return S.newDatesList;
}
// A group opened on My availability: its new dates are seen, so the count drops at once (worked out here, nothing is read).
function newDatesViewed(orgId, keys) {
  if (!S.user || !markViewed(S.user.email, orgId || (S.org && S.org.id) || '', keys)) return;
  S.newDatesList = unviewed(S.newDatesAllList || [], S.user.email);
  const n = totalOf(S.newDatesList);
  if (n !== (S.newDates || 0)) { S.newDates = n; drawHeader(); }
}
// "Answer now" (or one group tapped): My availability, with those groups open and the first one in view.
function answerNow(pick) {
  S.openNew = new Set((pick || []).map(x => `${x.orgId}:${x.comp}`));
  if (routePath() !== '/my') go('/my'); else render();
}
async function checkNewDates() {    // the count on the tab and the notice on the page; no pop-up (a push notification will do that later)
  try {
    const list = await newDatesAll();
    const n = totalOf(list);
    if (n !== (S.newDates || 0)) { S.newDates = n; drawHeader(); }
  } catch (e) { console.warn('new dates', e); }
}
// Switching association keeps the page they are on, showing that association's content instead.
function chooseOrg(id, opts = {}) {
  if (hasUnsaved()) return leaveUnsaved().then(ok => (ok ? chooseOrg(id, opts) : undefined));
  if (SITE && id !== S.siteId) {                       // on an association's address, another association is at its own (or the main one)
    const o = (S.myOrgs || []).find(x => x.id === id), own = o && siteOrigin(o.site);
    location.assign(own ? own + '/' : `${mainOrigin()}/?org=${encodeURIComponent(id)}`);
    return Promise.resolve();
  }
  document.documentElement.classList.add('working'); return busyWhile(() => switchOrg(id, opts));
}
async function switchOrg(id, opts = {}) {
  localStorage.setItem(ORG_KEY, id); localStorage.setItem(PICK_KEY, id); visit(id);
  S.openGroup = opts.open || '';                        // a group to open on My availability
  if (S.user) await loadUser(S.user);
  const path = routePath();
  if (path === '/associations' || path.startsWith('/join/')) return go('/');
  if (OFFICER_PATH.test(path) && !S.isAdmin) return go('/');      // not an officer there: their umpire page
  if (path.startsWith('/round/')) return go('/allocate');        // a round belongs to the association it came from
  render();
}
// Someone in more than one association (an officer of several, say) can switch at any time from the menu.
// Only associations they are an officer of: a membership elsewhere is already on their My Availability page, and
// switching into it would leave them on an umpire's page with no way back.
const switchable = () => (S.myOrgs || []).filter(o => (!S.org || o.id !== S.org.id) && (S.officerIn || []).includes(o.id));
// An admin looking at an association they are only a member of: one tap back to the one they run.
const toAdmin = () => chooseOrg(switchable()[0].id).then(() => go('/'));
function switchItems() {
  const others = switchable();
  if (!others.length) return [];
  return [h('hr'), h('div', { class: 'menu-head muted small' }, 'Switch association'),
    ...others.map(o => h('button', { class: 'nav-link menu-switch', type: 'button', onclick: () => chooseOrg(o.id) }, orgLabel(o, 32)))];
}
if (CONFIG.supabase && CONFIG.supabase.url) { const l = document.createElement('link'); l.rel = 'preconnect'; l.href = new URL(CONFIG.supabase.url).origin; l.crossOrigin = ''; document.head.append(l); }   // start the connection to the database early
// Warm the next page: pointing at (or touching) a menu link starts the reads that page makes first, so by the click they are in memory.
const WARM = [[/^\/members$/, st => [st.listUmpires(), st.getSeason()]], [/^\/availability$/, st => [st.getSeason(), st.listUmpires()]],
  [/^\/allocate$/, st => [st.listRounds(), st.getSeason()]], [/^\/reports$/, st => [warmReports(st)]], [/^\/(allocate\/)?past$/, st => [st.listRounds()]],
  [/^\/settings(\/[a-z-]+)?$/, st => [st.listOfficers(), st.getSeason()]],
  // Only what every meeting, or every member's page, shares: pointing along a list does not read each one.
  [/^\/meetings?(\/[^/]+)?$/, st => [st.listMeetings(), st.listUmpires()]], [/^\/member\/[^/]+$/, st => [st.getSeason(), st.listRounds(), st.listWithdrawals()]],
  // A round's tabs: the reads all three make (its games, the people, the rounds), ready before the tap lands.
  [/^\/round\/[^/]+(\/(availability|report))?$/, (st, href) => { const rid = decodeURIComponent(href.split('/')[2]); return [st.listGames(rid), st.listUmpires(), st.listRounds(), st.getRound(rid)]; }]];
// Pages that are tabs of one page (Allocate's Upcoming and Past, Settings' sections): moving between them swaps the
// content in place, with no fade-in of the whole page (the banner stays as it is).
const familyOf = p => /^\/settings(\/|$)/.test(p) ? 'settings' : /^\/round\/([^/]+)(\/(availability|report))?$/.test(p) ? 'round:' + p.split('/')[2] : /^\/(allocate(\/past)?|past)$/.test(p) ? 'allocate' : p === '/availability' ? 'availability' : p === '/reports' ? 'reports' : '';
setSameGroup((a, b) => (!!familyOf(a) && familyOf(a) === familyOf(b)) || (/^\/profile(\/edit)?$/.test(a) && /^\/profile(\/edit)?$/.test(b)));
function warm(ev) {
  const a = ev.target.closest && ev.target.closest('a[href^="/"]');
  if (!a || !S.user || !S.store || S.store.mode !== 'supabase') return;
  if (a.getAttribute('href') === '/stats') { warmStats(S.store, S.user.email).catch(() => {}); return; }        // members too
  if (!S.isAdmin) return;
  const hit = WARM.find(([re]) => re.test(a.getAttribute('href')));
  if (hit) for (const p of hit[1](S.store, a.getAttribute('href'))) Promise.resolve(p).catch(() => {});
}
// Staging and dev say so in the header, so test data is never mistaken for the real thing.
setupAppMode(() => render(true), async () => {
  if (!navigator.onLine) return;
  pages.clear(); if (S.store && S.store.refreshData) S.store.refreshData();
  reportsWarmFor = '';                                              // everything is read again: the reports too, once the page is drawn
  if (routePath() === '/allocate') S.pulledAt = Date.now();         // Allocate also fetches the fixtures from PlayHQ (not more often than every 2 minutes)
  if (S.user) await loadUser(S.user);
  await render(true);
});
watchFaults();
registerServiceWorker();
// The header's height, for the installed app where the header stays at the top (see style.css, display-mode: standalone).
{ const top = document.getElementById('top');
  if (top && 'ResizeObserver' in window) new ResizeObserver(() => document.documentElement.style.setProperty('--head-h', `${top.offsetHeight}px`)).observe(top); }
// What is on screen is the copy saved on this phone: without a signal, or while the server is in trouble. Say so, with how old it is. The service
// worker reports which of the two it is (phones at a ground often show signal but get no data).
// savedAt: when the oldest answer now shown was saved · savedOpen: opened from the saved copy alone · waiting: the server is there again, but the
// person is in the middle of something, so the page stays until they say.
let swOffline = false, swTrouble = false, savedAt = 0, savedOpen = false, trying = false, waiting = false;
const offlineNote = () => {
  if (trying) return;
  let el = document.getElementById('offline-note');
  const offline = !navigator.onLine || swOffline || (savedOpen && !swTrouble);
  if (!offline && !savedAt) { if (el) el.remove(); return; }
  const what = savedAt ? `saved on this device ${fmtWhen(savedAt)}` : 'last loaded';
  const text = offline ? `You’re offline. Showing what was ${what}. It may be out of date; changes need a connection.`
    : waiting ? `Connected again. This page still shows what was ${what}.`
      : `Square Ump isn’t answering right now. Showing what was ${what}. It may be out of date, and changes may not save.`;
  if (!el) { el = h('div', { id: 'offline-note', class: 'offline-note', role: 'status' }); document.body.prepend(el); }
  if (el.dataset.text !== text) { el.dataset.text = text;
    setChildren(el, text, !offline && ' ', !offline && h('button', { class: 'link', type: 'button', onclick: async () => { if (hasUnsaved() && !await leaveUnsaved()) return; typed = false; if (savedOpen) freshStart(); else backOnline(); } }, waiting ? 'Refresh' : 'Try again')); }
  if (!offline && !savedOpen) tryLater();
};
// An answer again: what came from the saved copy is read anew and drawn again, unless they are in the middle of something.
// Nothing else asks the server by itself: a few tries, each after a longer wait (TRY_MS), only while a saved copy is on screen and the page is looked
// at. One small read first; the page is read again only when that is answered. Every phone waits a little differently, so they don't all ask at once.
const TRY_MS = [15000, 30000, 60000, 120000, 300000];
let inVain = 0, lastTry = 0, tryTimer = 0, lateTimer = 0, begun = false;      // begun: the first page is drawn
// late: only what has come meanwhile is shown (sw.js has it); the server is given no time of its own for it.
const backOnline = async late => {
  if (!savedAt || savedOpen || !S.user || trying || !begun) return;
  if (typed || hasUnsaved() || document.querySelector('dialog[open]')) { waiting = true; offlineNote(); return; }
  trying = true; waiting = false; lastTry = Date.now(); savedAt = 0; if (late !== 'late') serverThere(); pages.clear(); S.store.refreshData();
  try { await loadUser(S.user); await render(true); } finally { trying = false; }
  inVain = savedAt ? inVain + 1 : 0; offlineNote();
};
const answers = async () => { const asked = Date.now(); serverThere(); return !!S.store.startContext && await S.store.startContext(S.user.email) && S.store.getSavedAnswer().last < asked; };
const tryLater = () => {
  if (tryTimer || document.hidden || waiting) return;
  tryTimer = setTimeout(async () => {
    tryTimer = 0; if (!savedAt || savedOpen || !S.user || document.hidden) return;
    if (await answers()) return backOnline();
    inVain++; tryLater();
  }, TRY_MS[Math.min(inVain, TRY_MS.length - 1)] * (0.8 + Math.random() * 0.4));
};
addEventListener('online', () => { swOffline = false; offlineNote(); backOnline(); }); addEventListener('offline', offlineNote); offlineNote();
document.addEventListener('visibilitychange', () => { if (!document.hidden && savedAt && !savedOpen) { clearTimeout(tryTimer); tryTimer = 0; backOnline(); } });
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', e => {
    if (!e.data || e.data.type !== 'network') return;
    swOffline = !e.data.online && !e.data.server; swTrouble = !!e.data.server; offlineNote();
    const due = () => Date.now() - lastTry > TRY_MS[Math.min(inVain, TRY_MS.length - 1)];      // (one part in trouble and the rest not: not at every answer)
    if (e.data.online && due()) backOnline();
    if (e.data.late) { clearTimeout(lateTimer); lateTimer = setTimeout(() => { if (due()) backOnline('late'); }, 2500); }
  });
  navigator.serviceWorker.ready.then(r => r.active && r.active.postMessage('network?')).catch(() => {});
}
for (const ev of ['pointerover', 'touchstart']) document.addEventListener(ev, warm, { passive: true });
// Cleared again once the session has ended: a read that was on its way may have been saved meanwhile.
const signOut = async () => {
  restarting = true;                                  // where to go is decided below, not by the change of sign-in
  telemetry.flush(); telemetry.person('');
  let next = '';
  await clearOfflineData();
  try { next = await (S.live || S.store).signOut(); } catch { /* signed out locally anyway */ }
  await clearOfflineData();
  location.replace(next || location.origin + '/');
};
// Try again, on a page that could not be shown: who they are is read again first when that is what was missing (else a member would look like none).
const tryAgain = () => busyWhile(async () => {
  serverThere();
  if (S.unknown) { await loadUser(S.user); if (S.store.endStart) S.store.endStart(); }
  return renderPage();
});
const ctx = { get store() { return S.store; }, S, go, signOut, again: () => { pages.clear(); return tryAgain(); }, refreshUser: () => loadUser(S.user), refreshPending: () => refreshPending(), chooseOrg, redrawHeader: () => drawHeader(),
  newDatesChanged: () => checkNewDates(true), newDatesAll, answerNow, newDatesViewed,
  newDatesForNotice: async () => { await newDatesAll(); return S.newDatesAllList || []; } };   // the notice stays until answered or closed, seen or not

// Worked out once per sign-in (and again after they save availability for the first time).
async function landsOnAppointments() {
  if (S.landing !== undefined) return S.landing;
  const email = S.user && S.user.email;
  const answered = a => !!(a && (Object.values(a.days || {}).some(Boolean) || (a.picks || []).length));
  const places = [];
  if (S.umpire && S.org && membershipOf(S.umpire) === 'member') places.push(S.store);
  try {
    for (const st of (S.store.listStandings ? await S.store.listStandings(email) : []))
      if (st.u && membershipOf(st.u) === 'member' && (!S.org || st.orgId !== S.org.id) && S.store.memberView) places.push(S.store.memberView(st.orgId));
  } catch (e) { console.warn('landing', e); }
  let yes = false;
  for (const v of places) {
    try { const season = await v.getSeason(); if (season && answered(await v.getAvailability(season.id, email))) { yes = true; break; } } catch (e) { console.warn('landing', e); }
  }
  // Only remember a yes: a no can change as soon as they submit their availability.
  if (yes) S.landing = true;
  return yes;
}
// On an association's own address: where this page really is. Umpires' own pages are on the main address, where every
// association they are in shows together. Returns true when it has sent them there.
const OWN_PAGES = /^\/(my|appointments|stats|report|checkin)(\/|$)/;
function siteStep(path) {
  const after = (() => { try { return sessionStorage.getItem(AFTER_KEY); } catch { return null; } })();
  const setAfter = v => { try { v ? sessionStorage.setItem(AFTER_KEY, v) : sessionStorage.removeItem(AFTER_KEY); } catch { /* they land on the public page */ } };
  if (LEGAL_PATH.test(path)) return false;
  if (path === '/associations' || path.startsWith('/join/')) { go('/join', { replace: true }); return true; }
  if (!S.user) { setAfter(path === '/' ? '' : path === '/join' ? '/join' : '/signin'); return false; }
  setAfter('');
  if (path === '/' && after && !S.isAdmin) { go(after, { replace: true }); return true; }
  const mine = S.siteStanding && S.siteStanding.u;
  if (path === '/join') { if (mine) leaveTo('/my'); return !!mine; }          // already in it, waiting, or not approved: their page says so
  if (OWN_PAGES.test(path)) { leaveTo(path); return true; }
  if (S.isAdmin) return false;
  if (mine) { leaveTo(/^\/(profile|association)(\/|$)/.test(path) ? path : '/'); return true; }
  if (path === '/') return false;                                              // the public page
  if (path === '/signin' && !(S.myOrgs || []).length) { go('/join', { replace: true }); return true; }      // signed in, and in no association yet
  leaveTo(/^\/(profile|association)(\/|$)|^\/feedback$/.test(path) ? path : '/');
  return true;
}
// Signing in or out starts the app afresh, as if it had been closed and opened again: nothing from the
// previous person (pages, data in memory) carries over, and the launch screen loads everything for the new one.
let restarting = false;
// The address is always this site's: a path starting '//' would otherwise be read as another site's name.
function freshStart(to = location.pathname + location.search) { if (restarting) return; restarting = true; location.replace(location.origin + to); }
const appSignOut = async () => { if (!await ask('Sign out of Square Ump?', { ok: 'Sign out', danger: true })) return; await signOut(); };
let homePath = null;                                 // where '/' took this person: the page they land on
// Allocate's two tabs (Upcoming, Past Allocations) look alike in the installed app: the logo in the bar and the big title on the banner.
const isLanding = path => !S.user || path === (S.isAdmin ? adminHome(S) : (homePath || '/appointments'))
  || (!!S.isAdmin && adminHome(S) === '/allocate' && /^\/(allocate\/)?past$/.test(path));
const PAST_PAGES = /^\/stats$|^\/report\/([^/]+)\/([^/]+)\/([^/]+)$/;
const ASSOC_PATH = /^\/association\/([^/]+)(?:\/meeting\/([^/]+))?$/;
const ROUTES = [
  // Where they land: My Appointments once they are an approved member somewhere and have submitted availability
  // at least once; until then My Availability (joining, waiting for approval, or their first availability to give).
  [/^\/$/, async () => {
    const appts = await landsOnAppointments();
    homePath = appts ? '/appointments' : '/my';
    history.replaceState(history.state, '', homePath);                            // the address says which page it is
    drawHeader();                                                                 // so the menu and tabs mark the right page
    return appts ? viewAppointments(ctx) : viewMy(ctx);
  }],
  [/^\/appointments$/, () => viewAppointments(ctx)],
  [/^\/stats$/, () => viewStats(ctx)],
  [/^\/my$/, () => viewMy(ctx)],
  [/^\/profile$/, () => (S.umpire ? viewMyProfile(ctx) : viewProfile(ctx))],
  [/^\/profile\/edit$/, () => viewProfile(ctx)],
  [/^\/allocate$/, () => viewAdminHome(ctx), true],
  // Past Allocations is a tab of Allocate; /past still opens it for links saved before.
  [/^\/(allocate\/)?past$/, () => viewPastAllocations(ctx), true],
  [/^\/reports$/, () => viewReports(ctx), true],
  [/^\/settings\/match-reports\/preview\/([12])$/, d => viewReportPreview(ctx, d), true],
  [/^\/report\/([^/]+)\/([^/]+)\/([^/]+)$/, (o, r, g) => viewUmpireReport(ctx, o, r, g)],
  [/^\/availability$/, () => viewSeasonAvailability(ctx), true],
  [/^\/members$/, () => viewUmpires(ctx), true],
  [/^\/meetings$/, () => viewMeetings(ctx), true],
  [/^\/meeting\/([^/]+)$/, mid => viewMeeting(ctx, mid), true],
  [/^\/meeting\/([^/]+)\/sheet$/, mid => viewMeetingSheet(ctx, mid), true],
  [/^\/checkin\/([^/]+)\/([^/]+)\/([^/]+)$/, (aid, mid, tok) => viewCheckIn(ctx, aid, mid, tok)],
  [/^\/settings(?:\/([a-z-]+))?$/, section => viewOrgSettings(ctx, section), true],
  [/^\/member\/([^/]+)$/, pid => viewMember(ctx, pid), true],
  [/^\/round\/([^/]+)$/, rid => viewBoard(ctx, rid), true],
  [/^\/round\/([^/]+)\/availability$/, rid => viewAvailabilityOverview(ctx, rid), true],
  [/^\/round\/([^/]+)\/report$/, rid => viewReport(ctx, rid), true],
  // The installed app's More tab (officers); in a browser the same things are in the header's menus.
  [/^\/more$/, () => viewMore({ S, report: () => openFeedback(ctx), allowed: p => canOpen(S, p), org: S.org, others: switchable(),
    switchTo: id => chooseOrg(id), install: canInstall() ? () => installApp() : null,
    signOut: appSignOut }), true],
];

// A menu closes when you tap anywhere else, or press Escape.
document.addEventListener('click', e => { for (const m of document.querySelectorAll('details.menu[open]')) if (!m.contains(e.target) || e.target === m || (e.target.closest('a, button') && m.querySelector('.menu-items').contains(e.target))) m.open = false; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') for (const m of document.querySelectorAll('details.menu[open]')) m.open = false; });

// The drawer's contents. Officers: the weekly pages, then their association's pages and any other association to switch to.
// Umpires: their own pages, with no association named (those pages cover every one they are in).
function drawerGroups() {
  const others = switchable();
  const switchGroup = others.length && (S.isAdmin || (S.officerIn || []).length)
    ? { head: 'Switch association', items: others.map(o => ({ label: o.name, icon: () => orgTile(o, 26), onclick: () => chooseOrg(o.id) })) } : null;
  if (!S.isAdmin) return [{ items: [{ href: '/appointments', label: 'My appointments', icon: ICONS.allocate }, { href: '/my', label: 'My availability', icon: ICONS.availability, badge: S.newDates }, { href: '/stats', label: 'My statistics', icon: ICONS.stats }] }, switchGroup];
  return [
    { head: S.org ? S.org.name : 'My organisation', org: S.org, top: true, items: [{ href: '/allocate', label: 'Allocate', icon: ICONS.allocate }, { href: '/availability', label: 'Availabilities', icon: ICONS.availability }, { href: '/reports', label: 'Reports', icon: ICONS.sheet }, { href: '/meetings', label: 'Meetings', icon: ICONS.meetings },
      { href: '/members', label: 'Members', icon: ICONS.members, badge: S.pending },
      { href: '/settings', label: 'Settings', icon: ICONS.settings }] },
    switchGroup].map(g => g && g.items ? { ...g, items: g.items.filter(it => !it.href || canOpen(S, it.href)) } : g);
}

// Desktop shell: the brand-blue sidebar with the same pages as the menu drawer (so roles, permissions and feature flags
// decide what shows), the association and its switcher at the top. The button beside the logo folds it to a strip of
// icons and back; the choice is remembered on this device.
const SIDE_KEY = 'su-side';
try { if (localStorage.getItem(SIDE_KEY) === 'collapsed') document.documentElement.classList.add('side-collapsed'); } catch { /* private mode */ }
function toggleSide() {
  document.documentElement.classList.add('side-moving'); setTimeout(() => document.documentElement.classList.remove('side-moving'), 400);      // only folding it moves the page
  const folded = document.documentElement.classList.toggle('side-collapsed');
  try { localStorage.setItem(SIDE_KEY, folded ? 'collapsed' : 'open'); } catch { /* private mode */ }
  drawSide(true);
  const t = document.querySelector('#side .side-toggle'); if (t) t.focus();
}
const onPage = (href, path) => href && (href === '/allocate' ? /^\/allocate(\/past)?$|^\/past$|^\/round\//.test(path) : path === href || path.startsWith(href + '/'));
function drawSide(on) {
  let side = document.getElementById('side');
  if (!on) { if (side) side.remove(); return; }
  if (!side) { side = h('aside', { id: 'side', 'aria-label': 'Main menu' }); header.before(side); }
  const path = routePath(), folded = document.documentElement.classList.contains('side-collapsed');
  const items = (drawerGroups()[0] || { items: [] }).items.filter(it => it.href);
  setChildren(side,
    // The fold handle: a round tab on the sidebar's edge, level with the top bar.
    h('button', { type: 'button', class: 'side-toggle', 'aria-controls': 'side', 'aria-expanded': String(!folded),
      'aria-label': folded ? 'Expand the menu' : 'Collapse the menu', title: folded ? 'Expand the menu' : 'Collapse the menu', onclick: toggleSide }, ICONS.fold()),
    h('div', { class: 'side-brand' },
      h('a', { class: 'side-home', href: '/', 'aria-label': `${CONFIG.appName} home` }, folded
        ? h('img', { class: 'side-mark', src: '/img/brand/logo-symbol-128.png', alt: '', width: 36, height: 36, decoding: 'async' })
        : logo('horizontal-dark', { height: 40, eager: true }))),
    S.org && (S.isAdmin || (S.officerIn || []).length > 0) && orgSwitch(folded),
    h('nav', { class: 'side-nav', 'aria-label': 'Main' }, items.map(it => {
      const cur = onPage(it.href, path);
      return h('a', { href: it.href, class: 'side-item' + (cur ? ' on' : ''), 'aria-current': cur ? 'page' : null, title: folded ? it.label : null },
        it.icon(), h('span', { class: 'side-label' }, it.label),
        it.badge > 0 && h('span', { class: 'badge', 'aria-label': `${it.badge} waiting` }, it.badge));
    })),
    !folded && h('div', { class: 'side-foot' },
      h('p', { class: 'side-legal' }, h('a', { href: '/terms' }, 'Terms of use'), ' · ', h('a', { href: '/privacy' }, 'Privacy policy'))));
}
// The association at the top of the sidebar: its full name under a small label, and a Switch button for officers of
// more than one. Folded to icons, it is the association's logo (or initials), which opens the same list.
function orgSwitch(folded) {
  const others = switchable(), name = S.org.name;
  const list = () => h('div', { class: 'menu-items' }, h('div', { class: 'menu-head' }, 'Switch To'),
    ...others.map(o => h('button', { class: 'nav-link menu-switch', type: 'button', onclick: () => chooseOrg(o.id) }, orgLabel(o, 32))));
  if (folded) {
    const tile = orgTile(S.org, 40);
    return others.length
      ? h('details', { class: 'menu org-switch' }, h('summary', { 'aria-label': `${name}: switch association`, title: name }, tile), list())
      : h('div', { class: 'org-switch', title: name }, tile);
  }
  return h('div', { class: 'org-switch' },
    h('span', { class: 'side-org-label' }, 'Association'),
    h('span', { class: 'side-org-name' }, orgLabel(S.org, 40)),
    others.length > 0 && h('details', { class: 'menu org-swap' }, h('summary', { 'aria-label': 'Switch association' }, ICONS.swap(), 'Switch'), list()));
}

const noBar = on => document.documentElement.classList.toggle('no-bar', on && !isAppMode());
function drawHeader() {
  // Signed in but not yet known to have agreed: no bar, menu or account, not even for a moment (renderPage shows the rest).
  document.documentElement.classList.remove('side-early');                // the place js/pre.js kept for the side menu is now its own, or nobody's
  if (S.user && S.terms !== 'ok') { document.documentElement.classList.remove('has-side'); drawSide(false); setChildren(header); return; }
  const demo = S.store.mode === 'demo';
  const sideOn = !!S.user && !!(S.isAdmin || S.org) && !isAppMode();
  document.documentElement.classList.toggle('has-side', sideOn);
  if (S.user && !isAppMode()) try { localStorage.setItem('su-side-on', sideOn ? 'yes' : 'no'); } catch { /* private mode */ }
  drawSide(sideOn);
  const link = (href, label) => canOpen(S, href) ? h('a', { href, class: 'nav-link' }, label) : null;      // only the pages this admin may use
  setChildren(header,
    demo && h('div', { class: 'demo-banner' }, 'Demo mode — data is stored only in this browser. ',
      h('button', { class: 'link', type: 'button', onclick: async ev => {
        await S.store.useOrg(S.org ? S.org.id : DEMO_ORG.id);      // works for anyone in the demo, signed in or not
        const b = ev.currentTarget; b.disabled = true; b.textContent = 'Loading sample data…';
        try { const r = await seedDemo(S.store); toast(`Loaded sample umpires and made-up fixtures (${r.games} games)`, 'ok'); } finally { if (S.user) await loadUser(S.user); render(); }
      } }, 'Load sample data'), ' · ',
      h('button', { class: 'link', type: 'button', onclick: async () => { if (await ask('Erase all demo data in this browser?', { ok: 'Erase', danger: true })) { localStorage.removeItem(ORG_KEY); S.store.demoReset(); freshStart('/'); } } }, 'Reset')),
    h('div', { class: 'bar' },
      // Installed app on a phone: a back arrow on inner pages, and the page title once it scrolls away (see app-shell.js).
      isAppMode() && S.user && !isTopPage(routePath(), S.isAdmin) && backButton(routePath(), go, S.isAdmin),
      // Phone and tablet in a browser: a hamburger at the top left opens the menu drawer (the installed phone app has its bottom tabs instead).
      !isAppMode() && S.user && (S.isAdmin || S.org) && navDrawer({ path: routePath(), go, groups: drawerGroups(), foot: close => installDrawerItem(close) }),
      h('span', { class: 'app-title', 'aria-hidden': 'true' }),
      h(isAppMode() ? 'span' : 'a', isAppMode() ? { class: 'brand' } : { class: 'brand', href: '/' }, logo('horizontal-dark', { height: 48, eager: true }), envTag()),
      // Installed app, inner pages: the logo gives way to the page title, so the label sits beside the title instead.
      envTag('env-tag-bar'),
      // Desktop: the DEV or STAGING label (the association and its switcher are at the top of the sidebar).
      sideOn && envTag('env-tag-top'),
      // Installed app: the account menu is not in the bar, so an admin in the umpire view gets the way back here.
      isAppMode() && S.user && !S.isAdmin && switchable().length > 0 && h('button', { type: 'button', class: 'admin-view', onclick: toAdmin }, ICONS.swap(), 'Admin view'),
      // The account menu, top right as on most sites: their name, then profile, availability and Sign out.
      S.user && (() => {
        const name = (S.umpire && S.umpire.name) || S.user.email;
        const initials = name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
        return h('div', { class: 'who' },
          h('details', { class: 'menu who-menu' },
            h('summary', { class: 'who-name' }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials), h('span', { class: 'who-label' }, name), h('span', { class: 'sr-only' }, ', account menu')),     // read out as "<name>, account menu", the same words that show
            h('div', { class: 'menu-items' },
              h('div', { class: 'menu-head' }, h('strong', {}, name), name !== S.user.email && h('span', { class: 'muted small' }, S.user.email)),
              link('/profile', 'My profile'), S.isAdmin && link('/appointments', 'My appointments'), S.isAdmin && link('/my', 'My availability'), S.isAdmin && link('/stats', 'My statistics'), // what they are in is on their profile; what they can join is on My availability
              ...(isInstalled() && !S.isAdmin && (S.officerIn || []).length ? switchItems() : []),   // in a browser switching is in the menu drawer
              h('hr'),
              h('button', { class: 'nav-link menu-plain', type: 'button', onclick: () => openFeedback(ctx) }, 'Report a bug or suggestion'),
              S.owner && h('a', { href: '/feedback', class: 'nav-link menu-n' }, 'Feedback', S.owner.waiting > 0 && h('span', { class: 'fb-n', 'aria-label': `${S.owner.waiting} new` }, String(S.owner.waiting))),
              h('hr'),
              h('button', { class: 'nav-link menu-signout', type: 'button', onclick: signOut }, 'Sign out'))));
      })()),
    S.org && readOnlyLine(S.org, isFullAdmin(S)),
    S.user && legalNext() && announceLegal());
  header.classList.toggle('inner', !!S.user && !isTopPage(routePath(), S.isAdmin));
  restoreTitle(header);
  header.classList.toggle('officer', !!S.isAdmin);
  // The bottom tab bar (only shown in the installed app on a phone).
  const old = document.getElementById('tabbar');
  const isNew = !SITE && !S.isAdmin && (!S.org || !S.umpire);           // in no association yet: they still need their profile and Sign out
  const bar = isAppMode() && S.user && tabBar({ path: routePath(), isAdmin: S.isAdmin, isNew, pending: S.pending, newDates: S.newDates || 0, go, allowed: p => canOpen(S, p) });
  if (bar && old && old.dataset.sig === bar.dataset.sig) {
    // Same tabs: only the highlighted one changes, so the bar itself never redraws or jumps.
    [...old.children].forEach((t, i) => { const n = bar.children[i]; t.className = n.className; if (n.getAttribute('aria-current')) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); });
  } else if (bar) { if (old) old.replaceWith(bar); else document.body.append(bar); } else if (old) old.remove();
  document.documentElement.classList.toggle('has-tabs', !!bar);
}


// The installed app's top bar (back arrow, logo or title) and the page change in the same moment, never the bar first.
const paintBar = () => { if (isAppMode()) drawHeader(); afterRender(main, header, isLanding(routePath())); };
let typed = false;                                   // see busyHere in boot
// The line at the top while nothing can be saved for the open association, or its next invoice is due. Money is named to its Full Admins only.
function readOnlyLine(org, full) {
  const b = full && org.billing, on = b && new Date(`${b.due}T12:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long' });
  const say = org.plan === 'suspended' ? 'This association has been set to read-only, so changes cannot be saved. To pull out of a game, contact it directly.'
    : org.readOnly && b && b.overdue ? `Invoice ${b.invoice} was due on ${on}. Until it is paid, changes cannot be saved. Umpires can still pull out of published games.`
    : org.readOnly ? 'This association is read-only at the moment, so changes cannot be saved. You can still pull out of a published game.'
    : b && !b.overdue ? `Invoice ${b.invoice} is due on ${on}.` : '';
  return say && h('div', { class: 'demo-banner' }, say);
}
// Pages kept for coming back to: every page of the installed app except forms being filled in.
// When the person last touched the screen or a key: a page they may be reading is not swapped under them.
let lastTouch = 0, launchAt = Date.now();
for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, () => { lastTouch = Date.now(); }, { capture: true, passive: true });
const touchedSince = t => lastTouch > t;

// Every tab's first page is built quietly once the app is open, so tapping a tab shows it at once.
const TAB_HOMES = isAdmin => isAdmin ? ['/allocate', '/availability', '/reports', '/members', '/more'].filter(p => canOpen(S, p)) : ['/appointments', '/my', '/profile'];       // Statistics is not made ready ahead: it reads every round
let warming = null;
function prewarmTabs() {
  if (warming || !isAppMode() || !S.user || !S.org || typeof S.store.dataVersion !== 'number') return warming || Promise.resolve();
  const who = `${S.user.email}|${S.org.id}|`;
  const ready = async path => {
    if (path === main.dataset.path || pages.has(who + path) || !PAGE_KEEP.test(path)) return;
    if (!S.user || !S.org || `${S.user.email}|${S.org.id}|` !== who) return;     // signed out or switched meanwhile
    try {
      let view = await buildPage(path);
      if (!(view instanceof Node) || (view.matches && view.matches('.notice')) || pages.has(who + path)) return;
      if (!S.isAdmin && path === '/profile') view = h('div', {}, view, accountList({ email: S.user.email, report: () => openFeedback(ctx), owner: S.owner, signOut: appSignOut, switchTo: switchable().map(o => ({ org: o, onclick: () => chooseOrg(o.id) })) }));
      pages.set(who + path, { view, at: Date.now(), ver: S.store.dataVersion });
    } catch (e) { console.warn('could not get', path, 'ready', e); }
  };
  warming = (async () => {
    await Promise.all(TAB_HOMES(S.isAdmin).map(ready));
    if (!S.isAdmin) warmStats(S.store, S.user.email).catch(() => {});       // the numbers only, drawn when the tab opens
    // Officers: the boards of the next few rounds too (the Allocate tiles), so opening one is instant.
    const home = pages.get(who + '/allocate') || (main.dataset.path === '/allocate' && { view: main });
    const boards = home && home.view ? [...new Set([...home.view.querySelectorAll('a[href^="/round/"]')].map(a => a.getAttribute('href')))].filter(x => /^\/round\/[^/]+$/.test(x)).slice(0, 4) : [];
    for (const path of boards) await ready(path);
    document.documentElement.dataset.warm = '1';
  })().finally(() => { warming = null; });
  return warming;
}
// The page for a path, built without showing it (the tabs made ready in advance).
async function buildPage(path) {
  for (const [re, fn, adminOnly] of ROUTES) {
    const m = re.exec(path);
    if (!m) continue;
    if (adminOnly && (!S.isAdmin || !canOpen(S, path))) return null;
    return fn(...m.slice(1).map(x => (x == null ? x : decodeURIComponent(x))));
  }
  return null;
}
const PAGE_KEEP = /^\/(?:allocate|members|availability|past|reports|member\/[^/]+|round\/[^/]+(?:\/(?:availability|report))?|my|appointments|profile|more)$/;
const pages = new Map();
// Something is loading: after a moment a small spinner shows in the app's top bar (and the page dims on the
// website), and the tapped link or row stays marked, so a tap never goes unanswered.
let working = 0;
// The page is on screen: whatever else is still going on (a quiet refresh behind it), nothing looks busy.
function shownNow() {
  document.documentElement.classList.remove('working');
  document.querySelectorAll('.nav-pending').forEach(e => e.classList.remove('nav-pending'));
}
async function busyWhile(fn) {
  working++;
  const t = setTimeout(() => { if (working) document.documentElement.classList.add('working'); }, 120);
  try { return await fn(); }
  finally {
    clearTimeout(t);
    if (--working <= 0) { working = 0; document.documentElement.classList.remove('working'); document.querySelectorAll('.nav-pending').forEach(e => e.classList.remove('nav-pending')); }
  }
}
async function showGate() {
  if (main.querySelector(':scope > .gate')) return;           // already up: what is typed stays
  const view = await viewGate(ctx, S.terms, async () => {
    noteAgreed(S.user.email); S.terms = 'ok';
    setChildren(main, spinner());
    await loadUser(S.user);                                   // their name and details as just saved
    await render();
  });
  if (S.terms === 'ok' || main.querySelector(':scope > .gate')) return;
  renderId++; noBar(true); setChildren(main, view); main.classList.remove('busy'); delete main.dataset.path;
}
function render(quiet) { return (quiet === 'bg' || quiet === 'launch' || quiet === 'auto') ? renderPage(quiet) : busyWhile(() => renderPage(quiet)); }
async function renderPage(quiet) {
  if (routePath() !== '/my') S.openNew = null;       // 'Answer now' opens the groups only on My availability
  if (!S.store || restarting) return;                  // the app is starting afresh: nothing more to draw here
  if (SITE && siteStep(routePath())) return;
  // Signed in but not yet agreed: that screen and nothing else (the Terms and Privacy pages stay open to read).
  if (S.user && S.terms !== 'ok' && !LEGAL_PATH.test(routePath())) return S.terms ? showGate() : undefined;   // no answer yet: the spinner stays
  const bg = quiet === 'bg' || quiet === 'launch' || quiet === 'auto';   // built behind the scenes: nothing on screen is touched until it is ready
  if (!bg) typed = false;
  const id = bg ? renderId : ++renderId, asked = Date.now();
  if (!bg) hideFreshBar();
  if (!bg && (!isAppMode() || !header.firstChild)) drawHeader();       // the installed app's bar changes together with the page (paintBar), not before it
  const path = routePath();
  const siteHome = SITE && path === '/' && !S.isAdmin;
  // The association's public page, signing in and joining have no top bar: left out from the start, or the page moves down and up again.
  if (!bg) noBar((siteHome || (SITE && path === '/join') || path.startsWith('/join/') || (!S.user && !LEGAL_PATH.test(path))) && !!main.querySelector(':scope > .loading, :scope > .site-page, :scope > .auth'));
  const join = /^\/join\/([^/]+)$/.exec(path);          // the link an association sends its umpires
  const joinId = join && decodeURIComponent(join[1]);
  if (joinId && !S.user) { localStorage.setItem(NEXT_KEY, joinId); go('/signin'); return; }          // sign in first, then come back to it
  // A meeting's check-in sheet scanned before signing in: sign in, then come back and check in.
  if (/^\/checkin\//.test(path) && !S.user) { try { localStorage.setItem(CHECKIN_KEY, path); } catch { /* asks again */ } go('/signin'); return; }
  const back = S.user && (() => { try { return localStorage.getItem(CHECKIN_KEY); } catch { return null; } })();
  if (back) { try { localStorage.removeItem(CHECKIN_KEY); } catch { /* fine */ } if (back !== path) { go(back, { replace: true }); return; } }
  // The public landing page (static, in index.html) is only for / when signed out in a browser; everyone else sees the app.
  const lp = !SITE && path === '/' && !S.user && !isInstalled();
  document.documentElement.classList.toggle('lp-off', !lp);
  const [title, about] = LEGAL_PAGES[path] || [lp ? 'Square Ump: Umpire allocation for cricket associations' : 'Square Ump', ABOUT];
  document.title = (ENV ? ENV.toUpperCase() + ' · ' : '') + title;
  if (!siteHome && about) document.querySelector('meta[name=description]')?.setAttribute('content', about);
  const canon = !siteHome && document.querySelector('link[rel=canonical]'), pub = ['/', '/terms', '/privacy'].includes(path) && (lp || path !== '/');
  if (canon && !pub) canon.remove(); else if (canon) canon.href = 'https://www.squareump.com.au' + path;       // (an association's public page has its own: js/pre.js)
  if (S.user && path === '/signin') { go('/', { replace: true }); return; }
  const next = S.user && localStorage.getItem(NEXT_KEY);
  if (next && !join && !LEGAL_PATH.test(path)) { localStorage.removeItem(NEXT_KEY); go('/join/' + encodeURIComponent(next)); return; }
  if (joinId && (S.myOrgs || []).some(o => o.id === joinId)) {   // already in it (or waiting): just open it
    const sts = S.store.listStandings ? await S.store.listStandings(S.user.email).catch(() => []) : [];
    const own = sts.find(x => x.orgId === joinId);
    if (!own || (own.u && own.u.invite !== 'pending')) { await chooseOrg(joinId); return; }       // invited: the form to accept with; an admin with no membership of their own still joins like anyone else
  }
  if (S.user && S.org && S.isAdmin && path === '/') { go(adminHome(S)); return; }
  // The page being left was on screen while anything was saved, so it already shows those saves: kept as current.
  if (!bg && main.dataset.path && main.dataset.path !== path && S.user && S.org) {
    const out = pages.get(`${S.user.email}|${S.org.id}|${main.dataset.path}`);
    if (out && out.view === main.firstElementChild) out.ver = S.store.dataVersion;
  }
  if (!bg) shownPath = null;
  // A member's page (and a person's own profile) is slow to build, so the last copy is shown at once when you come back
  // to it (another tab and back, say), then brought up to date behind the scenes. Nothing is kept once anything is saved.
  const sibling = !!familyOf(path) && familyOf(path) === familyOf(main.dataset.path || '');
  const keepKey = isAppMode() && S.user && S.org && typeof S.store.dataVersion === 'number' && PAGE_KEEP.test(path) ? `${S.user.email}|${S.org.id}|${path}` : null;
  const startVer = S.store.dataVersion;
  const kept = keepKey && !(S.openNew && path === '/my') && pages.get(keepKey);     // Answer now: drawn fresh, with those groups open
  let background = bg;
  // Shown at once, however old, unless something was saved since it was kept (then it is out of date and would show a sent
  // report's card, say, for a moment): that one is built again, with the page on screen dimmed until it is ready.
  // Only time gone by → checked behind the scenes, and a Refresh offered if another person changed it.
  if (kept && !bg && quiet !== true && kept.ver === startVer) {
    const wasFresh = main.dataset.path !== path;
    if (sibling) { main.classList.remove('enter'); keepBannerPhoto(main, kept.view); }
    setChildren(main, kept.view); main.classList.remove('busy'); main.dataset.path = path; shownNow(); telemetry.screen(path, Date.now() - asked);
    if (wasFresh && !sibling) { main.classList.remove('enter'); main.classList.toggle('deeper', !isTopPage(path, S.isAdmin)); void main.offsetWidth; main.classList.add('enter'); }
    if (isAppMode()) rememberTab(routePath(), S.isAdmin);
    paintBar(); restoreScroll(path);
    checkNewDates();
    entered(kept.view);
    return;                                           // shown as it was; a list others add to is checked if it was read a while ago (js/fresh.js)
  }
  // The page on screen stays until the next one is ready (dimmed if that takes a moment); only an empty screen gets the ring.
  if (quiet !== true && !background) { if (main.querySelector('.loading') || !main.firstElementChild) setChildren(main, spinner()); else main.classList.add('busy'); }
  let view;
  // A check for changes (behind the scenes, or a live page redrawn) must see the database, not the copy in memory.
  const viaNet = (bg || quiet === true) && S.store.fromNetwork ? S.store.fromNetwork : f => f();
  try { await viaNet(async () => {
    if (LEGAL_PATH.test(path)) view = await viewLegal(path, S.store, location.search === '?next');      // Terms of use and Privacy policy: open to everyone
    else if (siteHome) { const o = await siteOrg(); if (o) document.title = (ENV ? ENV.toUpperCase() + ' · ' : '') + o.name; view = viewSite(o, { signedIn: !!S.user }); }
    else if (lp) view = h('div');                                         // the landing page is on screen: nothing behind it
    else if (S.user && S.unknown) throw S.unknown;
    else if (!S.user) view = viewLogin(ctx, SITE ? { org: await siteOrg(), joining: path === '/join' } : null);
    else if (SITE && path === '/join') view = await viewJoin(ctx, S.siteId);
    else if (joinId) view = await viewJoin(ctx, joinId);                 // the details that association asks for
    else if (!S.umpire && /^\/profile(\/edit)?$/.test(path)) view = await viewPersonProfile(ctx);     // not in an association yet: still their own details
    else if (ASSOC_PATH.test(path)) { const [, a, m] = ASSOC_PATH.exec(path).map(x => x && decodeURIComponent(x)); view = m ? await viewPastMeeting(ctx, a, m) : await viewAssociation(ctx, a); }     // also for one they have left, when they are in no other
    else if (path === '/associations' && S.org) { go('/'); return; }                  // no page of its own once they are in one: profile has theirs, My availability what they can join
    else if (path === '/feedback' && S.owner) view = await viewFeedback(ctx);
    else if (!S.umpire && !S.isAdmin && PAST_PAGES.test(path)) { const r = PAST_PAGES.exec(path); view = r[1] ? await viewUmpireReport(ctx, ...r.slice(1).map(decodeURIComponent)) : await viewStats(ctx); }     // in none now: what they umpired and sent is still theirs to read
    else if (!S.org || (!S.umpire && !S.isAdmin)) view = await viewAssociations(ctx);   // new here: choose an association to join
    else {
      let matched = false;
      for (const [re, fn, adminOnly] of ROUTES) {
        const m = re.exec(path);
        if (!m) continue;
        matched = true;
        if (adminOnly && S.isAdmin && !canOpen(S, path)) { toast('You do not have access to that page. A Full Admin can change this in Settings.'); go(adminHome(S)); return; }
        view = adminOnly && !S.isAdmin
          ? h('p', { class: 'notice warn' }, 'This page is only for the association.')
          : await fn(...m.slice(1).map(x => (x == null ? x : decodeURIComponent(x))));
        break;
      }
      if (!matched) view = h('p', { class: 'notice warn' }, 'Page not found. ', h('a', { href: '/' }, 'Go home'));
    }
  }); } catch (e) {
    console.error(e);
    // The sign-in ran out while the app was open, and can't be renewed just now: an umpire's own pages open from the saved copy (openSaved).
    if (!S.isAdmin && !savedOpen && !hasUnsaved() && isNetworkError(e) && S.store.getKeptPerson && S.store.getKeptPerson() && savedFor()) { freshStart(); return; }
    view = h('div', { class: 'notice err' }, h('strong', {}, isNetworkError(e) ? 'Could not reach the server. ' : 'This page could not be shown. '),
      isNetworkError(e) ? 'Check your connection, then try again. ' : plainError(e), ' ', h('button', { class: 'btn', type: 'button', onclick: tryAgain }, 'Try again'));
  }
  if (id !== renderId) return; // a newer navigation superseded this one
  if (view === undefined) return;                     // it went somewhere else instead
  const fresh = main.dataset.path !== path && !sibling;            // a new page fades in; redrawing the same page swaps in place
  main.classList.remove('busy');
  // Umpires in the installed app: Sign out at the foot of the Profile tab (the top bar has no account button for them).
  if (isAppMode() && S.user && !S.isAdmin && path === '/profile' && view instanceof Node) view = h('div', {}, view, accountList({ email: S.user.email, report: () => openFeedback(ctx), owner: S.owner, signOut: appSignOut, switchTo: switchable().map(o => ({ org: o, onclick: () => chooseOrg(o.id) })) }));
  if (keepKey && view instanceof Node && !(view.matches && view.matches('.notice'))) {
    pages.set(keepKey, { view, at: Date.now(), ver: S.store.dataVersion });      // as of now: saves made while the page loaded (a fixtures sync) do not count against it
    if (pages.size > 20) pages.delete(pages.keys().next().value);
  } else if (keepKey) pages.delete(keepKey);
  if (background) {
    // The page on screen is never redrawn behind the person's back. If the data has really changed they are offered a
    // Refresh to tap when they are ready.
    const cur = main.firstElementChild;
    if (view instanceof Node && !(view.matches && view.matches('.notice')) && main.dataset.path === path && cur && cur.outerHTML !== view.outerHTML) {
      // The app just opened and they have not touched it yet: brought up to date quietly in place.
      // Otherwise someone else changed it while they were looking: offered, never forced.
      const a = document.activeElement;
      const quietly = (quiet === 'auto' || (quiet === 'launch' && !touchedSince(launchAt))) && !typed && !document.querySelector('dialog[open], .ask-back')
        && !(a && main.contains(a) && a.matches('input, textarea, select'));
      if (quietly) { const y = scrollY; setChildren(main, view); afterRender(main, header, isLanding(routePath())); scrollTo(0, y); }
      // Busy on it (typing, a choice in focus): left alone; the fresh copy is kept for the next visit.
    }
    return;
  }
  if (sibling && view instanceof Node) keepBannerPhoto(main, view);
  if (sibling) main.classList.remove('enter');         // the old page's fade-in would play again on the new content
  setChildren(main, view);
  noBar(!!main.querySelector(':scope > .site-page, :scope > .auth'));
  main.dataset.path = path;
  shownNow();
  if (quiet !== true) telemetry.screen(path, Date.now() - asked);
  if (fresh) { main.classList.remove('enter'); main.classList.toggle('deeper', !isTopPage(path, S.isAdmin)); void main.offsetWidth; main.classList.add('enter'); }
  if (isAppMode() && S.user && !(view instanceof Node && view.matches && view.matches('.notice.warn'))) rememberTab(routePath(), S.isAdmin);
  paintBar();
  restoreScroll(path);
  checkNewDates();
  if (isAppMode() && !launching) setTimeout(prewarmTabs, 400);       // the other tabs, made ready while the person looks at this one
  warmReportsSoon();
  entered(view);
}
// Match Reports reads the most (every game, then the week's reports), so an officer's first visit waited the longest. Once the page
// on screen is drawn, those reads are made quietly (once for each sign-in and association), so the tab opens at once. The list of
// reports is checked again behind the scenes when it was read a while before the click (see views-reports.js).
let reportsWarmFor = '';
function warmReportsSoon() {
  if (!S.user || !S.org || !S.isAdmin || !S.store || S.store.mode !== 'supabase' || !canOpen(S, '/reports')) return;
  if (navigator.connection && navigator.connection.saveData) return;
  const who = `${S.user.email}|${S.org.id}`;
  if (reportsWarmFor === who) return;
  reportsWarmFor = who;
  setTimeout(() => { if (S.store) warmReports(S.store).catch(() => {}); }, 1500);
}

// Coming back to a page (Back, a back link, a menu link) returns to where it was left. Kept in memory
// only, so a refresh or a new browser starts at the top.
const scrollAt = new Map();
let shownPath = null;
window.addEventListener('scroll', () => { if (shownPath) scrollAt.set(shownPath, window.scrollY); }, { passive: true });
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
let userScrolled = false;                             // the person scrolled themselves: stop restoring
for (const ev of ['wheel', 'touchstart', 'keydown', 'mousedown']) window.addEventListener(ev, () => { userScrolled = true; }, { passive: true });
function restoreScroll(path) {
  const y = scrollAt.get(path) || 0;
  shownPath = path;
  userScrolled = false;
  window.scrollTo(0, y);
  if (Math.abs(window.scrollY - y) < 2) return;
  // A page that fills in after it is shown (fixtures loading, say): try again once it is long enough.
  let tries = 0;
  const again = () => {
    if (shownPath !== path || userScrolled || tries++ > 30) return;
    window.scrollTo(0, y);
    if (Math.abs(window.scrollY - y) >= 2) setTimeout(again, 100);
  };
  setTimeout(again, 100);
}

// An umpire back in the app after a while: their Appointments and Availability read again and updated in place.
async function umpireCatchUp() {
  if (S.store.clearMemory) S.store.clearMemory();
  const who = S.user && S.org ? `${S.user.email}|${S.org.id}|` : '';
  pages.delete(who + '/appointments');
  if (routePath() === '/appointments') await render('auto');
  prewarmTabs();
}

// Saving over someone else's change (see withReadCache in store-supabase.js).
function askConflict({ lines, by }) {
  const msg = [`${by || 'Someone else'} changed this after you opened it.`, ...lines,
    isAppMode() ? 'Save yours anyway, or reload to see theirs?' : 'OK saves yours anyway. Cancel reloads the page to show theirs.'].join('\n\n');
  return ask(msg, { ok: 'Save anyway', cancel: 'Reload', title: 'Changed by someone else' }).then(go => {
    if (!go) setTimeout(() => { pages.clear(); if (S.store.refreshData) S.store.refreshData(); render(true); }, 0);
    return go;
  });
}
// Saved, and someone else's other changes came in with it: the page is drawn again to show both.
function showMerged() { if (S.user && !typed && !hasUnsaved()) { pages.clear(); render(true); } }

// The launch screen of the installed app: the sign-in photo with the app icon (in a circle, as a phone masks it), a ring spinning round it, until its pages are ready.
let launching = false, launchCap = 0;
function startLaunch() {
  if (launching) return;
  launching = true;
  // boot.js has normally put it up already, from the very start; otherwise it is drawn here.
  if (!document.getElementById('launch')) document.body.append(h('div', { id: 'launch', 'aria-hidden': 'true' },
    h('span', { class: 'launch-logo' }, h('img', { src: '/img/brand/app-icon-maskable-192.png', alt: '', width: 96, height: 96 }), h('span', { class: 'launch-ring' }))));
  launchCap = setTimeout(endLaunch, 8000);           // whatever happens, the app appears
}
function endLaunch() {
  clearTimeout(launchCap);
  if (!launching) { const early = document.getElementById('launch'); if (early) early.remove(); return; }       // the one boot.js drew, if the start failed before this
  launching = false;
  const el = document.getElementById('launch');
  if (el) { el.classList.add('gone'); setTimeout(() => el.remove(), 250); }
}
document.addEventListener('touchstart', () => {}, { passive: true });    // lets iPhone show the pressed look on a tap
async function boot() {
  // index.html already shows the loading ring: leave it, so nothing changes until the first page is ready.
  try {
    if (CONFIG.supabase && CONFIG.supabase.url) {
      const { createSupabaseStore } = await import('./store-supabase.js');
      S.store = await createSupabaseStore(CONFIG.supabase, { watch: telemetry });
      telemetry.connect(S.store.logUsage);
    } else S.store = createDemoStore();
    if (!S.store.playhq && typeof window.__tuTestPlayhq === 'function') S.store.playhq = window.__tuTestPlayhq;   // the browser tests' stand-in fixture service
    // Installed app: the logo stays up until everything is ready (see onAuth below).
    if (isAppMode()) startLaunch(); else document.getElementById('launch')?.remove();       // (boot.js draws it only where this says yes)
    S.store.onConflict = askConflict;
    S.store.onMerged = showMerged;
    S.store.onSaved = at => { savedAt = Math.min(savedAt || at, at); offlineNote(); };
    await S.store.init();
  } catch (e) {
    console.error(e);
    endLaunch();
    setChildren(main, h('div', { class: 'notice err' }, h('strong', {}, 'Could not start. '), plainError(e)));
    return;
  }
  const entry = () => (history.state && history.state.idx) || 0;
  let at = entry();                                      // which history entry is on screen
  window.addEventListener('route', () => { at = entry(); if (waiting) { typed = false; backOnline(); } else render(); });      // (waiting: what they were doing is left now)
  window.addEventListener('popstate', () => {
    const left = main.dataset.path, was = at;            // Back or Forward off a page with unsaved changes: put it back and ask
    at = entry();
    if (!hasUnsaved() || !left || left === routePath()) {
      // Installed app: the phone's own Back goes up one screen too, like the arrow in the top bar.
      if (isAppMode() && S.user && left && left !== routePath() && at < was && !isTopPage(left, S.isAdmin)) {
        const up = parentOf(left, S.isAdmin);
        if (!isUp(routePath(), up)) history.replaceState(history.state, '', up);
      }
      render(); return;
    }
    history.pushState({ inApp: true, from: location.pathname, idx: at + 1, anchor: null }, '', left);
    at = entry();
    leaveUnsaved().then(ok => { if (ok) history.back(); });
  });
  window.addEventListener('beforeunload', e => { if (hasUnsaved()) { e.preventDefault(); e.returnValue = ''; } });      // closing or reloading the tab
  // Links inside the app change the page without reloading it.
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href^="/"]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.getAttribute('href').startsWith('//')) return;
    e.preventDefault(); if (a.getAttribute('href') !== location.pathname) a.classList.add('nav-pending'); navigate(a.getAttribute('href'));
  });
  // Coming back to the officer's pages (another tab, the phone unlocked): redraw, so choices and
  // pull-outs made meanwhile are applied to the board without a manual refresh.
  // Only the pages that show live allocation data, and never over something half done: a chosen file, typed or
  // pasted text, a changed drop-down, an open dialog or an unsaved form would be lost.

  // Something typed, pasted or chosen as a file since the page was drawn (drop-downs on the board save at once).
  main.addEventListener('input', e => { if (e.target.matches('textarea, input:not([type=checkbox]):not([type=radio]), input[type=file]')) typed = true; }, true);
  main.addEventListener('change', e => { if (e.target.matches('input[type=file]')) typed = true; }, true);
  const busyHere = () => typed || hasUnsaved() || !!document.querySelector('dialog[open]');
  // Nothing is read again on its own, on the website or in the app (a save checks the latest first). Two exceptions, both on coming
  // back: match reports, join requests and pull-outs when they were read a while ago; and an umpire coming back to the app after 15 minutes or more gets My Appointments brought up to date by
  // itself, so a new or changed appointment shows. (My Availability is theirs to change: never re-read.)
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (!S.user || !S.org || busyHere()) return;
    entered(main.firstElementChild);                   // a list others add to, if it was read a while ago (js/fresh.js)
    if (!isAppMode()) return;
    if (!S.isAdmin && hiddenAt && Date.now() - hiddenAt >= 15 * 60000) umpireCatchUp();
  });
  try { await S.store.completeLink(async () => prompt('To finish signing in, please type the email address the link was sent to:')); }
  catch (e) { if (e && e.signInLink) S.linkProblem = e.message; else toast('Sign-in problem: ' + plainError(e), 'err'); }
  // If starting takes far too long (a network that never answers, say), say so instead of showing "Starting..." for ever.
  let started = false;
  const slow = setTimeout(() => {
    if (started) return;
    setChildren(main, h('div', { class: 'card narrow' }, h('h2', {}, 'This is taking longer than it should'),
      h('p', { class: 'muted' }, 'Your signal may be weak, or Square Ump is not answering.'),
      h('p', {}, h('button', { class: 'btn primary', type: 'button', onclick: () => location.reload() }, 'Try again'))));
  }, 20000);
  let loading = null, authSeen = false, lastWho = null, opened = false, starting = false;
  // The sign-in is kept on this device but has run out, and can't be renewed without a signal: their own pages from the saved copy
  // (savedFetch), and nothing else. No server is asked, nothing can be changed, and no admin page opens. Renewed: the app starts afresh.
  const live = S.store;
  const openSaved = async why => {
    const kept = !savedOpen && !authSeen && !SITE && live.getKeptPerson && live.getKeptPerson();
    if (!kept || savedFor() !== kept.email) return false;
    savedOpen = true; swTrouble = why === 'server'; S.live = live;
    const { createSupabaseStore } = await import('./store-supabase.js');
    S.store = await createSupabaseStore(CONFIG.supabase, { saved: kept });
    S.store.onSaved = live.onSaved;
    offlineNote();
    await begin({ email: kept.email }, Promise.resolve());
    return true;
  };
  live.onNoSignal = why => { openSaved(why).catch(e => console.error(e)); };
  if (!navigator.onLine) live.onNoSignal();
  live.onAuth(async user => {
    if (savedOpen) { if (user) freshStart(); else if (!live.storedSession()) { await clearOfflineData(); freshStart('/'); } return; }
    if (!user && live.storedSession && live.storedSession() && await openSaved()) return;
    // The auth library re-announces the same person when the tab regains focus: reloading then would blank the association mid-draw.
    if (user && S.user && S.user.email === user.email && (S.org || S.isAdmin || S.umpire)) return;
    // Someone signed in, or out, after the app had started: start afresh. (The same person announced again is not a change.)
    const who = user ? user.email : null;
    const cleared = keepOfflineFor(user, !user && !!(S.store.storedSession && S.store.storedSession()));
    if (authSeen && who !== lastWho) { await cleared; freshStart(user ? undefined : '/'); return; }
    if (authSeen && starting) return;                 // the library says it twice as the app opens: it is being loaded already
    authSeen = true; lastWho = who; starting = true;
    try { await begin(user, cleared); } finally { starting = false; }
  });
  async function begin(user, cleared) {
    const mine = loading = (async () => {
      await cleared;
      const terms = user ? termsState(S.store, user.email, s => { S.terms = s; render(); }) : 'ok';       // asked alongside; the device remembers an 'ok'
      try { await loadUser(user); } catch (e) { console.error('loading the account failed', e); }
      S.terms = await terms;
      // The start-up answer says which Terms apply. Others than this device remembers as agreed: looked at again, which most days asks nothing.
      const said = user && S.store.legalAtStart && S.store.legalAtStart();
      if (said) { useLegal(said); if (S.terms === 'ok') S.terms = await termsAgain(S.store, user.email); }
    })();
    await mine;
    if (S.store.endStart) S.store.endStart();
    if (mine !== loading) return;                     // a newer sign-in or sign-out has taken over
    started = true; clearTimeout(slow);
    if (S.user && !opened) { opened = true; if (S.store.track && !telemetry.opened(Math.round(performance.now()))) S.store.track('app_open', S.org ? S.org.id : null); }      // one count per start
    await render();                                   // always draw a page, even if part of the account failed to load
    begun = true;
    if (launching) {
      // Installed app: the logo goes once the first page is drawn; the other tabs are made ready behind it, and
      // a tab tapped before then simply loads. A short grace (never longer) lets the quick ones be ready.
      await Promise.race([S.terms === 'ok' || !S.user ? prewarmTabs() : null, new Promise(r => setTimeout(r, 1200))]);
      // A newer version is being saved: keep the launch screen up until the app has switched to it (the page then restarts on
      // it, behind the same screen), instead of landing and being thrown back to the launch screen a moment later.
      if (await Promise.race([newVersionComing(), new Promise(r => setTimeout(() => r(false), 1500))])) await new Promise(r => setTimeout(r, 6000));
      endLaunch();
      setTimeout(prewarmTabs, 400);                   // anything a save during the launch left out
    }
  }
}

watchFields();
boot();
window.__pdca = { S, go, render }; // handy for debugging in the browser console
