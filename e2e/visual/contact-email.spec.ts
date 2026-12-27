import { test, expect, type BrowserContext } from '@playwright/test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { PHONE, DESKTOP } from './demo';

// The contact email on an association's public page, as on a live site: not sent with the page, asked for after Turnstile's
// check. The site's own files, with stand-ins for Turnstile and Supabase: nothing leaves this computer.
const REPO = join(__dirname, '..', '..');
const OWN = 'https://pdcua-staging.squareump.com.au';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const TURNSTILE = "window.turnstile = { render: (box, o) => { setTimeout(() => o.callback('tok'), 300); return 'w'; }, remove() {} };";
const about = 'We look after umpires across the district. '.repeat(20);
const shot = async (page: any, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

async function standIn(context: BrowserContext) {
  const service = { asked: [] as unknown[], fail: false, scripts: 0 };
  await context.route(u => u.hostname.endsWith('.squareump.com.au'), route => {
    const path = join(REPO, new URL(route.request().url()).pathname);
    const file = existsSync(path) && !statSync(path).isDirectory() ? path : join(REPO, 'index.html');
    return route.fulfill({ status: 200, contentType: TYPES[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  await context.route(u => u.hostname === 'challenges.cloudflare.com', route => { service.scripts++; return route.fulfill({ status: 200, contentType: 'text/javascript', body: TURNSTILE }); });
  await context.route(u => u.hostname.endsWith('.supabase.co'), route => {
    const req = route.request(), end = new URL(req.url()).pathname.split('/').pop();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const answer = (data: unknown, status = 200) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(data) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (end === 'association_site') return answer({ id: 'pdca', name: 'Parramatta Test Umpires', logo: '', about, contact: { name: 'Jordan Mills', email: '', hasEmail: true }, bearers: [], joining: { open: true } });
    if (end === 'contact-email') { service.asked.push(req.postDataJSON()); return service.fail ? answer({ error: 'Check failed' }, 403) : answer({ email: 'secretary@example.test' }); }
    return answer([]);
  });
  return service;
}

for (const [where, size] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test.describe(`Feature: the contact email is kept from bots (${where})`, () => {
    test('Scenario: it appears after the check, and can be tried again', async ({ context, page }) => {
      const service = await standIn(context);
      service.fail = true;
      await page.setViewportSize({ width: size.width, height: 500 });
      await page.goto(OWN + '/');
      const contact = page.locator('#contact');
      await contact.scrollIntoViewIfNeeded();
      await expect(contact).toContainText('Could not show the email');
      service.fail = false;
      await contact.getByRole('button', { name: 'Try again' }).click();
      await expect(contact.locator('.site-email')).toHaveText('secretary@example.test');
      expect(service.asked.at(-1)).toEqual({ site: 'pdcua', token: 'tok' });
      expect(service.scripts).toBe(1);
      await shot(page, `${where}-email`);
    });
  });
}
