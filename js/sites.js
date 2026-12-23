// Each association can have an address of its own: pdcua.squareump.com.au (on staging pdcua-staging.squareump.com.au).
// It is this same app, opened on that association: a public page, joining, and its admins' pages. Everything an umpire uses
// is on the main address, because it covers every association they are in. Which address goes with which association is
// associations.site in the database (migration 0029), set by the platform owner.
const BASE = 'squareump.com.au';
const LOCAL = 'localhost';                                    // pdca.localhost:4173, for the demo and the tests
const NOT_SITES = ['www', 'staging', 'dev'];

/** What an address is: { env: ''|'staging'|'dev', site: the association's name in it or '', ours: one of the app's own addresses,
 *  home: the landing page's own address (home.squareump.com.au), which is no association's }. */
export function readHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === LOCAL) return { env: '', site: '', ours: true, local: true };
  if (host === 'home.' + LOCAL) return { env: '', site: '', ours: true, local: true, home: true };
  if (host.endsWith('.' + LOCAL)) return { env: '', site: host.slice(0, -LOCAL.length - 1), ours: true, local: true };
  if (host === BASE) return { env: '', site: '', ours: true, local: false };
  const m = new RegExp(`^([a-z0-9-]+)\\.${BASE.replace(/\./g, '\\.')}$`).exec(host);
  if (!m) return { env: '', site: '', ours: false, local: false };                    // a preview build, say: no association addresses
  if (NOT_SITES.includes(m[1])) return { env: m[1] === 'www' ? '' : m[1], site: '', ours: true, local: false };
  const home = /^home(?:-(staging|dev))?$/.exec(m[1]);
  if (home) return { env: home[1] || '', site: '', ours: true, local: false, home: true };
  const [, site, env = ''] = /^(.+?)(?:-(staging|dev))?$/.exec(m[1]);
  return { env, site, ours: true, local: false };
}

/** The main address that goes with this one ('https://www.squareump.com.au'). */
export function mainOrigin(loc = location) {
  const { env, site, local, home } = readHost(loc.hostname);
  if (!site && !home) return loc.origin;
  return local ? `${loc.protocol}//${LOCAL}${loc.port ? ':' + loc.port : ''}` : `https://${env || 'www'}.${BASE}`;
}

/** The landing page at an address the installed app does not claim: it opens in the browser (js/pre.js). */
export function homeOrigin(loc = location) {
  const { env, ours, local } = readHost(loc.hostname);
  if (!ours) return loc.origin;                                // a preview build has no other addresses
  return local ? `${loc.protocol}//home.${LOCAL}${loc.port ? ':' + loc.port : ''}` : `https://home${env ? '-' + env : ''}.${BASE}`;
}

/** An association's own address, or '' when it has none here. */
export function siteOrigin(site, loc = location) {
  const { env, ours, local } = readHost(loc.hostname);
  if (!site || !ours || env === 'dev') return '';               // dev has the main address only
  return local ? `${loc.protocol}//${site}.${LOCAL}${loc.port ? ':' + loc.port : ''}` : `https://${site}${env ? '-' + env : ''}.${BASE}`;
}

/** The link an association sends its umpires. */
export const joinLink = (org, loc = location) => {
  const own = siteOrigin(org.site, loc);
  return own ? `${own}/join` : `${mainOrigin(loc)}/join/${org.id}`;
};

/** The association whose address this is ('' on the main address). */
export const SITE = typeof location === 'undefined' ? '' : readHost(location.hostname).site;
