// Every import, now and later, goes through the shared reader (js/import-sheet.js), so no page can skip a limit.
// Failing here: read the file with readSheet, check lengths with tooLong, and save inside oneImport.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('../js/', import.meta.url);
const src = Object.fromEntries(readdirSync(dir).filter(f => f.endsWith('.js') && !f.startsWith('vendor-')).map(f => [f, readFileSync(new URL(f, dir), 'utf8').replace(/^\s*\/\/.*$/gm, '')]));
const using = re => Object.keys(src).filter(f => re.test(src[f])).sort();

test('[SR-23] only the shared reader opens a spreadsheet', () => {
  assert.deepEqual(using(/xlsx-read\.js|\breadXlsx\b/), ['import-sheet.js', 'xlsx-read.js']);
  assert.deepEqual(using(/\.arrayBuffer\(|readAsText|readAsArrayBuffer|readAsBinaryString|DecompressionStream/), ['import-sheet.js', 'xlsx-read.js']);
  assert.deepEqual(using(/new FileReader/), ['org-logo.js'], 'the logo is a picture, with limits of its own');
});

test('[SR-23] a page that lets a file be chosen reads it with readSheet, and saves it one import at a time', () => {
  const pages = using(/type: 'file'/).filter(f => src[f].replace(/type: 'file'[^)]*accept: 'image\//g, '').includes("type: 'file'"));
  assert.deepEqual(pages, ['views-admin.js', 'views-fixtures.js']);
  for (const f of pages) { assert.match(src[f], /\breadSheet\(/, f); assert.match(src[f], /\boneImport\(/, f); assert.doesNotMatch(src[f], /\.files\[0\]\)?\.(text|stream|slice)\(/, f); }
  for (const f of ['import-members.js', 'import-availability.js', 'fixtures.js']) assert.match(src[f], /\btooLong\(/, f);
});

test('a limit is written in one place', () => {
  const others = Object.entries(src).filter(([f]) => f !== 'import-limits.js' && /import|fixtures|xlsx/.test(f));
  for (const [f, s] of others) assert.doesNotMatch(s, /\b(5000|250000|5 \* 1024 \* 1024|50 \* 1024 \* 1024|32767)\b/, f);
});
