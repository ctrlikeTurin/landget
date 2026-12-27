// Serves the single-page app for real URLs (/listing/21, /about, ...) and fills in the tags that
// search engines and link previews read without running any JavaScript: title, description,
// canonical link, Open Graph. Also sitemap.xml and robots.txt.
const fs = require('fs');
const path = require('path');
const db = require('../db');
const storage = require('./storage');

const INDEX = path.join(__dirname, '..', '..', 'public', 'index.html');
let template = null;
const html = () => (template ??= fs.readFileSync(INDEX, 'utf8'));

// Paths the client router knows. Anything else is a 404 (the app still renders its not-found page).
const KNOWN = [
  /^\/$/, /^\/listing\/\d+$/, /^\/login$/, /^\/register$/, /^\/forgot$/, /^\/reset\/[a-f0-9]{64}$/, /^\/verify$/,
  /^\/dashboard$/, /^\/new$/, /^\/edit\/\d+$/, /^\/inbox(\/\d+)?$/, /^\/saved$/, /^\/notifications$/, /^\/admin$/,
  /^\/(about|terms|privacy|contact|credits)$/,
];
// Pages with nothing for a search engine: keep them out of the index.
const PRIVATE = /^\/(login|register|forgot|reset|verify|dashboard|new|edit|inbox|saved|notifications|admin)(\/|$)/;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

// The public address of the site: APP_URL if set (it may list several), else this request's host.
const origin = (req) => {
  const first = String(process.env.APP_URL || '').split(',')[0].trim();
  try { return new URL(first).origin; } catch { return `${req.protocol}://${req.get('host')}`; }
};

const DESCRIPTIONS = {
  '/credits': 'Who took the example photographs on FarmAnswer and the licence each one is shared under.',
  '/about': 'How FarmAnswer checks land listings: title deed and owner ID first, then an official title search, then a site visit. What the badges mean and what the site does not do.',
  '/terms': 'The terms of using FarmAnswer: accounts, listings, conduct, and why a verification badge is not a guarantee of title.',
  '/privacy': 'What FarmAnswer collects, why, who can see it, and which services receive request details.',
  '/contact': 'How to contact FarmAnswer, report a listing and stay safe when dealing with landowners.',
};

const contactEmail = () => process.env.CONTACT_EMAIL || process.env.MAIL_FROM || '';
const ldTag = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;

function siteLd(base) {
  return [
    { '@context': 'https://schema.org', '@type': 'Organization', name: 'FarmAnswer', url: base, logo: `${base}/logo.svg?v=2`,
      description: 'A marketplace for land to lease, buy or farm in partnership in Kenya.', areaServed: ['Kenya'] },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'FarmAnswer', url: base, inLanguage: ['en', 'sw'] },
  ];
}

function listingLd(l, m) {
  const o = { '@context': 'https://schema.org', '@type': 'Product', name: l.title, description: m.description, url: m.url, category: 'Land' };
  if (m.image) o.image = m.image;
  // Demo listings are not real offers, so they carry no price.
  if (!l.is_example && l.price != null && l.currency) {
    o.offers = { '@type': 'Offer', price: String(l.price), priceCurrency: l.currency, availability: 'https://schema.org/InStock', url: m.url };
  }
  return o;
}

const TITLES = {
  '/about': 'How FarmAnswer works', '/terms': 'Terms of use', '/privacy': 'Privacy', '/contact': 'Contact', '/credits': 'Photo credits',
};

async function meta(req, p) {
  const base = origin(req);
  const m = { title: 'FarmAnswer: land to lease, buy or farm in Kenya', url: `${base}${p}`, image: `${base}/og.png`, robots: PRIVATE.test(p) ? 'noindex' : null };
  if (p === '/') m.jsonld = siteLd(base);
  if (TITLES[p]) { m.title = `${TITLES[p]} · FarmAnswer`; m.description = DESCRIPTIONS[p]; m.heading = TITLES[p]; }
  const lm = p.match(/^\/listing\/(\d+)$/);
  if (lm) {
    const l = await db.get("SELECT * FROM listings WHERE id = ? AND status = 'verified' AND country = 'Kenya'", Number(lm[1]));
    if (l) {
      const photo = await db.get('SELECT filename FROM photos WHERE listing_id = ? ORDER BY position, id LIMIT 1', l.id);
      const types = String(l.listing_types).split(',').join(' / ');
      const where = [l.town, l.region, l.country].filter(Boolean).join(', ');
      m.title = `${l.title} · FarmAnswer`;
      m.heading = l.title;
      m.listing = { where, types, l, photo: null };
      m.description = clip(`${l.size} ${l.size_unit} of ${l.land_type} land in ${where}, offered for ${types}. ${l.description || ''}`, 200);
      if (photo) { const u = storage.publicUrl(photo.filename); m.image = /^https?:/.test(u) ? u : `${base}${u}`; }
      m.listing.photo = m.image;
      m.jsonld = listingLd(l, m);
      if (l.is_example) m.robots = 'noindex'; // labelled example listings stay visible to visitors but out of search results
    } else m.robots = 'noindex'; // unknown, paused or unverified listing
  }
  return m;
}

async function bodyHtml(p, m) {
  if (m.robots === 'noindex') return '';
  if (p === '/') {
    const rows = await db.all("SELECT id, title, town, region, country, size, size_unit, land_type, listing_types FROM listings WHERE status = 'verified' AND country = 'Kenya' AND is_example = 0 ORDER BY id DESC LIMIT 24");
    const items = rows.map((l) => `<li><a href="/listing/${l.id}">${esc(l.title)}</a>: ${esc(l.size)} ${esc(l.size_unit)} of ${esc(l.land_type)} land in ${esc([l.town, l.region, l.country].filter(Boolean).join(', '))}, for ${esc(String(l.listing_types).split(',').join(' / '))}</li>`).join('');
    return `<div class="seo"><h1>Find land to lease, buy or farm in partnership</h1><p>Farms, plots and grazing land in Kenya. Every listing is checked by hand: title deed and owner ID first, then an official title search, then a site visit. FarmAnswer takes no payments.</p>${items ? `<h2>Newest land</h2><ul>${items}</ul>` : ''}<p><a href="/about">How the checks work</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></p></div>`;
  }
  if (m.listing) {
    const { l, where, types, photo } = m.listing;
    const fig = photo ? `<figure class="fig"><img src="${esc(photo)}" alt="Photo of ${esc(l.title)}" width="640" height="480"><figcaption>${esc(`${l.size} ${l.size_unit} of ${l.land_type} land in ${l.town || l.region || l.country}`)}</figcaption></figure>` : '';
    return `<div class="seo"><h1>${esc(l.title)}</h1>${fig}<p>${esc(l.size)} ${esc(l.size_unit)} of ${esc(l.land_type)} land in ${esc(where)}, offered for ${esc(types)}.</p>${l.description ? `<p>${esc(clip(l.description, 1500))}</p>` : ''}<p><a href="/">More land on FarmAnswer</a></p></div>`;
  }
  if (p === '/contact') { const e = contactEmail(); return `<div class="seo"><h1>Contact</h1><p>${esc(m.description)}</p>${e ? `<p>Email: <a href="mailto:${esc(e)}">${esc(e)}</a></p>` : ''}</div>`; }
  if (m.heading) return `<div class="seo"><h1>${esc(m.heading)}</h1><p>${esc(m.description)}</p></div>`;
  return '';
}

function inject(page, m, body = '') {
  if (body) page = page.replace('<p class="boot">Loading listings…</p>', () => body);
  let out = page;
  out = out.replace(/<title>[^<]*<\/title>/, `<title>${esc(m.title)}</title>`);
  out = out.replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(m.title.replace(/ · FarmAnswer$/, ''))}">`);
  if (m.description) {
    out = out.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(m.description)}">`);
    out = out.replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(m.description)}">`);
  }
  const extra = [`<link rel="canonical" href="${esc(m.url)}">`, `<meta property="og:url" content="${esc(m.url)}">`];
  if (m.image) extra.push(`<meta property="og:image" content="${esc(m.image)}">`, '<meta name="twitter:card" content="summary_large_image">');
  if (m.robots) extra.push(`<meta name="robots" content="${m.robots}">`);
  if (m.jsonld) for (const o of [].concat(m.jsonld)) extra.push(ldTag(o));
  return out.replace('</head>', `  ${extra.join('\n  ')}\n</head>`);
}

async function servePage(req, res, next) {
  try {
    const p = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
    const known = KNOWN.some((re) => re.test(p));
    res.status(known ? 200 : 404).type('html').set('Cache-Control', 'no-cache');
    const m = known ? await meta(req, p) : null;
    res.send(known ? inject(html(), m, await bodyHtml(p, m)) : inject(html(), { title: 'Page not found · FarmAnswer', url: `${origin(req)}${p}`, robots: 'noindex' }));
  } catch (e) { next(e); }
}

async function sitemap(req, res, next) {
  try {
    const base = origin(req);
    const rows = await db.all("SELECT id, updated_at FROM listings WHERE status = 'verified' AND country = 'Kenya' AND is_example = 0 ORDER BY id");
    const urls = ['/', '/about', '/terms', '/privacy', '/contact'].map((u) => `<url><loc>${esc(base + u)}</loc></url>`)
      .concat(rows.map((r) => `<url><loc>${esc(`${base}/listing/${r.id}`)}</loc>${r.updated_at ? `<lastmod>${esc(String(r.updated_at).slice(0, 10))}</lastmod>` : ''}</url>`));
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
  } catch (e) { next(e); }
}

const robots = (req, res) => res.type('text/plain').send(
  `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /login\nDisallow: /register\nDisallow: /dashboard\nDisallow: /inbox\nDisallow: /admin\n\nSitemap: ${origin(req)}/sitemap.xml\n`,
);

// ---- files for language models, apps and security researchers ----
const LEVEL = ['not yet checked', 'documents checked', 'title search confirmed', 'site visit confirmed'];
const priceLine = (l) => (l.price != null && l.currency ? `${l.currency} ${Number(l.price).toLocaleString('en-US')}${l.price_unit ? ` / ${String(l.price_unit).replace(/_/g, ' ')}` : ''}` : 'price on request');
const SUMMARY = 'FarmAnswer is a marketplace for land in Kenya. Owners list land to lease, sell or farm in partnership; visitors search by map and filters, message owners, send requests and make offers. Listings are checked by hand: title deed and owner ID first, then an official title search, then a site visit. FarmAnswer takes no payments and does not guarantee titles.';

async function llmsText(req, full) {
  const base = origin(req);
  const rows = await db.all("SELECT * FROM listings WHERE status = 'verified' AND country = 'Kenya' ORDER BY id DESC LIMIT ?", full ? 100 : 50);
  const line = (l) => {
    const where = [l.town, l.region, l.country].filter(Boolean).join(', ');
    const head = `- [${l.title}](${base}/listing/${l.id}): ${l.size} ${l.size_unit} of ${l.land_type} land in ${where}, for ${String(l.listing_types).split(',').join(' / ')}, ${priceLine(l)}${l.is_example ? ' (example listing, not a real offer)' : `, ${LEVEL[l.verification_level || 0]}`}`;
    return full ? `${head}\n  ${clip(l.description, 600)}` : head;
  };
  const contact = contactEmail();
  return [
    '# FarmAnswer', '', `> ${SUMMARY}`, '',
    full ? `## How listings are checked\n\nLevel 1: the title deed and the owner's ID were checked. Level 2: an official title search (Ardhisasa or the county land registry in Kenya) was confirmed. Level 3: a person visited the site. An owner can also photograph the land on site; the phone's GPS position must be within 300 metres of the map pin. Badges describe checks made on a date; they are not a guarantee of title, boundaries, size or condition. Owner phone numbers and emails are shown only to logged-in users.\n` : null,
    '## Pages', '',
    `- [How FarmAnswer works](${base}/about): what the checks mean and what the site does not do`,
    `- [Terms of use](${base}/terms)`, `- [Privacy](${base}/privacy): what is collected and who sees it`,
    `- [Contact](${base}/contact)${contact ? `: ${contact}` : ''}`, '',
    `## Land listings (${rows.length} newest verified)`, '', ...(rows.length ? rows.map(line) : ['- None published yet.']), '',
    '## Optional', '', `- [Sitemap](${base}/sitemap.xml)`, full ? `- [Short version](${base}/llms.txt)` : `- [Full version with descriptions](${base}/llms-full.txt)`, '',
  ].filter((x) => x !== null).join('\n') + '\n';
}
const llms = (full) => async (req, res, next) => {
  try { res.type('text/plain; charset=utf-8').set('Cache-Control', 'public, max-age=3600').send(await llmsText(req, full)); } catch (e) { next(e); }
};

const manifest = (req, res) => res.type('application/manifest+json').set('Cache-Control', 'public, max-age=86400').send(JSON.stringify({
  name: 'FarmAnswer', short_name: 'FarmAnswer', description: 'Land to lease, buy or farm in partnership in Kenya.',
  start_url: '/', scope: '/', display: 'standalone', background_color: '#f5faf6', theme_color: '#1d7a37',
  id: '/', lang: 'en', orientation: 'portrait-primary', categories: ['business', 'lifestyle'],
  icons: [
    { src: '/icons/icon-192.png?v=2', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/maskable-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    { src: '/logo.svg?v=2', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
  ],
  shortcuts: [{ name: 'Add a listing', url: '/new' }, { name: 'My requests', url: '/requests' }],
}));

// Proves to Android that the Play Store app and this site belong together (Trusted Web Activity).
// Needs ANDROID_SHA256 (the signing certificate fingerprint(s) from Play Console, comma separated).
const assetLinks = (req, res) => {
  const prints = (process.env.ANDROID_SHA256 || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!prints.length) return res.status(404).type('text/plain').send('Not found\n');
  res.set('Cache-Control', 'public, max-age=3600').json([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: process.env.ANDROID_PACKAGE || 'com.farmanswer.app', sha256_cert_fingerprints: prints } }]);
};

// RFC 9116. Only published when there is a contact address to put in it.
const securityTxt = (req, res) => {
  const e = contactEmail();
  if (!e) return res.status(404).type('text/plain').send('Not found\n');
  const expires = new Date(Date.now() + 330 * 86400000).toISOString();
  res.type('text/plain; charset=utf-8').send(`Contact: mailto:${e}\nExpires: ${expires}\nPreferred-Languages: en\nCanonical: ${origin(req)}/.well-known/security.txt\n`);
};

module.exports = { servePage, sitemap, robots, KNOWN, llms, manifest, securityTxt, assetLinks };
