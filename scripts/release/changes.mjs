// What changed between two commits, for the Release guard and the release summary (docs/RELEASE-RUNBOOK.md). It only reads git's
// stored files as text: it checks nothing out and runs nothing of the commit it looks at, so it is safe on code nobody has reviewed.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';

export const sha256 = s => createHash('sha256').update(s).digest('hex');
export const isCommit = s => /^[0-9a-f]{40}$/.test(s || '');
const OFF = ['-c', 'core.quotePath=false', '-c', 'core.hooksPath=/dev/null', '-c', 'diff.external='];
export const gitIn = dir => (...args) => execFileSync('git', [...OFF, ...args], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

// The files that decide how the rest is checked, released or kept safe. Order: the most telling name first.
export const AREAS = [
  ['Release rules and who approves', /^(\.github\/CODEOWNERS|CLAUDE\.md|scripts\/(release|access)\/|docs\/(security\/|releases\/README|RELEASE-|PRODUCTION-ACCESS|DATABASE-MIGRATIONS))/],
  ['Workflows', /^(\.github\/|scripts\/ci\/)/],
  ['Backup and recovery', /^(scripts\/backup\/|supabase\/after-restore\.sql|\.github\/workflows\/backup)/],
  ['Migrations and their record', /^supabase\/(migrations|migrations\.json|environments|tracking|staging-only|staging)(\/|$)/],
  ['Edge Functions', /^supabase\/functions\//],
  ['Tests', /^(tests|e2e|supabase\/tests)\//],
  ['Libraries', /(^|\/)package(-lock)?\.json$|^(vendor|js\/vendor-)|^scripts\/(vendor-|backup\/install-age)/],
  ['Build, headers and offline copy', /^(scripts\/(build|write-config|config-check)\.mjs|_headers|sw\.js|functions\/|js\/(config|pre|boot)\.js)/],
  ['Sign-in', /^js\/(auth-page|captcha|shared-login|sites)\.js$/],
  ['Permissions', /^(js\/perms\.js|docs\/security\/PERMISSION-MATRIX\.md|supabase\/tests\/access\.txt)$/],
];
const SITE = /^(index\.html|_headers|manifest\.webmanifest|sw\.js|(css|js|img|fonts|functions)\/)/;
const TEST = /^(tests\/|e2e\/|supabase\/tests\/|scripts\/backup\/test\.sh)/, CODE = /\.(mjs|js|ts|sql|sh)$/, READ = /\.(mjs|js|ts|sql|sh|ya?ml|json|txt|sha256)$|CODEOWNERS$|^index\.html$|\.css$|^docs\/security\/PERMISSION-MATRIX\.md$/;

const ASSERTS = /\bassert(?:\.\w+)?\s*\(|\bexpect\s*(?:\.\w+)?\(|\bdenied\s*\(|\bor_stop "|\bstops "|\bis "/g;
const NAMES = [/\b(?:test|it|setup)(?:\.(?!describe|step|use|beforeEach|afterEach|info)\w+)?\(\s*(['"`])((?:\\.|(?!\1).)+)\1/g, /\b(?:expect|denied)\(\s*(')((?:''|[^'])+)'/g];
const names = (path, s) => new Set((path.endsWith('.sql') ? [NAMES[1]] : [NAMES[0]]).flatMap(re => [...s.matchAll(re)].map(m => m[2].replace(/^(\[[\w -]+\]\s*)+/, ''))));      // its number may be new, the test the same
const count = (s, re) => (s.match(re) || []).length;
const lines = s => s.split('\n').map(l => l.trim().replace(/\s+/g, ' ')).filter(Boolean);

// A line that makes a check easier to pass, or leaves it out. Not where a test only quotes such a line.
const LOOSE = [
  [/(?<!['"`][\w.]*)\.(skip|fixme|todo)\(|\{\s*(skip|todo)\s*:/, 'leaves a test out'], [/(?<!['"`][\w.]*)\.only\(|\{\s*only\s*:/, 'runs only one test and leaves the others out'],
  [/continue-on-error:\s*true/, 'a failed step no longer fails the check'], [/\|\|\s*(true|:|exit 0)\b/, 'a failure is passed over'],
  [/^retries\s*:\s*(?!0\b)|--retries|configure\(\{\s*retries/, 'tries again until it passes'], [/\bassert(\.ok)?\(\s*(true|1)\s*[,)]|\bexpect\(\s*true\s*\)/, 'a check that can never fail'],
  [/waitForTimeout\(|\btimeout\s*[:=]\s*[\d_]+/, 'waits longer, or for a fixed time'],
];
// Numbers that may only go up (docs/security/SECURITY-REGRESSION.md, section 5).
const FLOORS = [['supabase/tests/run-rls.sh', /^(AT_LEAST|PERMISSIONS|TRACKING)=(\d+)/gm]];
// SQL that takes something away or cannot be undone, outside the bodies of functions.
const RISKY = [[/\btruncate\b/i, 'empties a table', true], [/\bdrop\s+table\b/i, 'removes a table', true], [/\bdrop\s+column\b/i, 'removes a column', true], [/\bdelete\s+from\b/i, 'deletes rows', true],
  [/\balter\s+(?:column\s+)?\w+\s+(?:set\s+data\s+)?type\b/i, 'changes a column\'s type', true], [/\bupdate\s+(?:public\.)?\w+\s+(?:\w+\s+)?set\b/i, 'changes stored rows', false], [/\bdrop\s+function\b/i, 'removes a function', false],
  [/\b(create|alter|drop)\s+policy\b/i, 'changes who may see or change rows', false], [/\b(grant|revoke)\b/i, 'changes rights', false], [/\bsecurity\s+definer\b/i, 'has a function that runs with the owner\'s rights', false]];
const bodies = /\$(\w*)\$[\s\S]*?\$\1\$/g, comments = s => s.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

const CONFIG = [[/^\.github\/workflows\//, /\b(secrets|vars)\.(\w+)/g], [/^supabase\/functions\//, /\bDeno\.env\.get\(\s*['"](\w+)['"]/g], [/^scripts\/(build|write-config)\.mjs$/, /\bprocess\.env\.(\w+)/g], [/^functions\//, /\benv\.([A-Z]\w+)/g]];
const where = p => (p.startsWith('.github') ? 'GitHub' : p.startsWith('supabase') ? 'Edge Function' : 'Cloudflare Pages');
const calls = s => ({ functions: [...s.matchAll(/\.rpc\(\s*'(\w+)'/g)].map(m => m[1]), tables: [...s.matchAll(/\.from\(\s*'(\w+)'\s*\)/g)].map(m => m[1]) });
const only = (a, b) => [...a].filter(x => !b.has(x)).sort();

/** Everything about the way from base (what production has) to head (what is asked to be released). */
export function analyse(dir, base, head) {
  if (!isCommit(base) || !isCommit(head)) throw new Error('Both commits have to be named in full (40 characters)');
  const git = gitIn(dir);
  const tree = c => new Map(git('ls-tree', '-r', '-z', c).split('\0').filter(Boolean).map(l => { const [meta, p] = l.split('\t'), [mode, , blob] = meta.split(' '); return [p, { mode, blob }]; }));
  const was = tree(base), now = tree(head), out = { base, head, stop: [], look: [] };
  // Every text file of both, read in one go.
  const wanted = [...new Set([...was, ...now].filter(([p, x]) => READ.test(p) && /^100/.test(x.mode)).map(([, x]) => x.blob))], read = new Map();
  const got = execFileSync('git', ['cat-file', '--batch'], { cwd: dir, input: wanted.join('\n') + '\n', maxBuffer: 1 << 30 });
  for (let i = 0; i < got.length;) { const nl = got.indexOf(10, i), [id, , size] = got.toString('utf8', i, nl).split(' '); read.set(id, got.toString('utf8', nl + 1, nl + 1 + +size)); i = nl + 2 + +size; }
  const at = (c, p) => read.get((c === base ? was : now).get(p)?.blob) ?? null;
  const stop = s => out.stop.push(s), look = s => out.look.push(s);

  // ----- which commits
  out.mergeBase = git('merge-base', base, head).trim();
  if (out.mergeBase !== base) stop('It does not contain everything that is on main now, so what was tested is not what a merge would make. Merge main into it and test that commit');
  out.commits = +git('rev-list', '--count', '--no-merges', `${base}..${head}`);
  out.tree = git('rev-parse', `${head}^{tree}`).trim();

  // ----- which files
  out.files = [...new Set([...was.keys(), ...now.keys()])].filter(p => was.get(p)?.blob !== now.get(p)?.blob || was.get(p)?.mode !== now.get(p)?.mode).sort()
    .map(path => ({ path, how: !was.has(path) ? 'added' : !now.has(path) ? 'removed' : 'changed' }));
  out.areas = {};
  for (const f of out.files) for (const [name, re] of AREAS) if (re.test(f.path)) (out.areas[name] ||= []).push(f);
  for (const f of out.files) if (now.get(f.path) && !/^100(644|755)$/.test(now.get(f.path).mode)) stop(`${f.path} is a link or another repository, not a file`);
  out.site = sha256([...now].filter(([p]) => SITE.test(p)).map(([p, x]) => `${x.blob} ${p}`).sort().join('\n'));
  out.siteChanged = out.files.some(f => SITE.test(f.path) || /^scripts\/(build|write-config|config-check)\.mjs$/.test(f.path));
  const text = Object.fromEntries(out.files.map(f => [f.path, { was: at(base, f.path) || '', now: at(head, f.path) || '' }]));

  // ----- the gates themselves
  const owners = at(head, '.github/CODEOWNERS'), hadOwners = was.has('.github/CODEOWNERS');
  if (owners == null ? hadOwners : lines(owners).filter(l => !l.startsWith('#')).join('\n') !== '* @sat-kand') stop('CODEOWNERS no longer gives every file to the owner alone');
  if (was.has('scripts/backup/approved-config.sha256') && !now.has('scripts/backup/approved-config.sha256')) stop('The approved fingerprint of the backup is gone: production would go back to settings nobody checks');
  else if (was.get('scripts/backup/approved-config.sha256')?.blob !== now.get('scripts/backup/approved-config.sha256')?.blob) look('The approved fingerprint of the backup is new. Is it, letter for letter, the one you worked out yourself?');
  for (const f of ['database-security.yml', 'release-guard.yml', 'release-evidence.yml', 'production-checks.yml', 'security-scan.yml', 'backup.yml']) if (was.has('.github/workflows/' + f) && !now.has('.github/workflows/' + f)) stop(`The workflow ${f} is gone`);
  const gate = at(head, '.github/workflows/database-security.yml') || '';
  if (!/^    name: Database security\b/m.test(gate) || !/^  pull_request:/m.test(gate) || /^    if:|continue-on-error/m.test(gate)) stop('The required check "Database security" could be left out or no longer reports on a release');
  // The two that look at a release: always started, never left out, and not in a way GitHub refuses.
  for (const [f, name] of [['release-guard.yml', 'Release guard'], ['release-evidence.yml', 'Release evidence']]) {
    const s = text['.github/workflows/' + f]?.now; if (!s) continue;
    if (!new RegExp(`^    name: ${name}$`, 'm').test(s) || !/^  pull_request:\n    branches: \[main\]$/m.test(s) || /^    if:|^ +(- )?if:|continue-on-error|^\s+paths/m.test(s)) stop(`"${name}" could be left out, or does not report on a release`);
  }
  for (const [p, t] of Object.entries(text)) if (p.startsWith('.github/workflows/')) {
    for (const [re, words] of [[/pull_request_target|workflow_run/, 'starts with more rights than the code it is started by'], [/environment:\s*['"]?production/, 'can use production\'s environment'], [/:\s*write\b/, 'may write to GitHub'], [/self-hosted/, 'runs on a computer of our own']])
      if (count(t.now, new RegExp(re, 'g')) > count(t.was, new RegExp(re, 'g'))) look(`${p} ${words}, in a place where it did not before`);
    for (const l of lines(t.now)) if (/\buses:/.test(l) && !lines(t.was).includes(l) && !/@[0-9a-f]{40}\b|uses: \.\//.test(l)) look(`${p} uses someone else's code by a name that can move: ${l}`);
  }

  // ----- migrations
  const list = c => new Map([...c].filter(([p]) => /^supabase\/migrations\/\d{4}_.*\.sql$/.test(p)).map(([p, x]) => [p.slice(20), x.blob])), before = list(was), after = list(now);
  const manifest = JSON.parse(at(head, 'supabase/migrations.json') || '{}'), hadManifest = was.has('supabase/migrations.json');
  const known = JSON.parse(at(head, 'supabase/environments/production.json') || '{}'), ran = v => (known.history ? known.history.includes(v) : !!(known.reported || {})[v]);
  out.migrations = { newest: [...after.keys()].at(-1) || null, added: [], changed: [], verified: !!known.history };
  for (const [f, blob] of after) {
    const v = f.slice(0, 4), s = at(head, 'supabase/migrations/' + f);
    if (!before.has(f)) {
      const code = comments(s).replace(bodies, "''"), found = RISKY.filter(([re]) => re.test(re.source.includes('definer') ? comments(s) : code));
      out.migrations.added.push({ v, file: f, sha256: sha256(s), about: (s.match(/^--\s*(.+)/) || [])[1] || '', risk: found.map(x => x[1]), final: found.some(x => x[2]), onProduction: ran(v) ? String((known.reported || {})[v] || 'recorded') : null });
      if (manifest[v]?.sha256 !== sha256(s)) stop(`${f}: its fingerprint is not the one in migrations.json`);
      if (before.size && v <= [...before.keys()].at(-1).slice(0, 4)) stop(`${f} is new, but its number is older than one main already has`);
    } else if (before.get(f) !== blob) {
      out.migrations.changed.push(f); const old = sha256(at(base, 'supabase/migrations/' + f)), e = manifest[v] || {};
      if (!hadManifest) look(`${f} differs from main's, from before fingerprints were kept. Production: ${(known.reported || {})[v] || 'not known'}`);
      else if (!((e.was || []).includes(old) && e.why && e.sha256 === sha256(s))) stop(`${f} was changed after it ran. Put it back and write a new migration`);
      else look(`${f} was corrected after it ran: ${e.why}`);
    }
  }
  for (const f of before.keys()) if (!after.has(f)) stop(`The migration ${f} is gone`);
  // What production was last read to be, set against main. What only this release's own migrations make is not there yet, and is no difference.
  const made = c => new Map([...(at(c, 'supabase/tests/state.txt') || '').matchAll(/^(\d{4}) (.+)\|[^|]*$/gm)].map(m => [m[2], m[1]])), makes = made(head), had = made(base), seen = known.verified;
  const ofThisRelease = k => makes.has(k) && !known.history.includes(makes.get(k));
  out.production = known.history && seen ? { at: seen.at, last: (known.log || []).map(x => x.at).sort().at(-1) || null,
    unexpected: known.history.filter(v => ![...after.keys()].some(f => f.startsWith(v))), notRun: [...before.keys()].map(f => f.slice(0, 4)).filter(v => !known.history.includes(v)),
    differs: [...seen.missing, ...seen.changed].filter(k => !ofThisRelease(k)).concat(seen.extra.filter(k => !had.has(k) || seen.expected <= known.history.at(-1)), seen.exceptions_wrong) } : null;

  // ----- Edge Functions
  const parts = c => { const by = {}; for (const [p, x] of c) { const m = p.match(/^supabase\/functions\/([^/]+)\/(.+)$/); if (m && !/\.md$/.test(p)) (by[m[1]] ||= []).push([m[2], x.blob]); } return by; }, fw = parts(was), fn = parts(now);
  out.functions = [...new Set([...Object.keys(fw), ...Object.keys(fn)])].filter(n => JSON.stringify(fw[n]) !== JSON.stringify(fn[n])).map(n => ({ name: n, gone: !fn[n], files: (fn[n] || []).map(([f]) => ({ file: f, sha256: sha256(at(head, `supabase/functions/${n}/${f}`)) })) }));

  // ----- tests
  const t = out.tests = { before: 0, after: 0, removed: [], filesGone: [], linesGone: [], looser: [] }, gone = new Map(), came = new Map(), hadNames = new Set(), hasNames = new Set();
  for (const [c, m, set] of [[base, was, 'before'], [head, now, 'after']]) for (const p of m.keys()) if (TEST.test(p) && CODE.test(p)) {
    const same = was.get(p)?.blob === now.get(p)?.blob, s = same ? null : text[p][set === 'before' ? 'was' : 'now'];
    if (same) { if (set === 'after') { const x = at(c, p), n = count(x, ASSERTS); t.before += n; t.after += n; names(p, x).forEach(k => { hadNames.add(k); hasNames.add(k); }); } continue; }
    t[set] += count(s, ASSERTS); names(p, s).forEach(k => (set === 'before' ? hadNames : hasNames).add(k));
    for (const l of lines(s)) if (count(l, ASSERTS)) { const to = set === 'before' ? gone : came; to.set(l, [...(to.get(l) || []), p]); }
  }
  // Moved to another test file: there still.
  for (const [l, ps] of gone) for (const p of ps.slice(came.get(l)?.length || 0)) t.linesGone.push({ file: p, line: l });
  t.removed = only(hadNames, hasNames);
  t.filesGone = out.files.filter(f => f.how === 'removed' && TEST.test(f.path) && CODE.test(f.path)).map(f => f.path);
  for (const f of out.files) if (f.how !== 'removed' && (TEST.test(f.path) || f.path.startsWith('.github/workflows/') || f.path.startsWith('scripts/ci/'))) {
    const old = lines(text[f.path].was);
    for (const l of lines(text[f.path].now)) if (!old.includes(l) && !/^(\/\/|#|--)/.test(l)) for (const [re, why] of LOOSE) if (re.test(l) && (f.how !== 'added' || !/^waits|^a failure/.test(why))) { t.looser.push({ file: f.path, line: l, why }); break; }
  }
  for (const [p, re] of FLOORS) { const get = s => Object.fromEntries([...(s || '').matchAll(re)].map(m => [m[1], +m[2]])), a = get(at(base, p)), b = get(at(head, p)); for (const k of Object.keys(a)) if (!(b[k] >= a[k])) stop(`${p}: the fewest number of checks (${k}) went down from ${a[k]} to ${b[k] ?? 'nothing'}`); }
  if (t.looser.some(x => x.why.startsWith('runs only one'))) stop('A test is marked "only", so the others beside it do not run');

  // ----- libraries and settings
  out.libraries = [];
  for (const f of out.files) if (/(^|\/)package\.json$/.test(f.path)) {
    const d = s => { const j = s ? JSON.parse(s) : {}; return { ...j.dependencies, ...j.devDependencies }; }, a = d(text[f.path].was), b = d(text[f.path].now);
    for (const n of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[n] !== b[n]) out.libraries.push({ where: f.path, name: n, from: a[n] || null, to: b[n] || null });
  }
  const settings = (c, m) => { const s = new Set(); for (const p of m.keys()) for (const [re, find] of CONFIG) if (re.test(p) && !/GITHUB_TOKEN/.test(p)) for (const x of (at(c, p) || '').matchAll(find)) { const n = x[2] || x[1]; if (!['GITHUB_TOKEN'].includes(n) && !n.startsWith('CF_PAGES_')) s.add(`${where(p)}: ${n}`); } return s; }, sw = settings(base, was), sn = settings(head, now);
  out.settings = { added: only(sn, sw), removed: only(sw, sn) };

  // ----- do the app, the functions and the database fit, whichever arrives first
  const state = c => { const x = at(c, 'supabase/tests/state.txt') || '', all = re => [...x.matchAll(re)].map(m => m[1]), sigs = {}; for (const m of x.matchAll(/^\d{4} function (\w+)(\([^)]*\))/gm)) (sigs[m[1]] ||= []).push(m[2]);
    return { sigs, functions: new Set(Object.keys(sigs)), tables: new Set(all(/^\d{4} (?:table|rights view|view) (\w+)/gm)), jobs: new Set(all(/^\d{4} nightly job ([^|]+)/gm)) }; }, sNow = state(head), sWas = state(base);
  const asks = (c, m) => { const r = { functions: new Set(), tables: new Set(), edge: new Set(), actions: new Set() }; for (const p of m.keys()) if (/^(js|functions)\/(?!vendor-).*\.js$/.test(p)) { const src = at(c, p) || '', x = calls(src); x.functions.forEach(y => r.functions.add(y)); x.tables.forEach(y => r.tables.add(y)); for (const y of src.matchAll(/functions\.invoke\('([\w-]+)'/g)) r.edge.add(y[1]); for (const y of src.matchAll(/\.playhq\('(\w+)'/g)) r.actions.add(y[1]); } return r; }, aw = asks(base, was), an = asks(head, now);
  const lacks = (ask, db) => (db.functions.size ? ['functions', 'tables'].flatMap(k => only(ask[k], db[k])) : []);
  const answers = (c, m) => new Set([...m.keys()].filter(p => p.startsWith('supabase/functions/playhq/')).flatMap(p => [...(at(c, p) || '').matchAll(/action === '(\w+)'/g)].map(x => x[1]))), eNow = answers(head, now), eWas = answers(base, was);
  out.fit = { newApp: lacks(an, sNow), openApp: [...lacks(aw, sNow), ...[...aw.functions].filter(f => sWas.sigs[f] && sNow.sigs[f] && sWas.sigs[f].some(x => !sNow.sigs[f].includes(x))).map(f => `${f} (asked for in another way now)`)],
    early: sWas.functions.size ? lacks(an, sWas) : null, earlyFunction: only(an.actions, eWas), openFunction: only(aw.actions, eNow) };
  if (out.fit.newApp.length) stop(`The app asks the database for what no migration makes: ${out.fit.newApp.join(', ')}`);
  const lost = [...only(an.edge, new Set(Object.keys(fn))), ...only(an.actions, eNow)]; if (lost.length) stop(`The app asks an Edge Function for what it does not answer: ${lost.join(', ')}`);
  if (out.fit.openApp.length + out.fit.openFunction.length) look(`Pages and installed apps still open ask for what is no longer there: ${[...out.fit.openApp, ...out.fit.openFunction].join(', ')}. They fail until they are opened again`);
  out.breaks = out.fit.openApp.length + out.fit.openFunction.length > 0 || out.migrations.added.some(m => m.final);      // then a written plan is needed

  // ----- agreed rules that read differently now
  const rules = c => new Map([...(at(c, 'docs/security/PERMISSION-MATRIX.md') || '').split(/^## .*tests/im)[0].matchAll(/^\| ([A-Z]{3}-\d+) (.*)$/gm)].filter((m, i, all) => all.findIndex(x => x[1] === m[1]) === i).map(m => [m[1], m[2]])), rw = rules(base), rn = rules(head);
  out.rules = { changed: [...rn].filter(([k, v]) => rw.has(k) && rw.get(k) !== v).map(([k]) => k), added: [...rn.keys()].filter(k => !rw.has(k)), gone: [...rw.keys()].filter(k => !rn.has(k)) };
  if (out.rules.gone.length) stop(`Agreed rules are gone from the permission matrix: ${out.rules.gone.join(', ')}`);

  // ----- what it weighs and what it runs
  const weigh = (c, m) => { let n = 0; for (const p of m.keys()) if (/^(js\/[^/]+\.js|css\/[^/]+\.css|index\.html)$/.test(p)) n += gzipSync(at(c, p) || '').length; return Math.round(n / 1024); };
  const hosts = (c, m) => { const r = new Set(); for (const p of m.keys()) if (/^(js|functions|supabase\/functions)\/(?!vendor-).*\.(js|ts)$/.test(p)) for (const x of (at(c, p) || '').matchAll(/fetch\(\s*[`'"]https:\/\/([a-z0-9.-]+)|\b(?:BASE|API|HOST)\w*\s*=\s*['"]https:\/\/([a-z0-9.-]+)/gi)) r.add(x[1] || x[2]); return r; };
  out.cost = { kb: [weigh(base, was), weigh(head, now)], jobs: sWas.functions.size ? only(sNow.jobs, sWas.jobs) : null, hosts: only(hosts(head, now), hosts(base, was)), workflows: out.files.filter(f => /^\.github\/workflows\//.test(f.path)).map(f => `${f.path.slice(18)} (${f.how})`) };

  // ----- how big a release
  const A = n => !!out.areas[n], final = out.migrations.added.some(m => m.final), rights = out.migrations.added.some(m => m.risk.some(r => /who may|rights/.test(r)));
  const real = out.files.filter(f => !/\.md$/.test(f.path));
  out.level = out.migrations.added.length || out.functions.length || A('Sign-in') || A('Backup and recovery') || A('Permissions') ? 4 : real.some(f => SITE.test(f.path) || /^(scripts|\.github)\//.test(f.path)) ? 3 : real.length ? 2 : 1;
  const gates = ['.github/', 'scripts/release/', 'scripts/access/'].some(d => out.files.some(f => f.path.startsWith(d)));
  out.kind = final || A('Sign-in') || gates || A('Backup and recovery') ? 'sensitive' : out.level >= 3 || rights ? 'significant' : 'standard';
  out.why = [final && 'SQL that cannot be undone', A('Sign-in') && 'sign-in', gates && 'release or workflow rules', A('Backup and recovery') && 'the backup'].filter(Boolean);
  return out;
}
