// Meetings: admins call a meeting (in person, online or both);
// members see it on My Appointments with a notice, and can send an apology (or reply in person / online when the
// admin asks). Attendance is recorded by the members themselves: scanning the meeting's printed check-in sheet at
// the venue, or joining online through the app. No roll call; an admin changes a member's line only for exceptions.
// The rules are in meetings.js; the database checks the same (supabase/migrations/0018_meetings.sql).

import { telemetry } from './telemetry.js';
import { h, setChildren, toast, busy, popup, ask, markFields, pageBanner, titleBar, sectionHead, isNetworkError, emptyState } from './ui.js';
import { plainError } from './errors.js';
import { mainOrigin } from './sites.js';
import { fmtDay } from './logic.js';
import { nowIn, orgZone } from './reports.js';
import { can } from './perms.js';
import { logo } from './brand.js';
import { minutesPanel } from './views-minutes.js';
import { orgTile, orgLabel } from './org-logo.js';
import { MODES, STATUS, phase, windowOf, hasVenue, hasOnline, attendanceLines, tally, checkinUrl,
  record, invitedMembers, isInvited, fmtTime, meetingProblems, nameOf, statusOf, running, started } from './meetings.js';
import { saveMeetingPdf, logoPicture, letterhead, longDate } from './meeting-pdf.js';

const whenLine = m => `${fmtDay(m.date)} · ${fmtTime(m.start)}`;
export const whereLine = m => m.mode === 'online' ? 'Online' : m.mode === 'both' ? `${m.venue} · or online` : m.venue;
export const chip = (text, kind = '') => h('span', { class: `mt-chip ${kind}`.trim() }, text);
const STATUS_KIND = { in_person: 'ok', online: 'blue', apology: 'amber', absent: 'red', pending: '' };
const field = (label, input, hint) => h('label', { class: 'mt-field' }, h('span', { class: 'mt-label' }, label, hint ? h('span', { class: 'muted' }, ' ' + hint) : null), input);
const seg = (options, value, onPick) => {
  const box = h('div', { class: 'mt-seg', role: 'radiogroup' });
  const draw = v => setChildren(box, options.map(([k, label]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(k === v), class: k === v ? 'on' : '', onclick: () => { draw(k); onPick(k); } }, label)));
  draw(value);
  return box;
};
export const minutesItems = items => h('div', { class: 'mt-min-read' }, items.map(i => h('div', {}, h('h4', {}, i.title), i.text ? h('p', { class: 'mt-text' }, i.text) : null)));
const nowOf = org => nowIn(orgZone(org));

// ===================================================== admins =====================================================

const minutesChip = state => state === 'published' ? chip('Minutes published', 'ok') : state === 'review' ? chip('Minutes for review', 'amber') : chip('No minutes');
// Meetings: the ones to come, then the ones held, newest first.
const MEETINGS_FOCUS = '90% 50%';
export async function viewMeetings(ctx) {
  const { store, S } = ctx;
  const [meetings, rows, minutes] = await Promise.all([store.listMeetings(), store.listMeetingAttendance(null), store.listMinutes().catch(e => { console.warn('minutes', e); return null; })]);
  const now = nowOf(S.org);
  const attendedBy = new Map();
  for (const r of rows) if (['in_person', 'online'].includes(statusOf(r, 'over'))) attendedBy.set(r.meetingId, (attendedBy.get(r.meetingId) || 0) + 1);
  const ahead = meetings.filter(m => phase(m, now) !== 'over').sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const held = meetings.filter(m => phase(m, now) === 'over');
  const row = m => {
    const ph = phase(m, now);
    return h('li', {}, h('a', { class: 'mt-row', href: `/meeting/${encodeURIComponent(m.id)}` },
      h('span', { class: 'mt-row-date' }, fmtDay(m.date)),
      h('span', { class: 'mt-row-main' }, h('strong', {}, m.title), h('span', { class: 'muted small' }, `${whereLine(m)} · ${fmtTime(m.start)}${ph === 'over' ? ` · ${attendedBy.get(m.id) || 0} attended` : ''}`)),
      ph === 'open' ? chip(running(m, now) ? 'On now' : 'Check-in open', 'ok') : ph === 'upcoming' ? chip(m.audience === 'bearers' ? 'Office bearers' : 'Coming up', 'blue') : minutes ? minutesChip(minutes.get(m.id)) : null));
  };
  return h('div', { class: 'meetings-page su-redesign' },
    pageBanner({ title: 'Meetings', photo: 'meetings', focus: MEETINGS_FOCUS,
      tabs: h('div', { class: 'mem-bar' }, h('button', { type: 'button', class: 'btn su-btn su-btn-primary', onclick: () => meetingForm(ctx, null) }, 'New meeting')) }),
    ahead.length ? [sectionHead('Coming up'), h('ul', { class: 'plain mt-list card' }, ahead.map(row))] : null,
    held.length ? [sectionHead('Held'), h('ul', { class: 'plain mt-list card' }, held.map(row))] : null,
    !meetings.length ? emptyState('No meetings yet', 'Call a meeting and your members see it on My Appointments. They check in by scanning the printed sheet at the venue, or by joining online through Square Ump.',
      h('button', { type: 'button', class: 'btn su-btn su-btn-primary', onclick: () => meetingForm(ctx, null) }, 'New meeting')) : null);
}

// New meeting, or changing one.
function meetingForm(ctx, old) {
  if (!old) telemetry.begin('meeting_started', undefined, { again: true });
  const { store, S, go } = ctx;
  const m = old ? { ...old } : { title: '', date: '', start: '19:30', mode: 'in_person', venue: '', link: '', audience: 'all', agenda: '', askReply: false, newId: crypto.randomUUID().replaceAll('-', '') };
  const els = {};
  const input = (k, attrs = {}) => (els[k] = h('input', { value: m[k] || '', oninput: e => { m[k] = e.target.value; }, ...attrs }));
  const venue = field('Where', input('venue', { maxlength: 200 }));
  const link = field('Online meeting link', input('link', { type: 'url', maxlength: 500 }));
  const showWhere = () => { venue.hidden = !hasVenue(m); link.hidden = m.mode === 'in_person'; };
  const err = h('p', { class: 'mt-err', role: 'alert', hidden: true });
  const save = h('button', { type: 'button', class: 'btn primary' }, old ? 'Save changes' : 'Call meeting');
  save.onclick = busy(save, async () => {
    err.hidden = true;
    if (!markFields(meetingProblems(m, nowOf(S.org), old).map(([k, why]) => [els[k], why]))) return;
    try {
      const id = await store.saveMeeting(m);
      pop.close();
      toast(old ? 'Meeting changed' : 'Meeting called. Your members see it on My Appointments.', 'ok');
      go(`/meeting/${encodeURIComponent(id)}`, old ? { replace: true } : undefined);
    } catch (e) { console.error(e); err.textContent = plainError(e); err.hidden = false; }
  });
  const pop = popup('mt-form', old ? 'Change meeting' : 'New meeting',
    field('Title', input('title', { maxlength: 120, required: true })),
    h('div', { class: 'mt-3' }, field('Date', input('date', { type: 'date', required: true, ...(old ? {} : { min: nowOf(S.org).date }) })), field('Starts', input('start', { type: 'time', required: true }))),
    h('div', { class: 'mt-field' }, h('span', { class: 'mt-label' }, 'How'), seg([['in_person', 'In person'], ['online', 'Online'], ['both', 'Both']], m.mode, v => { m.mode = v; showWhere(); })),
    venue, link,
    h('div', { class: 'mt-field' }, h('span', { class: 'mt-label' }, "Who's invited"), seg([['all', 'All members'], ['bearers', 'Office bearers']], m.audience, v => { m.audience = v; }), h('span', { class: 'muted small' }, 'Office bearers are invited once linked to their profile in Settings.')),
    field('Agenda (optional)', h('textarea', { rows: 3, maxlength: 2000, oninput: e => { m.agenda = e.target.value; } }, m.agenda || '')),
    h('label', { class: 'mt-check' }, h('input', { type: 'checkbox', checked: !!m.askReply, onchange: e => { m.askReply = e.target.checked; } }),
      h('span', {}, 'Ask members to reply (in person, online or apology)', h('span', { class: 'muted small mt-check-hint' }, 'Off: members can still send an apology.'))),
    err,
    h('div', { class: 'mt-foot' }, h('button', { type: 'button', class: 'btn', onclick: () => pop.close() }, 'Cancel'), save));
  showWhere();
}

// One meeting: who attended, the check-in sheet, and changing a member's line for exceptions.
export async function viewMeeting(ctx, mid) {
  const { store, S, go } = ctx;
  const [meetings, umpires, rows, saved] = await Promise.all([store.listMeetings(), store.listUmpires(), store.listMeetingAttendance(mid),
    store.getMinutes(mid).catch(e => { if (isNetworkError(e)) throw e; console.warn('minutes', e); return undefined; })]);
  const m = meetings.find(x => x.id === mid);
  if (!m) return h('div', { class: 'narrow-page meeting-page su-redesign' }, ...titleBar('Meeting'), h('section', { class: 'card' }, h('p', { class: 'muted' }, 'This meeting is not here any more.')));
  const now = nowOf(S.org), ph = phase(m, now);
  const people = invitedMembers(m, umpires, S.org);
  // Someone with a line who is no longer on the list (left, or no longer an office bearer) still shows.
  for (const r of rows) if (!people.some(u => String(u.email).toLowerCase() === r.email)) { const u = umpires.find(x => String(x.email).toLowerCase() === r.email); people.push(u || { email: r.email, name: r.email }); }
  let lines = attendanceLines(people, rows, ph);
  let query = '';

  const tiles = h('div', { class: 'mt-tiles' });
  const list = h('ul', { class: 'plain mt-people' });
  const draw = () => {
    const t = tally(lines);
    setChildren(tiles,
      tile('Attended', t.attended, [hasVenue(m) && `${t.in_person} in person`, hasOnline(m) && `${t.online} online`].filter(Boolean).join(' · '), 'royal'),
      tile('Apologies', t.apology, '', 'amber'),
      ph === 'over' ? tile('Absent', t.absent, '', 'red') : tile('Not checked in', t.pending, running(m, now) ? 'Meeting is on now' : ph === 'open' ? 'Check-in is open' : 'Before the meeting', ''),
      m.askReply ? tile('Replied', t.replyInPerson + t.replyOnline, [hasVenue(m) && `${t.replyInPerson} in person`, hasOnline(m) && `${t.replyOnline} online`].filter(Boolean).join(' · '), 'ok') : null);
    const q = query.trim().toLowerCase();
    const shown = q ? lines.filter(l => nameOf(l.member).toLowerCase().includes(q) || String(l.member.email).toLowerCase().includes(q)) : lines;
    setChildren(list, shown.length ? shown.map(l => h('li', { class: 'mt-person' },
      h('span', { class: 'mt-person-name' }, nameOf(l.member), l.row && l.row.officerStatus ? h('span', { class: 'muted small' }, ' · changed by an admin') : null),
      m.askReply && l.reply && l.reply !== 'apology' ? h('span', { class: 'muted small mt-person-reply' }, `Said ${STATUS[l.reply].toLowerCase()}`) : null,
      chip(STATUS[l.status], STATUS_KIND[l.status]),
      h('button', { type: 'button', class: 'link mt-change', onclick: () => change(l) }, 'Change'))) : h('li', { class: 'muted' }, q ? 'No one matches.' : 'No members invited.'));
  };
  const change = l => {
    const pick = async status => {
      try {
        await store.setMeetingStatus(mid, l.member.email, status);
        const rest = rows.filter(r => r.email !== String(l.member.email).toLowerCase());
        const had = rows.find(r => r.email === String(l.member.email).toLowerCase()) || { meetingId: mid, email: String(l.member.email).toLowerCase(), reply: '', attended: '' };
        rows.length = 0; rows.push(...rest, { ...had, officerStatus: status || '' });
        lines = attendanceLines(people, rows, ph); draw(); pop.close();
      } catch (e) { console.error(e); toast(e, 'err'); }
    };
    const opts = [hasVenue(m) && ['in_person', 'In person'], hasOnline(m) && ['online', 'Online'], ['apology', 'Apology'], ['absent', 'Absent']].filter(Boolean);
    const pop = popup('mt-change-pop', nameOf(l.member),
      h('p', { class: 'muted small' }, 'Only for exceptions, such as a flat phone. The change is kept in the log.'),
      h('div', { class: 'mt-change-opts' }, opts.map(([k, label]) => h('button', { type: 'button', class: 'btn' + (l.status === k ? ' primary' : ''), onclick: () => pick(k) }, label))),
      l.row && l.row.officerStatus ? h('button', { type: 'button', class: 'link', onclick: () => pick(null) }, 'Undo the change (back to what they did)') : null);
  };
  draw();

  const token = hasVenue(m) ? await store.getMeetingKey(mid) : '';
  const side = h('div', { class: 'mt-side' },
    hasVenue(m) && h('section', { class: 'card' }, h('h2', {}, 'In person'),
      h('p', { class: 'muted small' }, `Print the check-in sheet and leave it at the entry desk. Members scan it with their phone camera between ${fmtTime(windowOf(m).opens.slice(11))} and ${fmtTime(windowOf(m).closes.slice(11))}.`),
      token ? h('a', { class: 'btn primary block', href: `/meeting/${encodeURIComponent(mid)}/sheet` }, 'Print check-in sheet') : h('p', { class: 'muted small' }, 'The check-in sheet is not ready. Reload the page.')),
    hasOnline(m) && h('section', { class: 'card' }, h('h2', {}, 'Online'),
      h('p', { class: 'muted small' }, 'Members join through the Join online meeting button on My Appointments, which records that they joined.'),
      h('a', { class: 'mt-link', href: m.link, target: '_blank', rel: 'noopener' }, m.link)));

  const del = async () => {
    if (!(await ask(`Delete “${m.title}”?\n\nIt goes from your members' appointments, with its attendance${saved ? ' and minutes' : ''}.`, { ok: 'Delete', danger: true }))) return;
    try { await store.deleteMeeting(mid); toast('Meeting deleted', 'ok'); go('/meetings', { replace: true }); } catch (e) { console.error(e); toast(e, 'err'); }
  };
  const who = m.audience === 'bearers' ? 'Office bearers' : 'All members';
  // The PDF: the meeting and its agenda, or once minutes are saved, who attended, who apologised and the minutes.
  // With names in it, so it is written down first, like any list taken out.
  const download = async () => {
    const had = minutes && minutes.saved();
    const names = list => list.map(l => nameOf(l.member));
    const notes = had ? { published: !!had.published_at, items: had.items, attended: names(lines.filter(l => l.status === 'in_person' || l.status === 'online')), apologies: names(lines.filter(l => l.status === 'apology')) } : null;
    try {
      const org = { name: S.org.name, logo: await logoPicture(S.org.logo), ...letterhead(S.org) };
      await store.recordExport('attendance', mid, notes ? notes.attended.length + notes.apologies.length : 0, 'pdf');
      saveMeetingPdf(m, { org, title: m.title, facts: [longDate(m.date), fmtTime(m.start), whereLine(m), m.audience === 'bearers' && who], agenda: m.agenda || '', minutes: notes });
      toast('PDF saved to your downloads', 'ok');
    } catch (e) { console.error(e); toast(e, 'err'); }
  };
  // The meeting's facts in one card (when, where, who, the agenda), then the counts, then the attendance list.
  const kv = (label, ...value) => h('div', { class: 'kv' }, h('span', { class: 'muted' }, label), h('span', {}, ...value));
  // Once it has started: Attendance and Minutes, as two tabs.
  const minutes = saved !== undefined && started(m, now) ? minutesPanel(ctx, m, saved, () => ({ attended: lines.filter(l => l.status === 'in_person' || l.status === 'online'), apologies: lines.filter(l => l.status === 'apology') })) : null;
  const attendance = h('div', {}, tiles, h('div', { class: 'mt-cols' },
    h('section', { class: 'card mt-att' }, h('div', { class: 'row-between' }, h('h2', {}, 'Attendance'),
      h('input', { type: 'search', class: 'mt-search', placeholder: 'Search members', 'aria-label': 'Search members', oninput: e => { query = e.target.value; draw(); } })),
      list),
    side));
  const tabs = h('nav', { class: 'su-tabs mt-tabs', 'aria-label': 'Meeting' });
  const show = key => {
    setChildren(tabs, [['attendance', 'Attendance'], ['minutes', 'Minutes']].map(([k, label]) => h('button', { type: 'button', class: 'su-tab' + (k === key ? ' on' : ''), 'aria-current': k === key ? 'page' : null, onclick: () => show(k) }, label)));
    attendance.hidden = key !== 'attendance'; minutes.el.hidden = key !== 'minutes';
    if (key === 'minutes') minutes.refresh();                 // the names, after a change to the attendance
  };
  if (minutes) show('attendance');
  return h('div', { class: 'meeting-page su-redesign' },
    ...titleBar({ title: m.title,
      actions: [h('button', { type: 'button', class: 'btn', onclick: () => meetingForm(ctx, m) }, 'Edit'),
        h('button', { type: 'button', class: 'btn', onclick: e => busy(e.currentTarget, download)() }, 'Download PDF'),
        h('button', { type: 'button', class: 'btn danger-text', onclick: del }, 'Delete')] }),
    h('section', { class: 'card mt-facts' },
      kv('When', whenLine(m)), kv('Where', whereLine(m)), kv('Who', who),
      m.agenda ? kv('Agenda', h('span', { class: 'mt-facts-agenda' }, m.agenda)) : null),
    ...(minutes ? [tabs, attendance, minutes.el] : [attendance]));
}
const tile = (label, n, sub, kind) => h('div', { class: `card mt-tile ${kind || ''}`.trim() }, h('span', { class: 'mt-tile-label' }, label), h('strong', {}, String(n)), sub ? h('span', { class: 'muted small' }, sub) : null);

// The printed check-in sheet: one QR code per meeting, for the entry desk.
export async function viewMeetingSheet(ctx, mid) {
  const { store, S } = ctx;
  const [meetings, token] = await Promise.all([store.listMeetings(), store.getMeetingKey(mid)]);
  const m = meetings.find(x => x.id === mid);
  if (!m || !token) return h('div', { class: 'narrow-page' }, h('section', { class: 'card' }, h('p', { class: 'muted' }, 'This meeting is not here any more.')));
  const { qrSvg } = await import('./vendor-qr.js');
  const t = h('template'); t.innerHTML = qrSvg(checkinUrl(mainOrigin(), S.org.id, mid, token), { size: 300 });
  return h('div', { class: 'mt-sheet-wrap' },
    h('div', { class: 'mt-sheet-tools no-print' }, h('button', { type: 'button', class: 'btn primary', onclick: () => print() }, 'Print check-in sheet'),
      h('a', { class: 'btn', href: `/meeting/${encodeURIComponent(mid)}` }, 'Back to the meeting')),
    h('article', { class: 'mt-sheet' },
      logo('horizontal', { width: 200 }),
      S.org.logo ? orgTile(S.org, 84) : null,
      h('p', { class: 'mt-sheet-org' }, S.org.name),
      h('h1', { class: 'keep-h1' }, m.title),      // part of the printed sheet, so it stays on it on a phone too
      h('p', { class: 'mt-sheet-when' }, `${fmtDay(m.date)} · ${fmtTime(m.start)} · ${m.venue}`),
      h('div', { class: 'mt-sheet-qr' }, t.content.firstChild),
      h('h2', {}, 'Scan to mark your attendance'),
      h('p', { class: 'mt-sheet-foot' }, 'Square Ump · www.squareump.com.au')));
}

// A member's meetings on their profile (admins with Meetings): how many they attended over the last year.
export async function memberMeetingsCard(ctx, u) {
  const { store, S } = ctx;
  if (!can(S, 'meetings') || !u || !u.email || !store.listMeetings) return null;
  try {
    const [meetings, rows] = await Promise.all([store.listMeetings(), store.listAttendanceOf(u.email)]);
    const now = nowOf(S.org), by = new Map(rows.map(r => [r.meetingId, r]));
    const past = meetings.filter(m => phase(m, now) === 'over' && (isInvited(m, S.org, u.pid) || rows.some(r => r.meetingId === m.id)));
    const rec = record(past, rows, now);
    return h('section', { class: 'card' }, h('h2', {}, `Meetings (${rec.attended} of ${rec.of} attended)`),
      past.length ? h('ul', { class: 'plain' }, past.slice(0, 12).map(m => { const st = statusOf(by.get(m.id), 'over'); return h('li', { class: 'row-between' },
        h('a', { href: `/meeting/${encodeURIComponent(m.id)}` }, h('strong', {}, fmtDay(m.date)), ' ', m.title), chip(STATUS[st], STATUS_KIND[st])); }))
        : h('p', { class: 'muted' }, 'No meetings held yet.'));
  } catch (e) { console.warn('member meetings', e); return null; }
}

// ===================================================== members ====================================================


// My Appointments: the meetings to come in every association they are in, each with
// Send apology (or In person / Online / Apology when asked) and, while it is on, Join online meeting.
// every(do): does it for each of the person's associations (readers, views-reports.js); read: how long each may take (patience). Returns null when there are none.
export async function myMeetingsSection(ctx, every, read) {
  const { S } = ctx;
  const email = String(S.user.email).toLowerCase();
  const items = [];
  await every(async x => {
    if (!x.sv.listMyMeetings) return;
    try {
      const { meetings, rows } = await read(x.id, x.sv.listMyMeetings(email));
      const now = nowOf(x.org);
      for (const m of meetings) {
        const ph = phase(m, now);
        // Whoever runs meetings reads them all; their own list has only the ones they are invited to.
        if (ph !== 'over' && isInvited(m, x.org, x.pid)) items.push({ x, m, ph, row: rows.find(r => r.meetingId === m.id) || null });
      }
    } catch (e) { console.warn('meetings', x.id, e); }
  });
  if (!items.length) return null;
  items.sort((a, b) => (a.m.date + a.m.start).localeCompare(b.m.date + b.m.start));
  return h('section', { class: 'mt-mine' }, sectionHead('Meetings'), h('div', { class: 'mt-mine-list' }, items.map(i => meetingCard(ctx, i, email))));
}

function meetingCard(ctx, { x, m, ph, row }, email) {
  const card = h('article', { class: 'card mt-card' + (ph === 'open' ? ' on' : '') });
  let reply = row ? row.reply || '' : '';
  const attended = row && (row.officerStatus || row.attended);
  const set = async (next, btn) => {
    const before = reply;
    reply = next; draw();
    try { await x.sv.setMyMeetingReply(m.id, email, next); if (next === 'apology') toast('Apology sent', 'ok'); }
    catch (e) { console.error(e); reply = before; draw(); toast(isNetworkError(e) ? 'No connection. Please try again.' : /over/i.test(e.message || '') ? 'This meeting is over.' : 'Could not save that. Please try again.', 'err'); }
  };
  const join = btn => busy(btn, async () => {
    const win = window.open('', '_blank');                  // opened now, while the tap counts, so it is not blocked
    if (win) win.opener = null;                              // the meeting's site gets no hold on this tab
    try {
      const link = await x.sv.joinMeetingOnline(m.id);
      if (win) win.location = link; else location.href = link;
    } catch (e) { if (win) win.close(); console.error(e); toast(errText(e, m), 'err'); }
  })();
  const draw = () => {
    const actions = [];
    if (attended) actions.push(h('p', { class: 'mt-done' }, '✓ ', attended === 'online' ? 'You joined online' : attended === 'apology' ? 'Apology recorded' : attended === 'absent' ? 'Marked absent' : 'You are checked in'));
    else if (m.askReply) {
      const opts = [hasVenue(m) && ['in_person', 'In person'], hasOnline(m) && ['online', 'Online'], ['apology', 'Apology']].filter(Boolean);
      actions.push(h('div', { class: 'mt-replies' }, opts.map(([k, label]) => h('button', { type: 'button', class: 'btn' + (reply === k ? (k === 'apology' ? ' amber-on' : ' mint-on') : ''), 'aria-pressed': String(reply === k),
        onclick: e => set(reply === k ? '' : k, e.currentTarget) }, reply === k ? '✓ ' + label : label))));
    } else if (reply === 'apology') {
      actions.push(h('div', { class: 'row-between mt-apology' }, chip('Apology sent', 'amber'), h('button', { type: 'button', class: 'link', onclick: e => set('', e.currentTarget) }, 'Undo')));
    } else actions.push(h('button', { type: 'button', class: 'btn block', onclick: e => set('apology', e.currentTarget) }, 'Send apology'));
    if (ph === 'open' && !attended && hasOnline(m) && reply !== 'apology') actions.push(h('button', { type: 'button', class: 'btn primary block', onclick: e => join(e.currentTarget) }, 'Join online meeting'));
    if (ph === 'open' && !attended && hasVenue(m) && reply !== 'apology') actions.push(h('p', { class: 'muted small' }, 'At the venue? Scan the check-in sheet at the desk.'));
    setChildren(card,
      h('div', { class: 'mt-org' }, orgLabel(x.org, 28)),                  // whose meeting it is, as a game's card says
      ph === 'open' ? h('div', {}, chip(running(m, nowOf(x.org)) ? '● On now' : '● Check-in open', 'ok')) : null,
      h('h3', {}, m.title),
      h('p', { class: 'mt-card-when' }, h('strong', {}, fmtDay(m.date)), ' ', h('span', { class: 'muted' }, fmtTime(m.start))),
      h('p', { class: 'mt-card-where' }, hasVenue(m) ? m.venue : 'Online', m.mode === 'both' ? h('span', { class: 'muted' }, ' · or online') : null),
      actions);
  };
  draw();
  // The card is kept short: a tap on it (not on its buttons) opens the whole meeting, agenda included.
  card.classList.add('tappable');
  card.setAttribute('role', 'button'); card.tabIndex = 0;
  card.setAttribute('aria-label', `${m.title}, ${fmtDay(m.date)}. Open the details`);
  const open = e => { if (!e.target.closest('button, a')) meetingDetails(x, m); };
  card.addEventListener('click', open);
  card.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === card) { e.preventDefault(); meetingDetails(x, m); } });
  return card;
}

// A meeting in full, in a pop-up (as a match report opens): when, where, how to join, and the agenda.
function meetingDetails(x, m) {
  const row = (label, ...value) => h('div', { class: 'kv' }, h('span', { class: 'muted' }, label), h('span', {}, ...value));
  popup('mt-detail-pop', m.title,
    h('p', {}, chip(x.org.name)),
    row('When', fmtDay(m.date), ' · ', fmtTime(m.start)),
    row('Where', hasVenue(m) ? m.venue : 'Online', m.mode === 'both' ? ' · or online' : ''),
    m.audience === 'bearers' ? row('Who', 'Office bearers') : null,
    h('h3', { class: 'mt-detail-agenda-h' }, 'Agenda'),
    m.agenda ? h('p', { class: 'mt-detail-agenda' }, m.agenda) : h('p', { class: 'muted' }, 'No agenda yet.'));
}

const errText = (e, m) => {
  const s = String((e && e.message) || e || '');
  if (isNetworkError(e)) return 'No connection. Please try again.';
  if (/not_yet/.test(s)) return m ? `Check-in opens at ${fmtTime(windowOf(m).opens.slice(11))} on ${fmtDay(m.date)}.` : 'This meeting has not started yet.';
  if (/over/.test(s)) return 'This meeting is over.';
  if (/wrong_code/.test(s)) return 'This check-in code is not right. Scan the sheet at the desk again.';
  if (/not_in_person/.test(s)) return 'This meeting is online only. Join it from My Appointments.';
  if (/not_online/.test(s)) return 'This meeting has no online link.';
  if (/not_member/.test(s)) return 'You are not on this meeting’s list. If you should be, ask an admin.';
  return 'Could not check you in. Please try again.';
};

// Checking in: the printed sheet's QR opens this page (signed in first if need be).
export async function viewCheckIn(ctx, aid, mid, token) {
  const { store, S } = ctx;
  const sv = store.org && store.org.id === aid ? store : store.memberView ? store.memberView(aid) : null;
  const [org, m] = sv ? await Promise.all([sv === store ? store.org : sv.getOrg().catch(() => null), sv.getMeeting ? sv.getMeeting(mid).catch(() => null) : null]) : [];
  const page = (...kids) => h('div', { class: 'narrow-page mt-checkin su-redesign' }, h('section', { class: 'card mt-checkin-card' }, ...kids));
  if (!org || !m) return page(h('div', { class: 'mt-big bad', 'aria-hidden': 'true' }, '!'), h('h1', {}, 'This meeting is not on your list'),
    h('p', { class: 'muted' }, 'Check you are signed in with the email your association knows. If you should be on the list, ask an admin.'), h('a', { class: 'btn primary block', href: '/appointments' }, 'My appointments'));
  // Opening the link records nothing: the person says they are here. (A link can be sent to anyone, or be waiting from
  // someone who scanned the sheet on this phone before signing in.)
  const done = async () => {
    try { await sv.checkInMeeting(mid, token); }
    catch (e) {
      console.warn('check in', e);
      return page(h('div', { class: 'mt-big bad', 'aria-hidden': 'true' }, '!'), h('h1', {}, 'You are not checked in'), h('p', { class: 'muted' }, errText(e, m)),
        asking('Try again'), h('a', { class: 'btn block', href: '/appointments' }, 'My appointments'));
    }
    let rec = null;
    try { const { meetings, rows } = await sv.listMyMeetings(String(S.user.email).toLowerCase()); rec = record(meetings, rows, nowOf(org)); } catch { /* the count is extra */ }
    return page(h('div', { class: 'mt-big', 'aria-hidden': 'true' }, '✓'), h('h1', {}, 'You are checked in'),
      h('p', { class: 'muted' }, m.title, h('br'), `${fmtDay(m.date)} · ${org.name}`),
      rec && rec.of ? h('section', { class: 'card mt-rec' }, h('span', { class: 'mt-tile-label' }, 'Last 12 months'),
        h('div', { class: 'row-between' }, h('span', {}, 'Meetings attended before this one'), h('strong', {}, `${rec.attended} of ${rec.of}`))) : null,
      h('a', { class: 'btn primary block', href: '/appointments' }, 'Done'));
  };
  // Both buttons ask again in place: reloading would start the installed app afresh, behind its launch screen. The
  // spinner stays at least half a second, so a quick "no" again is seen to have been asked.
  const asking = label => {
    const btn = h('button', { type: 'button', class: 'btn primary block' }, label);
    btn.addEventListener('click', busy(btn, async () => {
      const [next] = await Promise.all([done(), new Promise(r => setTimeout(r, 500))]);
      setChildren(shown, next);
    }));
    return btn;
  };
  const mark = asking('Mark my attendance');
  const shown = h('div', {}, page(h('h1', {}, m.title), h('p', { class: 'muted' }, `${fmtDay(m.date)} · ${org.name}`), mark, h('a', { class: 'btn block', href: '/appointments' }, 'My appointments')));
  return shown;
}
