import { test, expect } from '@playwright/test';
import { Given, When, Then, And } from '../../support/bdd';
import { BASE_URL, IS_PRODUCTION, PRODUCTION_HOST } from '../../support/env';

// The site's own protections: security headers, only its own code, and the right search engine settings
// (production listed on www, staging hidden). Read-only, so this also runs against production.

const PAGES = ['/', '/signin', '/terms', '/privacy'];

test.describe('Feature: the site protects its pages', () => {
  test('Scenario: every page has the security headers', async ({ request }) => {
    for (const path of PAGES) {
      const r = await When(`${path} is opened`, () => request.get(path));
      await Then(`${path} has the security headers`, () => {
        const h = r.headers();
        expect(r.status(), path).toBe(200);
        const csp = h['content-security-policy'] || '';
        expect(csp, 'only the site\'s own code runs').toContain("script-src 'self'");
        expect(csp, 'never shown inside another site').toContain("frame-ancestors 'none'");
        expect(csp, 'no plugins').toContain("object-src 'none'");
        expect(csp, 'no code built from text at run time').not.toContain('unsafe-eval');
        expect(csp, 'no outside code service').not.toContain('esm.sh');
        expect(h['x-content-type-options']).toBe('nosniff');
        expect(h['strict-transport-security'] || '', 'browsers always use https').toContain('max-age=');
        expect(h['referrer-policy'] || '').toBe('strict-origin-when-cross-origin');
      });
    }
  });

  test('Scenario: the page loads code only from the site itself', async ({ request }) => {
    const html = await When('the home page is read', async () => (await request.get('/')).text());
    await Then('every script and stylesheet is the site\'s own', () => {
      const outside = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/gi)].map(m => m[1])
        .filter(u => /^(https?:)?\/\//i.test(u) && new URL(u, BASE_URL).host !== new URL(BASE_URL).host)
        .filter(u => !/^https:\/\/(www\.)?squareump\.com\.au\//.test(u))      // the canonical link and sharing image name the site itself
        .filter(u => !u.startsWith('https://static.cloudflareinsights.com/'));      // Cloudflare's visitor counter, if switched on (allowed in the CSP)
      expect(outside, 'scripts or stylesheets from other sites').toEqual([]);
    });
  });

  test('Scenario: plain http is sent to https', async ({ request }) => {
    const r = await When('the site is opened over plain http', () => request.get(BASE_URL.replace('https:', 'http:'), { maxRedirects: 0 }));
    await Then('it is redirected to https', () => {
      expect([301, 302, 307, 308]).toContain(r.status());
      expect(r.headers()['location'] || '').toMatch(/^https:\/\//);
    });
  });

  if (IS_PRODUCTION) {
    test('Scenario: production is listed by search engines on www', async ({ request }) => {
      const home = await When('the home page, robots.txt and the sitemap are read', () => request.get('/'));
      const robots = await (await request.get('/robots.txt')).text();
      const sitemap = await request.get('/sitemap.xml');
      await Then('the home page may be indexed', async () => {
        expect(home.headers()['x-robots-tag'] || '', 'no noindex header').not.toContain('noindex');
        expect(await home.text(), 'no noindex tag').not.toMatch(/<meta[^>]+noindex/i);
      });
      await And('robots.txt does not block the site', () => expect(robots).not.toMatch(/^Disallow:\s*\/\s*$/m));
      await And('the sitemap is there and uses www', async () => {
        expect(sitemap.status()).toBe(200);
        expect(await sitemap.text()).toContain(`https://${PRODUCTION_HOST}/`);
      });
    });

    test('Scenario: production carries no dev or staging label', async ({ request }) => {
      const html = await When('the home page and the app manifest are read', async () => (await request.get('/')).text());
      const m = await (await request.get('/manifest.webmanifest')).json();
      await Then('the page is not marked as dev or staging', () => expect(html).not.toContain('data-env='));
      await And('the tab icon is the plain one', () => expect(html).toContain('href="/img/brand/tab-icon-32.png"'));
      await And('the app is called Square Ump, with the plain blue icon', () => {
        expect(m.name).toBe('Square Ump');
        expect(m.icons[0].src).toBe('/img/brand/app-icon-192.png');
      });
    });

    test('Scenario: the bare address goes to www, keeping the page', async ({ request }) => {
      const r = await When('squareump.com.au/terms?x=1 is opened', () => request.get('https://squareump.com.au/terms?x=1', { maxRedirects: 0 }));
      await Then('it moves permanently to the same page on www', () => {
        expect(r.status()).toBe(301);
        expect(r.headers()['location']).toBe(`https://${PRODUCTION_HOST}/terms?x=1`);
      });
    });
  } else {
    test('Scenario: staging is hidden from search engines', async ({ request }) => {
      const home = await When('the home page and robots.txt are read', () => request.get('/'));
      const robots = await (await request.get('/robots.txt')).text();
      await Then('every page says noindex', () => expect(home.headers()['x-robots-tag'] || '').toContain('noindex'));
      await And('robots.txt blocks the whole site', () => expect(robots).toMatch(/^Disallow:\s*\/\s*$/m));
      await And('the page is marked as staging', async () => expect(await home.text()).toContain('data-env="staging"'));
    });
  }
});
