import test from 'node:test';
import assert from 'node:assert/strict';
import { shift, windowOf, phase, running, started, agendaItems, cleanItems, statusOf, attendanceLines, tally, record, invitedMembers, fmtTime, meetingProblems, checkinUrl } from '../js/meetings.js';
import { buildMeetingPdf, logoPicture, letterhead, longDate, agendaLines } from '../js/meeting-pdf.js';
import { CONFIG } from '../js/config.js';
import { canOpen } from '../js/perms.js';
import { nowIn, orgZone } from '../js/reports.js';

const m = { id: 'm1', title: 'January Monthly Meeting', date: '2027-01-12', start: '19:30', mode: 'both', venue: 'Clubrooms', link: 'https://zoom.us/j/1', audience: 'all' };

test('check-in opens half an hour before the start and closes 4 hours after it, across midnight too', () => {
  assert.deepEqual(windowOf(m), { opens: '2027-01-12T19:00', closes: '2027-01-12T23:30' });
  assert.deepEqual(windowOf({ date: '2027-01-12', start: '22:00' }), { opens: '2027-01-12T21:30', closes: '2027-01-13T02:00' });
  assert.equal(shift('2027-01-12', '23:50', 30), '2027-01-13T00:20');
  assert.equal(shift('2027-01-01', '00:10', -30), '2026-12-31T23:40');
});

test('phase follows the window', () => {
  assert.equal(phase(m, { date: '2027-01-12', time: '18:59' }), 'upcoming');
  assert.equal(phase(m, { date: '2027-01-12', time: '19:00' }), 'open');
  assert.equal(phase(m, { date: '2027-01-12', time: '23:30' }), 'open');
  assert.equal(phase(m, { date: '2027-01-12', time: '23:31' }), 'over');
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
});

test('record counts only meetings that are over', () => {
  const ms = [m, { ...m, id: 'm2', date: '2027-02-09' }, { ...m, id: 'm3', date: '2027-03-09' }];
  const rows = [{ meetingId: 'm1', attended: 'in_person' }, { meetingId: 'm2', reply: 'apology' }, { meetingId: 'm3', attended: 'online' }];
  assert.deepEqual(record(ms, rows, { date: '2027-02-20', time: '10:00' }), { attended: 1, of: 2 });
});

test('invited: approved members, or admins only', () => {
  const us = [{ email: 'a@x', approved: true }, { email: 'b@x', active: true }, { email: 'c@x' }, { email: 'd@x', approved: true, suspended: true }];
  assert.deepEqual(invitedMembers(m, us, []).map(u => u.email), ['a@x', 'b@x']);
  // Office bearers: those a bearer is linked to, and only while they are still approved members.
  const org = { bearers: [{ role: 'President', name: 'C', pid: 'p-c' }, { role: 'Secretary', name: 'Typed only' }, { role: 'Treasurer', name: 'S', pid: 'p-s' }] };
  const board = [{ email: 'c@x', pid: 'p-c', approved: true }, { email: 'd@x', pid: 'p-d', approved: true }, { email: 's@x', pid: 'p-s', approved: true, suspended: true }, { email: 'n@x', approved: true }];
  assert.deepEqual(invitedMembers({ ...m, audience: 'bearers' }, board, org).map(u => u.email), ['c@x']);
});

test('on now is from the start until check-in closes', () => {
  const on = time => running(m, { date: m.date, time });
  assert.deepEqual(['19:15', '19:30', '21:00', '23:30', '23:31'].map(on), [false, true, true, true, false]);
});

test('[MTG-1 may] [MTG-1 may not] a new or moved meeting cannot start in the past', () => {
  const now = { date: m.date, time: '19:45' }, bad = (x, old) => meetingProblems({ ...m, ...x }, now, old).map(p => p[0]);
  assert.deepEqual(bad({}), ['start'], 'earlier today');
  assert.deepEqual(bad({ date: shift(m.date, '00:00', -1440).slice(0, 10) }), ['date'], 'yesterday');
  assert.deepEqual(bad({ start: '19:45' }), [], 'this minute');
  assert.deepEqual(bad({ title: 'Minutes' }, m), [], 'a held meeting can still be changed');
  assert.deepEqual(bad({ start: '19:00' }, m), ['start'], 'moved into the past');
});

test('minutes start from the agenda, from the start of the meeting', () => {
  assert.deepEqual(agendaItems('1. Welcome\n\n 2) Finals \n- Next meeting\n12 games to go').map(i => i.title), ['Welcome', 'Finals', 'Next meeting', '12 games to go']);
  assert.deepEqual([agendaItems(''), agendaItems(undefined), agendaItems('x\n'.repeat(99)).length, agendaItems('y'.repeat(300))[0].title.length], [[], [], 60, 200]);
  assert.deepEqual(cleanItems([{ title: ' A ', text: ' b ' }, { title: ' ', text: '' }, { title: 'C', text: '' }]), [{ title: 'A', text: 'b' }, { title: 'C', text: '' }]);
  assert.deepEqual(['19:29', '19:30', '23:00'].map(time => started(m, { date: m.date, time })), [false, true, true]);
});

test('times, checks and the check-in address', () => {
  assert.equal(fmtTime('19:30'), '7:30 pm'); assert.equal(fmtTime('00:05'), '12:05 am'); assert.equal(fmtTime('12:00'), '12:00 pm');
  const bad = x => meetingProblems({ ...m, ...x }).map(p => p[0]);
  assert.deepEqual(bad({}), []);
  assert.deepEqual(bad({ title: ' ', date: '', start: '', venue: '', link: '' }), ['title', 'date', 'start', 'venue', 'link'], 'everything missing, all at once');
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

// The app only shows the window; the database decides (meeting_window, tested with the same evenings in supabase/tests/rls.sql).
test('[MTG-4 may] [MTG-4 may not] the page opens and closes check-in on the association’s clock, whatever the phone’s', t => {
  const was = process.env.TZ;
  t.after(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
  const at = (iso, timezone) => { t.mock.timers.setTime(Date.parse(iso)); return phase(m, nowIn(orgZone(timezone ? { timezone } : {}))); };
  t.mock.timers.enable({ apis: ['Date'] });
  for (const device of ['Australia/Sydney', 'Australia/Perth', 'Europe/London', 'Pacific/Auckland']) {
    process.env.TZ = device;
    for (const [zone, opens, closes] of [                                        // 12 January 2027, 7:30 pm there
      ['Australia/Sydney', '2027-01-12T08:00:00Z', '2027-01-12T12:30:00Z'], ['Australia/Brisbane', '2027-01-12T09:00:00Z', '2027-01-12T13:30:00Z'],
      ['Australia/Adelaide', '2027-01-12T08:30:00Z', '2027-01-12T13:00:00Z'], ['Australia/Darwin', '2027-01-12T09:30:00Z', '2027-01-12T14:00:00Z'],
      ['Australia/Perth', '2027-01-12T11:00:00Z', '2027-01-12T15:30:00Z'], ['', '2027-01-12T08:00:00Z', '2027-01-12T12:30:00Z'], ['Mars/Base', '2027-01-12T08:00:00Z', '2027-01-12T12:30:00Z']]) {
      const before = new Date(Date.parse(opens) - 60000).toISOString(), after = new Date(Date.parse(closes) + 60000).toISOString();
      assert.deepEqual([before, opens, closes, after].map(x => at(x, zone)), ['upcoming', 'open', 'open', 'over'], `${zone || 'no zone'}, on a device in ${device}`);
    }
  }
});

test('the meeting PDF: the agenda until there are minutes, then who attended, who apologised and the minutes', () => {
  const read = o => new TextDecoder('latin1').decode(buildMeetingPdf(o).bytes());
  const base = { title: 'Committee', facts: [['When', 'Tue 9 Feb']], agenda: '1. Welcome\n2. Umpire fees' };
  const before = read(base);
  assert.match(before, /Committee agenda/); assert.match(before, /Umpire fees/); assert.doesNotMatch(before, /Attended|minutes/);
  const after = read({ ...base, minutes: { published: false, attended: ['Ava'], apologies: ['Cal'], items: [{ title: 'Fees', text: 'Agreed. ' + 'x'.repeat(400) }] } });
  assert.match(after, /Committee minutes/); assert.match(after, /Not yet published/); assert.match(after, /Attended \\\(1\\\)/); assert.match(after, /Ava/); assert.match(after, /Cal/); assert.match(after, /Fees/);
  assert.doesNotMatch(after, /x{200}/, 'a long word is broken onto lines');
});

test('the meeting PDF carries the association’s name, and its logo as a picture in its own shape', () => {
  const read = org => new TextDecoder('latin1').decode(buildMeetingPdf({ org, title: 'Committee' }).bytes());
  const plain = read({ name: 'Riverside Umpires', logo: null });
  assert.match(plain, /Riverside Umpires/); assert.doesNotMatch(plain, /XObject/);
  const branded = read({ name: 'Riverside Umpires', logo: { jpeg: '\xff\xd8\xff\xd9', width: 200, height: 100 } });
  assert.match(branded, /\/Subtype \/Image \/Width 200 \/Height 100 [^>]*\/DCTDecode \/Length 4 >>/);
  assert.match(branded, /q 92 0 0 46 [\d.]+ [\d.]+ cm \/Im1 Do Q/); assert.match(branded, /\/XObject << \/Im1 \d+ 0 R >>/);
});

test('the PDF’s logo is fetched from where the association’s logo is kept, not from its stored name', async t => {
  const asked = [], was = { Image: globalThis.Image, document: globalThis.document, url: CONFIG.supabase.url };
  t.after(() => { globalThis.Image = was.Image; globalThis.document = was.document; CONFIG.supabase.url = was.url; });
  CONFIG.supabase.url = 'https://x.supabase.co';
  globalThis.Image = class { set src(v) { asked.push(v); } async decode() {} get naturalWidth() { return 100; } get naturalHeight() { return 50; } };
  globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,/9j/' }) };
  assert.deepEqual(await logoPicture('riverside/0b1c-2d.webp'), { jpeg: '\xff\xd8\xff', width: 100, height: 50 });
  assert.deepEqual(asked, ['https://x.supabase.co/storage/v1/object/public/association-logos/riverside/0b1c-2d.webp']);
  assert.equal(await logoPicture(''), null);
});

test('the letterhead names the president, secretary and contact email from Settings, and leaves out what is not there', () => {
  const org = { bearers: [{ role: 'Vice President', name: 'Val Vice' }, { role: ' president ', name: 'Pat Lee' }, { role: 'Secretary', name: 'Sam Roy' }, { role: 'Treasurer', name: 'Tess Ng' }], contact: { name: 'x', email: 'hello@example.com' } };
  assert.deepEqual(letterhead(org), { president: 'Pat Lee', secretary: 'Sam Roy', email: 'hello@example.com' });
  assert.deepEqual(letterhead({}), { president: '', secretary: '', email: '' });
  const read = o => new TextDecoder('latin1').decode(buildMeetingPdf({ org: { name: 'Riverside Umpires', logo: null, ...o }, title: 'AGM' }).bytes());
  const full = read(letterhead(org));
  for (const word of ['PRESIDENT', 'Pat Lee', 'SECRETARY', 'Sam Roy', 'EMAIL', 'hello@example.com', 'AGM agenda', 'Page 1 of 1']) assert.ok(full.includes(word), word);
  assert.doesNotMatch(full, /Val Vice|Tess Ng/);
  assert.doesNotMatch(read(letterhead({})), /PRESIDENT|SECRETARY|EMAIL/);
});

test('agenda lines: numbered items headed up to their colon, bullets, and the rest as typed', () => {
  assert.deepEqual(agendaLines('2. Minutes: Approve them.\n3) Start at 7:30\n- One email\nOut:'), [
    { number: '2', heading: 'Minutes', text: 'Approve them.' }, { number: '3', heading: 'Start at 7:30', text: '' }, { bullet: true, text: 'One email' }, { text: 'Out:' }]);
  assert.equal(longDate('2026-11-03'), 'Tuesday 3 November 2026');
});

test('a long agenda runs on to more pages, each one numbered', () => {
  const doc = buildMeetingPdf({ title: 'Committee', agenda: Array.from({ length: 80 }, (_, i) => `${i + 1}. Item: words`).join('\n') });
  const out = new TextDecoder('latin1').decode(doc.bytes());
  assert.ok(doc.pageCount > 1);
  assert.ok(out.includes(`Page ${doc.pageCount} of ${doc.pageCount}`));
});
