// The meeting as a PDF an admin can save and pass on, on the association's letterhead: logo and name, the president, secretary and
// contact email, then the agenda. Once minutes are saved, who attended and who apologised, and the minutes, take the agenda's place.
// Never the whole list of people invited.

import { pdfDoc, downloadPdf, wrapText, fitText, textWidth } from './pdf.js';
import { logoUrl } from './org-logo.js';

const PAGE = [595.28, 841.89];                        // A4, upright
const M = 48, LINE = 15, BODY = 11.5, LOGO = 92, INDENT = 26;
const NAVY = [0.078, 0.149, 0.369];

// A word wider than the page (a long web address) is broken, never cut off.
const broken = (words, width, size, bold) => words.split(/(\s+)/).map(w => {
  if (textWidth(w, size, bold) <= width) return w;
  let out = '', line = '';
  for (const ch of w) { if (textWidth(line + ch, size, bold) > width) { out += line + ' '; line = ''; } line += ch; }
  return out + line;
}).join('');

// Who the letterhead names: the office bearers of exactly those titles (a vice-president is not the president) and the
// contact email, all as kept in Settings. What is not filled in is left out.
export function letterhead(org) {
  const holding = role => ((org && org.bearers) || []).filter(b => String(b.role || '').trim().toLowerCase() === role)
    .map(b => String(b.name || '').trim()).filter(Boolean).join(', ');
  return { president: holding('president'), secretary: holding('secretary'), email: String((org && org.contact && org.contact.email) || '').trim() };
}

// '2026-11-03' -> 'Tuesday 3 November 2026'
export const longDate = date => new Intl.DateTimeFormat('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${date}T00:00:00Z`)).replace(',', '');

// An agenda as typed: a line starting "3." or "3)" is a numbered item, headed by what comes before its colon; a line starting
// with a dash or a dot point is a bullet; anything else is printed as it is.
export const agendaLines = agenda => String(agenda || '').trim().split('\n').map(raw => {
  const line = raw.trim();
  const item = /^(\d{1,2})[.)]\s+(.*)$/.exec(line);
  if (item) {
    const colon = /:(\s|$)/.exec(item[2]);
    return { number: item[1], heading: colon ? item[2].slice(0, colon.index) : item[2], text: colon ? item[2].slice(colon.index + 1).trim() : '' };
  }
  const bullet = /^[-*•–]\s+(.*)$/.exec(line);
  return bullet ? { bullet: true, text: bullet[1] } : { text: line };
});

// org: { name, logo: a picture as js/pdf.js takes it, or null, president, secretary, email }.
// facts: the date, time and place, as words. minutes: null, or { published, attended: [names], apologies: [names], items: [{ title, text }] }.
export function buildMeetingPdf({ org = null, title, facts = [], agenda = '', minutes = null }) {
  const heading = `${String(title).replace(/\s+(agenda|minutes)$/i, '')} ${minutes ? 'minutes' : 'agenda'}`;
  const doc = pdfDoc({ size: PAGE, title: heading });
  const width = doc.width - 2 * M, bottom = doc.height - 62;     // the foot of each page is below this
  let y = 0;
  const page = () => { doc.page(); y = M + 8; };
  const room = need => { if (y + need > bottom) page(); };
  // Words as they were typed, line by line, wrapped to the page.
  const write = (words, { size = BODY, bold = false, grey = 0, color = null, x = M } = {}) => {
    for (const para of String(words ?? '').split('\n')) {
      for (const ln of para.trim() ? wrapText(broken(para, width - (x - M), size, bold), width - (x - M), size, bold, Infinity) : ['']) {
        room(0);
        doc.text(ln, x, y, { size, bold, grey, color });
        y += size * 1.4;
      }
    }
  };
  // A numbered item: its number in the margin, its heading in bold.
  const item = (number, words) => {
    y += 8; room(2 * LINE);
    doc.text(`${number}`, M, y, { size: 12.5, bold: true, color: NAVY });
    write(words, { size: 12.5, bold: true, x: M + INDENT });
  };

  // The logo keeps its shape inside a square, with the name beside it.
  const brand = ({ name, logo, president, secretary, email }) => {
    const top = 40, scale = logo ? LOGO / Math.max(logo.width, logo.height) : 0, w = logo ? logo.width * scale : 0, h = logo ? logo.height * scale : 0;
    const x = M + (logo ? w + 20 : 0), lines = wrapText(broken(name, width - (x - M), 25, true), width - (x - M), 25, true, 3);
    const tall = Math.max(h, lines.length * 30);
    if (logo) doc.image(logo, M, top + (tall - h) / 2, w, h);
    lines.forEach((ln, i) => doc.text(ln, x, top + (tall - lines.length * 30) / 2 + 23 + i * 30, { size: 25, bold: true, color: NAVY }));
    y = top + tall + 16;
    doc.line(M, y, M + width, y, { width: 3, color: NAVY });
    const cells = [['PRESIDENT', president, 1], ['SECRETARY', secretary, 1], ['EMAIL', email, 1.35]].filter(c => c[1]);
    if (cells.length) {
      let at = M, deepest = 0;
      for (const [label, value, share] of cells) {
        const cell = width * share / 3.35, fits = cell - 10;
        doc.text(label, at, y + 19, { size: 8.5, bold: true, grey: 0.4 });
        // A name wraps; an email address stays on its line, made smaller to fit.
        let size = 12.5;
        while (label === 'EMAIL' && size > 8 && textWidth(value, size, true) > fits) size -= 0.5;
        const parts = label === 'EMAIL' ? [fitText(value, fits, size, true)] : wrapText(broken(value, fits, size, true), fits, size, true, 3);
        parts.forEach((part, i) => doc.text(part, at, y + 35 + i * 15, { size, bold: true }));
        deepest = Math.max(deepest, parts.length);
        at += cell;
      }
      y += 31 + deepest * 15;
      doc.line(M, y, M + width, y);
    }
    y += 40;
  };

  page();
  if (org) brand(org);
  write(heading, { size: 20, bold: true });
  y -= 6;
  write(facts.filter(Boolean).join('  ·  '), { grey: 0.3 });
  if (minutes && !minutes.published) write('Not yet published', { grey: 0.3 });
  y += 12;

  if (!minutes) {
    let inItem = false;
    for (const line of agenda.trim() ? agendaLines(agenda) : []) {
      const x = M + (inItem ? INDENT : 0);
      if (line.number) { inItem = true; item(line.number, line.heading); write(line.text, { x: M + INDENT }); if (!line.text) y -= BODY * 1.4; }
      else if (line.bullet) { room(LINE); doc.text('•', x + 4, y, { size: BODY }); write(line.text, { x: x + 16 }); }
      else write(line.text, { x });
    }
  } else {
    let number = 0;
    for (const [label, names] of [['Attended', minutes.attended], ['Apologies', minutes.apologies]]) {
      item(++number, `${label} (${names.length})`);
      write(names.length ? names.join(', ') : 'None', { x: M + INDENT });
    }
    for (const it of minutes.items) {
      item(++number, it.title);
      if (it.text) write(it.text, { x: M + INDENT });
    }
  }

  // The foot of every page: whose it is, and where in it.
  const total = doc.pageCount;
  for (let i = 0; i < total; i++) {
    doc.select(i);
    const no = `Page ${i + 1} of ${total}`;
    doc.line(M, doc.height - 46, M + width, doc.height - 46);
    if (org) doc.text(fitText(org.name, width - 80, 8.5), M, doc.height - 32, { size: 8.5, grey: 0.4 });
    doc.text(no, M + width - textWidth(no, 8.5), doc.height - 32, { size: 8.5, grey: 0.4 });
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
