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
    ...(code ? [['visual', DOCS], ['Staging from the outside', DOCS], ['e2e', DOCS], ['Staging in chromium', DOCS], ['Staging in firefox', DOCS], ['Staging in webkit', DOCS],
      ...['Journeys in chromium', 'Journeys in firefox', 'Journeys in webkit', 'What each page asks for', 'Old and new side by side'].map(n => [n, DOCS])] : []),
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
/** What is missing before this commit may go into main. missing: looked for, and not there or not right. unread: GitHub did not tell this account,
 *  which is neither a yes nor a no. Either keeps the gate shut. null, for any of the lists: it could not be read.
 *  since: when main came to where it is; what was said or run before that was about an older main. now: the moment of looking.
 *  data: readApproval; backups, rehearsals: backupRuns, rehearsalRuns; byHand: something has to be done on production before the merge. */
export function evidence(a, { guard, trusted, since, data, backups, rehearsals, byHand = true, now = new Date().toISOString() }) {
  const out = [], unread = [], lines = [], why = trustedNeeded(a);
  // Until this is on main, main's older copy starts as well, the way GitHub refuses. It counts only when there is no other.
  const own = (guard || []).filter(r => r.head_sha === a.head && r.path === '.github/workflows/release-guard.yml'), started = own.filter(r => r.event === 'pull_request'), g = latest(started.length ? started : own);
  if (!guard) unread.push('Release guard: GitHub did not say whether it ran');
  else if (!g) out.push('Release guard: it did not run for this commit');
  else if (g.status !== 'completed' || g.conclusion !== 'success') out.push(`Release guard: ${ended(g)}${g.conclusion === 'startup_failure' ? ', so it never started and looked at nothing' : ''}, ${g.html_url}`);
  else lines.push(`Release guard: passed, ${g.html_url}`);
  for (const s of a.stop) out.push(`Release guard, looked at again: ${s}`);
  if (!why.length) lines.push('Trusted tests: not needed, as no test, workflow, permission or migration changed');
  else {
    const need = `needed, as this changes: ${why.join(', ').toLowerCase()}`;
    const t = trusted && latest(trusted.filter(r => r.display_title === `Trusted tests of ${a.head}` && r.path === '.github/workflows/trusted-tests.yml' && r.event === 'workflow_dispatch' && r.head_branch === 'main' && [r.actor, r.triggering_actor].every(x => x && x.login === OWNER)));
    if (!trusted) unread.push(`Trusted tests: ${need}. GitHub did not say whether they ran: this account may not see that repository`);
    else if (!t) out.push(`Trusted tests: ${need}. The owner has not run them for this commit`);
    else if (t.status !== 'completed' || t.conclusion !== 'success') out.push(`Trusted tests: ${ended(t)}, ${t.html_url}`);
    else if (!later(t.created_at, since)) out.push(`Trusted tests: they ran before main came to where it is now. Run them again, ${t.html_url}`);
    else lines.push(`Trusted tests: ran and did not say NO, ${t.html_url}. Whether they said YES or LOOK cannot be seen here: that the owner read each line under LOOK rests on the owner`);
  }
  if (a.kind === 'standard') lines.push('The owner\'s words: a small release takes the approval alone');
  else if (!data) unread.push('The owner\'s words on the pull request: GitHub did not say what they are');
  else { const no = words({ ...data, since, commit: a.head, kind: a.kind, final: finals(a) }); out.push(...no); if (!no.length) lines.push(`The owner's words: accepted on staging for exactly this commit${finals(a).length ? `, and a yes of its own for ${finals(a).join(', ')}` : ''}`); }
  if (a.kind === 'sensitive' || a.migrations?.added.length) production(a, out, lines);
  if (a.kind === 'sensitive') recovery(a, { data, backups, rehearsals, since, byHand, now }, out, unread, lines);
  return { missing: out, unread, there: lines };
}
const later = (x, y) => !!x && !!y && new Date(x) > new Date(y);
const day = x => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(x)), clock = x => new Date(x).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', dateStyle: 'medium', timeStyle: 'short' });
/** The numbers of the migrations that cannot be undone and have not run yet. */
export const finals = a => (a.migrations?.added || []).filter(m => m.final && !m.onProduction).map(m => m.v);

// What production was, as last read into its record: this release's own migrations may be missing there, nothing else may differ.
function production(a, out, lines) {
  const p = a.production; if (!p) return out.push('Production\'s record: it holds no reading of production to compare with (docs/DATABASE-MIGRATIONS.md)');
  const no = [p.unexpected.length && `migrations ran there that are not in the code: ${p.unexpected.join(', ')}`, p.notRun.length && `migrations that main has did not run there: ${p.notRun.join(', ')}`, p.differs.length && `not as the code says, without a reason: ${p.differs.slice(0, 5).join('; ')}`].filter(Boolean);
  if (no.length) out.push(...no.map(x => `Production's record: ${x}`)); else lines.push(`Production's record: as main says it is, read ${clock(p.at)}. What this release adds is not counted as a difference`);
}

// A sensitive release: the owner approves, then a backup is made and stored, then the owner says that it starts, then production is changed.
// The backup is the way back to before the release, so one made after the start neither counts nor is asked for.
const starts = c => `Starting on production: ${c}`;
function recovery(a, { data, backups, rehearsals, since, byHand, now }, out, unread, lines) {
  const good = (rehearsals || []).find(r => r.same && r.job && r.job.step === 'success' && r.job.conclusion === 'success');
  if (!rehearsals) unread.push('Getting a backup back: GitHub did not say whether it was rehearsed');
  else if (!good) out.push('Getting a backup back: it has not been rehearsed with this release\'s backup and migrations. "Backup test" has to pass');
  else lines.push(`Getting a backup back: rehearsed on made-up data, with the same files, ${good.url}`);
  if (!data) return unread.push('The backup before the change: it cannot be placed without the owner\'s approval, which could not be read');
  // The approval that still stands, from when it was first given.
  const said = data.reviews.filter(r => r.user === OWNER && r.state !== 'COMMENTED'); let yes = null; for (const r of said.toReversed()) { if (r.state !== 'APPROVED' || r.commit !== a.head || !later(r.at, since)) break; yes = r.at; }
  if (!yes) return out.push(`The owner's approval of exactly this commit, on this main. It comes before the backup: approve first, then make the backup, then press "Re-run jobs" here`);
  lines.push(`Approved by the owner, ${clock(yes)}`);
  const begun = data.comments.filter(c => c.user === OWNER && !c.edited && has(c.text, starts(a.head)) && later(c.at, yes)).map(c => c.at).sort();
  if (!backups) return unread.push('The backup before the change: GitHub did not say which backups ran');
  const moments = begun.length ? begun : [now];
  for (const first of moments) {
    // Only what began before the first change, on main as it is, after the yes and after the last recorded change of production.
    const before = backups.filter(b => b.path === '.github/workflows/backup.yml' && b.branch === 'main' && ['schedule', 'workflow_dispatch'].includes(b.event) && b.job && b.job.conclusion !== 'skipped' && !later(b.job.started, first)).sort((x, y) => (x.job.started < y.job.started ? 1 : -1)), b = before.find(x => x.job.conclusion !== 'cancelled') || before[0];
    const no = !b ? 'none was made' : b.job.status !== 'completed' ? `it is still running, ${b.url}` : b.job.conclusion !== 'success' || b.job.step !== 'success' ? `the newest one did not finish (${b.job.conclusion === 'success' ? 'its step was left out' : b.job.conclusion}), ${b.url}` : later(b.job.ended, first) ? `it was not finished when production was started on, ${b.url}`
      : b.sha !== a.base ? `it ran from ${String(b.sha).slice(0, 7)}, not from main as it is now, ${b.url}` : !later(b.job.started, yes) ? `it began before the owner's approval, ${b.url}` : a.production?.last && !later(b.job.started, a.production.last) ? `it is older than the last change recorded on production, ${b.url}`
      : day(b.job.started) !== day(first) ? `it is from ${day(b.job.started)}, and ${begun.length ? 'production was started on' : 'today is'} ${day(first)} in Sydney, ${b.url}` : '';
    if (no) { out.push(`The backup before the change${moments.length > 1 ? ` (start of ${clock(first)})` : ''}: ${no}. ${begun.length ? 'It was to be there before the start. If nothing was done on production yet: delete that comment, make the backup, and say it again' : 'Run "Backup" on main for production, wait until it is stored, then press "Re-run jobs" here'}`); continue; }
    lines.push(`The backup before the change: stored ${clock(b.job.ended)}, ${b.url}`);
  }
  if (begun.length) lines.push(`Production was started on ${clock(begun[0])}, after that backup. A later backup is not needed for this, and does not replace it`);
  else if (byHand) out.push(`The start on production. Before the first step there, a comment of its own that says exactly: ${starts(a.head)}. Then press "Re-run jobs" here, and only when this is green run the steps`);
  else lines.push(`Nothing is done on production before the merge, so the merge is the first change. This holds for ${day(now)} in Sydney: on another day, a new backup and "Re-run jobs"`);
}

const or = (f, x = null) => { try { return f(); } catch { return x; } };
export const mainSince = (dir, base) => gitIn(dir)('show', '-s', '--format=%cI', base).trim();
const jobOf = (id, name, step) => { const j = gh(`repos/${REPO}/actions/runs/${id}/jobs?per_page=100`).jobs.find(x => x.name === name); return j ? { status: j.status, conclusion: j.conclusion, started: j.started_at, ended: j.completed_at, step: (j.steps || []).find(x => x.name === step)?.conclusion || null } : null; };
const asRun = (r, name, step) => ({ event: r.event, branch: r.head_branch, sha: r.head_sha, path: r.path, url: r.html_url, job: jobOf(r.id, name, step) });
export const backupRuns = () => gh(`repos/${REPO}/actions/workflows/backup.yml/runs?branch=main&per_page=8`).workflow_runs.map(r => asRun(r, 'production', 'Back up, check and store'));
const RECOVERY = ['scripts/backup', 'supabase/migrations', 'supabase/after-restore.sql'];
export const rehearsalRuns = (dir, head) => gh(`repos/${REPO}/actions/workflows/backup-test.yml/runs?status=success&per_page=10`).workflow_runs.map(r => { const same = or(() => { gitIn(dir)('diff', '--quiet', r.head_sha, head, '--', ...RECOVERY); return true; }, false); return same ? { ...asRun(r, 'test', 'Back up, lose data and get it back'), same } : { same }; });
/** Everything asked of GitHub for this one commit. data: readApproval's answer, null when it could not be read or no pull request was named. */
export const askEvidence = (dir, a, { data = null, byHand = true, now } = {}) => evidence(a, { guard: or(() => guardRuns(a.head)), trusted: trustedNeeded(a).length ? or(trustedRuns) : [], since: mainSince(dir, a.base), data, byHand, now,
  ...(a.kind === 'sensitive' ? { backups: or(backupRuns), rehearsals: or(() => rehearsalRuns(dir, a.head)) } : {}) });
const plain = x => x.replace(/[\u0000-\u001f<>`*|[\]]/g, "'");
export const evidenceText = (a, e) => [`## Release evidence: ${e.missing.length ? 'NO-GO' : e.unread.length ? 'NO-GO, as not all of it could be read' : 'all there'}`, '', `For commit \`${a.head}\` on main \`${a.base}\` and no other. A **${a.kind}** release.`, '',
  ...(e.missing.length ? ['**Missing or not right**', ...e.missing.map(x => `- **${plain(x)}**`), ''] : []), ...(e.unread.length ? ['**Could not be read from here. That is neither a yes nor a no**', ...e.unread.map(x => `- ${plain(x)}`), ''] : []), ...(e.there.length ? ['**There**', ...e.there.map(x => `- ${plain(x)}`), ''] : []),
  ...(e.missing.length + e.unread.length ? ['Do not merge. When what is missing is there: "Re-run jobs" on this check. No new commit is needed.'] : ['This is what machines can see. Not seen here: what Trusted tests said under LOOK, whether the steps on production were done in order, and whether the change is right. Those rest on the owner.'])].join('\n') + '\n';

// The owner's words, as a comment of their own on the pull request, naming the commit. Nothing vaguer counts: not "looks good", not a thumbs-up.
export const ACCEPTED = c => `Accepted on staging: ${c}`, FINAL = (v, c) => `Yes, this cannot be undone: ${v} in ${c}`;

const has = (text, line) => text.split('\n').some(l => l.trim() === line);
/** Which of the owner's own sentences are not there. Changed afterwards, by someone else, or from before main moved: not said. */
export function words({ comments = [], since = null, commit, kind, final = [] }) {
  const said = w => comments.some(c => c.user === OWNER && !c.edited && has(c.text, w) && (!since || later(c.at, since)));
  return [...(kind !== 'standard' && !said(ACCEPTED(commit)) ? [`A ${kind} release needs the owner's own acceptance on staging, as a comment that says exactly: ${ACCEPTED(commit)}`] : []),
    ...final.filter(v => !said(FINAL(v, commit))).map(v => `${v} cannot be undone and needs a yes of its own, as a comment that says exactly: ${FINAL(v, commit)}`)];
}

/** Why the owner's approval does not hold for exactly this commit on exactly this main. Empty: it does.
 *  kind: standard, significant or sensitive; final: the numbers of the migrations that cannot be undone. */
export function approvalProblems({ pr, reviews, comments = [], main, commit, kind = 'sensitive', final = [], since = null }) {
  const out = [], mine = reviews.filter(r => r.user === OWNER && r.state !== 'COMMENTED').at(-1);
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
  return [...out, ...words({ comments, since, commit, kind, final })];
}
const review = r => ({ user: r.user.login, state: r.state, commit: r.commit_id, at: r.submitted_at });
export function readApproval(n, commit) {
  const p = gh(`repos/${REPO}/pulls/${n}`), main = gh(`repos/${REPO}/git/ref/heads/main`).object.sha, way = gh(`repos/${REPO}/compare/${main}...${p.head.sha}`);
  return { pr: { state: p.state, draft: p.draft, base: p.base.ref, head: p.head.sha, author: p.user.login, contains: way.behind_by === 0, merged: p.merged_at, by: p.merged_by && p.merged_by.login, sha: p.merge_commit_sha, on: p.base.sha }, main, commit,
    reviews: gh(`repos/${REPO}/pulls/${n}/reviews?per_page=100`).map(review), comments: gh(`repos/${REPO}/issues/${n}/comments?per_page=100`).map(c => ({ user: c.user.login, text: c.body, at: c.created_at, edited: c.updated_at !== c.created_at })) };
}
/** After the merge: did it go in the agreed order? log: production's own, as last read. Times to the minute, so the same minute is not out of order. */
export function order({ a, data, backups, log }) {
  const said = re => data.comments.filter(c => c.user === OWNER && !c.edited && c.text.split('\n').some(l => re.test(l.trim()) && l.includes(a.head))).map(c => c.at).sort()[0], sql = (log || []).filter(x => x.event === 'started' && a.migrations.added.some(m => m.v === x.version)).map(x => x.at).sort()[0];
  const approved = data.reviews.filter(r => r.user === OWNER && r.state === 'APPROVED' && r.commit === a.head).map(r => r.at).sort()[0], begun = said(/^Starting on production: /), first = [begun, sql, data.pr.merged].filter(Boolean).sort()[0];
  const copy = a.kind === 'sensitive' ? (backups || []).filter(b => b.job && b.job.step === 'success' && !later(b.job.ended, first)).map(b => b.job.ended).sort().at(-1) : null;
  const steps = [['approved', approved], ...(a.kind === 'sensitive' ? [['backup stored', copy], ['started on production', begun]] : []), ['first SQL', sql], ['merged', data.pr.merged]].filter(([n, t]) => t || n === 'approved' || n === 'backup stored'), minute = t => t.slice(0, 16);
  const wrong = steps.some(([, t], i) => !t || (i && steps[i - 1][1] && minute(t) < minute(steps[i - 1][1])));
  return `${wrong ? '**Not in the agreed order**, or not all of it known' : 'In the agreed order'}: ${steps.map(([n, t]) => `${n} ${t ? clock(t) : 'not found'}`).join('; ')}`;
}
/** The record of a release that was merged: who said yes to what, when, and what the checks of production said. */
export function record(data, checks, text, today, found = null, given = {}) {
  const { pr, reviews, comments } = data; if (!pr.merged) throw new Error('It has not been merged');
  const yes = reviews.filter(r => r.user === OWNER && r.state === 'APPROVED').at(-1), own = comments.filter(c => c.user === OWNER && /^(Accepted on staging|Yes, this cannot be undone|Starting on production): /m.test(c.text)), live = checks.filter(c => c.name === 'outside').at(-1);
  return `${text.trim()}\n\n# What happened\n| | |\n|---|---|\n| Merged | ${pr.merged}, by ${pr.by}, as \`${pr.sha}\` |\n| Approved | ${yes ? `${yes.at}, by ${yes.user}, for \`${yes.commit}\`${yes.commit === pr.head ? '' : ' **(not the commit that was merged)**'}` : '**no approval on GitHub**: an emergency, see the private record'} |\n${own.map(c => `| In the owner's words | ${c.at}: ${c.text.replace(/\s+/g, ' ').replaceAll('|', '/').slice(0, 200)} |\n`).join('')}${found ? [...found.missing.map(x => `**missing**: ${x}`), ...(found.unread || []).map(x => `**could not be read from the account that wrote this**, so not known here: ${x}`), ...Object.entries(given).filter(([, v]) => v).map(([k, v]) => `As the owner gave it, not read by this tool. ${k}: ${String(v).replace(/\s+/g, ' ').slice(0, 600)}`), ...found.there].map(x => `| Evidence | ${x.replaceAll('|', '/')} |\n`).join('') : ''}| Production checks | ${live ? `${live.conclusion || live.status}, ${live.url}` : 'not found'} |\n| Tried by hand on production | TO FILL IN: by the owner, when, what |\n| Went back, or an emergency | TO FILL IN: no, or what was done and when |\n\nWritten ${today}.\n`;
}
