// One login for the main address and every association's own address. A browser keeps what a page stores for that address
// alone, so the sign-in is also kept in a cookie that all of squareump.com.au can read. The main address keeps its own copy
// as well: Safari drops such cookies after a week without a visit, and an umpire must not be signed out for that.
// Production, staging and dev each have a cookie of their own, so they never mix. The "__Secure-" in its name stops a plain
// http page from setting it, so nobody on the same network can sign a visitor in to an account of theirs.
import { readHost } from './sites.js';

const PIECE = 3000;                                            // a cookie holds about 4,000 characters
const YEAR = 400 * 86400;                                      // the longest a browser keeps one
const pack = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unpack = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
// Only what signing in needs: the rest of the account (picture, name) would make every request larger.
const slim = v => {
  const { access_token, refresh_token, token_type, expires_in, expires_at, user } = JSON.parse(v);
  return JSON.stringify({ access_token, refresh_token, token_type, expires_in, expires_at, user: user ? { id: user.id, email: user.email, aud: user.aud, role: user.role } : null });
};

/** Where the sign-in library keeps its session, or null where nothing is shared (this computer, preview builds). */
export function sharedLogin(hostname = location.hostname, { doc = document, local = localStorage } = {}) {
  const { env, site, ours, local: here } = readHost(hostname);
  if (!ours || here) return null;
  const old = `su-login${env ? '-' + env : ''}`;              // the cookie before "__Secure-": never signed in from
  const name = `__Secure-${old}`, OUT = `${name}-out`;
  const all = () => new Map(doc.cookie.split('; ').filter(Boolean).map(c => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
  const put = (k, v, age = YEAR) => { doc.cookie = `${k}=${v}; Domain=.squareump.com.au; Path=/; Max-Age=${age}; Secure; SameSite=Lax`; };
  const drop = (from = 0) => { for (const k of all().keys()) if (k.startsWith(name + '.') && Number(k.slice(name.length + 1)) >= from) put(k, '', 0); };
  const read = () => {
    const c = all(), [n, first] = (c.get(`${name}.0`) || '').split('~');
    if (!first) return null;
    try { const s = unpack(Array.from({ length: Number(n) }, (_, i) => (i ? c.get(`${name}.${i}`) : first)).join('')); return JSON.parse(s).refresh_token ? s : null; } catch { return null; }     // half written
  };
  const write = v => {
    const s = pack(slim(v)), n = Math.ceil(s.length / PIECE);
    for (let i = 0; i < n; i++) put(`${name}.${i}`, (i ? '' : `${n}~`) + s.slice(i * PIECE, (i + 1) * PIECE));
    drop(n);
    put(OUT, '', 0);
    put(`${old}-out`, '', 0);
  };
  const isLogin = key => /-auth-token$/.test(key);             // the library's other keys belong to one address
  return {
    // Where to go after a sign-out the server did not hear about, from an association's address: the main address still
    // holds a copy of the sign-in, which only it can remove (js/pre.js). '' from the main address.
    signedOutPage: site ? `https://${env || 'www'}.squareump.com.au/signed-out?from=${site}` : '',
    getItem(key) {
      if (!isLogin(key)) return local.getItem(key);
      for (const k of all().keys()) if (k.startsWith(old + '.')) put(k, '', 0);
      const shared = read();
      if (site) return shared;
      const own = local.getItem(key);
      if (shared) {
        // The newest is always in the cookie. The fuller copy here is as good when it is the same sign-in.
        try { if (own && JSON.parse(own).refresh_token === JSON.parse(shared).refresh_token) return own; } catch { /* take the shared one */ }
        local.setItem(key, shared);
        return shared;
      }
      if (own && (all().has(OUT) || all().has(`${old}-out`))) { local.removeItem(key); return null; }                 // signed out on an association's address
      if (own) try { write(own); } catch { /* not a session */ }                          // signed in before this existed, or the cookie has lapsed
      return own;
    },
    setItem(key, value) {
      if (isLogin(key)) write(value);
      if (!isLogin(key) || !site) local.setItem(key, value);
    },
    removeItem(key) {
      if (isLogin(key)) { drop(); put(OUT, '1'); }
      local.removeItem(key);
    },
  };
}
