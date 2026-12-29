// Production's backup is locked with the owner's key and stored in the owner's bucket, or not made at all (scripts/backup/config.sh),
// and the monitor hears of good ones only (scripts/backup/notify.sh). Made-up values; nothing here reaches a real service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const at = p => fileURLToPath(new URL('../' + p, import.meta.url)), flow = readFileSync(at('.github/workflows/backup.yml'), 'utf8');
const KEY = 'age1pq1' + 'q5w3'.repeat(480), ACCOUNT = 'ab12'.repeat(8), BUCKET = 'made-up-backups';
const print = (k, a, b) => createHash('sha256').update(`v1\n${k}\n${a}\n${b}\n`).digest('hex');
const good = { BACKUP_PROD_PUBLIC_KEY: KEY, BACKUP_PROD_R2_ACCOUNT: ACCOUNT, BACKUP_PROD_BUCKET: BUCKET };
const old = { OLD_PUBLIC_KEY: 'age1old', OLD_R2_ACCOUNT: 'oldaccount', OLD_BUCKET: 'old-bucket' };

function place(t, approved) {
  const dir = mkdtempSync(join(tmpdir(), 'backup-config-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'approved-config.sha256'); if (approved !== undefined) writeFileSync(file, approved);
  const bash = (script, env) => { const r = spawnSync('bash', ['-ec', script], { env: { PATH: `${dir}:${process.env.PATH}`, APPROVED: file, ...env }, encoding: 'utf8' }); return { ok: r.status === 0, out: r.stdout + r.stderr, stdout: r.stdout }; };
  return { dir, bash, check: env => bash(`${at('scripts/backup/config.sh')} check`, env), use: env => bash(`source ${at('scripts/backup/config.sh')}; use_config; echo "$PUBLIC_KEY $BUCKET $R2_ENDPOINT"`, env) };
}
const silent = (out, env) => { for (const v of Object.values(env)) if (v.length > 6) assert.ok(!out.includes(v.trim()), 'a value was printed'); };

test('[SR-30] the approved key, account and bucket are used, and nothing about them is printed', t => {
  const p = place(t, print(KEY, ACCOUNT, BUCKET) + '\n'), r = p.check(good);
  assert.ok(r.ok, r.out); silent(r.out, good);
  assert.equal(p.use(good).stdout.trim(), `${KEY} ${BUCKET} https://${ACCOUNT}.r2.cloudflarestorage.com`);
});

test('[SR-30] a missing, malformed or changed value stops the backup, whatever the old variables hold', t => {
  const p = place(t, print(KEY, ACCOUNT, BUCKET)), cases = {
    'no key': [{ BACKUP_PROD_PUBLIC_KEY: '' }, /public key is missing/], 'no account': [{ BACKUP_PROD_R2_ACCOUNT: '' }, /storage account is missing/], 'no bucket': [{ BACKUP_PROD_BUCKET: '' }, /bucket is missing/],
    'a line break after it': [{ BACKUP_PROD_BUCKET: BUCKET + '\n' }, /space or a line break/], 'not a key': [{ BACKUP_PROD_PUBLIC_KEY: 'ssh-ed25519AAAA' }, /does not look like one/],
    'the key that opens': [{ BACKUP_PROD_PUBLIC_KEY: 'AGE-SECRET-KEY-PQ-1MADEUPMADEUP' }, /must never be on GitHub/], 'an address as account': [{ BACKUP_PROD_R2_ACCOUNT: 'evil.example.com/x' }, /not a Cloudflare account ID/],
    'a path as bucket': [{ BACKUP_PROD_BUCKET: 'a/../b' }, /not a bucket's name/],
    'another key': [{ BACKUP_PROD_PUBLIC_KEY: KEY.slice(0, -1) + 'z' }, /not the one the owner approved/], 'another account': [{ BACKUP_PROD_R2_ACCOUNT: 'cd34'.repeat(8) }, /not the one the owner approved/], 'another bucket': [{ BACKUP_PROD_BUCKET: 'other-backups' }, /not the one the owner approved/] };
  for (const [why, [change, says]] of Object.entries(cases)) for (const go of [p.check, p.use]) {
    const env = { ...good, ...change, ...old }, r = go(env);
    assert.equal(r.ok, false, why); assert.match(r.out, says, why); assert.match(r.out, /No backup of production was made/, why); silent(r.out, env);
  }
});

test('[SR-30] a fingerprint that is empty, cut short or more than one line approves nothing', t => {
  const real = print(KEY, ACCOUNT, BUCKET);
  for (const [why, file] of Object.entries({ empty: '', short: real.slice(1), 'two lines': `${real}\n${print(KEY, ACCOUNT, 'other-backups')}`, words: 'TODO' })) assert.match(place(t, file).use({ ...good, ...old }).out, /not one SHA-256/, why);
  assert.equal(place(t).check(good).ok, false, 'no file');
});

test('until the owner has approved a fingerprint the backup runs as before, with the old variables only', t => {
  const p = place(t); assert.equal(p.use(old).stdout.trim(), 'age1old old-bucket https://oldaccount.r2.cloudflarestorage.com');
  assert.match(p.use({ ...good, OLD_PUBLIC_KEY: 'age1old' }).out, /Missing/);
});

test('the owner works the fingerprint out from the key that opens backups, and it is the one that is checked', t => {
  const p = place(t); writeFileSync(join(p.dir, 'age-keygen'), `#!/bin/sh\n[ "$(cat "$2")" = mine ] && echo ${KEY}\n`); chmodSync(join(p.dir, 'age-keygen'), 0o755);
  writeFileSync(join(p.dir, 'mine'), 'mine'); writeFileSync(join(p.dir, 'junk'), 'junk');
  const say = (file, typed) => p.bash(`printf '${typed}' | ${at('scripts/backup/config.sh')} calculate ${join(p.dir, file)}`, {});
  const r = say('mine', `${ACCOUNT}\\n${BUCKET}\\n`); assert.equal(r.stdout.trim(), print(KEY, ACCOUNT, BUCKET)); silent(r.out, good);
  assert.equal(say('junk', `${ACCOUNT}\\n${BUCKET}\\n`).ok, false); assert.equal(say('none', '').ok, false); assert.equal(say('mine', `x\\n${BUCKET}\\n`).ok, false);
});

// ----- the workflow
const job = n => flow.match(new RegExp(`\\n  ${n}:\\n[\\s\\S]*?(?=\\n  [a-z]+:\\n|\\n  # |$)`))[0], steps = j => j.split(/\n      - /).slice(1);
test('[SR-30] the configuration is checked before any step is given a password, and staging is given neither', () => {
  const all = steps(job('production')), check = all.findIndex(s => s.includes('id: config')), secret = all.findIndex(s => /BACKUP_PROD_(DB_PASSWORD|R2_KEY_ID|R2_SECRET)/.test(s));
  assert.ok(check > 0 && check < secret, 'the check comes first'); assert.match(all[check], /config\.sh check/); assert.doesNotMatch(all[check], /continue-on-error|\|\| true/);
  const run = all.find(s => s.includes('backup.sh')); assert.match(run, /source scripts\/backup\/config\.sh; use_config\n/);
  assert.equal((flow.match(/\bvars\./g) || []).length, 3); assert.equal((run.match(/steps\.config\.outputs\.mode == 'before' && vars\.\w+ \|\| ''/g) || []).length, 3, 'the old variables only before');
  assert.doesNotMatch(job('staging'), /vars\.|BACKUP_PROD|production-backup/);
  for (const n of ['production', 'monitor']) assert.match(job(n), /\n    environment: production-backup\n/);
});

test('[SR-31] the monitor is told in a job of its own, only after a good production backup', () => {
  const m = job('monitor'); assert.match(m, /\n    needs: production\n    if: needs\.production\.result == 'success'\n/);
  assert.doesNotMatch(m, /DB_PASSWORD|R2_|PUBLIC_KEY/); assert.doesNotMatch(job('production') + job('staging'), /MONITOR/);
});

// curl is the real one, sent to a server on this computer instead.
test('[SR-31] only a clear yes from the monitor counts, and its private address is never printed', async t => {
  const p = place(t), id = '01234567-89ab-cdef-0123-456789abcdef', url = `https://hc-ping.com/${id}`, asked = []; let answer = 200;
  const server = http.createServer((q, s) => { asked.push([q.method, q.url]); s.writeHead(answer, answer === 302 ? { location: 'http://127.0.0.1:1/' } : {}); s.end(); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const port = server.address().port, real = spawnSync('bash', ['-c', 'command -v curl'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(p.dir, 'curl'), `#!/bin/bash\na=("$@"); for i in "\${!a[@]}"; do a[$i]=\${a[$i]/https:\\/\\/hc-ping.com/http://127.0.0.1:\${TO:-${port}}}; [ "\${a[$i]}" != 4 ] || a[$i]=0; done\nexec ${real} "\${a[@]}"\n`); chmodSync(join(p.dir, 'curl'), 0o755);
  const tell = env => new Promise(done => { const c = spawn('bash', [at('scripts/backup/notify.sh')], { env: { PATH: `${p.dir}:${process.env.PATH}`, MONITOR_URL: url, ...env } }); let out = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); c.on('close', code => { assert.ok(!out.includes(id), 'its address was printed'); done({ ok: code === 0, out }); }); });
  assert.ok((await tell()).ok); assert.deepEqual(asked, [['GET', `/${id}`]]);
  for (const code of [302, 404, 500]) { answer = code; const r = await tell(); assert.equal(r.ok, false, String(code)); assert.match(r.out, /backup is stored, but the monitor was not told/); }
  assert.equal((await tell({ TO: '1' })).ok, false, 'nobody answers');
  const before = asked.length;
  for (const wrong of ['http://hc-ping.com/' + id, `https://evil.example/${id}`, url + '/../x', url + '\n', 'https://hc-ping.com/']) assert.equal((await tell({ MONITOR_URL: wrong })).ok, false, wrong);
  assert.equal((await tell({ MONITOR_URL: '' })).ok, false, 'required, and missing'); assert.ok((await tell({ MONITOR_URL: '', REQUIRED: 'no' })).ok, 'not set up yet');
  assert.equal(asked.length, before, 'nothing was sent anywhere');
});
