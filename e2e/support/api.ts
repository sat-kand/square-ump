import type { Page } from '@playwright/test';

export type ApiResult<T = any> = { status: number; body: T };

/** Call Supabase's REST API with the signed-in user's own session, so the database rules apply exactly as in the app. */
export async function api<T = any>(page: Page, method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
  if (page.url() === 'about:blank') await page.goto('/');                 // the session lives in the site's storage
  return page.evaluate(async ([method, path, body]) => {
    const { CONFIG } = await import('/js/config.js' as string);
    const key = Object.keys(localStorage).find(k => /auth-token/.test(k));
    if (!key) throw new Error('Not signed in: no Supabase session in this page');
    const token = JSON.parse(localStorage[key]).access_token;
    const r = await fetch(`${CONFIG.supabase.url}/rest/v1/${path}`, {
      method,
      headers: { apikey: CONFIG.supabase.anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  }, [method, path, body] as const) as Promise<ApiResult<T>>;
}

/** Ask file storage directly, with the signed-in user's own session (association logos). Gives the answer's status. */
export async function storage(page: Page, method: 'POST' | 'DELETE', path: string, picture = false): Promise<number> {
  if (page.url() === 'about:blank') await page.goto('/');
  return page.evaluate(async ([method, path, picture]) => {
    const { CONFIG } = await import('/js/config.js' as string);
    const token = JSON.parse(localStorage[Object.keys(localStorage).find(k => /auth-token/.test(k))!]).access_token;
    const r = await fetch(`${CONFIG.supabase.url}/storage/v1/object/association-logos/${path}`, {
      method, headers: { apikey: CONFIG.supabase.anonKey, Authorization: `Bearer ${token}`, ...(picture ? { 'Content-Type': 'image/png' } : {}) },
      body: picture ? new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' }) : undefined,
    });
    return r.status;
  }, [method, path, picture] as const);
}
