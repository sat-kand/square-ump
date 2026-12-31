// The meeting as a PDF an admin can save and pass on: when, where and who, then the agenda. Once minutes are saved,
// who attended and who apologised, and the minutes, take the agenda's place. Never the whole list of people invited.

import { pdfDoc, downloadPdf, wrapText, textWidth } from './pdf.js';

const PAGE = [595.28, 841.89];                        // A4, upright
const M = 48, LINE = 14, BODY = 10;

// A word wider than the page (a long web address) is broken, never cut off.
const broken = (words, width, size, bold) => words.split(/(\s+)/).map(w => {
  if (textWidth(w, size, bold) <= width) return w;
  let out = '', line = '';
  for (const ch of w) { if (textWidth(line + ch, size, bold) > width) { out += line + ' '; line = ''; } line += ch; }
  return out + line;
}).join('');

// agenda: as typed. facts: [[label, words]]. minutes: null, or { published, attended: [names], apologies: [names], items: [{ title, text }] }.
export function buildMeetingPdf({ title, facts = [], agenda = '', minutes = null }) {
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

  page();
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

export function saveMeetingPdf(meeting, opts) {
  downloadPdf(buildMeetingPdf(opts), meetingFileName(meeting.title, meeting.date));
}
