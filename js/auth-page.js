// The page behind signing in and becoming a member: one photo of two umpires. On a computer it is a panel on the left with the
// form on white beside it; on a phone (browser or installed app) it fills the screen behind the form. The looks are all in
// css/ds.css (.auth), so turning a phone or resizing a window never needs the page drawn again.
import { h } from './ui.js';
import { logo } from './brand.js';

export const AUTH_PHOTO = '/img/signin-umpires.webp';           // js/pre.js asks for it early, css/style.css has it behind the launch screen

/** association: this is an association's own page (other words on the photo). long: a form that scrolls. below: what comes after it. */
export function authPage({ association = false, long = false, below = null }, ...form) {
  const [first, second, text] = association
    ? ['Be part of', 'the game.', 'Your appointments, reports and association meetings in one place.']
    : ['Your umpiring,', 'in one place.', 'Manage your availability, check appointments and submit match reports.'];
  const photo = h('img', { class: 'auth-img', src: AUTH_PHOTO, alt: '', width: 1672, height: 941, fetchpriority: 'high' });
  photo.addEventListener('error', () => photo.remove(), { once: true });         // the navy behind it is enough
  const page = h('div', { class: 'auth' + (long ? ' auth-long' : '') },
    h('div', { class: 'auth-photo' },
      photo,
      logo('horizontal-dark', { width: 216, eager: true, class: 'auth-logo' }),
      h('div', { class: 'auth-words' }, h('p', { class: 'auth-line' }, first, ' ', h('span', {}, second)), h('p', {}, text))),
    h('div', { class: 'auth-panel' }, h('div', { class: 'auth-form' }, form), below));
  keepAboveKeyboard(page, long);
  return page;
}

// A phone's keyboard covers the bottom of the page without making it shorter. The page ends where the keyboard starts, and the
// button of the form being typed in (or, on a long form, the box itself) is brought into view.
function keepAboveKeyboard(page, long) {
  const vv = typeof window !== 'undefined' && window.visualViewport;
  if (!vv) return;
  let shown = false;
  const fit = () => {
    if (page.isConnected) shown = true; else if (shown) { vv.removeEventListener('resize', fit); return; }
    if (vv.scale > 1.05) return;                                  // zoomed in, not a keyboard
    const covered = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    page.style.setProperty('--keyboard', `${covered}px`);
    const at = document.activeElement;
    if (covered < 100 || !page.contains(at)) return;
    const go = !long && at.form && at.form.querySelector('[type=submit]');
    (go || at).scrollIntoView({ block: go ? 'end' : 'center' });
  };
  vv.addEventListener('resize', fit);
}
