import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { Given, When, Then, And } from '../support/bdd';

// Signing in and becoming a member, as on a live site: Google, a code by email, and what happens when it goes wrong. The site's
// own files, with a stand-in for the sign-in service answered here: no email is sent and nothing leaves this computer.
const REPO = join(__dirname, '..', '..');
const OWN = 'https://pdcua-staging.squareump.com.au', MAIN = 'https://staging.squareump.com.au';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const ORG = { id: 'pdca', site: 'pdcua', name: 'Parramatta District Test Umpires Association', plan: 'active', week_start: 1, config: {} };
const GOOD = '012345';
type Service = { codes: number; tried: string[]; down: boolean };

async function standIn(context: BrowserContext): Promise<Service> {
  const service: Service = { codes: 0, tried: [], down: false };
  await context.route(u => u.hostname.endsWith('.squareump.com.au'), route => {
    const path = join(REPO, new URL(route.request().url()).pathname);
    const file = existsSync(path) && !statSync(path).isDirectory() ? path : join(REPO, 'index.html');
    const body = file.endsWith('js/config.js') ? readFileSync(file, 'utf8').replace(/turnstileSiteKey: '[^']*'/, "turnstileSiteKey: ''") : readFileSync(file);
    return route.fulfill({ status: 200, contentType: TYPES[extname(file)] || 'application/octet-stream', body });
  });
  await context.route(u => u.hostname.endsWith('.supabase.co'), route => {
    const req = route.request(), end = new URL(req.url()).pathname.split('/').pop()!;
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const answer = (data: unknown, status = 200) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(data) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (service.down && (end === 'otp' || end === 'verify')) return route.abort();
    if (end === 'otp') { service.codes++; return answer({}); }
    if (end === 'verify') {
      const { token, email } = req.postDataJSON(); service.tried.push(token);
      if (token !== GOOD) return answer({ code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' }, 403);
      const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url'), exp = Math.floor(Date.now() / 1000) + 3600;
      return answer({ access_token: `${b64({ alg: 'HS256' })}.${b64({ email, exp, sub: 'u' })}.s`, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: exp,
        user: { id: 'u', email, aud: 'authenticated', role: 'authenticated', user_metadata: {} } });
    }
    if (end === 'association_site') return answer({ id: ORG.id, name: ORG.name, logo: '', contact: {}, bearers: [], joining: { open: true } });
    if (end === 'start_context') return answer({ memberships: [], officers: [], associations: [], defaults: [], flags: [] });
    if (end === 'own_associations') return answer([]);                  // in none yet: only the cards
    if (end === 'association_cards') return answer([ORG]);
    return answer([]);
  });
  return service;
}
const button = (page: Page) => page.locator('.auth-form .btn.primary');
/** Where the button is, once the page has finished sliding in. */
const top = async (page: Page) => {
  await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect!.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => null))));
  return Math.round((await button(page).boundingBox())!.y);
};

for (const [name, viewport] of [['computer', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test.describe(`Feature: signing in with a code · ${name}`, () => {
    test.use({ viewport });

    test('Scenario: someone new signs in and gets the join form', async ({ page, context }) => {
      const service = await standIn(context);
      await Given('the invitation link', async () => {
        await page.goto(OWN + '/join');
        await expect(page.getByRole('heading', { name: 'Become a member' })).toBeVisible();
        await expect(page.locator('.site-tile')).toContainText(ORG.name);
        await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
        await page.getByLabel('Email address').fill('alex@example.test');
      });
      await Then('there is no box to tick, only the Terms and Privacy links', async () => {
        await expect(page.locator('.auth-form input[type=checkbox]')).toHaveCount(0);
        await expect(page.locator('.auth-legal a')).toHaveText(['Terms of use', 'Privacy policy']);
      });
      await When('there is no connection', async () => { service.down = true; await button(page).click(); });
      await Then('it says so', () => expect(page.getByRole('alert')).toContainText('No connection'));

      await When('it is back', async () => { service.down = false; await button(page).click(); });
      await Then('the same page asks for the code, ready to type', async () => {
        await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
        await expect(page.locator('.auth-head')).toContainText('alex@example.test');
        await expect(page.locator('#login-code')).toBeFocused();
        await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeHidden();
        await expect(page.getByRole('button', { name: /^Send a new code \(\d+s\)$/ })).toBeDisabled();
      });
      const code = await top(page);
      await When('a wrong code is typed', () => page.keyboard.type('482716'));
      await Then('it says so where the hint was, with the code still there', async () => {
        await expect(page.getByRole('alert')).toContainText('That code did not work');
        await expect(page.locator('.code-cells span')).toHaveText(['4', '8', '2', '7', '1', '6']);
        expect(Math.abs(await top(page) - code)).toBeLessThanOrEqual(1);
      });
      await When('the right one, which starts with 0, is filled in with spaces', () => page.locator('#login-code').fill(' 012 345 '));
      await Then('it is sent as it is, by itself, and the join form opens', async () => {
        await expect(page.locator('.auth:not(.gate) .join-form')).toBeVisible();
        expect(service.tried).toEqual(['482716', GOOD]);
        await expect(page.locator('.auth-who')).toContainText('alex@example.test');
      });
    });

    test('Scenario: a reload, another email and a new code', async ({ page, context }) => {
      const service = await standIn(context);
      await Given('a code sent over a minute ago, and the page loaded again', async () => {
        await page.addInitScript(() => { if (!sessionStorage.getItem('set')) { sessionStorage.setItem('set', '1'); sessionStorage.setItem('tu-code', JSON.stringify({ email: 'alex@example.test', at: Date.now() - 61_000 })); } });
        await page.goto(MAIN + '/signin');
        await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
      });
      await When('they ask for a new code', () => page.getByRole('button', { name: 'Send a new code' }).click());
      await Then('one is sent, and the next has to wait', async () => {
        await expect(page.getByRole('status')).toContainText('A new code is on its way');
        expect(service.codes).toBe(1);
        await expect(page.getByRole('button', { name: /^Send a new code \(\d+s\)$/ })).toBeDisabled();
      });
      await And('they can go back and use a different email', async () => {
        await page.getByRole('button', { name: 'Use a different email' }).click();
        await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
        await expect(page.getByLabel('Email address')).toBeFocused();
      });
    });
  });
}

for (const [name, viewport] of [['computer', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test.describe(`Feature: agreeing to the Terms once · ${name}`, () => {
    test.use({ viewport });
    const signedIn = async (page: Page) => {
      await page.goto(OWN + '/join');
      await page.getByLabel('Email address').fill('alex@example.test');
      await button(page).click();
      await page.locator('#login-code').fill(GOOD);
    };

    test('Scenario: the first time, their details and agreement come before anything else', async ({ page, context }) => {
      await standIn(context);
      const sent: Record<string, string>[] = [];
      await context.route('**/rest/v1/rpc/my_terms', r => r.fulfill({ json: sent.length ? 'ok' : 'new' }));
      await context.route('**/rest/v1/rpc/register', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ status: 204, body: '' }); });
      await Given('someone who has never agreed signs in', () => signedIn(page));
      const gate = page.locator('.gate');
      await Then('they are asked for their details, with nothing filled in', async () => {
        await expect(gate.getByRole('heading', { name: 'Your details' })).toBeVisible();
        await expect(gate.getByLabel('First name')).toHaveValue('');
        await expect(page.locator('.auth:not(.gate) .join-form')).toHaveCount(0);
      });
      await When('they send it empty', () => gate.getByRole('button', { name: 'Agree and register' }).click());
      await Then('all four are marked and nothing is sent', async () => {
        await expect(gate.locator('.field-bad')).toHaveCount(4);
        await expect(page.locator('.toast')).toHaveCount(1);                 // said once, not once for each field
        expect(sent).toEqual([]);
      });
      await When('the entries are wrong', async () => {
        await gate.getByLabel('First name').fill('Alex@1');
        await gate.getByLabel('Last name').fill('   ');
        await gate.getByLabel('Date of birth').fill('2025-01-01');
        await gate.getByLabel('Mobile').fill('02 9000 0000');
        await gate.getByRole('button', { name: 'Agree and register' }).click();
      });
      await Then('each says why, and nothing is sent', async () => {
        await expect(gate.locator('.field-why')).toHaveText(['Use letters only. Spaces, hyphens and apostrophes are fine.', 'Enter an Australian mobile, like 0412 345 678.', 'Check the date of birth.']);
        await expect(gate.locator('.field-bad')).toHaveCount(4);
        expect(sent).toEqual([]);
      });
      await When('they are put right', async () => {
        await gate.getByLabel('First name').fill('  José  ');
        await gate.getByLabel('Last name').fill("O'Brien-Smith");
        await gate.getByLabel('Date of birth').fill('1990-03-14');
        await gate.getByLabel('Mobile').fill('+61 412 345 678');
        await gate.getByRole('button', { name: 'Agree and register' }).click();
      });
      await Then('they are sent tidied, once, and the app opens', async () => {
        await expect(page.locator('.auth:not(.gate) .join-form')).toBeVisible();
        expect(sent).toEqual([{ v: expect.any(String), first: 'José', last: "O'Brien-Smith", born: '1990-03-14', mobile: '0412345678', guardian: false }]);
      });
    });

    test("Scenario: under 18, a parent or guardian agrees, and the line follows the date of birth", async ({ page, context }) => {
      await standIn(context);
      const sent: Record<string, unknown>[] = [];
      await context.route('**/rest/v1/rpc/my_terms', r => r.fulfill({ json: sent.length ? 'ok' : 'new' }));
      await context.route('**/rest/v1/rpc/register', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ status: 204, body: '' }); });
      await Given('someone who has never agreed signs in', () => signedIn(page));
      const gate = page.locator('.gate');
      const tick = gate.getByRole('checkbox', { name: /My parent or guardian agrees/ });
      const button = gate.getByRole('button', { name: 'Agree and register' });
      const born = gate.getByLabel('Date of birth');
      let top = 0;
      await When('they fill in an adult date of birth', async () => {
        await gate.getByLabel('First name').fill('Yan');
        await gate.getByLabel('Last name').fill('Young');
        await gate.getByLabel('Mobile').fill('0412 345 678');
        await born.fill('1990-03-14');
        await expect(tick).toHaveCount(0);
        top = (await button.boundingBox())!.y;
      });
      await When('the date makes them under 18', () => born.fill('2015-03-14'));
      await Then('the tick takes the place of the line and the button stays where it was', async () => {
        await expect(tick).not.toBeChecked();
        await expect(gate.getByText('By registering you agree')).toHaveCount(0);
        expect(Math.abs((await button.boundingBox())!.y - top)).toBeLessThan(1);
      });
      await When('the tick is changed for an adult date and back', async () => {
        await tick.check();
        await born.fill('1990-03-14');
        await expect(tick).toHaveCount(0);
        await born.fill('2015-03-14');
      });
      await Then('it starts unticked again', () => expect(tick).not.toBeChecked());
      await When('they press without ticking', () => button.click());
      await Then('it is marked and nothing is sent', async () => {
        await expect(tick).toHaveClass(/field-bad/);
        await expect(gate.locator('.field-why')).toHaveCount(0);
        expect(sent).toEqual([]);
      });
      await When('a parent ticks and they register', async () => { await tick.check(); await expect(tick).not.toHaveClass(/field-bad/); await button.click(); });
      await Then('the agreement is sent with it', async () => {
        await expect(page.locator('.auth:not(.gate) .join-form')).toBeVisible();
        expect(sent).toEqual([expect.objectContaining({ born: '2015-03-14', guardian: true })]);
      });
    });

    test('Scenario: nothing of the app shows while the answer about their agreement is still coming', async ({ page, context }) => {
      await standIn(context);
      await context.route('**/rest/v1/officers*', r => r.fulfill({ json: [{ email: 'alex@example.test', perms: null }] }));       // an admin: their top bar is drawn early
      await context.route('**/rest/v1/rpc/my_terms', async r => { await new Promise(done => setTimeout(done, 2500)); await r.fulfill({ json: 'updated' }); });
      const seen: boolean[] = [];
      await page.exposeFunction('sawMenu', () => seen.push(true));
      await page.addInitScript(() => new MutationObserver(() => { if (document.querySelector('.who-name')) (window as unknown as { sawMenu(): void }).sawMenu(); }).observe(document, { childList: true, subtree: true }));
      const asked = page.waitForRequest('**/rest/v1/rpc/my_terms');
      await Given('an admin signs in on a slow line', () => signedIn(page));
      await And('something asks for the page to be drawn before the answer arrives', async () => {
        await asked;
        await page.waitForTimeout(800);
        await page.evaluate(() => dispatchEvent(new Event('route')));
      });
      await Then('the account menu never appears before the agreement screen', async () => {
        await expect(page.locator('.gate')).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('.who-name')).toHaveCount(0);
        expect(seen).toEqual([]);
      });
    });

    test('Scenario: the Terms were updated since they agreed', async ({ page, context }) => {
      await standIn(context);
      let agreed = 0;
      await context.route('**/rest/v1/rpc/my_terms', r => r.fulfill({ json: agreed ? 'ok' : 'updated' }));
      await context.route('**/rest/v1/rpc/accept_terms', r => { agreed++; return r.fulfill({ status: 204, body: '' }); });
      await Given('someone who agreed to an older version signs in', () => signedIn(page));
      const gate = page.locator('.gate');
      await Then('they are told, with both to read', async () => {
        await expect(gate.getByRole('heading', { name: 'Our Terms have been updated' })).toBeVisible();
        await expect(gate.locator('.gate-doc')).toHaveText(['Terms of use', 'Privacy policy']);
        await expect(gate.locator('input')).toHaveCount(0);
      });
      const colour = () => gate.locator('.gate-doc').first().evaluate(e => getComputedStyle(e).color), before = await colour();
      await When('they open the Terms', () => gate.locator('.gate-doc').first().click());
      await Then('they open over this page, with no new window or tab', async () => {
        const terms = page.getByRole('dialog', { name: 'Terms of use' });
        await expect(terms).toContainText('Who can use Square Ump');
        expect(context.pages()).toHaveLength(1);
        await terms.getByRole('button', { name: 'Close' }).click();
        await expect(terms).toHaveCount(0);
        await expect(gate.getByRole('heading', { name: 'Our Terms have been updated' })).toBeVisible();
      });
      await And('the words stay as they were, also where the finger was last (a phone keeps that link hovered)', async () => {
        await gate.locator('.gate-doc').first().hover();
        expect(await colour()).toBe(before);
      });
      await When('they agree', () => gate.getByRole('button', { name: 'Agree and continue' }).click());
      await Then('the app opens', async () => { await expect(page.locator('.auth:not(.gate) .join-form')).toBeVisible(); expect(agreed).toBe(1); });
    });

    // What the app reads of them and what the database counts can differ. Whoever the database asks a parent for can give it.
    for (const [who, dob, atOnce] of [['under 18', `${new Date().getFullYear() - 12}-03-14`, true], ['with a date of birth of this year', `${new Date().getFullYear()}-01-01`, true], ['whose date of birth did not come', null, false]] as const) {
      test(`Scenario: updated Terms, someone ${who}: a parent can agree`, async ({ page, context }) => {
        await standIn(context);
        const sent: boolean[] = [];
        await context.route('**/rest/v1/rpc/my_terms', r => r.fulfill({ json: sent.includes(true) ? 'ok' : 'updated' }));
        await context.route(/\/rest\/v1\/people\?/, r => r.fulfill({ json: dob ? [{ email: 'x@example.test', dob }] : [] }));
        await context.route('**/rest/v1/rpc/accept_terms', r => {
          const { guardian } = r.request().postDataJSON(); sent.push(!!guardian);
          return guardian ? r.fulfill({ status: 204, body: '' }) : r.fulfill({ status: 400, json: { code: 'P0001', message: 'A parent or guardian needs to agree' } });
        });
        await Given('they sign in', () => signedIn(page));
        const gate = page.locator('.gate'), tick = gate.getByRole('checkbox', { name: /My parent or guardian agrees/ }), agree = gate.getByRole('button', { name: 'Agree and continue' });
        await expect(agree).toBeVisible();
        if (!atOnce) await When('the database refuses without a parent', () => agree.click());
        await Then("the parent's tick is there, and needed", async () => {
          await expect(tick).toBeVisible(); await expect(tick).not.toBeChecked();
          const before = sent.length; await agree.click(); await expect(gate).toBeVisible(); expect(sent.length).toBe(before);
        });
        await When('the parent agrees', async () => { await tick.check(); await agree.click(); });
        await Then('the app opens', async () => { await expect(page.locator('.auth:not(.gate) .join-form')).toBeVisible(); expect(sent.at(-1)).toBe(true); });
      });
    }
  });
}

test.describe('Feature: the installed app for someone in no association yet', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('Scenario: the menu gives them their profile and Sign out', async ({ page, context }) => {
    await standIn(context);
    await Given('someone new has signed in on the app', async () => {
      await page.goto(MAIN + '/signin?app=1');
      await page.getByLabel('Email address').fill('alex@example.test');
      await button(page).click();
      await page.locator('#login-code').fill(GOOD);
    });
    const tabs = page.locator('#tabbar');
    await Then('the associations to join, with a menu below', async () => {
      await expect(page.locator('.org-row')).toContainText(ORG.name);
      await expect(tabs.locator('.tab-label')).toHaveText(['Join', 'Profile']);
      await expect(tabs.locator('.tab.on')).toHaveText('Join');
      await expect(page.locator('.app-back')).toHaveCount(0);
    });
    await When('they open Profile', () => tabs.getByRole('link', { name: 'Profile' }).click());
    await Then('they can change their details and sign out', async () => {
      await expect(page.locator('.app-account').getByRole('button', { name: 'Sign out' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Edit my details' })).toBeVisible();
      await expect(tabs.locator('.tab.on')).toHaveText('Profile');
    });
    await When('they go back to Join', () => tabs.getByRole('link', { name: 'Join' }).click());
    await Then('the associations again', () => expect(page.locator('.org-row')).toContainText(ORG.name));
  });
});

// A path that starts with two slashes is read by a browser as another site's name.
for (const [how, address] of [['the path', '//evil.example/signin'], ['the part after #', '/#//staging.squareump.com.au//evil.example/signin']]) {
  test(`[SR-7] signing in never leads to another site, whatever ${how} of the link says`, async ({ page, context }) => {
    const service = await standIn(context), elsewhere: string[] = [];
    await context.route(u => u.hostname === 'evil.example', route => { elsewhere.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: 'another site' }); });
    await page.goto(MAIN + address);
    if (!await page.getByLabel('Email address').isVisible().catch(() => false)) await page.getByRole('link', { name: 'Sign in' }).or(page.getByLabel('Email address')).first().click();
    await page.getByLabel('Email address').fill('alex@example.test');
    await button(page).click();
    const restarted = page.waitForEvent('framenavigated');                    // the app starts afresh for whoever signed in
    await page.locator('#login-code').fill(GOOD);
    await restarted;
    await expect.poll(() => page.locator('body').innerText()).not.toBe('');
    expect(service.tried).toEqual([GOOD]);
    expect(elsewhere).toEqual([]);
    expect(new URL(page.url()).origin).toBe(MAIN);
  });
}

test('[SR-5] a sign-out on an association’s address also clears the main address, and a link alone signs nobody out', async ({ page, context }) => {
  await standIn(context);
  await page.goto(MAIN + '/terms');
  const kept = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('sb-')));
  const signIn = () => page.evaluate(() => localStorage.setItem('sb-made-up-auth-token', '{}'));
  await signIn();
  await page.goto(MAIN + '/signed-out?from=pdcua');
  await page.waitForURL(OWN + '/**');
  await page.goto(MAIN + '/terms');
  expect(await kept(), 'only a link').toEqual(['sb-made-up-auth-token']);
  await signIn();
  await context.addCookies([{ name: '__Secure-su-login-staging-out', value: '1', domain: '.squareump.com.au', path: '/', secure: true }]);
  await page.goto(MAIN + '/signed-out?from=pdcua');
  await page.waitForURL(OWN + '/**');
  await page.goto(MAIN + '/terms');
  expect(await kept(), 'after a real sign-out').toEqual([]);
});

test.describe('Feature: the sign-in photo and form fit every screen', () => {
  for (const [w, h] of [[320, 568], [375, 667], [390, 844], [430, 932], [768, 1024], [844, 390], [1024, 768], [1440, 900], [1920, 1080]]) {
    test(`${w} x ${h}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: w, height: h } });
      await standIn(context);
      const page = await context.newPage();
      for (const url of [MAIN + '/signin', OWN + '/signin']) {
        await page.goto(url);
        await expect(button(page)).toBeVisible();
        const seen = await page.evaluate(() => {
          // Where the two faces and hats are in the picture (895 to 1508 across, of 1672), and so on the screen.
          const img = document.querySelector('.auth-img')!, r = img.getBoundingClientRect(), panel = document.querySelector('.auth-photo')!.getBoundingClientRect();
          const scale = Math.max(r.width / 1672, r.height / 941), x = r.left - (1672 * scale - r.width) * parseFloat(getComputedStyle(img).objectPosition) / 100;
          const page = document.querySelector('.auth')!, form = [...document.querySelectorAll('.auth-form .btn, .auth-form input[type=email]')].map(e => e.getBoundingClientRect());
          return { left: x + 895 * scale - panel.left, right: panel.right - x - 1508 * scale, sideways: page.scrollWidth - page.clientWidth, button: form.at(-1)!.bottom, heights: form.map(f => f.height), text: parseFloat(getComputedStyle(document.querySelector('#login-email')!).fontSize) };
        });
        expect(seen.left, 'her hat is inside the picture').toBeGreaterThan(0);
        expect(seen.right, 'his hat is inside the picture').toBeGreaterThan(0);
        expect(seen.sideways, 'no sideways scrolling').toBe(0);
        expect(seen.button, 'the button shows without scrolling').toBeLessThanOrEqual(h);
        for (const height of seen.heights) expect(Math.round(height), 'big enough to tap').toBeGreaterThanOrEqual(48);
        expect(seen.text, 'an iPhone does not zoom in').toBeGreaterThanOrEqual(16);
      }
      await context.close();
    });
  }
});

test('Scenario: Continue with Google always asks which account', async ({ page, context }) => {
  await standIn(context);
  let asked: URL | null = null;
  await context.route(u => u.pathname.endsWith('/auth/v1/authorize'), route => { asked = new URL(route.request().url()); return route.fulfill({ status: 200, contentType: 'text/html', body: 'Google' }); });
  await page.goto(OWN + '/join');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect.poll(() => asked?.searchParams.get('prompt')).toBe('select_account');
  expect(asked!.searchParams.get('provider')).toBe('google');
});
