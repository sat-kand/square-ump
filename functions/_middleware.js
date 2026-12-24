// Search engines and link previews for an association's own address (pdcua.squareump.com.au).
// The page is the same app as everywhere else, so without this its title, description and preview would be Square Ump's,
// and its canonical link would point at www, so Google would never list it. Here the page that is sent out carries the
// association's own name, description, address, preview and details (schema.org), and the address gets its own
// robots.txt and sitemap. The main addresses' landing page only gets its canonical link, so search engines see it
// without running the page's code.
//
// Speed and cost: only the page itself, /join, robots.txt and sitemap.xml come through here (dist/_routes.json; every
// other file is served straight from the cache). The association's details are one small read, kept by Cloudflare for a
// day. Once a few minutes old they are still sent at once and read again behind the visit, so only the first visit of a
// quiet day waits on the database, and a changed name or contact is there from the visit after.
import { readHost } from '../js/sites.js';
import { seoFor, robotsFor, sitemapFor } from '../js/site-seo.js';

const FRESH_SECONDS = 300, KEEP_SECONDS = 86400;

export async function onRequest(context) {
  const { request, env, next } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') return next();
  const url = new URL(request.url);
  const { site, ours, env: siteEnv } = readHost(url.hostname);
  if (url.pathname === '/' && MAIN.includes(url.hostname)) return withCanonical(await next());
  if (!site || !ours) return next();                                     // www, staging, dev and previews: as they are
  const live = !siteEnv;                                                 // only production addresses are listed
  const page = url.pathname === '/' || url.pathname === '/join';
  if (url.pathname === '/robots.txt') return text(robotsFor(url.origin, live), 'text/plain');
  const seen = details(site, siteEnv, env, request, context).catch(e => { console.error('association details', e); return { org: null, base: '' }; });
  const sent = url.pathname === '/sitemap.xml' ? null : next();           // the page and the details are asked for together
  const { org, base } = await seen;
  if (url.pathname === '/sitemap.xml') return org && live ? text(sitemapFor(url.origin, org), 'application/xml') : new Response('Not found', { status: 404 });
  const res = await sent;
  if (!page || !org || !(res.headers.get('content-type') || '').includes('text/html')) return res;
  const seo = seoFor(url.origin, url.pathname, org, base);
  const set = (attr, value) => ({ element: el => el.setAttribute(attr, value) });
  return new HTMLRewriter()
    .on('title', { element: el => el.setInnerContent(seo.title) })
    .on('meta[name="description"]', set('content', seo.description))
    .on('meta[property="og:title"]', set('content', seo.title))
    .on('meta[property="og:description"]', set('content', seo.description))
    .on('meta[property="og:url"]', set('content', seo.url))
    .on('meta[property="og:image"]', set('content', seo.image))
    .on('meta[property="og:image:width"]', { element: el => (seo.imageSize ? el.setAttribute('content', String(seo.imageSize[0])) : el.remove()) })
    .on('meta[property="og:image:height"]', { element: el => (seo.imageSize ? el.setAttribute('content', String(seo.imageSize[1])) : el.remove()) })
    .on('meta[property="og:image:alt"]', set('content', org.name))
    .on('head', { element: el => el.append(`<link rel="canonical" href="${seo.url}">`, { html: true }) })
    .on('script[type="application/ld+json"]', { element: el => el.setInnerContent(JSON.stringify(seo.data).replace(/</g, '\\u003c'), { html: true }) })
    .transform(res);
}

// squareump.com.au shows the same landing page as www, which is the address to list. First in the head, so js/pre.js
// finds it and adds no second one.
const MAIN = ['www.squareump.com.au', 'squareump.com.au'];
function withCanonical(res) {
  if (!(res.headers.get('content-type') || '').includes('text/html')) return res;
  return new HTMLRewriter().on('head', { element: el => el.prepend('<link rel="canonical" href="https://www.squareump.com.au/">', { html: true }) }).transform(res);
}

const text = (body, type) => new Response(body, { headers: { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'public, max-age=3600' } });

// The association's public details (association_site, the same read its public page makes): the saved copy when there is one.
async function details(site, siteEnv, env, request, context) {
  const cache = caches.default;
  const key = new Request(`https://seo-cache.squareump.com.au/v2/${siteEnv || 'live'}/${encodeURIComponent(site)}`);
  const kept = await cache.match(key);
  const read = async () => {
    const { url, key: anon } = await supabaseOf(env, request);
    if (!url || !anon) return { org: null, base: '' };
    const r = await fetch(`${url}/rest/v1/rpc/association_site`, {
      method: 'POST', headers: { apikey: anon, authorization: `Bearer ${anon}`, 'content-type': 'application/json' }, body: JSON.stringify({ p_site: site }) });
    if (!r.ok) throw new Error(`association_site ${r.status}`);
    const found = { org: await r.json(), base: url, at: Date.now() };
    context.waitUntil(cache.put(key, new Response(JSON.stringify(found), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${KEEP_SECONDS}` } })));
    return found;
  };
  if (!kept) return read();
  const saved = await kept.json();
  if (Date.now() - saved.at > FRESH_SECONDS * 1000) context.waitUntil(read().catch(e => console.error('association details', e)));
  return saved;
}

// This deployment's Supabase project: the same public values the app itself uses (js/config.js, written by the build).
async function supabaseOf(env, request) {
  if (env.SUPABASE_URL && env.SUPABASE_ANON_KEY) return { url: env.SUPABASE_URL, key: env.SUPABASE_ANON_KEY };
  const src = await (await env.ASSETS.fetch(new URL('/js/config.js', request.url))).text();
  const m = /supabase:\s*\{\s*url:\s*'([^']*)',\s*anonKey:\s*'([^']*)'/.exec(src);
  return m ? { url: m[1], key: m[2] } : {};
}
