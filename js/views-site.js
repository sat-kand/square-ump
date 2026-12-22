// An association's own address (sites.js): its public page, and the box on the sign-in page that says whose it is.
import { h } from './ui.js';
import { orgTile } from './org-logo.js';
import { joinSettings } from './logic.js';
import { mainOrigin } from './sites.js';

const icon = d => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`; return t.content.firstChild; };
const ICON = { person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>', mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>' };

const card = (ic, title, ...body) => h('section', { class: 'card site-card' }, h('span', { class: 'site-ic' }, icon(ICON[ic])), h('div', {}, h('h2', {}, title), ...body));

export function viewSite(org, { signedIn = false } = {}) {
  if (!org) return h('div', { class: 'card narrow' }, h('h2', {}, 'Association Not Found'), h('p', { class: 'muted' }, 'No association uses this address.'), h('p', {}, h('a', { class: 'btn primary', href: mainOrigin() + '/' }, 'Go to Square Ump')));
  const { name, contact } = org, open = joinSettings(org).open;
  const who = contact.name || contact.email;
  return h('div', { class: 'site-page' },
    h('div', { class: 'site-hero' }, h('div', { class: 'site-in' }, orgTile(org, 148),
      h('div', { class: 'site-words' }, h('h1', {}, name), h('p', {}, 'Appointments, availability and match reports for our umpires.'),
        h('div', { class: 'site-btns' }, signedIn ? h('a', { class: 'btn primary', href: mainOrigin() + '/' }, 'Open Square Ump') : h('a', { class: 'btn primary', href: '/signin' }, 'Sign in'))))),
    h('div', { class: 'site-in site-cards' },
      open && card('person', 'Want to Umpire With Us?', h('p', {}, 'Send your details to the association. They approve your request.'), h('a', { class: 'btn', href: '/join' }, 'Request to join')),
      who && card('mail', 'Contact the Association', h('p', {}, contact.name, contact.name && contact.email && h('br'), contact.email && h('a', { href: `mailto:${contact.email}` }, contact.email)))),
    h('footer', { class: 'site-end' }, h('div', { class: 'site-in' }, h('span', {}, 'Powered by ', h('a', { href: mainOrigin() + '/' }, 'Square Ump')),
      h('span', {}, h('a', { href: '/terms' }, 'Terms of Use'), ' · ', h('a', { href: '/privacy' }, 'Privacy Policy')))));
}

/** On the sign-in page: whose address this is, and that joining starts here. */
export const siteTile = (org, joining) => org && h('div', { class: 'site-tile' }, orgTile(org, 52),
  h('div', {}, h('strong', {}, joining ? `Join ${org.name}` : org.name), joining && h('span', {}, 'Sign in first. New here? This makes your account.')));
