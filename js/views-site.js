// An association's own address (sites.js): its public page, and the box on the sign-in page that says whose it is.
import { h } from './ui.js';
import { orgTile } from './org-logo.js';
import { joinSettings } from './logic.js';
import { mainOrigin, homeOrigin, SITE } from './sites.js';
import { captchaToken } from './captcha.js';
import { logo } from './brand.js';

// "Want to Umpire in Parramatta District and Nearby?": the place is the first two words of the association's name.
export const placeOf = name => { const w = String(name || '').trim().split(/\s+/).filter(Boolean); if (/^the$/i.test(w[0])) w.shift(); return w.slice(0, 2).join(' '); };
const COURSES = 'https://www.nswcusa.com.au/upcoming-courses';
const APP_POINTS = ['Mark the days you are available', 'See your appointments, ground and start time', 'Send your match report straight after the game', 'See meeting agenda and minutes'];

const TICK = '<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#3EE6B0"/><path d="m7.5 12.5 3 3 6-6.5" fill="none" stroke="#0F172A" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const svg = s => { const t = document.createElement('template'); t.innerHTML = s; return t.content.firstChild; };
// The mint line under the hero, as on the main landing page.
const CURVE = '<svg class="site-curve" aria-hidden="true" viewBox="0 0 1440 120" preserveAspectRatio="none"><path d="M0 40 C 320 120, 900 130, 1440 60 L1440 122 L0 122 Z"/><path class="line" d="M0 30 C 260 105, 620 118, 900 108"/></svg>';
// A photo in the sizes this build has, WebP first; only the one the screen needs is downloaded, and only near the screen.
const photo = (name, alt, sizes) => {
  const set = ext => [640, 960, 1280, 1536].map(w => `/img/site/${name}-${w}.${ext} ${w}w`).join(', ');
  return h('picture', {}, h('source', { type: 'image/webp', srcset: set('webp'), sizes }),
    h('img', { src: `/img/site/${name}-960.jpg`, srcset: set('jpg'), sizes, width: 1536, height: 1024, loading: 'lazy', decoding: 'async', alt }));
};
const step = (n, title, text) => h('li', {}, h('span', { class: 'site-num' }, String(n)), h('div', {}, h('h3', {}, title), h('p', {}, text)));

// The contact email is not sent with the page: bots read it there. It is asked for when the visitor nears the contact
// details, after Cloudflare's check (captcha.js), and kept while the page stays open, so it never loads twice.
const emails = new Map();
function contactEmail(site, ask) {
  if (emails.has(site)) return emails.get(site);
  const line = h('p', { class: 'site-email' }), box = h('div', {});
  const show = async () => {
    line.replaceChildren(h('span', { class: 'muted' }, 'Loading email\u2026'));
    try {
      const email = await ask(site, await captchaToken(box));
      line.textContent = email;
    } catch {
      line.replaceChildren('Could not show the email. ', h('button', { type: 'button', class: 'link-btn', onclick: show }, 'Try again'));
    }
  };
  const near = new IntersectionObserver(seen => { if (seen.some(s => s.isIntersecting)) { near.disconnect(); show(); } }, { rootMargin: '300px' });
  near.observe(line);
  const parts = [line, box];
  emails.set(site, parts);
  return parts;
}

export function viewSite(org, { signedIn = false, askEmail } = {}) {
  if (!org) return h('div', { class: 'card narrow' }, h('h2', {}, 'Association not found'), h('p', { class: 'muted' }, 'No association uses this address.'), h('p', {}, h('a', { class: 'btn primary', href: mainOrigin() + '/' }, 'Go to Square Ump')));
  const { name, contact } = org, open = joinSettings(org).open, place = placeOf(name);
  const short = shortName(name);
  const about = String(org.about || '').trim();
  const bearers = (org.bearers || []).filter(b => b.role && b.name);
  const who = contact.name || contact.email || contact.hasEmail;
  // About, office bearers and contact, each only when the association has filled it in. The email is plain text, not a
  // link. A database before 0065 still sends it with the page.
  const info = [
    about && h('div', { class: 'site-col' }, h('h2', {}, `About ${short}`), h('p', { class: 'site-about' }, about)),
    bearers.length > 0 && h('div', { class: 'site-col' }, h('h2', {}, 'Office bearers'), h('dl', { class: 'site-bearers' }, bearers.flatMap(b => [h('dt', {}, b.role), h('dd', {}, b.name)]))),
    who && h('div', { class: 'site-col', id: 'contact' }, h('h2', {}, 'Contact the association'), contact.name && h('p', { class: 'site-who' }, contact.name), contact.email ? h('p', {}, contact.email) : contact.hasEmail && contactEmail(SITE, askEmail)),
  ].filter(Boolean);
  return h('div', { class: 'site-page' },
    h('div', { class: 'site-hero' }, h('div', { class: 'site-in' }, orgTile(org, 148),
      h('div', { class: 'site-words' }, h('h1', {}, name), h('p', {}, 'Appointments, availability and match reports for our umpires.'),
        h('div', { class: 'site-btns' }, signedIn ? h('a', { class: 'btn primary', href: mainOrigin() + '/' }, 'Open Square Ump') : h('a', { class: 'btn primary', href: '/signin' }, 'Sign in')))),
      svg(CURVE)),
    info.length > 0 && h('section', { class: 'site-info', id: 'about' }, h('div', { class: 'site-in site-cols', style: `--cols:${info.length}` }, info)),
    h('section', { class: 'site-join', id: 'join' }, h('div', { class: 'site-in site-journey' },
      h('div', { class: 'site-head' }, h('h2', {}, place ? `Want to umpire in ${place} and nearby?` : 'Want to umpire with us?')),
      h('div', { class: 'site-photo' }, photo('association-match', 'An umpire in a royal-blue shirt standing at the stumps as a bowler delivers', '(max-width: 640px) calc(100vw - 2.5rem), (max-width: 1000px) calc(100vw - 4rem), 560px')),
      h('div', { class: 'site-body' },
        h('ol', { class: 'site-steps' },
          step(1, 'Get accredited', 'Enrol in one of the upcoming courses to get umpiring accreditation.'),
          open ? step(2, 'Become a member', 'Apply to join the association.') : null,
          step(open ? 3 : 2, 'Get appointed', 'Mark the days you are free and get appointed to games.')),
        h('div', { class: 'site-acts' },
          open && h('a', { class: 'btn primary', href: '/join' }, 'Become a member'),
          h('a', { class: 'btn site-outline', href: COURSES, target: '_blank', rel: 'noopener' }, 'Upcoming courses', svg('<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/></svg>')))))),
    h('section', { class: 'site-app' }, svg('<svg class="site-app-line" aria-hidden="true" viewBox="0 0 1440 700" preserveAspectRatio="none"><path d="M700 720 C 900 520, 1150 470, 1480 520"/></svg>'),
      h('div', { class: 'site-in site-split' },
        h('div', {}, h('h2', {}, 'Made for umpires on the go'), h('p', { class: 'site-sub' }, 'Provide availability and get appointed'),
          h('ul', { class: 'site-ticks' }, APP_POINTS.map(t => h('li', {}, svg(TICK), h('span', {}, t))))),
        h('img', { class: 'site-phone', src: '/img/association-phone-v1.webp', width: 390, height: 844, loading: 'lazy', decoding: 'async', alt: 'My Appointments in Square Ump on a phone: two upcoming games with the ground and start time, and a meeting' }))),
    h('footer', { class: 'site-end' }, h('div', { class: 'site-in' }, h('span', { class: 'site-by' }, 'Powered by ',
      h('a', { href: homeOrigin() + '/', 'aria-label': 'Square Ump' }, logo('horizontal-dark', { height: 44 }))),
      h('span', { class: 'site-legal' }, h('a', { href: '/privacy' }, 'Privacy policy'), h('a', { href: '/terms' }, 'Terms of use')))));
}

// "About PDCUA": the letters in brackets at the end of the name if it has them, else the initials of a long name, else the name.
export const shortName = name => {
  const n = String(name || '').trim();
  const bracket = /\(([A-Za-z]{2,10})\)\s*$/.exec(n);
  if (bracket) return bracket[1];
  const words = n.split(/\s+/).filter(w => /^[A-Za-z]/.test(w) && !/^(the|of|and)$/i.test(w));
  return words.length >= 3 ? words.map(w => w[0].toUpperCase()).join('') : n;
};

/** On the sign-in and join pages: whose address this is. */
export const siteTile = org => org && h('div', { class: 'site-tile' }, orgTile(org, 52), h('strong', {}, org.name));
