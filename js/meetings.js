// Meetings (behind the 'meetings' feature flag): the rules, with no page code, so they can be tested on their own.
// A meeting is open for checking in and joining from half an hour before it starts to half an hour after it ends,
// in its association's own time zone (the database checks the same window: supabase/migrations/0018_meetings.sql).
// No times are kept for replies, check-ins or joins: only what each member did.

import { csvOf } from './reports.js';

export const meetingsOn = org => !!(org && org.flags && org.flags.meetings);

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

// Members invited to a meeting: everyone approved (not waiting, refused or suspended), or admins only.
export function invitedMembers(m, umpires, adminEmails) {
  const admins = new Set((adminEmails || []).map(e => String(e).toLowerCase()));
  const ok = u => u && u.email && !u.rejected && !u.suspended && (u.approved || u.active);
  return (umpires || []).filter(u => m.audience === 'admins' ? admins.has(String(u.email).toLowerCase()) : ok(u));
}

// '19:30' -> '7:30 pm'
export function fmtTime(t) {
  const [h, m] = String(t || '').split(':').map(Number);
  if (!Number.isFinite(h)) return '';
  return `${((h + 11) % 12) + 1}:${pad(m || 0)} ${h < 12 ? 'am' : 'pm'}`;
}
export const fmtSpan = m => `${fmtTime(m.start)} – ${fmtTime(m.end)}`;

// What the meeting form asks, checked before saving. Returns an error message, or ''.
export function checkMeeting(m) {
  if (!String(m.title || '').trim()) return 'Please give the meeting a title.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.date || '')) return 'Please choose the date.';
  if (!m.start || !m.end) return 'Please choose when it starts and ends.';
  if (m.end <= m.start) return 'The meeting must end after it starts.';
  if (hasVenue(m) && !String(m.venue || '').trim()) return 'Please say where the meeting is.';
  if ((m.mode === 'online' || m.mode === 'both') && !/^https:\/\/\S+$/i.test(String(m.link || '').trim())) return 'Please add the online meeting link (starting https://).';
  return '';
}
