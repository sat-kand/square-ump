// Preparing a release for the owner. Nothing here pushes, merges, deploys or changes a setting (docs/RELEASE-RUNBOOK.md).
//   npm run release:summary                 the summary of what is checked out, against main on GitHub
//   npm run release:candidate               makes the branch release/<date> here, if all is in order, and prints what is next
//   npm run release:approved -- <pull request> <commit>       does the owner's approval hold for exactly this commit?
//   npm run release:record -- <pull request>                 after the merge: writes docs/releases/<date>-<commit>.md
//       --trusted <link> --look "<why each line is fine>"     what the owner said about Trusted tests, when this account cannot read them
//   node scripts/release/release.mjs guard <base> <head>      what the Release guard prints
//   node scripts/release/release.mjs evidence <base> <head> --pull <number>   is everything there? --wait: a guard still running
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { analyse, gitIn, isCommit, sha256 } from './changes.mjs';
import { approvalProblems, askEvidence, backupRuns, evidenceText, finals, fromGitHub, guardRuns, mainSince, order, readApproval, record, results } from './evidence.mjs';
import { decide, guard, noteProblems, notes, summary } from './sheet.mjs';

const [what, ...args] = process.argv.slice(2), dir = process.cwd(), git = gitIn(dir), flag = n => { const i = args.indexOf(n); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
const mainNow = () => { const c = git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0]; if (!isCommit(c)) throw new Error('GitHub did not say where main is'); try { git('cat-file', '-e', c + '^{commit}'); } catch { git('fetch', '-q', 'origin', c); } return c; };
// Is anything to be done on production by hand before the merge?
const byHand = a => { const hand = notes(git('show', `${a.head}:docs/releases/next.md`)).got['Settings to change by hand']; return a.migrations.added.some(m => !m.onProduction) || a.functions.some(f => !f.gone) || a.settings.added.length > 0 || !!(hand && !/^none\b/i.test(hand)); };
const quiet = f => { try { return f(); } catch { return null; } };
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
  const pull = flag('--pull'), i = args.indexOf('--wait'), a = analyse(dir, ...args.filter(x => x !== '--wait'));
  // The guard starts at the same moment: give it a few minutes. One that never started shows at once, or not at all.
  for (let n = 0; i >= 0 && n < 24; n++) { let runs; try { runs = guardRuns(a.head); } catch { runs = []; } if (runs.length && runs.every(r => r.status === 'completed')) break; await new Promise(r => setTimeout(r, +(process.env.EVIDENCE_PAUSE || 10000))); }
  const e = askEvidence(dir, a, { data: pull ? quiet(() => readApproval(pull, a.head)) : null, byHand: byHand(a) }), text = evidenceText(a, e); process.stdout.write(text); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  if (e.missing.length + e.unread.length) process.exitCode = 1;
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
  const a = isCommit(args[1]) ? analyse(dir, got.main, args[1]) : null, e = a ? askEvidence(dir, a, { data: got, byHand: byHand(a) }) : { missing: [], unread: [] };
  const bad = [...new Set([...approvalProblems({ ...got, ...(a ? { kind: a.kind, final: finals(a), since: mainSince(dir, a.base) } : {}) }), ...e.missing])], list = x => x.map(y => '- ' + y).join('\n');
  console.log(bad.length ? `NO-GO. NOT APPROVED as it stands:\n${list(bad)}` : e.unread.length ? 'NO-GO from this account: nothing is known to be missing, but not everything could be read.' : `Approved by the owner: exactly ${args[1]}, and main has not moved.`);
  if (e.unread.length) console.log(`\nCould not be read from here. That is neither a yes nor a no: see "Release evidence" on the pull request, or ask with the owner's own account.\n${list(e.unread)}`);
  if (bad.length + e.unread.length) process.exitCode = 1;
} else if (what === 'record') {
  const given = { 'Trusted tests': flag('--trusted'), 'Why each line under LOOK is fine': flag('--look') }, got = readApproval(args[0]), main = gitIn(dir); main('fetch', '-q', 'origin', 'main', got.pr.head); const on = main('rev-parse', `${got.pr.sha}^1`).trim(), a = analyse(dir, on, got.pr.head), n = notes(git('show', `${got.pr.head}:docs/releases/next.md`));
  const log = quiet(() => JSON.parse(readFileSync('supabase/environments/production.json', 'utf8')).log), found = askEvidence(dir, a, { data: got, byHand: byHand(a), now: got.pr.merged });
  found.there.push(order({ a, data: got, log, backups: a.kind === 'sensitive' ? quiet(backupRuns) : [] }));
  const file = `docs/releases/${got.pr.merged.slice(0, 10)}-${got.pr.sha.slice(0, 7)}.md`; writeFileSync(file, record(got, fromGitHub(got.pr.sha), summary(a, n, results(dir, a, fromGitHub), { fingerprint: '', today: today() }), today(), found, given)); console.log(`Written to ${file}. Fill in the two lines at the end`);
} else { console.error('release.mjs summary | candidate | approved <pull request> <commit> | record <pull request> | guard <base> <head> | evidence <base> <head>'); process.exitCode = 2; }
