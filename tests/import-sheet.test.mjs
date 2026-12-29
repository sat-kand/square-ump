// The shared spreadsheet reader (js/import-sheet.js): what it reads, every limit at its edge and one past it, and files made to do harm.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readSheet, readText, tooLong, realDay, oneImport, partWay, TOO, BUSY } from '../js/import-sheet.js';
import { LIMITS, LENGTHS } from '../js/import-limits.js';
import { plainError } from '../js/errors.js';
import { xlsx, zip, csv, file, sheetXml, col } from './make-xlsx.mjs';

console.error = () => {};                                         // what a browser said about a broken file goes to the console, not to people
const read = async (body, name, o) => (await readSheet(file(body, name), o)).rows;
const refused = async (body, name, why, o) => {
  const e = await readSheet(file(body, name), o).then(() => null, x => x);
  assert.ok(e, `${name}: should be refused`); assert.equal(e.why, why, e.message);
  assert.doesNotMatch(plainError(e), /undefined|offset|Invalid|decompress|DataView|RangeError|TypeError|Something went wrong/i, 'in plain words');
  return plainError(e);
};
const list = n => [['Email', 'First name'], ...Array.from({ length: n }, (_, i) => [`p${i}@example.test`, `P${i}`])];

test('the agreed limits', () => {
  assert.deepEqual({ ...LIMITS }, { fileBytes: 5 * 1024 * 1024, unzippedBytes: 50 * 1024 * 1024, rows: 5000, columns: 100, cells: 250000 });
});

test('an Excel and a CSV file of the same list read the same', async () => {
  const rows = [['Email', 'Name', 'Notes'], ['a@example.test', 'O’Brien & <Sons>', 'said "hi", then left'], ['b@example.test', 'Zoë', 'two\nlines']];
  assert.deepEqual(await read(xlsx(rows)), rows);
  assert.deepEqual(await read(csv(rows), 'x.csv'), rows);
  assert.deepEqual(await read(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Email\tName\r\na@example.test\tZoë', 'utf16le')]), 'x.txt'), [['Email', 'Name'], ['a@example.test', 'Zoë']], 'Excel’s "Unicode text"');
});

test('empty rows and trailing empty columns are left out, and a row keeps the number it has in the sheet', async () => {
  const rows = await read(xlsx([['Email', '', 'Name', '', ''], [], ['', ' ', ''], ['a@example.test', '', 'Ann']]));
  assert.deepEqual(rows, [['Email', '', 'Name'], ['a@example.test', '', 'Ann']]);
  assert.deepEqual(rows.nos, [1, 4]);
  assert.deepEqual((await read('Email,Name\r\n\r\n,,\r\na@example.test,Ann', 'x.csv')).nos, [1, 4]);
});

test('what a cell can hold: text, numbers, dates, yes or no; an error or a formula with no value is blank', async () => {
  const x = s => ({ xml: s });
  const rows = await read(xlsx([['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
    [423387957, { date: 29289 }, x('<c r="REF" t="b"><v>1</v></c>'), x('<c r="REF" t="e"><v>#REF!</v></c>'), x('<c r="REF"><f>HYPERLINK("http://evil.example","x")</f></c>'), x('<c r="REF" t="str"><f>1+1</f><v>2</v></c>'), x('<c r="REF" t="d"><v>2026-10-03T00:00:00</v></c>'), { date: 'soon' }]]));
  assert.deepEqual(rows[1], ['423387957', '1980-03-09', 'TRUE', '', '', '2', '2026-10-03', 'soon']);
  assert.equal((await read(xlsx([['d'], [{ date: 27827 }]], { date1904: true })))[1][0], '1980-03-09', 'an old Mac workbook counts from 1904');
  assert.equal((await read(xlsx([['d'], [{ date: 99999999 }]])))[1][0], '99999999', 'a number that is no date stays as it is');
});

test('the first sheet a person can see is read, and the others are named', async () => {
  const two = [['Email'], ['b@example.test']];
  const r = await readSheet(file(xlsx([{ name: 'Old', rows: [['x'], ['hidden']], state: 'hidden' }, { name: 'Very', rows: [['x'], ['y']], state: 'veryHidden' }, { name: 'Members & more', rows: two }, { name: 'Extra', rows: [['z']] }])));
  assert.deepEqual([...r.rows], two); assert.equal(r.sheet, 'Members & more'); assert.deepEqual(r.sheets, ['Members & more', 'Extra']);
  // a sheet that is not read does not count, however large
  assert.equal((await read(xlsx([{ name: 'A', rows: two }, { name: 'B', rows: list(LIMITS.rows + 500) }]))).length, 2);
});

test('rows: as many as are allowed below the headings, and not one more', async () => {
  assert.equal((await read(xlsx(list(LIMITS.rows)))).length, LIMITS.rows + 1);
  assert.equal((await read(csv(list(LIMITS.rows)), 'x.csv')).length, LIMITS.rows + 1);
  assert.equal(await refused(xlsx(list(LIMITS.rows + 1)), 'x.xlsx', 'rows'), TOO.rows());
  await refused(csv(list(LIMITS.rows + 1)), 'x.csv', 'rows');
  // blank rows among them are not counted
  assert.equal((await read(csv(list(LIMITS.rows).flatMap(r => [r, ['', '']])), 'x.csv')).length, LIMITS.rows + 1);
});

test('columns: up to the last one in use', async () => {
  const wide = n => [Array.from({ length: n }, (_, i) => `h${i}`), ['a']];
  assert.equal((await read(xlsx(wide(LIMITS.columns))))[0].length, LIMITS.columns);
  assert.equal(await refused(xlsx(wide(LIMITS.columns + 1)), 'x.xlsx', 'columns'), TOO.columns());
  await refused(csv(wide(LIMITS.columns + 1)), 'x.csv', 'columns');
  // one cell far out counts as far as it reaches; a blank one there does not
  await refused(xlsx([{ name: 'S', xml: sheetXml([['a']]).replace('</row>', '<c r="XFD1"><v>1</v></c></row>') }]), 'x.xlsx', 'columns');
  assert.deepEqual(await read(xlsx([{ name: 'S', xml: sheetXml([['a']]).replace('</row>', '<c r="XFD1" s="1"/></row>') }])), [['a']]);
});

test('filled cells: counted over the whole sheet, blanks not', async () => {
  const full = (rows, last) => [Array(100).fill('h'), ...Array.from({ length: rows }, () => Array(100).fill('x')), Array(last).fill('x')];
  assert.equal((await read(csv(full(2498, 100)), 'x.csv')).length, 2500);                          // 250,000
  assert.equal(await refused(csv(full(2499, 1)), 'x.csv', 'cells'), TOO.cells());                   // 250,001
  await refused(xlsx(full(2499, 1)), 'x.xlsx', 'cells');
});

test('one cell: as much as Excel allows', async () => {
  assert.equal((await read(xlsx([['h'], ['x'.repeat(LENGTHS.any)]])))[1][0].length, LENGTHS.any);
  assert.match(await refused(xlsx([['h'], ['x'.repeat(LENGTHS.any + 1)]]), 'x.xlsx', 'cell'), /^Row 2 /);
});

test('[SR-23] the file’s size is looked at before a byte of it is read', async () => {
  let opened = 0;
  const sized = size => ({ name: 'x.csv', size, arrayBuffer: async () => { opened++; return new TextEncoder().encode('a,b\n1,2').buffer; } });
  await readSheet(sized(LIMITS.fileBytes)); assert.equal(opened, 1);
  await assert.rejects(readSheet(sized(LIMITS.fileBytes + 1)), e => e.why === 'big' && e.message === TOO.big());
  assert.equal(opened, 1, 'too large: never opened');
  await assert.rejects(readSheet({ name: 'x.csv', size: 0 }), e => e.why === 'empty');
});

test('[SR-23] a small file that unpacks without end is stopped on the way', async () => {
  const bomb = Buffer.alloc(300 * 1024 * 1024, 0x20);
  const body = xlsx([{ name: 'S', rows: [['a']] }], { parts: { 'xl/worksheets/sheet1.xml': bomb } });
  assert.ok(body.length < 400 * 1024, 'under 400 KB as a file');
  const before = process.memoryUsage().arrayBuffers;
  let most = 0; const t = setInterval(() => { most = Math.max(most, process.memoryUsage().arrayBuffers - before); }, 1);
  assert.equal(await refused(body, 'bomb.xlsx', 'unzipped'), TOO.unzipped());
  clearInterval(t); assert.ok(most < 120 * 1024 * 1024, `held ${most >> 20} MB at most`);
  // counted over every part that is read, not one at a time
  const half = `<sst>${' '.repeat(30 * 1024 * 1024)}</sst>`;
  await refused(xlsx([{ name: 'S', xml: sheetXml([['a']]).replace('<sheetData>', ' '.repeat(30 * 1024 * 1024) + '<sheetData>') }], { parts: { 'xl/sharedStrings.xml': half } }), 'two.xlsx', 'unzipped');
  // just inside, it is read
  assert.deepEqual(await read(xlsx([{ name: 'S', xml: sheetXml([['a']]).replace('<sheetData>', ' '.repeat(45 * 1024 * 1024) + '<sheetData>') }])), [['a']]);
});

test('damaged files, and files of another kind, are refused in plain words', async () => {
  const good = xlsx(list(50));
  for (const cut of [30, 200, good.length >> 1, good.length - 30]) await refused(good.subarray(0, cut), 'cut.xlsx', 'damaged');
  const bent = Buffer.from(good); for (let i = 60; i < 400; i += 7) bent[i] ^= 0x5a; await refused(bent, 'bent.xlsx', 'damaged');
  const far = Buffer.from(good); far.writeUInt32LE(0xfffffff0, far.length - 6); await refused(far, 'far.xlsx', 'damaged');
  await refused(zip({ 'word/document.xml': '<w/>' }), 'letter.docx', 'damaged');
  await refused(xlsx([['a']], { parts: { 'xl/worksheets/sheet1.xml': '<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><worksheet><sheetData><row><c t="inlineStr"><is><t>&b;</t></is></c></row></sheetData></worksheet>' } }), 'entities.xlsx', 'damaged');
  await refused(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), 'old.xls', 'kind');
  await refused(good, 'macros.xlsm', 'kind');
  await refused(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]), 'photo.csv', 'kind');
  await refused(good, 'x.xlsx', 'kind', { kinds: ['csv'] });
  assert.equal((await read(good, 'named-wrong.csv')).length, 51, 'what the file is counts, not its name');
});

test('[SR-23] nothing in a workbook but its cells is opened: no macro, formula or outside link', async () => {
  const src = readFileSync(new URL('../js/xlsx-read.js', import.meta.url), 'utf8') + readFileSync(new URL('../js/import-sheet.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\beval\b|new Function|innerHTML|DOMParser|\bfetch\(|import\(/);
  const r = await readSheet(file(xlsx([['=cmd|calc', '@SUM(1)']], { parts: { 'xl/vbaProject.bin': Buffer.alloc(100), 'xl/externalLinks/externalLink1.xml': '<x/>', 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="http://evil.example/sheet.xml" TargetMode="External"/><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' } })));
  assert.deepEqual([...r.rows], [['=cmd|calc', '@SUM(1)']], 'kept as text; an export writes it so that no program runs it (csvOf)');
});

test('another file chosen meanwhile stops the first, silently', async () => {
  const stop = new AbortController(), job = readSheet(file(xlsx(list(5000))), { signal: stop.signal });
  setTimeout(() => stop.abort(), 5);
  const e = await job.then(() => null, x => x);
  assert.equal(e.why, 'stopped'); assert.equal(plainError(e), '');
  assert.equal((await read(xlsx(list(3)))).length, 4, 'and the next one reads as usual');
});

test('the page keeps answering while a large file is read', async () => {
  let last = performance.now(), gap = 0; const t = setInterval(() => { gap = Math.max(gap, performance.now() - last); last = performance.now(); }, 1);
  await read(xlsx(list(5000).map(r => [...r, ...Array(20).fill('Day 1, Day 2')]))); last = performance.now();
  clearInterval(t); assert.ok(gap < 400, `longest hold ${gap | 0} ms`);
});

test('text too long for its field refuses the whole file, and says where', async () => {
  const rows = await read(csv([['Email', 'Address'], [], ['a@example.test', 'x'.repeat(300)], ['b@example.test', 'x'.repeat(301)], ['c@example.test', 'x'.repeat(400)]]), 'x.csv');
  const cols = [{ i: 1, label: 'Address', max: LENGTHS.address }];
  assert.equal(tooLong(rows, cols), 'Row 4, Address: 301 characters, and at most 300 fit. 1 more cell is too long. Nothing was brought in. Shorten them, then choose the file again.');
  assert.equal(tooLong(rows.slice(0, 2), cols), '');
  assert.match(tooLong([['x'.repeat(201)]], []), /heading of column 1/);
});

test('days that do not exist', () => {
  assert.deepEqual(['2028-02-29', '2027-02-29', '2027-13-01', '2027-00-10', '2027-04-31', '0026-01-01', '', 'x'].map(realDay), [true, false, false, false, false, false, false, false]);
});

test('pasted rows follow the same limits', () => {
  assert.throws(() => readText(csv(list(LIMITS.rows + 1))), e => e.why === 'rows');
  assert.deepEqual([...readText('Name\tRound 1\nAnn\tDay 1, Day 2')], [['Name', 'Round 1'], ['Ann', 'Day 1, Day 2']]);
});

test('one import at a time: a second waits, and the turn is given back whatever happens', async () => {
  const asked = []; const store = { importTurn: async (kind, token, done) => { asked.push([kind, !!done]); } };
  let finish; const first = oneImport(store, 'members', () => new Promise(r => { finish = r; }));
  await assert.rejects(oneImport(store, 'members', async () => 'never'), e => plainError(e) === BUSY);
  await new Promise(r => setTimeout(r, 5)); finish('done'); assert.equal(await first, 'done');
  assert.deepEqual(asked, [['members', false], ['members', true]]);
  await assert.rejects(oneImport(store, 'members', async () => { throw new Error('no signal'); }), /no signal/);
  assert.equal(asked.at(-1)[1], true, 'given back after a failure');
  assert.equal(await oneImport(store, 'members', async () => 'again'), 'again');
  // refused by the database: the work never starts
  let ran = false;
  await assert.rejects(oneImport({ importTurn: async (k, t, done) => { if (!done) throw new Error('no permission'); } }, 'members', async () => { ran = true; }), /no permission/);
  assert.equal(ran, false);
  assert.equal(partWay(0, 5), ' Nothing was saved.'); assert.match(partWay(1240, 5000), /1,240 of 5,000 were saved/);
});
