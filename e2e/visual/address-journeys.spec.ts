import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { Given, When, Then, And } from '../support/bdd';

// An association's own address: who goes where after signing in, and one login for every address. It runs on the real address
// names in a real browser (so the shared cookie is real), with the site's files and a stand-in database answered by the test:
// nothing leaves this computer. The rules themselves are unit-tested in tests/sites.test.mjs.
const REPO = join(__dirname, '..', '..');
const OWN = 'https://pdcua-staging.squareump.com.au', MAIN = 'https://staging.squareump.com.au';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const ORGS = [
  { id: 'pdca', site: 'pdcua', name: 'Parramatta Test Umpires', plan: 'active', week_start: 1, config: { contact: { name: 'Jordan Mills', email: 'secretary@example.test' }, bearers: [{ role: 'President', name: 'Monty Carlo' }, { role: 'Secretary', name: 'Ben Mitchell' }] } },
  { id: 'hills', site: null, name: 'Hills Test Umpires', plan: 'active', week_start: 1, config: {} }];
type Person = 'umpire' | 'elsewhere' | 'nobody' | 'admin';
const MEMBER: Record<Person, string[]> = { umpire: ['hills', 'pdca'], elsewhere: ['hills'], nobody: [], admin: [] };
const ADMIN_OF: Record<Person, string[]> = { umpire: [], elsewhere: [], nobody: [], admin: ['hills', 'pdca'] };

async function standIn(context: BrowserContext) {
  await context.addInitScript(() => localStorage.setItem('su-privacy-notice', '2027-01-10'));      // closed: it has its own check
  let signIns = 0;
  const asked: string[] = [];                                                   // requests to join made during the test
  await context.route(u => u.hostname.endsWith('.squareump.com.au'), route => {
    const path = join(REPO, new URL(route.request().url()).pathname);
    const file = existsSync(path) && !statSync(path).isDirectory() ? path : join(REPO, 'index.html');
    const body = file.endsWith('js/config.js') ? readFileSync(file, 'utf8').replace('passwordLogin: false', 'passwordLogin: true') : readFileSync(file);
    return route.fulfill({ status: 200, contentType: TYPES[extname(file)] || 'application/octet-stream', body });
  });
  await context.route(u => u.hostname.endsWith('.supabase.co'), route => {
    const req = route.request(), url = new URL(req.url()), end = url.pathname.split('/').pop()!;
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const answer = (data: unknown, status = 200) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(data) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    if (end === 'token') {
      const email = req.postDataJSON().email, exp = Math.floor(Date.now() / 1000) + 3600;
      return answer({ access_token: `${b64({ alg: 'HS256' })}.${b64({ email, exp, sub: 'u' })}.s`, refresh_token: `r${++signIns}`, token_type: 'bearer', expires_in: 3600, expires_at: exp,
        user: { id: 'u', email, aud: 'authenticated', role: 'authenticated', user_metadata: {} } });
    }
    if (end === 'logout') return route.fulfill({ status: 204, headers });
    if (end === 'association_site') {
      const o = ORGS.find(x => x.site === req.postDataJSON().p_site);
      return answer(o ? { id: o.id, name: o.name, logo: '', contact: o.config.contact, bearers: (o.config as any).bearers || [], joining: { open: true } } : null);
    }
    let who = '' as Person;
    try { who = JSON.parse(Buffer.from((req.headers().authorization || '').split('.')[1], 'base64url').toString()).email.split('@')[0]; } catch { /* signed out */ }
    const email = `${who}@thirdumpire.test`, only = url.searchParams.get('association_id')?.replace('eq.', '');
    const line = (id: string, on: boolean) => ({ association_id: id, email, pid: `p-${id}`, active: on, approved: on, created_at: '2026-12-20T00:00:00Z', people: { email, first_name: 'Sam', last_name: 'Rivers', name: 'Sam Rivers' } });
    const lines = [...(MEMBER[who] || []).map(id => line(id, true)), ...asked.map(id => line(id, false))], offices = (ADMIN_OF[who] || []).map(id => ({ association_id: id, email, perms: null }));
    if (end === 'start_context') return answer({ memberships: lines, officers: offices, associations: ORGS.filter(o => [...lines, ...offices].some(x => x.association_id === o.id)), defaults: [], flags: [] });
    if (end === 'memberships' && req.method() === 'POST') { const m = req.postDataJSON(); asked.push((Array.isArray(m) ? m[0] : m).association_id); return answer([], 201); }
    if (end === 'memberships') return answer(lines.filter(m => !only || m.association_id === only));
    if (end === 'officers') return answer(offices.filter(o => !only || o.association_id === only));
    if (end === 'own_associations' || end === 'association_cards') {
      const { ids } = (route.request().postDataJSON() || {}) as { ids?: string[] };
      return answer(ORGS.filter(o => (!ids || ids.includes(o.id)) && (end === 'association_cards' || [...lines, ...offices].some(x => x.association_id === o.id))));
    }
    if (end === 'people' && req.method() === 'GET') return answer(who === 'nobody' ? [] : [{ email, first_name: 'Sam', last_name: 'Rivers', name: 'Sam Rivers' }]);
    return answer([]);
  });
}
async function signIn(page: Page, who: Person) {
  await page.locator('#pw-email').fill(`${who}@thirdumpire.test`);
  await page.locator('#pw-password').fill('not-a-real-password');
  await page.locator('#pw-submit').click();
}

test.describe('Feature: an association has its own address', () => {
  test.beforeEach(async ({ context }) => { await standIn(context); });

  test('Scenario: an umpire signs in there and lands with every association they are in', async ({ page }) => {
    await Given('the association\'s public page, which names no other association', async () => {
      await page.goto(OWN + '/');
      await expect(page.locator('.site-page h1')).toHaveText('Parramatta Test Umpires');
      await expect(page.locator('body')).not.toContainText('Hills');
      await expect(page).toHaveTitle(/Parramatta Test Umpires/);
      await expect(page.locator('.site-col h2')).toHaveText(['Office bearers', 'Contact the association']);
      await expect(page.locator('.site-join h2')).toHaveText('Want to umpire in Parramatta Test and nearby?');
      await expect(page.locator('.site-steps h3')).toHaveText(['Get accredited', 'Become a member', 'Get appointed']);
      await expect(page.getByRole('link', { name: 'Upcoming courses' })).toHaveAttribute('href', 'https://www.nswcusa.com.au/upcoming-courses');
      await expect(page.getByRole('link', { name: 'Become a member' })).toHaveAttribute('href', '/join');
      await expect(page.locator('.site-bearers')).toHaveText(/President\s*Monty Carlo\s*Secretary\s*Ben Mitchell/);
      await expect(page.locator('.site-page a[href^="mailto:"]')).toHaveCount(0);           // the email is plain text
    });
    await When('they sign in', async () => { await page.locator('.site-btns').getByText('Sign in').click(); await signIn(page, 'umpire'); });
    await Then('they are on the main address, with this association first', async () => {
      await expect(page).toHaveURL(MAIN + '/my');
      await expect(page.locator('#app .org-label')).toHaveText([/Parramatta/, /Hills/]);
    });
    await And('pages for admins, or joining again, bring them back there', async () => {
      for (const path of ['/', '/allocate', '/join', '/appointments']) { await page.goto(OWN + path); await expect(page).toHaveURL(new RegExp('^' + MAIN + '/')); }
    });
  });

  test('Scenario: someone new joins from the short invitation link', async ({ page }) => {
    await Given('the invitation link, opened signed out', async () => { await page.goto(OWN + '/join'); await expect(page.locator('.site-tile')).toContainText('Parramatta Test Umpires'); await expect(page.getByRole('heading', { name: 'Become a member' })).toBeVisible(); });
    await When('they sign in and send the form', async () => {
      await signIn(page, 'nobody');
      await expect(page).toHaveURL(OWN + '/join');
      await page.getByLabel('First name').fill('Sam'); await page.getByLabel('Last name').fill('Rivers'); await page.getByLabel('Mobile').fill('0400 000 012');
      await page.getByRole('button', { name: 'Request to join' }).click();
    });
    await Then('they are on the main address, waiting for approval', async () => { await expect(page).toHaveURL(MAIN + '/my'); await expect(page.locator('.pending-card')).toContainText('Waiting for approval'); });
  });

  test('Scenario: a member of another association finds the form filled in', async ({ page }) => {
    await Given('an umpire of another association, signed in on the main address', async () => { await page.goto(MAIN + '/signin'); await signIn(page, 'elsewhere'); await expect(page).toHaveURL(MAIN + '/my'); });
    await When('they ask to join on this one\'s public page', async () => { await page.goto(OWN + '/'); await page.getByRole('link', { name: 'Become a member' }).click(); });
    await Then('they are already signed in, with their name filled in', () => expect(page.getByLabel('First name')).toHaveValue('Sam'));
  });

  test('Scenario: an admin stays on the association\'s address', async ({ page }) => {
    await When('an admin signs in there', async () => { await page.goto(OWN + '/signin'); await signIn(page, 'admin'); });
    await Then('they land on Allocate, on the same address', () => expect(page).toHaveURL(OWN + '/allocate'));
    await And('Settings shows the address and the short link', async () => { await page.goto(OWN + '/settings/membership-form'); await expect(page.locator('.join-switches')).toContainText('pdcua-staging.squareump.com.au/join'); });
    await And('their own availability opens on the main address', async () => { await page.goto(OWN + '/my'); await expect(page).toHaveURL(MAIN + '/my'); });
    await And('switching to an association with no address of its own opens it on the main one', async () => {
      await page.goto(OWN + '/allocate');
      await page.locator('.org-swap summary').click(); await page.locator('.org-switch .menu-switch').click();
      await expect(page).toHaveURL(MAIN + '/allocate'); await expect(page.locator('.org-switch')).toContainText('Hills Test Umpires');
    });
    await And('signing out there signs them out on the main address too', async () => {
      await page.goto(OWN + '/allocate');
      await page.locator('.who-menu summary').click(); await page.locator('.menu-signout').click();
      await expect(page.locator('.site-page')).toBeVisible();
      await page.goto(MAIN + '/allocate'); await expect(page.locator('#pw-email')).toBeVisible();
    });
  });

  test('Scenario: an address no association uses', async ({ page }) => {
    await When('it is opened', () => page.goto('https://nobody-staging.squareump.com.au/'));
    await Then('it says so', () => expect(page.locator('#app')).toContainText('No association uses this address'));
  });
});

test.describe('Feature: the public page\'s office bearers', () => {
  test.use({ storageState: join(__dirname, '..', '.auth', 'visual-admin.json') });
  test('Scenario: an admin adds them in Settings, and a half-filled one is marked', async ({ page, context }) => {
    await context.route(u => !/^https?:\/\/localhost[:/]/.test(u.href), r => r.abort());
    await Given('Settings, Public page', async () => { await page.goto('http://localhost:4173/settings'); await expect(page.locator('.public-card')).toBeVisible(); });
    await When('they add a role without a name and save', async () => {
      await page.getByRole('button', { name: 'Add office bearer' }).click();
      await page.getByLabel('Office bearer 1 role').fill('President');
      await page.locator('.settings-save').getByRole('button', { name: 'Save' }).click();
    });
    await Then('the name is marked in red', () => expect(page.getByLabel('Office bearer 1 name')).toHaveAttribute('aria-invalid', 'true'));
    await When('they fill it in, add an empty row and save', async () => {
      await page.getByLabel('Office bearer 1 name').fill('Monty Carlo');
      await page.getByRole('button', { name: 'Add office bearer' }).click();
      await page.locator('.settings-save').getByRole('button', { name: 'Save' }).click();
      await expect(page.locator('.settings-save').getByRole('button', { name: 'Saved' })).toBeVisible();
    });
    await Then('the public page gets it, and nothing for the empty row', async () => {
      expect(await page.evaluate(async () => (await (window as any).__pdca.S.store.getSite('pdca')).bearers)).toEqual([{ role: 'President', name: 'Monty Carlo' }]);
    });
  });
});
