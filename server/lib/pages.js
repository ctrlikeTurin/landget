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

const TITLES = {
  '/about': 'How FarmAnswer works', '/terms': 'Terms of use', '/privacy': 'Privacy',
};

async function meta(req, p) {
  const base = origin(req);
  const m = { title: 'FarmAnswer: land to lease, buy or farm in Kenya and Rwanda', url: `${base}${p}`, image: `${base}/og.png`, robots: PRIVATE.test(p) ? 'noindex' : null };
  if (TITLES[p]) m.title = `${TITLES[p]} · FarmAnswer`;
  const lm = p.match(/^\/listing\/(\d+)$/);
  if (lm) {
    const l = await db.get("SELECT * FROM listings WHERE id = ? AND status = 'verified'", Number(lm[1]));
    if (l) {
      const photo = await db.get('SELECT filename FROM photos WHERE listing_id = ? ORDER BY position, id LIMIT 1', l.id);
      const types = String(l.listing_types).split(',').join(' / ');
      const where = [l.town, l.region, l.country].filter(Boolean).join(', ');
      m.title = `${l.title} · FarmAnswer`;
      m.description = clip(`${l.size} ${l.size_unit} of ${l.land_type} land in ${where}, offered for ${types}. ${l.description || ''}`, 200);
      if (photo) { const u = storage.publicUrl(photo.filename); m.image = /^https?:/.test(u) ? u : `${base}${u}`; }
    } else m.robots = 'noindex'; // unknown, paused or unverified listing
  }
  return m;
}

function inject(page, m) {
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
    res.send(known ? inject(html(), await meta(req, p)) : inject(html(), { title: 'Page not found · FarmAnswer', url: `${origin(req)}${p}`, robots: 'noindex' }));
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
