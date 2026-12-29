// Which migrations each database has had. docs/DATABASE-MIGRATIONS.md explains it; the commands are npm run db:… (package.json).
// It never connects to anything: it checks files, and prints SQL for a person to run in the Supabase SQL editor. It has no way to
// a real database. For production it prints nothing without the owner's own words of approval, which it writes into the SQL and its record.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const HERE = new URL('..', import.meta.url).pathname;                                     // the supabase folder
const md5 = s => createHash('md5').update(s).digest('hex'), lit = s => (s == null ? 'null' : `'${String(s).replaceAll("'", "''")}'`);
export const fingerprint = s => createHash('sha256').update(s).digest('hex');
// Characters compared by their bytes, as `collate "C"` does.
const sorted = a => [...a].sort((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y)));
const json = p => JSON.parse(readFileSync(p, 'utf8'));

// ----- the files
export function load(root = HERE) {
  const files = readdirSync(root + 'migrations').filter(f => !f.startsWith('.')).sort();
  const state = existsSync(root + 'tests/state.txt') ? readFileSync(root + 'tests/state.txt', 'utf8').split('\n').filter(l => l && !l.startsWith('--')) : [];
  const env = n => (existsSync(`${root}environments/${n}.json`) ? json(`${root}environments/${n}.json`) : null);
  return { root, files, text: Object.fromEntries(files.map(f => [f, readFileSync(`${root}migrations/${f}`, 'utf8')])), manifest: json(root + 'migrations.json'),
    lines: state.filter(l => /^\d{4} /.test(l) && !/^\d{4} gone /.test(l)).map(l => l.slice(5)),
    touched: Object.fromEntries(state.filter(l => l.startsWith('touched ')).map(l => { const m = l.match(/^touched (\d{4}): (\d+), standing (\d+)(?:, the rest replaced by (.+))?$/); return [m[1], { all: +m[2], standing: +m[3], by: (m[4] || '').split(' ').filter(Boolean) }]; })),
    staging: env('staging'), production: env('production') };
}

const LAST_OLD = 63;       // up to here the files are from before the rules below
/** Everything wrong with the files, in plain words. Empty: they are in order. */
export function problems(r) {
  const out = [], seen = new Map(), at = v => r.manifest[v];
  r.files.forEach(f => {
    const m = f.match(/^(\d{4})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/);
    if (!m) { out.push(`${f}: a migration is named 0064_what_it_does.sql (four figures, small letters, underscores)`); return; }
    if (seen.has(m[1])) out.push(`${m[1]}: two files have this number, ${seen.get(m[1])} and ${f}`); else seen.set(m[1], f);
  });
  [...seen.keys()].sort().forEach((v, i) => { const want = String(i + 1).padStart(4, '0'); if (v !== want && !out.some(x => x.startsWith('There is no'))) out.push(`There is no ${want}: the numbers have no gaps`); });
  const listed = Object.keys(r.manifest);
  if (listed.join() !== [...listed].sort().join()) out.push('migrations.json is not in order');
  for (const v of listed) if (!seen.has(v)) out.push(`${v}: migrations.json names ${at(v).file}, which is not there`);
  for (const [v, f] of seen) {
    const e = at(v), s = r.text[f];
    if (!e) { out.push(`${v}: not in migrations.json yet. Run: npm run db:add`); continue; }
    if (e.file !== f) out.push(`${v}: renamed. migrations.json says ${e.file}`);
    if (e.sha256 !== fingerprint(s)) out.push(`${v}: ${f} was changed. ${deployed(r, v) ? 'It has already run somewhere: put it back, and make the change in a new migration' : 'Run: npm run db:add'}`);
    if (e.was && !(Array.isArray(e.was) && e.was.length && e.why)) out.push(`${v}: a corrected file keeps its old fingerprints (was) and the reason (why)`);
    if (!r.touched[v]) out.push(`${v}: state.txt does not have it. Run: supabase/tests/run-rls.sh --state > supabase/tests/state.txt`);
    else if (!r.touched[v].all) out.push(`${v}: it leaves nothing that can be checked afterwards. Add a "data ${v}: …" line to supabase/tests/state.sql`);
    if (+v <= LAST_OLD) continue;
    if (!/^--\s*\S.{20,}/.test(s)) out.push(`${v}: the first line says what it does and when to run it`);
    const code = s.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, "''").replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const own = code.match(/^\s*(begin|commit|rollback|start transaction|savepoint)\b/im) || code.match(/\b(concurrently|vacuum|alter\s+system|create\s+database)\b/i);
    if (own) out.push(`${v}: "${own[0].trim()}" cannot be undone together with the rest. A migration runs as one step, all or nothing`);
    if (/\b(supabase_migrations|release_log)\b/i.test(code)) out.push(`${v}: a migration does not write its own record`);
  }
  for (const v of Object.keys(r.touched)) if (!seen.has(v)) out.push(`state.txt has ${v}, which is not a migration`);
  return out;
}
const recorded = e => (e && e.history ? e.history : []);
export const deployed = (r, v) => recorded(r.staging).includes(v) || !!(r.production && r.production.reported && r.production.reported[v]);

// ----- what a database should look like
const kind = l => l.split(' ')[0], key = l => (l.startsWith('rights ') ? l.slice(0, l.indexOf(':')) : l.slice(0, l.indexOf('|')));
export const digests = lines => { const by = {}; for (const l of sorted(lines)) (by[kind(l)] ||= []).push(l); return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, md5(v.join('\n'))])); };
const query = (r, f) => readFileSync(`${r.root}tests/${f}`, 'utf8').replace(/^\s*--.*$/gm, '').replace(/\s+--[^'\n]*$/gm, '').replace(/;\s*$/, '').replace(/\n\s*\n/g, '\n').trim();
/** The state of the database asking, as rows of text. Needs an empty search_path. */
const stateNow = r => `(select line from (${query(r, 'state.sql')}) a union all select 'rights ' || line from (${query(r, 'access-list.sql')}) b)`;
/** exceptions: { thing: { is, why, conflict? } }, what is known to differ in one environment. conflict: the migration whose effect should be there and is not. */
const compare = (r, exceptions) => {
  const known = Object.keys(exceptions || {}), want = digests(r.lines.filter(l => !known.includes(key(l))));
  return `now(line, kind, thing) as materialized (select line, split_part(line, ' ', 1), case when line like 'rights %' then split_part(line, ':', 1) else split_part(line, '|', 1) end from ${stateNow(r)} s),
meant(thing, is_now) as (select * from (values ${known.map(k => `(${lit(k)}, ${lit(exceptions[k].is)})`).join(', ') || '(null, null)'}) m where column1 is not null),
want(kind, sum) as (values ${Object.entries(want).map(([k, v]) => `(${lit(k)}, ${lit(v)})`).join(', ')}),
have(kind, sum, lines) as (select kind, md5(string_agg(line, E'\\n' order by line collate "C")), json_agg(line order by line collate "C") from now where thing not in (select thing from meant) group by kind),
differs(kind, lines) as (select coalesce(w.kind, h.kind), h.lines from want w full join have h on h.kind = w.kind where w.sum is distinct from h.sum),
wrong_exception(thing) as (select m.thing from meant m where not exists (select 1 from now n where n.thing = m.thing and right(n.line, -length(n.thing) - 1) = m.is_now))`;
};
/** For lines read from a database (all of one kind): what is missing, different and extra beside what is expected. */
export function difference(expected, actual) {
  const e = new Map(expected.map(l => [key(l), l])), a = new Map(actual.map(l => [key(l), l]));
  return { missing: [...e.keys()].filter(k => !a.has(k)), changed: [...e].filter(([k, l]) => a.has(k) && a.get(k) !== l).map(([k]) => k), extra: [...a.keys()].filter(k => !e.has(k)) };
}

// ----- the SQL to paste
const ENVIRONMENTS = ['staging', 'production'];
// Something only staging has, so its SQL stops by itself anywhere else, whatever tab it is pasted in.
const PLACE = { staging: { sql: "exists (select 1 from public.associations where id = 'testassoc') and exists (select 1 from public.people where email like '%@thirdumpire.test')", ref: 'vziphltqtkuzlpltudqy' } };
PLACE.production = { sql: `exists (select 1 from public.associations) and not exists (select 1 from public.associations where id = 'testassoc') and not exists (select 1 from public.people where email like '%@thirdumpire.test')` };
const known = env => { if (!ENVIRONMENTS.includes(env)) throw new Error(`Which database? One of: ${ENVIRONMENTS.join(', ')}`); };
// Production: only with what the owner wrote to approve this one thing. It is no lock (the SQL still has to be pasted by the owner, who alone can
// sign in there): it makes the approval part of the SQL and of the record.
const approvedFor = (env, words) => { known(env); if (env === 'production' && !/\S.{14,}/.test(words || '')) throw new Error('Production waits for the owner’s own approval of this one thing: give the words with --approved "…" (docs/DATABASE-MIGRATIONS.md, sections 9 and 10).'); };
const by = (env, words) => (env === 'production' ? `\n-- For the owner alone to paste, in production's SQL editor. Approved with the words: ${words.replace(/\s+/g, ' ')}` : '');
const stop = (test, words) => `  if ${test} then raise exception 'STOPPED, nothing was changed: %', ${words}; end if;`;
const here = env => stop(`not (${PLACE[env].sql})`, lit(`this is not ${env}`));

/** Read-only: the state, the history and the log of the database it is run in, as one line of JSON. */
export function verifySql(r, env = 'staging', { approved } = {}) {
  approvedFor(env, approved);
  const ex = (r[env] && r[env].exceptions) || {};
  return `-- Reads ${env} and changes nothing: names, fingerprints and counts, no person's details. Copy the answer into a file, then: npm run db:verify -- ${env} --answer <file>${by(env, approved)}
begin read only;
set local search_path = '';
with ${compare(r, ex)}
select json_build_object('environment', case when ${PLACE[env].sql} then ${lit(env)} else 'not ${env}' end, 'at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'), 'postgres', current_setting('server_version'), 'expected', ${lit(last(r))},
  'things', (select count(*) from now), 'differs', (select coalesce(json_object_agg(kind, lines), '{}') from differs), 'exceptions_wrong', (select coalesce(json_agg(thing), '[]') from wrong_exception),
  'history', case when to_regclass('supabase_migrations.schema_migrations') is not null then (xpath('/table/row/v/text()', query_to_xml('select string_agg(version, '','' order by version) as v from supabase_migrations.schema_migrations', false, false, '')))[1]::text end,
  'log', case when to_regclass('release_log.entries') is not null then (xpath('/table/row/v/text()', query_to_xml('select string_agg(concat_ws(''/'', version, event, left(sha256, 12), to_char(at at time zone ''UTC'', ''YYYY-MM-DD"T"HH24:MI"Z"'')), '','' order by id) as v from release_log.entries', false, false, '')))[1]::text end) as answer;
commit;
`;
}
const last = r => Object.keys(r.manifest).at(-1);
const entry = (v, e, commit, event, evidence, note) => `(${[v, e.file, e.sha256, commit, event, evidence, note].map(lit).join(', ')})`;
const LOG = 'insert into release_log.entries (version, file, sha256, commit, event, evidence, note) values\n';
const matches = (r, ex) => `do $verify$ declare bad text; begin
  with ${compare(r, ex)}
  select string_agg(x, ', ') into bad from (select 'kind "' || kind || '"' from differs union all select thing from wrong_exception) q(x);
${stop('bad is not null', `'the database is not what the migrations say it should be: ' || bad || '. Run db:verify to see what differs'`)}
end $verify$;`;

/** The first record of a database that had its migrations by hand. Only when what is there is exactly what they leave. */
export function baselineSql(r, env, commit, today, { approved } = {}) {
  approvedFor(env, approved);
  if (r[env] && r[env].history) throw new Error(`${env} already has its first record`);
  if (env === 'production') {
    const v = r.production && r.production.verified, d = doubts(r, 'production');
    if (!v || v.expected !== last(r)) throw new Error('Read production first, for the newest migration: npm run db:verify -- production');
    if (d.length) throw new Error(`Production is not what the migrations say. Each difference has to be explained first:\n${d.join('\n')}`);
  }
  const missing = Object.fromEntries(Object.values((r[env] && r[env].exceptions) || {}).filter(x => x.conflict).map(x => [x.conflict, x.why]));
  const rows = Object.entries(r.manifest).map(([v, e]) => { const t = r.touched[v]; return `(${[v, e.file, e.sha256].map(lit).join(', ')}, ${t.standing}, ${t.all}, ${lit(t.by.join(' '))}, ${lit(missing[v] || '')})`; });
  return `-- The first record of ${env}: which migrations it has had. All or nothing. Nothing of the app is touched, and no migration is run.${by(env, approved)}
begin;
do $check$ begin
${here(env)}
${stop("to_regclass('supabase_migrations.schema_migrations') is not null or to_regclass('release_log.entries') is not null", "'there is a record already. Look at it with db:verify'")}
end $check$;
${readFileSync(r.root + 'tracking/setup.sql', 'utf8').replace(/^--.*\n/gm, '')}set local search_path = '';
${matches(r, r[env] && r[env].exceptions)}
insert into release_log.environment (name) values (${lit(env)});
insert into supabase_migrations.schema_migrations (version, name) values
${Object.entries(r.manifest).map(([v, e]) => `(${lit(v)}, ${lit(e.file.slice(5, -4))})`).join(', ')};
insert into release_log.entries (version, file, sha256, commit, event, evidence, note)
select v, file, print, ${lit(commit)}, 'baseline', case when missing <> '' then 'its effect is not there' when standing > 0 then 'definitions match' else 'replaced, and what replaced it matches' end,
  ${lit(`First record, made ${today}. When it ran is not known. The fingerprint is the file's on that day, not proof of what ran. ${approved ? `Approved: ${approved}. ` : ''}`)}
  || case when missing <> '' then missing else standing || ' of the ' || total || ' things it set still stand' || case when by <> '' then ', the rest replaced by ' || by else '' end end || '.'
from (values
${rows.join(',\n')}) m(v, file, print, standing, total, by, missing) order by v;
commit;
select 'Recorded: ' || count(*) || ' migrations' as answer from supabase_migrations.schema_migrations;
`;
}

/** Runs the pending migrations as one step, checks the result and only then records them. */
export function applySql(r, env, commit, { failed, approved } = {}) {
  approvedFor(env, approved);
  const bad = problems(r); if (bad.length) throw new Error(`Put the files in order first:\n${bad.join('\n')}`);
  const e = r[env], todo = pending(r, env);
  if (!e || !e.history) throw new Error(`${env} has no first record yet: npm run db:baseline`);
  if (!todo.length) throw new Error(`Nothing is waiting for ${env}`);
  const done = Object.keys(r.manifest).filter(v => !todo.includes(v)), wrong = recorded(e).filter(v => !r.manifest[v]);
  if (wrong.length) throw new Error(`${env} has ${wrong.join(', ')}, which this copy of the code does not. Get the newest code first`);
  if (done.length && done.at(-1) > todo[0]) throw new Error(`Out of order: ${env} has ${done.at(-1)} but not ${todo[0]}. Nothing is run until a person has looked (docs/DATABASE-MIGRATIONS.md, section 7)`);
  const prints = done.map(v => `(${lit(v)}, array[${[r.manifest[v].sha256, ...(r.manifest[v].was || [])].map(lit).join(', ')}])`);
  const start = `do $check$ declare x text; begin
${here(env)}
${stop("to_regclass('supabase_migrations.schema_migrations') is null or to_regclass('release_log.entries') is null", "'there is no record of its migrations yet'")}
${stop(`(select name from release_log.environment) is distinct from ${lit(env)}`, `'its own record does not say ${env}'`)}
${stop('not pg_try_advisory_xact_lock(630063)', "'another run is going on'")}
  select string_agg(version, ', ' order by version) into x from supabase_migrations.schema_migrations where version = any (array[${todo.map(lit).join(', ')}]);
${stop('x is not null', "'already recorded as run: ' || x")}
  select string_agg(coalesce(h.version, w.v), ', ') into x from supabase_migrations.schema_migrations h full join unnest(array[${done.map(lit).join(', ')}]::text[]) w(v) on w.v = h.version where h.version is null or w.v is null;
${stop('x is not null', "'its history is not the expected one. Look at: ' || x")}
  select string_agg(distinct l.version, ', ') into x from release_log.entries l join (values ${prints.join(', ')}) w(v, ok) on w.v = l.version where l.event in ('baseline', 'applied') and l.sha256 <> all (w.ok);
${stop('x is not null', "'the file is not the one that was recorded: ' || x")}
  select string_agg(distinct s.version, ', ') into x from release_log.entries s where s.event = 'started' and not exists (select 1 from release_log.entries n where n.version = s.version and n.id > s.id and n.event in ('applied', 'failed'));
${failed ? stop('x is null', "'no earlier run was left open, so there is none to close'") : stop('x is not null', "'an earlier run was not finished: ' || x || '. See section 7 of docs/DATABASE-MIGRATIONS.md'")}
end $check$;`;
  const log = (event, evidence, note) => `${LOG}${todo.map(v => entry(v, r.manifest[v], commit, event, evidence, note)).join(',\n')};`;
  return `-- For ${env}: ${todo.map(v => r.manifest[v].file).join(', ')}
-- First it is written down that they start. Then they run as one step: all of them, checked and recorded, or none.${by(env, approved)}
begin;
set local search_path = '';
${start}
${failed ? log('failed', 'did not run', failed) + '\n' : ''}${log('started', 'did not run', approved ? `Approved: ${approved}` : null)}
commit;
begin;
set local lock_timeout = '15s';
do $lock$ begin if not pg_try_advisory_xact_lock(630063) then raise exception 'STOPPED: another run is going on'; end if; end $lock$;
${todo.map(v => `-- >>> ${r.manifest[v].file}\n${r.text[r.manifest[v].file].trim()}\n-- <<< ${r.manifest[v].file}`).join('\n')}
set local search_path = '';
${matches(r, e.exceptions)}
insert into supabase_migrations.schema_migrations (version, name) values ${todo.map(v => `(${lit(v)}, ${lit(r.manifest[v].file.slice(5, -4))})`).join(', ')};
${log('applied', 'ran here', null)}
commit;
select 'Run, checked and recorded: ${todo.join(', ')}' as answer;
`;
}

// ----- the reports
export const pending = (r, env) => { known(env); const have = env === 'production' && !(r.production && r.production.history) ? Object.keys((r.production && r.production.reported) || {}) : recorded(r[env]); return Object.keys(r.manifest).filter(v => !have.includes(v)); };

/** What an answer of verifySql says, as it is kept in environments/<name>.json. Throws when it cannot be about that database. */
export function readAnswer(r, env, a) {
  if (a.environment !== env) throw new Error(`This answer is not from ${env}`);
  if (a.expected !== last(r)) throw new Error(`This answer was asked for ${a.expected}, and the code is at ${last(r)}. Ask again`);
  const exceptions = (r[env] && r[env].exceptions) || {}, off = Object.keys(exceptions), sum = { missing: [], changed: [], extra: [] };
  for (const [k, lines] of Object.entries(a.differs)) { const d = difference(r.lines.filter(l => kind(l) === k && !off.includes(key(l))), lines || []); for (const x of Object.keys(sum)) sum[x].push(...d[x]); }
  const list = s => (s ? s.split(',') : null), log = (list(a.log) || []).map(x => { const [version, event, print, at] = x.split('/'); return { version, event, print, at }; });
  return { environment: env, verified: { at: a.at, postgres: a.postgres, expected: a.expected, things: a.things, ...sum, exceptions_wrong: a.exceptions_wrong }, exceptions, history: list(a.history), log, ...(env === 'production' && r.production && r.production.reported ? { reported: r.production.reported } : {}) };
}
/** Everything about one environment that a person has to look at before the next migration. */
export function doubts(r, env) {
  const e = r[env], out = []; if (!e) return [`Nothing is known about ${env}`];
  if (env === 'production' && !e.verified) return out;                       // never read: status says so
  const h = recorded(e), v = e.verified, log = e.log || [];
  if (!e.history && env !== 'production') out.push('It has no record of its migrations');
  h.filter(x => !r.manifest[x]).forEach(x => out.push(`${x} is recorded there, and this copy of the code does not have it`));
  const todo = pending(r, env); if (h.length && todo.length && todo[0] < h.at(-1)) out.push(`${todo.filter(x => x < h.at(-1)).join(', ')} is missing, though later ones are recorded`);
  for (const x of h) {
    const l = log.filter(y => y.version === x && ['baseline', 'applied'].includes(y.event)).at(-1), m = r.manifest[x];
    if (!l) out.push(`${x} is in the history, and the log does not know it`);
    else if (m && ![m.sha256, ...(m.was || [])].some(s => s.startsWith(l.print))) out.push(`${x}: the file is not the one that was recorded`);
  }
  for (const x of new Set(log.map(y => y.version))) {
    const end = log.filter(y => y.version === x).at(-1).event;
    if (end === 'started') out.push(`${x} was started and not finished`);
    if (['baseline', 'applied'].includes(end) && !h.includes(x)) out.push(`${x} is in the log as run, and not in the history`);
  }
  if (v && v.expected === last(r) && (!todo.length || !e.history)) for (const [k, words] of [['missing', 'not there'], ['changed', 'different'], ['extra', 'not from any migration'], ['exceptions_wrong', 'a known difference that is not as written down']]) if (v[k].length) out.push(`${words}: ${v[k].join('; ')}`);
  return out;
}
export function status(r) {
  const out = [`Expected: ${last(r)} (${Object.keys(r.manifest).length} migrations in the code)`], files = problems(r);
  out.push(files.length ? `Files: NOT IN ORDER\n  ${files.join('\n  ')}` : 'Files: in order, and none has changed since it was recorded', '');
  const s = r.staging; out.push('STAGING');
  if (!s) out.push('  Nothing is known yet: npm run db:verify');
  else {
    const v = s.verified, todo = pending(r, 'staging'), now = v && v.expected === last(r), wrong = v ? [...v.missing, ...v.changed, ...v.extra, ...v.exceptions_wrong] : [];
    out.push(`  History (what is recorded): ${s.history ? `${s.history.at(-1)}, ${s.history.length} migrations: ${count(s.log, 'baseline')} in the first record, ${count(s.log, 'applied')} run and recorded since` : 'none'}`,
      `  State (what is really there): ${!v ? 'not read' : `${!now ? `read for ${v.expected}, before the newest migration` : wrong.length ? `DIFFERENT in ${wrong.length}` : `the same as the code in ${v.things - Object.keys(s.exceptions).length} of ${v.things} things${Object.keys(s.exceptions).length ? ', and the rest are known, below' : ''}`}, read ${v.at}`}`,
      `  Pending: ${s.history ? todo.join(', ') || 'none' : 'cannot be said without a record'}`);
    for (const [k, e] of Object.entries(s.exceptions)) out.push(e.conflict ? `  Conflicting: ${e.conflict}. ${e.why}` : `  Known difference: ${k}. ${e.why}`);
    const d = doubts(r, 'staging'); if (d.length) out.push('  STOP, a person has to look first:', ...d.map(x => `    ${x}`));
  }
  const p = r.production, seen = p ? Object.values(p.reported || {}) : [], v = p && p.verified;
  out.push('', `PRODUCTION (${v ? `read ${v.at}, not now` : 'not read now: what is known from before'})`, ...(p ? [`  Known from before: ${Object.keys(p.reported || {}).at(-1)}, ${seen.length} migrations. Definitions matched the code when last read: ${seen.filter(x => x.startsWith('compared')).length}. Only reported by the owner: ${Object.keys(p.reported || {}).filter(x => p.reported[x].startsWith('reported')).join(', ')}`,
    ...(v ? [`  History (what is recorded): ${p.history ? `${p.history.at(-1)}, ${p.history.length} migrations` : 'none yet'}`] : []), `  Pending, ${p.history ? 'by its record' : 'as far as known'}: ${pending(r, 'production').join(', ') || 'none'}`,
    ...(!v ? ['  Verified: no. Needs the owner’s own approval'] : v.expected !== last(r) ? [`  Verified: for ${v.expected}, before the newest migration`] : doubts(r, 'production').length ? ['  Verified: NOT as the code says. A person has to look first:', ...doubts(r, 'production').map(x => `    ${x}`)] : ['  Verified: the same as the code'])] : ['  Nothing is written down']));
  for (const [k, e] of Object.entries((p && p.exceptions) || {})) out.push(`  Known difference: ${k}. ${e.why}`);
  const todo = []; if (files.length) todo.push('put the files in order'); if (s && doubts(r, 'staging').length) todo.push('look at staging, above'); else if (s && s.history && pending(r, 'staging').length) todo.push('staging: npm run db:apply');
  if (p && pending(r, 'production').length) todo.push(`production, by the owner: ${pending(r, 'production').join(', ')}, in this order`);
  out.push('', `To do: ${todo.join('; ') || 'nothing'}`);
  return out.join('\n');
}
const count = (log, event) => new Set((log || []).filter(l => l.event === event).map(l => l.version)).size;

/** Puts new files, and files that have not run anywhere yet, in migrations.json. */
export function add(r) {
  const next = {}, done = [];
  for (const f of r.files) {
    const v = f.slice(0, 4), sha256 = fingerprint(r.text[f]), e = r.manifest[v];
    if (!e || (e.sha256 !== sha256 && !deployed(r, v))) { next[v] = { file: f, sha256 }; done.push(v); } else next[v] = e;
  }
  return { next, done };
}
const save = (p, o) => writeFileSync(p, JSON.stringify(o, null, 1).replace(/\[\n\s+"\d{4}"[^\]]*\]/g, x => x.replace(/\s+/g, ' ')).replace(/\{\n\s+"(file|is|version)": ([\s\S]*?)\n\s*\}/g, (_, k, x) => `{ "${k}": ${x.replace(/\n\s*/g, ' ')} }`) + '\n');

// ----- SQL for tests/tracking.sh, which tries all this on a throwaway database
export function samples(r, dir) {
  const put = (name, s) => writeFileSync(`${dir}/${name}.sql`, s), at = 'abc1234', first = { ...r, staging: { exceptions: {} } }, all = Object.keys(r.manifest);
  const next = (v, sql, flags, have) => {                                              // the code with more migrations, and a staging that has some
    const f = `${v}_try.sql`; return { ...first, files: [...r.files, f], text: { ...r.text, [f]: `-- A made-up migration for the tests, never kept.\n${sql}` }, manifest: { ...r.manifest, [v]: { file: f, sha256: fingerprint(sql) } },
      lines: [...r.lines, ...flags.map(x => `flag ${x}|${md5('false').slice(0, 12)}`)], staging: { exceptions: {}, history: have } }; };
  const flag = k => `insert into public.feature_flags (key, description, enabled_by_default) values ('${k}', 'x', false);`, sql = (x, o) => { const y = { ...x, touched: { ...x.touched } }; for (const v of Object.keys(y.manifest)) y.touched[v] ||= { all: 1, standing: 1, by: [] }; for (const [v, e] of Object.entries(y.manifest)) if (+v > all.length) y.manifest[v] = { ...e, sha256: fingerprint(y.text[e.file]) }; return applySql(y, 'staging', at, o); };
  const n = i => String(all.length + i).padStart(4, '0'), good = next(n(1), flag('try'), ['try'], all);
  put('baseline', baselineSql(first, 'staging', at, '2026-12-27')); put('verify', verifySql(first)); put('verify-next', verifySql({ ...good, staging: { exceptions: {} } }));
  put('baseline-known', baselineSql({ ...r, staging: { exceptions: { 'data 0016: no old umpire counts left': { is: md5('false').slice(0, 12), why: 'Old settings are still there', conflict: '0016' } } } }, 'staging', at, '2026-12-27'));
  const words = { approved: 'made up for the tests, never a real yes' }, clean = { at, postgres: '17', expected: all.at(-1), things: 1, missing: [], changed: [], extra: [], exceptions_wrong: [] }, prod = { ...first, production: { exceptions: {}, verified: clean, history: null, log: [], reported: {} } };
  put('verify-production', verifySql(prod, 'production', words)); put('baseline-production', baselineSql(prod, 'production', at, '2026-12-27', words));
  const ready = next(n(1), flag('try'), ['try'], all); for (const [v, e] of Object.entries(ready.manifest)) if (+v > all.length) { ready.manifest[v] = { ...e, sha256: fingerprint(ready.text[e.file]) }; ready.touched = { ...ready.touched, [v]: { all: 1, standing: 1, by: [] } }; }
  put('good-production', applySql({ ...ready, production: { exceptions: {}, history: all, verified: clean, log: [] } }, 'production', at, words));
  put('good', sql(good)); put('good-after-failure', sql(good, { failed: 'Looked at: the first run stopped on an error' }));
  put('breaks', sql(next(n(1), flag('try') + '\nselect 1 / 0;', ['try'], all)));
  put('more-than-said', sql(next(n(1), flag('try') + flag('hidden'), ['try'], all)));
  put('skips-one', sql({ ...good, files: [...good.files, `${n(2)}_try.sql`], text: { ...good.text, [`${n(2)}_try.sql`]: `-- A made-up migration for the tests, never kept.\n${flag('two')}` }, manifest: { ...good.manifest, [n(2)]: { file: `${n(2)}_try.sql`, sha256: '' } }, staging: { exceptions: {}, history: [...all, n(1)] } }));
  const other = { ...good, manifest: { ...good.manifest, '0005': { ...good.manifest['0005'], was: undefined } } }; put('changed-file', sql(other).replaceAll(r.manifest['0005'].sha256, 'f'.repeat(64)));
  put('only-started', sql(good).split('\ncommit;\n')[0] + '\ncommit;\n');
}

function main([what = 'status', ...args]) {
  const r = load(), flag = n => { const i = args.indexOf(n); return i < 0 ? undefined : args.splice(i, 2)[1]; }, answer = flag('--answer'), failed = flag('--after-failure'), approved = flag('--approved'), env = args[0] || 'staging';
  const commit = () => { const c = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: HERE }).toString().trim(); if (execFileSync('git', ['status', '--porcelain', '--', 'migrations', 'tests', 'migrations.json'], { cwd: HERE }).toString()) throw new Error('Commit the migrations first: the record names the commit they are from'); return c; };
  if (what === 'status') console.log(status(r));
  else if (what === 'validate') { const p = problems(r); console.log(p.length ? p.join('\n') : `${r.files.length} migrations in order; none has changed since it was recorded.`); if (p.length) process.exitCode = 1; }
  else if (what === 'pending') { if (env === 'staging' && !(r.staging && r.staging.history)) return console.log('Staging has no record yet, so nobody can say. First: npm run db:baseline'); const p = pending(r, env); console.log(p.length ? p.map(v => r.manifest[v].file).join('\n') : `Nothing is pending on ${env}${env === 'production' ? ', by what is written down. It was not read now' : ''}.`); }
  else if (what === 'verify') {
    if (!answer) return console.log(verifySql(r, env, { approved }));
    known(env); const next = readAnswer(r, env, json(answer)); mkdirSync(HERE + 'environments', { recursive: true }); save(`${HERE}environments/${env}.json`, next);
    const after = load(); console.log(status(after)); if (doubts(after, env).length) process.exitCode = 1;
  } else if (what === 'add') { const { next, done } = add(r); save(HERE + 'migrations.json', next); console.log(done.length ? `Written down: ${done.join(', ')}` : 'Nothing new'); }
  else if (what === 'baseline') console.log(baselineSql(r, env, commit(), new Date().toISOString().slice(0, 10), { approved }));
  else if (what === 'apply') console.log(applySql(r, env, commit(), { failed, approved }));
  else if (what === 'samples') samples(r, args[0]);
  else throw new Error('One of: status, validate, pending, verify, add, baseline, apply');
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
