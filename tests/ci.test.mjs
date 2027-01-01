// What GitHub may leave out: a check that already passed on the same files (scripts/ci/passed-before.sh), and the staging tests
// for wording (scripts/ci/wording-only.sh). Tried on a throwaway repository with a pretend GitHub, above all where it must not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const root = new URL('..', import.meta.url).pathname, read = p => readFileSync(join(root, p), 'utf8'), REPO = 'us/app';
const DAY = 864e5, ago = d => new Date(Date.now() - d * DAY).toISOString().replace(/\.\d+/, '');

function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const at = p => join(dir, p), git = (...a) => execFileSync('git', a, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } }).toString().trim();
  const put = files => { for (const [p, s] of Object.entries(files)) { mkdirSync(dirname(at(p)), { recursive: true }); writeFileSync(at(p), s); } };
  const commit = (files, message = 'x') => { put(files); git('add', '-A'); git('commit', '-qm', message, '--allow-empty'); return git('rev-parse', 'HEAD'); };
  git('init', '-qb', 'dev'); git('config', 'user.email', 'a@b.c'); git('config', 'user.name', 'T'); git('config', 'commit.gpgsign', 'false');
  cpSync(join(root, 'scripts/ci'), at('scripts/ci'), { recursive: true });
  return { dir, at, git, commit };
}

// gh answers from a list of runs, as GitHub would for one workflow; { down } answers nothing.
function ask(r, runs, { event = 'push', files = ['db'], down } = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'gh-')), out = join(bin, 'out');
  writeFileSync(join(bin, 'runs.json'), JSON.stringify(runs)); writeFileSync(out, '');
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
    const runs = JSON.parse(require('fs').readFileSync(${JSON.stringify(join(bin, 'runs.json'))})), p = process.argv[3]; if (${!!down}) process.exit(1);
    const one = p.match(/runs\\/(\\d+)\\/jobs/);
    if (one) console.log(JSON.stringify({ jobs: [{ conclusion: 'success', steps: [{ name: 'Test it', conclusion: runs.find(x => x.id == one[1]).step }, { name: 'Other', conclusion: 'success' }] }] }));
    else console.log(JSON.stringify({ workflow_runs: runs.filter(x => p.includes('head_sha=' + x.head_sha)) }));`);
  chmodSync(join(bin, 'gh'), 0o755);
  execFileSync('scripts/ci/passed-before.sh', ['check.yml', 'Test it', ...files], { cwd: r.dir, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_EVENT_NAME: event, GITHUB_REPOSITORY: REPO, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: join(bin, 'summary') } });
  const said = readFileSync(out, 'utf8').trim(); rmSync(bin, { recursive: true });
  assert.ok(['', 'passed=yes'].includes(said), said);
  return said === 'passed=yes';
}
const run = (sha, more = {}) => ({ id: 7, head_sha: sha, event: 'push', conclusion: 'success', created_at: ago(1), html_url: 'https://x/7', head_repository: { full_name: REPO }, step: 'success', ...more });
const start = { 'db/a.sql': '1', 'js/a.js': '1', '.github/workflows/check.yml': 'v1' };

test('a passed result counts for the same commit, and for a later one that changed nothing the check reads', t => {
  const r = repo(t), first = r.commit(start);
  assert.equal(ask(r, [run(first)]), true, 'the same commit');
  r.commit({ 'js/a.js': '2' });
  assert.equal(ask(r, [run(first)]), true, 'another folder changed');
  assert.equal(ask(r, [run(first)], { files: ['.'] }), false, 'a check that reads everything');
});

test('a passed result does not count once a file it read, the workflow or the script changed', t => {
  for (const file of ['db/a.sql', 'db/new.sql', '.github/workflows/check.yml', 'scripts/ci/passed-before.sh']) {
    const r = repo(t), first = r.commit(start), was = existsSync(r.at(file)) ? readFileSync(r.at(file), 'utf8') : '';
    r.commit({ [file]: was + '\n# changed' });
    assert.equal(ask(r, [run(first)]), false, file);
  }
});

test('a result that failed, was left out, is old, or came from elsewhere never counts', t => {
  const r = repo(t), sha = r.commit(start);
  assert.equal(ask(r, [run(sha)]), true, 'this one would');
  for (const [why, more] of Object.entries({ failed: { conclusion: 'failure' }, cancelled: { conclusion: 'cancelled' }, 'still going': { conclusion: null }, 'the step was left out there': { step: 'skipped' },
    'the step failed there': { step: 'failure' }, 'eight days old': { created_at: ago(8) }, 'a copy of the repository': { head_repository: { full_name: 'them/app' } }, 'a pull request': { event: 'pull_request' }, 'by hand': { event: 'workflow_dispatch' } }))
    assert.equal(ask(r, [run(sha, more)]), false, why);
  assert.equal(ask(r, []), false, 'no run at all');
  assert.equal(ask(r, [run(sha)], { down: true }), false, 'GitHub does not answer');
  assert.equal(ask(r, [run(sha)], { event: 'workflow_dispatch' }), false, 'run by hand: always in full');
  assert.equal(ask(r, [run(sha)], { files: [] }), false, 'nobody said what it reads');
});

test('a run that left the step out does not vouch for the next; the one where it ran does', t => {
  const r = repo(t), first = r.commit(start), second = r.commit({ 'js/a.js': '2' }); r.commit({ 'js/a.js': '3' });
  assert.equal(ask(r, [run(second, { id: 8, step: 'skipped' })]), false);
  assert.equal(ask(r, [run(second, { id: 8, step: 'skipped' }), run(first)]), true);
});

test('the staging tests are left out only when the whole push is wording', t => {
  const says = (r, from, to = 'HEAD') => execFileSync('scripts/ci/wording-only.sh', [from, to], { cwd: r.dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  const r = repo(t), was = r.commit({ 'js/a.js': '1', 'supabase/a.sql': '1' });
  const words = r.commit({ 'js/a.js': 'two' }, 'Words [text only]');
  assert.equal(says(r, was), 'yes');
  r.commit({ 'docs/a.md': 'x' }, 'Notes');
  assert.equal(says(r, was), 'yes', 'with documents');
  r.commit({ 'js/a.js': 'three' }, 'A fix'); const fixed = r.commit({ 'js/a.js': 'four' }, 'Words [text only]');
  assert.equal(says(r, was), 'no', 'a fix hidden behind wording');
  assert.equal(says(r, words), 'no');
  for (const f of ['supabase/a.sql', 'functions/a.js', 'e2e/a.ts', 'scripts/a.mjs', '.github/workflows/a.yml', 'sw.js', '_headers']) {
    const from = r.git('rev-parse', 'HEAD'); r.commit({ [f]: f + from }, 'Words [text only]');
    assert.equal(says(r, from), 'no', f);
  }
  const now = r.git('rev-parse', 'HEAD');
  for (const [why, from] of Object.entries({ 'nothing new': now, 'a new branch': '0'.repeat(40), unknown: 'f'.repeat(40), missing: '' })) assert.equal(says(r, from), 'no', why);
  assert.equal(says(r, now, fixed), 'no', 'taken back');
});

// ----- the workflows themselves
const flows = Object.fromEntries(readdirSync(join(root, '.github/workflows')).map(f => [f, read('.github/workflows/' + f)]));
const reuse = Object.entries(flows).flatMap(([f, s]) => [...s.matchAll(/run: scripts\/ci\/passed-before\.sh (\S+) '([^']+)' (.+)/g)].map(([, flow, step, files]) => ({ f, flow, step, files: files.trim().split(' ') })));

test('a result is only looked up for a step of the same workflow, and never for one that looks at a real site or database', () => {
  assert.equal(reuse.length, 6);
  for (const { f, flow, step } of reuse) { assert.equal(flow, f); assert.ok(flows[f].includes(`- name: ${step}\n`), `${f}: ${step}`); assert.doesNotMatch(flows[f], /secrets\./, f); }
  for (const f of ['staging-e2e.yml', 'production-checks.yml', 'backup.yml', 'security-scan.yml']) assert.doesNotMatch(flows[f], /passed-before/, f);
});

test('what a check is said to read is all it reads', () => {
  const files = f => reuse.find(r => r.f === f).files;
  const demo = read('e2e/scripts/demo-site.mjs').match(/for \(const f of \[([^\]]+)\]/)[1].match(/[\w.]+/g);
  assert.ok(demo.length > 5);
  const outside = readdirSync(join(root, 'e2e/visual')).filter(f => f.endsWith('.ts')).flatMap(f => [...read('e2e/visual/' + f).matchAll(/from '\.\.\/\.\.\/([^']+)'/g)].map(m => m[1]));
  assert.ok(outside.length);
  assert.deepEqual([...demo, ...outside, 'e2e'].filter(f => !files('visual-checks.yml').includes(f)), []);
  assert.doesNotMatch(read('tests/make-xlsx.mjs'), /from '\./);
  const scripts = readdirSync(join(root, 'scripts/backup')).filter(f => f.endsWith('.sh')).flatMap(f => [...read('scripts/backup/' + f).matchAll(/\$here"?\/\.\.\/\.\.\/([\w./-]+?)\/?(?:\*|")/g)].map(m => m[1]));
  assert.ok(scripts.length);
  assert.deepEqual(scripts.filter(f => !files('backup-test.yml').includes(f)), []);
  assert.deepEqual(files('database-security.yml'), ['supabase']);
  assert.match(read('supabase/tests/run-rls.sh'), /^cd "\$\(dirname "\$0"\)\/\.\."$/m);                      // and it never leaves that folder
  assert.doesNotMatch(read('supabase/tests/run-rls.sh').replace(/^cd .*$/m, ''), /\.\.\//);
});

test('Database security always runs: no path, wording or condition can leave the required check out', () => {
  const s = flows['database-security.yml'];
  assert.doesNotMatch(s.slice(s.indexOf('\non:'), s.indexOf('\njobs:')), /paths|branches-ignore/);
  assert.match(s, /branches: \[dev, staging, main\]/);
  assert.doesNotMatch(s, /continue-on-error|^    if:/m);
  assert.match(s, /^    name: Database security/m);
});

// Every job of every workflow, as text: from its name to the next one.
const jobs = Object.entries(flows).flatMap(([f, s]) => s.slice(s.indexOf('\njobs:\n') + 7).split(/^(?=  [\w-]+:\n)/m).filter(x => /^  [\w-]+:/.test(x)).map(x => ({ f, name: x.match(/^  ([\w-]+):/)[1], s: x.replace(/^\s*#.*$/gm, '') })));

test('no workflow of ours can write to the repository but the one job that saves new pictures, and none deploys', () => {
  assert.deepEqual(jobs.filter(j => /\b\w+: write\b/.test(j.s)).map(j => `${j.f} ${j.name}: ${j.s.match(/\w+: write/g)}`).sort(), ['backup.yml production: actions: write', 'visual-checks.yml save: contents: write']);
  const save = jobs.find(j => j.name === 'save').s; assert.match(save, /if: github\.event_name == 'workflow_dispatch' && inputs\.update && github\.ref_name != 'main'/); assert.doesNotMatch(save, /npm|npx|node |secrets\./, 'the job that may write runs none of the code it was given');
  for (const [f, s] of Object.entries(flows)) {
    assert.match(s, /^permissions:\n  contents: read\n(  [\w-]+: read\b.*\n)*\n/m, `${f}: says what its token may do, and that is reading`);
    assert.doesNotMatch(s, /wrangler|supabase (db push|functions deploy)|CLOUDFLARE_API|SERVICE_ROLE/i, f);
    if (f !== 'release-guard.yml') assert.doesNotMatch(s, /pull_request_target|workflow_run/, f);      // that one: tests/release.test.mjs
  }
});

test("other people's code comes by its exact contents, with the version beside it, and the same everywhere", () => {
  const uses = Object.entries(flows).flatMap(([f, s]) => [...s.matchAll(/\buses: (.+)/g)].map(m => [f, m[1]])), by = new Map(); assert.ok(uses.length > 20);
  for (const [f, u] of uses) { const m = u.match(/^([\w./-]+)@([0-9a-f]{40}) +# (v\d+\.\d+\.\d+)\b/); assert.ok(m, `${f}: ${u}`); by.set(m[1], new Set([...(by.get(m[1]) || []), `${m[2]} ${m[3]}`])); }
  for (const [name, set] of by) assert.equal(set.size, 1, `${name}: ${[...set].join(', ')}`);
  assert.deepEqual([...by.keys()].sort(), ['actions/checkout', 'actions/setup-node', 'actions/upload-artifact', 'gitleaks/gitleaks-action'], 'another one is looked at first');
});

test('a job with a key never runs for a pull request, and a job for a pull request has none', () => {
  for (const j of jobs) { const on = flows[j.f].slice(flows[j.f].indexOf('\non:'), flows[j.f].indexOf('\njobs:')); if (/^  pull_request/m.test(on)) assert.doesNotMatch(j.s.replaceAll('secrets.GITHUB_TOKEN', ''), /secrets\.|environment:/, `${j.f} ${j.name}`); }
  assert.deepEqual([...new Set(jobs.filter(j => /secrets\.(?!GITHUB_TOKEN)/.test(j.s)).map(j => j.f))].sort(), ['backup.yml', 'staging-e2e.yml']);
});

test('the pictures are drawn in parts that together are all of them, and "visual" is green only when every part is', () => {
  const s = flows['visual-checks.yml'], draw = jobs.find(j => j.f === 'visual-checks.yml' && j.name === 'draw').s, gate = jobs.find(j => j.f === 'visual-checks.yml' && j.name === 'visual').s;
  const parts = draw.match(/part: \[([\d, ]+)\]/)[1].split(',').map(Number), of = +draw.match(/--shard=\$\{\{ matrix\.part \}\}\/(\d+)/)[1]; assert.deepEqual(parts, Array.from({ length: of }, (_, i) => i + 1));
  assert.match(gate, /needs: draw\n    if: always\(\)/); assert.match(gate, /run: test '\$\{\{ needs\.draw\.result \}\}' = success/); assert.doesNotMatch(s, /continue-on-error/);
});

test('the local journeys have no key, name no hosted service, and count as not passed when they could not run', () => {
  const s = flows['local-journeys.yml'].replace(/^\s*#.*$/gm, ''); assert.doesNotMatch(s, /secrets\.|STAGING_URL|SITE_URL|squareump|supabase\.co|continue-on-error|\|\| true/);
  for (const f of ['journeys.mjs', 'budget.mjs', 'fit.mjs', 'stack.mjs']) assert.doesNotMatch(read('e2e/local/' + f).replace(/^\s*\/\/.*$/gm, ''), /staging\.squareump|supabase\.co\b|pages\.dev/, f);
  assert.match(read('e2e/local/journeys.mjs'), /NOT RUN: [\s\S]*code = 2/); assert.match(flows['local-journeys.yml'].slice(flows['local-journeys.yml'].indexOf('\n  fit:')), /fetch-depth: 0[\s\S]*set -o pipefail/); assert.doesNotMatch(flows['local-journeys.yml'].slice(flows['local-journeys.yml'].indexOf('\n  fit:')), /passed-before/, 'main moves on by itself');
});

test('the no-signal tests run on a build of their own, so the local journeys have them in every engine, and a release asks for those', () => {
  const config = read('e2e/playwright.config.ts'), journeys = read('e2e/local/journeys.mjs'), spec = read('e2e/tests/browsers/offline.spec.ts'), flow = flows['local-journeys.yml'];
  assert.match(config, /const OWN_SITE = \/browsers\\\/offline\\\.spec\\\.ts\/;/); assert.match(config, /name: 'own site', \.\.\.one, testMatch: OWN_SITE/); assert.match(spec, /new OwnSite\(/); assert.doesNotMatch(spec, /fixtures\/test|AppShell|storageState|STAGING/, 'nothing of staging in it');
  const lists = journeys.match(/const PROJECTS = other \? (\[.*?\]) : (\[.*?\]);/); for (const l of lists.slice(1)) assert.ok(l.includes("'own site'"), l);
  assert.match(flow, /browser: \[chromium, firefox, webkit\]/); for (const b of ['chromium', 'firefox', 'webkit']) assert.ok(read('scripts/release/evidence.mjs').includes(`'Journeys in ${b}'`), b);
  assert.doesNotMatch(flows['staging-e2e.yml'], /own site/);
});
