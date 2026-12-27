import { test, expect, type Page } from '@playwright/test';
import { Given, When, Then, And } from '../../support/bdd';
import { IS_PRODUCTION } from '../../support/env';
import { FUNCTIONS, TABLES } from '../../support/schema';

// What someone who is not signed in can get from the database: nothing. They use only what every visitor has (the
// site's address of its Supabase project and its public key), exactly as an attacker would. Read-only: nothing is
// changed, so this also runs against production (production-checks.yml).

/** The one function every visitor may call: what an association's public page shows (migration 0029). */
const PUBLIC = ['association_site'];
const CLOSED = Object.entries(FUNCTIONS).filter(([f]) => !PUBLIC.includes(f));

type Answer = { status: number; code: string; rows: number };

/** Ask the site's own Supabase project, with the public key only (no sign-in). */
const ask = (page: Page, path: string, body?: unknown) => page.evaluate(async ([path, body]) => {
  const { CONFIG } = await import('/js/config.js' as string);
  const r = await fetch(`${CONFIG.supabase.url}/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { apikey: CONFIG.supabase.anonKey, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json: any = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: r.status, code: (json && json.code) || '', rows: Array.isArray(json) ? json.length : 0, json };
}, [path, body] as const);

// Refused (401/403). On production a table or function from a migration that has not been run there yet is simply
// not there ("not found"), which gives nothing away either; on staging every migration is run, so it must be refused.
const NOT_THERE = ['PGRST205', 'PGRST202'];
const refused = (a: Answer) => [401, 403].includes(a.status) || (IS_PRODUCTION && a.status === 404 && NOT_THERE.includes(a.code));

test.describe('Feature: a signed-out visitor gets nothing from the database', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/version.json'); });

  test(`[SR-26] Scenario: every table (${TABLES.length}) refuses to be read`, async ({ page }) => {
    await Given('a visitor who is not signed in, with only the public key', () => {});
    const answers: Record<string, Answer> = {};
    await When('they ask for a row of every table', async () => {
      for (const t of TABLES) answers[t] = await ask(page, `rest/v1/${t}?select=*&limit=1`);
    });
    await Then('every table refuses, and none gives a row', () => {
      const open = Object.entries(answers).filter(([, a]) => !refused(a) || a.rows > 0).map(([t, a]) => `${t} (${a.status} ${a.code})`);
      expect(open, 'tables a signed-out visitor could read').toEqual([]);
    });
  });

  test('[SR-26] Scenario: tables refuse to be written to', async ({ page }) => {
    await Given('a visitor who is not signed in', () => {});
    const writes: Record<string, Answer> = {};
    await When('they try to add a person, an admin and an association', async () => {
      writes.people = await ask(page, 'rest/v1/people', { email: 'nobody@example.test' });
      writes.officers = await ask(page, 'rest/v1/officers', { association_id: 'x', email: 'nobody@example.test' });
      writes.associations = await ask(page, 'rest/v1/associations', { id: 'x', name: 'x' });
    });
    await Then('every write is refused', () => {
      expect(Object.entries(writes).filter(([, a]) => !refused(a)).map(([t, a]) => `${t} (${a.status})`)).toEqual([]);
    });
  });

  test(`[SR-26] Scenario: every database function (${CLOSED.length}) refuses to run, except the public page's`, async ({ page }) => {
    await Given('a visitor who is not signed in', () => {});
    const answers: Record<string, Answer> = {};
    await When('they call every database function, with arguments of the right kind', async () => {
      for (const [f, args] of CLOSED) answers[f] = await ask(page, `rest/v1/rpc/${f}`, args);
    });
    await Then('every function refuses', () => {
      const open = Object.entries(answers).filter(([, a]) => !refused(a)).map(([f, a]) => `${f} (${a.status} ${a.code})`);
      expect(open, 'functions a signed-out visitor could run').toEqual([]);
    });
  });

  test('Scenario: an association\'s public page gives its name, logo, about and contact, and nothing else', async ({ page }) => {
    let found: any, none: any;
    await When('the public page of an association, and one that does not exist, are asked for', async () => {
      found = await ask(page, 'rest/v1/rpc/association_site', { p_site: 'pdcua' });
      none = await ask(page, 'rest/v1/rpc/association_site', { p_site: 'no-such-association' });
    });
    if (IS_PRODUCTION && NOT_THERE.includes(none.code)) return;                  // not run there yet
    await Then('the one that does not exist gives nothing', () => expect(none.json).toBeNull());
    if (IS_PRODUCTION && !found.json) return;                                    // no association has an address there yet
    await And('the other gives only what the page shows', () => {
      // 'about' arrived with migration 0032: production has it once that migration is run there.
      const keys = Object.keys(found.json).sort();
      expect(keys).toEqual(IS_PRODUCTION && !keys.includes('about') ? ['bearers', 'contact', 'id', 'joining', 'logo', 'name'] : ['about', 'bearers', 'contact', 'id', 'joining', 'logo', 'name']);
      if ('about' in found.json) expect(typeof found.json.about).toBe('string');
      // Migration 0065 keeps the email off the page: production has that once it is run there.
      if (IS_PRODUCTION && !('hasEmail' in found.json.contact)) return;
      expect(Object.keys(found.json.contact).sort()).toEqual(['email', 'hasEmail', 'name']);
      expect(found.json.contact.email).toBe('');
    });
  });

  test('[SR-26] Scenario: nobody can sign in without proving their email, or anonymously', async ({ page }) => {
    let settings: any;
    await When('the sign-in settings are read (public, as every visitor can)', async () => { settings = (await ask(page, 'auth/v1/settings')).json; });
    await Then('a new account must confirm its email', () => expect(settings.mailer_autoconfirm, 'accounts confirmed without an email check').toBe(false));
    await And('anonymous sign-in is off', () => expect(settings.external?.anonymous_users, 'anonymous sign-in').toBe(false));
    await And('phone sign-in is off', () => expect(settings.external?.phone, 'phone sign-in').toBe(false));
  });
});
