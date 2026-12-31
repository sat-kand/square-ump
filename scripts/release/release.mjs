// Preparing a release for the owner. Nothing here pushes, merges, deploys or changes a setting (docs/RELEASE-RUNBOOK.md).
//   npm run release:summary                 the summary of what is checked out, against main on GitHub
//   npm run release:candidate               makes the branch release/<date> here, if all is in order, and prints what is next
//   npm run release:approved -- <pull request> <commit>       does the owner's approval hold for exactly this commit?
//   npm run release:record -- <pull request>                 after the merge: writes docs/releases/<date>-<commit>.md
//   node scripts/release/release.mjs guard <base> <head>      what the Release guard prints
//   node scripts/release/release.mjs evidence <base> <head>   did the guard run, and Trusted tests if needed? --wait: a guard still running
import { appendFileSync, writeFileSync } from 'node:fs';
import { analyse, gitIn, isCommit, sha256 } from './changes.mjs';
import { approvalProblems, askEvidence, evidenceText, fromGitHub, guardRuns, readApproval, record, results } from './evidence.mjs';
import { decide, guard, noteProblems, notes, summary } from './sheet.mjs';

const [what, ...args] = process.argv.slice(2), dir = process.cwd(), git = gitIn(dir), flag = n => { const i = args.indexOf(n); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
const mainNow = () => { const c = git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0]; if (!isCommit(c)) throw new Error('GitHub did not say where main is'); try { git('cat-file', '-e', c + '^{commit}'); } catch { git('fetch', '-q', 'origin', c); } return c; };
function sheet(head) {
  const a = analyse(dir, flag('--base') || mainNow(), head), n = notes(git('show', `${head}:docs/releases/next.md`));
  const checks = results(dir, a, fromGitHub), body = JSON.stringify([a.base, a.head, a.tree, n, checks.map(c => [c.name, c.state])]);
  return { a, n, checks, text: summary(a, n, checks, { fingerprint: sha256(body).slice(0, 16), today: today() }), d: decide(a, n, checks) };
}

if (what === 'guard') {
  const a = analyse(dir, args[0], args[1]), text = guard(a);
  process.stdout.write(text); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  if (a.stop.length) process.exitCode = 1;
} else if (what === 'evidence') {
  const i = args.indexOf('--wait'), a = analyse(dir, ...args.filter(x => x !== '--wait'));
  // The guard starts at the same moment: give it a few minutes. One that never started shows at once, or not at all.
  for (let n = 0; i >= 0 && n < 24; n++) { let runs; try { runs = guardRuns(a.head); } catch { runs = []; } if (runs.length && runs.every(r => r.status === 'completed')) break; await new Promise(r => setTimeout(r, +(process.env.EVIDENCE_PAUSE || 10000))); }
  const e = askEvidence(dir, a), text = evidenceText(a, e); process.stdout.write(text); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  if (e.missing.length) process.exitCode = 1;
} else if (what === 'summary') {
  const out = flag('--out'), { text } = sheet(git('rev-parse', args[0] || 'HEAD').trim());
  if (out) { writeFileSync(out, text); console.log(`Written to ${out}`); } else process.stdout.write(text);
} else if (what === 'candidate') {
  if (git('status', '--porcelain').trim()) throw new Error('Commit or put away what is changed here first');
  const head = git('rev-parse', 'HEAD').trim(), staging = git('ls-remote', 'origin', 'refs/heads/staging').split('\t')[0];
  if (head !== staging) throw new Error(`A release is what staging runs. Staging is at ${staging.slice(0, 7)}, and this is ${head.slice(0, 7)}`);
  const { d, text } = sheet(head), branch = `release/${today()}`;
  if (d.word === 'NO-GO') { console.log(`NO-GO, so no branch was made:\n${d.no.map(x => '- ' + x).join('\n')}`); process.exitCode = 1; }
  else { git('branch', branch, head); writeFileSync('release-summary.md', text); console.log(`${d.word}. ${branch} is at ${head}, here only.\nNext, with the machine account: git push origin ${branch}\n  gh pr create --base main --head ${branch} --title "Release ${today()}" --body-file release-summary.md`); }
} else if (what === 'approved') {
  const got = readApproval(args[0], args[1]); git('fetch', '-q', 'origin', got.main, got.pr.head);
  const a = isCommit(args[1]) ? analyse(dir, got.main, args[1]) : {}, bad = [...approvalProblems({ ...got, kind: a.kind, final: (a.migrations?.added || []).filter(m => m.final && !m.onProduction).map(m => m.v) }), ...(a.head ? askEvidence(dir, a).missing : [])];
  console.log(bad.length ? `NO-GO. NOT APPROVED as it stands:\n${bad.map(x => '- ' + x).join('\n')}` : `Approved by the owner: exactly ${args[1]}, and main has not moved.`); if (bad.length) process.exitCode = 1;
} else if (what === 'record') {
  const got = readApproval(args[0]), main = gitIn(dir); main('fetch', '-q', 'origin', 'main', got.pr.head); const on = main('rev-parse', `${got.pr.sha}^1`).trim(), a = analyse(dir, on, got.pr.head), n = notes(git('show', `${got.pr.head}:docs/releases/next.md`));
  const file = `docs/releases/${got.pr.merged.slice(0, 10)}-${got.pr.sha.slice(0, 7)}.md`; writeFileSync(file, record(got, fromGitHub(got.pr.sha), summary(a, n, results(dir, a, fromGitHub), { fingerprint: '', today: today() }), today(), askEvidence(dir, a))); console.log(`Written to ${file}. Fill in the two lines at the end`);
} else { console.error('release.mjs summary | candidate | approved <pull request> <commit> | record <pull request> | guard <base> <head> | evidence <base> <head>'); process.exitCode = 2; }
