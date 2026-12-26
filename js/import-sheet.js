// The one way a spreadsheet comes into Square Ump: a file (.xlsx, .csv) or rows pasted from one. It looks at the file, reads it
// within the limits (import-limits.js) without holding up the page, and hands back rows of text. What the rows mean is each
// import's own business (import-members.js, import-availability.js, fixtures.js). A new import uses readSheet, tooLong and
// oneImport; tests/import-guard.test.mjs fails when a page reads a spreadsheet any other way.
// Reading here protects this browser. What is saved is checked again by the database, whoever sends it.

import { LIMITS, LENGTHS } from './import-limits.js';
import { readXlsx, SheetError, damaged, stopped, breathe } from './xlsx-read.js';

const many = n => n.toLocaleString('en-AU');
const mb = n => `${Math.round(n / 1024 / 1024)} MB`;
export const TOO = {
  big: () => `This file is larger than ${mb(LIMITS.fileBytes)}. Remove pictures and extra sheets, or split it into smaller files.`,
  unzipped: () => 'This workbook holds too much to read. Save only the sheet you need as a CSV file, then choose that.',
  rows: () => `This sheet has more than ${many(LIMITS.rows)} rows. Split it into smaller files and bring them in one after the other.`,
  columns: () => `This sheet has more than ${LIMITS.columns} columns. Remove the ones you don’t need, then choose it again.`,
  cells: () => `This sheet has more than ${many(LIMITS.cells)} filled cells. Remove columns you don’t need, or split it into smaller files.`,
  cell: no => `Row ${no} has a cell with more than ${many(LENGTHS.any)} characters. Shorten it, then choose the file again.`,
};

// Counts what comes in and keeps it. An empty row is left out; so are empty columns after the last one in use.
// rows.nos: the number each row has in the sheet, for telling a person where to look.
function meter() {
  const rows = [], nos = [];
  let cells = 0, bytes = 0, width = 0;
  const m = {
    unzipped(n) { bytes += n; if (bytes > LIMITS.unzippedBytes) throw new SheetError(TOO.unzipped(), 'unzipped'); },
    // cells: [[column, text]], in any order
    row(list, no) {
      const row = [];
      for (const [at, text] of list) {
        if (!text || String(text).trim() === '') continue;
        if (at >= LIMITS.columns) throw new SheetError(TOO.columns(), 'columns');
        if (text.length > LENGTHS.any) throw new SheetError(TOO.cell(no), 'cell');
        if (++cells > LIMITS.cells) throw new SheetError(TOO.cells(), 'cells');
        row[at] = text;
      }
      if (!row.length) return;
      if (rows.length > LIMITS.rows) throw new SheetError(TOO.rows(), 'rows');             // the headings, and as many rows as are allowed
      width = Math.max(width, row.length);
      rows.push(Array.from(row, x => x ?? '')); nos.push(no);
    },
    done() { for (const r of rows) while (r.length < width) r.push(''); return Object.defineProperty(rows, 'nos', { value: nos }); },
  };
  return m;
}

// Text as rows, one at a time: [cells, row number]. tabs: cells are between tabs and quotes mean nothing (rows pasted from a
// sheet); else commas or tabs, with quotes around cells that hold them.
function* textRows(text, tabs) {
  let no = 0;
  if (tabs) {
    for (let i = 0; i <= text.length;) { let n = text.indexOf('\n', i); if (n < 0) n = text.length; yield [text.slice(i, text[n - 1] === '\r' && n > i ? n - 1 : n).split('\t'), ++no]; i = n + 1; }
    return;
  }
  let row = [], cur = '', q = false, from = 0;
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (q) {
      if (c !== 34) continue;
      cur += text.slice(from, i);
      if (text.charCodeAt(i + 1) === 34) { cur += '"'; i++; } else q = false;
      from = i + 1;
    } else if (c === 34) { cur += text.slice(from, i); q = true; from = i + 1; }
    else if (c === 44 || c === 9) { row.push(cur + text.slice(from, i)); cur = ''; from = i + 1; if (row.length > 20000) throw new SheetError(TOO.columns(), 'columns'); }
    else if (c === 10 || c === 13) {
      row.push(cur + text.slice(from, i)); cur = '';
      if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
      from = i + 1; yield [row, ++no]; row = [];
    }
  }
  row.push(cur + text.slice(from)); yield [row, ++no];
}
const clean = text => String(text || '').replace(/^\ufeff/, '');
const byTabs = text => text.includes('\t');                                       // rows pasted from a sheet hold commas inside their cells
const add = (m, row, no) => m.row(row.map((x, i) => [i, x]), no);

/** Rows pasted, or text in hand. commas: quotes and commas count even when the text holds tabs (PlayHQ's report). */
export function readText(text, { commas = false } = {}) {
  const t = clean(text);
  if (t.length > LIMITS.fileBytes) throw new SheetError(TOO.big(), 'big');
  const m = meter();
  for (const [row, no] of textRows(t, !commas && byTabs(t))) add(m, row, no);
  return m.done();
}

const starts = (b, ...sig) => sig.every((x, i) => b[i] === x);
/**
 * Reads a chosen file. kinds: which it may be ('xlsx', 'csv'); what the file is counts, not what it is called.
 * signal: stops it (another file was chosen). -> { rows, sheet, sheets }; every refusal is a SheetError in plain words.
 */
export async function readSheet(file, { kinds = ['xlsx', 'csv'], commas = false, signal, onProgress } = {}) {
  if (!file || !file.size) throw new SheetError('This file is empty.', 'empty');
  if (file.size > LIMITS.fileBytes) throw new SheetError(TOO.big(), 'big');                // before a byte of it is read
  const only = kinds.length > 1 ? 'Choose an Excel (.xlsx) or CSV file.' : kinds[0] === 'csv' ? 'Choose a CSV file.' : 'Choose an Excel (.xlsx) file.';
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (signal && signal.aborted) throw stopped();
    if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) throw new SheetError('This is an older Excel file, or one with a password. In Excel, save it as .xlsx without a password.', 'kind');
    const m = meter();
    if (starts(bytes, 0x50, 0x4b, 3, 4)) {
      if (!kinds.includes('xlsx')) throw new SheetError(only, 'kind');
      if (/\.xls[mb]$/i.test(file.name || '')) throw new SheetError('Files with macros can’t be used. In Excel, save it as .xlsx.', 'kind');
      const about = await readXlsx(bytes, m, { signal, onProgress });
      return { rows: m.done(), ...about };
    }
    const wide = starts(bytes, 0xff, 0xfe) ? 'utf-16le' : starts(bytes, 0xfe, 0xff) ? 'utf-16be' : '';
    if (!kinds.includes('csv') || (!wide && bytes.subarray(0, 4096).includes(0))) throw new SheetError(only, 'kind');          // pictures, PDFs and the like
    const text = clean(new TextDecoder(wide || 'utf-8').decode(bytes));
    for (const [row, no] of textRows(text, !commas && byTabs(text))) {
      add(m, row, no);
      if (no % 200 === 0) { await breathe(); if (signal && signal.aborted) throw stopped(); }
    }
    return { rows: m.done(), sheet: '', sheets: [] };
  } catch (e) {
    if (e instanceof SheetError) throw e;
    console.error(e);                                                                       // what the browser said, for the console only
    throw damaged();
  }
}

/** Is 'YYYY-MM-DD' a day that exists? A sheet can say 31/02/2026, and the database would refuse it half way through. */
export const realDay = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); if (!m) return false; const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3])); return +m[1] > 1899 && d.getUTCMonth() === m[2] - 1 && d.getUTCDate() === +m[3]; };

/**
 * Looks for text longer than its field. cols: [{ i, label, max }]. -> '' or a sentence that says where. The whole file is refused:
 * nothing is cut short, and nothing is saved.
 */
export function tooLong(rows, cols, { headings = true } = {}) {
  const at = r => (rows.nos ? rows.nos[r] : r + 1);
  if (headings) for (const [i, hd] of (rows[0] || []).entries()) if (String(hd).trim().length > LENGTHS.heading) return `The heading of column ${i + 1} is longer than ${LENGTHS.heading} characters. Shorten it, then choose the file again.`;
  let first = '', n = 0;
  for (let r = headings ? 1 : 0; r < rows.length; r++) for (const c of cols) {
    const len = String(rows[r][c.i] ?? '').trim().length;
    if (len > c.max && ++n === 1) first = `Row ${at(r)}, ${c.label}: ${many(len)} characters, and at most ${many(c.max)} fit.`;
  }
  return !n ? '' : `${first}${n > 1 ? ` ${many(n - 1)} more ${n === 2 ? 'cell is' : 'cells are'} too long.` : ''} Nothing was brought in. Shorten ${n > 1 ? 'them' : 'it'}, then choose the file again.`;
}

export const BUSY = 'Another import of yours is still running. Wait for it to finish, then try again.';
let running = false;
/**
 * Runs one import: one at a time for each person, in this tab, this browser (its locks) and on every device (import_turn, which also
 * asks for the permission and an open association before the first row). The turn is renewed while it runs and given back at the end.
 */
export async function oneImport(store, kind, work) {
  if (running) throw new SheetError(BUSY, 'busy');
  running = true;
  const turn = async () => {
    const token = crypto.randomUUID(), ask = done => (store.importTurn ? store.importTurn(kind, token, done) : null);
    await ask(false);
    const again = setInterval(() => Promise.resolve(ask(false)).catch(e => console.warn('import turn', e)), 45000);
    try { return await work(); } finally { clearInterval(again); await Promise.resolve(ask(true)).catch(e => console.warn('import turn', e)); }       // (it lapses by itself)
  };
  try {
    const locks = typeof navigator !== 'undefined' && navigator.locks;
    if (!locks) return await turn();
    return await locks.request('su-import', { ifAvailable: true }, lock => { if (!lock) throw new SheetError(BUSY, 'busy'); return turn(); });
  } finally { running = false; }
}

/** Why an import that was under way ended early, and what is saved. Bringing the same file in again carries on. */
export const partWay = (done, of) => (done ? ` ${many(done)} of ${many(of)} were saved. Bring the same file in again to carry on: those are left as they are.` : ' Nothing was saved.');
