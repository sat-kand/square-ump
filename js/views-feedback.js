// "Report a Bug or Suggestion": the form anyone signed in can send, and the Feedback page where the platform owner reads them.
// Nothing is read until the form or the page is opened. Who sent it and when are filled in by the database.

import { h, setChildren, popup, busy, toast, titleBar, emptyState, routePath, copyText, markFields } from './ui.js';
import { fmtWhen } from './logic.js';
import { isAppMode } from './app-shell.js';
import { kindOf, plainError } from './errors.js';
import { telemetry, BUILD } from './telemetry.js';
import { deviceInfo } from './device.js';

const PAGES = [[/^\/allocate|^\/past/, 'Allocate'], [/^\/round\/[^/]+\/availability/, 'Round availability'], [/^\/round\/[^/]+\/report/, 'Round report'], [/^\/round\//, 'Assign board'],
  [/^\/availability/, 'Availabilities'], [/^\/reports/, 'Match reports'], [/^\/report\//, 'Match report'], [/^\/members/, 'Members'], [/^\/member\//, 'Member profile'], [/^\/meetings?/, 'Meetings'],
  [/^\/checkin/, 'Meeting check-in'], [/^\/settings/, 'Settings'], [/^\/appointments/, 'My appointments'], [/^\/my/, 'My availability'], [/^\/stats/, 'My statistics'], [/^\/profile/, 'My profile'],
  [/^\/associations|^\/join/, 'Join an association'], [/^\/more/, 'More'], [/^\/feedback/, 'Feedback']];
export const pageName = path => (PAGES.find(([re]) => re.test(path)) || [0, 'Home'])[1];
// The address helps to find the same round or setting; not for a check-in link, which carries that meeting's code.
export const pageDetail = path => (/^\/checkin/.test(path) ? pageName(path) : `${pageName(path)} (${path})`).slice(0, 200);

/** What they are using, in a few words: "iPhone, Safari, installed app, 390 × 844". */
export function deviceName(ua, { app = false, width = 0, height = 0, touchMac = false } = {}) {
  const d = deviceInfo(ua, { touchMac }), kind = { iOS: 'iPhone', iPadOS: 'iPad', Android: `Android ${d.form}`, macOS: 'Mac', ChromeOS: 'Chromebook', Other: 'Unknown device' }[d.os] || d.os;
  return [kind, d.browser !== 'Other' && d.browser, app && 'installed app', width && `${width} × ${height}`].filter(Boolean).join(', ');
}
const SUPPORT = 'support@squareump.com.au';

// The technical details in words, so whoever ticks the box sees all of it first.
const RESULT = { ok: 'done', nothing: 'nothing changed', refused: 'refused', invalid: 'not accepted', network: 'no connection', unknown: 'no answer', failed: 'failed', stopped: 'stopped' };
const words = x => String(x || '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const agoOf = s => (s < 60 ? `${s} s before` : `${Math.round(s / 60)} min before`);
export const trailLine = x => [agoOf(x.ago || 0), x.what === 'fault' ? `error: ${x.name}` : (x.what === 'screen' ? 'opened ' : '') + words(x.name), x.what === 'save' && (RESULT[x.result] || (x.result === 'ok' ? 'saved' : 'not saved')), x.code, x.place].filter(Boolean).join(' · ');
// changes: what each of those saves did, by its number in the change history. Nothing there is only told as "nothing changed" when the history
// covers that save and reaches back to it; otherwise it says what cannot be told, and when the record itself was last kept where that is known.
const NOT_IN_HISTORY = /^(saveAvailability|saveProfile|setMyMeetingReply|checkInMeeting|joinMeetingOnline|uploadLogo|removeLogo|acceptTerms)$/;
export function changed(x, r) {
  const c = (r.changes || []).filter(y => y.op_id === x.op); if (c.length) return c.map(y => `${y.rows} ${words(y.table)} ${{ INSERT: 'added', UPDATE: 'changed', DELETE: 'removed' }[y.action] || words(y.action)}`).join(', ');
  const at = Date.parse(r.at) - (x.ago || 0) * 1000, kept = Date.parse((r.last_kept || {})[x.name] || '');
  if (NOT_IN_HISTORY.test(x.name)) return 'not in the change history' + (!kept ? '' : kept >= at - 120000 ? `; the record was last kept at ${fmtWhen(r.last_kept[x.name])}: by this save or a later one` : `; the record was last kept at ${fmtWhen(r.last_kept[x.name])}, before this`);
  if (!r.history_from || Date.parse(r.history_from) > at) return 'too long ago for the change history';
  if (r.unnumbered) return `none found under its number; ${r.unnumbered} change${r.unnumbered === 1 ? '' : 's'} of theirs around then had no number`;
  return ['ok', 'unknown'].includes(x.result) ? 'no change found in the history' : 'no change found';
}
const trailList = (d, r) => h('ul', { class: 'plain fb-trail' }, (d.trail || []).slice().reverse().map(x => h('li', {}, trailLine(x), r && x.what === 'save' && x.op && ` · ${changed(x, r)}`)));

let draft = null;                                              // what they typed, kept if the pop-up is closed before Send
export function openFeedback({ store, S }) {
  const path = routePath(), at = draft || (draft = { kind: 'bug', message: '', press: crypto.randomUUID() });
  const details = telemetry.offers() ? telemetry.diagnostics() : null, visit = telemetry.visitId();      // as it was when they opened this: what the list below shows is what is sent
  const KINDS = { bug: ['Something isn’t working', 'What happened, and what did you expect?'], idea: ['I have a suggestion', 'What would make Square Ump better?'] };
  const text = h('textarea', { rows: 5, required: true, minlength: 3, maxlength: 4000, value: at.message, oninput: () => { at.message = text.value; } });
  const ask = h('span', {}), kinds = h('div', { class: 'fb-kinds', role: 'group', 'aria-label': 'What is it about?' });
  const draw = () => {
    ask.textContent = KINDS[at.kind][1];
    setChildren(kinds, Object.entries(KINDS).map(([k, [label]]) => h('button', { type: 'button', class: 'filter-chip' + (at.kind === k ? ' on' : ''), 'aria-pressed': String(at.kind === k), onclick: () => { at.kind = k; draw(); } }, label)));
  };
  draw();
  const send = h('button', { type: 'submit', class: 'btn primary' }, 'Send');
  const problem = h('p', { class: 'fb-problem', role: 'alert', hidden: true });
  // Theirs to choose, so never ticked for them.
  const attach = h('input', { type: 'checkbox' });
  const more = details && h('div', { class: 'fb-more' }, h('label', { class: 'fb-attach' }, attach, h('span', {}, 'Attach technical details', h('span', { class: 'muted small' }, 'Optional. Helps us find what went wrong.'))),
    h('details', {}, h('summary', {}, 'See what is attached'), h('p', { class: 'muted small' }, `Your browser and system version, the size of your screen in five steps, and what the app did just before, listed below, with a number for this visit and each save so we can find them in our records. Never what you typed, names, or anyone's details. Deleted after 30 days.`),
      details.trail.length ? trailList(details) : h('p', { class: 'muted small' }, 'Nothing has happened yet since you opened this association.')));
  const form = h('form', { onsubmit: busy(send, async e => {
    e.preventDefault();
    const mac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;       // an iPad says it is a Mac
    const kind = at.kind;
    let ref = ''; problem.hidden = true;
    try {
      ref = await store.sendFeedback({ kind, press: at.press, diagnostics: attach.checked ? details : null, visit, message: text.value.trim(), name: ((S.umpire && S.umpire.name) || '').slice(0, 120) || null, association_id: (S.org && S.org.id) || null, page: pageDetail(path),
        device: deviceName(navigator.userAgent, { app: isAppMode(), width: innerWidth, height: innerHeight, touchMac: mac }), version: BUILD.version || '' });
    } catch (err) {
      // Never "sent" without the database's answer. What they wrote stays here, and there is a way round us.
      console.error(err);
      const why = { permission: 'That could not be sent. You can send up to 10 reports a day.', network: 'Not sent: there is no connection. What you wrote is kept here, so you can try again.',
        unknown: 'No answer came back, so this may or may not have been sent. You can press Send again: it only counts once.' }[kindOf(err)] || `Not sent. ${plainError(err)}`;
      setChildren(problem, why, ' ', h('a', { href: `mailto:${SUPPORT}?subject=${encodeURIComponent('Square Ump: ' + (kind === 'bug' ? 'a problem' : 'a suggestion'))}&body=${encodeURIComponent(text.value.trim().slice(0, 1500))}` }, 'Email it instead'));
      problem.hidden = false; problem.scrollIntoView({ block: 'nearest' }); return;
    }
    draft = null;
    p.close();
    const done = popup('fb-pop', 'Thank you', h('div', { class: 'fb-done' }, h('span', { class: 'fb-tick', 'aria-hidden': 'true' }, '✓'),
      h('p', {}, h('strong', {}, `Your ${kind === 'bug' ? 'report' : 'suggestion'} has been sent.`)), ref && h('p', { class: 'fb-ref' }, 'Your reference is ', h('strong', {}, ref), ' ', h('button', { type: 'button', class: 'link', onclick: async () => { if (await copyText(ref)) toast('Copied', 'ok'); } }, 'Copy')),
      h('p', { class: 'muted' }, 'We read every one, and may email you if we need to know more.'),
      h('button', { type: 'button', class: 'btn primary', onclick: () => done.close() }, 'Done')));
  }) },
  kinds,
  h('label', {}, ask, text),
  h('p', { class: 'fb-with' }, h('strong', {}, 'Sent with it: '), ['your name and email', `this page (${pageName(path)})`, S.org && S.org.name, 'device type', 'app version'].filter(Boolean).join(', '), '. The Square Ump team may email you about it.'),
  more, problem,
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
  // The technical details of one report. Opening them is a look at someone's data, so it asks why and the database writes that down first.
  const lookInto = f => {
    const box = h('div', { class: 'fb-look' }), why = h('input', { maxlength: 200, value: f.ref, onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); open.click(); } } });
    const open = h('button', { type: 'button', class: 'btn small' }, 'Open');
    open.onclick = busy(open, async () => {
      if (!markFields([why.value.trim().length < 3 && [why, 'Say why, in a few words']].filter(Boolean))) return;
      const r = await store.supportReport(f.ref, why.value.trim()), d = r.details;
      setChildren(box, h('h3', {}, 'Technical details'),
        d ? [h('p', { class: 'muted small' }, [d.os && `${d.os} ${d.osMajor || ''}`.trim(), d.browser && `${d.browser} ${d.browserMajor || ''}`.trim(), d.form, d.mode, d.env, d.version, d.online === false && 'no signal'].filter(Boolean).join(' · ')), trailList(d, r)] : h('p', { class: 'muted small' }, 'None were attached, or they were more than 30 days old.'),
        r.faults.length > 0 && [h('h3', {}, 'Errors in that visit'), h('ul', { class: 'plain fb-trail' }, r.faults.map(x => h('li', {}, [x.error || x.kind, x.code, words(x.op), x.screen && `on ${words(x.screen)}`, `seen ${x.seen} time${x.seen === 1 ? '' : 's'} in all, first in ${x.first_version || 'an unknown version'}`].filter(Boolean).join(' · '), x.stack && h('pre', {}, x.stack))))]);
    });
    setChildren(box, h('label', {}, 'Technical details: why are you opening them?', why), h('p', { class: 'muted small' }, 'This is written in the change history.'), open);
    return box;
  };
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
    h('dl', { class: 'fb-kv' }, kv('From', [f.name, f.email].filter(Boolean).join(' · ')), kv('Association', f.orgName), kv('Page', f.page), kv('Device', f.device), kv('App version', f.version), kv('Sent', fmtWhen(f.at)), kv('Reference', f.ref)),
    f.ref && f.kind === 'bug' && lookInto(f),
    h('label', {}, 'Status', status),
    h('label', {}, 'My notes (only you see these)', notes),
    h('div', { class: 'fb-foot' }, h('a', { class: 'btn', href: mail }, 'Reply by email'), save)));
  };
  draw();
  root.append(...titleBar({ title: 'Feedback' }), tabs, body);
  return root;
}
