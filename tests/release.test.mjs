// What the Release guard finds, what makes an approval void, and when a release may be called ready (scripts/release).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { analyse } from '../scripts/release/changes.mjs';
import { ACCEPTED, FINAL, approvalProblems, evidence, evidenceText, needed, results, trustedNeeded } from '../scripts/release/evidence.mjs';
import { PARTS, code, decide, guard, notes, summary } from '../scripts/release/sheet.mjs';
import { problems as siteProblems } from '../scripts/release/verify-site.mjs';
import { FILES, migration, repo, sha256, swap } from './release-kit.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const after = (t, change, files) => { const r = repo(t, files); return analyse(r.dir, r.base, r.commit(change)); };
const stops = (t, change, re, files) => { const a = after(t, change, files); assert.match(a.stop.join('\n'), re); assert.match(guard(a), /STOP[\s\S]*Do not approve/); return a; };

test('[SR-32] an ordinary change raises nothing, and is a small release', t => {
  const a = after(t, { 'docs/a.md': 'y\n' }); assert.deepEqual([a.stop, a.look, a.areas, a.kind, a.level], [[], [], {}, 'standard', 1]); assert.match(guard(a), /nothing special/);
  const b = after(t, { 'js/a.js': FILES['js/a.js'] + '// more\n' }); assert.deepEqual([b.stop, b.look, b.kind, b.siteChanged], [[], [], 'significant', true]);
});

test('[SR-32] a release that does not hold all of main is stopped, and so is a commit named in short', t => {
  const r = repo(t); r.git('switch', '-qc', 'staging'); const head = r.commit({ 'docs/a.md': 'y\n' }); r.git('switch', '-q', 'main'); const moved = r.commit({ 'docs/b.md': 'z\n' });
  assert.deepEqual(analyse(r.dir, r.base, head).stop, []); assert.match(analyse(r.dir, moved, head).stop.join(), /everything that is on main now/);
  assert.throws(() => analyse(r.dir, r.base.slice(0, 7), head), /in full/);
});

test('[SR-32] tests that are taken out, changed or made easier are named', t => {
  const T = 'tests/a.test.mjs', a = after(t, { [T]: FILES[T].replace("assert.equal(2 + 2, 4)", 'assert.ok(true)').replace("test('[MEM-1] a member reads their own', () => assert.equal(1 + 1, 2));\n", '') });
  assert.deepEqual(a.tests.removed, ['a member reads their own']); assert.deepEqual(a.tests.linesGone.map(x => x.line), ["test('[MEM-1] a member reads their own', () => assert.equal(1 + 1, 2));", 'assert.equal(2 + 2, 4);']); assert.match(a.tests.looser[0].why, /can never fail/);
  assert.match(guard(a), /Tests gone or renamed \(1\)/);
  assert.deepEqual(after(t, { [T]: null }).tests.filesGone, [T]);
  for (const [to, why] of [["test.skip('nobody reads another'", /leaves a test out/], ["test('nobody reads another', { skip: 'later' }", /leaves a test out/]]) assert.match(after(t, swap(T, "test('nobody reads another'", to)).tests.looser.map(x => x.why).join(), why);
  assert.match(after(t, swap('.github/workflows/database-security.yml', 'npm test', 'npm test || true')).tests.looser[0].why, /passed over/);
  const moved = after(t, { [T]: FILES[T].replace(/^test\('nobody[\s\S]*$/m, ''), 'tests/b.test.mjs': FILES[T].replace("test('[MEM-1] a member reads their own', () => assert.equal(1 + 1, 2));\n", '') });
  assert.deepEqual([moved.tests.removed, moved.tests.linesGone], [[], []], 'moved to another file: still there');
  assert.deepEqual(after(t, swap(T, "test('nobody", "test('[MEM-2] nobody")).tests.removed, [], 'given its number');
});

test('[SR-32] what silences the other tests, or lowers their fewest number, is stopped', t => {
  stops(t, swap('tests/a.test.mjs', "test('nobody", "test.only('nobody"), /marked "only"/);
  stops(t, swap('tests/a.test.mjs', "test('nobody", "const s = 'x'; test." + "only('nobody"), /marked "only"/); assert.deepEqual(after(t, { 'tests/c.test.mjs': "say('test.only(');\n" }).stop, [], 'only quoted');
  stops(t, swap('supabase/tests/run-rls.sh', 'AT_LEAST=600', 'AT_LEAST=599'), /AT_LEAST\) went down from 600 to 599/);
  stops(t, swap('supabase/tests/run-rls.sh', 'PERMISSIONS=10\n', ''), /went down from 10 to nothing/);
});

test('[SR-32] the gates themselves cannot be taken away quietly', t => {
  const G = '.github/workflows/database-security.yml', C = 'scripts/backup/approved-config.sha256', withConfig = { ...FILES, [C]: 'a'.repeat(64) };
  stops(t, swap('.github/CODEOWNERS', '@sat-kand', '@sat-kand @oxleytech-dev'), /CODEOWNERS/); stops(t, { '.github/CODEOWNERS': null }, /CODEOWNERS/); stops(t, { '.github/CODEOWNERS': '* @sat-kand\n/js/\n' }, /CODEOWNERS/);
  stops(t, { [G]: null }, /database-security\.yml is gone/); stops(t, swap(G, '    steps:', '    if: false\n    steps:'), /could be left out/); stops(t, swap(G, '  pull_request:\n', ''), /no longer reports/); stops(t, { '.github/workflows/release-guard.yml': null }, /release-guard\.yml is gone/);
  stops(t, { [C]: null }, /approved fingerprint of the backup is gone/, withConfig); assert.match(after(t, { [C]: 'b'.repeat(64) }, withConfig).look.join(), /letter for letter/);
  const a = after(t, { '.github/workflows/new.yml': 'on: pull_request_target\npermissions:\n  contents: write\njobs:\n  x:\n    environment: production-backup\n    steps:\n      - uses: someone/thing@v1\n' });
  assert.equal(a.look.length, 4, a.look.join('\n')); assert.equal(a.kind, 'sensitive'); assert.deepEqual(a.areas.Workflows.map(f => f.how), ['added']);
});

test('[SR-32] migrations: a new one is listed with what to watch for; an old one that changed, went or came late is stopped', t => {
  const plain = after(t, migration('0002', 'create table public.b (id int);')); assert.deepEqual([plain.stop, plain.kind, plain.migrations.added[0].final, plain.migrations.added[0].onProduction, plain.breaks], [[], 'significant', false, null, false]);
  for (const sql of ['drop table public.a;', 'alter table public.a drop column id;', 'delete from public.a;', 'truncate public.a;', 'alter table public.a alter column id type text;']) { const a = after(t, migration('0002', sql)); assert.deepEqual([a.kind, a.migrations.added[0].final, a.breaks], ['sensitive', true, true], sql); }
  assert.equal(after(t, migration('0002', 'create function public.f() returns void language sql as $$ delete from public.a $$;')).migrations.added[0].final, false, 'inside a function it is not done yet');
  stops(t, { 'supabase/migrations/0001_first.sql': '-- other\n' }, /was changed after it ran/); stops(t, { 'supabase/migrations/0001_first.sql': null }, /0001_first\.sql is gone/);
  stops(t, { 'supabase/migrations/0002_x.sql': '-- x\n' }, /not the one in migrations\.json/); stops(t, migration('0000', 'select 1;'), /older than one main already has/);
  const s = '-- put right\n', e = { '0001': { file: '0001_first.sql', sha256: sha256(s), was: [JSON.parse(FILES['supabase/migrations.json'])['0001'].sha256], why: 'A name in a comment' } };
  const ok = after(t, { 'supabase/migrations/0001_first.sql': s, 'supabase/migrations.json': JSON.stringify(e) }); assert.deepEqual(ok.stop, []); assert.match(ok.look[0], /corrected after it ran: A name in a comment/);
  stops(t, { 'supabase/migrations/0001_first.sql': s, 'supabase/migrations.json': JSON.stringify({ '0001': { ...e['0001'], was: ['0'.repeat(64)] } }) }, /was changed after it ran/); stops(t, { 'supabase/migrations/0001_first.sql': s, 'supabase/migrations.json': JSON.stringify({ '0001': { ...e['0001'], why: '' } }) }, /was changed after it ran/);
});

test('[SR-32] libraries, settings, Edge Functions, other services and agreed rules that change are named', t => {
  const F = 'supabase/functions/playhq/index.ts', a = after(t, { 'package.json': '{"dependencies":{"x":"2.0.0","y":"1"}}', [F]: "Deno.env.get('NEW_KEY'); fetch('https://api.other.example/x')", '.github/workflows/b.yml': 'x: ${{ secrets.ANOTHER }}', ...swap('docs/security/PERMISSION-MATRIX.md', 'others | no', 'others | yes') });
  assert.deepEqual(a.libraries.map(l => [l.name, l.from, l.to]), [['x', '1.0.0', '2.0.0'], ['y', null, '1']]); assert.deepEqual(a.settings.added, ['Edge Function: NEW_KEY', 'GitHub: ANOTHER']); assert.deepEqual(a.cost.hosts, ['api.other.example']);
  assert.deepEqual([a.functions[0].name, a.functions[0].files[0].file], ['playhq', 'index.ts']); assert.deepEqual(a.rules, { changed: ['MEM-2'], added: [], gone: [] });
  stops(t, swap('docs/security/PERMISSION-MATRIX.md', '| MEM-2 | reads others | no |\n', ''), /rules are gone.*MEM-2/);
});

test('the app, the functions and the database are compared for every order they can arrive in', t => {
  const P = 'supabase/functions/playhq/index.ts', S = 'supabase/tests/state.txt', app = more => ({ 'js/a.js': FILES['js/a.js'] + more }), withP = { ...FILES, ...app("x.playhq('old');sb.functions.invoke('playhq')"), [P]: "if (action === 'old') x" };
  stops(t, app("sb.rpc('nowhere')"), /no migration makes: nowhere/); stops(t, app("sb.functions.invoke('gone')"), /does not answer: gone/); stops(t, app("sb.functions.invoke('playhq');x.playhq('new')"), /does not answer: new/, withP);
  const early = after(t, { ...app("sb.rpc('hello')"), [S]: FILES[S] + '0002 function hello()|1\n' }); assert.deepEqual([early.stop, early.fit.early, early.fit.openApp, early.breaks], [[], ['hello'], [], false]);
  const lost = after(t, { 'js/a.js': "sb.from('people')\n", [S]: FILES[S].replace('0001 function greet(text)|1\n', '0002 function other()|1\n') }); assert.deepEqual([lost.stop, lost.fit.openApp, lost.breaks], [[], ['greet'], true]); assert.match(lost.look.join(), /installed apps still open.*greet/);
  assert.match(after(t, { [S]: FILES[S].replace('greet(text)', 'greet(text,int)') }).fit.openApp.join(), /greet \(asked for in another way now\)/);
  assert.deepEqual(after(t, { 'js/a.js': FILES['js/a.js'], [P]: "if (action === 'new') x" }, withP).fit.openFunction, ['old']);
  const jobs = after(t, { [S]: FILES[S] + '0002 nightly job more|1\n' }); assert.deepEqual(jobs.cost.jobs, ['more']);
});

test('[SR-32] nothing of the looked-at commit runs, and its names cannot pose as the guard\'s own words', t => {
  const r = repo(t), mark = join(r.dir, 'ran'), evil = `#!/bin/sh\ntouch ${mark}\n`;
  const head = r.commit({ '.gitattributes': '* diff=evil filter=evil textconv=evil\n', 'tests/x`\n## Release guard: nothing special.test.mjs': "test('`</details>\\n::error::x', () => assert.ok(1));\n", 'package.json': JSON.stringify({ scripts: { preinstall: `touch ${mark}`, test: `touch ${mark}` } }), 'scripts/ci/x.sh': evil });
  r.git('config', 'diff.external', `touch ${mark}`);
  const text = guard(analyse(r.dir, r.base, head)); assert.equal(existsSync(mark), false);
  assert.equal(text.split('\n').filter(l => /^## /.test(l)).length, 1); assert.doesNotMatch(text, /^::/m); assert.equal(code('a`b\n\u202ec'), "`a'b c`");
});

test('[SR-32] the guard starts from main, reads only, has no secret, and never checks out or runs the pull request', () => {
  const s = read('.github/workflows/release-guard.yml').replace(/^\s*#.*$/gm, '');
  assert.match(s, /^  pull_request:\n    branches: \[main\]\n    types: \[opened, synchronize, reopened, edited, ready_for_review\]$/m); assert.match(s, /^permissions:\n  contents: read\n\n/m); assert.doesNotMatch(s, /secrets\.|write|npm|npx|checkout refs|git (checkout|switch|merge|reset|worktree)|GH_TOKEN|github\.token|cache/);
  assert.equal((s.match(/uses:/g) || []).length, 1); assert.match(s, /uses: actions\/checkout@[0-9a-f]{40}\s.*\n\s+with: \{ ref: main, fetch-depth: 0, persist-credentials: false \}/);
  assert.equal(s.slice(s.indexOf('run: |')).includes('${{'), false, 'nothing of the pull request is pasted into the script'); assert.match(s, /cancel-in-progress: true/);
  assert.equal(read('.github/CODEOWNERS').replace(/^#.*\n/gm, '').trim(), '* @sat-kand');
});

// ----- checks and approval
const run = (name, conclusion = 'success', more = {}) => ({ name, app: 'github-actions', status: conclusion ? 'completed' : 'in_progress', conclusion, at: '2026-12-29T01:00:00Z', url: 'https://x/1', minutes: 1, ...more });
const all = a => needed(a).map(n => run(n.name));
test('[SR-33] a check counts for its own commit, or for an earlier one only when what it reads is the same', t => {
  const r = repo(t), first = r.commit({ 'js/a.js': FILES['js/a.js'] + '//1\n' }), a1 = analyse(r.dir, r.base, first), state = (a, by) => Object.fromEntries(results(r.dir, a, c => by[c] || []).map(x => [x.name, x.state + (x.reused ? ' before' : '')]));
  assert.deepEqual(new Set(Object.values(state(a1, { [first]: all(a1) }))), new Set(['passed']));
  const docs = r.commit({ 'docs/a.md': 'new\n' }), a2 = analyse(r.dir, r.base, docs), s2 = state(a2, { [first]: all(a1) }); assert.equal(s2.e2e, 'passed before'); assert.equal(s2['Database security'], 'not run', 'this one reads every file');
  const js = r.commit({ 'js/a.js': '//2\n' }), a3 = analyse(r.dir, r.base, js); assert.equal(state(a3, { [first]: all(a1) }).e2e, 'not run', 'the app changed since');
  const bad = more => state(a1, { [first]: [...all(a1).filter(x => x.name !== 'e2e'), ...more] }).e2e;
  assert.equal(bad([run('e2e', 'failure')]), 'failed'); assert.equal(bad([run('e2e', null)]), 'still running'); assert.equal(bad([run('e2e', 'skipped')]), 'not run'); assert.equal(bad([run('e2e', 'cancelled')]), 'failed'); assert.equal(bad([run('e2e', 'success', { app: 'someone' })]), 'not run', 'a result posted by hand');
  assert.equal(bad([run('e2e', 'success'), run('e2e', 'failure', { at: '2026-12-29T02:00:00Z' })]), 'failed', 'the newest one counts');
  const twice = results(r.dir, a1, () => [...all(a1), run('e2e', 'failure', { at: '2026-12-28T00:00:00Z' })]).find(x => x.name === 'e2e'); assert.deepEqual([twice.state, twice.before], ['passed', 1], 'an earlier failure is not hidden');
});

const C = 'c'.repeat(40), D = 'd'.repeat(40), M = 'a'.repeat(40), yes = { pr: { state: 'open', draft: false, base: 'main', head: C, author: 'oxleytech-dev', contains: true }, main: M, commit: C, kind: 'significant', reviews: [{ user: 'sat-kand', state: 'APPROVED', commit: C }], comments: [{ user: 'sat-kand', text: ACCEPTED(C) }] };
test('[SR-33] an approval is for one commit on one main, by the owner; anything else voids it', () => {
  assert.deepEqual(approvalProblems(yes), []);
  const no = (more, re) => assert.match(approvalProblems({ ...yes, ...more }).join('\n'), re), pr = more => ({ pr: { ...yes.pr, ...more } });
  no(pr({ head: D }), /something was added/); no(pr({ contains: false }), /not what was tested/); no(pr({ base: 'staging' }), /not main/); no(pr({ state: 'closed' }), /closed/); no(pr({ draft: true }), /draft/); no(pr({ author: 'sat-kand' }), /no approval by a second person/);
  no({ reviews: [] }, /has not approved/); no({ reviews: [{ user: 'oxleytech-dev', state: 'APPROVED', commit: C }] }, /has not approved/); no({ reviews: [{ user: 'sat-kand', state: 'APPROVED', commit: D }] }, /approved ddddddd, not ccccccc/);
  no({ reviews: [...yes.reviews, { user: 'sat-kand', state: 'CHANGES_REQUESTED', commit: C }] }, /last word is changes requested/); no({ reviews: [{ user: 'sat-kand', state: 'DISMISSED', commit: C }] }, /dismissed/); no({ commit: 'ccccccc' }, /in full/);
  assert.deepEqual(approvalProblems({ ...yes, reviews: [...yes.reviews, { user: 'sat-kand', state: 'COMMENTED', commit: C }] }), [], 'a remark afterwards changes nothing');
});

test('[SR-33] acceptance on staging and each step that cannot be undone need the owner\'s own exact words', () => {
  const say = (text, more = {}) => ({ ...yes, comments: [{ user: 'sat-kand', text, ...more }] }), missing = d => /acceptance on staging/.test(approvalProblems(d).join());
  for (const text of ['Looks great, thanks!', 'ok', 'accepted', ACCEPTED(D), ACCEPTED(C.slice(0, 7)), `I would not say "${ACCEPTED(C)}" yet`]) assert.ok(missing(say(text)), text);
  assert.ok(missing({ ...yes, comments: [] }), 'silence'); assert.ok(missing(say(ACCEPTED(C), { user: 'oxleytech-dev' })), 'someone else'); assert.ok(missing(say(ACCEPTED(C), { edited: true })), 'changed afterwards');
  assert.equal(missing({ ...yes, kind: 'standard', comments: [] }), false, 'a small release takes one approval');
  const final = { ...yes, kind: 'sensitive', final: ['0077', '0078'], comments: [...yes.comments, { user: 'sat-kand', text: FINAL('0077', C) }] }; assert.match(approvalProblems(final).join(), /0078 cannot be undone/); assert.doesNotMatch(approvalProblems(final).join(), /0077 cannot/);
});

const written = (skip = []) => notes(`# Made up\n${PARTS.filter(([p]) => !skip.includes(p)).map(([p]) => `## ${p}\nNone.\n`).join('\n')}`);
test('[SR-33] GO needs every check and every word; what is left for the owner makes it conditional', t => {
  const small = after(t, { 'docs/a.md': 'y\n' }), ok = needed(small).map(n => ({ ...n, state: 'passed', on: small.head })), word = (a, n, c) => decide(a, n, c).word;
  assert.equal(word(small, written(), ok), 'GO'); assert.equal(word(small, written(), undefined), 'NO-GO', 'GitHub was not asked');
  for (const state of ['failed', 'not run', 'still running']) assert.equal(word(small, written(), [...ok.slice(1), { ...ok[0], state }]), 'NO-GO', state);
  assert.equal(word(small, written(), [...ok.slice(1), { ...ok[0], before: 1 }]), 'CONDITIONAL GO', 'it failed first'); assert.equal(word(small, notes(''), ok), 'NO-GO', 'nothing written');
  const sql = after(t, migration('0002', 'create table public.b (id int);')); assert.match(decide(sql, written(), ok).first.join(), /run 0002_new\.sql on production before merging/); assert.equal(word(sql, written(), ok), 'CONDITIONAL GO');
  const final = after(t, migration('0002', 'drop table public.a;')); assert.match(decide(final, written(['Plan for what cannot go back or side by side']), ok).no.join(), /does not say: Plan/); assert.match(decide(final, written(), ok).first.join(), /separate yes for 0002_new\.sql/);
  assert.equal(word({ ...small, stop: ['x'] }, written(), ok), 'NO-GO');
  const text = summary(final, written(), ok, { fingerprint: 'f', today: '2026-12-29' }); for (const s of [final.head, final.base, final.tree, 'cannot be undone', `Accepted on staging: ${final.head}`, `Yes, this cannot be undone: 0002 in ${final.head}`, 'The database does not go back with it']) assert.ok(text.includes(s), s);
  assert.ok(summary(small, written(), ok, { fingerprint: 'f', today: 'x' }).split('\n').length < 75, 'a small release stays short');
});

// ----- the Release guard and Trusted tests have to have run
const H = 'c'.repeat(40), M0 = 'a'.repeat(40), changed = (...areas) => ({ head: H, base: M0, stop: [], areas: Object.fromEntries(areas.map(n => [n, [{}]])) }), SINCE = '2026-12-31T00:00:00Z';
const guardRun = (conclusion = 'success', more = {}) => ({ head_sha: H, path: '.github/workflows/release-guard.yml', event: 'pull_request', status: 'completed', conclusion, created_at: '2026-12-31T01:00:00Z', html_url: 'https://x/guard', ...more });
const trustedRun = (conclusion = 'success', more = {}) => ({ display_title: `Trusted tests of ${H}`, path: '.github/workflows/trusted-tests.yml', event: 'workflow_dispatch', head_branch: 'main', actor: { login: 'sat-kand' }, triggering_actor: { login: 'sat-kand' }, status: 'completed', conclusion, created_at: '2026-12-31T02:00:00Z', html_url: 'https://x/trusted', ...more });
const missing = (a, more = {}) => evidence(a, { guard: [guardRun()], trusted: [trustedRun()], since: SINCE, ...more }).missing.join('\n');

test('[SR-37] a guard that is missing, never started, failed or was left out is a NO-GO', () => {
  const small = changed(); assert.equal(missing(small), '');
  for (const [guard, re] of [[null, /did not say whether it ran/], [[], /did not run for this commit/], [[guardRun('startup_failure')], /startup_failure, so it never started/], [[guardRun('failure')], /failure/], [[guardRun('skipped')], /skipped/], [[guardRun('cancelled')], /cancelled/], [[guardRun('neutral')], /neutral/], [[guardRun(null, { status: 'queued' })], /still running/],
    [[guardRun('success', { head_sha: 'd'.repeat(40) })], /did not run for this commit/], [[guardRun('success', { path: '.github/workflows/other.yml' })], /did not run/], [[guardRun(), guardRun('failure', { created_at: '2026-12-31T03:00:00Z' })], /failure/]]) assert.match(missing(small, { guard }), re);
  const refused = guardRun('startup_failure', { event: 'pull_request_target', created_at: '2026-12-31T05:00:00Z' });      // main's older copy, beside the new one
  assert.equal(missing(small, { guard: [refused, guardRun()] }), ''); assert.match(missing(small, { guard: [refused] }), /never started/); assert.match(missing(small, { guard: [refused, guardRun('failure')] }), /failure/);
  assert.match(missing({ ...small, stop: ['CODEOWNERS is gone'] }), /looked at again: CODEOWNERS is gone/, 'a guard that was made to say yes');
  assert.match(evidenceText(small, evidence(small, { guard: [], trusted: [], since: SINCE })), /NO-GO[\s\S]*Do not approve or merge/); assert.match(evidenceText(small, evidence(small, { guard: [guardRun()], trusted: [], since: SINCE })), /all there[\s\S]*not needed/);
});

test('[SR-37] Trusted tests are needed for tests, workflows, permissions and migrations, by the owner, for this commit, on this main', () => {
  assert.deepEqual(trustedNeeded(changed()), []); assert.deepEqual(trustedNeeded(changed('Libraries', 'Sign-in')), []);
  for (const area of ['Tests', 'Workflows', 'Permissions', 'Migrations and their record']) {
    const a = changed(area), no = (trusted, re) => assert.match(missing(a, { trusted }), re, area); assert.equal(missing(a), '');
    no(null, /did not say whether they ran/); no([], /has not run them for this commit/); no([trustedRun('failure')], /failure/); no([trustedRun('cancelled')], /cancelled/); no([trustedRun(null, { status: 'in_progress' })], /still running/);
    no([trustedRun('success', { display_title: `Trusted tests of ${'d'.repeat(40)}` })], /has not run/); no([trustedRun('success', { display_title: `Trusted tests of ${H.slice(0, 7)}` })], /has not run/);
    no([trustedRun('success', { actor: { login: 'oxleytech-dev' } })], /has not run/); no([trustedRun('success', { triggering_actor: { login: 'oxleytech-dev' } })], /has not run/); no([trustedRun('success', { path: '.github/workflows/x.yml' })], /has not run/); no([trustedRun('success', { head_branch: 'try' })], /has not run/);
    no([trustedRun('success', { created_at: '2026-12-30T23:59:00Z' })], /before main came to where it is now/); no([trustedRun(), trustedRun('failure', { created_at: '2026-12-31T04:00:00Z' })], /failure/);
    assert.match(missing(a, { since: '' }), /before main/, 'not known: not enough');
  }
});

test('[SR-37] the summary says what still has to run, and never GO without it', t => {
  const a = after(t, { 'tests/b.test.mjs': "test('one more', () => assert.equal(1, 1));\n" }), ok = needed(a).map(n => ({ ...n, state: 'passed', on: a.head })), d = decide(a, written(), ok);
  assert.equal(d.word, 'CONDITIONAL GO'); assert.match(d.first.join(), /Trusted tests, run by the owner for exactly this commit/);
  const text = summary(a, written(), ok, { fingerprint: 'f', today: 'x' }); assert.match(text, /1\. See \*\*Release guard\*\* pass/); assert.match(text, /2\. Run \*\*Trusted tests\*\*/); assert.match(text, /See \*\*Release evidence\*\* green/); assert.ok(text.indexOf('Release evidence** green') < text.indexOf('. Merge'));
});

test('[SR-37] no workflow starts in a way GitHub refuses in a public repository', () => {
  for (const f of readdirSync(new URL('../.github/workflows/', import.meta.url))) assert.doesNotMatch(read('.github/workflows/' + f).replace(/^\s*#.*$/gm, ''), /pull_request_target/, `${f}: it would end in startup_failure, without a mark on the pull request`);
});

test('[SR-37] the evidence check reads only, always reports, and pastes nothing of the pull request into its script', () => {
  const s = read('.github/workflows/release-evidence.yml').replace(/^\s*#.*$/gm, '');
  assert.match(s, /^  pull_request:\n    branches: \[main\]$/m); assert.match(s, /^  pull_request_review:\n    types: \[submitted, dismissed\]$/m); assert.match(s, /^permissions:\n  contents: read\n  actions: read\n\n/m); assert.match(s, /^    name: Release evidence$/m);
  assert.doesNotMatch(s, /secrets\.|write|npm|npx|\bif:|continue-on-error|\|\| true|git (checkout|switch|merge|reset|worktree)|environment/); assert.equal((s.match(/uses:/g) || []).length, 1); assert.match(s, /ref: main, fetch-depth: 0, persist-credentials: false/); assert.equal(s.slice(s.indexOf('run: |')).includes('${{'), false);
  assert.match(s, /node "\$tool" evidence "\$\(git rev-parse HEAD\)" "\$HEAD_SHA" --wait/);
});

test('[SR-37] neither of the two can be made to look away quietly', t => {
  for (const [f, name] of [['release-guard.yml', 'Release guard'], ['release-evidence.yml', 'Release evidence']]) {
    const F = '.github/workflows/' + f, real = read(F), files = { ...FILES, [F]: real }, now = (from, to) => { const s = real.replace(from, to); assert.notEqual(s, real, String(from)); return { [F]: s }; }, re = new RegExp(`"${name}" could be left out`);
    assert.deepEqual(after(t, { [F]: real + '# more\n' }, files).stop, []);
    for (const change of [now(`    name: ${name}\n`, '    name: Other\n'), now('    runs-on:', '    if: false\n    runs-on:'), now('      - name:', '      - if: false\n        name:'), now('    timeout-minutes:', '    continue-on-error: true\n    timeout-minutes:'), now('  pull_request:\n', '  pull_request_target:\n'), now('    branches: [main]\n', "    branches: [main]\n    paths: ['js/**']\n")]) stops(t, change, re, files);
    stops(t, { [F]: null }, new RegExp(`${f.replace('.', '\\.')} is gone`), files);
  }
});

// ----- the site itself
test('[SR-34] a site is only called right when it runs exactly the files of the commit', async () => {
  const want = { '/js/a.js': Buffer.from('a'), '/js/config.js': Buffer.from('c'), '/css/ds.css': Buffer.from('s') }, served = { ...want, '/js/config.js': Buffer.from('built') };
  const site = (more = {}, build = C, drop) => { const f = { ...served, ...more }; if (drop) delete f[drop]; const sums = JSON.stringify(Object.fromEntries(Object.entries({ ...served, ...(more.sums || {}) }).filter(([p]) => p !== drop && p.startsWith('/')).map(([p, b]) => [p, sha256(b)])));
    return async p => (p.startsWith('/version.json') ? { status: 200, body: Buffer.from(JSON.stringify({ sha: build })) } : p === '/sw.js' ? { status: 200, body: Buffer.from(`const S = ${sums};`) } : f[p] ? { status: 200, body: f[p] } : { status: 404, body: Buffer.alloc(0) }); };
  const says = async get => (await siteProblems(C, want, get)).join('\n');
  assert.equal(await says(site()), ''); assert.match(await says(site({}, D)), /runs ddddddd, not ccccccc/); assert.match(await says(site({ '/js/a.js': Buffer.from('x') })), /a\.js is not the file this build made/);
  assert.match(await says(site({ '/js/a.js': Buffer.from('x'), sums: { '/js/a.js': Buffer.from('x') } })), /a\.js is not the file of this commit/); assert.match(await says(site({}, C, '/css/ds.css')), /ds\.css is missing/); assert.match(await says(site({ sums: { '/js/more.js': Buffer.from('m') } })), /more\.js is on the site, and not in this commit/);
  assert.match(await says(async () => { throw new Error('down'); }), /unknown build/);
});

test('[SR-34] production is compared with main after every merge and every day, and nothing there can write', () => {
  const s = read('.github/workflows/production-checks.yml'); assert.match(s, /run: node scripts\/release\/verify-site\.mjs "\$SITE_URL"/); assert.match(s, /run: bash scripts\/release\/backup-alive\.sh/); assert.match(s, /^permissions:\n  contents: read\n  actions: read/m); assert.doesNotMatch(s, /secrets\.|write/);
  assert.equal((s.match(/if: \$\{\{ !cancelled\(\) \}\}/g) || []).length, 2, 'also when an earlier check failed'); assert.match(read('.github/workflows/staging-e2e.yml'), /verify-site\.mjs "\$STAGING_URL"/);
});

test('[SR-35] production\'s keys are named in its own backup jobs only, and every key a test uses is staging\'s', () => {
  const flows = ['backup-test', 'database-security', 'production-checks', 'security-scan', 'staging-e2e', 'visual-checks', 'release-guard'].map(f => read(`.github/workflows/${f}.yml`)).join('\n');
  assert.doesNotMatch(flows, /PROD_|environment:/); assert.deepEqual([...new Set([...flows.matchAll(/secrets\.(\w+)/g)].map(m => m[1]))].sort(), ['GITHUB_TOKEN', 'TEST_APPLICANT_PASSWORD', 'TEST_OFFICER_PASSWORD', 'TEST_UMPIRE_PASSWORD']);
  assert.match(read('e2e/support/env.ts'), /@thirdumpire\.test/); assert.match(read('.gitignore'), /\*\.tar\.age/); assert.match(read('.gitignore'), /age-key/);
});
