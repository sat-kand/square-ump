// The copy an association gets (ASC-7, scripts/lifecycle/export.mjs): whole, readable, safe to open in a spreadsheet, and refused when a line is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LISTS, buildCopy, parseCsv, sqlOf, zip } from '../scripts/lifecycle/export.mjs';

const line = (list, l) => ({ list, line: l });
const lines = () => [
  line('association', { association_id: 'demo', name: 'Demo CA', time_zone: 'Australia/Perth', started_on: '2026-07-01' }),
  line('members', { person_id: 'p1', name: 'Zoë O’Neil, Jr', email: 'zoe@demo.test', status: 'Member', answers: { 'Shirt "size"': 'L', note: 'two\r\nlines' } }),
  line('members', { person_id: 'p2', name: '=HYPERLINK("http://x")', email: '', status: 'Account deleted' }),
  line('appointments', { game_id: 'g1', date: '2026-10-03', place: 1, role: 'Umpire 1', person_id: 'p1', umpire: 'Zoë O’Neil, Jr', chose_it_themselves: false, status: 'published' }),
  line('umpire_statistics', { person_id: 'p1', umpire: 'Zoë O’Neil, Jr', games: 1, days: 1, pulled_out_of: 0, match_reports: 0 })];
const counts = { association: 1, members: 2, appointments: 1, fingerprint: 'f' };
const make = (l = lines(), c = counts) => buildCopy({ lines: l, counts: c, madeAt: '2027-01-02T01:45:00Z' });
const text = (copy, f) => copy.files.get(f).toString('utf8').replace(/^\ufeff/, '');

test('[ASC-7] every list is there, also an empty one, with its headings, and reads back exactly', () => {
  const copy = make();
  for (const [l, [, cols]] of Object.entries(LISTS)) assert.deepEqual(parseCsv(text(copy, `${l}.csv`).replace(/\r\n$/, ''))[0], Object.keys(cols), l);
  const rows = parseCsv(text(copy, 'members.csv').replace(/\r\n$/, ''));
  assert.equal(rows.length, 3); assert.equal(rows[1][1], 'Zoë O’Neil, Jr'); assert.equal(rows[1].at(-1), 'Shirt "size": L\nnote: two\r\nlines');
  assert.equal(rows[2][1][0], "'", 'a name that looks like a formula is text');
  assert.equal(JSON.parse(text(copy, 'everything.json')).lists.members[1].name, '=HYPERLINK("http://x")', 'and as it is in the JSON');
});
test('[ASC-7] the guide explains every column and names the time zone', () => {
  const g = text(make(), 'READ ME.txt');
  assert.match(g, /Saturday, 2 January 2027 at 9:45 am \(Australia\/Perth\)/);
  for (const [l, [, cols]] of Object.entries(LISTS)) { assert.ok(g.includes(`${l}.csv: `), l); for (const c of Object.keys(cols)) assert.ok(g.includes(`    ${c}: `), c); }
});
test('[ASC-7] a line missing, a list or column not described, or no such association: no copy', () => {
  assert.throws(() => make(lines().filter(l => l.line.person_id !== 'p2')), /Not complete: members has 1 lines, and the database has 2/);
  assert.throws(() => make([...lines(), line('keys', { a: 1 })]), /not described here: keys/);
  assert.throws(() => make(lines(), { ...counts, games: 3 }), /games has 0 lines/);
  const l = lines(); l[1].line.password = 'x'; assert.throws(() => make(l), /members\.password/);
  assert.throws(() => make(lines().slice(1)), /no such association/);
});
test('[ASC-7] the zip opens with another program, and the manifest has the sum of each file', () => {
  const copy = make(), dir = mkdtempSync(join(tmpdir(), 'su-copy-')), f = join(dir, 'a.zip'); writeFileSync(f, zip(copy.files));
  const out = execFileSync('python3', ['-I', '-c', 'import zipfile,sys,hashlib,json\nz=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None\nm=json.loads(z.read("manifest.json"))\nassert all(hashlib.sha256(z.read(n)).hexdigest()==v["sha256"] for n,v in m["files"].items())\nprint(len(z.namelist()))', f], { encoding: 'utf8' });
  assert.equal(+out, Object.keys(LISTS).length + 3);
});
test('[ASC-7] it only ever reads a database on this computer', () => {
  const r = spawnSync(process.execPath, ['scripts/lifecycle/export.mjs', 'pdca'], { encoding: 'utf8', env: { ...process.env, EXPORT_DB: 'postgresql://postgres:x@db.example.com:5432/postgres' } });
  assert.equal(r.status, 1); assert.match(r.stderr, /never a live database/);
  assert.match(sqlOf('demo', { games: 1 }, 'ab', '2027-01-02'), /^select platform_export_given\('demo', '\{"games":1\}', '2027-01-02', 'ab'\);$/);
});
