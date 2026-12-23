// Runs in <head>, before the page is drawn (a plain script, not a module, so nothing is shown first). It decides whether the
// public landing page (the static #landing in index.html, the part search engines read) or the app is shown:
// the landing page only at / for someone signed out in a browser. Signed in, coming back from a sign-in link, in the installed
// app, or on any other address, the app shows instead (html.lp-off), so nobody sees the landing page flash first.
(function () {
  // Android says once, early in each page load, that the app can be installed: kept here for js/install.js, which loads later.
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); window.__installPrompt = e; });
  // An association's own address (js/sites.js): never the landing page; the app draws the association's public page.
  var site = /^(?!www\.|staging\.|dev\.)[a-z0-9-]+\.(squareump\.com\.au|localhost)$/.test(location.hostname);
  var off = site || location.pathname !== '/';
  try {
    var q = location.search + location.hash;
    if (/[?&#](code|access_token|error_description|source)=/.test(q)) off = true;          // a sign-in coming back, or opened as the app
    if (matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || sessionStorage.getItem('tu-app-preview') === '1' || /[?&]app=1/.test(location.search)) off = true;
    for (var i = 0; i < localStorage.length && !off; i++) if (/^sb-.+-auth-token$/.test(localStorage.key(i))) off = true;     // a saved session
    if (/(^|; )su-login(-staging|-dev)?\.0=/.test(document.cookie)) off = true;             // signed in on an association's address
    var demo = localStorage.getItem('pdca-umpires-demo-v2');
    if (demo && JSON.parse(demo).session) off = true;
  } catch (e) { /* no storage: the app sorts it out once it starts */ }
  // Asked for by name (the logo on an association's page): the landing page, signed in or in the installed app too.
  if (!site && location.pathname === '/' && /[?&]home=1/.test(location.search)) off = false;
  if (off) { document.documentElement.classList.add('lp-off'); document.title = 'Square Ump'; }
  // The app's own ground photo (sign-in and launch screens) is asked for early, as before; the landing page has photos of its own.
  if (off) { var pl = document.createElement('link'); pl.rel = 'preload'; pl.as = 'image'; pl.href = '/img/landing-umpire.jpg'; document.head.appendChild(pl); }
  // Dev and staging builds (data-env, set by scripts/build.mjs) say so in the tab title too.
  var env = document.documentElement.getAttribute('data-env');
  if (env) document.title = env.toUpperCase() + ' · ' + document.title;
  // The address search engines should use for this page (only the public ones have one).
  var pub = { '/': '/', '/terms': '/terms', '/privacy': '/privacy' }[location.pathname];
  if (pub) { var l = document.createElement('link'); l.rel = 'canonical'; l.href = (site && pub === '/' ? location.origin : 'https://www.squareump.com.au') + pub; document.head.appendChild(l); }
})();
