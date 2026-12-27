import test from 'node:test';
import assert from 'node:assert/strict';
import { seoFor, robotsFor, sitemapFor } from '../js/site-seo.js';

const org = { id: 'pdca', name: 'Parramatta District Cricket Umpires Association', logo: 'pdca/logo-ab12.webp',
  contact: { name: 'Jordan Mills', email: 'sec@example.test' }, bearers: [{ role: 'President', name: 'Monty Carlo' }, { role: '', name: 'x' }], joining: { open: true } };
const O = 'https://pdcua.squareump.com.au';

test('the public page is described as the association, at its own address', () => {
  const s = seoFor(O, '/', org, 'https://abc.supabase.co');
  assert.equal(s.title, org.name);
  assert.equal(s.url, O + '/');
  assert.match(s.description, /^Parramatta District Cricket Umpires Association\. Umpire in Parramatta District and nearby: become a member/);
  assert.ok(s.description.length <= 160);
  assert.equal(s.data['@type'], 'SportsOrganization');
  assert.equal(s.data.logo, 'https://abc.supabase.co/storage/v1/object/public/association-logos/pdca/logo-ab12.webp');
  assert.ok(!JSON.stringify(s).includes('sec@example.test'), 'the contact email is never in what is sent out: bots read it');
  assert.deepEqual(s.data.member.map(m => m.roleName), ['President'], 'rows without a role are left out');
});

test('joining has its own title and address; no logo leaves it out', () => {
  const s = seoFor(O, '/join', { name: 'Bay Umpires' });
  assert.equal(s.title, 'Become a member of Bay Umpires');
  assert.equal(s.url, O + '/join');
  assert.equal(s.data.logo, undefined);
});

test('only production addresses are open to search engines, with their own sitemap', () => {
  assert.match(robotsFor(O, true), /Allow: \/\n\nSitemap: https:\/\/pdcua\.squareump\.com\.au\/sitemap\.xml/);
  assert.equal(robotsFor('https://pdcua-staging.squareump.com.au', false), 'User-agent: *\nDisallow: /\n');
  assert.match(sitemapFor(O, org), /<loc>https:\/\/pdcua\.squareump\.com\.au\/join<\/loc>/);
  assert.doesNotMatch(sitemapFor(O, { ...org, joining: { open: false } }), /\/join/);
});
