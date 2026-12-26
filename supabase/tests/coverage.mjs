// Does every rule of docs/security/PERMISSION-MATRIX.md have its tests? Counted by rule, not by number of checks.
//   node supabase/tests/coverage.mjs            fails when a rule is missing one, or the matrix does not say what is tested
//   node supabase/tests/coverage.mjs --write    writes the Tests column and section 10 of the matrix
//
// A rule is covered when each of its cells is proved: everyone it allows was tried and may, everyone it denies was tried and
// may not, both happen where there is a condition, and an admin of another association may not. The tests themselves run in
// run-rls.sh and `node --test`; this reads what they try, from permissions.sql, rls.sql and the names of the app's tests.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url), read = p => readFileSync(new URL(p, root), 'utf8');
const FILE = 'docs/security/PERMISSION-MATRIX.md';

// Agreed, but there is nothing to run yet, or nothing a test could run. Say why; a rule that is built may not stay here.
const CANNOT = {
  'ASC-7': 'Planned (backlog 11). Done by hand by Oxley Tech until then',
  'PRO-9': 'Planned (backlog 10). A request to Oxley Tech, done by hand within 30 days until then',
  'SUB-2': 'Planned (backlog 13). There are no payments yet',
  'PLT-2': 'Planned (backlog 12). The Supabase dashboard is outside the app; its use can be recorded, not tested here',
  'NOT-3': 'Outside the app: it opens the person\'s own mail program. The addresses in it are MEM-11 and PRO-4, which are tested',
};

// The same act as another rule, tried there.
const ALSO = { 'MEM-10': ['MEM-2'], 'TEN-10': ['SUB-1', 'ASC-1', 'ASC-2'] };
// One cell that is not tried as itself.
const CELL = {
  'AUT-1 V': 'a visitor signs in with Supabase, which makes them N; what counts as signed in is tested',
};

// ----- what the matrix asks -----
const doc = read(FILE);
const part = (a, b) => doc.slice(doc.indexOf(a), doc.indexOf(b));
const cellsOf = l => l.replace(/^\||\|$/g, '').split('|').map(x => x.trim());
const rules = part('## 4. The matrix', '## 5.').split('\n').filter(l => /^\| [A-Z]{3}-\d+ \|/.test(l)).map(l => {
  const [id, what, V, N, W, M, S, R, X, admin, , , now] = cellsOf(l);
  return { id, what, people: { V, N, W, M, S, R, X }, admin, now };
});
const changes = part('## 5. ', '## 6. ').split('\n').filter(l => /^\| TEN-\d+ /.test(l)).map(l => {
  const c = cellsOf(l), [, id, what] = c[0].match(/^(TEN-\d+) (.*)$/); return { id, what, now: c[3], people: null };
});

// ----- what the tests try -----
const ADMINS = ['LA', 'LP', 'AP', 'LV', 'LM', 'LR', 'LT', 'F'], LIST = ['W', 'I', 'M', 'RN', 'S', 'R', 'D', 'X'], ALL = ['V', 'N', ...LIST, ...ADMINS, 'O'];
const codes = t => new Set(t.split(/\s+/).filter(Boolean).flatMap(c => (c === 'ADMINS' ? ADMINS : c === 'SIGNED' ? ALL.slice(1) : c === 'LIST' ? LIST : [c])));
// The arguments of a call, as SQL reads them: strings, $$ quotes and brackets are kept whole.
function args(sql, i) {
  const out = []; let depth = 0, from = i;
  for (; i < sql.length; i++) {
    if (sql.startsWith('$$', i)) i = sql.indexOf('$$', i + 2) + 1;
    else if (sql[i] === "'") { i++; while (sql[i] !== "'" || sql[i + 1] === "'") i += sql[i] === "'" ? 2 : 1; }
    else if (sql[i] === '(') depth++;
    else if (sql[i] === ',' && !depth) { out.push(sql.slice(from, i).trim()); from = i + 1; }
    else if (sql[i] === ')' && !depth--) { out.push(sql.slice(from, i).trim()); return out; }
  }
}
const text = a => (a.match(/'((?:[^']|'')*)'/) || [, ''])[1].replaceAll("''", "'");
const got = {};
const of = id => (got[id] ||= { may: new Set(), not: new Set(), later: new Set(), app: new Set(), tests: [] });
const perm = read('supabase/tests/permissions.sql');
for (const m of perm.matchAll(/^select (may|not_yet|pm_after)\('/gm)) {
  const a = args(perm, m.index + m[0].length - 1), g = of(text(a[0])), what = text(a[1]) + (a[1].includes('||') ? '…' : '');
  if (m[1] === 'pm_after') { g.tests.push(what); g.may.add('*'); g.not.add('*'); continue; }
  if (m[1] === 'not_yet') { text(a[2]).split(' ').forEach(c => g.later.add(c)); g.tests.push(`(to build) ${what}`); continue; }
  if (!/^'[A-Z ]*'$/.test(a[2])) throw new Error(`${a[0]} ${a[1]}: write who may as a plain list`);
  const yes = codes(text(a[2])), skip = codes(a[4] && !a[4].includes('=>') ? text(a[4]) : '');
  yes.forEach(c => g.may.add(c)); ALL.forEach(c => { if (!yes.has(c) && !skip.has(c)) g.not.add(c); });
  g.tests.push(what);
}
for (const m of (perm + read('supabase/tests/rls.sql')).matchAll(/\b(expect|denied)\('([A-Z]{3}-\d+) ((?:[^']|'')*)'/g)) {
  const g = of(m[2]); g.tests.push(m[3].replaceAll("''", "'")); g[m[1] === 'denied' ? 'not' : /^(\.\.\.)?\s*(and |but |...)?\b(no|not|nor|cannot|never|nobody|without)\b/.test(m[3]) ? 'not' : 'may'].add('*');
}
if (/perform expect\('SUB-1 every table was tried'/.test(perm)) { of('SUB-1').not.add('*'); of('SUB-1').tests.push('every table: nothing is changed or deleted'); }
if (/FAIL: TEN-2 % and % together/.test(perm)) { of('TEN-2').may.add('*'); of('TEN-2').not.add('*'); of('TEN-2').tests.push('every pair of permissions adds up, and gives nothing more'); }
for (const f of readdirSync(new URL('tests/', root)).filter(f => f.endsWith('.test.mjs'))) {
  for (const m of read('tests/' + f).matchAll(/^test\((['"`])(.*?)\1, /gm)) for (const t of m[2].matchAll(/\[([A-Z]{3}-\d+) (may not|may)\]/g)) {
    const g = of(t[1]); g.app.add(t[2]); g.tests.push(`(app) ${m[2].replace(/\[.*?\] ?/g, '').replaceAll("\\'", "'")}`);
  }
}

// ----- one against the other -----
const NAMES = { Allocate: ['LA', 'AP', 'F'], Availabilities: ['LV', 'F'], Members: ['LM', 'F'], 'Match reports': ['LR', 'F'], Meetings: ['LT', 'F'], Publish: ['LP', 'AP', 'F'] };
const GROUPS = { V: ['V'], N: ['N'], W: ['W'], M: ['M', 'RN'], S: ['S'], R: ['R'], X: ['X'] };
function gaps(r) {
  const g = got[r.id]; if (!g) return ['no test'];
  for (const k of [...g.may, ...g.not]) if (CELL[`${r.id} ${k}`] && k !== 'V') return [`${k}: tried now, take it out of CELL`];
  const out = [], may = c => g.may.has(c), not = c => g.not.has(c), later = c => g.later.has(c);
  if (g.app.size && !(g.may.size || g.not.size || g.later.size)) return ['may', 'may not'].filter(x => !g.app.has(x)).map(x => `no app test of who ${x}`);
  if (r.people && r.admin !== '–') {
    for (const [k, v] of Object.entries(r.people)) for (const c of GROUPS[k]) {
      if (later(c) || CELL[`${r.id} ${c}`]) continue;
      if (v === 'A' && !may(c)) out.push(`${c}: allowed, not tried`);
      if (v === 'D' && !not(c)) out.push(`${c}: denied, not tried`);
      if (v === 'C' && !may(c) && !not(c)) out.push(`${c}: conditional, not tried`);
    }
    let yes = null;
    if (/^(any|A)$/.test(r.admin)) yes = ADMINS; else if (r.admin === 'F only') yes = ['F']; else if (r.admin === 'D') yes = []; else if (r.admin === 'Allocate and Publish') yes = ['AP', 'F'];
    else if (r.admin !== 'C' && r.admin !== '–') yes = r.admin.split(/, | or | \/ /).flatMap(n => { if (!NAMES[n]) throw new Error(`${r.id}: "${n}" is not a permission`); return NAMES[n]; });
    if (yes) for (const c of ADMINS) if (!later(c)) {
      if (yes.includes(c) && !may(c) && !g.app.has('may')) out.push(`${c}: allowed, not tried`);
      if (!yes.includes(c) && !not(c)) out.push(`${c}: denied, not tried`);
    }
    if (r.admin === 'C' && !ADMINS.some(c => may(c) || not(c) || later(c))) out.push('admins: conditional, not tried');
    // A rule open to someone without a membership here is not about one association.
    if (r.people.N === 'D' && g.not.size && !not('O') && !g.app.size) out.push('an admin of another association: not tried');
    if (!g.not.size && !g.app.has('may not')) out.push('nobody was refused');
    const someone = Object.values(r.people).some(v => /[AC]/.test(v)) || !/^(D|–)$/.test(r.admin) || /Platform owner/i.test(r.what);
    if (someone && !g.may.size && !g.app.has('may') && !g.later.size) out.push('nobody was allowed');
  } else if (!g.later.size) { if (!g.may.size && !g.app.has('may')) out.push('nothing shows it works'); if (!g.not.size && !g.app.has('may not')) out.push('nothing shows it is refused'); }
  return out;
}
for (const [id, from] of Object.entries(ALSO)) for (const f of from) { const g = of(id), o = of(f); for (const k of ['may', 'not', 'later', 'app']) o[k].forEach(x => g[k].add(x)); g.tests.push(`as ${f}`); }
const all = [...rules, ...changes], missing = [], wrong = [];
for (const r of all) {
  const g = got[r.id];
  if (CANNOT[r.id]) { r.tests = 'none'; if (g) wrong.push(`${r.id} has tests now: take it out of CANNOT`); continue; }
  const left = gaps(r); if (left.length) missing.push(`${r.id} ${r.what}: ${left.join('; ')}`);
  r.tests = left.length ? 'MISSING' : g.later.size ? 'part: the rest is to build' : !(g.may.size || g.not.size) ? 'app' : g.app.size ? 'yes, and app' : 'yes';
}
for (const id of Object.keys(got)) if (!all.some(r => r.id === id)) wrong.push(`${id} is tested but is not in the matrix`);
const n = t => all.filter(r => r.tests.startsWith(t)).length, runnable = all.filter(r => !CANNOT[r.id]);

const least = read('supabase/tests/run-rls.sh').match(/^PERMISSIONS=(\d+)/m)[1];
const section = `## 10. Which test proves which rule

Written by \`node supabase/tests/coverage.mjs --write\`; the **Database security** check fails when it is out of date or a rule has no test. Counted by rule, each cell of its row on its own.

| Rules | ${all.length} |
|---|---|
| Covered: everyone the rule allows may, everyone it denies may not | ${n('yes') + n('app')} |
| Covered as far as it is built; the rest is agreed and *to build*, and a test fails when it is | ${n('part')} |
| Nothing that can be tested yet | ${n('none')} |
| **Missing a test** | **${n('MISSING')}** |

| File | What it proves |
|---|---|
| \`permissions.sql\` | each rule tried as 19 kinds of person, at least ${Number(least).toLocaleString('en')} tries, each undone; every pair of permissions; changes of status and permission taking effect at once; a new membership year; every table of a suspended association |
| \`rls.sql\` | the conditions inside a rule, limits and locks |
| \`access.sql\`, \`access.txt\` | every table is closed to visitors and has row-level security; nobody gains or loses a right without it showing in the commit |
| \`isolation.sql\` | every table: nothing for a visitor, for someone in no association or for an admin of another one |
| \`tests/*.test.mjs\` | *(app)* what only the app or the PlayHQ function keeps |

Not tested, and why:

| Rule | Why |
|---|---|
${Object.entries(CANNOT).map(([k, v]) => `| ${k} | ${v} |`).join('\n')}

People a rule names who are not tried for it: ${Object.entries(CELL).map(([k, v]) => `${k} (${v})`).join('; ')}. A case found not to keep its rule goes to the owner, not in this file.

<details><summary>The tests of each rule</summary>

| Rule | Tests |
|---|---|
${all.filter(r => got[r.id]).map(r => `| ${r.id} | ${[...new Set(got[r.id].tests)].join('; ').replaceAll('|', '/')} |`).join('\n')}

</details>
`;
let next = doc.slice(0, doc.indexOf('## 10. ')) + section;
// The Tests column is the last one of sections 4 and 5.
const start = next.indexOf('## 4. The matrix'), end = next.indexOf('## 6. ');
next = next.slice(0, start) + next.slice(start, end).split('\n').map(l => { const m = l.match(/^\| ([A-Z]{3}-\d+) /), r = m && all.find(x => x.id === m[1]); return r ? l.replace(/\|[^|]*\|$/, `| ${r.tests} |`) : l; }).join('\n') + next.slice(end);

if (process.argv.includes('--write')) writeFileSync(new URL(FILE, root), next);
else if (next !== doc) wrong.push(`${FILE} does not say what is tested now: run node supabase/tests/coverage.mjs --write`);

console.log(`## Permission rules: ${missing.length || wrong.length ? 'FAILED' : 'every rule that can be tested is'}\n
| Of ${all.length} agreed rules | Rules |\n|---|---|
| Covered, allowed and refused | ${n('yes') + n('app')} |
| ...of these, kept by the app or the PlayHQ function | ${n('app')} |
| Covered as far as built, the rest agreed and to build | ${n('part')} |
| Nothing that can be tested yet | ${n('none')} |
| Missing a test | ${n('MISSING')} |
| **With a test, of the ${runnable.length} that can have one** | **${Math.floor(100 * (runnable.length - n('MISSING')) / runnable.length)}%** |`);
if (missing.length || wrong.length) { console.log(['', '```', ...missing, ...wrong, '```'].join('\n')); process.exitCode = 1; }
