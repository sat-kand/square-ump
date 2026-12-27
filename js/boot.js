// The first code the page runs (index.html loads this, and this loads the app). Two jobs, done before any of the app itself has run:
//  1. The installed app's launch screen goes up at once, so the loading ring and the launch screen are never two different screens.
//  2. A newer version of the app is taken up first. The old service worker still serves the page, so without this the old app
//     would start, find the new version a moment later, and restart behind the launch screen: the screen flashed and loaded twice.
//     Here nothing of the old app has run, so the new files are simply the ones that load. It never waits long; offline or slow, it starts as it is.
// This file stays small and imports nothing of the app, so it is never part of a mix of old and new files.
(async () => {
  if (document.documentElement.hasAttribute('data-home')) return;      // the landing page's own address (js/pre.js): no app
  try {
    // Installed on a phone (or previewed as installed: ?app=1) — the same test as isAppMode() in app-shell.js.
    const ss = window.sessionStorage;
    const q = new URLSearchParams(location.search).get('app');
    if (q === '1') ss.setItem('tu-app-preview', '1');
    if (q === '0') ss.removeItem('tu-app-preview');
    const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || ss.getItem('tu-app-preview') === '1';
    if (installed && matchMedia('(max-width: 640px)').matches) {
      const el = document.createElement('div');
      el.id = 'launch'; el.setAttribute('aria-hidden', 'true');
      el.innerHTML = '<span class="launch-logo"><img src="/img/brand/app-icon-maskable-192.png" alt="" width="96" height="96"><span class="launch-ring"></span></span>';
      document.body.append(el);
      setTimeout(() => { if (el.isConnected && !el.classList.contains('gone') && !window.__pdca) el.remove(); }, 15000);       // whatever happens, the app appears
    }
  } catch { /* no storage (private mode): the app draws it itself */ }

  const sw = navigator.serviceWorker;
  let swapped = false;
  try {
    if (sw && sw.controller) {
      sw.addEventListener('controllerchange', () => { swapped = true; });
      const reg = await sw.getRegistration();
      if (reg) {
        await Promise.race([reg.update(), new Promise(r => setTimeout(r, 1500))]);       // is there a newer version?
        if (!swapped && (reg.installing || reg.waiting)) {                                  // yes: wait for it to take over (it saves its files first)
          await Promise.race([new Promise(r => sw.addEventListener('controllerchange', r, { once: true })), new Promise(r => setTimeout(r, 5000))]);
        }
      }
    } else {
      // First visit: nothing is saved yet, so ask for the app's files together rather than one after another.
      for (const f of ['config', 'sites', 'shared-login', 'ui', 'logic', 'rounds', 'views-admin', 'views-umpire', 'views-member', 'views-org', 'views-join', 'views-site', 'store-supabase',
        'supabase-map', 'vendor-supabase', 'withdrawals', 'player-umpire', 'org-setup', 'install', 'app-shell', 'brand', 'flags', 'meetings', 'views-meetings', 'app']) {
        const l = document.createElement('link'); l.rel = 'modulepreload'; l.href = `/js/${f}.js`; document.head.append(l);
      }
    }
    // The stylesheets were loaded by the old version before it handed over, so they are loaded again from the new one:
    // new code with old styles draws new parts of the page unstyled. (The service worker ignores the query, so this is its saved copy.)
    if (swapped) {
      await Promise.all([...document.querySelectorAll('link[rel="stylesheet"]')].filter(l => l.href.startsWith(location.origin)).map(old => new Promise(done => {
        const l = old.cloneNode();
        l.href = `${old.href.split('?')[0]}?b=${Date.now()}`;
        l.onload = l.onerror = () => { old.remove(); done(); };
        old.after(l);
        setTimeout(done, 3000);
      })));
    }
  } catch { /* start as it is */ }
  try { await import('/js/app.js'); try { sessionStorage.removeItem('su-start-again'); } catch { /* no storage */ } } catch (e) {
    // The app's files do not fit together (opened in the moment a new version was going out): start again with fresh ones.
    console.error(e);
    // Nobody is signed in yet and the app is not there to say so: one line for this tab, sent if it does start (js/telemetry.js).
    try { const ss = window.sessionStorage, was = JSON.parse(ss.getItem('su-early') || '[]'); if (was.length < 5) ss.setItem('su-early', JSON.stringify([...was, { fault: 'start', severity: 'error', error: /^[A-Za-z]{2,40}$/.test(e && e.name) ? e.name : 'Error', op: 'boot' }])); } catch { /* no storage */ }
    let n = 0; try { n = Number(sessionStorage.getItem('su-start-again') || 0); sessionStorage.setItem('su-start-again', n + 1); } catch { n = 9; }
    if (n < 4 && navigator.onLine) {
      try { for (const k of await caches.keys()) if (k.startsWith('tu-app-')) await caches.delete(k); const reg = sw && await sw.getRegistration(); if (reg) await reg.unregister();
        // The browser's own copies too: every code file is asked for again (sw.js lists them).
        const list = [...new Set((await (await fetch('/sw.js', { cache: 'no-store' })).text()).match(/\/js\/[\w-]+\.js/g) || [])];
        await Promise.all(list.map(u => fetch(u, { cache: 'reload' })));
      } catch { /* started again with what there is */ }
      setTimeout(() => location.reload(), 1500 * (n + 1));
      return;
    }
    document.getElementById('launch')?.remove();
    document.getElementById('app').innerHTML = '<div class="card narrow"><h2>Could Not Start</h2><p class="muted">Check your connection, then try again.</p><p><button class="btn primary" type="button">Try again</button></p></div>';
    document.querySelector('#app button').onclick = () => { try { sessionStorage.removeItem('su-start-again'); } catch { /* fine */ } location.reload(); };
  }
})();
