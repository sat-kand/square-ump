// Are GitHub's own settings the ones agreed in docs/PRODUCTION-ACCESS.md? For the owner, on their own computer, signed in to gh as
// themselves. It only reads, and never sees a secret: GitHub gives the names of secrets, never what they hold.
//   node scripts/access/check-github.mjs            everything (needs the owner's own sign-in)
//   node scripts/access/check-github.mjs --rules    only the rulesets, which anyone can read
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REPO = 'sat-kand/square-ump', OWNER = 'sat-kand', MACHINE = 'oxleytech-dev', here = new URL('./rulesets/', import.meta.url);
const ENVIRONMENT = ['BACKUP_PROD_DB_PASSWORD', 'BACKUP_PROD_R2_KEY_ID', 'BACKUP_PROD_R2_SECRET', 'BACKUP_PROD_PUBLIC_KEY', 'BACKUP_PROD_R2_ACCOUNT', 'BACKUP_PROD_BUCKET', 'BACKUP_PROD_MONITOR_URL'];
const REPOSITORY = ['BACKUP_DB_PASSWORD_STAGING', 'TEST_APPLICANT_PASSWORD', 'TEST_OFFICER_PASSWORD', 'TEST_UMPIRE_PASSWORD'];
export const wanted = () => readdirSync(here).sort().map(f => JSON.parse(readFileSync(new URL(f, here), 'utf8')));
// Only what we decide on: GitHub adds fields of its own.
const pick = (want, got) => (Array.isArray(want) ? Array.isArray(got) && want.length === got.length && want.every(w => got.some(g => pick(w, g))) : want && typeof want === 'object' ? !!got && Object.keys(want).every(k => pick(want[k], got[k])) : want === got);

/** ask(path) gives GitHub's answer, or throws. Each line: [ok | bad | unknown, words]. */
export function check(ask, all = true) {
  const out = [], say = (ok, words) => out.push([ok ? 'ok' : 'bad', words]), look = (path, about, use) => { let x; try { x = ask(path); } catch { out.push(['unknown', `${about}: GitHub did not say (are you signed in as ${OWNER}?)`]); return; } use(x); };
  look(`repos/${REPO}/rulesets`, 'Rulesets', list => {
    for (const w of wanted()) { const r = list.find(x => x.name === w.name); if (!r) { say(false, `Ruleset "${w.name}" is not there`); continue; }
      look(`repos/${REPO}/rulesets/${r.id}`, `Ruleset "${w.name}"`, got => { const off = Object.keys(w).filter(k => k in got ? !pick(w[k], got[k]) : k !== 'bypass_actors'); say(!off.length && ('bypass_actors' in got || !w.bypass_actors.length), off.length ? `Ruleset "${w.name}" is different in: ${off.join(', ')}` : 'bypass_actors' in got ? `Ruleset "${w.name}" is as agreed` : `Ruleset "${w.name}": who may pass it by is only shown to the owner`); }); }
    const more = list.filter(x => !wanted().some(w => w.name === x.name)); if (more.length) say(more.every(x => x.enforcement === 'disabled'), `Other rulesets: ${more.map(x => `${x.name} (${x.enforcement})`).join(', ')}`);
  });
  if (!all) return out;
  look('user', 'Who you are', u => say(u.login === OWNER, `Signed in as ${u.login}`));
  look(`repos/${REPO}/actions/permissions/workflow`, 'Workflow permissions', x => { say(x.default_workflow_permissions === 'read', `Workflows may ${x.default_workflow_permissions} unless they ask for more`); say(x.can_approve_pull_request_reviews === false, `Workflows ${x.can_approve_pull_request_reviews ? 'can' : 'cannot'} approve pull requests`); });
  look(`repos/${REPO}/collaborators?affiliation=all&per_page=100`, 'People', l => { const others = l.filter(x => x.login !== OWNER); say(others.every(x => x.login === MACHINE && !x.permissions.admin && !x.permissions.maintain), `Others with access: ${others.map(x => `${x.login} (${x.role_name})`).join(', ') || 'nobody'}`); });
  look(`repos/${REPO}/invitations`, 'Invitations', l => say(!l.length, `Open invitations: ${l.map(x => x.invitee?.login).join(', ') || 'none'}`));
  look(`repos/${REPO}/keys`, 'Deploy keys', l => say(l.every(k => k.read_only), `Deploy keys: ${l.map(k => `${k.title} (${k.read_only ? 'read' : 'CAN WRITE'})`).join(', ') || 'none'}`));
  look(`repos/${REPO}/hooks`, 'Webhooks', l => say(!l.length, `Webhooks: ${l.map(h => new URL(h.config.url).host).join(', ') || 'none'}`));
  look(`repos/${REPO}/environments/production-backup`, 'Environment production-backup', e => { const own = e.deployment_branch_policy?.custom_branch_policies; if (!own) return say(false, 'production-backup is not limited to chosen branches');
    look(`repos/${REPO}/environments/production-backup/deployment-branch-policies`, 'Its branches', p => say(p.branch_policies.length === 1 && p.branch_policies[0].name === 'main', `production-backup is for: ${p.branch_policies.map(b => b.name).join(', ') || 'nothing'}`)); });
  const names = (path, about, want) => look(path, about, x => { const got = x.secrets.map(s => s.name), miss = want.filter(n => !got.includes(n)), extra = got.filter(n => !want.includes(n)); say(!miss.length && !extra.length, `${about}: ${miss.length ? `missing ${miss.join(', ')}` : 'all there'}${extra.length ? `; not expected: ${extra.join(', ')}` : ''}`); });
  names(`repos/${REPO}/environments/production-backup/secrets?per_page=100`, 'Secrets of production-backup', ENVIRONMENT);
  names(`repos/${REPO}/actions/secrets?per_page=100`, 'Secrets of the repository', REPOSITORY);
  look(`repos/${REPO}/actions/variables?per_page=100`, 'Variables', x => { const old = x.variables.map(v => v.name).filter(n => n.startsWith('BACKUP_')); say(!old.length, `Old backup variables: ${old.join(', ') || 'gone'}`); });
  look(`repos/${REPO}/actions/workflows/backup.yml`, 'The backup\'s schedule', x => say(x.state === 'active', `The backup workflow is ${x.state}`));
  return out;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = check(p => JSON.parse(execFileSync('gh', ['api', p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })), !process.argv.includes('--rules'));
  for (const [s, w] of out) console.log(`${{ ok: 'ok     ', bad: 'NOT YET', unknown: '?      ' }[s]}  ${w}`);
  if (out.some(([s]) => s !== 'ok')) process.exitCode = 1;
}
