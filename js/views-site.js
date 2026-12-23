// An association's own address (sites.js): its public page, and the box on the sign-in page that says whose it is.
import { h } from './ui.js';
import { orgTile } from './org-logo.js';
import { joinSettings } from './logic.js';
import { mainOrigin } from './sites.js';
import { logo } from './brand.js';

const icon = d => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`; return t.content.firstChild; };
const ICON = { person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>', badge: '<circle cx="12" cy="9" r="5"/><path d="m9 13.5-1.5 7.5 4.5-2.5 4.5 2.5-1.5-7.5"/>', people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.3-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/>', mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>' };

// "Want to Umpire in Parramatta District and Nearby?": the place is the first two words of the association's name.
export const placeOf = name => { const w = String(name || '').trim().split(/\s+/).filter(Boolean); if (/^the$/i.test(w[0])) w.shift(); return w.slice(0, 2).join(' '); };
const COURSES = 'https://www.nswcusa.com.au/upcoming-courses';
const APP_POINTS = ['Mark the days you are available', 'See your appointments, ground and start time', 'Send your match report straight after the game', 'See meeting agenda and minutes'];

const card = (ic, title, ...body) => h('section', { class: 'card site-card' }, h('span', { class: 'site-ic' }, icon(ICON[ic])), h('div', {}, h('h2', {}, title), ...body));

export function viewSite(org, { signedIn = false } = {}) {
  if (!org) return h('div', { class: 'card narrow' }, h('h2', {}, 'Association not found'), h('p', { class: 'muted' }, 'No association uses this address.'), h('p', {}, h('a', { class: 'btn primary', href: mainOrigin() + '/' }, 'Go to Square Ump')));
  const { name, contact } = org, open = joinSettings(org).open, place = placeOf(name);
  const who = contact.name || contact.email;
  const bearers = (org.bearers || []).filter(b => b.role && b.name);
  return h('div', { class: 'site-page' },
    h('div', { class: 'site-hero' }, h('div', { class: 'site-in' }, orgTile(org, 148),
      h('div', { class: 'site-words' }, h('h1', {}, name), h('p', {}, 'Appointments, availability and match reports for our umpires.'),
        h('div', { class: 'site-btns' }, signedIn ? h('a', { class: 'btn primary', href: mainOrigin() + '/' }, 'Open Square Ump') : h('a', { class: 'btn primary', href: '/signin' }, 'Sign in'))))),
    h('div', { class: 'site-in site-cards' },
      open && card('person', place ? `Want to umpire in ${place} and nearby?` : 'Want to umpire with us?', h('a', { class: 'btn', href: '/join' }, 'Become a member')),
      card('badge', 'Become an accredited umpire', h('p', {}, 'Enrol in one of the upcoming courses to become an umpire.'),
        h('a', { class: 'btn', href: COURSES, target: '_blank', rel: 'noopener' }, 'Upcoming courses')),
      bearers.length > 0 && card('people', 'Office bearers', h('dl', { class: 'site-bearers' }, bearers.flatMap(b => [h('dt', {}, `${b.role}:`), h('dd', {}, b.name)]))),
      who && card('mail', 'Contact the association', h('p', {}, contact.name, contact.name && contact.email && h('br'), contact.email && h('a', { href: `mailto:${contact.email}` }, contact.email)))),
    h('section', { class: 'site-app' }, h('div', { class: 'site-in' },
      h('div', {}, h('h2', {}, 'Made for umpires on the go'), h('p', { class: 'site-sub' }, 'Provide availability and get appointed'),
        h('ul', { class: 'site-ticks' }, APP_POINTS.map(t => h('li', {}, t)))),
      h('img', { class: 'site-phone', src: '/img/association-phone-v1.webp', width: 390, height: 844, loading: 'lazy', alt: 'My Appointments in Square Ump on a phone: two upcoming games with the ground and start time, and a meeting' }))),
    h('footer', { class: 'site-end' }, h('div', { class: 'site-in' }, h('span', { class: 'site-by' }, 'Powered by ',
      h('a', { href: mainOrigin() + '/', 'aria-label': 'Square Ump' }, logo('horizontal-dark', { height: 48 }))),
      h('span', {}, h('a', { href: '/terms' }, 'Terms of Use'), ' · ', h('a', { href: '/privacy' }, 'Privacy Policy')))));
}

/** On the sign-in page: whose address this is, and that joining starts here. */
export const siteTile = (org, joining) => org && h('div', { class: 'site-tile' }, orgTile(org, 52),
  h('div', {}, h('strong', {}, joining ? `Join ${org.name}` : org.name), joining && h('span', {}, 'Sign in first. New here? This makes your account.')));
