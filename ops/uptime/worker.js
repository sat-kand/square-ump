// Is Square Ump there? A Cloudflare Worker that looks every five minutes, from outside, and tells Healthchecks.io when all is well.
// Not in use until the owner sets it up by hand: docs/MONITORING.md has the steps, the numbers and the way back. Nothing here is deployed by a push.
//
// Healthchecks emails when it has not heard "well" for 12 minutes, and again when it hears it. So the site, the database, signing in, this job and
// Cloudflare's own clock are all watched by the same silence, and nothing has to be remembered here between two runs.
// It only reads, signed out, what any visitor can read: no sign-in, no code, no write, no name of anyone. What it saw is never written down but for
// which part failed and how.
//
// Settings (wrangler.example.toml): APP, SITE, SITE_ID, API, API_KEY (the public key that is in js/config.js). Secret: PING_URL.
export const WAIT = 8000, AGAIN = 20000;
const say = (ok, why) => { if (!ok) throw new Error(why); };
const json = async r => { try { return JSON.parse(await r.text()); } catch { throw new Error('answered something that is not data'); } };

// What is asked, and what a good answer looks like: "200 OK" alone is not one (an error page can say that too).
export const CHECKS = {
  app: async (get, env) => {
    const page = await get(`${env.APP}/`), text = await page.text(); say(/<main[^>]* id="app"/.test(text) && text.includes('/js/boot.js'), 'the page is not the app');
    const v = await json(await get(`${env.APP}/version.json`)); say(/^[0-9a-f]{40}$/.test(v.sha || ''), 'no version');
  },
  // An association's own address: its name service, the page made for it, and that it is that association's.
  association: async (get, env) => { const text = await (await get(`${env.SITE}/`)).text(); say(text.includes(`<link rel="canonical" href="${env.SITE}/">`), 'not the association’s page'); },
  database: async (get, env) => {
    const a = await json(await get(`${env.API}/rest/v1/rpc/association_site?p_site=${encodeURIComponent(new URL(env.SITE).hostname.split('.')[0])}`, { apikey: env.API_KEY }));
    say(a && a.id === env.SITE_ID, 'not the association asked for');
  },
  signin: async (get, env) => { const a = await json(await get(`${env.API}/auth/v1/health`, { apikey: env.API_KEY })); say(a && a.name === 'GoTrue', 'not the sign-in service'); },
};

export async function look(env, fetcher = fetch, names = Object.keys(CHECKS)) {
  const get = async (url, headers = {}) => {
    const r = await fetcher(url, { headers: { ...headers, 'user-agent': 'square-ump-uptime', 'cache-control': 'no-cache' }, redirect: 'manual', signal: AbortSignal.timeout(WAIT) });
    say(r.status === 200, `answered ${r.status}`); return r;
  };
  const found = await Promise.all(names.map(async n => { try { await CHECKS[n](get, env); return null; } catch (e) { return [n, /abort|timeout/i.test(`${e && e.name}`) ? `no answer in ${WAIT / 1000} seconds` : e instanceof TypeError ? 'could not be reached' : e.message]; } }));
  return Object.fromEntries(found.filter(Boolean));
}

/** One run: what failed is looked at once more after 20 seconds, so that one dropped request says nothing. Then Healthchecks is told. */
export async function run(env, { fetcher = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  let bad = await look(env, fetcher);
  if (Object.keys(bad).length) { await sleep(AGAIN); bad = await look(env, fetcher, Object.keys(bad)); }
  const ok = !Object.keys(bad).length;
  // All well: the signal. Not well: no signal, and a line in Healthchecks' own log of what was wrong (/log neither alarms nor calms it).
  for (let i = 0; i < 3; i++) {
    try { const r = await fetcher(env.PING_URL + (ok ? '' : '/log'), { method: 'POST', body: ok ? 'all well' : Object.entries(bad).map(([n, why]) => `${n}: ${why}`).join('\n'), redirect: 'manual', signal: AbortSignal.timeout(WAIT) }); if (r.status === 200) break; } catch { /* once more */ }
    await sleep(2000);
  }
  return { ok, bad };
}

export default {
  scheduled(_event, env, ctx) { ctx.waitUntil(run(env)); },
  fetch: () => new Response('Not found', { status: 404 }),          // it has no page: nobody can set it off
};
