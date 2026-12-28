import { htmlElements } from './site-markup.mjs';

// The run site's /sitemap.xml: the public pages of one `rer build --site`, at
// the domain its deploy declaration names. It is written into the built site
// alone, never into public/ or the app's build, so an installation has none.
const hidden = elements => elements.some(({ tag, attributes }) => tag === 'meta' && ['robots', 'googlebot'].includes((attributes.get('name') ?? '').toLowerCase())
 && /(?:^|[\s,])(?:noindex|none)(?:$|[\s,])/i.test(attributes.get('content') ?? ''));
const canonical = elements => elements.find(({ tag, attributes }) => tag === 'link' && (attributes.get('rel') ?? '').toLowerCase().split(/\s+/).includes('canonical'))?.attributes.get('href');
const comparable = address => address.replace(/\/$/, '');

/** The sitemap's text, or null when no page belongs in it. */
export function siteMap(origin, pages) {
 const addresses = [];
 for (const { path, html } of pages) {
  if (path === '/404' || path.endsWith('.xml')) continue;
  const address = new URL(path, origin).href, elements = htmlElements(html), named = canonical(elements);
  // A page that names another address (a moved docs page, another site's copy) is not the one to list.
  if (hidden(elements) || (named && (!URL.canParse(named, address) || comparable(new URL(named, address).href) !== comparable(address)))) continue;
  addresses.push(address);
 }
 if (!addresses.length) return null;
 // Page paths and domains hold no character XML needs escaped.
 return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...addresses.map(address => `  <url><loc>${address}</loc></url>`), '</urlset>', ''].join('\n');
}
