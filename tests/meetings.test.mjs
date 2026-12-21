import test from 'node:test';
import assert from 'node:assert/strict';
import { shift, windowOf, phase, statusOf, attendanceLines, tally, record, invitedMembers, fmtTime, meetingProblems, checkinUrl, attendanceCsv } from '../js/meetings.js';
import { canOpen } from '../js/perms.js';

const m = { id: 'm1', title: 'January Monthly Meeting', date: '2027-01-12', start: '19:30', end: '21:00', mode: 'both', venue: 'Clubrooms', link: 'https://zoom.us/j/1', audience: 'all' };

test('the check-in window is half an hour either side, across midnight too', () => {
  assert.deepEqual(windowOf(m), { opens: '2027-01-12T19:00', closes: '2027-01-12T21:30' });
  assert.equal(shift('2027-01-12', '23:50', 30), '2027-01-13T00:20');
  assert.equal(shift('2027-01-01', '00:10', -30), '2026-12-31T23:40');
});

test('phase follows the window', () => {
  assert.equal(phase(m, { date: '2027-01-12', time: '18:59' }), 'upcoming');
  assert.equal(phase(m, { date: '2027-01-12', time: '19:00' }), 'open');
  assert.equal(phase(m, { date: '2027-01-12', time: '21:30' }), 'open');
  assert.equal(phase(m, { date: '2027-01-12', time: '21:31' }), 'over');
  assert.equal(phase(m, { date: '2027-01-13', time: '08:00' }), 'over');
});

test('status: an admin correction, then attendance, then apology, then absent once over', () => {
  assert.equal(statusOf(null, 'open'), 'pending');
  assert.equal(statusOf(null, 'over'), 'absent');
  assert.equal(statusOf({ reply: 'in_person' }, 'over'), 'absent');
  assert.equal(statusOf({ reply: 'apology' }, 'over'), 'apology');
  assert.equal(statusOf({ reply: 'apology', attended: 'in_person' }, 'over'), 'in_person');
  assert.equal(statusOf({ attended: 'online', officerStatus: 'absent' }, 'over'), 'absent');
});

test('lines and tally', () => {
  const members = [{ email: 'b@x', name: 'Ben' }, { email: 'a@x', name: 'Ava' }, { email: 'c@x', name: 'Cal' }, { email: 'd@x', name: 'Dee' }];
  const rows = [{ email: 'a@x', attended: 'in_person' }, { email: 'b@x', reply: 'online', attended: 'online' }, { email: 'c@x', reply: 'apology' }];
  const lines = attendanceLines(members, rows, 'over');
  assert.deepEqual(lines.map(l => l.member.name), ['Ava', 'Ben', 'Cal', 'Dee']);
  const t = tally(lines);
  assert.equal(t.attended, 2); assert.equal(t.apology, 1); assert.equal(t.absent, 1); assert.equal(t.replyOnline, 1);
  const csv = attendanceCsv(m, lines);
  assert.match(csv, /Ava,a@x,,In person/); assert.match(csv, /Dee,d@x,,Absent/);
});

test('record counts only meetings that are over', () => {
  const ms = [m, { ...m, id: 'm2', date: '2027-02-09' }, { ...m, id: 'm3', date: '2027-03-09' }];
  const rows = [{ meetingId: 'm1', attended: 'in_person' }, { meetingId: 'm2', reply: 'apology' }, { meetingId: 'm3', attended: 'online' }];
  assert.deepEqual(record(ms, rows, { date: '2027-02-20', time: '10:00' }), { attended: 1, of: 2 });
});

test('invited: approved members, or admins only', () => {
  const us = [{ email: 'a@x', approved: true }, { email: 'b@x', active: true }, { email: 'c@x' }, { email: 'd@x', approved: true, suspended: true }];
  assert.deepEqual(invitedMembers(m, us, []).map(u => u.email), ['a@x', 'b@x']);
  assert.deepEqual(invitedMembers({ ...m, audience: 'admins' }, us, ['C@x']).map(u => u.email), ['c@x']);
});

test('times, checks and the check-in address', () => {
  assert.equal(fmtTime('19:30'), '7:30 pm'); assert.equal(fmtTime('00:05'), '12:05 am'); assert.equal(fmtTime('12:00'), '12:00 pm');
  const bad = x => meetingProblems({ ...m, ...x }).map(p => p[0]);
  assert.deepEqual(bad({}), []);
  assert.deepEqual(bad({ title: ' ', date: '', start: '', end: '', venue: '', link: '' }), ['title', 'date', 'start', 'end', 'venue', 'link'], 'everything missing, all at once');
  assert.match(meetingProblems({ ...m, end: '19:00' })[0][1], /end after/);
  assert.match(meetingProblems({ ...m, link: 'zoom.us/j/1' })[0][1], /https/);
  assert.deepEqual(bad({ mode: 'in_person', venue: '' }), ['venue']);
  assert.deepEqual(bad({ mode: 'in_person', link: '' }), []);
  assert.deepEqual(bad({ mode: 'online', venue: '' }), []);
  assert.equal(checkinUrl('https://www.squareump.com.au', 'pdca', 'm1', 'abc'), 'https://www.squareump.com.au/checkin/pdca/m1/abc');
});

test('Meetings is on for every association: any admin with the permission can open it, others cannot', () => {
  const S = perms => ({ isAdmin: true, perms, org: { id: 'a', flags: {} } });
  assert.equal(canOpen(S(null), '/meetings'), true);
  assert.equal(canOpen(S(['meetings']), '/meeting/m1'), true);
  assert.equal(canOpen(S(['allocate']), '/meetings'), false);
  assert.equal(canOpen({ ...S(null), isAdmin: false }, '/meetings'), false);
});
