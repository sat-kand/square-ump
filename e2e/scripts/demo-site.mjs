// Builds the demo copy of the site (no database: data lives in the browser) and serves it, for the visual tests.
// node scripts/demo-site.mjs [port]
import http from 'node:http';
import { cpSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../..');
const root = mkdtempSync(join(tmpdir(), 'square-ump-demo-'));
for (const f of ['index.html', 'manifest.webmanifest', 'css', 'js', 'img', 'fonts', 'vendor', 'brand']) if (existsSync(join(repo, f))) cpSync(join(repo, f), join(root, f), { recursive: true });
const cfg = join(root, 'js/config.js');
writeFileSync(cfg, readFileSync(cfg, 'utf8').replace(/supabase: \{[^}]*\}/, "supabase: { url: '', anonKey: '' }"));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.avif': 'image/avif',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const port = +process.argv[2] || 4173;
http.createServer((req, res) => {
  let file = join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');      // a page of the app
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(readFileSync(file));
}).listen(port, () => console.log(`demo site on http://localhost:${port}`));
