// Runs in <head>, before the page is drawn (a plain script, not a module, so nothing is shown first). It decides whether the
// public landing page (the static #landing in index.html, the part search engines read) or the app is shown:
// the landing page only at / for someone signed out in a browser. Signed in, coming back from a sign-in link, in the installed
// app, or on any other address, the app shows instead (html.lp-off), so nobody sees the landing page flash first.
(function () {
  // Android says once, early in each page load, that the app can be installed: kept here for js/install.js, which loads later.
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); window.__installPrompt = e; });
  // An association's own address (js/sites.js): never the landing page; the app draws the association's public page.
  // squareump.com.au, without www, is the landing page and nothing else, signed in or not: the installed app claims only www,
  // so a link to it stays in the browser (the logo on an association's page). Its other links and pages go to www.
  if (location.hostname === 'squareump.com.au') { onHome('https://www.squareump.com.au'); return; }
  if (location.hostname === 'home.localhost') { onHome(location.origin.replace('home.', '')); return; }                       // the same, for the demo
  // A sign-out on an association's address that the server did not hear about comes past here (js/shared-login.js): the main
  // address removes its own copy of the sign-in, then goes back. Only after a real sign-out, so a link cannot sign anyone out.
  var main = /^(www|staging|dev)\.squareump\.com\.au$/.exec(location.hostname);
  if (main && location.pathname === '/signed-out') { signedOut(main[1] === 'www' ? '' : '-' + main[1]); return; }
  var site = /^(?!www\.|staging\.|dev\.)[a-z0-9-]+\.(squareump\.com\.au|localhost)$/.test(location.hostname);
  var off = site || location.pathname !== '/', installed = false, demoIn = false;
  try {
    var q = location.search + location.hash;
    if (/[?&#](code|access_token|error_description|source)=/.test(q)) off = true;          // a sign-in coming back, or opened as the app
    installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || sessionStorage.getItem('tu-app-preview') === '1' || /[?&]app=1/.test(location.search);
    if (installed) off = true;
    for (var i = 0; i < localStorage.length && !off; i++) if (/^sb-.+-auth-token$/.test(localStorage.key(i))) off = true;     // a saved session
    if (/(^|; )__Secure-su-login(-staging|-dev)?\.0=/.test(document.cookie)) off = true;             // signed in on an association's address
    var demo = localStorage.getItem('pdca-umpires-demo-v2');
    if (demo && JSON.parse(demo).session) off = demoIn = true;
  } catch (e) { /* no storage: the app sorts it out once it starts */ }
  if (off) { document.documentElement.classList.add('lp-off'); document.title = 'Square Ump'; }
  sideMenu();
  if (site && location.pathname === '/') {
    document.documentElement.classList.add('no-bar');           // its public page has no top bar (js/app.js, noBar)
    early('/img/banners/cricket-club-' + (matchMedia('(max-width: 640px)').matches ? 800 : 1400) + '.webp');      // its banner photo (.site-hero in css/ds.css)
  }
  // The photo behind signing in, joining and the installed app's launch screen (js/auth-page.js) is asked for early, only where it shows.
  if (off && (/^\/(signin|join)(\/|$)/.test(location.pathname) || installed)) early('/img/signin-umpires.webp');
  // Dev and staging builds (data-env, set by scripts/build.mjs) say so in the tab title too.
  var env = document.documentElement.getAttribute('data-env');
  if (env) document.title = env.toUpperCase() + ' · ' + document.title;
  // The address search engines should use for this page (only the public ones have one).
  var pub = { '/': '/', '/terms': '/terms', '/privacy': '/privacy' }[location.pathname];
  if (pub) canonical((site && pub === '/' ? location.origin : 'https://www.squareump.com.au') + pub);

  // Desktop, signed in: the side menu's place is kept from the first moment, blue as it will be, so the page does not move over when the
  // menu itself is drawn (js/app.js, drawHeader). It was there last time, or this is the first time on this device. Signed out, installed,
  // or without a menu last time: nothing is kept free. An association's own address has it for its admins only, so only when it did last time.
  function sideMenu() {
    try {
      if (!off || installed || /^\/(signin|signed-out)(\/|$)/.test(location.pathname)) return;
      var was = localStorage.getItem('su-side-on'), signedIn = demoIn || /(^|; )__Secure-su-login(-staging|-dev)?\.0=/.test(document.cookie);
      for (var i = 0; i < localStorage.length && !signedIn; i++) if (/^sb-.+-auth-token$/.test(localStorage.key(i))) signedIn = true;
      if (!signedIn || was === 'no' || (site && was !== 'yes')) return;
      document.documentElement.classList.add('has-side', 'side-early');
      if (localStorage.getItem('su-side') === 'collapsed') document.documentElement.classList.add('side-collapsed');
    } catch (e) { /* no storage: the menu takes its place when it is drawn */ }
  }

  function early(photo) { var l = document.createElement('link'); l.rel = 'preload'; l.as = 'image'; l.href = photo; l.setAttribute('fetchpriority', 'high'); document.head.appendChild(l); }

  // The landing page may arrive with one already (functions/_middleware.js): it is pointed at this page, not doubled.
  function canonical(href) { var l = document.querySelector('link[rel=canonical]') || document.createElement('link'); l.rel = 'canonical'; l.href = href; document.head.appendChild(l); }

  function signedOut(env) {
    document.documentElement.setAttribute('data-home', '');                                  // js/boot.js: the app is not started
    document.documentElement.classList.add('lp-off');
    try {
      if (new RegExp('(^|; )__Secure-su-login' + env + '-out=1(;|$)').test(document.cookie))
        Object.keys(localStorage).forEach(function (k) { if (/^sb-.+-auth-token/.test(k)) localStorage.removeItem(k); });
    } catch (e) { /* no storage: nothing is held */ }
    var from = /[?&]from=([a-z0-9-]+)(&|$)/.exec(location.search);
    location.replace(from ? 'https://' + from[1] + env + '.squareump.com.au/' : '/');
  }

  function onHome(main) {
    if (location.pathname !== '/' || /[?&#](code|access_token|error_description|source)=/.test(location.search + location.hash)) { location.replace(main + location.pathname + location.search + location.hash); return; }
    document.documentElement.setAttribute('data-home', '');                                  // js/boot.js: the app is not started
    canonical('https://www.squareump.com.au/');
    document.addEventListener('DOMContentLoaded', function () {
      document.querySelectorAll('link[rel=manifest]').forEach(function (e) { e.remove(); });      // not a second app to install
      document.querySelectorAll('a[href^="/"]').forEach(function (a) { var h = a.getAttribute('href'); if (h !== '/') a.href = main + h; });
    });
  }
})();
