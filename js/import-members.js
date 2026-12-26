// Bringing in the membership list an association already keeps (a spreadsheet, or the responses of a
// Google Form), so its members do not have to apply again.
//
// The file has a heading row; columns are found by their names, in any order:
//
//   First name | Last name | Email | Mobile
//   Jane       | Smith     | j.smith@example.com | 0400 000 000
//
// A single "Name" column works too. Everyone in the file becomes a member. A list with no heading
// row is read the old way: First name, Last name, email, mobile, accreditation no.
//
// Members already on the list (same email) keep their own details: the file only fills in what they have left
// blank. Each person in the plan is
// new, updated (with what changes) or existing (nothing to change).

// The person's own details a file can fill in when they are blank.
export const FILLABLE = [['firstName', 'First name'], ['lastName', 'Last name'], ['phone', 'Mobile'], ['dob', 'Date of birth'],
  ['address', 'Address'], ['accreditation', 'Accreditation no.'], ['accreditationProvider', 'Accreditation provider']];

import { parseTable } from './import-availability.js';
import { realDay, tooLong } from './import-sheet.js';
import { LENGTHS } from './import-limits.js';
import { emailKey, fullName, membershipOf } from './logic.js';

const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9@.]+/g, ' ').trim();
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Heading -> field. The first pattern that matches a heading wins; each field is taken once.
const FIELDS = [
  ['email', /e ?mail/],
  ['firstName', /^(first|given)( name)?$|first name|given name/],
  ['lastName', /^(last|sur|family)( ?name)?$|last name|surname|family name/],
  ['name', /^(full )?name$|member name|umpire name/],
  ['phone', /mobile|phone|contact (no|num)/],
  ['dob', /birth|dob|d\.?o\.?b/],
  ['address', /address|suburb/],
  ['accreditationProvider', /provider|accredited (by|with)|eligib|qualifi/],
  ['accreditation', /accreditation|accred|umpire (no|number)|card (no|number)|level/],
  ['type', /^(member(ship)? )?(type|category)$|type of member|^membership$/],
];

// The fields a column can go to, as the admin sees them when matching columns.
export const MEMBER_FIELDS = [
  ['email', 'Email'], ['firstName', 'First name'], ['lastName', 'Last name'], ['name', 'Full name'], ['phone', 'Mobile'],
  ['dob', 'Date of birth'], ['address', 'Address'], ['accreditation', 'Accreditation no.'], ['accreditationProvider', 'Accreditation provider'],
  ['type', 'Membership type'],
];
// Fields whose values can be translated one by one (a short list of answers, like a form's options).
export const VALUE_FIELDS = ['accreditationProvider'];
export const headKey = hd => norm(hd);
// Columns Square Ump does not keep (whether someone is active): not brought in, and not offered as a new field.
export const notKept = hd => /^(member(ship)? )?status$|^(active|inactive|umpiring|role)$/.test(norm(hd));

// The columns of a sheet: a saved choice for a heading wins, then the guess from its name. Returns field -> column.
export function matchColumns(head, saved = {}) {
  const cols = {};
  head.forEach((hd, i) => {
    const k = headKey(hd);
    if (k in saved) { if (MEMBER_FIELDS.some(([f]) => f === saved[k]) && !(saved[k] in cols)) cols[saved[k]] = i; }
  });
  head.forEach((hd, i) => {
    if (headKey(hd) in saved || Object.values(cols).includes(i)) return;
    const n = norm(hd);
    for (const [field, re] of FIELDS) if (!(field in cols) && re.test(n)) { cols[field] = i; break; }
  });
  return cols;
}

// A sensible first translation for a provider answer from a form ('I have passed the NSWCUSA Course').
export function providerGuess(v) {
  const n = norm(v);
  if (/nswcusa|nsw cricket umpires/.test(n)) return 'NSW Cricket Umpires & Scorers Association';
  if (/cricket australia|\bca\b/.test(n)) return 'Cricket Australia';
  if (/cricket nsw/.test(n)) return 'Cricket NSW';
  const m = /passed the (.+?) course/.exec(n);
  if (m) return m[1].toUpperCase();
  return (v || '').trim();
}

// A number a spreadsheet wrote in scientific notation (4.0000046E7) or with a decimal (423387957.0): back to plain digits.
export const sciNumber = v => /^\d+(\.\d+)?e[+-]?\d+$/i.test(String(v || '').trim());
// Australian mobiles that lost their leading 0 in a spreadsheet: 423387957 -> 0423387957.
export function phoneFrom(v) {
  let t = String(v || '').trim();
  if (sciNumber(t) || /^\d+\.0+$/.test(t)) { const n = Number(t); if (Number.isSafeInteger(Math.round(n))) t = String(Math.round(n)); }
  return /^4\d{8}$/.test(t) ? '0' + t : /^614\d{8}$/.test(t) ? '0' + t.slice(2) : t;
}

export function columnsOf(head) {
  const cols = {};
  head.forEach((hd, i) => {
    const n = norm(hd);
    for (const [field, re] of FIELDS) if (!(field in cols) && re.test(n)) { cols[field] = i; break; }
  });
  return cols;
}

// '15/04/2019', '2019-04-15', '15 Apr 2019', '2019' -> '2019-04-15' (a year alone -> 1 January); else '', and '' for a day that
// does not exist (31/02/2019): the database would refuse it half way through an import.
export function dateFrom(cell) { const d = dateIn(cell); return realDay(d) ? d : ''; }
function dateIn(cell) {
  const v = (cell || '').trim();
  if (!v) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(v);          // Australian order: day first
  if (m) { const y = m[3].length === 2 ? (m[3] > String(new Date().getFullYear()).slice(2) ? '19' : '20') + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  m = /^(\d{4})$/.exec(v);
  if (m) return `${m[1]}-01-01`;
  m = /^(\d{5})(\.\d+)?$/.exec(v);                                // an Excel date number that came through as a number
  if (m) return new Date(Date.UTC(1899, 11, 30) + Number(m[1]) * 86400000).toISOString().slice(0, 10);
  const t = Date.parse(v);
  if (!Number.isNaN(t)) { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  return '';
}

const typeKeysOf = set => new Set(set.types.map(t => t.key));
// Work out what a membership file would do, without changing anything.
// rows (from a file) or text (pasted); cols overrides the column guess; values translates answers per field.
// memberTypes: the association's membership types (logic.js); a type that is not one of them is ignored.
// custom: [{ i, key, label }] columns kept as the association's own fields (answers on the membership).
export function planMembers({ text, rows: given, cols: chosen, values = {}, members = [], memberTypes = { default: 'Member', types: [] }, custom = [] }) {
  const rows = given || parseTable(text);
  if (!rows.length) return { error: 'Paste the list, or choose a file.', people: [] };
  let cols = chosen || columnsOf(rows[0]);
  let body = rows.slice(1);
  if (!('email' in cols)) {
    // No heading row: the old one-line-per-member format.
    if (rows[0].some(c => EMAIL.test((c || '').trim()))) { cols = null; body = rows; }
    else return { error: chosen ? 'Choose which column has the email address.' : 'No Email column found. The first row should be the headings, with one called Email.', people: [] };
  }
  const byEmail = new Map(members.map(u => [u.email, u]));
  const typeKeys = new Map([[norm(memberTypes.default), ''], ...memberTypes.types.map(t => [norm(t.name), t.key])]);
  // Text too long for its field, or for a member's answers together: the whole file is refused before anything is saved.
  const LABEL = Object.fromEntries(MEMBER_FIELDS);
  const long = cols ? tooLong(rows, [...Object.entries(cols).filter(([f]) => LENGTHS[f]).map(([f, i]) => ({ i, label: LABEL[f] || f, max: LENGTHS[f] })), ...custom.map(c => ({ i: c.i, label: c.label, max: LENGTHS.answer }))])
    : tooLong(rows, rows[0].map((_, i) => ({ i, label: `column ${i + 1}`, max: LENGTHS.address })), { headings: false });
  if (long) return { error: long, people: [] };
  const unknown = new Set();
  const seen = new Set(), twice = new Set(), oddDates = [];
  const people = [], bad = [];
  for (const row of body) {
    const get = f => {
      const raw = cols && f in cols ? String(row[cols[f]] || '').trim() : '';
      const map = values[f];
      return map && raw && norm(raw) in map ? map[norm(raw)] : raw;
    };
    let p;
    if (cols) {
      const email = emailKey(get('email'));
      let first = get('firstName'), last = get('lastName');
      if (!first && get('name')) { const parts = get('name').split(/\s+/); first = parts[0]; last = parts.slice(1).join(' '); }
      if (first && last && norm(first).endsWith(' ' + norm(last))) first = first.slice(0, first.length - last.length).trim();   // 'Jane Smith' | 'Smith'
      p = { email, firstName: first, lastName: last, phone: phoneFrom(get('phone')), dob: dateFrom(get('dob')), address: get('address'),
        accreditation: get('accreditation'), accreditationProvider: get('accreditationProvider') };
      p.oddDate = !!get('dob') && !p.dob;
      const type = get('type');
      if (typeKeys.has(norm(type))) { p.membership = typeKeys.get(norm(type)); p.typeName = type; }
      else if (type) p.unknownType = type;
    } else {
      const parts = row.map(c => (c || '').trim());
      const at = parts.findIndex(x => EMAIL.test(x));
      p = { email: at < 0 ? '' : emailKey(parts[at]), firstName: at > 0 ? parts[0] : '', lastName: at > 1 ? parts.slice(1, at).join(' ') : '',
        phone: phoneFrom(parts[at + 1]), accreditation: parts[at + 2] || '', dob: '', address: '', accreditationProvider: '' };
    }
    if (cols) {
      const answers = {};
      for (const c of custom) { const v = String(row[c.i] || '').trim(); if (v) answers[c.key] = v; }
      if (Object.keys(answers).length) p.answers = answers;
    }
    if (!p.email || !EMAIL.test(p.email)) { if (row.some(c => (c || '').trim())) bad.push(row.join(', ')); continue; }
    if (seen.has(p.email)) { twice.add(p.email); continue; }                      // the same person twice in one file: the first row wins
    seen.add(p.email);
    const had = byEmail.get(p.email) || null;
    if (!had && !p.firstName) { bad.push(row.join(', ')); continue; }
    p.existing = had;
    if (p.oddDate) oddDates.push(p.email);
    if (p.unknownType) unknown.add(p.unknownType);
    p.name = had ? had.name : fullName(p.firstName, p.lastName);
    if (had) {
      // What the file would change: blanks it fills in, becoming a member.
      // A mobile a spreadsheet once turned into 4.0000046E7 counts as blank, so uploading the list again repairs it.
      const hadVal = k => (k === 'phone' && sciNumber(had.phone) ? '' : had[k]);
      p.fills = Object.fromEntries(FILLABLE.filter(([k]) => p[k] && !String(hadVal(k) || '').trim()).map(([k]) => [k, p[k]]));
      p.kept = FILLABLE.filter(([k]) => p[k] && String(hadVal(k) || '').trim() && norm(String(hadVal(k))) !== norm(p[k])).map(([, label]) => label);
      // The association's own fields: the same, blanks filled in, answers they have kept.
      const was = had.answers || {};
      const newAns = custom.filter(c => p.answers && p.answers[c.key] && !String(was[c.key] || '').trim());
      if (newAns.length) p.fills.answers = { ...was, ...Object.fromEntries(newAns.map(c => [c.key, p.answers[c.key]])) };
      p.kept.push(...custom.filter(c => p.answers && p.answers[c.key] && String(was[c.key] || '').trim() && norm(String(was[c.key])) !== norm(p.answers[c.key])).map(c => c.label));
      p.changes = [
        ...FILLABLE.filter(([k]) => k in p.fills).map(([, label]) => label),
        ...newAns.map(c => c.label),
        ...(p.membership !== undefined && p.membership !== (typeKeysOf(memberTypes).has(had.membership) ? had.membership : '') ? ['Membership type'] : []),
        ...(!['member', 'suspended'].includes(membershipOf(had)) ? ['Membership'] : []),
      ];
      p.status = p.changes.length ? 'updated' : 'existing';
    } else p.status = 'new';
    people.push(p);
  }
  const heavy = people.find(p => p.answers && JSON.stringify(p.answers).length > LENGTHS.answersBytes);
  if (heavy) return { error: `${heavy.name || heavy.email} has more in your association’s own fields than can be kept. Shorten it, or bring in fewer columns. Nothing was brought in.`, people: [] };
  return {
    error: people.length ? '' : (bad.length ? 'No one could be read. Each row needs an email address and a name.' : 'No one found in the list.'),
    people, bad,
    added: people.filter(p => p.status === 'new'),
    updated: people.filter(p => p.status === 'updated'),
    unchanged: people.filter(p => p.status === 'existing'),
    unknownTypes: [...unknown], twice: [...twice], oddDates,
  };
}
// A field given to two columns: only the first would be read, so the admin is asked. choice: column -> field. -> '' or what to do.
export function fieldTwice(choice) {
  const used = Object.values(choice).filter(Boolean), f = MEMBER_FIELDS.find(([k]) => used.filter(x => x === k).length > 1);
  return f ? `Two columns are set to ${f[1]}. Choose one of them, and remove the other.` : '';
}

// Write the plan. New people are added as members; people already on the list become members if they
// were not (a suspension stays). Returns counts.
// byHand (Add a member): someone new is invited and is a member only once they accept. A file upload makes them a member
// straight away, and they are invited to confirm their details.
const DETAILS = ['phone', 'dob', 'address', 'accreditation', 'accreditationProvider'];
const detailsOf = o => Object.fromEntries(DETAILS.filter(k => o[k]).map(k => [k, o[k]]));
// signal: stops after the person being saved. Those saved stay, and the same file brought in again carries on (stopped: true).
export async function applyMembers(store, plan, { newPid, onProgress, byHand = false, signal } = {}) {
  let added = 0, updated = 0, unchanged = 0, done = 0;
  const now = new Date().toISOString();
  for (const p of plan.people) {
    if (signal && signal.aborted) return { added, updated, unchanged, stopped: true };
    const invite = byHand && (!p.existing || (['unsent', 'pending', 'declined'].includes(p.existing.invite) && membershipOf(p.existing) !== 'member'));
    const assoc = { ...(invite ? { approved: false, nonMember: true, sendInvite: true } : { approved: true, nonMember: false }), ...(p.membership !== undefined ? { membership: p.membership } : {}), ...(p.joinedYear ? { joinedYear: p.joinedYear } : {}) };
    if (p.existing && p.status === 'existing') unchanged++;            // nothing to change: no write
    else if (p.existing) {
      const was = p.existing;
      const fills = p.fills || {};
      if (fills.firstName || fills.lastName) fills.name = was.name || fullName(fills.firstName || was.firstName, fills.lastName || was.lastName);
      // Not yet accepted: what this association has added is kept beside the invitation, not on the person.
      const invitedInfo = was.invite ? detailsOf(was.invite === 'pending' ? { ...was, ...fills } : fills) : null;
      await store.saveUmpire({ ...was, ...fills, ...assoc, ...(was.suspended || invite ? {} : { active: true }), rejected: false,     // a suspension stays
        ...(invitedInfo ? { invitedInfo } : {}), updatedAt: now });
      updated++;
    } else {
      await store.saveUmpire({ pid: newPid(), email: p.email, firstName: p.firstName, lastName: p.lastName, name: p.name,
        phone: p.phone, dob: p.dob, address: p.address, accreditation: p.accreditation, accreditationProvider: p.accreditationProvider,
        ...(p.answers ? { answers: p.answers } : {}), ...assoc, active: !invite, invitedInfo: detailsOf(p), updatedAt: now });
      added++;
    }
    if (onProgress) onProgress(++done, plan.people.length, added + updated);
  }
  return { added, updated, unchanged };
}
