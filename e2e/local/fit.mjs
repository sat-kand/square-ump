// Do two versions fit together while only some of a release has arrived? Tried, not worked out from names: npm run test:fit [-- <before> <after>]
// Without names: main on GitHub, and what is checked out here. Each app is really built, each database really made from that version's own
// migrations, and every kind of save is made in the real app and then looked for in the database. Tried:
//   the old app on the old database (so a failure below means something), and after each new migration in turn: a rollout that stops half way
//   the new app on the old database: what fails, and whether anything was half saved
//   the new app on the new database: what is meant
//   a page left open, and an installed app, through the whole change: migrations first, then the new app, then going back to the old one
//   the old and new fixture function (phq.js) with either database, with PlayHQ made up
// It fails when the old app breaks on the new database, the new app on the new one, or something is half saved or lost. The new app failing on the
// old database is allowed, and said: then the database has to come first.
// Not shown: real file storage, sign-in, live PlayHQ, Cloudflare. Going back with the app never takes the database back.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NotRun, REPO, startStack } from './stack.mjs';
const { chromium } = createRequire(join(REPO, 'e2e/package.json'))('@playwright/test');

const ADMIN = 'test-officer@thirdumpire.test', UMPIRE = 'test-umpire@thirdumpire.test', DAY = '2099-02-01';
/** Every kind of save: who makes it, how (in the page, with the app's own store), and the question to the database that proves it. */
const SAVES = {
  'call a meeting': [ADMIN, s => s.saveMeeting({ title: 'Fit', date: '2099-02-01', start: '19:30', end: '20:30', mode: 'in_person', venue: 'Hall', link: '', audience: 'all', agenda: '', askReply: false }), "select count(*) from meetings where title = 'Fit'"],
  'allocate an umpire': [ADMIN, async s => { const g = (await s.listGames('senior-2030-01-05'))[0]; await s.saveGame('senior-2030-01-05', { ...g, alloc: { [g.days[0].date]: [{ p: 'p-test-umpire', n: 'Test Umpire' }] } }); }, "select count(*) from appointments where game_id = 'made-up-g1' and pid = 'p-test-umpire'"],
  'change a round': [ADMIN, s => s.saveRound({ id: 'senior-2030-01-05', title: 'Fit round' }), "select count(*) from rounds where id = 'senior-2030-01-05' and title = 'Fit round' and data ? 'season'"],
  'publish a round': [ADMIN, async s => { const on = [{ p: 'p-test-umpire', n: 'Test Umpire' }], g = (await s.listGames('senior-2030-01-05'))[0], shown = { 'made-up-g1': Object.fromEntries(g.days.map(d => [d.date, on])) }; await s.saveGame('senior-2030-01-05', { ...g, alloc: { [g.days[0].date]: on } });
    if (!s.publishRound) return s.saveRound({ id: 'senior-2030-01-05', published: true, publishedAt: new Date().toISOString(), publishedAlloc: shown }); const r = await s.publishRound('senior-2030-01-05', shown, Object.entries(shown['made-up-g1']).map(([day]) => ({ game: 'made-up-g1', day, p: 'p-test-umpire', key: `senior:${day}` }))); if (!r.published) throw new Error(JSON.stringify(r)); }, "select count(*) from rounds where id = 'senior-2030-01-05' and published"],
  'add a date': [ADMIN, async s => { const now = s.getSeasonToSave ? await s.getSeasonToSave() : null, season = now ? now.season : await s.getSeason(), next = { ...season, added: { senior: ['2099-02-01'] } }; if (now) { if (!await s.saveSeasonSeen(next, now)) throw new Error('not saved'); } else await s.saveSeason(next); }, "select count(*) from seasons where association_id = 'pdca' and data::text like '%2099-02-01%'"],
  'change the settings': [ADMIN, s => s.saveOrg({ about: 'Fit' }), "select count(*) from associations where id = 'pdca' and config ->> 'about' = 'Fit' and config ? 'groups'"],
  'umpires per grade': [ADMIN, s => s.saveSettings({ slotsByGrade: { Fit: 2 } }), "select count(*) from association_settings where association_id = 'pdca' and data #>> '{slotsByGrade,Fit}' = '2'"],
  'change a member': [ADMIN, async s => { const u = (await s.listUmpires()).find(x => x.pid === 'p-test-umpire'); await s.saveUmpire({ ...u, membership: 'fit' }); }, "select count(*) from memberships where association_id = 'pdca' and pid = 'p-test-umpire' and membership = 'fit'"],
  'give availability': [UMPIRE, async s => { const q = await s.getSeason(); await s.saveAvailability({ seasonId: q.id, email: 'test-umpire@thirdumpire.test', name: 'Test Umpire', days: { 'senior:2099-02-01': 'yes' } }); }, "select count(*) from availability where association_id = 'pdca' and data #>> '{days,senior:2099-02-01}' = 'yes'"],
  'change their own mobile': [UMPIRE, async s => { const u = await s.getUmpire('test-umpire@thirdumpire.test'); await s.saveUmpire({ ...u, phone: '0400000099' }); }, "select count(*) from people where email = 'test-umpire@thirdumpire.test' and phone = '0400000099'"],
};
const CLEAR = `set session_replication_role = replica; delete from meetings where title = 'Fit'; delete from appointments where game_id = 'made-up-g1'; update rounds set title = 'Round 1', published = false, data = data - 'publishedAlloc' - 'publishedAt' where id = 'senior-2030-01-05'; update seasons set data = data - 'added' where association_id = 'pdca';
  update associations set config = config - 'about' where id = 'pdca'; delete from association_settings where association_id = 'pdca'; update memberships set membership = null where association_id = 'pdca'; delete from availability where association_id = 'pdca'; update people set phone = '0400000002' where email = 'test-umpire@thirdumpire.test';`;
// Everything a save could touch, in one line: the same before and after a save that failed means nothing was half saved.
const ALL = `select md5(concat(${['meetings', 'meeting_keys', 'appointments', 'games', 'rounds', 'seasons', 'associations', 'association_settings', 'memberships', 'availability', 'people'].map(t => `(select string_agg(x::text, '' order by x::text) from ${t} x)`).join(', ')}))`;
const PAGES = [[ADMIN, ['/allocate', '/reports', '/members', '/availability', '/meetings', '/settings/association']], [UMPIRE, ['/appointments', '/my', '/stats', '/profile']]];

const git = (...a) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const say = []; const print = l => { console.log(l); say.push(l); };
const bad = []; let stack;
try {
  const [a, b] = process.argv.slice(2).filter(x => !x.startsWith('--')); stack = await startStack();
  const folder = ref => { if (!ref) return { name: 'what is checked out', at: REPO }; const sha = git('rev-parse', `${ref}^{commit}`), to = join(stack.dir, `src-${sha.slice(0, 7)}`); if (!existsSync(to)) { mkdirSync(to); execFileSync('bash', ['-c', 'set -o pipefail; git archive "$1" | tar -x -C "$2"', '_', sha, to], { cwd: REPO }); } return { name: sha.slice(0, 7), at: to }; };
  const was = folder(a || 'origin/main'), now = folder(b), list = v => readdirSync(join(v.at, 'supabase/migrations')).filter(f => /^\d{4}_/.test(f)).sort().map(f => f.slice(0, 4)), had = list(was), added = list(now).filter(v => !had.includes(v));
  const chrome = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'] });
  const enter = async (site, who, workers = 'block') => {
    const c = await chrome.newContext({ baseURL: site.url, viewport: who === ADMIN ? { width: 1280, height: 900 } : { width: 390, height: 844 }, timezoneId: 'Australia/Sydney', serviceWorkers: workers });
    await c.addInitScript(x => { if (!localStorage.getItem('sb-localhost-auth-token')) { localStorage.setItem('sb-localhost-auth-token', x); localStorage.setItem('pdca-org', 'pdca'); localStorage.setItem('pdca-org-picked', 'pdca'); } }, JSON.stringify(site.session(who)));
    const p = await c.newPage(); p.wrong = []; p.on('pageerror', e => p.wrong.push(String(e))); await open(p, '/'); return p;
  };
  const open = async (p, path) => { await p.goto(path); await p.waitForFunction(() => { const m = document.querySelector('main'); return m?.dataset.path && !m.classList.contains('busy') && !m.querySelector('.loading'); }, null, { timeout: 60_000 }); };
  /** Makes one save in a page that is open, and looks in the database: 'works', or what the person is told and whether anything was half saved. */
  const save = async (site, pages, what) => {
    const [who, how, proof] = SAVES[what]; site.sql(CLEAR); const before = site.sql(ALL);
    const told = await pages[who].evaluate(async how => { const s = window.__pdca.S.store; if (s.refreshData) s.refreshData(); s.onConflict = async () => true; try { await (0, eval)(`(${how})`)(s); return ''; } catch (e) { const { plainError } = await import('/js/errors.js'); return plainError(e) || String(e); } }, how.toString());
    const there = +site.sql(proof) === 1, same = site.sql(ALL) === before;
    return !told && there ? { ok: true } : { ok: false, told: told || 'it said it was saved, and it was not', half: !same };
  };
  const all = async (site, pages) => { const out = {}; for (const what of Object.keys(SAVES)) out[what] = await save(site, pages, what); site.sql(CLEAR); return out; };
  const look = async pages => { const out = []; for (const [who, paths] of PAGES) for (const path of paths) { await open(pages[who], path); if (await pages[who].locator('main .notice.err, main .error-card').count() || /Could not|went wrong/.test(await pages[who].locator('main').innerText())) out.push(path); } return [...out, ...pages[ADMIN].wrong, ...pages[UMPIRE].wrong]; };
  const both = async (site, workers) => ({ [ADMIN]: await enter(site, ADMIN, workers), [UMPIRE]: await enter(site, UMPIRE, workers) });
  const shut = async pages => { for (const p of Object.values(pages)) await p.context().close(); };
  const combos = [];
  const combine = async (app, name, { upTo = '9999', from = now }, must) => {
    const db = `fit${combos.length}`; stack.migrate(db, from.at, { upTo }); stack.people(db); const site = await stack.serve(app.at, db), pages = await both(site), closed = await look(pages), out = await all(site, pages); await shut(pages); await site.close();
    combos.push({ name, out, closed }); const fails = Object.entries(out).filter(([, x]) => !x.ok), half = fails.filter(([, x]) => x.half);
    if (half.length) bad.push(`${name}: half saved: ${half.map(x => x[0]).join(', ')}`); if (must && (fails.length || closed.length)) bad.push(`${name}: ${[...fails.map(([w, x]) => `${w} (${x.told})`), ...closed].join('; ')}`);
    return { fails, closed };
  };

  print(`## Old and new together: ${was.name} to ${now.name}\n\n${added.length ? `New migrations: ${added.join(', ')}.` : 'No new migration: both have the same database.'} Every save was made in the real app and looked for in the database.\n`);
  await combine(was, 'old app, old database', { from: was }, true);
  let early = { fails: [], closed: [] };
  if (added.length) {
    for (const v of added) await combine(was, `old app, after ${v}`, { upTo: v }, true);
    early = await combine(now, 'new app, old database', { from: was }, false);
    for (const v of added.slice(0, -1)) await combine(now, `new app, after ${v} only`, { upTo: v }, false);
  }
  await combine(now, 'new app, new database', {}, true);
  print(`| | ${combos.map(c => c.name).join(' | ')} |\n|---|${combos.map(() => '---').join('|')}|`);
  for (const what of Object.keys(SAVES)) print(`| ${what} | ${combos.map(c => (c.out[what].ok ? 'works' : `**fails**${c.out[what].half ? ', HALF SAVED' : ', nothing saved'}`)).join(' | ')} |`);
  print(`| pages open | ${combos.map(c => (c.closed.length ? `**not**: ${c.closed.join(', ')}`.replaceAll('|', '/') : 'works')).join(' | ')} |\n`);

  // ----- people who are at it while it changes: a page left open, an installed app, and going back
  {
    stack.migrate('change', was.at); stack.people('change'); const site = await stack.serve(was.at, 'change'), pages = await both(site, 'allow'), sha = v => (v === was ? 'a' : 'b').repeat(40); site.use(was.at, sha(was)); for (const p of Object.values(pages)) { await open(p, '/'); await p.evaluate(() => navigator.serviceWorker.ready.then(() => 1)); await p.waitForTimeout(1500); await open(p, '/'); }
    const build = p => p.evaluate(() => (performance.getEntriesByType('resource').map(x => /\/js\/app\.js\?v=([0-9a-z]{12})/.exec(x.name)).filter(Boolean)[0] || [])[1] || [...document.querySelectorAll('script, link')].map(x => /v=([0-9a-z]{12})/.exec(x.src || x.href || '')).filter(Boolean)[0]?.[1] || ''), test = async (name, must = true) => { const out = await all(site, pages), fails = Object.entries(out).filter(([, x]) => !x.ok), half = fails.filter(([, x]) => x.half); print(`- ${name}: ${fails.length ? `**${fails.length} of ${Object.keys(out).length} saves fail**: ${fails.map(([w, x]) => `${w} (${x.told})`).join('; ')}` : `all ${Object.keys(out).length} kinds of save work`}`); if (half.length || (must && fails.length)) bad.push(`${name}: ${fails.map(x => x[0]).join(', ')}`); };
    const first = await build(pages[ADMIN]);
    await test('a page open from before');
    if (added.length) { stack.migrate('change', now.at, { after: had.at(-1) }); await pages[ADMIN].waitForTimeout(1500); await test('the same page, not reloaded, after the migrations'); }
    // For its first 20 seconds a page in a browser starts again on a new version (js/install.js), which is meant. This one is open longer than that.
    await pages[ADMIN].waitForTimeout(20_500);
    site.use(now.at, sha(now)); await test('the same page, not reloaded, after the new app is out');
    // The installed app, closed and opened again: js/boot.js takes the new version up before anything of the old one runs.
    for (const p of Object.values(pages)) { await open(p, '/'); await p.waitForTimeout(3000); await open(p, '/'); }
    const second = await build(pages[ADMIN]); if (first && first === second) bad.push('the installed app stayed on the old version after it was opened again'); await test('the installed app, closed and opened again');
    const [who, how, proof] = SAVES['allocate an umpire']; site.sql(CLEAR); await pages[who].evaluate(how => (0, eval)(`(${how})`)(window.__pdca.S.store), how.toString()); for (const w of ['publish a round', 'give availability']) { const [x, f] = SAVES[w]; await pages[x].evaluate(how => (0, eval)(`(${how})`)(window.__pdca.S.store), f.toString()); }
    const kept = site.sql(ALL); site.use(was.at, sha(was)); for (const p of Object.values(pages)) { await open(p, '/'); await p.waitForTimeout(3000); await open(p, '/appointments'); }
    const shows = (await pages[UMPIRE].locator('main').innerText()).includes('Made Up Home'), wrong = await look(pages); print(`- going back to the old app, the database as it is: what the new app saved ${shows && +site.sql(proof) === 1 && site.sql(ALL) === kept ? 'is there and shows' : '**is not there**'}; ${wrong.length ? `**these don’t open**: ${wrong.join(', ')}` : 'every page opens'}`); if (!shows || wrong.length || site.sql(ALL) !== kept) bad.push('going back to the old app'); await test('the old app again, on the new database');
    await shut(pages); await site.close();
  }

  // ----- the fixture function, old and new, with either database
  {
    const files = v => join(v.at, 'supabase/functions/playhq'), same = ['index.ts', 'phq.js'].every(f => existsSync(join(files(was), f)) && readFileSync(join(files(was), f), 'utf8') === readFileSync(join(files(now), f), 'utf8'));
    const asks = v => [...new Set(readdirSync(join(v.at, 'js')).filter(f => !/^vendor-/.test(f)).flatMap(f => [...readFileSync(join(v.at, 'js', f), 'utf8').matchAll(/\.playhq\('(\w+)'/g)].map(m => m[1])))].sort();
    const nothing = new Proxy({}, { get: () => async () => [] }), rows = [];
    for (const [fn, code] of same ? [['the function, the same in both', now]] : [['old function', was], ['new function', now]]) for (const [dbName, db, from] of [['old database', 'fnold', was], ['new database', 'fnnew', now]]) {
      if (dbName === 'old database' && !added.length) continue; stack.migrate(db, from.at); stack.people(db); const q = t => stack.sql('-d', db, '-c', t).trim(), { respond } = await import(pathToFileURL(join(files(code), 'phq.js')).href), no = [];
      for (const [app, v] of [['old app', was], ['new app', now]]) for (const action of asks(v)) {
        const r = await respond(JSON.stringify({ action, associationId: 'testassoc', orgId: '00000000-0000-4000-8000-00000000e2e0', key: 'k'.repeat(40), seasonId: 's', gradeId: 'g', gradeIds: ['g'] }), { user: async () => ADMIN, client: () => nothing,
          ask: async x => { try { q(`set role authenticated; select set_config('request.jwt.claims', '{"email":"${ADMIN}","role":"authenticated"}', false); select ask_playhq(${['aid', 'what', 'token'].map(k => (x[k] === undefined ? 'null' : `'${String(x[k]).replaceAll("'", "''")}'`)).join(', ')})`); return null; } catch (e) { return { message: String(e.stderr || e).split('\n')[0] }; } },
          link: { status: async aid => ({ linked: q(`select count(*) from playhq_links where association_id = '${aid}'`) === '1' }), save: async (aid, l, by) => q(`set role service_role; select playhq_link_save('${aid}', '${l.org}', '${l.key}', '${by}')`), remove: async aid => q(`set role service_role; select playhq_link_remove('${aid}')`), creds: async aid => { const [o, k] = q(`set role service_role; select * from playhq_link_get('${aid}')`).split('\n').at(-1).split('|'); return o ? { org: o, org_id: o, key: k } : null; } } });
        if (r.status >= 500 || /unknown/i.test(JSON.stringify(r.body))) no.push(`${app}: ${action} (${r.status} ${JSON.stringify(r.body).slice(0, 80)})`);
      }
      rows.push(`${fn} with the ${dbName}: ${no.length ? `**${no.join('; ')}**` : 'answers everything both apps ask'}`); if (no.length && dbName === 'new database') bad.push(rows.at(-1));
    }
    print(rows.map(x => `- ${x} (PlayHQ made up)`).join('\n'));
  }
  const order = early.fails.length || early.closed.length;
  print(`\n**Order.** ${!added.length ? 'No migration, so nothing has to come first.' : order ? `The database first. The new app on the old database does not do: ${[...early.fails.map(([w, x]) => `${w} (“${x.told}”)`), ...early.closed].join('; ')}. Nothing was half saved.` : 'The new app also works on the old database. The database first all the same: that is the way every release goes.'} Until a new migration is there, the new app must not be.`);
  print('**Not shown here:** real file storage and sign-in, live PlayHQ, and Cloudflare’s own going back. Going back with the app never takes the database back: a migration is put right by a new one.');
  await chrome.close();
} catch (e) { if (!(e instanceof NotRun)) console.error(e); bad.push(`NOT RUN: ${e.message}`); } finally { if (stack) await stack.stop(); }
print(bad.length ? `\n**They do not fit**\n${bad.map(x => `- ${x}`).join('\n')}` : '\n**They fit**, in that order.');
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, say.join('\n') + '\n');
process.exit(bad.length ? 1 : 0);
