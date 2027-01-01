// A throwaway copy of staging on this computer: a blank Postgres 17 with the migrations, PostgREST before it (what Supabase itself runs), the
// built site, and stand-ins for sign-in and file storage. Used by journeys.mjs and fit.mjs. Nothing of it reaches, or falls back to, a hosted
// service: a part that is missing stops it. Everything it makes is in one temporary folder and goes at the end, also after a failure.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { chmodSync, chownSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

export const REPO = resolve(import.meta.dirname, '../..');
const REST = { version: 'v13.0.7', sha256: '4153f81ccc40e7b735edc89cd84b49da25ba27eb37d57c7f6a82c9005a0b762b' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** A part that is not there. Said as it is: the tests did not run, which is not a pass. */
export class NotRun extends Error {}
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const b64 = s => Buffer.from(s).toString('base64url');
export const uidOf = e => { const h = createHash('md5').update(e).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`; };

// ----- the parts
/** Postgres 17: PG_BIN names a folder with its programs (initdb, postgres), else it runs in Docker. Its port is open to this computer only. */
async function postgres(dir, port, stops) {
  const at = (...a) => execFileSync('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', ...a], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
  if (spawnSync('psql', ['--version']).status !== 0) throw new NotRun('psql is not on this computer');
  const quick = ['fsync=off', 'synchronous_commit=off', 'full_page_writes=off', 'max_connections=60'].flatMap(x => ['-c', x]);
  if (process.env.PG_BIN) {
    const root = process.getuid() === 0, who = root ? { uid: +execFileSync('id', ['-u', 'postgres']), gid: +execFileSync('id', ['-g', 'postgres']) } : {}, data = join(dir, 'db'); mkdirSync(data); if (root) { chmodSync(dir, 0o755); chownSync(data, who.uid, who.gid); }
    execFileSync(join(process.env.PG_BIN, 'initdb'), ['-D', data, '-A', 'trust', '-E', 'UTF8', '--locale=C', '-U', 'postgres'], { ...who, stdio: 'pipe', cwd: data });
    const p = spawn(join(process.env.PG_BIN, 'postgres'), ['-D', data, '-p', String(port), '-c', 'listen_addresses=127.0.0.1', '-c', 'unix_socket_directories=', ...quick], { ...who, stdio: 'ignore', cwd: data });
    stops.push(() => new Promise(r => { p.once('exit', r); p.kill('SIGINT') || r(); }));
  } else {
    const image = 'postgres:17-alpine', name = `square-ump-${randomBytes(4).toString('hex')}`, docker = (...a) => spawnSync('docker', a, { encoding: 'utf8' });
    if (docker('image', 'inspect', image).status !== 0 && docker('pull', '-q', image).status !== 0 && !(docker('pull', '-q', `public.ecr.aws/docker/library/${image}`).status === 0 && docker('tag', `public.ecr.aws/docker/library/${image}`, image).status === 0))
      throw new NotRun('Postgres 17 is not here: start Docker, or name a folder with its programs in PG_BIN');
    const r = docker('run', '-d', '--rm', '--name', name, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_INITDB_ARGS=--locale=C -E UTF8', '-p', `127.0.0.1:${port}:5432`, image, ...quick);
    if (r.status !== 0) throw new NotRun(`Postgres did not start: ${r.stderr}`);
    stops.push(() => docker('rm', '-f', name));
  }
  // Docker's first start answers once, and starts again: it counts when it has answered three times in a row.
  for (let i = 0, good = 0; i < 300 && good < 3; i++) { try { at('-c', 'select 1', 'postgres'); good++; } catch { good = 0; } await sleep(200); if (i === 299) throw new NotRun('Postgres did not answer'); }
  if (!/^17/.test(at('-c', 'show server_version', 'postgres'))) throw new NotRun('This is not Postgres 17, which is what Supabase runs here');
  return at;
}
/** PostgREST: this exact file from its maker, kept in ~/.cache. POSTGREST names another copy of the same version. */
function postgrest() {
  const own = process.env.POSTGREST, dir = join(homedir(), '.cache/square-ump'), bin = own || join(dir, `postgrest-${REST.version}`);
  if (!existsSync(bin)) {
    if (own || process.platform !== 'linux' || process.arch !== 'x64') throw new NotRun(`PostgREST ${REST.version} is not here: name it in POSTGREST`);
    mkdirSync(dir, { recursive: true }); const tar = join(dir, 'postgrest.tar.xz');
    if (spawnSync('curl', ['-fsSL', '--retry', '3', '-o', tar, `https://github.com/PostgREST/postgrest/releases/download/${REST.version}/postgrest-${REST.version}-linux-static-x86-64.tar.xz`]).status !== 0) throw new NotRun('PostgREST could not be fetched');
    if (createHash('sha256').update(readFileSync(tar)).digest('hex') !== REST.sha256) throw new NotRun('The PostgREST that came is not the one expected');
    execFileSync('tar', ['-xJf', tar, '-C', dir]); execFileSync('mv', [join(dir, 'postgrest'), bin]); rmSync(tar);
  }
  if (!execFileSync(bin, ['--version'], { encoding: 'utf8' }).includes(REST.version.slice(1))) throw new NotRun(`This is not PostgREST ${REST.version}`);
  return bin;
}
/** The site as Cloudflare builds staging's, from the files of a folder, asking the database at this address. Every place that is changed has to be there. */
export function buildSite(from, to, api, sha = '1'.repeat(40)) {
  mkdirSync(to, { recursive: true });
  for (const f of ['index.html', '_headers', 'manifest.webmanifest', 'css', 'js', 'img', 'fonts', 'functions', 'scripts', 'sw.js', 'package.json', 'supabase/migrations.json']) if (existsSync(join(from, f))) cpSync(join(from, f), join(to, f), { recursive: true });
  const edit = (f, a, b) => { const s = readFileSync(join(to, f), 'utf8'), n = s.replace(a, b); if (n === s) throw new Error(`${f} has changed, and e2e/local/stack.mjs no longer fits it`); writeFileSync(join(to, f), n); };
  edit('js/config.js', /supabase: \{[^}]*\}/, `supabase: { url: '${api}', anonKey: 'sb_publishable_local' }`);
  edit('_headers', /wss:\/\/\*\.supabase\.co/g, api.replace('http', 'ws')); edit('_headers', /https:\/\/\*\.supabase\.co/g, api);
  edit('sw.js', /url\.hostname\.endsWith\('\.supabase\.co'\)/g, `url.port === '${new URL(api).port}'`);
  execFileSync('node', ['scripts/build.mjs'], { cwd: to, stdio: 'pipe', env: { PATH: process.env.PATH, HOME: process.env.HOME, CF_PAGES_BRANCH: 'staging', CF_PAGES_COMMIT_SHA: sha, PASSWORD_LOGIN: '1' } });
  const dist = join(to, 'dist'), left = readdirSync(join(dist, 'js')).filter(f => f === 'config.js' && /supabase\.co/.test(readFileSync(join(dist, 'js', f), 'utf8')));
  if (left.length) throw new Error('The local build still names a hosted database');
  return dist;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.avif': 'image/avif', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain', '.xml': 'application/xml' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, apikey, content-type, prefer, x-client-info, x-su-op, accept-profile, content-profile, range, x-supabase-api-version, x-retry-count, x-upsert, cache-control', 'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD', 'access-control-expose-headers': '*, content-range', 'access-control-max-age': '600' };
/** The site's files, with the headers Cloudflare would send. */
function serveSite(first) {
  let dist = first, rules = []; const packed = new Map(), read = () => { rules = []; for (const l of readFileSync(join(dist, '_headers'), 'utf8').split('\n')) { if (/^\//.test(l)) rules.push([new RegExp('^' + l.trim().replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$'), {}]); else if (/^\s+\S+:/.test(l) && rules.length) { const i = l.indexOf(':'); rules.at(-1)[1][l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); } } };
  read(); return Object.assign(http.createServer((q, r) => {
    const p = decodeURIComponent(q.url.split('?')[0]); let f = join(dist, p); if (!f.startsWith(dist) || !existsSync(f) || statSync(f).isDirectory()) f = join(dist, 'index.html');
    const h = {}; for (const [re, o] of rules) if (re.test(p)) Object.assign(h, o); delete h['strict-transport-security']; h['content-type'] ||= TYPES[extname(f)] || 'application/octet-stream';
    let b = readFileSync(f); const tag = `"${createHash('md5').update(b).digest('hex')}"`; h.etag = tag; if (q.headers['if-none-match'] === tag) { r.writeHead(304, h); return r.end(); }
    if (/br/.test(q.headers['accept-encoding'] || '') && /text|javascript|json|svg/.test(h['content-type'])) { if (!packed.has(tag)) packed.set(tag, brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })); b = packed.get(tag); h['content-encoding'] = 'br'; }
    r.writeHead(200, { ...h, 'content-length': b.length }); r.end(b);
  }), { use: to => { dist = to; read(); } });      // another build in its place, as a deployment or going back does
}
/** In the place of Supabase's own address: sign-in that lets the made-up accounts in, file storage whose rules are the database's, and PostgREST for the rest.
 *  log: every request. rules: made-up faults, [{ m, re, times, before, status, drop, loseAnswer, after }], and delay for all. */
function standIn({ rest, secret, sql, site }) {
  const state = { log: [], rules: [], delay: 0, hold: null }, files = new Map(), agent = new http.Agent({ keepAlive: false, maxSockets: 200 });      // a connection of its own each time: a kept one may be closed at the very moment it is used again
  const session = email => { const now = Math.floor(Date.now() / 1000), head = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify({ sub: uidOf(email), email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 }))}`;
    return { access_token: `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: b64(email), user: { id: uidOf(email), email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } }; };
  const whoOf = q => { const t = (q.headers.authorization || '').replace(/^Bearer /, ''), [a, b, c] = t.split('.'); if (!c || createHmac('sha256', secret).update(`${a}.${b}`).digest('base64url') !== c) return ''; return JSON.parse(Buffer.from(b, 'base64url')).email; };
  const lit = s => `'${String(s).replaceAll("'", "''")}'`;
  // The bucket's rules (size, type) and who may: the same rows and policies as on Supabase, asked as the person.
  const store = (q, r, u, body, json) => {
    const m = /^\/storage\/v1\/object\/(public\/)?([\w-]+)(?:\/(.+))?$/.exec(u.pathname); if (!m) return json(404, { error: 'not here' });
    const [, open, bucket, name] = m, who = whoOf(q), key = `${bucket}/${decodeURIComponent(name || '')}`;
    if (q.method === 'GET') { const f = open && files.get(key); if (!f) return json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' }); r.writeHead(200, { ...CORS, 'content-type': f.type, 'cache-control': 'max-age=31536000' }); return r.end(f.body); }
    const ask = s => { const out = sql('-c', `begin; set local role ${who ? 'authenticated' : 'anon'}; select set_config('request.jwt.claims', ${lit(JSON.stringify(who ? { sub: uidOf(who), email: who, role: 'authenticated' } : {}))}, true); ${s}; commit;`); return out.trim().split('\n').slice(1); };
    try {
      if (q.method === 'POST') {
        const type = String(q.headers['content-type'] || '').split(';')[0], form = /^multipart/.test(type); let data = body, kind = type;
        if (form) { const edge = /boundary=(.+)$/.exec(q.headers['content-type'])[1], parts = body.toString('latin1').split(`--${edge}`).filter(x => /filename=|name=""/.test(x)).at(-1), cut = parts.indexOf('\r\n\r\n'); kind = (/content-type: *(\S+)/i.exec(parts) || [])[1] || ''; data = Buffer.from(parts.slice(cut + 4, -2), 'latin1'); }
        const [most, types] = sql('-c', `select file_size_limit || '|' || array_to_string(allowed_mime_types, ',') from storage.buckets where id = ${lit(bucket)}`).trim().split('|');
        if (data.length > +most || !types.split(',').includes(kind)) return json(400, { statusCode: '415', error: 'invalid', message: 'not allowed here' });
        ask(`insert into storage.objects (bucket_id, name) values (${lit(bucket)}, ${lit(key.slice(bucket.length + 1))})`); files.set(key, { body: data, type: kind }); return json(200, { Key: key, Id: uidOf(key) });
      }
      if (q.method === 'DELETE') {
        const names = name ? [decodeURIComponent(name)] : JSON.parse(body || '{}').prefixes || [], gone = names.filter(n => ask(`delete from storage.objects where bucket_id = ${lit(bucket)} and name = ${lit(n)} returning 1`).includes('1'));
        gone.forEach(n => files.delete(`${bucket}/${n}`)); return name && !gone.length ? json(400, { statusCode: '404', error: 'not_found' }) : json(200, name ? { message: 'Successfully deleted' } : gone.map(n => ({ name: n })));
      }
    } catch { return json(400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' }); }
    return json(405, {});
  };
  const server = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x'), parts = []; for await (const c of q) parts.push(c); const body = Buffer.concat(parts);
    if (q.method === 'OPTIONS') { r.writeHead(204, CORS); return r.end(); }
    const json = (s, o) => { entry.s = s; r.writeHead(s, { ...CORS, 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
    const t0 = Date.now(), entry = { at: t0, m: q.method, p: u.pathname + u.search, up: body.length, who: whoOf(q) }; state.log.push(entry);
    const rule = state.rules.find(x => (!x.m || x.m === q.method) && new RegExp(x.re).test(u.pathname + u.search) && (x.times === undefined || x.times-- > 0));
    if (state.hold) await state.hold; if (state.delay) await sleep(state.delay); if (rule?.before) await sleep(rule.before);
    if (rule?.drop) { entry.s = 'drop'; return q.socket.destroy(); }
    if (rule?.status) return json(rule.status, rule.body || { message: 'made to fail' });
    if (u.pathname === '/auth/v1/token') { const b = JSON.parse(body || '{}'), e = u.searchParams.get('grant_type') === 'password' ? b.email : Buffer.from(b.refresh_token || '', 'base64url').toString(); return /\.test$/.test(e) ? json(200, session(e)) : json(400, { error: 'invalid_grant' }); }
    if (u.pathname === '/auth/v1/user') { const e = whoOf(q); return e ? json(200, session(e).user) : json(401, {}); }
    if (u.pathname.startsWith('/auth/v1/')) { r.writeHead(204, CORS); return r.end(); }
    if (u.pathname.startsWith('/storage/v1/')) return store(q, r, u, body, json);
    if (!u.pathname.startsWith('/rest/v1/')) return json(404, { error: 'not here' });
    const h = { ...q.headers, 'content-length': body.length }; delete h.host; delete h['accept-encoding']; if (/^Bearer sb_/.test(h.authorization || '')) delete h.authorization;
    const p = http.request({ host: '127.0.0.1', port: rest, method: q.method, path: u.pathname.slice(8) + u.search, headers: h, agent }, a => {
      const got = []; a.on('data', c => got.push(c)); a.on('end', async () => {
        const out = Buffer.concat(got), gz = out.length > 500 && /gzip/.test(q.headers['accept-encoding'] || ''), send = gz ? gzipSync(out, { level: 5 }) : out; Object.assign(entry, { s: a.statusCode, ms: Date.now() - t0, down: send.length });
        if (rule?.after) await sleep(rule.after); if (rule?.loseAnswer) return q.socket.destroy();
        const hh = { ...a.headers, ...CORS, 'content-length': send.length, ...(gz ? { 'content-encoding': 'gzip' } : {}) }; delete hh['transfer-encoding']; r.writeHead(a.statusCode, hh); r.end(send); }); });
    p.on('error', e => json(502, { message: String(e) })); p.end(body);
  });
  return { server, state, session };
}
/** Connections stay open as long as the copy lives. Node closes an idle one after 5 seconds, and a request that arrives at that moment is lost, which the app takes for no signal. */
const stayOpen = s => Object.assign(s, { keepAliveTimeout: 36e5, headersTimeout: 36e5 + 1000, requestTimeout: 0 });

/** Everything, up. fill: more SQL once the made-up people are there. */
export async function startStack() {
  const dir = mkdtempSync(join(tmpdir(), 'square-ump-local-')), stops = [], pgPort = await freePort(), secret = randomBytes(24).toString('hex');
  let over = false; const stop = async () => { if (over) return; over = true; for (const f of stops.reverse()) try { await f(); } catch { /* the next */ } rmSync(dir, { recursive: true, force: true }); };
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => void stop().then(() => process.exit(130)));
  try {
    const bin = postgrest(), sql = await postgres(dir, pgPort, stops);
    /** The migrations of a folder, in order, on a blank database of this name: all, or up to (and with) one, or only those after one. */
    const migrate = (db, from, { upTo = '9999', after = '0000' } = {}) => {
      if (after === '0000') { sql('-c', `drop database if exists ${db} with (force)`, '-c', `create database ${db}`, 'postgres'); sql('-d', db, '-f', join(REPO, 'supabase/tests/stub.sql')); }
      for (const f of readdirSync(join(from, 'supabase/migrations')).filter(f => /^\d{4}_.*\.sql$/.test(f)).sort()) if (f.slice(0, 4) <= upTo && f.slice(0, 4) > after)
        execFileSync('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-1', '-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', db], { input: readFileSync(join(from, 'supabase/migrations', f), 'utf8').replace(/^create extension.*(pg_cron|pg_net|supabase_vault).*/gm, ''), stdio: ['pipe', 'ignore', 'pipe'], maxBuffer: 1 << 28 });
      if (after !== '0000') sql('-d', db, '-c', "notify pgrst, 'reload schema'");      // as Supabase does by itself after a change
    };
    /** The made-up people and associations: staging's own two test associations, and one in the place of the real one. */
    const people = db => { sql('-d', db, '-f', join(REPO, 'e2e/local/people.sql')); sql('-d', db, '-f', join(REPO, 'supabase/staging-only/test_association.sql')); };
    /** A site and its database, answering. Returns where, and a way to stop, to ask the database and to make faults. */
    const serve = async (site, db, { pool = 10, port = 0 } = {}) => {
      const [api, page, rest] = [await freePort(), port || await freePort(), await freePort()], dist = buildSite(site, join(dir, `site-${api}`), `http://localhost:${api}`), q = (...a) => sql('-d', db, ...a);
      sql('-c', "do $$ begin create role authenticator login noinherit; exception when duplicate_object then null; end $$; grant anon, authenticated, service_role to authenticator; alter role authenticated set statement_timeout = '8s'; alter role anon set statement_timeout = '3s'", 'postgres');
      const p = spawn(bin, { stdio: 'ignore', env: { PGRST_DB_URI: `postgres://authenticator@127.0.0.1:${pgPort}/${db}`, PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: secret, PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: String(rest), PGRST_DB_MAX_ROWS: '1000', PGRST_DB_POOL: String(pool), PGRST_LOG_LEVEL: 'crit' } });
      const s = standIn({ rest, secret, sql: q }), web = serveSite(dist), close = async () => { p.kill(); for (const x of [s.server, web]) { x.closeAllConnections(); x.close(); } };
      stops.push(close); await new Promise(r => stayOpen(s.server).listen(api, '127.0.0.1', r)); await new Promise(r => stayOpen(web).listen(page, '127.0.0.1', r));
      for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${rest}/`, { headers: { authorization: `Bearer ${s.session('x@x.test').access_token}` } })).ok) break; } catch { /* not yet */ } await sleep(100); if (i === 99) throw new NotRun('PostgREST did not start'); }
      /** Another version of the app at the same address. */
      const use = (folder, sha) => web.use(buildSite(folder, join(dir, `site-${api}-${randomBytes(3).toString('hex')}`), `http://localhost:${api}`, sha));
      return { url: `http://localhost:${page}`, api: `http://localhost:${api}`, state: s.state, session: s.session, sql: (text) => q('-c', text).trim(), use, close };
    };
    return { dir, sql, migrate, people, serve, stop };
  } catch (e) { await stop(); throw e; }
}
