// The checks the owner runs on GitHub's settings and on a Mac (scripts/access). GitHub's answers and the Mac are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, wanted } from '../scripts/access/check-github.mjs';
import { folder } from './release-kit.mjs';

const R = 'repos/sat-kand/square-ump', names = l => ({ secrets: l.map(name => ({ name })) });
const right = () => ({ user: { login: 'sat-kand' }, [`${R}/rulesets`]: wanted().map((w, i) => ({ id: i, name: w.name, enforcement: 'active' })), ...Object.fromEntries(wanted().map((w, i) => [`${R}/rulesets/${i}`, { ...w, id: i, extra: 1 }])),
  [`${R}/actions/permissions/workflow`]: { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false }, [`${R}/collaborators`]: [{ login: 'sat-kand', permissions: { admin: true } }, { login: 'oxleytech-dev', role_name: 'write', permissions: { admin: false, maintain: false } }],
  [`${R}/invitations`]: [], [`${R}/keys`]: [], [`${R}/hooks`]: [], [`${R}/environments/production-backup`]: { deployment_branch_policy: { custom_branch_policies: true } }, [`${R}/environments/production-backup/deployment-branch-policies`]: { branch_policies: [{ name: 'main' }] },
  [`${R}/environments/production-backup/secrets`]: names(['BACKUP_PROD_DB_PASSWORD', 'BACKUP_PROD_R2_KEY_ID', 'BACKUP_PROD_R2_SECRET', 'BACKUP_PROD_PUBLIC_KEY', 'BACKUP_PROD_R2_ACCOUNT', 'BACKUP_PROD_BUCKET', 'BACKUP_PROD_MONITOR_URL']), [`${R}/actions/secrets`]: names(['BACKUP_DB_PASSWORD_STAGING', 'TEST_APPLICANT_PASSWORD', 'TEST_OFFICER_PASSWORD', 'TEST_UMPIRE_PASSWORD']),
  [`${R}/actions/variables`]: { variables: [] }, [`${R}/actions/workflows/backup.yml`]: { state: 'active' } });
const ask = more => { const says = { ...right(), ...more }; return check(p => { const k = p.split('?')[0]; if (says[k] === undefined) throw new Error('403'); return says[k]; }); }, bad = more => ask(more).filter(([s]) => s !== 'ok').map(([s, w]) => `${s} ${w}`);

test('GitHub set as agreed has nothing to put right', () => assert.deepEqual(bad({}), []));
test('[SR-35] every setting that is off, missing or cannot be read is said', () => {
  const b = wanted()[1], set = (k, v, re) => assert.match(bad({ [`${R}/${k}`]: v }).join('\n'), re), rule = more => ({ ...b, rules: b.rules.map(r => (r.type === 'pull_request' ? { ...r, parameters: { ...r.parameters, ...more } } : r)) });
  set('rulesets/1', rule({ required_approving_review_count: 0 }), /"Main: reviewed release" is different in: rules/); set('rulesets/1', rule({ dismiss_stale_reviews_on_push: false }), /different in: rules/); set('rulesets/1', rule({ require_last_push_approval: false }), /different in: rules/); set('rulesets/1', { ...b, enforcement: 'disabled' }, /enforcement/);
  set('rulesets/1', { ...b, bypass_actors: [{ actor_id: 5 }] }, /bypass_actors/); set('rulesets/0', { ...wanted()[0], bypass_actors: [{ actor_id: 4, actor_type: 'RepositoryRole', bypass_mode: 'always' }] }, /bypass_actors/); set('rulesets', [], /is not there/);
  set('rulesets/1', { ...b, rules: b.rules.filter(r => r.type !== 'required_status_checks') }, /different in: rules/); set('rulesets/1', { ...b, rules: b.rules.map(r => (r.type === 'required_status_checks' ? { ...r, parameters: { ...r.parameters, required_status_checks: r.parameters.required_status_checks.slice(1) } } : r)) }, /different in: rules/);
  set('actions/permissions/workflow', { default_workflow_permissions: 'write', can_approve_pull_request_reviews: true }, /may write[\s\S]*can approve/); set('collaborators', [{ login: 'oxleytech-dev', role_name: 'admin', permissions: { admin: true } }], /admin/); set('collaborators', [{ login: 'x', role_name: 'read', permissions: {} }], /x \(read\)/);
  set('keys', [{ title: 'k', read_only: false }], /CAN WRITE/); set('environments/production-backup/deployment-branch-policies', { branch_policies: [{ name: '*' }] }, /is for: \*/); set('environments/production-backup', { deployment_branch_policy: null }, /not limited/);
  set('environments/production-backup/secrets', names(['BACKUP_PROD_DB_PASSWORD']), /missing BACKUP_PROD_R2_KEY_ID/); set('actions/secrets', names(['BACKUP_PROD_DB_PASSWORD']), /not expected: BACKUP_PROD_DB_PASSWORD/); set('actions/variables', { variables: [{ name: 'BACKUP_BUCKET' }] }, /Old backup variables: BACKUP_BUCKET/); set('actions/workflows/backup.yml', { state: 'disabled_manually' }, /disabled_manually/);
  assert.match(bad({ user: { login: 'oxleytech-dev' } }).join(), /oxleytech-dev/); set('hooks', undefined, /unknown Webhooks/);
});

function mac(t, files = [], tools = {}) {
  const dir = folder(t, 'mac-'), home = join(dir, 'Users/claude'); mkdirSync(join(dir, 'bin')); mkdirSync(home, { recursive: true, mode: 0o700 }); mkdirSync(join(dir, 'Users/Shared'));
  for (const f of files) { mkdirSync(dirname(join(dir, 'Users', f)), { recursive: true }); writeFileSync(join(dir, 'Users', f), 'THE SECRET ITSELF'); }
  for (const [n, s] of Object.entries({ id: 'echo staff everyone', ssh: 'echo "Hi oxleytech-dev! You\'ve successfully authenticated" >&2; exit 1', gh: 'exit 1', security: 'exit 1', fdesetup: 'echo "FileVault is On."', ...tools })) { writeFileSync(join(dir, 'bin', n), `#!/bin/sh\n${s}\n`); chmodSync(join(dir, 'bin', n), 0o755); }
  return (who, env = {}) => { const r = spawnSync('bash', [fileURLToPath(new URL('../scripts/access/check-mac.sh', import.meta.url)), who], { encoding: 'utf8', env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: home, USERS: join(dir, 'Users'), ...env } }), out = r.stdout + r.stderr; assert.ok(!out.includes('THE SECRET')); return { ok: r.status === 0, out }; };
}
test('a Mac account set as agreed passes, for Claude\'s work and for the owner', t => { for (const who of ['development', 'owner']) { const r = mac(t)(who); assert.ok(r.ok, r.out); } assert.equal(mac(t)('').ok, false); });
test('[SR-35] what would let Claude reach production from that account is said, and nothing it holds is printed', t => {
  const no = (who, re, files, tools, env) => { const r = mac(t, files, tools)(who, env); assert.equal(r.ok, false, String(re)); assert.match(r.out, re); };
  no('development', /administrator/, [], { id: 'echo staff admin' }); no('development', /as sat-kand/, [], { ssh: 'echo "Hi sat-kand! x" >&2' }); no('development', /gh\) is signed in/, [], { gh: 'exit 0' }); no('development', /in this Keychain \(sat-kand\)/, [], { security: `echo '    "acct"<blob>="sat-kand"'` });
  no('development', /files of owner can be listed/, ['owner/a.txt']); no('development', /Backups or keys here: ~\/Downloads\/x\.tar\.age/, ['claude/Downloads/x.tar.age']); no('development', /shared folder/, ['Shared/age-key.txt']); no('development', /~\/\.supabase\/access-token/, ['claude/.supabase/access-token']);
  const r = mac(t)('development', { CLOUDFLARE_API_TOKEN: 'THE SECRET ITSELF' }); assert.match(r.out, /Keys in this account's settings: CLOUDFLARE_API_TOKEN/); assert.equal(r.ok, false);
  no('owner', /FileVault is off/, [], { fdesetup: 'echo "FileVault is Off."' }); no('owner', /on this disk: ~\/age-key\.txt/, ['claude/age-key.txt']); no('owner', /Claude app has been used/, ['claude/Library/Application Support/Claude/x']);
});
