// The admin activity log: who signed in or changed something, and roughly from where.
// Only a shortened IP and a country/city are kept, and rows are deleted after 90 days.
const db = require('../db');

const KEEP_DAYS = 90;
const SEEN_EVERY_MS = 5 * 60 * 1000;

const clean = (s, max = 80) => (s ? String(s).replace(/[\u0000-\u001f]/g, '').slice(0, max) || null : null);
const decode = (s) => { try { return decodeURIComponent(s || ''); } catch { return ''; } };

// Country and city come from Cloudflare. Through our Pages front door they are trusted only with the
// shared secret. Direct to Render, its Cloudflare edge sets the country. Never ask an outside service.
function location(req) {
  const secret = process.env.PROXY_SECRET;
  let country = null;
  let city = null;
  if (secret && req.get('x-proxy-secret') === secret) {
    country = req.get('x-client-country');
    city = decode(req.get('x-client-city'));
  } else if (!req.get('cf-worker')) { // a proxy's own country would be misleading
    country = req.get('cf-ipcountry');
  }
  country = /^[A-Z]{2}$/.test(country || '') && country !== 'XX' ? country : null;
  return { country, city: clean(city) };
}

// Enough to spot one network hammering the site, not enough to identify a household.
function shortIp(ip) {
  const s = String(ip || '').replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return s.replace(/\d+$/, '0');
  return s.includes(':') ? `${s.split(':').slice(0, 3).join(':')}::` : null;
}

async function log(req, action, { user = req.user, detail = null } = {}) {
  const { country, city } = location(req);
  try {
    await db.run('INSERT INTO activity (user_id, role, action, detail, country, city, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      user ? user.id : null, user ? user.role : null, action, clean(detail, 200), country, city, shortIp(req.ip));
  } catch (e) { console.warn('[activity]', e.message); } // logging must never break the request
}

// Remembers when and where a signed-in person was last here, at most every few minutes.
async function seen(req, user, force = false) {
  if (!force && user.last_seen && Date.now() - user.last_seen < SEEN_EVERY_MS) return;
  const { country, city } = location(req);
  await db.run('UPDATE users SET last_seen = ?, last_country = COALESCE(?, last_country), last_city = COALESCE(?, last_city) WHERE id = ?',
    Date.now(), country, city, user.id);
}

const id = (m) => `listing #${m[1]}`;
// [method, path, action, detail]. Anything that changes data and is worth an admin's attention.
const RULES = [
  ['POST', /^\/api\/auth\/register$/, 'registered'],
  ['POST', /^\/api\/auth\/login$/, 'signed in'],
  ['POST', /^\/api\/auth\/google$/, 'signed in', () => 'Google'],
  ['POST', /^\/api\/auth\/logout$/, 'signed out'],
  ['POST', /^\/api\/auth\/verify-email$/, 'verified email'],
  ['POST', /^\/api\/auth\/reset-password$/, 'reset password'],
  ['POST', /^\/api\/listings\/?$/, 'created listing', (_m, _req, res) => res.locals.detail],
  ['PUT', /^\/api\/listings\/(\d+)$/, 'edited listing', id],
  ['DELETE', /^\/api\/listings\/(\d+)$/, 'deleted listing', id],
  ['POST', /^\/api\/listings\/(\d+)\/submit$/, 'submitted for review', id],
  ['POST', /^\/api\/listings\/(\d+)\/pause$/, 'paused listing', id],
  ['POST', /^\/api\/listings\/(\d+)\/resume$/, 'resumed listing', id],
  ['POST', /^\/api\/listings\/(\d+)\/site-check$/, 'did on-site check', id],
  ['POST', /^\/api\/listings\/(\d+)\/report$/, 'reported listing', id],
  ['POST', /^\/api\/offers\/?$/, 'made offer'],
  ['POST', /^\/api\/offers\/(\d+)\/respond$/, 'answered offer', (m) => `offer #${m[1]}`],
  ['POST', /^\/api\/messages\/?$/, 'sent message'], // never the content
  ['POST', /^\/api\/admin\/listings\/(\d+)\/approve$/, 'approved listing', id],
  ['POST', /^\/api\/admin\/listings\/(\d+)\/reject$/, 'rejected listing', id],
  ['POST', /^\/api\/admin\/listings\/(\d+)\/level$/, 'set verification level', (m, _req, res) => `listing #${m[1]} · why: ${String(res.locals.reason || '').slice(0, 100)}`],
  ['POST', /^\/api\/admin\/users\/(\d+)\/suspend$/, 'suspended user', (m, _req, res) => `user #${m[1]} · why: ${String(res.locals.reason || '').slice(0, 100)}`],
  ['DELETE', /^\/api\/admin\/users\/(\d+)$/, 'removed user', (_m, _req, res) => res.locals.detail],
  ['POST', /^\/api\/admin\/reports\/(\d+)\/resolve$/, 'resolved report', (m, _req, res) => `report #${m[1]}${res.locals.reason ? ` · removed listing · why: ${res.locals.reason.slice(0, 100)}` : ''}`],
  ['POST', /^\/api\/admin\/flags\/(\d+)\/review$/, 'reviewed flagged message', (_m, _req, res) => res.locals.detail],
  ['PUT', /^\/api\/admin\/settings$/, 'changed setting', (_m, _req, res) => res.locals.detail],
  ['POST', /^\/api\/admin\/scam-rules$/, 'added scam phrase', (_m, _req, res) => res.locals.detail],
  ['PUT', /^\/api\/admin\/scam-rules\/(\d+)$/, 'edited scam phrase', (_m, _req, res) => res.locals.detail],
  ['DELETE', /^\/api\/admin\/scam-rules\/(\d+)$/, 'removed scam phrase', (_m, _req, res) => res.locals.detail],
  ['POST', /^\/api\/admin\/staff$/, 'invited staff', (_m, _req, res) => res.locals.detail],
  ['PUT', /^\/api\/admin\/staff\/(\d+)$/, 'changed staff role', (_m, _req, res) => res.locals.detail],
  ['DELETE', /^\/api\/admin\/staff\/(\d+)$/, 'removed staff', (_m, _req, res) => res.locals.detail],
];

function record(req, res, next) {
  const url = req.originalUrl.split('?')[0];
  const method = req.method;
  let match;
  const rule = RULES.find(([m, re]) => m === method && (match = url.match(re)));
  if (!rule) return next();
  const before = req.user;
  res.on('finish', () => {
    let [, , action, detail] = rule;
    // Sign-in routes have no req.user yet: they leave the account in res.locals.actor.
    const user = res.locals.actor || before;
    if (action === 'signed in' && [401, 403].includes(res.statusCode)) {
      log(req, 'failed sign-in', { user: null, detail: String((req.body && req.body.email) || '') });
      return;
    }
    if (res.statusCode >= 400) return;
    if (action === 'signed in' && !user) return; // Google still needs to know the role
    if (action === 'suspended user' && res.locals.suspended === false) action = 'reinstated user';
    log(req, action, { user, detail: detail ? detail(match, req, res) : null });
    if (res.locals.actor) seen(req, res.locals.actor, true).catch((e) => console.warn('[activity]', e.message));
  });
  next();
}

// Staff actions on accounts, settings and chats are the audit trail: kept a year, and nothing in the app deletes them earlier.
const AUDIT_ACTIONS = ['suspended user', 'reinstated user', 'removed user', 'set verification level', 'resolved report', 'rejected listing', 'approved listing',
  'changed setting', 'added scam phrase', 'edited scam phrase', 'removed scam phrase', 'invited staff', 'changed staff role', 'removed staff', 'viewed flagged messages', 'reviewed flagged message'];
const cut = (days) => new Date(Date.now() - days * 86400000).toISOString().replace('T', ' ').slice(0, 19);
async function prune() {
  await db.run(`DELETE FROM activity WHERE created_at < ? AND action NOT IN (${AUDIT_ACTIONS.map(() => '?').join(',')})`, cut(KEEP_DAYS), ...AUDIT_ACTIONS);
  await db.run('DELETE FROM activity WHERE created_at < ?', cut(365));
}
const sweep = () => db.ready.then(prune).catch((e) => console.warn('[activity]', e.message));
sweep();
setInterval(sweep, 86400000).unref();

module.exports = { record, log, seen, location, shortIp, prune };
