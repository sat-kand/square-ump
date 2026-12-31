// What GitHub says about one exact commit: its checks, and the owner's approval of it. Reads only, through gh.
import { execFileSync } from 'node:child_process';
import { gitIn, isCommit } from './changes.mjs';

export const REPO = 'sat-kand/square-ump', OWNER = 'sat-kand', TRUSTED = 'sat-kand/square-ump-trusted-tests';
const gh = (...a) => JSON.parse(execFileSync('gh', ['api', ...a], { encoding: 'utf8', maxBuffer: 1 << 26 }));
const DOCS = ['.', ':(exclude)*.md'];
/** Which checks a release needs. reads: when only other files changed since, a result for that earlier commit still counts. */
export function needed(a) {
  const touched = re => a.files.some(f => re.test(f.path)), code = a.files.some(f => !/\.md$/.test(f.path));
  return [['Database security', ['.']], ['secrets', ['.']], ['libraries', ['vendor', 'js/vendor-supabase.js', 'js/vendor-qr.js']],
    ...(code ? [['visual', DOCS], ['Staging from the outside', DOCS], ['e2e', DOCS], ['Staging in chromium', DOCS], ['Staging in firefox', DOCS], ['Staging in webkit', DOCS]] : []),
    ...(touched(/^(scripts\/backup|supabase\/(migrations|after-restore))/) ? [['test', ['scripts/backup', 'supabase/migrations', 'supabase/after-restore.sql'], 'Backup test']] : [])].map(([name, reads, shown]) => ({ name, reads, shown: shown || name }));
}
const newest = (runs, name) => runs.filter(r => r.name === name && r.app === 'github-actions').sort((x, y) => (x.at < y.at ? 1 : -1));
/** ask(commit) gives that commit's check runs: { name, app, status, conclusion, at, url, reused }. */
export function results(dir, a, ask) {
  // The agreed exception: wording alone leaves the tests of the site out (docs/RELEASE-GOVERNANCE.md, section 3).
  const wording = c => { try { return execFileSync('scripts/ci/wording-only.sh', [c, a.head], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'yes'; } catch { return false; } };
  const git = gitIn(dir), past = git('rev-list', '--first-parent', '-n', '15', a.head).trim().split('\n'), seen = {}, runs = c => (seen[c] ||= ask(c));
  return needed(a).map(n => {
    for (const c of past) {
      if (c !== a.head) try { git('diff', '--quiet', c, a.head, '--', ...n.reads); } catch { if (n.reads !== DOCS || !wording(c)) break; }
      const r = newest(runs(c), n.name); if (!r.length) continue;
      const last = r[0], failed = r.filter(x => x.status === 'completed' && !['success', 'skipped', 'neutral', 'cancelled'].includes(x.conclusion)).length;
      const state = last.status !== 'completed' ? 'still running' : last.conclusion === 'success' ? 'passed' : last.conclusion === 'skipped' ? 'left out' : 'failed';
      if (state === 'left out') continue;
      return { ...n, state, url: last.url, minutes: last.minutes, on: c, reused: c !== a.head || last.reused, before: state === 'passed' ? failed : 0 };
    }
    return { ...n, state: 'not run' };
  });
}
export const fromGitHub = commit => {
  const list = gh(`repos/${REPO}/commits/${commit}/check-runs?per_page=100`).check_runs;
  return list.map(r => ({ name: r.name, app: r.app.slug, status: r.status, conclusion: r.conclusion, at: r.started_at, url: r.html_url, minutes: r.completed_at ? Math.max(1, Math.ceil((new Date(r.completed_at) - new Date(r.started_at)) / 6e4)) : 0 }));
};

// ----- the Release guard and Trusted tests: missing is never the same as fine
const TRUSTED_FOR = ['Tests', 'Workflows', 'Permissions', 'Migrations and their record'];
/** What in this release makes Trusted tests necessary (docs/RELEASE-RUNBOOK.md, section 1, step 3). Empty: nothing does. */
export const trustedNeeded = a => TRUSTED_FOR.filter(n => a.areas[n]);
export const guardRuns = commit => gh(`repos/${REPO}/actions/workflows/release-guard.yml/runs?head_sha=${commit}&per_page=100`).workflow_runs;
export const trustedRuns = () => gh(`repos/${TRUSTED}/actions/runs?per_page=100`).workflow_runs;
const latest = runs => [...runs].sort((x, y) => (x.created_at < y.created_at ? 1 : -1))[0], ended = r => (r.status === 'completed' ? r.conclusion : 'still running');
/** What is missing before this commit may go into main. guard, trusted: GitHub's list of runs, or null when it did not say.
 *  since: when main came to where it is. An older run compared with an older main. */
export function evidence(a, { guard, trusted, since }) {
  const out = [], lines = [], why = trustedNeeded(a);
  // Until this is on main, main's older copy starts as well, the way GitHub refuses. It counts only when there is no other.
  const own = (guard || []).filter(r => r.head_sha === a.head && r.path === '.github/workflows/release-guard.yml'), started = own.filter(r => r.event === 'pull_request'), g = latest(started.length ? started : own);
  if (!guard) out.push('Release guard: GitHub did not say whether it ran');
  else if (!g) out.push('Release guard: it did not run for this commit');
  else if (g.status !== 'completed' || g.conclusion !== 'success') out.push(`Release guard: ${ended(g)}${g.conclusion === 'startup_failure' ? ', so it never started and looked at nothing' : ''}, ${g.html_url}`);
  else lines.push(`Release guard: passed, ${g.html_url}`);
  for (const s of a.stop) out.push(`Release guard, looked at again: ${s}`);
  if (!why.length) lines.push('Trusted tests: not needed, as no test, workflow, permission or migration changed');
  else {
    const need = `needed, as this changes: ${why.join(', ').toLowerCase()}`;
    const t = trusted && latest(trusted.filter(r => r.display_title === `Trusted tests of ${a.head}` && r.path === '.github/workflows/trusted-tests.yml' && r.event === 'workflow_dispatch' && r.head_branch === 'main' && [r.actor, r.triggering_actor].every(x => x && x.login === OWNER)));
    if (!trusted) out.push(`Trusted tests: ${need}. GitHub did not say whether they ran`);
    else if (!t) out.push(`Trusted tests: ${need}. The owner has not run them for this commit`);
    else if (t.status !== 'completed' || t.conclusion !== 'success') out.push(`Trusted tests: ${ended(t)}, ${t.html_url}`);
    else if (!since || !(new Date(t.created_at) > new Date(since))) out.push(`Trusted tests: they ran before main came to where it is now. Run them again, ${t.html_url}`);
    else lines.push(`Trusted tests: ran and did not say NO, ${t.html_url}. If it says LOOK, each line there needs a reason`);
  }
  return { missing: out, there: lines };
}
const or = (f, x = null) => { try { return f(); } catch { return x; } };
export const mainSince = (dir, base) => gitIn(dir)('show', '-s', '--format=%cI', base).trim();
export const askEvidence = (dir, a) => evidence(a, { guard: or(() => guardRuns(a.head)), trusted: trustedNeeded(a).length ? or(trustedRuns) : [], since: mainSince(dir, a.base) });
export const evidenceText = (a, e) => [`## Release evidence: ${e.missing.length ? 'NO-GO' : 'all there'}`, '', `For commit \`${a.head}\` on main \`${a.base}\` and no other.`, '', ...e.missing.map(x => `- **${x.replace(/[\u0000-\u001f<>`*|[\]]/g, "'")}**`), ...e.there.map(x => `- ${x}`), '',
  ...(e.missing.length ? ['Do not approve or merge. When what is missing is there: "Re-run jobs" on this check, or a new review.'] : ['This is what machines can see. Approving stays the owner\'s.'])].join('\n') + '\n';

// The owner's words, as a comment of their own on the pull request, naming the commit. Nothing vaguer counts: not "looks good", not a thumbs-up.
export const ACCEPTED = c => `Accepted on staging: ${c}`, FINAL = (v, c) => `Yes, this cannot be undone: ${v} in ${c}`;

/** Why the owner's approval does not hold for exactly this commit on exactly this main. Empty: it does.
 *  kind: standard, significant or sensitive; final: the numbers of the migrations that cannot be undone. */
export function approvalProblems({ pr, reviews, comments = [], main, commit, kind = 'sensitive', final = [] }) {
  const out = [], mine = reviews.filter(r => r.user === OWNER && r.state !== 'COMMENTED').at(-1), said = w => comments.some(c => c.user === OWNER && !c.edited && c.text.split('\n').some(l => l.trim() === w));
  if (!isCommit(commit)) return ['No commit was named in full'];
  if (pr.state !== 'open') out.push(`The pull request is ${pr.state}`);
  if (pr.draft) out.push('The pull request is a draft');
  if (pr.base !== 'main') out.push(`It goes into ${pr.base}, not main`);
  if (pr.head !== commit) out.push(`The pull request is at ${pr.head.slice(0, 7)}, not at ${commit.slice(0, 7)}: something was added. Everything has to be looked at again`);
  if (!pr.contains) out.push(`main is at ${main.slice(0, 7)}, which this release does not contain: it is not what was tested`);
  if (!mine) out.push(`${OWNER} has not approved it`);
  else if (mine.state !== 'APPROVED') out.push(`${OWNER}'s last word is ${mine.state.toLowerCase().replaceAll('_', ' ')}, not an approval`);
  else if (mine.commit !== commit) out.push(`${OWNER} approved ${mine.commit.slice(0, 7)}, not ${commit.slice(0, 7)}`);
  if (pr.author === OWNER) out.push('It was opened with the owner\'s own account, so it shows no approval by a second person (only the emergency path does this)');
  if (kind !== 'standard' && !said(ACCEPTED(commit))) out.push(`A ${kind} release needs the owner's own acceptance on staging, as a comment that says exactly: ${ACCEPTED(commit)}`);
  for (const v of final) if (!said(FINAL(v, commit))) out.push(`${v} cannot be undone and needs a yes of its own, as a comment that says exactly: ${FINAL(v, commit)}`);
  return out;
}
const review = r => ({ user: r.user.login, state: r.state, commit: r.commit_id, at: r.submitted_at });
export function readApproval(n, commit) {
  const p = gh(`repos/${REPO}/pulls/${n}`), main = gh(`repos/${REPO}/git/ref/heads/main`).object.sha, way = gh(`repos/${REPO}/compare/${main}...${p.head.sha}`);
  return { pr: { state: p.state, draft: p.draft, base: p.base.ref, head: p.head.sha, author: p.user.login, contains: way.behind_by === 0, merged: p.merged_at, by: p.merged_by && p.merged_by.login, sha: p.merge_commit_sha, on: p.base.sha }, main, commit,
    reviews: gh(`repos/${REPO}/pulls/${n}/reviews?per_page=100`).map(review), comments: gh(`repos/${REPO}/issues/${n}/comments?per_page=100`).map(c => ({ user: c.user.login, text: c.body, at: c.created_at, edited: c.updated_at !== c.created_at })) };
}
/** The record of a release that was merged: who said yes to what, when, and what the checks of production said. */
export function record(data, checks, text, today, found = null) {
  const { pr, reviews, comments } = data; if (!pr.merged) throw new Error('It has not been merged');
  const yes = reviews.filter(r => r.user === OWNER && r.state === 'APPROVED').at(-1), own = comments.filter(c => c.user === OWNER && /^(Accepted on staging|Yes, this cannot be undone): /m.test(c.text)), live = checks.filter(c => c.name === 'outside').at(-1);
  return `${text.trim()}\n\n# What happened\n| | |\n|---|---|\n| Merged | ${pr.merged}, by ${pr.by}, as \`${pr.sha}\` |\n| Approved | ${yes ? `${yes.at}, by ${yes.user}, for \`${yes.commit}\`${yes.commit === pr.head ? '' : ' **(not the commit that was merged)**'}` : '**no approval on GitHub**: an emergency, see the private record'} |\n${own.map(c => `| In the owner's words | ${c.at}: ${c.text.replace(/\s+/g, ' ').replaceAll('|', '/').slice(0, 200)} |\n`).join('')}${found ? [...found.missing.map(x => `**missing**: ${x}`), ...found.there].map(x => `| Evidence | ${x.replaceAll('|', '/')} |\n`).join('') : ''}| Production checks | ${live ? `${live.conclusion || live.status}, ${live.url}` : 'not found'} |\n| Tried by hand on production | TO FILL IN: by the owner, when, what |\n| Went back, or an emergency | TO FILL IN: no, or what was done and when |\n\nWritten ${today}.\n`;
}
