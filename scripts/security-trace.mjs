// Checks the owner's private record of findings (docs/security/SECURITY-REGRESSION.md, section 6): every test it names still exists.
//   node scripts/security-trace.mjs <record.md>
// The record is a table: Finding | Severity | Requirement | State | Fix | Tests | Run | Enforced | Left. In Tests, each `…` is the start
// of a test's name, or a number ([SR-7], MEM-14). Prints only counts and what is missing. The record itself never goes in this repository.
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url), under = d => readdirSync(new URL(d, root), { recursive: true }).map(f => d + f).filter(f => /\.(mjs|ts|sql|sh)$/.test(f) && !/node_modules/.test(f));
const tests = [...under('tests/'), ...under('supabase/tests/'), ...under('e2e/tests/'), ...under('e2e/visual/'), ...under('scripts/backup/')]
  .map(f => readFileSync(new URL(f, root), 'utf8').replaceAll("''", "'").replaceAll("\\'", "'")).join('\n');
const STATES = ['Fixed and regression tested', 'Fixed with partial regression coverage', 'Fixed but awaiting verification', 'Outstanding', 'Accepted risk', 'Duplicate', 'Not applicable', 'Insufficient historical evidence'];
const rows = readFileSync(process.argv[2], 'utf8').split('\n').filter(l => /^\| (F|SU-)\d+ /.test(l)).map(l => l.split('|').slice(1, -1).map(c => c.trim()));
const count = Object.fromEntries(STATES.map(s => [s, 0])), wrong = [], seen = new Set();
for (const [id, , , state, , names] of rows) {
  const s = STATES.find(x => state.startsWith(x)), named = [...names.matchAll(/`([^`]+)`/g)].map(m => m[1]);
  if (seen.has(id)) wrong.push(`${id}: twice`); seen.add(id);
  if (s) count[s]++; else wrong.push(`${id}: unknown state "${state}"`);
  if (/^Fixed (and|with)/.test(state) && !named.length) wrong.push(`${id}: no test named`);
  for (const n of named) if (!tests.includes(n)) wrong.push(`${id}: no test "${n}"`);
}
console.log(`${rows.length} findings`); for (const [s, n] of Object.entries(count)) if (n) console.log(`${String(n).padStart(4)}  ${s}`);
if (!rows.length) wrong.push('no findings were read');
if (wrong.length) { console.log(['', ...wrong].join('\n')); process.exitCode = 1; } else console.log('Every test it names exists.');
