// Pure allocation logic: no DOM, no network, no database. Fully unit-tested.
//
// Data shapes
//   umpire : { pid, email, name, phone, active }
//   game   : { id, comp, grade, roundName, matchType, days:[{day,date,time}],
//              home:{name,org}, away:{name,org}, ground, slots, alloc, ... }
//   alloc  : { '2026-10-10': [ {p:pid, n:name} | null, ... ] }   (one entry per slot)
//   avail  : { [email]: { days: { 'senior:2026-10-10': 'yes'|'no' } } }
//            Availability is given separately per competition (senior / t20 / junior),
//            so a key is `${competition}:${date}`.

import { membershipYear } from './membership-year.js';

export const AVAIL = { YES: 'yes', MAYBE: 'maybe', NO: 'no' };

// ---------- competitions ---------------------------------------------------

// ---------- groups --------------------------------------------------------
// A GROUP is a set of grades an association allocates together, named after its own competitions
// ("Shires", "Frank Gray", ...). Groups decide the Allocate tiles, what umpires give availability for,
// and the report's sections. Nothing is built in: an association's groups are suggested from its own
// fixtures the first time they load. Until then there is one placeholder group holding every grade.
// Keys are short ids made from the group's name; availability is stored per group key.
export const DEFAULT_GROUPS = [{ key: 'all', name: 'All grades' }];
// The live list, in display order, as { key, label }. Replaced in place by setGroups().
export const COMPS = DEFAULT_GROUPS.map(g => ({ key: g.key, label: g.name }));
let GRADE_GROUP = {};           // grade name -> group key
let ORG_NAME = '';

// A short id for a group name: "Frank Gray" -> "frank-gray".
export const groupKeyOf = name => (name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'group';

// The group a competition name would be suggested into, if the association has it.
// The group whose name shares the most of the competition's own words ("Junior" in "PDCA Junior Competition" is the
// Juniors group: a word and its plural count as the same), else null.
const nameWords = s => (String(s || '').match(/[A-Za-z0-9']+/g) || []).map(w => w.toLowerCase().replace(/'s$/, '').replace(/s$/, '')).filter(Boolean);
export function guessGroup(compName) {
  const want = new Set(nameWords(suggestGroupName(compName || '', ORG_NAME)));
  let best = null, score = 0;
  for (const c of COMPS) {
    const have = nameWords(c.label || c.key);
    const n = have.filter(w => want.has(w)).length;
    const s = n / Math.max(have.length, want.size || 1);         // the closer the names, the better
    if (s > score) { score = s; best = c.key; }
  }
  return best;
}

export function setGroups(org) {
  // An association that has set its groups keeps them, even none; one that never has falls back to All grades.
  const list = (org && Array.isArray(org.groups)) ? org.groups : DEFAULT_GROUPS;
  COMPS.splice(0, COMPS.length, ...list.map(g => ({ key: g.key, label: g.name, ...(g.addedAt ? { addedAt: g.addedAt } : {}), ...(g.closed ? { closed: true } : {}) })));
  GRADE_GROUP = { ...((org && org.gradeGroups) || {}) };
  ORG_NAME = (org && org.name) || '';
}
// Whether members can give availability for a group. Every group is open unless the officer closed it in Settings.
export const groupOpen = key => { const c = COMPS.find(x => x.key === key); return !(c && c.closed); };
// The association's first group: where a game with no group of its own goes.
export const firstGroup = () => (COMPS[0] ? COMPS[0].key : DEFAULT_GROUPS[0].key);

// A game's (or a competition name's) group: the association's choice for its grade, else the group its
// competition's name suggests, else its first group.
export function compKeyOf(x) {
  if (x && typeof x === 'object' && x.grade && GRADE_GROUP[x.grade] && COMPS.some(c => c.key === GRADE_GROUP[x.grade])) return GRADE_GROUP[x.grade];
  return guessGroup((typeof x === 'string' ? x : (x && x.comp)) || '') || firstGroup();
}
export const groupOrder = key => { const i = COMPS.findIndex(c => c.key === key); return i < 0 ? 99 : i; };

// A group name suggested from a competition's own name, unique to the association: the words left
// once the association's name or initials, the year and generic words ("Competition", "Summer",
// "Cricket", "Shield"...) are taken out. "Sydney Shires Competition" -> "Shires", "Frank Gray Shield
// (U24's)" -> "Frank Gray", "PDCA Junior Competition" -> "Junior", "BCDCA - GIRL'S LEAGUE" -> "Girl's League".
const GENERIC = /^(?:competitions?|comp|summer|winter|spring|autumn|season|cricket|association|district|club|shield|cup|trophy|the|of|and|&|-|–)$/i;
export function suggestGroupName(compName, orgName = '') {
  const orgWords = new Set((orgName.match(/[A-Za-z0-9']+/g) || []).map(w => w.toLowerCase()));
  const initials = (orgName.split(/[\s-]+/).filter(Boolean).map(w => w[0]).join('')).toUpperCase();
  const isSubseq = (a, b) => { let i = 0; for (const c of b) if (c === a[i]) i++; return i === a.length; };
  const isInitials = t => { const bare = t.replace(/&/g, ''); return /^[A-Z&]{3,}$/.test(t) && bare.length >= 3 && isSubseq(bare, initials); };
  const clean = n => n.replace(/\([^)]*\)/g, ' ').replace(/\b(?:19|20)\d\d(?:\/\d{2,4})?\b/g, ' ').replace(/\bseason\s+\d+\b/ig, ' ');
  const base = clean(compName || '').split(/\s+/).filter(Boolean).filter(w => !GENERIC.test(w));
  const seen = new Set();
  let words = base.filter(w => !isInitials(w)).filter(w => { const k = w.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  // Words shared with the association's name ("Nepean District ..." -, "Sydney" in Sydney Shires), from the
  // front, while something is left.
  while (words.length > 1 && orgWords.has(words[0].toLowerCase())) words.shift();
  let name = words.join(' ').replace(/^[-–&\s]+|[-–&\s]+$/g, '');
  if (!name) name = base.join(' ') || (compName || '').trim() || 'Group';      // only initials left: keep them ("SMCA")
  if (name === name.toUpperCase() && /[A-Z]{3}/.test(name) && !/^[A-Z&]+$/.test(name)) {
    name = name.toLowerCase().replace(/(^|[\s-])([a-z])/g, (m, a, c) => a + c.toUpperCase()).replace(/\bt(\d+)/g, 'T$1');
  }
  return name;
}

// Groups for a set of competitions: one per suggested name (competitions that come out with the same
// name share it; if two different ones would clash, their bracketed part tells them apart). An existing
// group with the same name keeps its key; a new one gets a key made from its name.
export function suggestGroups(comps, orgName = '', existing = []) {
  const names = new Map();                              // comp name -> group name
  for (const c of comps) names.set(c, suggestGroupName(c, orgName));
  const byName = new Map();
  for (const [c, n] of names) { if (!byName.has(n)) byName.set(n, []); byName.get(n).push(c); }
  for (const [n, cs] of [...byName]) {                  // "Premier (Men's)" / "Premier (Women's)"
    const tags = cs.map(c => (c.match(/\(([^)]*)\)/) || [])[1]);
    if (cs.length > 1 && tags.every(Boolean) && new Set(tags).size === cs.length) {
      byName.delete(n);
      cs.forEach((c, i) => { const nn = `${n} (${tags[i]})`; names.set(c, nn); byName.set(nn, [c]); });
    }
  }
  const used = new Set();
  const groups = [];
  for (const n of byName.keys()) {                     // in the order the competitions came in
    const had = existing.find(g => g.name === n && !used.has(g.key));
    let key = had ? had.key : groupKeyOf(n);
    if (!had) for (let i = 2; used.has(key) || existing.some(g => g.key === key && g.name !== n); i++) key = `${groupKeyOf(n)}-${i}`;
    used.add(key);
    groups.push({ key, name: n });
  }
  const compGroup = Object.fromEntries([...names].map(([c, n]) => [c, groups.find(g => g.name === n).key]));
  return { groups, compGroup };
}

export function compLabel(key) { return (COMPS.find(c => c.key === key) || { label: key }).label; }
export function availKey(comp, date) { return `${comp}:${date}`; }

// The (competition, date) pairs a set of games needs availability for.
export function roundColumns(games) {
  const seen = new Map();
  for (const g of games) {
    if (g.removed) continue;
    const comp = compKeyOf(g);
    for (const d of g.days) seen.set(availKey(comp, d.date), { comp, date: d.date, key: availKey(comp, d.date) });
  }
  const order = k => COMPS.findIndex(c => c.key === k);
  return [...seen.values()].sort((a, b) => a.date.localeCompare(b.date) || order(a.comp) - order(b.comp));
}

// ---------- dates ---------------------------------------------------------

const MONTHS = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];

export function fmtDay(date) {
  const d = new Date(date + 'T00:00:00Z');
  return d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// ['2026-10-10','2026-10-17'] -> '10/17 OCT'
export function fmtRange(dates) {
  const ds = [...new Set(dates)].sort();
  if (!ds.length) return '';
  const parts = ds.map(d => ({ day: Number(d.slice(8, 10)), mon: Number(d.slice(5, 7)) - 1 }));
  const sameMonth = parts.every(p => p.mon === parts[0].mon);
  if (sameMonth) return parts.map(p => p.day).join('/') + ' ' + MONTHS[parts[0].mon];
  return parts.map(p => p.day + ' ' + MONTHS[p.mon]).join(' / ');
}

// ---------- grades --------------------------------------------------------

// 'Senior A Grade' -> 'A', 'Senior A Reserve' -> 'Ar', 'Senior B02' -> 'B2'
export function gradeShort(grade) {
  const g = (grade || '').trim();
  let m;
  if ((m = /^Senior\s+B0*(\d+)$/i.exec(g))) return 'B' + m[1];
  if (/^Senior\s+A\s+Grade$/i.test(g)) return 'A';
  if (/^Senior\s+A\s+Reserve$/i.test(g)) return 'Ar';
  if (/^Senior\s+Women/i.test(g)) return 'Women';
  return g.replace(/^Senior\s+/i, '');
}

// Sort key so A, Ar, B1..B16, then everything else, natural order.
export function gradeRank(grade) {
  const s = gradeShort(grade);
  const u = /^U\s?(\d{1,2})\b/i.exec(s);
  if (u) return [0, 100 - Number(u[1]), s];            // Juniors: oldest age group first (U17 ... U10)
  if (s === 'A') return [0, 0, s];
  if (s === 'Ar') return [0, 1, s];
  const m = /^B(\d+)$/.exec(s);
  if (m) return [1, Number(m[1]), s];
  return [2, 0, s];
}

export function compareGrades(a, b) {
  const ra = gradeRank(a), rb = gradeRank(b);
  return ra[0] - rb[0] || ra[1] - rb[1] || ra[2].localeCompare(rb[2], undefined, { numeric: true });
}

// The match types the fixtures give the games ("One Day", "Two Day", "T20"), joined with " & ".
export function formatSummary(games) {
  const order = t => { const i = ['One Day', 'Two Day', 'T20'].indexOf(t); return i < 0 ? 9 : i; };
  return [...new Set(games.map(g => g.matchType).filter(Boolean))].sort((a, b) => order(a) - order(b) || a.localeCompare(b)).join(' & ');
}

// Where a round stands with umpires: never published, published and current, or changed since.
export function publishState(round = {}) {
  if (!round.published && !round.publishedAt && round.stats && round.stats.filled > 0) return { key: 'draft', cls: '', label: 'Saved', short: 'Saved' };
  if (!round.published) return { key: round.publishedAt ? 'off' : 'never', cls: '', label: round.publishedAt ? 'Unpublished' : 'Not published yet', short: round.publishedAt ? 'Unpublished' : 'Not published' };
  const stale = round.changedAt && round.publishedAt && round.changedAt > round.publishedAt;
  if (stale) return { key: 'stale', cls: 'warn', label: 'Changed since it was published', short: 'Changes to publish' };
  return { key: 'live', cls: 'ok', label: round.publishedAt ? `Published ${fmtWhen(round.publishedAt)}` : 'Published', short: 'Published' };
}

// '2026-11-16T02:14:00Z' -> '1:14pm, 16 Nov'
export function fmtWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(+d)) return '';
  const t = d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '').toLowerCase();
  return `${t}, ${d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}`;
}

// ---------- sections (how the report groups games) ------------------------

export function sectionKey(g) {
  return [g.comp, g.roundName, g.matchType].join('|');
}

export function sectionLabel(games) {
  const first = games[0];
  const grades = [...new Set(games.map(g => g.grade))];
  const names = grades.length === 1 ? gradeShort(grades[0]) : compLabel(compKeyOf(first));
  return `${first.roundName} ${names}`.trim();
}

export function groupSections(games) {
  const map = new Map();
  for (const g of games) {
    const k = sectionKey(g);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(g);
  }
  const out = [...map.entries()].map(([key, list]) => {
    list.sort(compareGames);
    const dates = list.flatMap(g => g.days.map(d => d.date));
    return { key, label: sectionLabel(list), dates: [...new Set(dates)].sort(), games: list };
  });
  out.sort((a, b) => (a.dates[0] || '').localeCompare(b.dates[0] || '') || b.games.length - a.games.length);
  return out;
}

export function compareGames(a, b) {
  return (a.days[0]?.date || '').localeCompare(b.days[0]?.date || '')
    || compareGrades(a.grade, b.grade)
    || (a.home?.name || '').localeCompare(b.home?.name || '');
}

// ---------- allocation state ----------------------------------------------

// A game is "picked" when the officer has chosen its grade for umpires (slots > 0).
// Where someone stands with the association: applied (asked to join, waiting for approval) / member / suspended /
// rejected, and nonmember for someone whose availability came in with a spreadsheet only. Set by the officer.
// Someone who had their account deleted (migration 0088): only their name stays, on the games and reports of that time. The address is a made-up one.
export const isGone = u => /@deleted\.invalid$/.test((u && u.email) || '');
export function membershipOf(u) {
  if (!u) return 'applied';
  if (isGone(u)) return 'gone';
  if (u.invite === 'declined') return 'declined';
  if (u.rejected) return 'rejected';
  if (u.suspended) return 'suspended';
  if (u.nonMember && !u.approved) return u.invite === 'pending' ? 'invited' : 'nonmember';
  if (u.approved || u.active || u.deactivated) return 'member';
  return 'applied';
}
export const MEMBERSHIP_LABEL = { applied: 'Waiting for approval', member: 'Member', suspended: 'Suspended', rejected: 'Rejected', nonmember: 'Not a member', pending: 'Renewal pending', invited: 'Invited', declined: 'Declined', gone: 'Account deleted' };
export const MEMBERSHIP_CHIP = { applied: 'warn', pending: 'warn', member: 'ok', suspended: 'no', rejected: 'muted-chip', nonmember: 'muted-chip', invited: 'invited-chip', declined: 'muted-chip', gone: 'muted-chip' };
// Office bearers (config bearers: { role, name, pid?, not? }). pid links one to a member; not holds members an admin said
// are a different person of the same name. Suggestions and matches are members only, renewal pending included.
const plainName = x => String(x || '').trim().replace(/\s+/g, ' ').toLowerCase();
const memberName = u => u.name || fullName(u.firstName, u.lastName);
// The role or roles this member is linked to, or ''.
export const bearerTitle = (org, pid) => ((org && org.bearers) || []).filter(b => b.role && pid && String(b.pid || '') === String(pid)).map(b => b.role).join(', ');
// Members whose first, last or full name starts with what has been typed: from the third letter.
export function suggestMembers(members, typed, max = 8) {
  const q = plainName(typed);
  if (q.length < 3) return [];
  return members.filter(u => membershipOf(u) === 'member' && (' ' + plainName(memberName(u))).includes(' ' + q)).sort(compareMembers).slice(0, max);
}
// Members with exactly this office bearer's name (capitals and spacing aside), less those said to be someone else.
export const bearerMatches = (bearer, members) => {
  const name = plainName(bearer.name);
  return name ? members.filter(u => membershipOf(u) === 'member' && plainName(memberName(u)) === name && !(bearer.not || []).includes(String(u.pid))) : [];
};
export const bearerLinked = (bearer, members) => !!bearer.pid && members.some(u => String(u.pid) === String(bearer.pid));
// Office bearers not linked to anyone on the list who has a member of the same name: what the admin is offered.
export const unlinkedBearers = (org, members) => ((org && org.bearers) || []).map((bearer, at) => ({ bearer, at, matches: bearerLinked(bearer, members) ? [] : bearerMatches(bearer, members) }))
  .filter(x => x.bearer.role && x.matches.length);

// Membership types: the association's own names for its members (Life Member, Principal Member...), kept in its config as
// { default, types: [{ key, name, auto }], yearStart }. auto: renews by itself each year (membership-year.js). A member's row holds the key, so renaming a type renames it for everyone, and a member
// whose type is gone (or who never had one) is on the default. Types from before they had keys are left out.
export function memberTypes(org) {
  const m = (org && org.membership) || {};
  return { default: String(m.default || '').trim() || 'Member',
    types: (Array.isArray(m.types) ? m.types : []).filter(t => t && t.key && String(t.name || '').trim()).map(t => ({ key: String(t.key), name: String(t.name).trim(), ...(t.auto ? { auto: true } : {}) })) };
}
// What is wrong with a type's name, or ''. key: the type being renamed ('' the default, null a new one).
export function memberTypeProblem(set, name, key = null) {
  const same = x => x.toLowerCase() === name.toLowerCase();
  if (!name) return 'Type a name.';
  if ([{ key: '', name: set.default }, ...set.types].some(t => t.key !== key && same(t.name))) return 'You already have that type.';
  if (Object.keys(MEMBERSHIP_LABEL).some(k => k !== 'member' && same(MEMBERSHIP_LABEL[k]))) return 'That name is already used for where someone stands. Choose another.';
  return '';
}
// Where someone stands, in one word for the Members list and profiles: a member's type, else waiting, suspended...
// key: 'member' (the default type), a type's key, 'pending' (a member who has not renewed for this year), or what membershipOf says.
export function standingOf(org, u) {
  const m = membershipOf(u);
  if (m !== 'member') return { key: m, label: MEMBERSHIP_LABEL[m], chip: MEMBERSHIP_CHIP[m] };
  const set = memberTypes(org), t = set.types.find(x => x.key === u.membership);
  if (!(t && t.auto) && notRenewed(org, u)) return { key: 'pending', label: MEMBERSHIP_LABEL.pending, chip: MEMBERSHIP_CHIP.pending };
  return t ? { key: t.key, label: t.name, chip: 'type' } : { key: 'member', label: set.default, chip: 'ok' };
}
// Has not renewed for the year in progress; someone suspended is then off the list for good, and is found on last year's.
const notRenewed = (org, u) => !!u.renewedYear && u.renewedYear < membershipYear(org);
export const renewalPending = (org, u) => standingOf(org, u).key === 'pending';
export const suspendedBefore = (org, u) => membershipOf(u) === 'suspended' && notRenewed(org, u);
// Did not renew for a whole year: the database takes them off the list (drop_lapsed_members, migration 0028). Their games and
// past years are kept, and they can ask to join again.
export const hasLapsed = u => !!u && membershipOf(u) === 'nonmember' && !!u.renewedYear;
// Joined for the first time in the year in progress (joinedYear is set when they are approved or added by hand, not by a bulk upload).
export const isNewMember = (org, u) => membershipOf(u) === 'member' && !!u.joinedYear && u.joinedYear === membershipYear(org);
// Every standing there is, in order: the types, then the rest.
export const standings = org => { const set = memberTypes(org); return [['member', set.default], ...set.types.map(t => [t.key, t.name]), ...['pending', 'applied', 'invited', 'declined', 'suspended', 'rejected', 'nonmember'].map(k => [k, MEMBERSHIP_LABEL[k]])]; };
// Why someone cannot be appointed, in words the officer can act on.
export const notAppointableReason = u => ({
  applied: 'Membership is waiting for approval',
  suspended: 'Membership is suspended',
  rejected: 'Membership request was not approved',
  invited: 'Has not accepted the invitation yet',
  declined: 'Declined the invitation',
}[membershipOf(u)] || 'Not a member of this association');
// Whether someone can be appointed: a member (approved, and not suspended).
export const canUmpire = u => { const m = membershipOf(u); return m === 'member' || (openUmpiring && m === 'applied'); };
// Suspended or rejected: not offered for games and left off availability sheets.
export const barred = u => ['suspended', 'rejected', 'declined', 'gone'].includes(membershipOf(u));
// An association can say membership is not needed to umpire (Settings -> Membership Form): then someone who has asked to
// join is treated as a member for availability and allocation, until the officer turns them down or suspends them.
// Set whenever an association is opened (see org-setup.js), like its groups.
let openUmpiring = false;
export const setMembershipRequired = required => { openUmpiring = required === false; };

// ----- joining an association -----
// What an association asks of someone joining: the personal details (each Off, Optional or Required), whether
// it is listed for new umpires, and whether they must be approved before giving availability. Name and email
// are always asked for. Stored in the association's config as `joining`.
export const JOIN_FIELDS = [
  { key: 'phone', label: 'Mobile', type: 'tel', autocomplete: 'tel', fixed: true },        // fixed: everyone gives these, whatever an
  { key: 'dob', label: 'Date of birth', type: 'date', autocomplete: 'bday', fixed: true },   // association's settings say
  { key: 'address', label: 'Address', type: 'text', autocomplete: 'street-address' },
  { key: 'accreditation', label: 'Umpire accreditation number', type: 'text' },
  { key: 'accreditationProvider', label: 'Accreditation provider', type: 'text', list: 'acc-providers' },
];
export const DEFAULT_JOIN_FIELDS = { phone: 'required', dob: 'required', address: 'optional', accreditation: 'optional', accreditationProvider: 'optional' };
export function joinSettings(org) {
  const j = (org && org.joining) || {};
  const fields = {};
  for (const f of JOIN_FIELDS) fields[f.key] = f.fixed ? 'required' : ['off', 'optional', 'required'].includes((j.fields || {})[f.key]) ? j.fields[f.key] : DEFAULT_JOIN_FIELDS[f.key];
  const custom = customQuestions(j.custom);
  // order: the keys on the form, as the admin arranged them. bank: the association's own questions taken off the form.
  return { open: j.open !== false && !(org && org.readOnly), membershipRequired: j.membershipRequired !== false, fields, custom,
    order: Array.isArray(j.order) ? j.order.filter(k => typeof k === 'string') : [], bank: customQuestions(j.bank).filter(q => !custom.some(c => c.key === q.key)) };
}
// The association's own questions for people who join, beside the standard details: a short answer, yes or no,
// or one of a list. [{ key, label, type: 'text'|'yesno'|'choice', options: [...], level: 'optional'|'required' }]
export const QUESTION_TYPES = [['text', 'Short answer'], ['yesno', 'Yes or no'], ['choice', 'Choose from a list']];
export function customQuestions(list) {
  // Settings are stored as sent: anything that is not plain text where text belongs is left out, never turned into a crash.
  const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
  return (Array.isArray(list) ? list : []).filter(q => q && text(q.key) && text(q.label)).map(q => ({
    key: text(q.key), label: text(q.label),
    type: QUESTION_TYPES.some(([t]) => t === q.type) ? q.type : 'text',
    options: q.type === 'choice' ? (Array.isArray(q.options) ? q.options : []).map(text).filter(Boolean) : [],
    level: q.level === 'required' ? 'required' : 'optional',
  })).filter(q => q.type !== 'choice' || q.options.length);
}
// The details asked for, in the admin's order (anything not placed yet goes at the end), with how they are asked.
export function joinFieldsFor(org) {
  const s = joinSettings(org);
  const at = f => { const i = s.order.indexOf(f.key); return i < 0 ? s.order.length : i; };
  return [...JOIN_FIELDS.map(f => ({ ...f, level: s.fields[f.key] })).filter(f => f.level !== 'off'), ...s.custom.map(q => ({ ...q, custom: true }))]
    .sort((a, b) => at(a) - at(b));
}
// The question bank: what is not asked now, ready to add back.
export function joinBank(org) {
  const s = joinSettings(org);
  return [...JOIN_FIELDS.filter(f => s.fields[f.key] === 'off').map(f => ({ ...f, level: DEFAULT_JOIN_FIELDS[f.key] })), ...s.bank.map(q => ({ ...q, custom: true }))];
}
// A member's answer to a detail: the standard ones are on the person, the association's own questions in answers.
export const answerOf = (d, f) => (f.custom ? ((d && d.answers) || {})[f.key] : (d || {})[f.key]);
// Required details still blank, as labels. Names are always required.
export function missingJoinDetails(org, d) {
  const out = [];
  if (!((d.firstName || '').trim())) out.push('First name');
  if (!((d.lastName || '').trim())) out.push('Last name');
  for (const f of joinFieldsFor(org)) if (f.level === 'required' && !String(answerOf(d, f) || '').trim()) out.push(f.label);
  return out;
}
// Where someone stands with an association they asked to join, in words for them.
export const JOIN_STATUS_LABEL = { officer: 'Admin', member: 'Member', applied: 'Waiting for approval', suspended: 'Suspended', rejected: 'Not approved', nonmember: 'Waiting for approval', invited: 'Invited', declined: 'Declined' };
export const JOIN_STATUS_CHIP = { officer: 'ok', member: 'ok', applied: 'warn', suspended: 'no', rejected: 'muted-chip', nonmember: 'warn', invited: 'invited-chip', declined: 'muted-chip' };
// What each membership change sets. `active` is kept as "a member in good standing" for older data;
// suspending or rejecting clears it.
export const MEMBER_CHANGE = {
  approve: (org, u) => ({ approved: true, rejected: false, suspended: false, nonMember: false, active: true, deactivated: false, membership: '', renewedYear: membershipYear(org),     // on the default type, for this year
    ...(u.renewedYear ? {} : { joinedYear: membershipYear(org) }) }),
  reject: () => ({ rejected: true, approved: false, active: false, deactivated: false }),
  suspend: () => ({ suspended: true, active: false }),
  unsuspend: () => ({ suspended: false, approved: true, active: true, deactivated: false }),
};

// Entries (appointments, pull-outs) by game: a two-day game counts once. Each item has gameId or g.id;
// the first entry of a game is kept, with every date of that game in `dates`.
export const gameKey = x => (x.roundId || (x.r && x.r.id) || '') + '|' + (x.gameId || (x.g && x.g.id));
export function byGame(list) {
  const m = new Map();
  for (const x of list) {
    const k = gameKey(x), date = x.date || (x.d && x.d.date);
    if (!m.has(k)) m.set(k, { ...x, dates: [] });
    if (date && !m.get(k).dates.includes(date)) m.get(k).dates.push(date);
  }
  return [...m.values()].map(x => ({ ...x, dates: x.dates.sort() }));
}
export const gameCount = list => new Set(list.map(gameKey)).size;

export const isPicked = game => (game.slots || 0) > 0;

export function slotCount(game) { return game.removed ? 0 : (game.slots || 0); }

// What umpires see is what was last published, not the officer's work since. Publishing stores a copy
// of the allocation on the round; rounds published before that existed fall back to the live board.
export function publishedSnapshot(games) {
  const out = {};
  for (const g of games) {
    if (g.removed || !isPicked(g)) continue;
    const a = {};
    for (const d of g.days) {
      const arr = allocFor(g, d.date).map(x => (x ? { p: x.p, n: x.n, ...(x.pu ? { pu: true } : {}) } : null));
      if (arr.some(Boolean)) a[d.date] = arr;
    }
    if (Object.keys(a).length) out[g.id] = a;
  }
  return out;
}
// For each umpire in what is about to be published, on each day of each game: which of their answers to look at, [{ game, day, p, key }].
export function publishChecks(games) {
  const shown = publishedSnapshot(games), out = [];
  for (const g of games) for (const [day, places] of Object.entries(shown[g.id] || {})) for (const a of places) if (a) out.push({ game: g.id, day, p: a.p, key: availKey(compKeyOf(g), day) });
  return out;
}
// The "changed" time of a round: what umpires can see only goes out of date when who is on which game changes (someone put on,
// taken off or swapped), not for anything else done to the round (grades added or removed, fixtures refreshed, notes).
export function changedStamp(round, games) {
  if (!round || !round.publishedAlloc || !round.publishedAt) return new Date().toISOString();
  const canon = v => v && typeof v === 'object' ? (Array.isArray(v) ? v.map(canon) : Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])]))) : v;
  return JSON.stringify(canon(publishedSnapshot(games))) === JSON.stringify(canon(round.publishedAlloc)) ? round.publishedAt : new Date().toISOString();
}
export function publishedAllocFor(round, game, date) {
  if (round && round.publishedAlloc) return ((round.publishedAlloc[game.id] || {})[date]) || [];
  return allocFor(game, date);
}

// The games one person is on, by round: their appointments now, those in what was published (which can differ from the board
// once an admin has changed it), and any others asked for by id. Never the whole association's games.
export function gamesOfMember(store, pid, rounds, also = []) {
  const ids = new Set(also);
  for (const r of rounds) for (const [id, days] of Object.entries(r.publishedAlloc || {}))
    if (Object.values(days || {}).some(list => (list || []).some(a => a && a.p === pid))) ids.add(id);
  return store.gamesOfPerson(pid, [...ids].filter(Boolean).sort());
}

export function allocFor(game, date) {
  const n = slotCount(game);
  const cur = (game.alloc && game.alloc[date]) || [];
  return Array.from({ length: n }, (_, i) => cur[i] || null);
}

// A list keyed by member id starts empty: an id such as 'constructor' must not find what every JavaScript object has.
const byId = () => Object.create(null);

// Who is already umpiring in each competition on each date: { 'senior:date': { pid: [gameId, ...] } }
// Games in different competitions never clash: an umpire may do a Senior and a Junior game on one day.
export function buildBusyMap(games) {
  const busy = {};
  for (const g of games) {
    if (g.removed) continue;
    const comp = compKeyOf(g);
    for (const d of g.days) {
      for (const a of allocFor(g, d.date)) {
        if (!a) continue;
        ((busy[availKey(comp, d.date)] ||= byId())[a.p] ||= []).push(g.id);
      }
    }
  }
  return busy;
}

export function availStatus(availByEmail, umpire, comp, date) {
  const rec = availByEmail && availByEmail[umpire.email];
  if (!rec || !rec.days) return 'none';
  return rec.days[availKey(comp, date)] || 'none';
}

// Umpires who gave or changed their availability, or chose a game as a player umpire, after this round was last saved or
// published: the officer has not seen them when allocating. An officer's own edit or an import is not the umpire's answer.
// Saving or publishing the round again clears it.
export function newSinceSaved(round, availList) {
  const saved = [round && round.savedAt, round && round.draftSavedAt, round && round.publishedAt].filter(Boolean).sort().pop();
  const out = { available: [], players: [] };
  if (!saved) return out;
  for (const a of availList || []) {
    if (!a || !a.updatedAt || a.updatedAt <= saved || a.updatedAt === a.officerAt) continue;
    const name = a.name || a.email;
    const picked = (a.picks || []).some(p => p.roundId === round.id && (p.dates || []).some(d => /^\d{4}-\d{2}-\d{2}$/.test(d)));
    if (picked) out.players.push(name);
    else if ((round.dates || []).some(d => (a.days || {})[availKey(round.comp, d)] === 'yes')) out.available.push(name);
  }
  return out;
}

// Warnings for one umpire in one slot. Empty array = clean.
// `claimOf(pid, date, comp)` gives the game a player umpire chose for that day in that competition (or
// nothing). Their choice comes first: that day they are not given any other game of that competition.
// `claimants` are the player umpires who chose this game for this day: a slot given to anyone else, while one of them is
// not in the game, says so.
export function assignmentWarnings({ game, date, slotIndex, umpire, availByEmail, busy, chosen = false, claimOf, claimants = [] }) {
  const w = [];
  if (!canUmpire(umpire)) w.push(notAppointableReason(umpire));
  const comp = compKeyOf(game);
  const claim = claimOf ? claimOf(umpire.pid, date, comp) : null;
  if (claim === game.id) chosen = true;
  else if (claim) w.push('Chose another game as a player umpire this day');
  // A player umpire picked this game themselves: their date answers are for the officer's own allocations.
  const st = chosen ? 'yes' : availStatus(availByEmail, umpire, comp, date);
  if (st === 'no') w.push(`Marked unavailable for ${compLabel(comp)} on this day`);
  else if (st === 'none') w.push(`No ${compLabel(comp)} availability submitted`);
  const others = ((busy[availKey(comp, date)] || {})[umpire.pid] || []).filter(id => id !== game.id);
  if (others.length) w.push(`Already umpiring another ${compLabel(comp)} game this day`);
  const here = allocFor(game, date).filter((a, i) => a && a.p === umpire.pid && i !== slotIndex);
  if (here.length) w.push('Already in this game');
  const inGame = new Set(allocFor(game, date).filter(Boolean).map(a => a.p));
  const left = claimants.filter(c => c.pid !== umpire.pid && !inGame.has(c.pid));
  if (claimants.length && !claimants.some(c => c.pid === umpire.pid) && left.length) {
    w.push(`${left.map(c => c.name).join(' and ')} chose this game as a player umpire and ${left.length === 1 ? 'is' : 'are'} not in it`);
  }
  return w;
}

// Options for a slot dropdown, grouped and sorted.
export function slotOptions({ game, date, slotIndex, umpires, availByEmail, busy, loads, claimOf, pending = () => false }) {
  const rows = [];
  const claimed = (pid, dt) => (claimOf ? claimOf(pid, dt, compKeyOf(game)) : null);
  for (const u of umpires) {
    const st = availStatus(availByEmail, u, compKeyOf(game), date);
    const others = ((busy[availKey(compKeyOf(game), date)] || {})[u.pid] || []).filter(id => id !== game.id);
    const dup = allocFor(game, date).some((a, i) => a && a.p === u.pid && i !== slotIndex);
    // A player umpire's own choice comes first: this game is theirs, any other game that day is not.
    const claim = claimed(u.pid, date);
    const chosen = claim === game.id;
    const elsewhere = !!claim && !chosen;
    const allocated = others.length > 0 || dup || elsewhere;     // already on a game that day (or a player umpire for another)
    const unavailable = !chosen && st === 'no';
    // For a multi-day game, who can do EVERY day (free, said yes, not already busy that day)?
    const days = game.days.map(d => d.date);
    const freeOn = dt => availStatus(availByEmail, u, compKeyOf(game), dt) === 'yes' && !claimed(u.pid, dt)
      && !((busy[availKey(compKeyOf(game), dt)] || {})[u.pid] || []).filter(id => id !== game.id).length;
    const okDays = days.filter(freeOn);
    const bothDays = days.length > 1 && okDays.length === days.length;
    // Someone who is not a member (yet) can still be allocated if they are available, but they are kept
    // in a group of their own ("Available Non-Member") so the officer chooses them on purpose. A member who has not
    // renewed yet is in that group too.
    const member = canUmpire(u);
    const group = allocated ? 'allocated'
      : unavailable ? 'unavailable'
      : chosen ? 'chosen'
      : !member ? (st === 'yes' ? 'nonmember' : 'unavailable')
      : st === 'yes' && pending(u) ? 'nonmember'
      : st === 'yes' ? (days.length > 1 ? (bothDays ? 'both' : 'ok') : 'ok') : 'none';
    rows.push({ umpire: u, status: st, busy: others.length > 0, dup, chosen, elsewhere, group, bothDays, okDays, member, load: (loads && Object.hasOwn(loads, u.pid) && loads[u.pid]) || 0 });
  }
  // By first name; in the "Already allocated" group: those already on a game that day come before player umpires
  // who chose another game.
  const taken = r => (r.busy || r.dup ? 0 : 1);
  rows.sort((a, b) => (a.group === 'allocated' && b.group === 'allocated' ? taken(a) - taken(b) : 0) || compareMembers(a.umpire, b.umpire));
  return rows;
}

export function recount(games) {
  let needed = 0, filled = 0, gamesNeeding = 0, gamesFilled = 0;   // games: a two-day game counts once, and is
                                                                    // filled only when every place on every day is
  const byUmpire = byId();             // games per umpire: a two-day game counts once
  const seenGame = new Set();
  for (const g of games) {
    const n = slotCount(g);
    if (!n) continue;
    gamesNeeding++;
    let full = true;
    for (const d of g.days) {
      const a = allocFor(g, d.date);
      if (a.filter(Boolean).length < n) full = false;
      needed += n;
      for (const s of a) if (s) {
        filled++;
        if (!seenGame.has(s.p + '|' + g.id)) { seenGame.add(s.p + '|' + g.id); byUmpire[s.p] = (byUmpire[s.p] || 0) + 1; }
      }
    }
    if (full) gamesFilled++;
  }
  return { games: gamesNeeding, gamesFilled, needed, filled, byUmpire: { ...byUmpire } };
}

// What a round tile shows: slots filled / needed, and how many grades were picked.
export function summarise(games) {
  const live = games.filter(g => !g.removed);
  const picked = live.filter(isPicked);
  // The round is named after the grades being umpired (all grades until some are picked). A grade playing a
  // different round number (Women, say) is listed under `other` instead of leaving the title inconsistent.
  const basis = picked.length ? picked : live;
  const counts = new Map();
  for (const g of basis) counts.set(g.roundName || '', (counts.get(g.roundName || '') || 0) + 1);
  const title = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], undefined, { numeric: true }))[0];
  const other = [...new Set(basis.filter(g => g.roundName && title && g.roundName !== title[0]).map(g => `${gradeShort(g.grade)}: ${g.roundName}`))].join(' · ');
  return { stats: recount(games), picked: new Set(picked.map(g => g.grade)).size, formats: formatSummary(basis), starts: startSummary(basis), ...(title && title[0] ? { title: title[0] } : {}), other };
}

// When games start and, for games of more than one day, when their other days are: one line per start
// day, format and round, e.g. { date: '2026-11-21', n: 6, type: 'Two Day', round: 'Round 7', later: ['2026-11-28'], noLater: 0 }.
// `noLater` counts games of that kind with only one day listed in the fixtures so far.
export function startSummary(games) {
  const by = new Map();
  for (const g of games) {
    const ds = (g.days || []).map(d => d.date).sort();
    if (!ds.length) continue;
    const k = ds[0] + '|' + (g.matchType || '') + '|' + (g.roundName || '');
    if (!by.has(k)) by.set(k, { date: ds[0], n: 0, type: g.matchType || '', round: g.roundName || '', later: [], single: 0 });
    const e = by.get(k);
    e.n++;
    if (ds.length > 1) e.later = [...new Set([...e.later, ...ds.slice(1)])].sort(); else e.single++;
  }
  return [...by.values()].map(({ single, ...e }) => ({ ...e, noLater: e.later.length ? single : 0 }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type) || a.round.localeCompare(b.round, undefined, { numeric: true }));
}

// Sum of appointments per umpire across stats from other rounds + this one.
export function seasonLoads(statsList) {
  const out = {};
  for (const s of statsList) for (const [p, n] of Object.entries((s && s.byUmpire) || {})) out[p] = (out[p] || 0) + n;
  return out;
}

// Greedy fill of EMPTY slots using only umpires who said "yes".
// Returns a list of changes; does not mutate. Fairness: least-loaded first.
// How far an umpire can be relied on: the share of their published appointments they kept, from 0 to 1.
// `kept` is games they have this season, `dropped` how many published ones they pulled out of (and did not
// take back). Someone with no record counts as fully reliable.
export function reliabilityOf({ kept = {}, dropped = {} }) {
  const pids = new Set([...Object.keys(kept), ...Object.keys(dropped)]);
  const out = {};
  for (const p of pids) out[p] = ((kept[p] || 0) + 1) / ((kept[p] || 0) + (dropped[p] || 0) + 1);
  return out;
}

export function autoAllocate({ games, umpires, availByEmail, baseLoads = {}, claimOf, reliability = {} }) {
  const active = umpires.filter(canUmpire);
  const busy = buildBusyMap(games);
  const loads = Object.assign(byId(), baseLoads);
  for (const [p, n] of Object.entries(recount(games).byUmpire)) loads[p] = (loads[p] || 0) + n;
  const working = new Map(games.map(g => [g.id, { ...g, alloc: structuredClone(g.alloc || {}) }]));
  const changes = [];

  const ordered = [...games].filter(g => slotCount(g) > 0).sort(compareGames);

  // First, the two-day games: someone free on every day of one goes on that game for all its days, so a pair of days is not
  // split over different games while a two-day place is still open. (A game a player umpire chose is left to the pass below.)
  const rel = u => (Object.hasOwn(reliability, u.pid) ? reliability[u.pid] : 1);
  for (const orig of ordered) {
    const g = working.get(orig.id);
    if (g.days.length < 2) continue;
    const comp = compKeyOf(g);
    if (claimOf && g.days.some(d => active.some(u => claimOf(u.pid, d.date, comp) === g.id))) continue;
    for (let i = 0; i < slotCount(g); i++) {
      if (g.days.some(d => allocFor(g, d.date)[i])) continue;                       // part-filled: handled day by day below
      const cands = active.filter(u => g.days.every(d =>
        availStatus(availByEmail, u, comp, d.date) === 'yes' &&
        !(claimOf && claimOf(u.pid, d.date, comp)) &&
        !((busy[availKey(comp, d.date)] || {})[u.pid] || []).length &&
        !allocFor(g, d.date).some(a => a && a.p === u.pid)));
      if (!cands.length) continue;
      cands.sort((a, b) => rel(b) - rel(a) || (loads[a.pid] || 0) - (loads[b.pid] || 0) || a.name.localeCompare(b.name));
      const pick = cands[0];
      for (const d of g.days) {
        const entry = { p: pick.pid, n: pick.name };
        const arr = (g.alloc[d.date] ||= []);
        while (arr.length <= i) arr.push(null);
        arr[i] = entry;
        ((busy[availKey(comp, d.date)] ||= byId())[pick.pid] ||= []).push(g.id);
        loads[pick.pid] = (loads[pick.pid] || 0) + 1;
        changes.push({ gameId: g.id, date: d.date, slot: i, entry });
      }
    }
  }

  for (const orig of ordered) {
    const g = working.get(orig.id);
    let prevPid = null;
    const comp = compKeyOf(g);
    for (const d of g.days) {
      const bk = availKey(comp, d.date);
      const cur = allocFor(g, d.date);
      for (let i = 0; i < cur.length; i++) {
        if (cur[i]) { prevPid = cur[i].p; continue; }
        // The player umpire who chose this game goes back in first, if they are not in it.
        const chooser = claimOf && active.find(u => claimOf(u.pid, d.date, comp) === g.id && !allocFor(g, d.date).some(a => a && a.p === u.pid));
        if (chooser) {
          const entry = { p: chooser.pid, n: chooser.name, pu: true };
          (g.alloc[d.date] ||= [])[i] = entry;
          ((busy[bk] ||= {})[chooser.pid] ||= []).push(g.id);
          loads[chooser.pid] = (loads[chooser.pid] || 0) + 1;
          changes.push({ gameId: g.id, date: d.date, slot: i, entry });
          prevPid = chooser.pid;
          continue;
        }
        const cands = active.filter(u =>
          availStatus(availByEmail, u, comp, d.date) === 'yes' &&
          !(claimOf && claimOf(u.pid, d.date, comp)) &&                // player umpires keep to the game they chose
          !((busy[bk] || {})[u.pid] || []).length &&
          !allocFor(g, d.date).some(a => a && a.p === u.pid));
        if (!cands.length) continue;
        // Most reliable first (kept their published games), then fewest games so far, so work is shared.
        cands.sort((a, b) =>
          rel(b) - rel(a) ||
          (loads[a.pid] || 0) - (loads[b.pid] || 0) ||
          (b.pid === prevPid) - (a.pid === prevPid) ||
          a.name.localeCompare(b.name));
        // keep the same umpire across a two-day game when that is fair enough
        const same = prevPid && cands.find(u => u.pid === prevPid);
        const pick = same && rel(same) >= rel(cands[0]) && (loads[same.pid] || 0) <= (loads[cands[0].pid] || 0) + 1 ? same : cands[0];
        const entry = { p: pick.pid, n: pick.name };
        (g.alloc[d.date] ||= [])[i] = entry;
        ((busy[bk] ||= {})[pick.pid] ||= []).push(g.id);
        loads[pick.pid] = (loads[pick.pid] || 0) + 1;
        changes.push({ gameId: g.id, date: d.date, slot: i, entry });
        prevPid = pick.pid;
      }
    }
  }
  return changes;
}

export function applyChanges(game, changes) {
  const alloc = structuredClone(game.alloc || {});
  for (const c of changes.filter(c => c.gameId === game.id)) {
    const arr = (alloc[c.date] ||= []);
    while (arr.length <= c.slot) arr.push(null);
    arr[c.slot] = c.entry;
  }
  return alloc;
}

// Text for the "umpires" column in the report.
export function umpireText(game) {
  if (!slotCount(game)) return '';
  const days = game.days;
  const per = days.map(d => allocFor(game, d.date).map(a => (a && a.n ? a.n + (a.pu ? ' (Player umpire)' : '') : null)));
  if (days.length === 1) return per[0].map(n => n || '—').join(' & ').toUpperCase();
  const sameAll = per.every(p => JSON.stringify(p) === JSON.stringify(per[0]));
  if (sameAll) return per[0].map(n => n || '—').join(' & ').toUpperCase();
  return per.map((p, i) => `${p.map(n => n || '—').join(' & ')} (Day ${days[i].day})`).join(' / ').toUpperCase();
}

// ---------- season calendar (what umpires see) ----------------------------

// Each competition is shown to umpires in one of two layouts, chosen from its fixtures:
//  * "rounds": when every game in the competition has the same length (all two-day, or all
//    one-day) the familiar Round 2 -> Day 1 / Day 2 layout is clear, so it is used.
//  * "dates":  when game lengths are mixed (Juniors: day 2 of a U14 two-day round can be a
//    one-day round for U13) round labels would be ambiguous, so umpires just get a plain list
//    of dates. Availability is per date either way.
// Calendar entries: rounds layout -> { comp, label, dates } per round; dates layout -> one
// { comp, dates } entry with no label.
export function buildCalendar(games) {
  const byComp = new Map();
  for (const g of games) { const k = compKeyOf(g); if (!byComp.has(k)) byComp.set(k, []); byComp.get(k).push(g); }
  const out = [];
  for (const { key } of COMPS) {
    const list = byComp.get(key);
    if (!list) continue;
    const uniform = new Set(list.map(g => g.days.length)).size === 1;
    if (!uniform) {
      out.push({ comp: key, dates: [...new Set(list.flatMap(g => g.days.map(d => d.date)))].sort() });
      continue;
    }
    // Uniform: group dates into rounds. When grades disagree about a date's round number
    // (byes shift numbering) the most common name wins.
    const names = new Map(); // date -> Map(name -> n)
    for (const g of list) for (const d of g.days) {
      const m = names.get(d.date) || names.set(d.date, new Map()).get(d.date);
      m.set(g.roundName, (m.get(g.roundName) || 0) + 1);
    }
    const groups = new Map();
    for (const [date, m] of names) {
      const round = [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], undefined, { numeric: true }))[0][0];
      if (!groups.has(round)) groups.set(round, []);
      groups.get(round).push(date);
    }
    // Every game is `n` days long, so a round is `n` consecutive dates (a name reused later in the
    // season starts a new round rather than extending this one).
    const n = list[0].days.length;
    const rounds = [];
    for (const [round, dates] of groups) {
      dates.sort();
      for (let i = 0; i < dates.length; i += n) rounds.push({ round, dates: dates.slice(i, i + n) });
    }
    rounds.sort((a, b) => a.dates[0].localeCompare(b.dates[0]));
    const seen = {};
    for (const r of rounds) {
      const base = r.round || 'Games';
      seen[base] = (seen[base] || 0) + 1;
      out.push({ comp: key, label: seen[base] > 1 ? `${base} (${seen[base]})` : base, dates: r.dates });
    }
  }
  return out;
}

// What the umpire page needs, per competition in Senior, T20, Junior order, from `today` on:
//   { comp, label, mode: 'rounds', rounds: [{ label, rows: [{ date, dayNo, of }] }], dates }
//   { comp, label, mode: 'dates',  rounds: [],                                       dates }
// groups: another association's [{ key, label }]; by default the open association's.
// ---------- dates the officer adds (before PlayHQ has the fixtures, or beyond them) ----------
// season.added = { group: ['2027-02-13', ...] }: dates the officer added. They sit in the calendar as one extra
// entry per group, { comp, dates, added: true }, holding only the dates PlayHQ does not have for that group.
// Availability is kept per group and date, so when PlayHQ publishes games on an added date the same answers
// apply to them: nothing needs moving.

// The calendar entries that came from PlayHQ (added ones left out).
export const playhqEntries = calendar => (calendar || []).filter(e => !e.added);

// The PlayHQ calendar with the officer's added dates put in.
export function mergeAdded(calendar, added) {
  const base = playhqEntries(calendar);
  const out = [...base];
  for (const [comp, list] of Object.entries(added || {})) {
    const have = new Set(base.filter(e => (e.comp || firstGroup()) === comp).flatMap(e => e.dates));
    const extra = [...new Set(list || [])].filter(d => !have.has(d)).sort();
    if (extra.length) out.push({ comp, dates: extra, added: true });
  }
  return out;
}

// When each group + date first appeared: season.firstSeen = { 'group:date': iso }. A season stamped for the first time has
// its dates marked as old (1970), so only dates that appear after that count as new to members who had already answered.
export function stampDates(calendar, prev) {
  const out = { ...(prev || {}) };
  const at = prev ? new Date().toISOString() : '1970-01-01T00:00:00.000Z';
  for (const e of calendar || []) for (const d of e.dates || []) { const k = availKey(e.comp || firstGroup(), d); if (!(k in out)) out[k] = at; }
  return out;
}
// Stamps for a season's new calendar: its old calendar's dates first (as old if never stamped), then the new ones as now.
export const restamp = (season, nextCalendar) => stampDates(nextCalendar, stampDates((season && season.calendar) || [], season && season.firstSeen));

// byDate: every group as a plain list of dates (what umpires answer), without round headings.
export function upcomingDates(calendar, today, groups = COMPS, { byDate = false } = {}) {
  const by = new Map();
  for (const r of calendar || []) { const k = r.comp || (groups[0] && groups[0].key) || firstGroup(); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return groups.filter(c => by.has(c.key)).map(c => {
    const entries = by.get(c.key);
    if (!byDate && entries.every(e => e.label)) {
      const rounds = entries.map(e => ({
        label: e.label,
        rows: e.dates.map((date, i) => ({ date, dayNo: i + 1, of: e.dates.length })).filter(x => x.date >= today),
      })).filter(r => r.rows.length);
      return { comp: c.key, label: c.label, mode: 'rounds', rounds, dates: rounds.flatMap(r => r.rows.map(x => x.date)) };
    }
    const dates = [...new Set(entries.flatMap(e => e.dates))].filter(d => d >= today).sort();
    return { comp: c.key, label: c.label, mode: 'dates', rounds: [], dates };
  }).filter(c => c.dates.length);
}

// [{ month: 'November 2026', dates: [...] }] for a sorted list of ISO dates.
export function byMonth(dates) {
  const out = [];
  for (const d of dates) {
    const key = d.slice(0, 7);
    if (!out.length || out[out.length - 1].key !== key) {
      out.push({ key, month: new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' }), dates: [] });
    }
    out[out.length - 1].dates.push(d);
  }
  return out;
}

// ---------- ids -----------------------------------------------------------

// Members are stored with a first and last name. `name` is kept as the full name because the
// allocation board, dropdowns, reports and saved allocations all use it. Records made before
// the two fields existed have only `name`, so split it for display.
export function nameParts(u = {}) {
  if (u.firstName || u.lastName) return { firstName: u.firstName || '', lastName: u.lastName || '' };
  const bits = (u.name || '').trim().split(/\s+/).filter(Boolean);
  return { firstName: bits.shift() || '', lastName: bits.join(' ') };
}
export const fullName = (first, last) => `${(first || '').trim()} ${(last || '').trim()}`.trim();
// Sort a member list by first name, then last name (A to Z, ignoring capitals).
export function compareMembers(a, b) {
  const x = nameParts(a), y = nameParts(b), base = { sensitivity: 'base' };
  return (x.firstName || '').localeCompare(y.firstName || '', undefined, base) || (x.lastName || '').localeCompare(y.lastName || '', undefined, base);
}

export function newPid() {
  const a = new Uint8Array(8);
  (globalThis.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => (a[i] = Math.floor(Math.random() * 256)));
  return [...a].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Nothing can be saved for this association now: suspended, closed, or an invoice past its due day (read_only, migration 0086). Only to explain: the database refuses.
export const isReadOnly = org => !!org && (!!org.readOnly || !['trial', 'active'].includes(org.plan));
// The one thing that still goes while an invoice is unpaid: an umpire pulling out of a published game (pull_out, migration 0090). Suspended or closed: not that either.
export const onlyPullOuts = org => isReadOnly(org) && ['trial', 'active'].includes(org.plan);
export const CANNOT_PULL_OUT = org => `${(org && org.name) || 'This association'} is read-only at the moment, so this can’t be saved here. Contact it directly, so that it can find someone else.`;
export function emailKey(email) { return (email || '').trim().toLowerCase(); }

// 'Round 7' -> 'R7' for the tiles; a named round (Semi Finals) is kept as it is.
export function roundShort(name) {
  const m = /^Round\s+(\d+)$/i.exec((name || '').trim());
  return m ? 'R' + m[1] : (name || '').trim();
}

// ----- past allocations lock (migration 0030) -----
// A round's umpires can be changed until a week after its last day; after that only while a Full Admin has opened it (24 hours).
export const ROUND_EDIT_DAYS = 7;
const plusDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// The round's last day: the latest day of its games; without them (the list of past rounds), the round's end date or the later day
// of a game that runs on past it ('' when nothing is known).
export function roundLastDay(round, games) {
  const r = round || {};
  const days = (games || []).flatMap(g => (g.days || []).map(d => d.date)).filter(Boolean);
  if (!days.length) days.push(...[r.end, ...(r.starts || []).flatMap(x => x.later || [])].filter(Boolean));
  return days.sort().pop() || '';
}
// The last day its umpires can still be changed without being opened again ('' when it never locks).
export const roundEditableUntil = (round, games) => { const last = roundLastDay(round, games); return last ? plusDays(last, ROUND_EDIT_DAYS) : ''; };
// The first day it is locked (the day after the week ends).
export const roundLockedFrom = (round, games) => { const end = roundEditableUntil(round, games); return end ? plusDays(end, 1) : ''; };
// Past the week, on the association's own date (today) and not opened again (until: when an opening ends, or none).
export const roundPastWindow = (round, games, today) => { const end = roundEditableUntil(round, games); return !!end && today > end; };
export const roundLocked = (round, games, today, until, now = Date.now()) => roundPastWindow(round, games, today) && !(until && Date.parse(until) > now);

// ----- what a person types about themselves (the database holds to the same, migration 0077) -----
export const cleanName = v => String(v || '').normalize('NFC').replace(/\s+/g, ' ').trim();
const NAME_SHAPE = /^\p{L}[\p{L}\p{M} .'’-]*$/u;
export function nameProblem(v) {
  const n = cleanName(v);
  if (n.length > 50) return 'Use 50 characters or fewer.';
  return !n || NAME_SHAPE.test(n) ? '' : 'Use letters only. Spaces, hyphens and apostrophes are fine.';
}
// 0412 345 678 or +61 412 345 678, spaces allowed, kept as 0412345678. Anything else comes back as typed.
export function cleanMobile(v) {
  const t = String(v || '').replace(/\s+/g, '').replace(/^\+614/, '04');
  return /^04\d{8}$/.test(t) ? t : String(v || '').trim();
}
export const mobileProblem = v => (!String(v || '').trim() || /^04\d{8}$/.test(cleanMobile(v)) ? '' : 'Enter an Australian mobile, like 0412 345 678.');
// Under 18 by this date of birth: agreeing to the Terms then takes a parent or guardian. Exactly the database's own rule (known_minor), also for a date that is no good (one of this year, say):
// where they differ, somebody is asked for a parent without being shown the tick.
export function under18(v, today = new Date()) {
  return !!v && v > `${today.getFullYear() - 18}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}
export function birthProblem(v, today = new Date()) {
  if (!v) return '';
  const years = n => `${today.getFullYear() - n}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return v > years(5) || v < years(100) ? 'Check the date of birth.' : '';
}

// The association the app opens on. An admin opens on one they run: a choice of one they are only a member of holds while
// the app is open (`visit`), never into the next launch, or they would land in the umpire view every time.
export function startingOrg({ visit, picked, orgs, officerIn }) {
  const mine = id => !!id && orgs.some(o => o.id === id);
  if (mine(visit)) return visit;
  if (mine(picked) && (!officerIn.length || officerIn.includes(picked))) return picked;
  const o = orgs.find(x => officerIn.includes(x.id)) || orgs[0];
  return o ? o.id : null;
}
