// Reads what run.sh wrote and says it in words. On a machine of its own, so nothing the tested commit did there reaches this text.
//   node verdict.mjs <results> <the commit asked for>
import { appendFileSync, readFileSync } from 'node:fs';
const [dir, asked] = process.argv.slice(2), read = f => { try { return readFileSync(`${dir}/${f}`, 'utf8'); } catch { return ''; } };
const plain = s => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[`<>|[\]]/g, "'").slice(0, 180);
const tap = s => ({ ran: +(s.match(/^# tests (\d+)/m) || [])[1] || 0, passed: +(s.match(/^# pass (\d+)/m) || [])[1] || 0, left: +(s.match(/^# skipped (\d+)/m) || [])[1] || 0, failed: [...s.matchAll(/^not ok \d+ - (.+)$/gm)].map(m => m[1]) });
const db = s => ({ passed: /^## Database security: passed/m.test(s), total: (s.match(/\*\*Total\*\* \| \*\*(\d+)/) || [])[1] || '0', why: (s.match(/```\n([\s\S]*?)```/) || [, ''])[1].split('\n').filter(Boolean) });
let about = {}; try { about = JSON.parse(read('about.json')); } catch { /* said below */ }
const own = tap(read('own.tap')), old = tap(read('old.tap')), ownDb = db(read('own-db.md')), oldText = read('old-db.md'), oldDb = db(oldText), sameDb = oldText.trim() === 'same';
const no = [], look = [];
if (about.commit !== asked) no.push('The results are not about the commit that was asked for');
if (about.contains !== 'yes') no.push('It does not contain main as it is now, so a merge would make something else than what was tested');
if (!own.ran || own.failed.length || own.passed + own.left !== own.ran) no.push(`Its own tests: ${own.ran ? `${own.failed.length || 'some'} failed` : 'did not run'}`);
if (own.left) look.push(`${own.left} of its own tests were left out`);
if (!ownDb.passed) no.push('Its own database tests did not pass');
if (about.changed && !old.ran) no.push('main\'s versions of the changed tests did not run');
if (old.failed.length) look.push(`${old.failed.length} tests as main has them no longer pass. Each is either an agreed change or a rule that was lost:`);
if (!sameDb && !oldDb.passed) look.push('The database tests as main has them no longer pass. They stop at the first difference:');
const word = no.length ? 'NO' : look.length ? 'LOOK' : 'YES', text = [`## Trusted tests: ${word}`, '', `Commit \`${plain(about.commit || '?')}\`, with the tests of main \`${plain(about.base || '?')}\`. For no other commit.`, '',
  ...no.map(x => `- **${x}**`), ...look.flatMap(x => [`- ${x}`, ...(x.includes('no longer pass. Each') ? old.failed.slice(0, 40).map(t => `  - ${plain(t)}`) : x.startsWith('The database tests as') ? oldDb.why.slice(0, 8).map(t => `  - ${plain(t)}`) : [])]), '',
  '| | Passed | Of |', '|---|---|---|', `| Its own tests | ${own.passed} | ${own.ran} |`, `| main's versions of the ${about.changed ?? '?'} test files it changed or removed | ${old.passed} | ${old.ran} |`, `| Its own database tests | ${ownDb.passed ? ownDb.total : 'failed'} | |`, `| main's database tests | ${sameDb ? 'the same tests' : oldDb.passed ? oldDb.total : 'see above'} | |`, '',
  'The tests ran the commit\'s own code, and code written to fool them could. This finds rules that were loosened; reading the change stays yours.'].join('\n') + '\n';
process.stdout.write(text); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
if (no.length) process.exitCode = 1;
