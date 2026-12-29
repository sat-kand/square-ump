// scripts/backup/open.sh: where an opened backup goes, and what cleaning up may remove. Docker and age are stand-ins here
// (a "container" is a file), so this runs anywhere; scripts/backup/test.sh does the same with the real ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/backup/open.sh', import.meta.url));
const root = fileURLToPath(new URL('..', import.meta.url));

const DOCKER = `#!/usr/bin/env bash
s=$STATE; mkdir -p "$s/c"
fails() { [[ " \${FAIL:-} " == *" $1 "* ]]; }
case "$1" in
  info) ! fails info;;
  image) exit 0;;
  container) [ -e "$s/c/$3" ];;
  ps) fails ps && exit 1; shift 2; for f in "$s"/c/*; do [ -e "$f" ] || continue; all=1; prev=
        for a in "$@"; do [ "$prev" != --filter ] || grep -qxF -- "\${a#label=}" "$f" || all=; prev=$a; done; [ -z "$all" ] || basename "$f"; done; exit 0;;
  rm) shift; fails rm && exit 1; echo "rm $*" >> "$s/log"; for a in "$@"; do case $a in -*) ;; *) rm -f "$s/c/$a";; esac; done;;
  run) shift; name=; labels=(); while [ $# -gt 0 ]; do case $1 in --name) name=$2; shift;; --label) labels+=("$2"); shift;; esac; shift; done
       [ ! -e "$s/c/$name" ] || exit 1; printf '%s\\n' \${labels[@]+"\${labels[@]}"} > "$s/c/$name"; ! fails run;;
  cp) exit 0;;
  exec) case "$*" in
          *pg_tables*) echo 0;;
          *pg_restore*) [ -z "\${HANG:-}" ] || { touch "$s/hanging"; /bin/sleep 30; }; ! fails restore;;
          *) cat >/dev/null 2>&1; true;;
        esac;;
esac
`;
const AGE = `#!/usr/bin/env bash
# age -d -i <key> -o <out> <file>
[ "$(cat "$3")" = good ] && cp "$6" "$5"
`;

// A computer of its own for each test: a home folder, a backup file and the two stand-ins.
function computer(t, entries = { 'public.dump': 'P', 'auth.dump': 'A', 'fingerprint.txt': 'F', 'logos/tst/a1.webp': 'pic' }) {
  const dir = mkdtempSync(join(tmpdir(), 'open-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const d of ['bin', 'home', 'in/logos/tst', 'state/c']) mkdirSync(join(dir, d), { recursive: true });
  for (const [name, body] of [['docker', DOCKER], ['age', AGE], ['sleep', '#!/bin/sh\n']]) { writeFileSync(join(dir, 'bin', name), body); chmodSync(join(dir, 'bin', name), 0o755); }
  for (const [name, body] of Object.entries(entries)) writeFileSync(join(dir, 'in', name), body);
  execFileSync('tar', ['-C', join(dir, 'in'), '-cf', join(dir, 'file.tar.age'), '.']);
  writeFileSync(join(dir, 'key'), 'good'); writeFileSync(join(dir, 'bad-key'), 'bad');
  const folder = join(dir, 'home', '.square-ump-restore');
  const env = extra => ({ PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: join(dir, 'home'), STATE: join(dir, 'state'), ...extra });
  const run = (args, extra) => { const r = spawnSync('bash', [script, ...args], { cwd: dir, env: env(extra), encoding: 'utf8' }); return { ok: r.status === 0, out: r.stdout + r.stderr }; };
  return {
    dir, folder, env, run,
    open: extra => run(['file.tar.age', 'key'], extra),
    close: extra => run(['--close'], extra),
    containers: () => readdirSync(join(dir, 'state/c')).sort(),
    someoneElses: (name, labels = '') => writeFileSync(join(dir, 'state/c', name), labels),
  };
}
const mode = p => statSync(p).mode & 0o777;

test('[SR-29] a backup opens into a folder only its owner can read, and closing leaves nothing, however often', t => {
  const c = computer(t);
  c.someoneElses('unrelated', 'square-ump.restore=ffffffffffffffffffffffffffffffff\n');
  const r = c.open();
  assert.ok(r.ok, r.out);
  assert.equal(mode(c.folder), 0o700);
  assert.equal(mode(join(c.folder, 'public.dump')) & 0o077, 0);
  assert.equal(readFileSync(join(c.folder, 'logos/tst/a1.webp'), 'utf8'), 'pic');
  assert.deepEqual(readdirSync(c.folder).sort(), ['.square-ump-restore', 'auth.dump', 'fingerprint.txt', 'logos', 'public.dump']);
  assert.match(c.open().out, /already open/);
  for (let i = 0; i < 2; i++) { const x = c.close(); assert.ok(x.ok, x.out); }
  assert.ok(!existsSync(c.folder));
  assert.deepEqual(c.containers(), ['unrelated']);
  assert.match(readFileSync(join(c.dir, 'state/log'), 'utf8'), /^rm -f -v /m);      // its data volume goes too
});

test('[SR-29] every failure leaves no folder and no container', t => {
  const failures = {
    'a wrong key': c => c.run(['file.tar.age', 'bad-key']),
    'a damaged archive': c => { writeFileSync(join(c.dir, 'file.tar.age'), 'not a tar'.repeat(200)); return c.open(); },
    'Docker not starting the database': c => c.open({ FAIL: 'run' }),
    'the restore failing': c => c.open({ FAIL: 'restore' }),
  };
  for (const [name, go] of Object.entries(failures)) {
    const c = computer(t), r = go(c);
    assert.ok(!r.ok, name);
    assert.ok(!existsSync(c.folder), `${name}: ${r.out}`);
    assert.deepEqual(c.containers(), [], name);
  }
});

test('[SR-29] an archive holding a link, a stray file or too little is not opened', t => {
  const stray = computer(t, { 'public.dump': 'P', 'auth.dump': 'A', '.square-ump-restore': 'x' });
  assert.match(stray.open().out, /does not belong/);
  const short = computer(t, { 'public.dump': 'P' });
  assert.match(short.open().out, /not a complete backup/);
  const linked = computer(t);
  symlinkSync('/etc', join(linked.dir, 'in/logos/out'));
  execFileSync('tar', ['-C', join(linked.dir, 'in'), '-cf', join(linked.dir, 'file.tar.age'), '.']);
  assert.match(linked.open().out, /a link or a special file/);
  for (const c of [stray, short, linked]) assert.ok(!existsSync(c.folder));
});

test('[SR-29] unsafe places are refused, and nothing that was there is touched', t => {
  const c = computer(t), at = (name, extra = {}) => c.open({ OPENED: name, ...extra });
  mkdirSync(join(c.dir, 'mine')); writeFileSync(join(c.dir, 'mine/keep'), 'k');
  mkdirSync(join(c.dir, 'empty'));
  mkdirSync(join(c.dir, 'repo/.git'), { recursive: true });
  symlinkSync(join(c.dir, 'mine'), join(c.dir, 'link'));
  symlinkSync(join(c.dir, 'repo'), join(c.dir, 'to-repo'));
  for (const [place, why] of [[join(c.dir, 'mine'), /was not made by open\.sh/], [join(c.dir, 'empty'), /was not made by open\.sh/], [join(c.dir, 'link'), /is a link/], [join(c.dir, 'link') + '/', /is a link/],
    [join(c.dir, 'repo/opened'), /Git folder/], [join(c.dir, 'to-repo/opened'), /Git folder/], [join(root, 'opened-backup-test'), /inside this project/], [join(c.dir, 'no/such'), /does not exist/], ['/', /not a safe folder/]]) {
    const r = at(place);
    assert.ok(!r.ok, place); assert.match(r.out, why, place);
  }
  for (const place of [join(c.dir, 'mine'), join(c.dir, 'empty'), join(c.dir, 'link')]) assert.ok(!c.run(['--close'], { OPENED: place }).ok, place);
  assert.equal(readFileSync(join(c.dir, 'mine/keep'), 'utf8'), 'k');
  assert.ok(existsSync(join(c.dir, 'empty')) && existsSync(join(c.dir, 'link')));
  assert.deepEqual(c.containers(), []);
});

test('[SR-29] a container that already has the name is left alone', t => {
  const c = computer(t);
  c.someoneElses('square-ump-restore');
  assert.match(c.open().out, /already there/);
  assert.match(c.close().out, /LEFT ALONE: a container named square-ump-restore/);
  assert.deepEqual(c.containers(), ['square-ump-restore']);
  assert.ok(!existsSync(c.folder));
});

test('[SR-29] --close removes the containers of its own session only', t => {
  const c = computer(t);
  const theirs = `square-ump.restore=${'f'.repeat(32)}\nsquare-ump.restore.folder=${c.folder}\n`;
  c.someoneElses('another-session', theirs);                                  // names the same folder, another session
  assert.ok(c.open().ok);
  const r = c.close();
  assert.ok(r.ok, r.out);
  assert.deepEqual(c.containers(), ['another-session']);
  assert.ok(c.close().ok);                                                    // and with no session here, none is touched
  assert.deepEqual(c.containers(), ['another-session']);
});

// Ctrl-C reaches the script and whatever it is running; kill -9 gives it no chance to tidy up.
async function cutOff(c, signal) {
  const child = spawn('bash', [script, 'file.tar.age', 'key'], { cwd: c.dir, env: c.env({ HANG: '1' }), detached: true, stdio: 'ignore' });
  const ended = new Promise(done => child.on('exit', done));
  while (!existsSync(join(c.dir, 'state/hanging'))) await new Promise(done => setTimeout(done, 20));
  process.kill(-child.pid, signal);
  await ended;
}

test('[SR-29] an interrupted opening cleans up after itself', async t => {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    const c = computer(t);
    await cutOff(c, signal);
    assert.ok(!existsSync(c.folder), signal);
    assert.deepEqual(c.containers(), [], signal);
  }
});

test('[SR-29] an opening that was killed is found, and --close recovers it', async t => {
  const c = computer(t);
  await cutOff(c, 'SIGKILL');
  assert.ok(existsSync(join(c.folder, 'public.dump')));
  assert.match(c.open().out, /cut off: run open\.sh --close/);
  const r = c.close();
  assert.ok(r.ok, r.out);
  assert.ok(!existsSync(c.folder));
  assert.deepEqual(c.containers(), []);
});

test('[SR-29] with Docker stopped or failing, the unlocked files still go, and a later --close finishes', t => {
  for (const FAIL of ['info', 'ps', 'rm']) {
    const c = computer(t);
    assert.ok(c.open().ok);
    assert.ok(!c.close({ FAIL }).ok, FAIL);
    assert.deepEqual(readdirSync(c.folder), ['.square-ump-restore'], FAIL);
    assert.ok(c.close().ok, FAIL);
    assert.ok(!existsSync(c.folder));
    assert.deepEqual(c.containers(), []);
  }
});
