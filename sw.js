// Square Ump service worker. It makes the app installable, opens it quickly, and keeps it usable with no signal:
// - pages, code and styles: the copy saved with this build, at once (every build saves a whole new set, and the app reloads
//   itself at start-up when a newer one has arrived), so opening the app never waits on the network;
// - fonts, images, association logos and the Supabase library: from the phone once saved (they never change under the same name);
// - data reads from the database: fresh when online, the last copy when offline (so umpires still see their appointments).
//   Each copy is saved under the person who asked for it, so on a shared phone nobody is ever shown someone else's.
// Writes, sign-in and anything else are never touched. Signing out clears the saved data.
const BUILD = '__BUILD__';
const APP = `tu-app-${BUILD}`, STATIC = 'tu-static-v1', DATA = 'tu-data-v2';
const SUMS = __SUMS__;                                        // this build's code and styles, with the fingerprint of each
/*__SAVED_ANSWER__*/                                           // js/saved-answer.js, put here by the build
const CORE = ['/', '/index.html', '/manifest.webmanifest'];
// Pictures and fonts never change under the same name, so they are saved once for each device, not again with every build.
const LASTING = ['/img/brand/logo-horizontal-dark-v2-400.png', '/img/brand/logo-horizontal-v2-400.png', '/img/brand/app-icon-maskable-192.png', '/img/signin-umpires.webp', '/fonts/GoogleSans-Medium.woff', '/fonts/Inter-Variable-latin.woff2'];

// For a moment after a deploy the network can still hand out the file from before it: look at what came, and ask again.
const ownFile = async (cache, u) => {
  for (let i = 0; i < 6; i++) {
    if (i) await new Promise(r => setTimeout(r, 2000 * i));
    try {
      const res = await fetch(`${u}?v=${BUILD}-${i}`, { cache: 'no-store' });
      if (!res.ok) continue;
      const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await res.clone().arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
      if (sum === SUMS[u]) { await cache.put(u, res); return; }
    } catch { /* asked again */ }
  }
  throw new Error(`${u} is not from this build yet`);
};

self.addEventListener('install', e => {
  // Code and styles: this build's and no other's, or this version does not take over (the one before keeps working, and it is
  // tried again at the next opening). Pictures and fonts: what can be saved; a missing one must not stop the app installing.
  e.waitUntil(caches.open(APP).then(c => Promise.all([...Object.keys(SUMS).map(u => ownFile(c, u)),
    ...CORE.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {}))]))
    .then(() => caches.open(STATIC)).then(c => Promise.all(LASTING.map(async u => { if (!(await c.match(u))) await c.add(u).catch(() => {}); })))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => (k.startsWith('tu-app-') && k !== APP) || (k.startsWith('tu-data-') && k !== DATA)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('message', e => {
  if (e.data === 'clear-data') { clears++; e.waitUntil(caches.delete(DATA)); }
  if (e.data === 'network?' && e.source) e.source.postMessage({ type: 'network', online: lastOnline });
});

// Tell the open pages whether the last request reached the internet, so they can say "You're offline".
// (A phone at a ground often shows signal but gets no data, so the browser's own online flag is not enough.)
let lastOnline = true;
const tell = online => { if (online === lastOnline) return; lastOnline = online; self.clients.matchAll().then(cs => cs.forEach(c => c.postMessage({ type: 'network', online }))); };
// Whose data a database read is: the person in its sign-in token (it is only a label for the saved copy; the database itself
// checks the token). A read with no person in it is saved apart from everyone's.
const person = req => {
  try { const t = (req.headers.get('authorization') || '').split(' ')[1].split('.')[1]; return JSON.parse(atob(t.replace(/-/g, '+').replace(/_/g, '/'))).sub || 'none'; }
  catch { return 'none'; }
};
const dataKey = req => { const u = new URL(req.url); u.searchParams.set('su-person', person(req)); return u.href; };
// Raised by each sign-out: an answer to a read sent before it is not saved, or the cleared store would come back.
let clears = 0;
// As it is saved: with the time, so the page can say how old it is. And of a person only their name from the start-up answer, which is asked at
// every start: the rest (date of birth, phone, address) is not needed without a signal.
const toKeep = async (req, res) => {
  const headers = new Headers(res.headers); headers.set('x-su-saved', String(Date.now())); headers.delete('content-encoding'); headers.delete('content-length');
  let body = res.body;
  if (new URL(req.url).pathname.endsWith('/rpc/start_context')) {
    const d = await res.json(), names = ['email', 'name', 'first_name', 'last_name'];
    for (const m of (d && d.memberships) || []) if (m.people) m.people = Object.fromEntries(names.filter(k => k in m.people).map(k => [k, m.people[k]]));
    body = JSON.stringify(d);
  }
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
};
const fresh = async (req, cacheName, key = req) => {
  const at = clears;
  try {
    const res = await fetch(req);
    tell(true);
    if (res && res.ok && (cacheName !== DATA || at === clears)) {
      const copy = res.clone(), save = async () => { const kept = cacheName === DATA ? await toKeep(req, copy) : copy, c = await caches.open(cacheName); if (cacheName !== DATA || at === clears) await c.put(key, kept); };
      save().catch(() => {});                          // the page does not wait for it
    }
    return res;
  } catch (err) {
    tell(false);
    const hit = await caches.match(key, { ignoreVary: true }) || (cacheName === DATA && await coveringAnswer(await caches.open(DATA), key));
    if (hit) return hit;
    throw err;
  }
};
// This build's saved copy first; from the network (and then saved) only for a file the build did not list.
const inBuild = async (req, key) => {
  const hit = await caches.match(key, { cacheName: APP, ignoreVary: true });
  if (!hit) return fresh(req, APP, key);
  // A copy saved after a redirect (/index.html -> /) is refused for a page load, so hand back a clean one.
  return hit.redirected ? new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: hit.headers }) : hit;
};
const saved = async (req, cacheName) => {
  const hit = await caches.match(req);
  if (hit && !(hit.type === 'opaque' && req.mode === 'cors')) return hit;      // a copy we may not read is no answer to a picture asked for openly: it would stay broken
  const res = await fetch(req);
  if (res && (res.ok || res.type === 'opaque')) { const c = await caches.open(cacheName); c.put(req, res.clone()); }
  return res;
};

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (['/version.json', '/sw.js', '/robots.txt', '/sitemap.xml'].includes(url.pathname)) return;       // straight from the site (search files are made per address)
    if (req.mode === 'navigate') { e.respondWith(inBuild(req, '/index.html')); return; }       // every page is the same index.html
    if (/^\/(fonts|img)\//.test(url.pathname)) { e.respondWith(saved(req, STATIC)); return; }
    e.respondWith(inBuild(req, url.pathname === '/' ? '/index.html' : url.pathname));
    return;
  }
  // An association's logo: each picture has a name of its own and never changes, so it is downloaded once.
  if (url.pathname.startsWith('/storage/v1/object/public/association-logos/') && url.hostname.endsWith('.supabase.co')) { e.respondWith(saved(req, STATIC)); return; }
  if (url.pathname.startsWith('/rest/v1/') && url.hostname.endsWith('.supabase.co')) { e.respondWith(fresh(req, DATA, dataKey(req))); return; }
});
