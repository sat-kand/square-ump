// Is a site running exactly the files of this commit? Reads what every visitor can read and changes nothing.
//   node scripts/release/verify-site.mjs <https://site> [commit, if not the one checked out]
// The build changes two files on purpose (its settings and its number), so those are compared with what it says of itself.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const sha = b => createHash('sha256').update(b).digest('hex'), BUILT = ['/js/config.js', '/js/telemetry.js'];
/** want: { '/js/a.js': Buffer }, the files of the commit; get(path) gives the site's answer as { status, body }. */
export async function problems(commit, want, get) {
  const out = [], read = async p => { try { return await get(p); } catch { return { status: 0, body: Buffer.alloc(0) }; } };
  const v = await read(`/version.json?t=${Date.now()}`); let runs = ''; try { runs = JSON.parse(v.body.toString()).sha || ''; } catch { /* below */ }
  if (runs !== commit) return [`The site runs ${/^[0-9a-f]{40}$/.test(runs) ? runs.slice(0, 7) : 'an unknown build'}, not ${commit.slice(0, 7)}`];
  const sw = (await read('/sw.js')).body.toString(), m = sw.match(/\{"\/js\/[^{}]*\}/); let sums = {}; try { sums = JSON.parse(m[0]); } catch { return ['The list of its files (sw.js) could not be read']; }
  for (const p of Object.keys(want)) if (!sums[p]) out.push(`${p} is missing from the site`);
  for (const p of Object.keys(sums)) if (!want[p]) out.push(`${p} is on the site, and not in this commit`);
  const list = Object.keys(want).filter(p => sums[p]);
  for (let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map(async p => {
    const r = await read(p); if (r.status !== 200) out.push(`${p} answers ${r.status}`);
    else if (sha(r.body) !== sums[p]) out.push(`${p} is not the file this build made`);
    else if (!BUILT.includes(p) && sums[p] !== sha(want[p])) out.push(`${p} is not the file of this commit`);
  }));
  return out;
}
async function main([site, commit]) {
  if (!/^https:\/\/([a-z0-9-]+\.)*squareump\.com\.au$/.test(site || '')) throw new Error('Name one of our own sites: https://www.squareump.com.au');
  const git = (...a) => execFileSync('git', a, { maxBuffer: 1 << 28 }), c = git('rev-parse', '--verify', `${commit || 'HEAD'}^{commit}`).toString().trim();
  const files = git('ls-tree', '-r', '--name-only', c, 'js/', 'css/').toString().split('\n').filter(f => /^js\/[^/]+\.js$|^css\/(style|ds)\.css$/.test(f));
  const bad = await problems(c, Object.fromEntries(files.map(f => ['/' + f, git('show', `${c}:${f}`)])), async p => { const r = await fetch(site + p, { signal: AbortSignal.timeout(20000), redirect: 'error' }); return { status: r.status, body: Buffer.from(await r.arrayBuffer()) }; });
  console.log(bad.length ? bad.map(x => `NOT THE SAME: ${x}`).join('\n') : `${site} runs exactly commit ${c}: ${files.length} files compared.`); if (bad.length) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
