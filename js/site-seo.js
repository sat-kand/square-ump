// What search engines and link previews are told about an association's own address (functions/_middleware.js puts it
// into the page that is sent out). Plain functions with no browser or Cloudflare parts, so they are tested on their own.
const LOGO_BUCKET = 'association-logos';                       // as js/org-logo.js

const BANNER = 'https://www.squareump.com.au/img/brand/banner-light-1200.jpg';
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '\u2026' : s);
// "Parramatta District" from "Parramatta District Cricket Umpires Association" (as the page's own heading does).
const placeOf = name => String(name || '').split(/\s+/).filter(w => !/^the$/i.test(w)).slice(0, 2).join(' ');
const logoOf = (org, base) => (base && /^[a-z0-9][a-z0-9-]*\/[\w-]+\.(webp|png)$/.test(String(org.logo || '')) ? `${base}/storage/v1/object/public/${LOGO_BUCKET}/${org.logo}` : '');

/** Title, description, address, preview picture and schema.org details for the public page (/) or joining (/join). */
export function seoFor(origin, path, org, base = '') {
  const name = String(org.name || '').trim();
  const join = path === '/join';
  const title = join ? `Become a member of ${name}` : name;
  const description = clip(join
    ? `Become a member of ${name} and umpire in ${placeOf(name)} and nearby.`
    : `${name}. Umpire in ${placeOf(name)} and nearby: become a member, find umpiring courses and contact the association.`, 160);
  const url = origin + (join ? '/join' : '/');
  const logo = logoOf(org, base);
  const people = (Array.isArray(org.bearers) ? org.bearers : []).filter(b => b && b.role && b.name);
  const contact = (org.contact && org.contact.email) || '';
  const data = { '@context': 'https://schema.org', '@type': 'SportsOrganization', name, url: origin + '/', sport: 'Cricket', description,
    ...(logo ? { logo } : {}),
    ...(contact ? { email: contact, contactPoint: { '@type': 'ContactPoint', contactType: 'enquiries', email: contact, ...(org.contact.name ? { name: org.contact.name } : {}) } } : {}),
    ...(people.length ? { member: people.map(b => ({ '@type': 'OrganizationRole', roleName: b.role, member: { '@type': 'Person', name: b.name } })) } : {}) };
  return { title, description, url, image: BANNER, imageSize: [1200, 375], data };
}

/** robots.txt for an association's address: listed in production, kept out of search everywhere else. */
export const robotsFor = (origin, live) => live ? `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n';

/** The address's own pages: the public page, and joining while it is open. */
export function sitemapFor(origin, org) {
  const pages = ['/', ...(org.joining && org.joining.open === false ? [] : ['/join'])];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map(p => `  <url><loc>${origin}${p}</loc></url>`).join('\n')}\n</urlset>\n`;
}
