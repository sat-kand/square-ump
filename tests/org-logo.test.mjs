import test from 'node:test';
import assert from 'node:assert/strict';
import { logoUrl, orgInitials, fitInside, inkBox, orgTile } from '../js/org-logo.js';

const BASE = 'https://db.example.supabase.co';

test('a logo is only ever one of our own files (or, in the demo, the picture itself)', () => {
  assert.equal(logoUrl('riverside/0b1c-2d.webp', BASE), `${BASE}/storage/v1/object/public/association-logos/riverside/0b1c-2d.webp`);
  assert.equal(logoUrl('data:image/webp;base64,AAAA', BASE), 'data:image/webp;base64,AAAA');
  for (const bad of ['', undefined, 'https://elsewhere.example/x.png', '../secrets/x.png', 'riverside/../../x.png', 'riverside/x.svg', 'data:image/svg+xml;base64,AAAA', 'riverside/x.png?y=1'])
    assert.equal(logoUrl(bad, BASE), '', String(bad));
});

test('initials stand in for a logo: the first two words with a capital', () => {
  assert.equal(orgInitials('Riverside District Cricket Association'), 'RD');
  assert.equal(orgInitials('Umpires of Northvale'), 'UN');
  assert.equal(orgInitials('riverside'), 'R');
});

test('a logo is made small, whole and in its own shape, and never larger', () => {
  assert.deepEqual(fitInside(2000, 1000), [192, 96]);
  assert.deepEqual(fitInside(300, 900), [64, 192]);
  assert.deepEqual(fitInside(100, 80), [100, 80]);
});

test('blank edges, white or see-through, are taken off', () => {
  const W = [255, 255, 255, 255], T = [0, 0, 0, 0], B = [22, 56, 168, 255];
  assert.deepEqual(inkBox([W, T, W, W, B, B, T, B, W, W, W, W].flat(), 3, 4), [1, 1, 2, 2]);
  assert.deepEqual(inkBox([W, W, W, W].flat(), 2, 2), [0, 0, 2, 2]);
});

test('the picture is told how to ask before it is told what: Safari starts at once', () => {
  const was = globalThis.document, set = []; class El { constructor(t) { this.tag = t; this.classList = { add() {}, remove() {} }; } setAttribute(k) { if (this.tag === 'img') set.push(k); } addEventListener() {} append() {} }
  globalThis.document = { createElement: t => new El(t), createTextNode: t => new El(t) }; const node = globalThis.Node; globalThis.Node = El;
  try { orgTile({ name: 'A', logo: 'a/1.webp' }); } finally { globalThis.document = was; globalThis.Node = node; }
  assert.ok(set.includes('crossorigin')); assert.equal(set.at(-1), 'src');
});
