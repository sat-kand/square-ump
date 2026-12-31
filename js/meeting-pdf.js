// The meeting as a PDF an admin can save and pass on: the association's logo and name, when, where and who, then the agenda. Once minutes are saved,
// who attended and who apologised, and the minutes, take the agenda's place. Never the whole list of people invited.

import { pdfDoc, downloadPdf, wrapText, textWidth } from './pdf.js';
import { logoUrl } from './org-logo.js';

const PAGE = [595.28, 841.89];                        // A4, upright
const M = 48, LINE = 14, BODY = 10, LOGO = 44;

// A word wider than the page (a long web address) is broken, never cut off.
const broken = (words, width, size, bold) => words.split(/(\s+)/).map(w => {
  if (textWidth(w, size, bold) <= width) return w;
  let out = '', line = '';
  for (const ch of w) { if (textWidth(line + ch, size, bold) > width) { out += line + ' '; line = ''; } line += ch; }
  return out + line;
}).join('');

// agenda: as typed. facts: [[label, words]]. minutes: null, or { published, attended: [names], apologies: [names], items: [{ title, text }] }.
// org: { name, logo: a picture as js/pdf.js takes it, or null }.
export function buildMeetingPdf({ org = null, title, facts = [], agenda = '', minutes = null }) {
  const doc = pdfDoc({ size: PAGE, title });
  const width = doc.width - 2 * M, bottom = doc.height - M;
  let y = 0;
  const page = () => { doc.page(); y = M + 12; };
  const room = need => { if (y + need > bottom) page(); };
  // Words as they were typed, line by line, wrapped to the page.
  const write = (words, { size = BODY, bold = false, grey = 0, x = M } = {}) => {
    for (const para of String(words ?? '').split('\n')) {
      for (const ln of para.trim() ? wrapText(broken(para, width - (x - M), size, bold), width - (x - M), size, bold, Infinity) : ['']) {
        room(0);
        doc.text(ln, x, y, { size, bold, grey });
        y += size + 4;
      }
    }
  };
  const heading = words => { y += LINE; room(3 * LINE); write(words, { size: 12, bold: true }); y += 2; };

  // The logo keeps its shape inside a square, with the name beside it.
  const brand = ({ name, logo }) => {
    const scale = logo ? LOGO / Math.max(logo.width, logo.height) : 0, w = logo ? logo.width * scale : 0, h = logo ? logo.height * scale : 0;
    const x = M + (logo ? w + 12 : 0), lines = wrapText(name, width - (x - M), 13, true, 2);
    if (logo) doc.image(logo, M, y - 10, w, h);
    lines.forEach((ln, i) => doc.text(ln, x, y - 10 + Math.max(h, 13) / 2 + 4.5 + (i - (lines.length - 1) / 2) * 17, { size: 13, bold: true }));
    y += Math.max(h - 10, lines.length * 17 - 8) + 14;
    doc.line(M, y, M + width, y);
    y += 24;
  };

  page();
  if (org) brand(org);
  write(title, { size: 16, bold: true });
  y += 6;
  for (const [label, words] of facts) { room(LINE); doc.text(label, M, y, { size: BODY, grey: 0.4 }); write(words, { x: M + 56 }); }

  if (!minutes) {
    if (agenda.trim()) { heading('Agenda'); write(agenda.trim()); }
    return doc;
  }
  heading(minutes.published ? 'Minutes' : 'Minutes (not yet published)');
  for (const [label, names] of [['Attended', minutes.attended], ['Apologies', minutes.apologies]]) {
    write(`${label} (${names.length})`, { bold: true });
    write(names.length ? names.join(', ') : 'None');
    y += 6;
  }
  for (const item of minutes.items) {
    y += 8; room(2 * LINE);
    write(item.title, { bold: true });
    if (item.text) write(item.text);
  }
  return doc;
}

export const meetingFileName = (title, date) => `${`${title} ${date}`.replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()}.pdf`;

// The logo as the PDF needs it: a JPEG on white, at most 240 pixels a side. null when it cannot be had: the name stands alone.
// logo: as kept on the association (org.logo), which is the file's name, not its address.
export async function logoPicture(logo) {
  const src = logoUrl(logo);
  if (!src) return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = src;
    await img.decode();
    const w = img.naturalWidth || 240, h = img.naturalHeight || 240, k = Math.min(1, 240 / Math.max(w, h));      // an SVG may give no size
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);      // JPEG has no see-through
    g.drawImage(img, 0, 0, c.width, c.height);
    return { jpeg: atob(c.toDataURL('image/jpeg', 0.9).split(',')[1]), width: c.width, height: c.height };
  } catch (e) { console.warn('logo', e); return null; }
}

export function saveMeetingPdf(meeting, opts) {
  downloadPdf(buildMeetingPdf(opts), meetingFileName(meeting.title, meeting.date));
}
