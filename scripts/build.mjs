// Cloudflare Pages build: point config.js at this environment's Supabase project, then copy the site into dist/.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { pinProject } from './config-check.mjs';

execFileSync('node', ['scripts/write-config.mjs'], { stdio: 'inherit' });
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
for (const p of ['index.html', '_headers', 'manifest.webmanifest', 'css', 'js', 'img', 'fonts']) cpSync(p, `dist/${p}`, { recursive: true });
// The security header lets the page talk to this deployment's own Supabase project and no other.
const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
if (supabaseUrl) {
  const h = readFileSync('dist/_headers', 'utf8'), pinned = pinProject(h, supabaseUrl);
  if (pinned === h) throw new Error('build: could not find the Supabase addresses in _headers');
  writeFileSync('dist/_headers', pinned);
}
// Browsers also ask for /favicon.ico on their own, so the approved one is at the top of the site too.
cpSync('img/brand/favicon.ico', 'dist/favicon.ico');
// Which commit this deployment is, so the post-deploy tests know when the new version is live.
writeFileSync('dist/version.json', JSON.stringify({ sha: process.env.CF_PAGES_COMMIT_SHA || '', builtAt: new Date().toISOString() }));
// The service worker carries this build's id, so each deployment replaces the copy saved on phones.
const build = (process.env.CF_PAGES_COMMIT_SHA || String(Date.now())).slice(0, 12);
// Which build is running, for fault reports and bug reports. It is in the code, not in the page: just after a deploy a phone can show the page of
// the build before with the code of this one, and only the code is checked by its fingerprint.
const stamp = readFileSync('dist/js/telemetry.js', 'utf8');
if (!stamp.includes("'__BUILD__'")) throw new Error('build: could not find where the build goes in js/telemetry.js');
if (process.env.CF_PAGES_COMMIT_SHA) writeFileSync('dist/js/telemetry.js', stamp.replace("'__BUILD__'", `'${process.env.CF_PAGES_COMMIT_SHA.slice(0, 7)}'`));
// Every code file is saved with the build (a mix of old and new files would break the app), so the list comes from what was copied.
const files = readdirSync('dist/js').filter(f => f.endsWith('.js')).map(f => `/js/${f}`);
// With each file's fingerprint, so a phone never saves an old file with the new ones (just after a deploy both can be handed out).
const sums = Object.fromEntries([...files, '/css/style.css', '/css/ds.css'].map(f => [f, createHash('sha256').update(readFileSync('dist' + f)).digest('hex')]));
const worker = readFileSync('sw.js', 'utf8'), spot = '/*__SAVED_ANSWER__*/'; if (!worker.includes(spot)) throw new Error('build: could not find where js/saved-answer.js goes in sw.js');
writeFileSync('dist/sw.js', worker.replace(spot, () => readFileSync('js/saved-answer.js', 'utf8')).replace('__BUILD__', build).replace('__SUMS__', JSON.stringify(sums)));
// The installed app tells Chrome on Android which app it is, so a page can know it is already on the phone (js/install.js).
const ORIGIN = { main: 'https://www.squareump.com.au', staging: 'https://staging.squareump.com.au', dev: 'https://dev.squareump.com.au' }[process.env.CF_PAGES_BRANCH];
if (ORIGIN) { const m = JSON.parse(readFileSync('dist/manifest.webmanifest', 'utf8')); m.related_applications = [{ platform: 'webapp', url: `${ORIGIN}/manifest.webmanifest` }]; writeFileSync('dist/manifest.webmanifest', JSON.stringify(m, null, 2) + '\n'); }
// Only the page itself, joining and the search files go through functions/_middleware.js (an association's own address gets its
// own title, preview and details); every other file is served straight from the cache, at no cost.
writeFileSync('dist/_routes.json', JSON.stringify({ version: 1, include: ['/', '/join', '/robots.txt', '/sitemap.xml'], exclude: [] }));
// Search engines: only the production site (built from main) may be listed. Staging, previews and local builds stay hidden.
const SITE = 'https://www.squareump.com.au';
if (process.env.CF_PAGES_BRANCH === 'main') {
  writeFileSync('dist/index.html', readFileSync('dist/index.html', 'utf8').replace('<meta name="robots" content="noindex, nofollow">', '<meta name="robots" content="index, follow">'));
  writeFileSync('dist/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
  const day = new Date().toISOString().slice(0, 10);
  writeFileSync('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['/', '/terms', '/privacy'].map(p => `  <url><loc>${SITE}${p}</loc><lastmod>${day}</lastmod></url>`).join('\n')}\n</urlset>\n`);
  console.log('build: production, open to search engines');
} else {
  writeFileSync('dist/robots.txt', 'User-agent: *\nDisallow: /\n');
  writeFileSync('dist/_headers', readFileSync('dist/_headers', 'utf8').replace('/*\n', '/*\n  X-Robots-Tag: noindex, nofollow\n'));
}
// Dev and staging are marked so a developer always knows where they are (production stays as it is): the page
// carries data-env (js/pre.js and js/app.js show a DEV or STAGING label and put it in the tab title), and the
// installable app gets its own name and the app icon with a corner ribbon, and the browser tab icon an orange or purple
// frame (img/brand/env/, scripts/make-env-icons.py),
// under file names of its own so a phone never keeps the production icon from its saved copy.
const ENV = process.env.SITE_ENV || { dev: 'dev', staging: 'staging' }[process.env.CF_PAGES_BRANCH] || '';
if (ENV === 'dev' || ENV === 'staging') {
  const label = ENV === 'dev' ? 'Dev' : 'Staging';
  writeFileSync('dist/index.html', readFileSync('dist/index.html', 'utf8')
    .replace('<html lang="en-AU">', `<html lang="en-AU" data-env="${ENV}">`)
    .replace('href="/img/brand/app-icon-ios-180.png"', `href="/img/brand/env/app-icon-ios-180-${ENV}.png"`)
    .replace('href="/favicon.ico"', `href="/img/brand/env/favicon-${ENV}.ico"`)
    .replace(/href="\/img\/brand\/tab-icon-(\d+)\.png"/g, `href="/img/brand/env/tab-icon-$1-${ENV}.png"`));
  cpSync(`img/brand/env/favicon-${ENV}.ico`, 'dist/favicon.ico');      // browsers also ask for /favicon.ico on their own
  const m = JSON.parse(readFileSync('dist/manifest.webmanifest', 'utf8'));
  m.name = `Square Ump ${label}`;
  m.short_name = `SU ${label}`;
  m.icons = [192, 512].map(n => ({ src: `/img/brand/env/app-icon-${n}-${ENV}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' }));
  writeFileSync('dist/manifest.webmanifest', JSON.stringify(m, null, 2) + '\n');
  console.log(`build: marked as ${label}`);
} else {
  rmSync('dist/img/brand/env', { recursive: true, force: true });       // production: plain icons only
}
console.log('build: site copied to dist/');
