// An association's own logo: a small square beside its name, or its initials when it has none. (The Square Ump logo is in brand.js.)
//
// The picture is made small on the admin's own device before it is saved, and each one is saved under a new name, so a phone
// downloads it once and never asks for it again. Which file it is comes with the association (org.logo): nothing extra is read.

import { h } from './ui.js';
import { CONFIG } from './config.js';

export const LOGO_BUCKET = 'association-logos';
const SIDE = 192;                                             // sharp at the largest place it is shown (84 px on the check-in sheet)
const MAX_FILE = 15 * 1024 * 1024;

export const orgInitials = name => String(name || '').split(/\s+/).filter(w => /^\p{Lu}/u.test(w)).slice(0, 2).map(w => w[0]).join('') || String(name || '?').trim().charAt(0).toUpperCase();

/** Where the picture is, or '' (only a file of ours, or in the demo the picture itself: never an address from elsewhere). */
export function logoUrl(logo, base = (CONFIG.supabase || {}).url) {
  const s = String(logo || '');
  if (/^data:image\/(png|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
  return base && /^[a-z0-9][a-z0-9-]*\/[\w-]+\.(webp|png)$/.test(s) ? `${base}/storage/v1/object/public/${LOGO_BUCKET}/${s}` : '';
}

/** The square. Its place is kept while the picture loads, so nothing moves; a picture that does not load leaves the initials. */
export function orgTile(org, size = 32) {
  const { name, logo } = org || {};
  const tile = h('span', { class: 'org-tile', style: `--tile: ${size}px`, 'aria-hidden': 'true', 'data-initials': orgInitials(name) });
  const src = logoUrl(logo);
  if (src) {
    // src last: Safari starts loading the moment it is set, and must know by then how to ask.
    const img = h('img', { ...(src.startsWith('data:') ? {} : { crossorigin: 'anonymous' }), alt: '', width: size, height: size, decoding: 'async', src });
    img.addEventListener('error', () => { img.remove(); tile.classList.remove('has-logo'); }, { once: true });
    tile.classList.add('has-logo');
    tile.append(img);
  }
  return tile;
}

/** The square and the name, to go inside a heading or a row. */
export const orgLabel = (org, size) => h('span', { class: 'org-label' }, orgTile(org, size), h('span', {}, (org && org.name) || ''));

/** The size that fits the whole picture inside the square, keeping its shape (never made larger). */
export function fitInside(w, ht, side = SIDE) {
  const k = Math.min(1, side / Math.max(w, ht));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(ht * k))];
}

/** The part of a picture that is not blank (see-through or white) at its edges, as [x, y, width, height]. px: its RGBA values. */
export function inkBox(px, w, ht) {
  let x0 = w, y0 = ht, x1 = -1, y1 = -1;
  for (let y = 0, i = 0; y < ht; y++) for (let x = 0; x < w; x++, i += 4) {
    if (px[i + 3] < 12 || (px[i] > 245 && px[i + 1] > 245 && px[i + 2] > 245)) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? [0, 0, w, ht] : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];            // nothing but blank: all of it
}
const canvasOf = (w, ht) => { const c = document.createElement('canvas'); c.width = w; c.height = ht; const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; return [c, g]; };

/** The chosen picture, its blank edges taken off, made small. WebP where the browser can write it, otherwise PNG; see-through parts stay see-through. */
export async function shrinkLogo(file) {
  if (file.size > MAX_FILE) throw new Error('That picture is too large. Choose one under 15 MB.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw new Error('That file could not be read as a picture. Choose a PNG or JPG.'); }
    const [w, ht] = fitInside(img.naturalWidth || SIDE, img.naturalHeight || SIDE, 1024);       // large enough to trim well, small enough for any phone
    const [whole, wg] = canvasOf(w, ht);
    wg.drawImage(img, 0, 0, w, ht);
    const [x, y, iw, ih] = inkBox(wg.getImageData(0, 0, w, ht).data, w, ht);
    const [c, g] = canvasOf(...fitInside(iw, ih));
    g.drawImage(whole, x, y, iw, ih, 0, 0, c.width, c.height);
    const blob = await new Promise(done => c.toBlob(done, 'image/webp', 0.9));
    if (!blob) throw new Error('That picture could not be used. Choose a PNG or JPG.');
    return blob;
  } finally { URL.revokeObjectURL(url); }
}
export const blobToDataUrl = blob => new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = () => fail(r.error); r.readAsDataURL(blob); });
