// Is a downloaded Edge Function the one of a commit? node scripts/release/same-function.mjs playhq <folder> [commit]
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from './changes.mjs';

const [name, dir, commit = 'HEAD'] = process.argv.slice(2);
if (!/^[a-z][\w-]*$/.test(name || '') || !dir) { console.error('same-function.mjs <function> <folder it was downloaded to> [commit]'); process.exit(2); }
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }), at = `supabase/functions/${name}/`, tidy = s => s.replace(/\r\n/g, '\n').trimEnd(), bad = [];
const want = git('ls-tree', '-r', '--name-only', commit, at).split('\n').filter(f => /\.(ts|js|json)$/.test(f)).map(f => f.slice(at.length)), have = readdirSync(dir, { recursive: true }).map(String).filter(f => /\.(ts|js|json)$/.test(f));
if (!want.length) { console.error(`${commit} has no function ${name}`); process.exit(2); }
for (const f of want) { const got = have.find(h => h === f || h.endsWith('/' + f)); if (!got) bad.push(`${f} is missing`); else if (sha256(tidy(readFileSync(join(dir, got), 'utf8'))) !== sha256(tidy(git('show', `${commit}:${at}${f}`)))) bad.push(`${f} is different`); }
for (const h of have) if (!want.some(f => h === f || h.endsWith('/' + f))) bad.push(`${h} is not in the code`);
console.log(bad.length ? `NOT THE SAME: ${bad.join('; ')}` : `${name} is the one of ${git('rev-parse', '--short', commit).trim()}: ${want.join(', ')}`); if (bad.length) process.exitCode = 1;
