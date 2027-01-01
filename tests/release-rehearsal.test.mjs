// A whole release in throwaway repositories, with the real commands: candidate, summary, approval, a late commit, the merge, a
// deployment that does not arrive, going back, the record. GitHub is a stand-in that answers from a list; nothing real is reached.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { needed } from '../scripts/release/evidence.mjs';
import { PARTS } from '../scripts/release/sheet.mjs';
import { problems as siteProblems } from '../scripts/release/verify-site.mjs';
import { FILES, GIT, READ, folder, migration, repo, sha256, swap } from './release-kit.mjs';

const R = 'repos/sat-kand/square-ump', at = p => fileURLToPath(new URL('../' + p, import.meta.url)), notes = `# A made-up release\n${PARTS.map(([p]) => `\n## ${p}\nNone.\n`).join('')}`;
/** gh, answering from { path: JSON }. With --jq it answers as gh does. */
function gh(t, says) {
  const dir = folder(t, 'gh-'), file = join(dir, 'says.json'), set = more => { Object.assign(says, more); writeFileSync(file, JSON.stringify(says)); }; set({});
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node
    const a = process.argv.slice(2), says = JSON.parse(require('fs').readFileSync(${JSON.stringify(file)})), path = Object.keys(says).filter(k => a[1].startsWith(k)).sort((x, y) => y.length - x.length)[0], q = a.indexOf('--jq');
    if (a[0] !== 'api' || path === undefined || a.some(x => /^-(X|f|F)|--method|--field/.test(x))) process.exit(1);
    const s = JSON.stringify(says[path]); if (q < 0) console.log(s); else process.stdout.write(require('child_process').execFileSync('jq', ['-r', a[q + 1]], { input: s }));`);
  chmodSync(join(dir, 'gh'), 0o755); return { dir, set };
}
const checks = (names, more = {}) => ({ check_runs: names.map(name => ({ name, app: { slug: 'github-actions' }, status: 'completed', conclusion: 'success', started_at: '2026-12-29T01:00:00Z', completed_at: '2026-12-29T01:02:00Z', html_url: 'https://x/1', ...more })) });


test('[SR-33] a release from staging to production, with everything that should stop it on the way', async t => {
  const r = repo(t, { ...FILES, ...READ }), origin = folder(t, 'origin-'); r.git('clone', '-q', '--bare', r.dir, origin); r.git('remote', 'add', 'origin', origin);
  const hub = gh(t, { [`${R}/commits/`]: { check_runs: [] } }), run = (...a) => { if (a[0] === 'evidence') a.push('--pull', '21'); const p = spawnSync('node', [at('scripts/release/release.mjs'), ...a], { cwd: r.dir, encoding: 'utf8', env: { ...process.env, ...GIT, PATH: `${hub.dir}:${process.env.PATH}` } }); return { ok: p.status === 0, out: p.stdout + p.stderr }; };
  r.git('switch', '-qc', 'staging');
  let head = r.commit({ ...migration('0002', 'drop table public.a;'), 'js/a.js': FILES['js/a.js'] + '// new\n' }); r.git('push', '-q', 'origin', 'staging');
  const names = needed({ files: [{ path: 'js/a.js' }, { path: 'supabase/migrations/x' }] }).map(n => n.name), branches = () => r.git('branch', '--list', 'release/*');

  // Not ready: no checks, nothing written. No branch is made.
  hub.set({ [`${R}/commits/${head}/check-runs`]: { check_runs: [] } });
  let said = run('candidate'); assert.equal(said.ok, false); assert.match(said.out, /NO-GO[\s\S]*e2e: not run/); assert.match(said.out, /does not say: Way back/); assert.equal(branches(), '');
  head = r.commit({ 'docs/releases/next.md': notes }); hub.set({ [`${R}/commits/${head}/check-runs`]: checks(names) });
  assert.match(run('candidate').out, /A release is what staging runs/, 'not on staging yet'); r.git('push', '-q', 'origin', 'staging');
  said = run('candidate'); assert.ok(said.ok, said.out); assert.match(said.out, /CONDITIONAL GO\. release\/\d{4}-\d\d-\d\d is at /); assert.equal(r.git('rev-parse', branches().trim()), head);
  const sheet = readFileSync(join(r.dir, 'release-summary.md'), 'utf8'); assert.ok(sheet.includes(head) && /0002_new\.sql \| \*\*not yet\*\* \| \*\*cannot be undone\*\*/.test(sheet));
  assert.doesNotMatch(r.git('ls-remote', 'origin'), /release\//, 'nothing was pushed');

  // The owner looks.
  const pull = (h, more = {}) => ({ state: 'open', draft: false, base: { ref: 'main', sha: r.base }, head: { sha: h }, user: { login: 'oxleytech-dev' }, merged_at: null, merged_by: null, merge_commit_sha: null, ...more });
  const noon = new Date(Date.now() + 864e5).setUTCHours(1, 0, 0, 0), ahead = m => new Date(noon + m * 6e4).toISOString(), who = (login, when = ahead(1)) => ({ user: { login }, created_at: when, updated_at: when }), review = (c, state = 'APPROVED') => ({ user: { login: 'sat-kand' }, state, commit_id: c, submitted_at: ahead(2) });
  hub.set({ [`${R}/pulls/21`]: pull(head), [`${R}/git/ref/heads/main`]: { object: { sha: r.base } }, [`${R}/compare/`]: { behind_by: 0 }, [`${R}/pulls/21/reviews`]: [review(head)], [`${R}/issues/21/comments`]: [{ ...who('sat-kand'), body: 'Great work, happy with it' }] });
  said = run('approved', '21', head); assert.equal(said.ok, false); assert.match(said.out, /acceptance on staging/); assert.match(said.out, /0002 cannot be undone/);
  const words = [{ ...who('sat-kand'), body: `Accepted on staging: ${head}` }, { ...who('sat-kand'), body: `Yes, this cannot be undone: 0002 in ${head}` }];
  hub.set({ [`${R}/issues/21/comments`]: words });

  // Everything the owner had to say is said. What the machines had to say is not there yet: the guard never started, nobody ran Trusted tests.
  const G = `${R}/actions/workflows/release-guard.yml/runs`, TT = 'repos/sat-kand/square-ump-trusted-tests/actions/runs', by = { login: 'sat-kand' }, day = '2099-01-01T00:00:00Z';
  const guard = conclusion => ({ workflow_runs: [{ head_sha: head, path: '.github/workflows/release-guard.yml', status: 'completed', conclusion, created_at: day, html_url: 'https://x/g' }] }), trusted = (c, conclusion = 'success') => ({ workflow_runs: [{ display_title: `Trusted tests of ${c}`, path: '.github/workflows/trusted-tests.yml', event: 'workflow_dispatch', head_branch: 'main', actor: by, triggering_actor: by, status: 'completed', conclusion, created_at: day, html_url: 'https://x/t' }] });
  const both = () => [run('approved', '21', head), run('evidence', r.base, head)], refused = re => { for (const x of both()) { assert.equal(x.ok, false); assert.match(x.out, /NO-GO/); assert.match(x.out, re); } };
  refused(/did not say whether it ran/); hub.set({ [G]: guard('startup_failure'), [TT]: { workflow_runs: [] } }); refused(/never started[\s\S]*has not run them for this commit/);
  hub.set({ [G]: guard('success') }); refused(/has not run them/); hub.set({ [TT]: trusted(r.base) }); refused(/has not run them/); hub.set({ [TT]: trusted(head, 'failure') }); refused(/Trusted tests: failure/);
  hub.set({ [TT]: trusted(head) });

  // It cannot be undone, so it is a sensitive release: a rehearsed recovery, then a backup of production after the approval, then the start, and only then production.
  const B = `${R}/actions/workflows/backup.yml/runs`, BT = `${R}/actions/workflows/backup-test.yml/runs`, job = (id, name, step, from, to, conclusion = 'success') => ({ [`${R}/actions/runs/${id}/jobs`]: { jobs: [{ name, status: 'completed', conclusion, started_at: from, completed_at: to, steps: [{ name: step, conclusion }] }] } });
  const flow = (id, path, sha, event = 'workflow_dispatch') => ({ workflow_runs: [{ id, path: `.github/workflows/${path}`, head_sha: sha, head_branch: 'main', event, html_url: `https://x/${id}` }] }), stored = (id, from, to, conclusion) => ({ [B]: flow(id, 'backup.yml', r.base), ...job(id, 'production', 'Back up, check and store', from, to, conclusion) });
  hub.set({ [B]: { workflow_runs: [] }, [BT]: { workflow_runs: [] } }); refused(/has not been rehearsed[\s\S]*none was made/);
  hub.set({ [BT]: flow(70, 'backup-test.yml', r.base, 'push'), ...job(70, 'test', 'Back up, lose data and get it back', 'x', 'x') }); refused(/has not been rehearsed/);      // with main's migrations, not with these
  hub.set({ [BT]: flow(71, 'backup-test.yml', head, 'push'), ...job(71, 'test', 'Back up, lose data and get it back', 'x', 'x') }); for (const x of both()) assert.doesNotMatch(x.out, /rehearsed with/);
  hub.set(stored(80, ahead(3), ahead(4), 'failure')); hub.set({ [`${R}/issues/21/comments`]: [...words, { ...who('sat-kand', ahead(5)), body: `Starting on production: ${head}` }] }); refused(/did not finish \(failure\)/);
  hub.set(stored(81, ahead(6), ahead(7))); refused(/none was made/);                                   // made after the start: it holds the change already
  hub.set(stored(82, ahead(3), ahead(4)));
  for (const x of both()) assert.ok(x.ok, x.out); assert.match(run('evidence', r.base, head).out, /all there[\s\S]*A later backup is not needed/);

  // A commit after the approval, and main moving on: void.
  const late = r.commit({ 'js/a.js': '// slipped in\n' }); r.git('push', '-q', 'origin', 'staging'); hub.set({ [`${R}/pulls/21`]: pull(late) });
  assert.match(run('approved', '21', head).out, /something was added/); assert.match(run('approved', '21', late).out, /approved .*, not /);
  hub.set({ [`${R}/pulls/21`]: pull(head), [`${R}/compare/`]: { behind_by: 1 } }); assert.match(run('approved', '21', head).out, /not what was tested/);

  // Merged by the owner. What production then shows is compared with main.
  r.git('switch', '-q', 'main'); r.git('merge', '-q', '--no-ff', '-m', 'Release', head); const merged = r.git('rev-parse', 'HEAD'); r.git('push', '-q', 'origin', 'main');
  assert.equal(r.git('rev-parse', 'HEAD^{tree}'), r.git('rev-parse', `${head}^{tree}`), 'what is merged is what was approved');
  const js = c => ({ '/js/a.js': Buffer.from(r.git('show', `${c}:js/a.js`)) }), built = c => async p => (p.startsWith('/version') ? { status: 200, body: Buffer.from(JSON.stringify({ sha: c })) } : { status: 200, body: p === '/sw.js' ? Buffer.from(JSON.stringify({ '/js/a.js': sha256(js(c)['/js/a.js']) })) : js(c)[p] });
  assert.deepEqual(await siteProblems(merged, js(merged), built(merged)), []);
  assert.match((await siteProblems(merged, js(merged), built(r.base))).join(), /The site runs/, 'the deployment did not arrive, or was rolled back');
  assert.deepEqual(await siteProblems(r.base, js(r.base), built(r.base)), [], 'after going back it is exactly the release before');

  // The record.
  hub.set({ [`${R}/pulls/21`]: pull(head, { state: 'closed', merged_at: '2026-12-29T04:00:00Z', merged_by: { login: 'sat-kand' }, merge_commit_sha: merged }), [`${R}/commits/${merged}/check-runs`]: checks(['outside']) });
  said = run('record', '21'); assert.ok(said.ok, said.out); const kept = readdirSync(join(r.dir, 'docs/releases')).find(f => f.startsWith('2026-12-29-')), text = readFileSync(join(r.dir, 'docs/releases', kept), 'utf8');
  for (const s of [merged, head, 'by sat-kand', 'Yes, this cannot be undone: 0002', 'Production checks | success', 'Evidence | Release guard: passed', 'Evidence | Trusted tests: ran', 'TO FILL IN']) assert.ok(text.includes(s), s);
});

test('[SR-34] the backup counts only when production\'s own job passed in the last 36 hours, and is switched on', t => {
  const flow = 'repos/us/app/actions/workflows/backup.yml', alive = says => spawnSync('bash', [at('scripts/release/backup-alive.sh')], { encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: 'us/app', PATH: `${gh(t, says).dir}:${process.env.PATH}` } });
  const job = (name, conclusion = 'success') => ({ jobs: [{ name, conclusion }] }), good = { [flow]: { state: 'active' }, [`${flow}/runs`]: { workflow_runs: [{ id: 7 }] }, 'repos/us/app/actions/runs/7/jobs': job('production') };
  assert.equal(alive(good).status, 0);
  for (const [why, more] of Object.entries({ off: { [flow]: { state: 'disabled_manually' } }, none: { [`${flow}/runs`]: { workflow_runs: [] } }, 'only staging was tried': { 'repos/us/app/actions/runs/7/jobs': job('staging') }, 'it was left out': { 'repos/us/app/actions/runs/7/jobs': job('production', 'skipped') } })) assert.equal(alive({ ...good, ...more }).status, 1, why);
  assert.equal(alive({}).status, 1, 'GitHub does not answer');
});

test('[SR-36] main\'s tests show what a loosened test hides, and the verdict is about the commit that was asked for', t => {
  const kit = p => at('scripts/release/trusted-tests/' + p), app = { ...FILES, 'lib.mjs': 'export const may = () => false;\n', 'tests/a.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { may } from '../lib.mjs';\ntest('a stranger is refused', () => assert.equal(may(), false));\n" }, r = repo(t, app);
  const go = (change, base = r.base) => { r.git('switch', '-qC', 'try', r.base); const c = r.commit(change), out = join(folder(t), 'out'), env = { ...process.env, ...GIT, REPO: `file://${r.dir}` }, a = spawnSync('bash', [kit('run.sh'), c, base, out], { env, encoding: 'utf8' }); assert.equal(a.status, 0, a.stderr); const say = asked => { const v = spawnSync('node', [kit('verdict.mjs'), out, asked], { encoding: 'utf8', env: { PATH: process.env.PATH } }); return { ok: v.status === 0, out: v.stdout }; }; return { c, out, say, ...say(c) }; };
  const fine = go({ 'js/a.js': '//\n' }); assert.ok(fine.ok); assert.match(fine.out, /Trusted tests: YES/); assert.equal(fine.say('d'.repeat(40)).ok, false, 'another commit');
  const T = 'tests/a.test.mjs', open = { 'lib.mjs': 'export const may = () => true;\n' };
  const hidden = go({ ...open, [T]: app[T].replace('false', 'true') }); assert.match(hidden.out, /Trusted tests: LOOK[\s\S]*no longer pass[\s\S]*a stranger is refused/, 'the rule and its test were loosened together');
  const gone = go({ ...open, [T]: null, 'tests/b.test.mjs': "import test from 'node:test';\ntest('x', () => {});\n" }); assert.match(gone.out, /LOOK[\s\S]*a stranger is refused/, 'its test was removed');
  const failed = go(open); assert.equal(failed.ok, false); assert.match(failed.out, /NO[\s\S]*Its own tests: 1 failed/);
  const db = go(swap('supabase/tests/run-rls.sh', 'passed', 'FAILED')); assert.equal(db.ok, false); assert.match(db.out, /own database tests did not pass/);
  r.git('switch', '-qC', 'later', r.base); const moved = r.commit({ 'docs/z.md': 'z' }); const behind = go({ 'js/a.js': '//2\n' }, moved); assert.match(behind.out, /does not contain main/);
  const leak = go({ [T]: app[T] + "test('sees no key', () => assert.deepEqual(Object.keys(process.env).filter(k => /TOKEN|SECRET|GITHUB|REPO/.test(k)), []));\n" }); assert.match(leak.out, /YES|LOOK/, leak.out);
  const flow = readFileSync(kit('trusted-tests.yml'), 'utf8').replace(/^\s*#.*$/gm, ''); assert.doesNotMatch(flow, /secrets\.|write|cache|environment/); assert.doesNotMatch(flow.replace(/env: \{.*|run-name.*/g, ''), /\$\{\{/, 'nothing typed in is pasted into a script');
  assert.ok(existsSync(join(fine.out ? kit('') : '', 'README.md')));
});
