const express = require('express');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const notify = require('../lib/notify');
const v = require('../lib/validate');
const { serializeFull, getListing, LEVELS } = require('./listings');
const storage = require('../lib/storage');
const { configured } = require('../lib/mail');

const router = express.Router();
router.use(requireRole('admin'));

router.get('/stats', async (_req, res) => {
  const c = async (sql) => (await db.get(sql)).n;
  res.json({
    pending: await c("SELECT COUNT(*) AS n FROM listings WHERE status = 'pending'"),
    verified: await c("SELECT COUNT(*) AS n FROM listings WHERE status = 'verified'"),
    users: await c('SELECT COUNT(*) AS n FROM users'),
    open_reports: await c("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
  });
});

const DAY = 86400000;
const stamp = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19); // matches created_at

// One row per day for the last 30 days, split into sellers and buyers, with empty days filled in.
async function daily(table, where = '1 = 1') {
  const days = Array.from({ length: 30 }, (_, i) => stamp(Date.now() - (29 - i) * DAY).slice(0, 10));
  const rows = await db.all(
    `SELECT substr(created_at, 1, 10) AS day, role, COUNT(*) AS n FROM ${table}
     WHERE ${where} AND created_at >= ? GROUP BY substr(created_at, 1, 10), role`, days[0]);
  const n = (day, role) => (rows.find((r) => r.day === day && r.role === role) || {}).n || 0;
  return days.map((day) => ({ day, sellers: n(day, 'lender'), buyers: n(day, 'customer') }));
}

const breakdown = (column) => db.all(
  `SELECT ${column} AS label, COUNT(*) AS count FROM listings GROUP BY ${column} ORDER BY COUNT(*) DESC`);

router.get('/overview', async (_req, res) => {
  const c = async (sql, ...p) => (await db.get(sql, ...p)).n;
  const users = (where, ...p) => c(`SELECT COUNT(*) AS n FROM users WHERE ${where}`, ...p);
  const all = (table) => c(`SELECT COUNT(*) AS n FROM ${table}`);
  // listing_types is a comma list ("lease,sale"), so each kind is counted separately.
  const byType = [];
  for (const label of ['lease', 'sale', 'partnership']) {
    byType.push({ label, count: await c('SELECT COUNT(*) AS n FROM listings WHERE listing_types LIKE ?', `%${label}%`) });
  }
  res.json({
    totals: {
      users: await all('users'),
      sellers: await users("role = 'lender'"),
      buyers: await users("role = 'customer'"),
      admins: await users("role = 'admin'"),
      verified_email: await users('email_verified = 1'),
      suspended: await users('suspended = 1'),
      active_now: await users('last_seen > ?', Date.now() - 15 * 60 * 1000),
      new_7d: await users('created_at >= ?', stamp(Date.now() - 7 * DAY)),
      listings: await all('listings'),
      live: await c("SELECT COUNT(*) AS n FROM listings WHERE status = 'verified'"),
      pending: await c("SELECT COUNT(*) AS n FROM listings WHERE status = 'pending'"),
      open_reports: await c("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
      views: await c('SELECT COALESCE(SUM(views), 0) AS n FROM listings'),
      saves: await all('saves'),
      threads: await all('threads'),
      offers: await all('offers'),
      messages: await all('messages'),
    },
    signups: await daily('users'),
    logins: await daily('activity', "action = 'signed in'"),
    listings_by_status: await breakdown('status'),
    listings_by_country: await breakdown('country'),
    listings_by_type: byType,
    login_locations: await db.all(
      `SELECT country, city, COUNT(*) AS count FROM activity
       WHERE action IN ('signed in', 'registered') AND created_at >= ?
       GROUP BY country, city ORDER BY COUNT(*) DESC LIMIT 20`, stamp(Date.now() - 30 * DAY)),
    system: { db: db.kind, storage: storage.kind, mail: configured() ? 'configured' : 'off', uptime_seconds: Math.round(process.uptime()) },
  });
});

router.get('/listings', async (req, res) => {
  const status = String(req.query.status || '');
  const q = `%${String(req.query.q || '').toLowerCase()}%`;
  res.json({
    results: await db.all(`
      SELECT l.id, l.title, l.status, l.country, l.region, l.town, l.price, l.currency, l.views, l.created_at,
        l.owner_id, u.name AS owner_name, u.email AS owner_email
      FROM listings l JOIN users u ON u.id = l.owner_id
      WHERE (? = '' OR l.status = ?) AND LOWER(l.title || ' ' || l.town || ' ' || l.region || ' ' || u.name || ' ' || u.email) LIKE ?
      ORDER BY l.created_at DESC LIMIT 500`, status, status, q),
  });
});

router.get('/activity', async (req, res) => {
  const action = String(req.query.action || '');
  const before = Number(req.query.before) || 2147483647;
  const rows = await db.all(`
    SELECT a.id, a.action, a.detail, a.user_id, u.name AS user_name, a.role, a.country, a.city, a.ip, a.created_at
    FROM activity a LEFT JOIN users u ON u.id = a.user_id
    WHERE (? = '' OR a.action = ?) AND a.id < ? ORDER BY a.id DESC LIMIT 101`, action, action, before);
  res.json({
    results: rows.slice(0, 100),
    more: rows.length > 100,
    actions: (await db.all('SELECT DISTINCT action FROM activity ORDER BY action')).map((r) => r.action),
  });
});

// Permanent removal of an account and everything it owns. Suspending is the reversible choice.
router.delete('/users/:id', async (req, res) => {
  const id = Number(req.params.id) || 0;
  const u = await db.get('SELECT id, email, role FROM users WHERE id = ?', id);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  if (u.role === 'admin') return res.status(400).json({ error: 'Administrator accounts cannot be removed here.' });
  if (String((req.body && req.body.confirm) || '').trim().toLowerCase() !== u.email.toLowerCase()) {
    return res.status(400).json({ error: "Type the account's email address to confirm." });
  }
  const mine = 'listing_id IN (SELECT id FROM listings WHERE owner_id = ?)';
  const photos = await db.all(`SELECT filename FROM photos WHERE ${mine}`, id);
  const sitePhotos = await db.all(`SELECT photo FROM site_checks WHERE user_id = ? OR ${mine}`, id, id);
  const docs = await db.all('SELECT deed_file, id_file FROM listings WHERE owner_id = ?', id);
  await db.run('DELETE FROM users WHERE id = ?', id); // listings, messages and offers cascade
  await Promise.all([
    ...photos.map((p) => storage.remove('public', p.filename)),
    ...sitePhotos.map((p) => storage.remove('private', p.photo)),
    ...docs.flatMap((d) => [storage.remove('private', d.deed_file), storage.remove('private', d.id_file)]),
  ]);
  res.locals.detail = `user #${id} (${u.role === 'lender' ? 'seller' : 'buyer'}), ${docs.length} listing(s)`;
  res.json({ ok: true, listings_removed: docs.length });
});

router.get('/queue', async (req, res) => {
  const rows = await db.all(`
    SELECT l.*, u.name AS owner_name, u.email AS owner_email
    FROM listings l JOIN users u ON u.id = l.owner_id
    WHERE l.status = 'pending' ORDER BY l.duplicate_deed DESC, l.updated_at`);
  const results = [];
  for (const r of rows) {
    results.push({
      ...(await serializeFull(r, req.user)),
      owner_name: r.owner_name, owner_email: r.owner_email,
      // Other listings using the same deed number, so the admin can compare.
      deed_conflicts: r.deed_number
        ? await db.all('SELECT id, title, status FROM listings WHERE deed_number = ? AND id != ?', r.deed_number, r.id)
        : [],
    });
  }
  res.json({ results });
});

router.post('/listings/:id/approve', async (req, res) => {
  const l = await getListing(req.params.id);
  if (!l) return res.status(404).json({ error: 'Listing not found.' });
  if (l.status !== 'pending') return res.status(400).json({ error: 'Only pending listings can be approved.' });
  if (l.deed_number && await db.get("SELECT 1 FROM listings WHERE deed_number = ? AND status IN ('verified','paused') AND id != ?", l.deed_number, l.id)) {
    return res.status(409).json({ error: 'Another verified listing already uses this title deed number. Reject one of them.' });
  }
  if (!(await db.get('SELECT 1 FROM users WHERE id = ? AND email_verified = 1', l.owner_id))) {
    return res.status(409).json({ error: "The seller hasn't verified their email yet." });
  }
  // Approval means the documents were checked: level 1. Higher levels are set separately.
  await db.run("UPDATE listings SET status = 'verified', reject_reason = NULL, verification_level = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?", l.id);
  await notify(l.owner_id, 'verification', 'Listing verified', `"${l.title}" is now live.`, `#/listing/${l.id}`);
  res.json({ ok: true });
});

// Raise (or lower) a verified listing's level. Each level needs its evidence recorded.
router.post('/listings/:id/level', async (req, res) => {
  const l = await getListing(req.params.id);
  if (!l) return res.status(404).json({ error: 'Listing not found.' });
  if (!['verified', 'paused'].includes(l.status)) return res.status(400).json({ error: 'Approve the listing before setting a higher level.' });
  const level = v.num(req.body.level, 'Level', { min: 1, max: 3, required: true });
  if (!Number.isInteger(level)) throw new v.ValidationError('Level must be 1, 2 or 3.');
  const ref = v.str(req.body.title_search_ref, 'Title search reference', { max: 200 }) || l.title_search_ref;
  const note = v.str(req.body.site_visit_note, 'Site visit note', { max: 1000 }) || l.site_visit_note;
  if (level >= 2 && !ref) throw new v.ValidationError('Enter the official title search reference (Ardhisasa / NLA / Irembo) to confirm level 2.');
  if (level >= 3 && !note) throw new v.ValidationError('Describe the site visit (who visited, when, what was checked) to confirm level 3.');
  await db.run('UPDATE listings SET verification_level = ?, title_search_ref = ?, site_visit_note = ? WHERE id = ?', level, ref || null, note || null, l.id);
  if (level > (l.verification_level || 0)) {
    await notify(l.owner_id, 'verification', `Verification upgraded: ${LEVELS[level]}`, `"${l.title}" now shows "${LEVELS[level]}".`, `#/listing/${l.id}`);
  }
  res.json({ ok: true, level, label: LEVELS[level] });
});

router.post('/listings/:id/reject', async (req, res) => {
  const l = await getListing(req.params.id);
  if (!l) return res.status(404).json({ error: 'Listing not found.' });
  const reason = v.str(req.body.reason, 'Reason', { min: 5, max: 500, required: true });
  await db.run("UPDATE listings SET status = 'rejected', reject_reason = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", reason, l.id);
  await notify(l.owner_id, 'verification', 'Listing rejected', `"${l.title}": ${reason}`, '#/dashboard');
  res.json({ ok: true });
});

router.get('/users', async (req, res) => {
  const q = `%${String(req.query.q || '').toLowerCase()}%`;
  const role = String(req.query.role || '');
  const rows = await db.all(`
    SELECT id, name, email, phone, role, suspended, email_verified, created_at, last_seen, last_country, last_city,
      (SELECT COUNT(*) FROM listings WHERE owner_id = users.id) AS listings
    FROM users WHERE (? = '' OR role = ?) AND LOWER(name || ' ' || email) LIKE ?
    ORDER BY created_at DESC LIMIT 500`, role, role, q);
  res.json({ results: rows });
});

router.post('/users/:id/suspend', async (req, res) => {
  const id = Number(req.params.id) || 0;
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot suspend yourself.' });
  const u = await db.get('SELECT * FROM users WHERE id = ?', id);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  const suspended = v.bool(req.body.suspended) ? 1 : 0;
  await db.tx(async (q) => {
    await q.run('UPDATE users SET suspended = ? WHERE id = ?', suspended, id);
    // A suspended owner's live listings come down too.
    if (suspended) await q.run("UPDATE listings SET status = 'paused' WHERE owner_id = ? AND status = 'verified'", id);
  });
  res.locals.suspended = !!suspended;
  res.json({ ok: true, suspended: !!suspended });
});

router.get('/reports', async (_req, res) => {
  res.json({
    results: await db.all(`
      SELECT r.*, l.title AS listing_title, l.status AS listing_status, l.owner_id, u.name AS reporter_name
      FROM reports r JOIN listings l ON l.id = r.listing_id JOIN users u ON u.id = r.reporter_id
      ORDER BY CASE WHEN r.status = 'open' THEN 0 ELSE 1 END, r.created_at DESC`),
  });
});

router.post('/reports/:id/resolve', async (req, res) => {
  const r = await db.get('SELECT * FROM reports WHERE id = ?', Number(req.params.id) || 0);
  if (!r) return res.status(404).json({ error: 'Report not found.' });
  await db.run("UPDATE reports SET status = 'resolved' WHERE id = ?", r.id);
  if (v.bool(req.body.takedown)) {
    await db.run("UPDATE listings SET status = 'rejected', reject_reason = ? WHERE id = ?", 'Removed after a fraud report.', r.listing_id);
    const l = await getListing(r.listing_id);
    await notify(l.owner_id, 'verification', 'Listing removed', `"${l.title}" was removed after a report. Contact support to appeal.`, '#/dashboard');
  }
  res.json({ ok: true });
});

module.exports = router;
