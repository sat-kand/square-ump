import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import http, { type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { comingSaturdays } from './dates';

// The real build of the app on this machine, with a made-up database beside it that answers a few reads: for what happens without a signal.
// Both really stop answering (close()), which every browser engine notices the same way; Playwright's own "offline" stops Firefox before its
// service worker is asked, and ends WebKit with an error. Nothing here is anyone's, and nothing is read from or written to staging.
export type Row = Record<string, unknown>;
export const ORGS = [{ id: 'syn', name: 'Synthetic Cricket Association' }, { id: 'syn2', name: 'Second Synthetic Association' }];
const SAT = () => comingSaturdays(1)[0];
const org = (o: { id: string; name: string }) => ({ ...o, site: o.id, plan: 'active', week_start: 1, notify_email: '', playhq_org_id: null, playhq_linked: false, created_by: null, config: { timezone: 'Australia/Sydney', groups: [{ key: 'senior', name: 'Senior' }], joining: { open: true } } });

/** One made-up umpire and the one appointment each has: a game, a day and a ground that are nowhere else. */
export const PEOPLE = {
  ann: { id: '11111111-1111-4111-8111-111111111111', email: 'ann@synthetic.test', name: 'Ann Synthetic', pid: 'syn-ann', orgs: ['syn', 'syn2'], home: 'Lorikeets', away: 'Wombats', ground: 'Synthetic Oval One' },
  bob: { id: '22222222-2222-4222-8222-222222222222', email: 'bob@synthetic.test', name: 'Bob Synthetic', pid: 'syn-bob', orgs: ['syn'], home: 'Bilbies', away: 'Quolls', ground: 'Synthetic Oval Two' },
  /** A Full Admin of the first association, and a member of both. */
  ada: { id: '33333333-3333-4333-8333-333333333333', email: 'ada@synthetic.test', name: 'Ada Synthetic', pid: 'syn-ada', orgs: ['syn', 'syn2'], home: 'Currawongs', away: 'Echidnas', ground: 'Synthetic Oval Three' },
};
export type Person = typeof PEOPLE.ann;
export const dayShown = () => new Date(`${SAT()}T12:00:00Z`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

function tables() {
  const t: Record<string, Row[]> = { memberships: [], rounds: [], games: [], appointments: [], seasons: [], availability: [], officers: [], match_reports: [], feature_flags: [], association_flags: [] };
  for (const o of ORGS) t.seasons.push({ association_id: o.id, id: 's1', name: 'Season', updated_at: '2027-01-01T00:00:00Z', data: { id: 's1', name: 'Season', calendar: [{ comp: 'senior', dates: [SAT()] }], added: {} } });
  for (const p of Object.values(PEOPLE)) for (const o of p.orgs) {
    const game = `${o}-${p.pid}`, ground = o === 'syn' ? p.ground : `${p.ground} (second association)`, year = new Date().getFullYear() + 1;
    t.memberships.push({ association_id: o, email: p.email, pid: p.pid, active: true, approved: true, rejected: false, suspended: false, deactivated: false, non_member: false, membership: '', renewed_year: year, joined_year: 2020, created_at: '2026-01-01T00:00:00Z', details_shared: true, invite: null,
      people: { email: p.email, name: p.name, first_name: p.name.split(' ')[0], last_name: 'Synthetic', dob: '1980-02-03', phone: '0400 000 000' } });
    t.rounds.push({ association_id: o, id: `r-${game}`, comp: 'senior', title: 'Round 1', start_date: SAT(), end_date: SAT(), published: true, data: { dates: [SAT()], season: { id: 's1' }, publishedAt: '2027-01-01T00:00:00.000Z', publishedAlloc: { [game]: { [SAT()]: [{ p: p.pid, n: p.name }] } } } });
    t.games.push({ association_id: o, id: game, round_id: `r-${game}`, grade: 'Synthetic Grade', comp: 'Senior', round_name: 'Round 1', format: 'One Day', home_name: p.home, away_name: p.away, status: 'UPCOMING', slots: 1, removed: false, extra: {}, game_notes: [],
      game_days: [{ association_id: o, game_id: game, day_no: 1, date: SAT(), start_time: '13:00', ground, address: '1 Made Up St', lat: null, lng: null }] });
    t.appointments.push({ association_id: o, game_id: game, date: SAT(), slot_index: 0, pid: p.pid, name: p.name, player_umpire: false, status: 'published' });
  }
  t.officers.push({ association_id: 'syn', email: PEOPLE.ada.email, perms: null, added_at: '2026-01-01T00:00:00Z' });
  return t;
}
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** What the sign-in library keeps. Ran out: it has to be renewed before the database would take it. The signature is not one. */
export function session(p: Person, { ranOut = false } = {}) {
  const exp = Math.floor(Date.now() / 1000) + (ranOut ? -3600 : 3600);
  return { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: p.id, email: p.email, role: 'authenticated', aud: 'authenticated', exp })}.made-up`, refresh_token: p.id, token_type: 'bearer', expires_in: 3600, expires_at: exp, user: { id: p.id, email: p.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } };
}
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

export class OwnSite {
  tables = tables(); asked: { method: string; path: string; person: string }[] = [];
  /** An association whose rows do not come (its id): what is asked about them waits until this is '' again. */
  silent = '';
  /** The server in trouble while the phone has a signal: every database read ('rest'), sign-in ('auth') or both answers with this, or never ('silent'). */
  trouble: { status: number | 'silent'; where: 'rest' | 'auth' | 'all'; body?: unknown; only?: RegExp } | null = null;
  /** How long every database read takes, in ms. */
  slow = 0;
  private servers: Server[] = []; private sockets = new Set<import('node:net').Socket>(); private readonly dist: string;
  constructor(readonly port: number) {
    const repo = resolve(__dirname, '../..'), root = mkdtempSync(join(tmpdir(), 'square-ump-own-')), from = process.env.OWN_SITE_FROM || repo;
    for (const f of ['index.html', '_headers', 'manifest.webmanifest', 'css', 'js', 'img', 'fonts', 'scripts', 'sw.js', 'package.json']) if (existsSync(join(from, f))) cpSync(join(from, f), join(root, f), { recursive: true });
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, CF_PAGES_COMMIT_SHA: 'a'.repeat(40), SITE_ENV: 'none' };
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, env, stdio: 'pipe' });
    const edit = (f: string, a: RegExp | string, b: string) => { const s = readFileSync(join(root, 'dist', f), 'utf8'), n = s.replaceAll(a as string, b); if (n === s) throw new Error(`own site: ${f} has changed, and this no longer fits it`); writeFileSync(join(root, 'dist', f), n); };
    edit('sw.js', "url.hostname.endsWith('.supabase.co')", `url.port === '${port + 1}'`);
    const cfg = join(root, 'dist/js/config.js'); const was = readFileSync(cfg, 'utf8'), now = was.replace(/supabase: \{[^}]*\}/, `supabase: { url: 'http://localhost:${port + 1}', anonKey: 'sb_publishable_made_up' }`); writeFileSync(cfg, now);
    // The fingerprint of the one file changed here, so the service worker takes it.
    const sum = (s: string) => execFileSync('node', ['-e', "process.stdout.write(require('crypto').createHash('sha256').update(require('fs').readFileSync(0)).digest('hex'))"], { input: s }).toString(); edit('sw.js', sum(was), sum(now));
    this.dist = join(root, 'dist');
  }
  /** The made-up database as it was. */
  reset() { this.tables = tables(); this.asked = []; this.silent = ''; this.trouble = null; this.slow = 0; }
  get url() { return `http://localhost:${this.port}`; }

  async open() {
    this.servers = [http.createServer((q, r) => this.page(q, r)), http.createServer((q, r) => void this.data(q, r))];
    for (const [i, s] of this.servers.entries()) { s.on('connection', c => { this.sockets.add(c); c.on('close', () => this.sockets.delete(c)); }); await new Promise<void>((ok, no) => s.once('error', no).listen(this.port + i, () => ok())); }
  }
  /** No signal: nothing answers any more, and what was connected is cut off. */
  async close() { const all = this.servers.map(s => new Promise(r => s.close(r))); for (const c of this.sockets) c.destroy(); await Promise.all(all); this.servers = []; }

  private page(q: http.IncomingMessage, r: http.ServerResponse) {
    let f = join(this.dist, decodeURIComponent(q.url!.split('?')[0])); if (!f.startsWith(this.dist) || !existsSync(f) || statSync(f).isDirectory()) f = join(this.dist, 'index.html');
    r.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }); r.end(readFileSync(f));
  }
  private async data(q: http.IncomingMessage, r: http.ServerResponse) {
    const u = new URL(q.url!, 'http://x'); let body = ''; for await (const c of q) body += c;
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, apikey, content-type, prefer, x-client-info, x-su-op, accept-profile, content-profile, range, x-supabase-api-version, x-retry-count', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
    const say = (s: number, o: unknown) => { r.writeHead(s, { ...cors, 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (q.method === 'OPTIONS') { r.writeHead(204, { ...cors, 'access-control-max-age': '600' }); return r.end(); }
    const t = this.trouble, here = u.pathname.startsWith('/auth/') ? 'auth' : 'rest';
    if (t && (t.where === 'all' || t.where === here) && (!t.only || t.only.test(u.pathname))) {
      if (t.status === 'silent') { while (this.trouble === t && !r.destroyed) await new Promise(r2 => setTimeout(r2, 100)); return r.destroy(); }
      this.asked.push({ method: q.method!, path: u.pathname, person: 'refused' }); return say(t.status, t.body ?? { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' });
    }
    if (u.pathname === '/auth/v1/token') { const p = Object.values(PEOPLE).find(x => x.id === JSON.parse(body || '{}').refresh_token); return p ? say(200, session(p)) : say(400, { error: 'invalid_grant' }); }
    if (u.pathname.startsWith('/auth/')) { r.writeHead(204, cors); return r.end(); }
    if (this.slow) await new Promise(r2 => setTimeout(r2, this.slow));
    while (this.silent && !u.pathname.includes('/rpc/') && u.search.includes(this.silent)) await new Promise(r2 => setTimeout(r2, 100));
    const email = (() => { try { return JSON.parse(Buffer.from((q.headers.authorization || '').split('.')[1], 'base64url').toString()).email as string; } catch { return ''; } })(), me = Object.values(PEOPLE).find(p => p.email === email);
    this.asked.push({ method: q.method!, path: u.pathname, person: me ? me.pid : '' });
    const fn = /\/rpc\/([a-z_]+)/.exec(u.pathname)?.[1], mine = ORGS.filter(o => me?.orgs.includes(o.id)).map(org);
    if (fn) {
      const ids = u.searchParams.get('ids')?.replace(/[{}"]/g, '').split(',') ?? (JSON.parse(body || '{}').ids as string[] | undefined), some = mine.filter(o => !ids || ids.includes(o.id));
      const rows = (t: string) => this.tables[t].filter(x => x.email === email);
      return say(200, fn === 'start_context' ? { memberships: rows('memberships'), officers: rows('officers'), associations: mine, defaults: [], flags: [], owner: null } : fn === 'my_terms' ? 'ok' : /^(own_associations|association_cards)$/.test(fn) ? some : fn === 'log_usage' ? { errors: false, usage: false } : []);
    }
    if (q.method !== 'GET') return say(201, null);
    // As the database's rules would have it: a person's own rows, and what their associations have published.
    let rows = (this.tables[u.pathname.split('/').pop()!] || []).filter(x => me && (!x.association_id || me.orgs.includes(String(x.association_id))) && (!('email' in x) || x.email === email));
    for (const [k, v] of u.searchParams) { const eq = /^eq\.(.*)$/.exec(v), within = /^in\.\((.*)\)$/.exec(v); if (eq) rows = rows.filter(x => String(x[k]) === eq[1]); if (within) { const set = within[1].split(',').map(s => s.replace(/"/g, '')); rows = rows.filter(x => set.includes(String(x[k]))); } }
    return say(200, rows);
  }
}
