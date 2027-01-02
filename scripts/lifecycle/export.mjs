#!/usr/bin/env node
// The copy of its records that an association gets when it leaves, or asks for one (ASC-7, docs/LEAVING.md): one zip with a table for each list, everything again as
// one JSON file, and a guide. Made on the owner's own computer, from a backup opened with scripts/backup/open.sh: nothing is read from the live database for it.
//   EXPORT_DB='<the address open.sh printed>' node scripts/lifecycle/export.mjs <association id> [folder]        (folder: ~/Square Ump copies, if none is named)
// What is in each list is decided by the database (association_export, migration 0088). Here every line is counted again before the zip is called good.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateRawSync, crc32 } from 'node:zlib';
import { csvOf } from '../../js/reports.js';

// Every list, its columns in the order of the table, and what each one is. Also the guide that goes with it. A column the database sends and this does not know stops it.
export const LISTS = {
  association: ['The association itself', { association_id: 'Its short name in Square Ump', name: 'Name', time_zone: 'The time zone that all times here are in', started_on: 'First day on Square Ump', web_address: 'First part of its squareump.com.au address', about: 'Text on its public page', contact_name: 'Contact on the public page', contact_email: 'Their email' }],
  office_bearers: ['Office bearers on the public page', { role: 'Role', name: 'Name' }],
  admins: ['Who could run the association in Square Ump', { email: 'Email', permissions: 'Full Admin, or the permissions that were ticked', added_on: 'Since' }],
  members: ['Everyone on its books, members or not', { person_id: 'The number that stands for this person in every list here. Two people of one name have two numbers', name: 'Name', email: 'Email. Empty where the account was deleted', status: 'Member, Waiting, Invited, Suspended, Turned down, Not a member, or Account deleted', membership_type: 'Type, for members', member_since: 'As entered', renewed_year: 'The last membership year they were renewed for, by the year it starts in',
    mobile: 'Only where the person shared it with the association, or the association typed it in', date_of_birth: 'As above', address: 'As above', accreditation: 'As above', accreditation_provider: 'As above', answers: 'Their answers to the association’s own questions' }],
  membership_years: ['Who was a member in which year', { year_starting: 'The year it starts in', person_id: 'Person', first_name: 'First name', last_name: 'Last name', membership_type: 'Type in that year' }],
  seasons: ['Seasons', { season_id: 'Number of the season', name: 'Name' }],
  games: ['Games, one line for each day of a game', { game_id: 'Number of the game', season: 'Season', round: 'Round', competition: 'Competition', grade: 'Grade', format: 'One day or two days', home: 'Home team', away: 'Away team', day: 'Day 1 or 2', date: 'Date', start_time: 'Start, on the association’s clock', ground: 'Ground', status: 'Status of the fixture as last received', taken_off: 'true: the game was taken off', round_published: 'true: the umpires of this round were published' }],
  appointments: ['Who umpired', { game_id: 'Game', date: 'Date', place: '1 or 2', role: 'Umpire 1 or Umpire 2', person_id: 'Person', umpire: 'Name', chose_it_themselves: 'true: as a player umpire', status: 'published: members saw it. draft: it was never published. withdrawn: taken back' }],
  pull_outs: ['Games umpires pulled out of', { person_id: 'Person', umpire: 'Name', pulled_out_at: 'When', games: 'The games and days' }],
  match_reports: ['Match reports, one line each', { game_id: 'Game', game_date: 'Last day of the game', person_id: 'Who wrote it', umpire: 'Name', sent_at: 'When it was first sent', answers: 'The questions and their answers' }],
  availability: ['Answers to dates', { season_id: 'Season', person_id: 'Person', name: 'Name', group: 'Group of grades', date: 'Date', answer: 'yes or no' }],
  meetings: ['Meetings', { meeting_id: 'Number of the meeting', title: 'Title', date: 'Date', start_time: 'Start', for: 'All members or Office bearers', venue: 'Place', agenda: 'Agenda', minutes: 'Minutes, item by item', minutes_published: 'true: members could read them' }],
  meeting_attendance: ['Who came to which meeting', { meeting_id: 'Meeting', person_id: 'Person', name: 'Name', reply: 'What they replied: in_person, online or apology', attended: 'How they checked in', corrected_to: 'What an admin wrote down instead, if anything' }],
  umpire_statistics: ['Totals for each umpire, worked out from the lists above on the day of the copy', { person_id: 'Person', umpire: 'Name', games: 'Games umpired', days: 'Days umpired', pulled_out_of: 'Days pulled out of', match_reports: 'Match reports sent' }],
};
const flat = v => (v === null || v === undefined ? '' : typeof v === 'object' ? (Array.isArray(v) ? v.map(x => (x && typeof x === 'object' ? Object.values(x).join(' ') : x)).join('; ') : Object.entries(v).map(([k, x]) => `${k}: ${flat(x)}`).join('\n')) : String(v));

/** lines: [{ list, line }], counts: what the database says there should be. Returns { name, files: Map(name -> Buffer), manifest }; throws when anything does not fit. */
export function buildCopy({ lines, counts, madeAt, source = '' }) {
  const by = Object.fromEntries(Object.keys(LISTS).map(l => [l, []]));
  for (const { list, line } of lines) {
    if (!by[list]) throw new Error(`The database sent a list that is not described here: ${list}`);
    for (const k of Object.keys(line)) if (!(k in LISTS[list][1])) throw new Error(`The database sent a column that is not described here: ${list}.${k}`);
    by[list].push(line);
  }
  const org = by.association[0]; if (by.association.length !== 1) throw new Error('There is no such association in this backup');
  const files = new Map(), had = {};
  for (const [list, rows] of Object.entries(by)) {
    const cols = Object.keys(LISTS[list][1]), csv = csvOf([cols, ...rows.map(r => cols.map(c => flat(r[c])))]);
    // Read back from the file as it will be sent: as many lines as went in, each as wide as its heading.
    const back = parseCsv(csv); if (back.length !== rows.length + 1 || back.some(r => r.length !== cols.length)) throw new Error(`${list}.csv can't be read back whole`);
    if (rows.length) had[list] = rows.length; files.set(`${list}.csv`, Buffer.from('\ufeff' + csv + '\r\n', 'utf8'));      // the first three bytes tell Excel that it is UTF-8
  }
  const expected = { ...counts }; delete expected.fingerprint;
  for (const l of new Set([...Object.keys(had), ...Object.keys(expected)])) if (l !== 'umpire_statistics' && (had[l] || 0) !== (expected[l] || 0)) throw new Error(`Not complete: ${l} has ${had[l] || 0} lines, and the database has ${expected[l] || 0}`);
  files.set('everything.json', Buffer.from(JSON.stringify({ association: org.association_id, made_at: madeAt, time_zone: org.time_zone, lists: by }, null, 1)));
  files.set('READ ME.txt', Buffer.from('\ufeff' + guide(org, by, madeAt), 'utf8'));
  const manifest = { association: org.association_id, name: org.name, made_at: madeAt, time_zone: org.time_zone, source, lines: had, counts, files: Object.fromEntries([...files].map(([n, b]) => [n, { bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }])) };
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 1)));
  return { name: org.name, files, manifest };
}
function guide(org, by, madeAt) {
  const when = new Date(madeAt).toLocaleString('en-AU', { dateStyle: 'full', timeStyle: 'short', timeZone: org.time_zone });
  return [`${org.name}: a copy of its records in Square Ump`, `Made ${when} (${org.time_zone}), by Oxley Tech Pty Ltd, support@squareump.com.au`, '',
    'These files hold personal details of your members. Keep them where only those who need them can reach them, and delete what you no longer need.', '',
    'Each .csv file opens in Excel, Google Sheets or Numbers. everything.json holds the same for another program. manifest.json says how many lines each file has.',
    `Dates are year-month-day. Times are ${org.time_zone} time. A cell that began with = + - @ or a tab has an apostrophe before it, so that no spreadsheet takes it for a formula.`,
    'Not in here: passwords and sign-in details (Square Ump keeps no passwords), anything of other associations, keys, and details a person did not share with you.', '', 'What is in each file', '',
    ...Object.entries(LISTS).flatMap(([l, [about, cols]]) => [`${l}.csv: ${about} (${by[l].length} line${by[l].length === 1 ? '' : 's'})`, ...Object.entries(cols).map(([c, t]) => `    ${c}: ${t}`), ''])].join('\r\n');
}
/** A table as text, back into cells. */
export function parseCsv(text) {
  const rows = [[]]; let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"') quoted = true; else if (c === ',') { rows.at(-1).push(cell); cell = ''; } else if (c === '\r' && text[i + 1] === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); i++; } else cell += c;
  }
  rows.at(-1).push(cell); return rows;
}
/** The files in one zip. Names are in UTF-8. */
export function zip(files, at = new Date()) {
  const parts = [], index = []; let off = 0; const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1), date = ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  for (const [name, data] of files) {
    const n = Buffer.from(name), z = deflateRawSync(data), head = Buffer.alloc(26); head.writeUInt16LE(20, 0); head.writeUInt16LE(0x800, 2); head.writeUInt16LE(8, 4); head.writeUInt16LE(time, 6); head.writeUInt16LE(date, 8); head.writeUInt32LE(crc32(data), 10); head.writeUInt32LE(z.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), head, n, z);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(off, 10); index.push(Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([20, 0]), head, tail, n); off += 30 + n.length + z.length;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(18); end.writeUInt16LE(files.size, 4); end.writeUInt16LE(files.size, 6); end.writeUInt32LE(dir.length, 8); end.writeUInt32LE(off, 12);
  return Buffer.concat([...parts, dir, Buffer.from('PK\x05\x06', 'latin1'), end]);
}
export const sqlOf = (aid, counts, sum, on) => `select platform_export_given('${aid}', '${JSON.stringify(counts).replaceAll("'", "''")}', '${on}', '${sum}');`;

function main([aid, to]) {
  const stop = m => { console.error(`STOPPED: ${m}`); process.exit(1); };
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(aid || '')) stop('which association? Its short name, like pdca');
  let u; try { u = new URL(process.env.EXPORT_DB); } catch { stop('give EXPORT_DB, the address that scripts/backup/open.sh printed'); }
  if (!['127.0.0.1', 'localhost'].includes(u.hostname)) stop('this reads an opened backup on this computer, never a live database');
  const args = ['-XqAt', '-v', 'ON_ERROR_STOP=1'], opts = { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'inherit'] };
  const ask = q => (spawnSync('psql', ['--version']).status === 0 ? execFileSync('psql', [...args, u.href, '-c', q], opts)
    : execFileSync('docker', ['exec', '-e', 'PGPASSWORD', process.env.EXPORT_CONTAINER || 'square-ump-restore', 'psql', '-h', '127.0.0.1', '-U', decodeURIComponent(u.username), '-d', u.pathname.slice(1) || 'postgres', ...args, '-c', q], { ...opts, env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password) } }));
  const lines = ask(`select jsonb_build_object('list', list, 'line', line) from public.association_export('${aid}') order by list, n`).split('\n').filter(Boolean).map(l => JSON.parse(l)), counts = JSON.parse(ask(`select public.association_counts('${aid}')`));
  let copy; try { copy = buildCopy({ lines, counts, madeAt: new Date().toISOString(), source: process.env.EXPORT_SOURCE || 'an opened backup' }); } catch (e) { stop(e.message); }
  const folder = resolve(to || join(homedir(), 'Square Ump copies')); if (existsSync(join(folder, '.git'))) stop('not into a Git folder'); mkdirSync(folder, { recursive: true, mode: 0o700 }); chmodSync(folder, 0o700);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: copy.manifest.time_zone }), file = join(folder, `Square Ump copy ${aid} ${today}.zip`), data = zip(copy.files), sum = createHash('sha256').update(data).digest('hex');
  writeFileSync(file, data, { mode: 0o600 });
  console.log(`${copy.name}\n${file}\n${Object.entries(copy.manifest.lines).map(([l, n]) => `  ${l}: ${n}`).join('\n')}\nComplete: every list has as many lines as the backup.\n\nOnce it has been handed over, in production's SQL editor (only when it is closing):\n${sqlOf(aid, counts, sum, today)}`);
}
if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) main(process.argv.slice(2));
