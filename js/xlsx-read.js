// Reading one sheet of an Excel (.xlsx) file in the browser, with no library: an .xlsx is a zip of XML files. Only
// js/import-sheet.js uses this; it sets the limits. The file is unpacked a little at a time and looked at as it comes, so a
// file made to grow without end is stopped on the way, not after it has filled the memory.
// Only the values saved in the cells are read. Formulas, macros, links to other files and pictures are never opened.
// Cells formatted as dates come back as 'YYYY-MM-DD'; numbers as written.

export class SheetError extends Error { constructor(message, why = '') { super(message); this.name = 'SheetError'; this.kind = 'app'; this.why = why; } }
export const damaged = () => new SheetError('This file is damaged, or isn’t a spreadsheet. Open it in Excel or Google Sheets, save it again as .xlsx or .csv, then choose it.', 'damaged');
export const stopped = () => Object.assign(new SheetError('', 'stopped'), { quiet: true });

const STEP = 8192;                 // packed bytes handed over at a time: at most about 8 MB can come out of one step

// Lets the page draw and answer taps between pieces of work, without the 4 ms a timer waits.
let turnAt = 0;
export async function breathe() {
  if (performance.now() - turnAt < 12) return;
  await new Promise(done => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); done(); }; c.port2.postMessage(0); });
  turnAt = performance.now();
}

// The zip's list of files. Sizes written in it are only claims: nothing is trusted or set aside because of them.
function zipEntries(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), td = new TextDecoder(), files = new Map();
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw damaged();
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw damaged();
    const nameLen = v.getUint16(p + 28, true), local = v.getUint32(p + 42, true);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), size = v.getUint32(p + 20, true);
    if (start + size > bytes.length) throw damaged();
    files.set(td.decode(bytes.subarray(p + 46, p + 46 + nameLen)), { method: v.getUint16(p + 10, true), locked: v.getUint16(p + 8, true) & 1, start, size });
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return files;
}

// One file of the zip as pieces of text. `count` hears of every byte that comes out, and throws when there are too many.
async function* unpack(bytes, f, count, signal, onPart) {
  if (f.locked || ![0, 8].includes(f.method)) throw damaged();
  const td = new TextDecoder();
  let at = f.start; const last = f.start + f.size;
  const packed = new ReadableStream({ pull(c) { if (at >= last) return c.close(); const to = Math.min(at + STEP, last); c.enqueue(bytes.slice(at, to)); at = to; } }, { highWaterMark: 0 });
  const reader = (f.method === 8 ? packed.pipeThrough(new DecompressionStream('deflate-raw')) : packed).getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (signal && signal.aborted) throw stopped();
      count(value.length);
      if (onPart) onPart(f.size ? (at - f.start) / f.size : 1);
      yield td.decode(value, { stream: true });
      await breathe();
    }
    yield td.decode();
  } finally { reader.cancel().catch(() => {}); }
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = s => (s.includes('&') ? s.replace(/&(?:#(\d{1,7})|#x([\da-fA-F]{1,6})|(\w{1,8}));/g, (all, d, x, n) => {
  if (n) return NAMED[n] ?? all;
  const c = d ? Number(d) : parseInt(x, 16); return c <= 0x10ffff ? String.fromCodePoint(c) : '';
}) : s);
const ATTR = new Map();
const attr = (tag, name) => {
  let re = ATTR.get(name); if (!re) ATTR.set(name, re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  const m = re.exec(tag); return m ? plain(m[1] ?? m[2]) : null;
};

// Goes through XML as it arrives: on.open(name, tag), on.close(name), on.text(words). Names come without their prefix. No entity but
// the five of XML is known, and a document that declares its own is refused.
async function scan(parts, on) {
  let buf = '';
  for await (const part of parts) {
    buf += part;
    const apos = buf.includes("'");
    let i = 0;
    for (;;) {
      const lt = buf.indexOf('<', i);
      if (lt < 0) { if (on.text && i < buf.length) { const amp = buf.lastIndexOf('&'); const to = amp > i && buf.length - amp < 12 ? amp : buf.length; on.text(plain(buf.slice(i, to))); i = to; } break; }
      if (lt > i) { if (on.text) on.text(plain(buf.slice(i, lt))); i = lt; }
      const c = buf.charCodeAt(lt + 1);
      if (c === 33 || c === 63) {                                                                   // <! or <?
        if (buf.length - lt < 9) break;
        const cdata = buf.startsWith('<![CDATA[', lt), closer = cdata ? ']]>' : c === 63 ? '?>' : buf.startsWith('<!--', lt) ? '-->' : null;
        if (!closer) throw damaged();
        const to = buf.indexOf(closer, lt + 4); if (to < 0) break;
        if (cdata && on.text) on.text(buf.slice(lt + 9, to));
        i = to + closer.length; continue;
      }
      let gt = buf.indexOf('>', lt);
      const quote = buf.indexOf('"', lt);
      if (gt > 0 && ((quote > 0 && quote < gt) || (apos && buf.slice(lt, gt).includes("'")))) {             // a > may stand inside quotes: find where they end
        let q = 0;
        for (gt = lt + 1; gt < buf.length; gt++) { const x = buf.charCodeAt(gt); if (q) { if (x === q) q = 0; } else if (x === 34 || x === 39) q = x; else if (x === 62) break; }
      }
      if (gt < 0 || gt >= buf.length) break;
      const close = c === 47, self = buf.charCodeAt(gt - 1) === 47;
      let to = lt + (close ? 2 : 1), from = to;
      for (; to < gt; to++) { const x = buf.charCodeAt(to); if (x === 58) from = to + 1; else if (x === 32 || x === 47 || (x >= 9 && x <= 13)) break; }
      const name = buf.slice(from, to);
      if (close) on.close?.(name); else { on.open?.(name, buf.slice(to, self ? gt - 1 : gt)); if (self) on.close?.(name); }
      i = gt + 1;
    }
    buf = buf.slice(i);
    if (buf.length > 1e6) throw damaged();                                                          // no tag is that long
  }
}

const column = ref => { const m = /^([A-Z]{1,3})\d+$/.exec(ref || ''); if (!m) return -1; let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

// Excel counts days from 30 December 1899 (a workbook made on an old Mac, from 1 January 1904). What is no date stays as written.
export function excelDate(serial, from1904 = false) {
  const n = Number(serial) + (from1904 ? 1462 : 0);
  if (!(n >= 0 && n < 2958466)) return String(serial);
  return new Date(Date.UTC(1899, 11, 30) + Math.round(n * 86400000)).toISOString().slice(0, 10);
}

// bytes: the file. meter: { row(cells, rowNumber), unzipped(bytes) }, which throws when there is too much (import-sheet.js).
// Reads the first sheet a person would see. -> { sheet, sheets }: its name, and the names of all that can be seen.
export async function readXlsx(bytes, meter, { signal, onProgress } = {}) {
  const files = zipEntries(bytes);
  const each = async (path, on, onPart) => { const f = files.get(path); if (!f) return false; await scan(unpack(bytes, f, meter.unzipped, signal, onPart), on); return true; };

  const sheets = [], targets = new Map();
  let from1904 = false;
  if (!await each('xl/workbook.xml', { open(n, t) {
    if (n === 'sheet') sheets.push({ name: attr(t, 'name') || '', id: attr(t, '\\w+:id') || attr(t, 'id'), hidden: /hidden/i.test(attr(t, 'state') || '') });
    else if (n === 'workbookPr') from1904 = /^(1|true)$/.test(attr(t, 'date1904') || '');
  } })) throw damaged();
  await each('xl/_rels/workbook.xml.rels', { open(n, t) { if (n === 'Relationship' && (attr(t, 'TargetMode') || '') !== 'External') { const to = attr(t, 'Target') || ''; targets.set(attr(t, 'Id'), to.startsWith('/') ? to.slice(1) : 'xl/' + to.replace(/^\.\//, '')); } } });
  const withCells = sheets.map(s => ({ ...s, path: targets.get(s.id) })).filter(s => s.path && !/chartsheets|dialogsheets|macrosheets/i.test(s.path) && files.has(s.path));
  const seen = withCells.filter(s => !s.hidden), sheet = seen[0] || withCells[0] || { name: '', path: 'xl/worksheets/sheet1.xml' };
  if (!files.has(sheet.path)) throw new SheetError('The workbook has no sheet to read.', 'empty');

  // Which cell styles are dates.
  const custom = {}, xfs = []; let inXfs = false;
  await each('xl/styles.xml', { open(n, t) {
    if (n === 'numFmt') custom[attr(t, 'numFmtId')] = attr(t, 'formatCode') || ''; else if (n === 'cellXfs') inXfs = true; else if (n === 'xf' && inXfs) xfs.push(Number(attr(t, 'numFmtId') || 0));
  }, close(n) { if (n === 'cellXfs') inXfs = false; } });
  const dates = xfs.map(id => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (custom[id] !== undefined && /[dmy]/i.test(custom[id].replace(/\[[^\]]*\]|"[^"]*"/g, ''))));

  const shared = []; let si = null, inT = false, inPh = false;
  await each('xl/sharedStrings.xml', {
    open(n) { if (n === 'si') si = ''; else if (n === 't') inT = true; else if (n === 'rPh') inPh = true; },
    close(n) { if (n === 'si') { shared.push(si); si = null; } else if (n === 't') inT = false; else if (n === 'rPh') inPh = false; },
    text(s) { if (inT && !inPh && si !== null) si += s; } });

  let row = null, no = 0, cell = null, value = '', take = false;
  await each(sheet.path, {
    open(n, t) {
      if (n === 'row') { row = []; const r = Number(attr(t, 'r')); no = r > no ? r : no + 1; }
      else if (n === 'c' && row) { cell = { at: column(attr(t, 'r')), type: attr(t, 't'), style: Number(attr(t, 's') || 0) }; value = ''; }
      else if (cell && (n === 'v' || (n === 't' && cell.type === 'inlineStr'))) take = true;            // never <f>: a formula is not read
    },
    text(s) { if (take) value += s; },
    close(n) {
      if (n === 'v' || n === 't') take = false;
      else if (n === 'c' && cell) {
        const { type, style } = cell;
        const val = type === 's' ? shared[Number(value)] ?? '' : type === 'b' ? (value === '1' ? 'TRUE' : 'FALSE') : type === 'e' ? ''         // an error such as #REF! is no answer
          : type === 'd' ? value.slice(0, 10) : value !== '' && dates[style] && (!type || type === 'n') ? excelDate(value, from1904) : value;
        row.push([cell.at < 0 ? (row.length ? row[row.length - 1][0] + 1 : 0) : cell.at, val]); cell = null;
      } else if (n === 'row' && row) { meter.row(row, no); row = null; }
    } }, onProgress);
  return { sheet: sheet.name, sheets: seen.map(s => s.name) };
}
