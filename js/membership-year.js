// Membership years. An association's members list runs for a year, from 1 July unless it says otherwise (config
// membership.yearStart, a month 1 to 12). Nothing is changed when a new year starts: a member whose renewedYear is an
// earlier one is Renewal Pending until they renew, and can still umpire. A year is named by the one it starts in.
// The lists of past years are kept by the database (migration 0028).

import { nowIn, orgZone, csvOf } from './reports.js';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const yearStartOf = org => { const m = Number(((org && org.membership) || {}).yearStart); return m >= 1 && m <= 12 ? m : 7; };
export const yearOn = (date, start) => Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < start ? 1 : 0);

// The year in progress, on the association's own date. Asked for once per row of a list, so the date is kept for a moment.
const today = new Map();
export function membershipYear(org) {
  const zone = orgZone(org), kept = today.get(zone);
  if (kept && Math.abs(Date.now() - kept.at) < 10_000) return yearOn(kept.date, yearStartOf(org));
  const { date } = nowIn(zone);
  today.set(zone, { date, at: Date.now() });
  return yearOn(date, yearStartOf(org));
}

// "2026/27", or "2026" for a calendar year.
export const yearName = (year, org) => (yearStartOf(org) === 1 ? String(year) : `${year}/${String((year + 1) % 100).padStart(2, '0')}`);
// "1 July 2026 to 30 June 2027"
export function yearRange(year, org) {
  const s = yearStartOf(org), end = new Date(Date.UTC(year + 1, s - 1, 0));
  return `1 ${MONTHS[s - 1]} ${year} to ${end.getUTCDate()} ${MONTHS[end.getUTCMonth()]} ${end.getUTCFullYear()}`;
}
export const nextYearStart = org => `1 ${MONTHS[yearStartOf(org) - 1]} ${membershipYear(org) + 1}`;

// The members list as a spreadsheet: [{ firstName, lastName, email, type }]. Members type their own names, so one that
// starts like a formula is marked as text.
const plain = v => (/^[=+@-]/.test(v || '') ? `'${v}` : v || '');
export const membersCsv = rows => csvOf([['First Name', 'Last Name', 'Email', 'Membership Type'], ...rows.map(r => [r.firstName, r.lastName, r.email, r.type].map(plain))]);
