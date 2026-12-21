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
  /^\/(about|terms|privacy)$/,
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
  '/about': 'How FarmAnswer checks land listings: title deed and owner ID first, then an official title search, then a site visit. What the badges mean and what the site does not do.',
  '/terms': 'The terms of using FarmAnswer: accounts, listings, conduct, and why a verification badge is not a guarantee of title.',
  '/privacy': 'What FarmAnswer collects, why, who can see it, and which services receive request details.',
};

const TITLES = {
  '/about': 'How FarmAnswer works', '/terms': 'Terms of use', '/privacy': 'Privacy',
};

async function meta(req, p) {
  const base = origin(req);
  const m = { title: 'FarmAnswer: land to lease, buy or farm in Kenya and Rwanda', url: `${base}${p}`, image: `${base}/og.png`, robots: PRIVATE.test(p) ? 'noindex' : null };
  if (TITLES[p]) { m.title = `${TITLES[p]} · FarmAnswer`; m.description = DESCRIPTIONS[p]; m.heading = TITLES[p]; }
  const lm = p.match(/^\/listing\/(\d+)$/);
  if (lm) {
    const l = await db.get("SELECT * FROM listings WHERE id = ? AND status = 'verified'", Number(lm[1]));
    if (l) {
      const photo = await db.get('SELECT filename FROM photos WHERE listing_id = ? ORDER BY position, id LIMIT 1', l.id);
      const types = String(l.listing_types).split(',').join(' / ');
      const where = [l.town, l.region, l.country].filter(Boolean).join(', ');
      m.title = `${l.title} · FarmAnswer`;
      m.heading = l.title;
      m.listing = { where, types, l };
      m.description = clip(`${l.size} ${l.size_unit} of ${l.land_type} land in ${where}, offered for ${types}. ${l.description || ''}`, 200);
      if (photo) { const u = storage.publicUrl(photo.filename); m.image = /^https?:/.test(u) ? u : `${base}${u}`; }
    } else m.robots = 'noindex'; // unknown, paused or unverified listing
  }
  return m;
}

async function bodyHtml(p, m) {
  if (m.robots === 'noindex') return '';
  if (p === '/') {
    const rows = await db.all("SELECT id, title, town, region, country, size, size_unit, land_type, listing_types FROM listings WHERE status = 'verified' ORDER BY id DESC LIMIT 24");
    const items = rows.map((l) => `<li><a href="/listing/${l.id}">${esc(l.title)}</a>: ${esc(l.size)} ${esc(l.size_unit)} of ${esc(l.land_type)} land in ${esc([l.town, l.region, l.country].filter(Boolean).join(', '))}, for ${esc(String(l.listing_types).split(',').join(' / '))}</li>`).join('');
    return `<div class="seo"><h1>Find land to lease, buy or farm in partnership</h1><p>Farms, plots and grazing land in Kenya and Rwanda. Every listing is checked by hand: title deed and owner ID first, then an official title search, then a site visit. FarmAnswer takes no payments.</p>${items ? `<h2>Newest land</h2><ul>${items}</ul>` : ''}<p><a href="/about">How the checks work</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></p></div>`;
  }
  if (m.listing) {
    const { l, where, types } = m.listing;
    return `<div class="seo"><h1>${esc(l.title)}</h1><p>${esc(l.size)} ${esc(l.size_unit)} of ${esc(l.land_type)} land in ${esc(where)}, offered for ${esc(types)}.</p>${l.description ? `<p>${esc(clip(l.description, 1500))}</p>` : ''}<p><a href="/">More land on FarmAnswer</a></p></div>`;
  }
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
    const rows = await db.all("SELECT id, updated_at FROM listings WHERE status = 'verified' ORDER BY id");
    const urls = ['/', '/about', '/terms', '/privacy'].map((u) => `<url><loc>${esc(base + u)}</loc></url>`)
      .concat(rows.map((r) => `<url><loc>${esc(`${base}/listing/${r.id}`)}</loc>${r.updated_at ? `<lastmod>${esc(String(r.updated_at).slice(0, 10))}</lastmod>` : ''}</url>`));
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
  } catch (e) { next(e); }
}

const robots = (req, res) => res.type('text/plain').send(
  `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /login\nDisallow: /register\nDisallow: /dashboard\nDisallow: /inbox\nDisallow: /admin\n\nSitemap: ${origin(req)}/sitemap.xml\n`,
);

module.exports = { servePage, sitemap, robots, KNOWN };
