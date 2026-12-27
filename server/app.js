require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const { rateLimit } = require('express-rate-limit');
const { loadUser } = require('./middleware/auth');
const db = require('./db');
const storage = require('./lib/storage');

const app = express();
app.set('trust proxy', 1); // Render sits behind one proxy

// Don't serve requests until the schema and storage buckets exist.
const ready = Promise.all([db.ready, storage.ready]);
app.use((_req, _res, next) => { ready.then(() => next(), next); });

// The Cloudflare front door (cloudflare/pages/_worker.js) forwards the visitor's real IP in a header,
// signed with a shared secret. Without this every visitor behind it would share one rate-limit bucket.
// Ignored unless PROXY_SECRET is set and matches, so nobody can spoof their address.
app.use((req, _res, next) => {
  const secret = process.env.PROXY_SECRET;
  const ip = req.get('x-client-ip');
  if (secret && ip && req.get('x-proxy-secret') === secret) Object.defineProperty(req, 'ip', { value: ip, configurable: true });
  next();
});

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'", 'https://unpkg.com', 'https://accounts.google.com/gsi/client'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://unpkg.com', 'https://accounts.google.com/gsi/style'],
      'img-src': ["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org', 'https://server.arcgisonline.com', 'https://unpkg.com', ...(storage.publicOrigin ? [storage.publicOrigin] : [])],
      'connect-src': ["'self'", 'https://nominatim.openstreetmap.org', 'https://accounts.google.com/gsi/'],
      'frame-src': ["'self'", 'https://accounts.google.com/gsi/'],
    },
  },
  crossOriginEmbedderPolicy: false,
  // Google's sign-in window needs to talk back to this page.
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  // OpenStreetMap's tile servers reject requests without a Referer; send just our origin.
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));
// Browser features the site never uses are switched off; location stays for "near me" on our own pages only.
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=(), interest-cohort=()');
  next();
});
app.use(compression());
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: false, limit: '200kb' }));
app.use((req, _res, next) => { if (!req.body) req.body = {}; next(); }); // Express 5 leaves it undefined
app.use(cookieParser());
app.use(loadUser);
app.use(require('./lib/activity').record);

// Public addresses that proxy to this server (e.g. the Cloudflare Pages front door), from APP_URL.
const PUBLIC_ORIGINS = String(process.env.APP_URL || '').split(',').map((u) => {
  try { return new URL(u.trim()).origin; } catch { return null; }
}).filter(Boolean);

// Simple CSRF guard: state-changing API calls must come from our own origin.
// The cookie is SameSite=Lax too; this blocks cross-site form posts in older browsers.
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin && origin !== `${req.protocol}://${req.get('host')}` && !PUBLIC_ORIGINS.includes(origin)) {
    return res.status(403).json({ error: 'Cross-site request blocked.' });
  }
  next();
});

// Account and admin responses are private: never stored by browsers or shared caches.
app.use(['/api/auth', '/api/admin'], (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: process.env.NODE_ENV === 'test' ? 10000 : 300, standardHeaders: 'draft-7', legacyHeaders: false }));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/listings', require('./routes/listings').router);
app.use('/api/offers', require('./routes/offers'));
app.use('/api/messages', require('./routes/messages').router);
app.use('/api/requests', require('./routes/requests'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/chat', require('./routes/chat'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/files', require('./routes/files'));
app.get('/api/health', async (_req, res) => {
  await db.get('SELECT 1 AS ok');
  res.json({ ok: true, db: db.kind, storage: storage.kind, mail: require('./lib/mail').configured() ? 'configured' : 'off', ...require('./routes/chat').aiStatus() });
});
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// Local storage only: listing photos are public; uploads/private has no static route at all.
// With Supabase, photos are served from the public bucket's own URL.
if (storage.publicDir) app.use('/uploads', express.static(storage.publicDir, { maxAge: '7d', index: false }));
// index.html must always revalidate so new deploys show up; JS/CSS can be cached for an hour.
// Files linked with ?v=NN change their number whenever they change, so they can be kept for a year.
app.use((req, res, next) => {
  if (/^\/[\w.-]+\.(js|css)$/.test(req.path) && /^\d+$/.test(String(req.query.v || ''))) res.locals.longCache = true;
  next();
});
app.use(express.static(path.join(__dirname, '..', 'public'), {
  index: false, // "/" goes through servePage so it gets its canonical link and share tags
  setHeaders: (res, file) => res.set('Cache-Control', file.endsWith('.html') ? 'no-cache'
    : res.req && res.locals.longCache ? 'public, max-age=31536000, immutable'
    : /\/(media|icons)\/|logo\.svg$/.test(file.replace(/\\/g, '/')) ? 'public, max-age=604800' : 'public, max-age=3600'),
}));

// Real URLs for the single-page app, plus what search engines ask for.
const pages = require('./lib/pages');
app.get('/robots.txt', pages.robots);
app.get('/llms.txt', pages.llms(false));
app.get('/llms-full.txt', pages.llms(true));
app.get('/manifest.webmanifest', pages.manifest);
app.get('/.well-known/security.txt', pages.securityTxt);
app.get('/.well-known/assetlinks.json', pages.assetLinks);
app.get('/sw.js', (req, res) => res.set('Cache-Control', 'no-cache').type('application/javascript').sendFile(path.join(__dirname, '..', 'public', 'sw.js')));
app.get('/sitemap.xml', pages.sitemap);
app.get('/favicon.ico', (req, res) => res.redirect(301, '/icons/icon-192.png')); // browsers ask for it by name
app.get('/{*splat}', pages.servePage);

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500 && status !== 503) console.error(err); // 503 is the deliberate pause switches, not a fault
  // Parser and framework errors carry internals (positions, limits): say only what the visitor needs.
  const plain = err.type === 'entity.parse.failed' ? 'The request could not be read.' : err.type === 'entity.too.large' ? 'The request is too large.' : null;
  res.status(status).json({ error: plain || (status >= 500 ? 'Something went wrong. Please try again.' : err.message) });
});

module.exports = app;
