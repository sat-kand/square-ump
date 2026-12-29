// Made-up Excel files for the tests: a real zip of real XML, written here so that each part can also be made wrong.
import { deflateRawSync, crc32 } from 'node:zlib';

const enc = s => (typeof s === 'string' ? Buffer.from(s) : s);
/** files: { path: text or bytes } -> a zip. stored: paths kept unpacked. */
export function zip(files, { stored = [] } = {}) {
  const parts = [], list = [];
  let at = 0;
  for (const [name, body] of Object.entries(files)) {
    const raw = enc(body), keep = stored.includes(name), data = keep ? raw : deflateRawSync(raw), n = Buffer.from(name);
    const head = Buffer.alloc(26); head.writeUInt16LE(20, 0); head.writeUInt16LE(keep ? 0 : 8, 4); head.writeUInt32LE(crc32(raw), 10); head.writeUInt32LE(data.length, 14); head.writeUInt32LE(raw.length >>> 0, 18); head.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), head, n, data);
    const tail = Buffer.alloc(42); tail.writeUInt16LE(20, 0); head.copy(tail, 2); tail.writeUInt32LE(at, 38);
    list.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2]), tail, n]));
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(18);
  end.writeUInt16LE(list.length, 4); end.writeUInt16LE(list.length, 6); end.writeUInt32LE(dir.length, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, dir, Buffer.from([0x50, 0x4b, 5, 6]), end]);
}
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const col = i => { let s = ''; for (let n = i + 1; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
// A cell: text, a number, { date: serial }, { xml: '<c …>' } as it stands, or nothing.
const cellXml = (v, ref) => v === '' || v == null ? '' : v.xml ? v.xml.replace('REF', ref) : typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : v.date !== undefined ? `<c r="${ref}" s="1"><v>${v.date}</v></c>`
  : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
export const sheetXml = rows => `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cellXml(v, col(x) + (y + 1))).join('')}</row>`).join('')}</sheetData></worksheet>`;
/** sheets: [{ name, rows or xml, state }]. parts: other files, or ones to replace. */
export function xlsx(sheets, { parts = {}, date1904 = false } = {}) {
  if (Array.isArray(sheets[0])) sheets = [{ name: 'Sheet1', rows: sheets }];
  return zip({
    '[Content_Types].xml': '<Types/>',
    'xl/workbook.xml': `<workbook xmlns:r="x"><workbookPr${date1904 ? ' date1904="1"' : ''}/><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="t/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    'xl/styles.xml': '<styleSheet><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, s.xml || sheetXml(s.rows)])), ...parts });
}
export const csv = rows => rows.map(r => r.map(c => (/[",\n\r]/.test(c) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\r\n');
export const file = (body, name = 'list.xlsx') => new File([body], name);
