// Cloudflare Turnstile: the check that stops bots asking for sign-in codes and reading a public page's contact email. It runs in the background and only shows
// a tick box to a browser that looks suspicious. Supabase checks the token for codes (Authentication, Attack protection),
// and the contact-email function for the email. The script is loaded only when it is needed, so no other page pays for it.
import { CONFIG } from './config.js';

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading = null;
const load = () => loading || (loading = new Promise((ok, bad) => {
  if (window.turnstile) { ok(); return; }
  const s = document.createElement('script');
  s.src = SCRIPT; s.async = true;
  s.onload = () => ok();
  s.onerror = () => { loading = null; bad(new Error('captcha-blocked')); };
  document.head.append(s);
}));

// A fresh, single-use token. `box` is an empty element on the page where a tick box may appear if one is needed.
// Returns '' when no site key is set (demo, local) so the page works without it.
export async function captchaToken(box) {
  const sitekey = CONFIG.turnstileSiteKey;
  if (!sitekey || !box) return '';
  await load();
  return new Promise((ok, bad) => {
    let id = null, over = false;
    const end = (fn, v) => { if (over) return; over = true; clearTimeout(timer); try { window.turnstile.remove(id); } catch { /* already gone */ } fn(v); };
    const timer = setTimeout(() => end(bad, new Error('captcha-timeout')), 45000);
    id = window.turnstile.render(box, {
      sitekey, appearance: 'interaction-only', theme: 'auto',
      callback: t => end(ok, t),
      'error-callback': () => { end(bad, new Error('captcha-failed')); return true; },
      'timeout-callback': () => end(bad, new Error('captcha-timeout')),
    });
  });
}
