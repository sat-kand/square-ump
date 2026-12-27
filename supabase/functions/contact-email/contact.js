// What the contact-email function decides, apart from Supabase and Turnstile so the tests can reach it.
export const TIME = Object.freeze({ totalMs: 10000 });                  // the one call to Turnstile, never tried again
export const SHAPE = Object.freeze({ token: 2048, email: 200, body: 4096 });
const VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const SITE = /^[a-z0-9-]{1,63}$/;
const ours = host => host === 'squareump.com.au' || String(host || '').endsWith('.squareump.com.au');

export const logLine = e => `${(e && e.name) || 'Error'} ${String((e && e.code) || '').slice(0, 20)}`.trim();

// What Turnstile says about a token. The address is fixed and a redirect is not followed, so the secret goes nowhere else.
export async function verify(secret, token, fetchFn = fetch) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), TIME.totalMs);
  try {
    const res = await fetchFn(VERIFY, { method: 'POST', body: new URLSearchParams({ secret, response: token }), signal: ctl.signal, redirect: 'manual' });
    return res.ok ? await res.json() : null;
  } finally { clearTimeout(timer); }
}

/** `text` is the request: { site, token }. `emailOf` reads the database, only after Turnstile says yes. */
export async function respond(text, { secret, emailOf, fetchFn }) {
  let asked;
  try { asked = text.length <= SHAPE.body ? JSON.parse(text) : null; } catch { asked = null; }
  const { site, token } = asked || {};
  if (typeof site !== 'string' || !SITE.test(site) || typeof token !== 'string' || !token || token.length > SHAPE.token) return { status: 400, body: { error: 'Bad request' } };
  if (!secret) return { status: 503, body: { error: 'Not set up' } };    // without the secret nothing is given out
  const said = await verify(secret, token, fetchFn);
  if (!said || said.success !== true || !ours(said.hostname)) return { status: 403, body: { error: 'Check failed' } };
  return { status: 200, body: { email: String((await emailOf(site)) || '').slice(0, SHAPE.email) } };
}
