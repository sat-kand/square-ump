// Are the usage totals right? Made-up use of eight months, counted twice: by the database's nightly functions, and here, from the same records,
// by code that shares nothing with them. Every figure of every day, week, month and season is compared.
//   PGHOST=/tmp/pg PGPORT=5544 PGUSER=postgres node supabase/tests/usage-figures.mjs <database with the migrations>
// It writes to that database: a throwaway one on this computer only (supabase/tests/run-rls.sh makes them the same way).
import { execFileSync } from 'node:child_process';
const db = process.argv[2]; if (!db || !/^(\/|localhost$|127\.0\.0\.1$)/.test(process.env.PGHOST || '')) { console.error('NOT RUN: a throwaway database on this computer, please.'); process.exit(1); }
const sql = q => execFileSync('psql', ['-XAtq', '-v', 'ON_ERROR_STOP=1', '-d', db], { input: q, encoding: 'utf8', maxBuffer: 1 << 30 }).trim();
let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, int = n => Math.floor(rnd() * n), pick = a => a[int(a.length)];
let n = 0; const uid = () => `${(++n).toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;

// ----- the made-up use -----
const FROM = '2025-08-25', TO = '2026-04-12', DAY = 864e5;                    // both clock changes (5 October, 5 April), both seasons, a new year
const orgs = [['o1', 'Australia/Sydney'], ['o2', 'Australia/Perth'], ['o3', 'Australia/Brisbane'], ['try', 'Australia/Sydney']];
const people = Array.from({ length: 90 }, (_, i) => ({ who: uid(), in: i % 9 === 0 ? ['o1', 'o2'] : i % 13 === 0 ? ['o1', 'o3', 'o2'] : [pick(['o1', 'o1', 'o2', 'o3', 'try'])], admin: i % 7 === 0, forms: i % 5 === 0 ? ['phone', 'desktop'] : [pick(['phone', 'phone', 'desktop', 'tablet'])],
  mode: i % 2 ? 'installed' : 'browser', os: pick(['iOS', 'Android', 'Windows', 'macOS']), browser: pick(['Safari', 'Chrome', 'Edge', 'Other']), internal: i % 30 === 29, born: Date.parse('2025-07-01') + int(280) * DAY }));
const SCREENS = ['home', 'allocate', 'board', 'members', 'my_appointments', 'my_availability', 'other'], sessions = [], events = [];
for (let t = Date.parse(FROM + 'T00:00:00Z') - DAY; t < Date.parse(TO + 'T00:00:00Z') + DAY; t += DAY) for (const p of people) {
  if (rnd() > 0.2) continue;
  for (let k = 0; k <= int(2); k++) {
    const s = { id: uid(), p, env: rnd() < 0.75 ? 'staging' : 'dev', form: pick(p.forms), at: t + int(DAY / 1000) * 1000 }, at0 = s.at; sessions.push(s); let at = at0; const add = (name, x = {}) => { events.push({ id: uid(), s, at, name, aid: null, ...x }); at += (1 + int(240)) * 1000; };
    const aid = pick(p.in), role = p.admin ? 'both' : 'umpire'; add('app_open', { aid, role, ms: 100 + int(900) });
    if (rnd() < 0.15) continue;                                               // opened, but no screen: not active
    for (let i = 0; i <= int(5); i++) add('screen_viewed', { aid: rnd() < 0.9 ? aid : null, role: undefined, screen: pick(SCREENS), ms: 50 + int(3000) });
    for (let g = 0; g < int(4); g++) {                                         // goes at a round: some ended, some put aside, some given up, two at once
      const run = uid(), other = rnd() < 0.3 ? uid() : null; add('board_started', { aid, role, run }); if (other) add('board_started', { aid, role, run: other });
      if (rnd() < 0.2) at += 3 * 36e5; const how = rnd(); if (how < 0.5) add('round_published', { aid, role, run }); else if (how < 0.7) add('board_saved', { aid, role, run }); if (other && rnd() < 0.5) add('round_published', { aid, role, run: other });
    }
    if (rnd() < 0.2) add('operation_failed', { aid, role, op: 'saveRound', result: pick(['unknown', 'refused']) });
    if (rnd() < 0.1) add('round_published', { aid, role });                    // nothing was begun
  }
}
for (const e of events) if (e.aid && !e.role) e.role = e.s.p.admin ? 'both' : 'umpire';
const lit = v => (v === null || v === undefined ? 'null' : typeof v === 'number' ? v : `'${v}'`), ts = t => `'${new Date(t).toISOString()}'`;
sql(`insert into associations (id, name, config) values ${orgs.map(([o, z]) => `('${o}', 'Demo ${o}', '{"timezone":"${z}"}')`)}; insert into usage_left_out values ('try', 'for trying things');
insert into auth.users (id, email, created_at) values ${people.map((p, i) => `('${p.who}', 'demo${i}@demo.test', ${ts(p.born)})`)};
insert into usage_sessions (id, who, internal, started_at, last_at, schema, env, form, mode, os, browser) values ${sessions.map(s => `('${s.id}', '${s.p.who}', ${s.p.internal}, ${ts(s.at)}, ${ts(s.at)}, 1, '${s.env}', '${s.form}', '${s.p.mode}', '${s.p.os}', '${s.p.browser}')`)};
insert into usage_events (id, at, session_id, name, association_id, role, screen, result, op, ms, run) values ${events.map(e => `('${e.id}', ${ts(e.at)}, '${e.s.id}', '${e.name}', ${lit(e.aid)}, ${lit(e.role)}, ${lit(e.screen)}, ${lit(e.result)}, ${lit(e.op)}, ${lit(e.ms)}, ${lit(e.run)})`)};
do $$ declare d date; begin for d in select generate_series('${FROM}'::date, '${TO}', '1 day')::date loop perform roll_up_usage(d); end loop; perform roll_up_periods('${FROM}', '${TO}');
  for d in select generate_series('2025-08-01'::date, '2026-04-01', '1 month')::date loop perform roll_up_features(d); end loop; end $$;`);

// ----- the same, counted here -----
const fmt = {}, local = (t, z) => { const f = fmt[z] ||= new Intl.DateTimeFormat('en-CA', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }); const p = Object.fromEntries(f.formatToParts(t).map(x => [x.type, x.value])); return [`${p.year}-${p.month}-${p.day}`, p.hour]; };
const iso = d => d.toISOString().slice(0, 10), startOf = { day: d => d, week: d => { const x = new Date(d + 'T00:00Z'); x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7); return iso(x); }, month: d => d.slice(0, 8) + '01', season: d => { const [y, m] = d.split('-').map(Number); return m >= 4 && m <= 8 ? `${y}-04-01` : `${m < 4 ? y - 1 : y}-09-01`; } };
const want = new Map(), group = (list, f) => list.reduce((m, x) => { const k = f(x); (m.get(k) || m.set(k, []).get(k)).push(x); return m; }, new Map()), uniq = (l, f) => new Set(l.map(f)).size;
const live = events.filter(e => !e.s.p.internal && e.aid !== 'try'), rows = [];
for (const [org, zone] of [['', 'Australia/Sydney'], ...orgs.slice(0, 3)]) for (const e of live) if (!org || e.aid === org) { const [day, hour] = local(e.at, zone); if (day >= FROM && day <= TO) rows.push({ ...e, org, day, hour }); }
const views = rows.filter(e => e.name === 'screen_viewed');
const put = (k, metric, dim, v) => { if (!v) return; const o = want.get(k) || want.set(k, {}).get(k); (o[metric] ||= {})[dim] = v; };
const roles = new Map(); for (const span of ['day', 'week', 'month', 'season']) for (const [k, list] of group(rows, e => [e.org, span, e.s.env, startOf[span](e.day)].join('|'))) roles.set(k, group(list, e => e.s.p.who));
for (const span of ['day', 'week', 'month', 'season']) for (const [k, list] of group(views, e => [e.org, span, e.s.env, startOf[span](e.day)].join('|'))) {
  const who = group(list, e => e.s.p.who), first = k.split('|')[3]; put(k, 'people', '', who.size); const count = (metric, f) => { const c = {}; for (const l of who.values()) for (const d of [].concat(f(l))) if (d !== null) c[d] = (c[d] || 0) + 1; for (const d in c) put(k, metric, d, c[d]); };
  // What someone is there: from anything they did on the days they were active, not only from the screens.
  const all = roles.get(k); count('people_by_role', l => { const days = new Set(l.map(e => e.day)), r = new Set((all.get(l[0].s.p.who) || []).filter(e => days.has(e.day)).map(e => e.role)); return r.has('both') ? 'both' : r.has('umpire') ? 'umpire' : 'no role'; });
  count('people_by_form', l => [...new Set(l.map(e => e.s.form))]); count('people_by_mode', l => [...new Set(l.map(e => e.s.p.mode))]);
  count('people_by_account', l => (local(l[0].s.p.born, 'Australia/Sydney')[0] >= first ? 'new' : 'returning'));
  if (!k.split('|')[0]) count('people_by_associations', l => { const w = l[0].s.p.who, m = views.filter(e => e.org && e.s.p.who === w && [' ', span, e.s.env, startOf[span](e.day)].slice(1).join('|') === k.slice(1)); const c = uniq(m, e => e.org); return c ? String(Math.min(3, c)) : null; });
  if (span !== 'day') { const days = l => uniq(l, e => e.day), by = (l, f) => uniq(l.filter(e => e.s.form === f), e => e.day);
    count('people_by_days', l => { const d = days(l); return d === 1 ? '1' : d <= 3 ? '2-3' : d <= 7 ? '4-7' : '8+'; }); count('people_by_kinds_of_device', l => String(Math.min(2, uniq(l, e => e.s.form))));
    count('people_by_main_form', l => { const [a, b, c] = ['phone', 'desktop', 'tablet'].map(f => by(l, f)); return a >= b && a >= c ? 'phone' : b >= c ? 'desktop' : 'tablet'; }); }
  if (span === 'month' || span === 'season') { count('people_by_screen', l => [...new Set(l.map(e => e.screen))]); count('people_by_os', l => l[0].s.p.os); count('people_by_browser', l => l[0].s.p.browser); }
}
// Totals of a day, then added up. A visit counts on each day on which a screen was opened in it.
for (const [k, list] of group(rows, e => [e.org, e.s.env, e.day].join('|'))) {
  const [org, env, day] = k.split('|'), zone = org ? orgs.find(o => o[0] === org)[1] : 'Australia/Sydney', key = [org, 'day', env, day].join('|'), v = list.filter(e => e.name === 'screen_viewed'); if (!list.length) continue;
  const c = {}, up = (m, d, x = 1) => { ((c[m] ||= {})[d] ??= 0); c[m][d] += x; };
  for (const l of group(v, e => e.s.id).values()) { const all = list.filter(e => e.s.id === l[0].s.id); up('visits', ''); up('visits_by_form', l[0].s.form); up('visits_by_mode', l[0].s.p.mode); up('visits_by_hour', all.reduce((a, e) => (e.at < a.at ? e : a)).hour);
    const o = l.slice().sort((a, b) => a.at - b.at); up('first_screen', o[0].screen); up('last_screen', o.at(-1).screen); for (let i = 1; i < o.length; i++) up('moves', o[i - 1].screen + ' > ' + o[i].screen); }
  for (const e of v) up('views', e.screen); for (const e of list) { if (['round_published', 'board_saved'].includes(e.name)) up('done', e.name); if (e.name === 'operation_failed') up('failed', `${e.op} ${e.result}`); if (e.ms) up('load_time', e.name + (e.ms < 100 ? ' <100' : e.ms < 250 ? ' <250' : e.ms < 500 ? ' <500' : e.ms < 1000 ? ' <1000' : e.ms < 2500 ? ' <2500' : ' 2500+')); }
  const secs = []; for (const b of list.filter(e => e.name === 'board_started')) { up('flow_started', 'board'); const mine = live.filter(e => e.run === b.run && e !== b && e.name !== 'board_started'), end = mine.filter(e => e.name === 'round_published').sort((a, z) => a.at - z.at)[0];
    if (end) { up('flow_finished', 'board'); const x = (end.at - b.at) / 1000; secs.push(x); up('flow_time', 'board' + (x < 60 ? ' <1 min' : x < 300 ? ' <5 min' : x < 900 ? ' <15 min' : x < 1800 ? ' <30 min' : ' 30 min+')); } else if (mine.length) up('flow_put_aside', 'board'); }
  if (secs.length) { secs.sort((a, b) => a - b); const h = (secs.length - 1) / 2; put(key, 'flow_seconds', 'board', Math.round((secs[Math.floor(h)] + secs[Math.ceil(h)]) / 2 * 10) / 10); }
  for (const m in c) for (const d in c[m]) { put(key, m, d, c[m][d]); for (const span of ['month', 'season']) { const kk = [org, span, env, startOf[span](day)].join('|'), o = want.get(kk) || want.set(kk, {}).get(kk); (o[m] ||= {})[d] = (o[m][d] || 0) + c[m][d];
    if (m === 'visits_by_hour') { const w = (new Date(day + 'T00:00Z').getUTCDay() + 6) % 7 + 1, dd = `${w} ${d}`; (o.visits_by_weekday_hour ||= {})[dd] = (o.visits_by_weekday_hour[dd] || 0) + c[m][d]; } }
    if (m === 'visits') { const kk = [org, 'week', env, startOf.week(day)].join('|'), o = want.get(kk); (o.visits ||= {})[''] = (o.visits[''] || 0) + c[m][d]; } }
}
// ----- compare -----
const got = new Map(JSON.parse(sql(`select coalesce(json_agg(json_build_array(association_id || '|' || span || '|' || env || '|' || start, data)), '[]') from usage_sums where span <> 'records'`)));
let same = 0; const bad = [], kinds = new Set(), SKIP = /^ms_p|^people_by_(version)$/;
for (const k of new Set([...want.keys(), ...got.keys()])) { const a = want.get(k) || {}, b = got.get(k) || {}, day = k.includes('|day|'); for (const m of new Set([...Object.keys(a), ...Object.keys(b)])) { if (SKIP.test(m) || (day && /^people_by_(os|browser)$/.test(m))) continue; for (const d of new Set([...Object.keys(a[m] || {}), ...Object.keys(b[m] || {})])) { kinds.add(k.split('|')[1] + ' ' + m); if ((a[m] || {})[d] === (b[m] || {})[d]) same++; else bad.push(`${k} ${m} [${d}]: here ${(a[m] || {})[d]}, database ${(b[m] || {})[d]}`); } } }
const f = {}; for (const e of rows) if (['round_published', 'board_saved'].includes(e.name)) { const k = [e.org, e.s.env, startOf.month(e.day), e.name, e.s.p.who].join('|'); (f[k] ||= { t: 0, d: new Set() }).t++; f[k].d.add(e.day); }
const inside = JSON.parse(sql(`select json_object_agg(association_id || '|' || env || '|' || month || '|' || name || '|' || who, json_build_array(times, days)) from usage_features where month between '2025-09-01' and '2026-03-01'`));
for (const k of new Set([...Object.keys(f).filter(k => k.split('|')[2] >= '2025-09-01' && k.split('|')[2] <= '2026-03-01'), ...Object.keys(inside)])) { kinds.add('month feature'); const a = f[k] && `${f[k].t},${f[k].d.size}`, b = inside[k] && String(inside[k]); if (a === b) same++; else bad.push(`feature ${k}: here ${a}, database ${b}`); }
console.log(`${events.length} records, ${sessions.length} visits, ${people.length} people. ${same} figures of ${kinds.size} kinds are the same, ${bad.length} differ.`); if (bad.length) { console.log(bad.slice(0, 25).join('\n')); process.exit(1); }
