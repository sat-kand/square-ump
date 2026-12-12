// Cloudflare Pages build: point config.js at this environment's Supabase project, then copy the site into dist/.
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';

execFileSync('node', ['scripts/write-config.mjs'], { stdio: 'inherit' });
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
for (const p of ['index.html', '_headers', 'manifest.webmanifest', 'css', 'js', 'img', 'fonts']) cpSync(p, `dist/${p}`, { recursive: true });
// Browsers also ask for /favicon.ico on their own, so the approved one is at the top of the site too.
cpSync('img/brand/favicon.ico', 'dist/favicon.ico');
// Which commit this deployment is, so the post-deploy tests know when the new version is live.
writeFileSync('dist/version.json', JSON.stringify({ sha: process.env.CF_PAGES_COMMIT_SHA || '', builtAt: new Date().toISOString() }));
// The service worker carries this build's id, so each deployment replaces the copy saved on phones.
const build = (process.env.CF_PAGES_COMMIT_SHA || String(Date.now())).slice(0, 12);
// Every code file is saved with the build (a mix of old and new files would break the app), so the list comes from what was copied.
const files = readdirSync('dist/js').filter(f => f.endsWith('.js')).map(f => `/js/${f}`);
writeFileSync('dist/sw.js', readFileSync('sw.js', 'utf8').replace('__BUILD__', build).replace('...__FILES__', files.map(f => JSON.stringify(f)).join(', ')));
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
console.log('build: site copied to dist/');
