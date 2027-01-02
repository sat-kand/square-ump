// How much the two heaviest pages ask for, and how still every page stands, with five seasons of made-up data: npm run test:budget
// Counted at the made-up database itself: everything the page sends, what it reads ahead and behind the scenes too, until 4 seconds after it is
// drawn. A page over its number fails. The numbers were agreed on 1 January 2027 (Step 7); the times are for comparing, not a promise.
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { NotRun, REPO, startStack } from './stack.mjs';
const { chromium } = createRequire(join(REPO, 'e2e/package.json'))('@playwright/test');

const ADMIN = 'test-officer@thirdumpire.test', UMPIRE = 'u5@demo.test', DESK = { width: 1280, height: 900 }, PHONE = { width: 390, height: 844 };
const PAGES = [[ADMIN, '/reports', 30], [UMPIRE, '/appointments', 25], [UMPIRE, '/my', 25], [UMPIRE, '/stats', 30], [ADMIN, '/allocate', 20], [ADMIN, '/members', 15]], SHIFT = 0.1, RUNS = Number(process.env.RUNS || 3);
const from = process.argv[2] || REPO, size = { members: 1500, games: 3000, seasons: 5, others: 2, ...JSON.parse(process.env.SIZE || '{}') }, bad = [];
const median = a => [...a].sort((x, y) => x - y)[a.length >> 1];
let stack;
try {
  stack = await startStack(); stack.migrate('app', from); stack.people('app'); stack.sql('-d', 'app', ...Object.entries(size).flatMap(([k, v]) => ['-v', `${k}=${v}`]), '-f', join(REPO, 'e2e/local/seasons.sql'));
  const site = await stack.serve(from, 'app'), b = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost', '--enable-precise-memory-info'] }); site.state.delay = 30;
  console.log(`${site.sql("select (select count(*) from games where association_id = 'perf') || ' games, ' || (select count(*) from appointments where association_id = 'perf') || ' appointments, ' || (select count(*) from match_reports) || ' match reports'")}, 30 ms added to every answer, middle of ${RUNS} runs\n`);
  console.log('| Page | Screen | Requests | At most | KB | Shown after | Memory | Moved, first visit | Moved, again |\n|---|---|---|---|---|---|---|---|---|');
  const drawn = p => p.waitForFunction(() => { const m = document.querySelector('main'); return m?.dataset.path && !m.classList.contains('busy') && !m.querySelector('.loading') && m.innerText.length > 40; }, null, { timeout: 60_000 });
  const asked = () => site.state.log.filter(x => x.p.startsWith('/rest/'));
  const person = async (who, viewport, more = {}) => {
    const c = await b.newContext({ baseURL: site.url, viewport, ...more, timezoneId: 'Australia/Sydney', serviceWorkers: 'block' });
    await c.addInitScript(x => { if (!localStorage.getItem('sb-localhost-auth-token')) { localStorage.setItem('sb-localhost-auth-token', x); localStorage.setItem('pdca-org', 'perf'); localStorage.setItem('pdca-org-picked', 'perf'); }
      window.__moved = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__moved += e.value; }).observe({ type: 'layout-shift', buffered: true }); }, JSON.stringify(site.session(who)));
    const p = await c.newPage(); p.on('pageerror', e => bad.push(`a script error: ${e}`)); return p;
  };
  for (const [who, path, most] of PAGES) for (const screen of [DESK, PHONE]) {
    const got = [];
    for (let i = 0; i < RUNS; i++) {
      const p = await person(who, screen); site.state.log.length = 0; const t = Date.now(); await p.goto(path); await drawn(p); const shown = Date.now() - t; await p.waitForTimeout(4000); const l = asked(), moved = await p.evaluate(() => window.__moved), mb = await p.evaluate(() => performance.memory.usedJSHeapSize / 1048576);
      await p.reload(); await drawn(p); await p.waitForTimeout(800); got.push({ n: l.length, failed: l.filter(x => !(x.s < 400)).length, kb: l.reduce((a, x) => a + (x.down || 0), 0) / 1024, shown, mb, moved, again: await p.evaluate(() => window.__moved) }); await p.context().close();
    }
    const m = k => median(got.map(x => x[k])), worst = k => Math.max(...got.map(x => x[k])), name = screen === DESK ? 'computer' : 'phone';
    console.log(`| ${path} | ${name} | ${worst('n')} | ${most} | ${Math.round(m('kb'))} | ${m('shown')} ms | ${Math.round(m('mb'))} MB | ${worst('moved').toFixed(3)} | ${worst('again').toFixed(3)} |`);
    if (worst('n') > most) bad.push(`${path} on a ${name} asked ${worst('n')} times, and ${most} is the most`);
    if (worst('failed')) bad.push(`${path} on a ${name}: ${worst('failed')} answers were errors`);
    if (Math.max(worst('moved'), worst('again')) > SHIFT) bad.push(`${path} on a ${name} moved by ${Math.max(worst('moved'), worst('again')).toFixed(3)}, and ${SHIFT} is the most`);
  }
  // Match reports opened as people do, from Allocate, without ever loading the site again: the first time, and again when the list is due (20 seconds)
  // and a report has come in meanwhile. Counted from the first touch of the link, so what is read ahead counts as well (Allocate may have
  // read it already while nothing else was going on: that is in Allocate's own number above).
  console.log('\n| Match reports opened by | Requests from then, first time | Shown | Again after 21 s | The new report shows |\n|---|---|---|---|---|');
  // Touch: the installed app, with its tabs at the bottom.
  for (const [how, screen, more] of [['mouse', DESK, {}], ['touch', PHONE, { hasTouch: true, isMobile: true }], ['keyboard', DESK, {}]]) {
    const p = await person(ADMIN, screen, more); await p.addInitScript(touch => { if (touch) try { sessionStorage.setItem('tu-app-preview', '1'); } catch { /* not in a frame */ } const now = Date.now.bind(Date); window.__later = 0; Date.now = () => now() + window.__later; }, how === 'touch'); await p.goto('/allocate'); await drawn(p); await p.waitForTimeout(3000);
    const go = async path => { const a = p.locator(`a[href="${path}"]:visible`).first(); if (how === 'touch') await a.tap(); else if (how === 'keyboard') { await a.focus(); await p.keyboard.press('Enter'); } else { await a.hover(); await p.waitForTimeout(120); await a.click(); } };
    const at = path => p.waitForFunction(x => location.pathname === x && !document.querySelector('main.busy, main .loading'), path, { timeout: 30_000 }), missing = () => p.locator('.rep-row', { hasText: /Missing|Not sent|No report/i }).count();
    site.state.log.length = 0; let t = Date.now(); await go('/reports'); await at('/reports'); await p.locator('.rep-row').first().waitFor({ timeout: 30_000 }); const shown = Date.now() - t; await p.waitForTimeout(4000); const first = asked().length, text = await p.locator('.reports-page').innerText();
    await go('/allocate'); await at('/allocate'); await p.waitForTimeout(500);
    // In the week the page opens on: the newest with a game played, by Sydney's date. On a Saturday that week has no report yet.
    const added = site.sql("with one as (select a.association_id, a.game_id, a.pid, a.date, g.round_id from appointments a join games g on g.association_id = a.association_id and g.id = a.game_id join rounds r on r.association_id = g.association_id and r.id = g.round_id where a.association_id = 'perf' and r.published and date_trunc('week', a.date) = (select max(date_trunc('week', x.date)) from appointments x join games y on y.association_id = x.association_id and y.id = x.game_id join rounds z on z.association_id = y.association_id and z.id = y.round_id where x.association_id = 'perf' and z.published and x.date <= (now() at time zone 'Australia/Sydney')::date) and a.date <= (now() at time zone 'Australia/Sydney')::date and not exists (select 1 from match_reports m where m.association_id = a.association_id and m.game_id = a.game_id and m.pid = a.pid) limit 1) insert into match_reports (association_id, game_id, pid, email, round_id, game_date, data) select association_id, game_id, pid, 'u' || substr(pid, 2) || '@demo.test', round_id, date, '{\"answers\":{},\"questions\":[]}' from one returning game_id");
    await p.evaluate(() => { window.__later += 21_000; }); site.state.log.length = 0; t = Date.now(); await go('/reports'); await at('/reports');
    const changed = await p.waitForFunction(was => { const e = document.querySelector('.reports-page'); return e && e.innerText !== was; }, text, { timeout: 10_000 }).then(() => Date.now() - t, () => null); await p.waitForTimeout(1500); const again = asked().length;
    console.log(`| ${how} | ${first} | ${shown} ms | ${again} | ${changed === null ? '**never**' : `${changed} ms`} |`);
    if (!added) bad.push('no report could be added, so nothing was tried'); if (first > 30) bad.push(`Match reports by ${how} asked ${first} times, and 30 is the most`); if (changed === null || changed > 3000) bad.push(`Match reports by ${how}: a new report was not shown within 3 seconds`);
    await p.context().close();
  }
  if (from === REPO) {
    // Back through every season, a week at a time: each week is read when it is asked for, and the last one shows what is stored.
    const p = await person(ADMIN, DESK); await p.goto('/reports'); await drawn(p); await p.waitForTimeout(1000); site.state.log.length = 0; let weeks = 1; const early = p.getByRole('button', { name: 'Earlier week' }), label = p.locator('.rep-week-label strong');
    while (await early.getAttribute('aria-disabled') !== 'true') { const was = await label.innerText(); await early.click(); await p.waitForFunction(w => document.querySelector('.rep-week-label strong')?.innerText !== w && !document.querySelector('.reports-page.busy'), was, { timeout: 20_000 }).catch(() => {}); if (await label.innerText() === was) break; weeks++; }
    const n = asked().length, want = +site.sql("select count(distinct date_trunc('week', d.date)) from game_days d join appointments a using (association_id, game_id, date) join rounds r on r.association_id = d.association_id join games g on g.association_id = d.association_id and g.id = d.game_id and g.round_id = r.id where d.association_id = 'perf' and r.published and d.date <= (now() at time zone 'Australia/Sydney')::date"), rows = await p.locator('.rep-row').count();
    const stored = +site.sql("select count(*) from (select distinct game_id, pid from appointments where association_id = 'perf' and date = (select min(date) from appointments where association_id = 'perf')) x");
    console.log(`\nMatch reports, back to the first week: ${weeks} of ${want} weeks, ${(n / (weeks - 1)).toFixed(1)} requests each. The first has ${rows} of ${stored} lines.`);
    if (weeks !== want || rows !== stored) bad.push('not every older week, or not everything in it, can be reached'); if (n / (weeks - 1) > 6) bad.push('an older week asks for too much');
  }
  await b.close();
} catch (e) { if (!(e instanceof NotRun)) console.error(e); bad.push(`NOT RUN: ${e.message}`); } finally { if (stack) await stack.stop(); }
console.log(bad.length ? `\nFAILED\n${[...new Set(bad)].map(x => `- ${x}`).join('\n')}` : '\nPassed: every page is within its number.'); process.exit(bad.length ? 1 : 0);
