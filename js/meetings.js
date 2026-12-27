// Meetings: the rules, with no page code, so they can be tested on their own.
// A meeting is open for checking in and joining from half an hour before it starts to half an hour after it ends,
// in its association's own time zone (the database checks the same window: meeting_window, supabase/migrations/0058_meeting_time_zone.sql).
// No times are kept for replies, check-ins or joins: only what each member did.

import { csvOf } from './reports.js';

export const MODES = { in_person: 'In person', online: 'Online', both: 'In person and online' };
export const STATUS = { in_person: 'In person', online: 'Online', apology: 'Apology', absent: 'Absent', pending: 'Not checked in' };
export const MARGIN_MIN = 30;

const pad = n => String(n).padStart(2, '0');
// 'YYYY-MM-DD', 'HH:MM', minutes to add -> 'YYYY-MM-DDTHH:MM' (plain calendar arithmetic, no time zone)
export function shift(date, time, mins) {
  const [y, m, d] = date.split('-').map(Number), [hh, mm] = (time || '00:00').split(':').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, hh, mm + mins));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}
export const windowOf = m => ({ opens: shift(m.date, m.start, -MARGIN_MIN), closes: shift(m.date, m.end, MARGIN_MIN) });
// now: { date, time } in the association's zone (reports.js nowIn). 'upcoming' | 'open' | 'over'
export function phase(m, now) {
  const at = `${now.date}T${now.time}`, w = windowOf(m);
  return at < w.opens ? 'upcoming' : at > w.closes ? 'over' : 'open';
}

// On now only between its start and its end: the half hour either side is for checking in.
export function running(m, now) {
  const at = `${now.date}T${now.time}`;
  return at >= `${m.date}T${m.start}` && at < `${m.date}T${m.end}`;
}

export const started = (m, now) => `${now.date}T${now.time}` >= `${m.date}T${m.start}`;

// Minutes start from the agenda: a heading for each of its lines, without the number or dash in front.
export const agendaItems = agenda => String(agenda || '').split('\n').map(l => l.replace(/^\s*(?:\d{1,2}[.)]|[-*•–])\s*/, '').trim()).filter(Boolean).slice(0, 60).map(l => ({ title: l.slice(0, 200), text: '' }));
// As they are saved: a line left with no heading and no notes goes.
export const cleanItems = items => items.map(i => ({ title: i.title.trim(), text: i.text.trim() })).filter(i => i.title || i.text);

export const hasVenue = m => m.mode === 'in_person' || m.mode === 'both';
export const hasOnline = m => (m.mode === 'online' || m.mode === 'both') && !!m.link;

// What a member's line comes to: an admin's correction first, then what they did, then their apology.
// Before the meeting is over, no check-in yet is 'pending' (Not checked in); after it, 'absent'.
export function statusOf(row, ph) {
  if (row && row.officerStatus) return row.officerStatus;
  if (row && row.attended) return row.attended;
  if (row && row.reply === 'apology') return 'apology';
  return ph === 'over' ? 'absent' : 'pending';
}

// One line per invited member, with their status, sorted by name.
export function attendanceLines(members, rows, ph) {
  const by = new Map((rows || []).map(r => [String(r.email).toLowerCase(), r]));
  return (members || []).map(u => {
    const row = by.get(String(u.email || '').toLowerCase()) || null;
    return { member: u, row, reply: row ? row.reply || '' : '', status: statusOf(row, ph) };
  }).sort((a, b) => nameOf(a.member).localeCompare(nameOf(b.member)));
}
export const nameOf = u => (u && (u.name || [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email)) || '';

export function tally(lines) {
  const t = { in_person: 0, online: 0, apology: 0, absent: 0, pending: 0, replyInPerson: 0, replyOnline: 0 };
  for (const l of lines) {
    t[l.status]++;
    if (l.reply === 'in_person') t.replyInPerson++;
    if (l.reply === 'online') t.replyOnline++;
  }
  t.attended = t.in_person + t.online;
  return t;
}

// The meeting's check-in address, in its printed QR code.
export const checkinUrl = (origin, aid, mid, token) => `${origin}/checkin/${encodeURIComponent(aid)}/${encodeURIComponent(mid)}/${encodeURIComponent(token)}`;

// A spreadsheet of the meeting's attendance.
export function attendanceCsv(m, lines) {
  return csvOf([['Meeting', m.title], ['Date', m.date], [], ['Member', 'Email', 'Replied', 'Attendance'],
    ...lines.map(l => [nameOf(l.member), l.member.email || '', l.reply ? STATUS[l.reply] : '', STATUS[l.status]])]);
}

// A member's record over a set of meetings that are over: how many they attended (in person or online).
export function record(meetings, myRows, now) {
  const by = new Map((myRows || []).map(r => [r.meetingId, r]));
  const past = (meetings || []).filter(m => phase(m, now) === 'over');
  const attended = past.filter(m => ['in_person', 'online'].includes(statusOf(by.get(m.id), 'over'))).length;
  return { attended, of: past.length };
}

// An office bearer: a member one of them is linked to in Settings. Whether a meeting is for this member.
export const isBearer = (org, pid) => !!pid && ((org && org.bearers) || []).some(b => String(b.pid || '') === String(pid));
export const isInvited = (m, org, pid) => m.audience !== 'bearers' || isBearer(org, pid);

// Members invited to a meeting: everyone approved (not waiting, refused or suspended), or the office bearers among them.
export function invitedMembers(m, umpires, org) {
  const ok = u => u && u.email && !u.rejected && !u.suspended && (u.approved || u.active);
  return (umpires || []).filter(u => ok(u) && isInvited(m, org, u.pid));
}

// '19:30' -> '7:30 pm'
export function fmtTime(t) {
  const [h, m] = String(t || '').split(':').map(Number);
  if (!Number.isFinite(h)) return '';
  return `${((h + 11) % 12) + 1}:${pad(m || 0)} ${h < 12 ? 'am' : 'pm'}`;
}
export const fmtSpan = m => `${fmtTime(m.start)} – ${fmtTime(m.end)}`;

// What the meeting form asks, checked before saving: every field that needs fixing at once, as [field, what is wrong ('' when it is empty)].
// A new or moved start may not have passed (old: the meeting being changed); the database checks too (migration 0068).
export function meetingProblems(m, now, old) {
  const blank = k => !String(m[k] || '').trim(), out = [];
  for (const k of ['title', 'date', 'start', 'end', ...(hasVenue(m) ? ['venue'] : []), ...(m.mode === 'in_person' ? [] : ['link'])]) if (blank(k)) out.push([k, '']);
  if (!blank('start') && !blank('end') && m.end <= m.start) out.push(['end', 'The meeting must end after it starts.']);
  const moved = !old || old.date !== m.date || old.start !== m.start;
  if (now && moved && !blank('date') && !blank('start') && `${m.date}T${m.start}` < `${now.date}T${now.time}`) {
    out.push(m.date < now.date ? ['date', 'Choose today or a later date.'] : ['start', 'Choose a time that has not passed.']);
  }
  if (m.mode !== 'in_person' && !blank('link') && !/^https:\/\/\S+$/i.test(m.link.trim())) out.push(['link', 'The link must start with https://']);
  return out;
}
