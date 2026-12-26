// "Report a Bug or Suggestion": the form anyone signed in can send, and the Feedback page where the platform owner reads them.
// Nothing is read until the form or the page is opened. Who sent it and when are filled in by the database.

import { h, setChildren, popup, busy, toast, titleBar, emptyState, routePath } from './ui.js';
import { fmtWhen } from './logic.js';
import { isAppMode } from './app-shell.js';

const PAGES = [[/^\/allocate|^\/past/, 'Allocate'], [/^\/round\/[^/]+\/availability/, 'Round availability'], [/^\/round\/[^/]+\/report/, 'Round report'], [/^\/round\//, 'Assign board'],
  [/^\/availability/, 'Availabilities'], [/^\/reports/, 'Match reports'], [/^\/report\//, 'Match report'], [/^\/members/, 'Members'], [/^\/member\//, 'Member profile'], [/^\/meetings?/, 'Meetings'],
  [/^\/checkin/, 'Meeting check-in'], [/^\/settings/, 'Settings'], [/^\/appointments/, 'My appointments'], [/^\/my/, 'My availability'], [/^\/stats/, 'My statistics'], [/^\/profile/, 'My profile'],
  [/^\/associations|^\/join/, 'Join an association'], [/^\/more/, 'More'], [/^\/feedback/, 'Feedback']];
export const pageName = path => (PAGES.find(([re]) => re.test(path)) || [0, 'Home'])[1];
// The address helps to find the same round or setting; not for a check-in link, which carries that meeting's code.
export const pageDetail = path => (/^\/checkin/.test(path) ? pageName(path) : `${pageName(path)} (${path})`).slice(0, 200);

/** What they are using, in a few words: "iPhone, Safari, installed app, 390 × 844". */
export function deviceName(ua, { app = false, width = 0, height = 0, touchMac = false } = {}) {
  const kind = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || touchMac ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
    : /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'Unknown device';
  const browser = /Edg/.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return [kind, browser, app && 'installed app', width && `${width} × ${height}`].filter(Boolean).join(', ');
}
const appVersion = () => fetch('/version.json').then(r => r.json()).then(v => String(v.sha || '').slice(0, 7)).catch(() => '');

let draft = null;                                              // what they typed, kept if the pop-up is closed before Send
export function openFeedback({ store, S }) {
  const path = routePath(), at = draft || (draft = { kind: 'bug', message: '' });
  const KINDS = { bug: ['Something isn’t working', 'What happened, and what did you expect?'], idea: ['I have a suggestion', 'What would make Square Ump better?'] };
  const text = h('textarea', { rows: 5, required: true, minlength: 3, maxlength: 4000, value: at.message, oninput: () => { at.message = text.value; } });
  const ask = h('span', {}), kinds = h('div', { class: 'fb-kinds', role: 'group', 'aria-label': 'What is it about?' });
  const draw = () => {
    ask.textContent = KINDS[at.kind][1];
    setChildren(kinds, Object.entries(KINDS).map(([k, [label]]) => h('button', { type: 'button', class: 'filter-chip' + (at.kind === k ? ' on' : ''), 'aria-pressed': String(at.kind === k), onclick: () => { at.kind = k; draw(); } }, label)));
  };
  draw();
  const send = h('button', { type: 'submit', class: 'btn primary' }, 'Send');
  const form = h('form', { onsubmit: busy(send, async e => {
    e.preventDefault();
    const mac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;       // an iPad says it is a Mac
    const kind = at.kind;
    try {
      await store.sendFeedback({ kind, message: text.value.trim(), name: ((S.umpire && S.umpire.name) || '').slice(0, 120) || null, association_id: (S.org && S.org.id) || null, page: pageDetail(path),
        device: deviceName(navigator.userAgent, { app: isAppMode(), width: innerWidth, height: innerHeight, touchMac: mac }), version: await appVersion() });
    } catch (err) {
      if (err.code === '42501') { toast('That could not be sent. You can send up to 10 reports a day.', 'err'); return; }
      throw err;
    }
    draft = null;
    p.close();
    const done = popup('fb-pop', 'Thank you', h('div', { class: 'fb-done' }, h('span', { class: 'fb-tick', 'aria-hidden': 'true' }, '✓'),
      h('p', {}, h('strong', {}, `Your ${kind === 'bug' ? 'report' : 'suggestion'} has been sent.`)), h('p', { class: 'muted' }, 'We read every one, and may email you if we need to know more.'),
      h('button', { type: 'button', class: 'btn primary', onclick: () => done.close() }, 'Done')));
  }) },
  kinds,
  h('label', {}, ask, text),
  h('p', { class: 'fb-with' }, h('strong', {}, 'Sent with it: '), ['your name and email', `this page (${pageName(path)})`, S.org && S.org.name, 'device type', 'app version'].filter(Boolean).join(', '), '. The Square Ump team may email you about it.'),
  h('div', { class: 'fb-foot' }, h('button', { type: 'button', class: 'btn', onclick: () => p.close() }, 'Cancel'), send));
  const p = popup('fb-pop', 'Report a bug or suggestion', form);
}

// ---------- the platform owner's page ----------
const STATUS = [['new', 'New'], ['planned', 'Planned'], ['fixed', 'Fixed'], ['closed', 'Closed']];
const KIND = { bug: 'Bug', idea: 'Suggestion' };
let tab = 'new';                                               // the tab they left it on

export async function viewFeedback(ctx) {
  const { store, S } = ctx;
  const list = await store.listFeedback();
  const root = h('div', { class: 'feedback-page su-redesign' });
  const tabs = h('nav', { class: 'su-tabs', 'aria-label': 'Reports by status' }), body = h('div', {});
  const draw = () => {
    setChildren(tabs, STATUS.map(([k, label]) => h('button', { type: 'button', class: 'su-tab' + (k === tab ? ' on' : ''), 'aria-pressed': String(k === tab), onclick: () => { tab = k; draw(); } },
      label, h('span', { class: 'fb-n' }, String(list.filter(f => f.status === k).length)))));
    const here = list.filter(f => f.status === tab);
    setChildren(body, here.length ? h('section', { class: 'card fb-card' }, h('ul', { class: 'plain rep-list' }, here.map(row)))
      : emptyState(tab === 'new' ? 'Nothing new' : 'Nothing here', tab === 'new' ? 'Bug reports and suggestions people send will show here.' : 'Reports you give this status will show here.'));
  };
  const row = f => h('li', {}, h('button', { type: 'button', class: 'rep-row', onclick: () => openReport(f) },
    h('span', { class: 'rep-who' }, h('strong', { class: 'fb-line' }, f.message), h('span', { class: 'muted small' }, [f.name !== f.email && f.name, f.email, f.orgName, fmtWhen(f.at)].filter(Boolean).join(' · '))),
    h('span', { class: `fb-type ${f.kind}` }, KIND[f.kind])));
  const openReport = f => {
    const status = h('select', {}, STATUS.map(([k, label]) => h('option', { value: k, selected: k === f.status }, label)));
    const notes = h('textarea', { rows: 2, maxlength: 4000, value: f.notes });
    const save = h('button', { type: 'submit', class: 'btn primary' }, 'Save');
    const kv = (k, v) => v && [h('dt', {}, k), h('dd', {}, v)];
    const mail = `mailto:${f.email}?subject=${encodeURIComponent('Your Square Ump ' + (f.kind === 'bug' ? 'report' : 'suggestion'))}&body=${encodeURIComponent('\n\n> ' + f.message.slice(0, 600).replace(/\n/g, '\n> '))}`;
    const p = popup('fb-pop', KIND[f.kind], h('form', { onsubmit: busy(save, async e => {
      e.preventDefault();
      await store.updateFeedback(f.id, { status: status.value, notes: notes.value.trim() });
      f.status = status.value; f.notes = notes.value.trim();
      if (S.owner) S.owner.waiting = list.filter(x => x.status === 'new').length;
      p.close(); draw(); ctx.redrawHeader(); toast('Saved', 'ok');
    }) },
    h('p', { class: 'fb-text' }, f.message),
    h('dl', { class: 'fb-kv' }, kv('From', [f.name, f.email].filter(Boolean).join(' · ')), kv('Association', f.orgName), kv('Page', f.page), kv('Device', f.device), kv('App version', f.version), kv('Sent', fmtWhen(f.at))),
    h('label', {}, 'Status', status),
    h('label', {}, 'My notes (only you see these)', notes),
    h('div', { class: 'fb-foot' }, h('a', { class: 'btn', href: mail }, 'Reply by email'), save)));
  };
  draw();
  root.append(...titleBar({ title: 'Feedback' }), tabs, body);
  return root;
}
