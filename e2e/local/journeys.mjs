// The staging journeys against a throwaway copy on this computer: npm run test:local [-- what playwright takes]
//   npm run test:local                            every journey that can run here, in Chromium
//   npm run test:local -- two-admins              only some
//   BROWSER=firefox npm run test:local            the browser tests and the smoke tests in another engine
//   npm run test:local -- --look                  only starts it, and says where it is
// Needs psql, and Docker or PG_BIN (see stack.mjs). Without them it says NOT RUN and fails: it never goes to a hosted service instead. The
// browser itself can reach nothing but this computer. What a copy can't show is listed below, is said at the end, and is tested on staging.
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import { NotRun, REPO, startStack } from './stack.mjs';

const ONLY_HOSTED = [
  ["an association's own address shows that association", 'needs Cloudflare\'s routing between addresses'],
  ['the fixture service is there, and refuses a visitor', 'needs the deployed Edge Function'],
  ['every page has the security headers', 'needs https; the headers themselves are in tests/config-check and architecture-doc'],
  ['plain http is sent to https', 'needs Cloudflare'],
  ['nobody can sign in without proving their email', 'needs Supabase\'s own sign-in settings'],
];
const args = process.argv.slice(2), look = args.includes('--look'), E2E = join(REPO, 'e2e'), other = process.env.BROWSER && process.env.BROWSER !== 'chromium';
const quote = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PROJECTS = other ? ['browsers', 'own site', 'smoke'] : ['smoke', 'outside', 'played rounds tests', 'coming rounds tests', 'browsers', 'own site'];
let stack, code = 1; const began = Date.now(), secs = () => `${Math.round((Date.now() - began) / 1000)} s`;
try {
  stack = await startStack();
  stack.migrate('app', REPO); stack.people('app');
  const site = await stack.serve(REPO, 'app'); console.log(`The copy is up after ${secs()}: ${site.url}, its database at ${site.api}`);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SITE_URL|STAGING_URL|TEST_.*_(EMAIL|PASSWORD))$/.test(k))), SITE_URL: site.url, LOCAL_API: site.api, LOCAL_ONLY: '1', TEST_OFFICER_PASSWORD: 'x', TEST_UMPIRE_PASSWORD: 'x', TEST_APPLICANT_PASSWORD: 'x' };
  if (!other) delete env.BROWSER;                                   // naming one leaves the applicant out, whose journeys are Chromium's (playwright.config.ts)
  if (look) { console.log('Sign in on /signin as test-officer@thirdumpire.test, any password. Ctrl+C ends it and removes everything.'); await new Promise(() => {}); }
  // A name in the list that no test has any more would leave nothing out and say that it did.
  const all = execFileSync('npx', ['playwright', 'test', '--list', '--project', 'outside'], { cwd: E2E, env, encoding: 'utf8' }), stale = ONLY_HOSTED.filter(([n]) => !all.includes(n));
  if (stale.length) throw new Error(`Not a test any more: ${stale.map(x => x[0]).join('; ')}`);
  const chosen = args.length ? args : [], some = chosen.some(a => a.startsWith('--project'));
  code = await new Promise(r => spawn('npx', ['playwright', 'test', ...(some ? [] : PROJECTS.flatMap(p => ['--project', p])), '--grep-invert', ONLY_HOSTED.map(x => quote(x[0])).join('|'), ...chosen], { cwd: E2E, env, stdio: 'inherit' }).on('exit', c => r(c ?? 1)));
  const away = [...new Set(site.state.log.filter(x => x.s === 404).map(x => `${x.m} ${x.p.split('?')[0]}`))];
  if (away.length) console.log(`Asked for, and not part of the copy: ${away.join(', ')}`);
  console.log(`\n${code ? 'FAILED' : 'Passed'} on a throwaway copy, in ${secs()}. Not staging: sign-in and file storage are stand-ins, and these are only tested there:\n${ONLY_HOSTED.map(([n, why]) => `  - ${n}: ${why}`).join('\n')}`);
} catch (e) { if (!(e instanceof NotRun)) console.error(e); console.error(`NOT RUN: ${e.message}`); code = 2; } finally { if (stack) await stack.stop(); }
process.exit(code);
