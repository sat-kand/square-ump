// The two texts a person reads: the Release guard's list and the release summary (docs/RELEASE-RUNBOOK.md).
// Names and lines come from code nobody has reviewed yet, so they are shown as plain code, on one line and cut short.
import { trustedNeeded } from './evidence.mjs';
export const code = (s, max = 160) => { const x = String(s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/`/g, "'").trim(); return `\`${x.length > max ? x.slice(0, max) + '…' : x || ' '}\``; };
const some = (list, say, max = 15) => [...list.slice(0, max).map(x => `- ${say(x)}`), ...(list.length > max ? [`- and ${list.length - max} more`] : [])];
const short = c => c.slice(0, 7);

function testLines(t) {
  const out = [`Checks inside the tests: ${t.before} before, ${t.after} now.`];
  if (t.filesGone.length) out.push('', `**Test files gone (${t.filesGone.length})**`, ...some(t.filesGone, f => code(f)));
  if (t.removed.length) out.push('', `**Tests gone or renamed (${t.removed.length})**`, ...some(t.removed, f => code(f)));
  if (t.linesGone.length) out.push('', `**Checks taken out or changed (${t.linesGone.length})**. Look at each in Files changed: is what stands there now as strict?`, ...some(t.linesGone, x => `${code(x.file, 60)}: ${code(x.line)}`, 25));
  if (t.looser.length) out.push('', `**Lines that can make a check easier to pass (${t.looser.length})**`, ...some(t.looser, x => `${code(x.file, 60)}, ${x.why}: ${code(x.line)}`));
  if (out.length === 1) out.push('None was taken out, changed or made easier.');
  return out;
}

export function guard(a) {
  const out = [`## Release guard: ${a.stop.length ? 'STOP' : a.look.length || Object.keys(a.areas).length ? 'look at these before approving' : 'nothing special'}`, '',
    `For commit \`${a.head}\` on main \`${a.base}\` and no other. A new commit, or a change of main, needs a new run and a new approval.`, ''];
  if (a.stop.length) out.push('### Do not approve', ...a.stop.map(x => `- ${clean(x)}`), '');
  if (a.look.length) out.push('### Look closely', ...a.look.map(x => `- ${clean(x)}`), '');
  out.push(`### Protected files (${Object.values(a.areas).flat().length})`);
  if (!Object.keys(a.areas).length) out.push('None changed.');
  for (const [name, files] of Object.entries(a.areas)) out.push(`<details><summary>${name}: ${files.length}</summary>`, '', ...some(files, f => `${f.how}: ${code(f.path)}`, 60), '', '</details>');
  if (a.migrations.added.length) out.push('', `### New migrations (${a.migrations.added.length})`, ...a.migrations.added.map(m => `- ${code(m.file)}${m.final ? ' **cannot be undone**' : ''}: ${m.risk.join(', ') || 'nothing taken away'}`));
  if (a.functions.length) out.push('', '### Edge Functions', ...a.functions.map(f => `- ${code(f.name)} ${f.gone ? 'is gone' : 'changed'}`));
  if (a.libraries.length) out.push('', '### Libraries', ...a.libraries.map(l => `- ${code(l.name)} in ${code(l.where)}: ${code(l.from || 'none')} to ${code(l.to || 'none')}`));
  if (a.settings.added.length || a.settings.removed.length) out.push('', '### Settings', ...a.settings.added.map(s => `- needs ${code(s)}`), ...a.settings.removed.map(s => `- no longer uses ${code(s)}`));
  out.push('', '### Tests', ...testLines(a.tests), '', `Kind of release: **${a.kind}**${a.why.length ? ` (${a.why.join(', ')})` : ''}, level ${a.level}. This list finds what changed. It cannot tell whether a change is right: that is the review.`);
  return out.join('\n') + '\n';
}
const clean = s => String(s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[<>|`\[\]]/g, "'").slice(0, 400);

// ----- the owner's part, written by hand in docs/releases/next.md
export const PARTS = [['What changes for people', true], ['What was asked, and how we know it works', false], ['Agreed rules that change, and what was assumed', false], ['Privacy and customer data', false], ['Speed and running cost', false], ['Known limits and open risks', false], ['Try by hand', false], ['Settings to change by hand', false], ['Way back', false], ['Plan for what cannot go back or side by side', false]];
const PLAN = 'Plan for what cannot go back or side by side';
export function notes(text) {
  const got = {}; for (const part of (text || '').replace(/<!--[\s\S]*?-->/g, '').split(/^## /m).slice(1)) { const nl = part.indexOf('\n'); got[(nl < 0 ? part : part.slice(0, nl)).trim()] = nl < 0 ? '' : part.slice(nl).trim(); }
  return { title: ((text || '').match(/^# (.+)$/m) || [])[1]?.trim() || '', got };
}
export function noteProblems(n, kind, breaks = false) {
  const out = []; if (!n.title || /^Next release$/i.test(n.title)) out.push('docs/releases/next.md has no name for this release');
  for (const [p, always] of PARTS) if ((p === PLAN ? breaks : always || kind !== 'standard') && !(n.got[p] || '').replace(/^TODO.*$/gim, '').trim()) out.push(`docs/releases/next.md does not say: ${p}`);
  return out;
}

/** GO, CONDITIONAL GO or NO-GO, and why. checks: evidence.results; undefined when GitHub was not asked. */
export function decide(a, n, checks) {
  const no = [...a.stop, ...noteProblems(n, a.kind, a.breaks)], first = [];
  if (!checks) no.push('GitHub was not asked for the checks');
  for (const c of checks || []) { if (c.state !== 'passed') no.push(`${c.shown}: ${c.state}`); else if (c.before) first.push(`${c.shown} failed ${c.before === 1 ? 'once' : `${c.before} times`} on this same commit before it passed: the reason has to be known`); }
  const sql = a.migrations.added.filter(m => !m.onProduction);
  if (sql.length) first.push(`run ${sql.length === 1 ? sql[0].file : `${sql.length} migrations, in order`} on production before merging`);
  for (const m of sql.filter(x => x.final)) first.push(`a separate yes for ${m.file}: it ${m.risk[0]} and cannot be undone`);
  if (a.migrations.added.length && !a.migrations.verified) first.push('what ran on production is what you reported, not a reading of it (docs/DATABASE-MIGRATIONS.md, section 9)');
  for (const f of a.functions) first.push(f.gone ? `the Edge Function ${f.name} is no longer in the code` : `deploy the Edge Function ${f.name}, or confirm that production has these files already`);
  for (const s of a.settings.added) first.push(`set ${s}`);
  const hand = n.got['Settings to change by hand']; if (hand && !/^none\b/i.test(hand)) first.push('the settings to change by hand, below');
  if (a.tests.removed.length + a.tests.linesGone.length + a.tests.filesGone.length + a.tests.looser.length) first.push('look at the tests that were taken out, changed or made easier');
  if (a.rules.changed.length) first.push(`agree that these rules read differently now: ${a.rules.changed.join(', ')}`);
  if (a.cost.hosts.length) first.push(`agree that it asks another service: ${a.cost.hosts.join(', ')}`);
  if (trustedNeeded(a).length) first.push(`Trusted tests, run by the owner for exactly this commit, do not say NO: it changes ${trustedNeeded(a).join(', ').toLowerCase()}. Without them it is NO-GO`);
  if (a.look.length) first.push('look at what is listed under "Look closely"');
  return { word: no.length ? 'NO-GO' : first.length ? 'CONDITIONAL GO' : 'GO', no, first };
}

export function summary(a, n, checks, { fingerprint, today }) {
  const d = decide(a, n, checks), get = p => n.got[p] || (a.kind === 'standard' ? '' : 'NOT WRITTEN'), sql = a.migrations.added, wait = sql.filter(m => !m.onProduction);
  const out = [`# ${n.title || 'Release'}: ${d.word}`, '', `Prepared ${today}. A **${a.kind}** release${a.why.length ? ` (${a.why.join(', ')})` : ''}, level ${a.level}. It is the owner who decides; this is a recommendation.`, ''];
  if (d.no.length) out.push('**Why not yet**', ...d.no.map(x => `- ${clean(x)}`), '');
  if (d.first.length) out.push('**Only if**', ...d.first.map(x => `- ${clean(x)}`), '');
  if (a.look.length) out.push('**Look closely**', ...a.look.map(x => `- ${clean(x)}`), '');
  for (const p of ['What changes for people', 'What was asked, and how we know it works', 'Agreed rules that change, and what was assumed', 'Privacy and customer data', 'Speed and running cost', 'Known limits and open risks', 'Try by hand']) if (get(p)) out.push(`## ${p}`, get(p), '');
  if (a.rules.changed.length + a.rules.added.length) out.push(`Permission matrix (each rule's tests carry its number): changed ${a.rules.changed.join(', ') || 'none'}; new ${a.rules.added.join(', ') || 'none'}.`, '');
  const ran = (checks || []).reduce((t, c) => t + (c.on === a.head ? c.minutes || 0 : 0), 0);
  out.push('## Measured', `- The app's code, packed as it is sent: ${a.cost.kb[0]} KB before, ${a.cost.kb[1]} KB now`, `- New nightly jobs: ${a.cost.jobs ? a.cost.jobs.join(', ') || 'none' : 'not known, as main has no list to compare with'}`, `- Other services asked: ${a.cost.hosts.join(', ') || 'none new'}`, `- Changed workflows: ${a.cost.workflows.join(', ') || 'none'}${ran ? `. GitHub's checks took ${ran} minutes for this commit` : ''}`, '');
  const big = Object.entries(a.areas).filter(([k]) => k !== 'Tests' && k !== 'Migrations and their record');
  if (big.length) out.push('## Security, permissions and rules', ...big.map(([k, f]) => `- ${k}: ${f.length} ${f.length === 1 ? 'file' : 'files'}`), '');
  if (sql.length || a.functions.length || a.settings.added.length || a.libraries.length) {
    out.push('## Database, functions and settings');
    if (sql.length) out.push(`${sql.length} ${sql.length === 1 ? 'migration' : 'migrations'}, to run in this order; ${wait.length ? `${wait.length} not on production yet` : 'all reported as run on production'}.`, '', '| Migration | On production | Watch for |', '|---|---|---|', ...sql.map(m => `| ${m.file} | ${m.onProduction || '**not yet**'} | ${m.final ? '**cannot be undone**: ' : ''}${m.risk.join(', ') || 'adds only'} |`), '');
    for (const f of a.functions) out.push(`- Edge Function **${f.name}**: ${f.gone ? 'gone from the code' : f.files.map(x => `${x.file} (${x.sha256.slice(0, 12)})`).join(', ')}`);
    for (const l of a.libraries) out.push(`- Library ${l.name}: ${l.from || 'new'} to ${l.to || 'removed'} (${l.where})`);
    for (const s of a.settings.added) out.push(`- New setting: ${s}`);
    if (get('Settings to change by hand')) out.push('', `By hand: ${get('Settings to change by hand')}`);
    out.push('');
  }
  const f = a.fit, old = [...f.openApp, ...f.openFunction];
  out.push('## Do the parts fit, while only some of it has arrived', `- New app, new database and function: ${f.newApp.length ? `**no**: ${f.newApp.join(', ')}` : 'yes'}`, `- Pages and installed apps still open, with the new database and function: ${old.length ? `**these fail**: ${old.join(', ')}` : 'everything they ask for is still there'}`,
    `- New app before the database is ready: ${f.early === null ? 'not known, as main has no list to compare with' : f.early.length ? `**fails**: ${f.early.join(', ')}` : 'works'}. New app before the function: ${f.earlyFunction.length ? `**fails**: ${f.earlyFunction.join(', ')}` : 'works'}. So: database first, function second, app last`,
    '- This compares names and shapes, which cannot show that a journey works: it said "nothing missing" for a meeting that could not be saved (0078). **Local journeys, old and new together** tries every kind of save for real, in each of these orders.', '');
  if (a.breaks) out.push(`## ${PLAN}`, get(PLAN) || 'NOT WRITTEN', '');
  out.push('## Tests', '| Check | Result |', '|---|---|', ...(checks || []).map(c => `| ${c.shown} | ${c.state === 'passed' ? `passed${c.on && c.on !== a.head ? `, reused from ${short(c.on)}: what it reads has not changed` : ''}${c.before ? `, after failing ${c.before}×` : ''}` : `**${c.state}**`} |`), '', ...testLines(a.tests), '');
  const last = sql.filter(m => m.final && !m.onProduction).map(m => m.v);
  const byHand = wait.length || a.functions.some(f => !f.gone) || a.settings.added.length || !/^none\b/i.test(get('Settings to change by hand') || 'none'), again = 'On **Release evidence** press *Re-run jobs*, and see it green. Red is NO-GO: do not merge';
  const steps = ['See **Release guard** pass on the pull request. If it is not there or did not start, that is NO-GO', trustedNeeded(a).length && `Run **Trusted tests** in square-ump-trusted-tests with \`${a.head}\`, and read what it says`, a.kind !== 'standard' && `Try it on staging, then comment on the pull request: \`Accepted on staging: ${a.head}\``, ...last.map(v => `For ${v}, a comment of its own: \`Yes, this cannot be undone: ${v} in ${a.head}\``), 'Approve exactly the commit below on GitHub',
    a.kind === 'sensitive' && 'Then run **Backup** on main for production, and see it green. Not before the approval, and on the day of the release', a.kind === 'sensitive' && byHand && `Comment, before anything is done on production: \`Starting on production: ${a.head}\``, again,
    wait.length && 'Run the migrations above, in order', a.functions.some(f => !f.gone) && 'Deploy the Edge Function', (a.settings.added.length || (byHand && !wait.length)) && 'Set what is to be set by hand', 'Merge', 'Wait for Production checks, then try production by hand'].filter(Boolean);
  out.push('## Order', ...steps.map((s, i) => `${i + 1}. ${s}`), '', '## Way back', ...(get('Way back') ? [get('Way back'), ''] : []), `- The app: Cloudflare, Rollback to the build of \`${short(a.base)}\`. The database does not go back with it.`, ...(sql.length ? ['- The database: a new migration, never by removing one. Restoring a backup is the last resort.'] : []), ...(a.functions.length ? [`- The Edge Function: deploy its files as they are in \`${short(a.base)}\`.`] : []), '');
  out.push('## Exactly this', '| | |', '|---|---|', `| Commit | \`${a.head}\` |`, `| On main | \`${a.base}\` |`, `| Contents (git tree) | \`${a.tree}\` |`, `| The site's files | \`${a.site.slice(0, 16)}\` |`, `| Newest migration | ${a.migrations.newest || 'none'} |`, `| Commits, files | ${a.commits}, ${a.files.length} |`, `| This summary | \`${fingerprint}\` |`, '', 'A new commit, or a change of main, makes this summary and any approval void.');
  return out.join('\n') + '\n';
}
