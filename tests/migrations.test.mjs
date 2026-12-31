// The files of the database's migrations are in order, have not changed since they ran, and the record says what it knows and no
// more (supabase/tracking/db.mjs, docs/DATABASE-MIGRATIONS.md). What its SQL does in a database: supabase/tests/tracking.sh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { add, applySql, baselineSql, deployed, difference, doubts, fingerprint, load, pending, problems, readAnswer, status, verifySql } from '../supabase/tracking/db.mjs';

const whole = load(), good = '-- A new table for the tests, run it any time before the app.\ncreate table public.a (id int);\n';
// The made-up cases below start from the first 63, so a migration added since does not take their "next" number.
const upTo = (r, last) => {
  const keep = v => v.slice(0, 4) <= last, only63 = o => Object.fromEntries(Object.entries(o).filter(([k]) => keep(k)));
  return { ...r, files: r.files.filter(keep), text: only63(r.text), manifest: only63(r.manifest), touched: only63(r.touched),
    staging: r.staging && { ...r.staging, history: (r.staging.history || []).filter(keep), log: (r.staging.log || []).filter(l => keep(l.version)) },
    // As it was before its first record (31 December 2026): only what was known from before.
    production: r.production && { environment: 'production', exceptions: {}, reported: only63(r.production.reported || {}) } };
};
const real = upTo(whole, '0063');
// The real files, with more of them or something changed.
function code({ more = {}, change = {}, without = [], manifest = {}, ...env } = {}) {
  const text = { ...real.text, ...more, ...change }; for (const f of without) delete text[f];
  const files = Object.keys(text).sort(), touched = { ...real.touched }, m = structuredClone(real.manifest);
  for (const [f, s] of Object.entries(more)) { const v = f.slice(0, 4); m[v] ||= { file: f, sha256: fingerprint(s) }; touched[v] ||= { all: 1, standing: 1, by: [] }; }
  return { ...real, files, text, touched, manifest: { ...m, ...manifest }, ...env };
}
const only = (r, re) => { const p = problems(r); assert.equal(p.length, 1, p.join('\n')); assert.match(p[0], re); };

test('the migrations are in order, and none has changed since it was recorded', () => assert.deepEqual(problems(whole), []));

test('the first 63 stay as they were on the day they were recorded', () => {
  const first = Object.entries(real.manifest).filter(([v]) => v <= '0063');
  assert.equal(first.length, 63);
  // Changes only with the owner's yes, for the reason written beside that file (docs/DATABASE-MIGRATIONS.md, section 6).
  assert.equal(fingerprint(first.map(([v, e]) => `${v} ${e.file} ${e.sha256}`).join('\n')), 'f9156663cb6eb1bf6477033737637019e36fb159102ac78a222c98102fe1805c');
});

test('a new migration in order is accepted', () => assert.deepEqual(problems(code({ more: { '0064_new.sql': good } })), []));

test('a wrong name, a number used twice and a gap are found', () => {
  only(code({ more: { '0064_New-table.sql': good }, manifest: { '0064': undefined } }).files.length && { ...real, files: [...real.files, 'notes.sql'], text: { ...real.text, 'notes.sql': '' } }, /named 0064_what_it_does/);
  assert.match(problems({ ...real, files: [...real.files, '0063_other.sql'].sort(), text: { ...real.text, '0063_other.sql': good } }).join('\n'), /0063: two files have this number/);
  only(code({ more: { '0065_new.sql': good } }), /There is no 0064/);
});

test('a missing, renamed or changed file is found, and one that has run has to be put back', () => {
  assert.match(problems(code({ without: ['0030_round_lock.sql'] })).join('\n'), /0030: migrations\.json names 0030_round_lock\.sql, which is not there/);
  only(code({ manifest: { '0030': { ...real.manifest['0030'], file: '0030_other.sql' } } }), /0030: renamed/);
  only(code({ change: { '0030_round_lock.sql': real.text['0030_round_lock.sql'] + ' ' } }), /0030: .* was changed\. It has already run somewhere: put it back/);
  only({ ...code({ more: { '0064_new.sql': good } }), text: { ...real.text, '0064_new.sql': good + 'select 1;' } }, /0064: .* was changed\. Run: npm run db:add/);
});

test('a new migration is not accepted without its record, its state or a way to undo it', () => {
  const r = code({ more: { '0064_new.sql': good } });
  only({ ...r, manifest: real.manifest }, /0064: not in migrations\.json/);
  only({ ...r, touched: real.touched }, /0064: state\.txt does not have it/);
  only({ ...r, touched: { ...r.touched, '0064': { all: 0, standing: 0, by: [] } } }, /leaves nothing that can be checked/);
  only(code({ more: { '0064_new.sql': 'create table public.a (id int);' } }), /first line says what it does/);
  for (const s of ['begin;\nselect 1;\ncommit;', 'create index concurrently x on public.games (id);', 'vacuum public.games;']) only(code({ more: { '0064_new.sql': good + s } }), /all or nothing/);
  only(code({ more: { '0064_new.sql': good + "insert into supabase_migrations.schema_migrations (version) values ('0064');" } }), /does not write its own record/);
  assert.deepEqual(problems(code({ more: { '0064_new.sql': good + 'create function public.f() returns void language plpgsql as $$\nbegin\n  perform 1;\nend $$; -- begin;' } })), [], 'the begin of a function is not one');
});

test('db:add writes down new files, and never a changed one that has run', () => {
  const r = code({ more: { '0064_new.sql': good } }), before = { ...r, manifest: real.manifest };
  assert.deepEqual(add(before).done, ['0064']); assert.equal(add(before).next['0064'].sha256, fingerprint(good));
  const f = '0030_round_lock.sql', changed = code({ change: { [f]: 'x' } });
  assert.ok(deployed(changed, '0030')); assert.deepEqual(add(changed).done, []); assert.equal(add(changed).next['0030'].sha256, real.manifest['0030'].sha256);
  const later = { ...r, text: { ...r.text, '0064_new.sql': good + ' ' } };
  assert.deepEqual(add(later).done, ['0064'], 'not run anywhere yet');
  assert.deepEqual(add({ ...later, staging: { ...real.staging, history: [...Object.keys(real.manifest), '0064'] } }).done, [], 'run on staging');
});

test('a correction keeps the old fingerprint and says why', () => {
  const e = real.manifest['0030'], f = e.file, s = real.text[f] + '\n-- corrected', now = { file: f, sha256: fingerprint(s) };
  assert.match(problems(code({ change: { [f]: s }, manifest: { '0030': { ...now, was: [e.sha256] } } })).join(), /the reason \(why\)/);
  assert.deepEqual(problems(code({ change: { [f]: s }, manifest: { '0030': { ...now, was: [e.sha256], why: 'A name in a comment' } } })), []);
});

// ----- what is known about a database
const all = Object.keys(real.manifest), log = all.map(v => ({ version: v, event: 'baseline', print: real.manifest[v].sha256.slice(0, 12), at: '2026-12-27T00:00Z' }));
const seen = { at: '2026-12-27T00:00Z', postgres: '17', expected: all.at(-1), things: 9, missing: [], changed: [], extra: [], exceptions_wrong: [] };
const staging = more => ({ environment: 'staging', exceptions: {}, history: all, log, verified: seen, ...more });

test('a database that is up to date leaves nothing to do; one behind says what is pending', () => {
  const r = { ...real, staging: staging() };
  assert.deepEqual(doubts(r, 'staging'), []); assert.deepEqual(pending(r, 'staging'), []);
  const next = { ...code({ more: { '0064_new.sql': good } }), staging: staging() };
  assert.deepEqual(pending(next, 'staging'), ['0064']); assert.deepEqual(doubts(next, 'staging'), []);
  assert.match(status(next), /Pending: 0064/); assert.match(status(next), /To do: staging: npm run db:apply; production, by the owner: 0064/);
});

test('every way the record can be wrong stops, and is said', () => {
  const say = more => doubts({ ...real, staging: staging(more) }, 'staging').join('\n');
  assert.match(say({ history: null, log: [] }), /no record of its migrations/);
  assert.match(say({ history: all.filter(v => v !== '0040'), log: log.filter(l => l.version !== '0040') }), /0040 is missing, though later ones are recorded/);
  assert.match(say({ history: [...all, '9999'] }), /9999 is recorded there, and this copy of the code does not have it/);
  assert.match(say({ log: log.filter(l => l.version !== '0040') }), /0040 is in the history, and the log does not know it/);
  assert.match(say({ history: all.slice(0, -1) }), /0063 is in the log as run, and not in the history/);
  assert.match(say({ log: log.map(l => (l.version === '0040' ? { ...l, print: 'ffffffffffff' } : l)) }), /0040: the file is not the one that was recorded/);
  assert.match(say({ log: [...log, { version: '0064', event: 'started', print: 'x' }] }), /0064 was started and not finished/);
  assert.equal(say({ log: [...log, { version: '0064', event: 'started', print: 'x' }, { version: '0064', event: 'failed', print: 'x' }] }), '');
  for (const [k, re] of [['missing', /not there: rule a\.b/], ['changed', /different: rule a\.b/], ['extra', /not from any migration: rule a\.b/]]) assert.match(say({ verified: { ...seen, [k]: ['rule a.b'] } }), re);
});

test('the history and the state are told apart, and production is never called verified', () => {
  const s = status({ ...real, staging: staging({ verified: { ...seen, changed: ['rule a.b'] } }) });
  assert.match(s, /History \(what is recorded\): 0063, 63 migrations: 63 in the first record, 0 run and recorded since/);
  assert.match(s, /State \(what is really there\): DIFFERENT in 1/);
  assert.match(s, /PRODUCTION \(not read now: what is known from before\)[\s\S]*Verified: no\./);
  assert.match(status(real), /Only reported by the owner: .*0063/);
});

test('an answer is only taken from the right database, for the newest code, and names what differs', () => {
  const a = { environment: 'staging', at: 'x', postgres: '17', expected: all.at(-1), things: 1, differs: {}, exceptions_wrong: [], history: all.join(), log: `0001/baseline/${real.manifest['0001'].sha256.slice(0, 12)}/x` }, r = { ...real, staging: staging() };
  assert.throws(() => readAnswer(r, 'staging', { ...a, environment: 'not staging' }), /not from staging/);
  assert.throws(() => readAnswer(r, 'staging', { ...a, expected: '0001' }), /Ask again/);
  assert.equal(readAnswer(r, 'staging', a).history.length, all.length);
  const rules = real.lines.filter(l => l.startsWith('rule ')), name = rules[0].split('|')[0];
  const read = readAnswer(r, 'staging', { ...a, differs: { rule: [...rules.slice(2), name + '|000000000000', 'rule x.y|1'] } }).verified;
  assert.deepEqual([read.changed, read.missing, read.extra], [[name], [rules[1].split('|')[0]], ['rule x.y']]);
  assert.deepEqual(readAnswer(r, 'staging', { ...a, differs: { rule: null } }).verified.missing.length, rules.length, 'a kind that is gone altogether');
  assert.deepEqual(difference(['a|1'], ['a|1']), { missing: [], changed: [], extra: [] });
});

test('nothing it prints can change production, and only staging’s own SQL is printed at all', () => {
  for (const f of [() => baselineSql(real, 'production', 'x', 'y'), () => applySql(real, 'production', 'x'), () => verifySql(real, 'production')]) assert.throws(f, /owner’s own approval/);
  assert.throws(() => verifySql(real, 'prod'), /Which database/);
  const next = { ...code({ more: { '0064_new.sql': good } }), staging: staging() };
  for (const s of [baselineSql({ ...real, staging: { exceptions: {} } }, 'staging', 'x', 'y'), applySql(next, 'staging', 'x')]) assert.match(s, /this is not staging/);
  assert.match(verifySql(real), /^--.*\nbegin read only;/);
  // It reads files and prints: no address, key or connection of any database.
  assert.doesNotMatch(readFileSync(new URL('../supabase/tracking/db.mjs', import.meta.url), 'utf8'), /qkgsvnqnutechuoaklic|postgres(ql)?:\/\/|process\.env|fetch\(|node:(net|http|https|tls)/);
});

test('nothing is run out of order, twice, without a first record or from files that are not in order', () => {
  const next = code({ more: { '0064_new.sql': good } });
  assert.throws(() => applySql({ ...next, staging: staging({ history: null }) }, 'staging', 'x'), /no first record/);
  assert.throws(() => applySql({ ...real, staging: staging() }, 'staging', 'x'), /Nothing is waiting/);
  assert.throws(() => applySql({ ...next, staging: staging({ history: all.filter(v => v !== '0040') }) }, 'staging', 'x'), /Out of order: staging has 0063 but not 0040/);
  assert.throws(() => applySql({ ...next, staging: staging({ history: [...all, '9999'] }) }, 'staging', 'x'), /does not\. Get the newest code/);
  assert.throws(() => applySql({ ...code({ more: { '0065_new.sql': good } }), staging: staging() }, 'staging', 'x'), /There is no 0064/);
  assert.throws(() => baselineSql({ ...real, staging: staging() }, 'staging', 'x', 'y'), /already has its first record/);
});

// ----- production: two steps, each with the owner's own words, and nothing is printed for the second before the first is clean
const approved = 'Owner, made up for the tests: yes to this one', prod = more => ({ ...real, production: { exceptions: {}, reported: real.production.reported, history: null, log: [], verified: seen, ...more } });
test('production: reading and recording are approved apart, and a difference stops the record', () => {
  assert.match(verifySql(real, 'production', { approved }), /made up for the tests[\s\S]*begin read only;/); assert.throws(() => verifySql(real, 'production', { approved: 'ok' }), /owner’s own approval/, 'one word is no approval');
  assert.throws(() => baselineSql(real, 'production', 'x', 'y', { approved }), /Read production first/); assert.throws(() => baselineSql(prod({ verified: { ...seen, expected: '0062' } }), 'production', 'x', 'y', { approved }), /for the newest migration/);
  for (const k of ['missing', 'changed', 'extra']) assert.throws(() => baselineSql(prod({ verified: { ...seen, [k]: ['rule a.b'] } }), 'production', 'x', 'y', { approved }), /not what the migrations say[\s\S]*rule a\.b/, k);
  assert.throws(() => baselineSql(prod(), 'production', 'x', 'y'), /owner’s own approval/); const sql = baselineSql(prod(), 'production', 'x', 'y', { approved }); assert.match(sql, /this is not production/); assert.match(sql, /Approved: Owner, made up for the tests/); assert.doesNotMatch(sql, /this is not staging/);
  assert.throws(() => applySql({ ...code({ more: { '0064_new.sql': good } }), production: prod().production }, 'production', 'x', { approved }), /no first record yet/);
});

test('production: what was read, what was only reported, and what is meant to differ are told apart', () => {
  const a = { environment: 'production', at: '2026-12-30T00:00Z', postgres: '17', expected: all.at(-1), things: 1, differs: { flag: ['flag x|1'] }, exceptions_wrong: [], history: null, log: null }, got = readAnswer(real, 'production', a);
  assert.deepEqual(got.reported, real.production.reported, 'what was reported is kept'); assert.match(status({ ...real, production: got }), /PRODUCTION \(read 2026-12-30[\s\S]*Only reported by the owner[\s\S]*Verified: NOT as the code says[\s\S]*flag x/);
  assert.match(status(prod({ exceptions: { 'flag x': { is: '1', why: 'Agreed by the owner' } } })), /Verified: the same as the code[\s\S]*Known difference: flag x\. Agreed by the owner/);
  assert.throws(() => readAnswer(real, 'production', { ...a, environment: 'not production' }), /not from production/);
});
