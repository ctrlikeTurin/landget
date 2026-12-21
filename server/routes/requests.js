const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const notify = require('../lib/notify');
const v = require('../lib/validate');
const { resolveThread, post } = require('./messages');
const { sendMail } = require('../lib/mail');
const settings = require('../lib/settings');
const scam = require('../lib/scam');

const router = express.Router();
router.use(requireAuth);
router.post('/', require('../lib/limits').chatWrites);

const KINDS = ['lease', 'sale', 'partnership'];
const STATUSES = ['new', 'replied', 'accepted', 'declined', 'closed'];
const KIND_LABEL = { lease: 'lease', sale: 'buy', partnership: 'partner on' };

const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();

// Email alert to the seller. Runs in the background: a slow or failing mail server never blocks or fails the request.
async function emailSeller(sellerId, r) {
  try {
    const seller = await db.get('SELECT name, email, email_verified, suspended FROM users WHERE id = ?', sellerId);
    if (!seller || !seller.email_verified || seller.suspended) return;
    const base = String(process.env.APP_URL || 'http://localhost:3000').split(',')[0].trim().replace(/\/$/, '');
    const facts = [r.size ? `${r.size} acres` : '', r.budget ? `Budget ${r.currency} ${Number(r.budget).toLocaleString('en-US')}` : '', r.start ? `From ${r.start}` : ''].filter(Boolean);
    const text = `Hello ${oneLine(seller.name)},

${oneLine(r.buyer)} sent a request to ${KIND_LABEL[r.kind]} "${oneLine(r.title)}".
${facts.length ? `\n${facts.join(' · ')}\n` : ''}
"${String(r.message).slice(0, 400)}"

Reply, accept or decline here:
${base}/requests

You get this email because your land is listed on FarmAnswer.`;
    await sendMail(seller.email, `New request on ${oneLine(r.title).slice(0, 80)}`, text, { cta: 'View the request' });
  } catch (e) { console.warn('[mail] request alert failed:', e.message); }
}

// Customer sends a structured request. It also opens (or reuses) the conversation, so replies happen in the inbox.
router.post('/', async (req, res) => {
  const kind = v.oneOf(req.body.kind, 'Request type', KINDS);
  const size = v.num(req.body.size_acres, 'Size', { min: 0.01, max: 1e6 });
  const budget = v.num(req.body.budget, 'Budget', { min: 1 });
  const start = v.str(req.body.start_date, 'Start date', { max: 20 }) || null;
  const message = v.str(req.body.message, 'Message', { min: 5, max: 1500, required: true });

  const hit = await scam.scan(message);
  if (hit.block) return res.status(400).json({ error: scam.BLOCKED });
  const t = await resolveThread(req); // customers only; 404 for missing listings, 400 for your own
  const l = await db.get('SELECT title, currency, listing_types FROM listings WHERE id = ?', t.listing_id);
  if (!l.listing_types.split(',').includes(kind)) return res.status(400).json({ error: `This listing is not offered for ${kind}.` });
  const cap = await settings.get('max_requests_per_day');
  const recent = await db.all('SELECT created_at FROM requests WHERE customer_id = ? ORDER BY id DESC LIMIT ?', req.user.id, cap);
  const dayAgo = Date.now() - 24 * 3600 * 1000;
  const when = (x) => (x instanceof Date ? x.getTime() : new Date(`${String(x).replace(' ', 'T')}Z`).getTime());
  if (recent.length >= cap && when(recent[recent.length - 1].created_at) > dayAgo) {
    return res.status(429).json({ error: `You can send up to ${cap} requests a day. Try again tomorrow.` });
  }
  if (await db.get("SELECT 1 FROM requests WHERE thread_id = ? AND customer_id = ? AND status IN ('new','replied')", t.id, req.user.id)) {
    return res.status(409).json({ error: 'You already have an open request on this listing. Wait for the owner to answer it.' });
  }

  const bits = [`Request to ${KIND_LABEL[kind]} this land`];
  if (size) bits.push(`${size} acres`);
  if (budget) bits.push(`budget ${l.currency} ${Number(budget).toLocaleString('en-US')}`);
  if (start) bits.push(`from ${start}`);

  const id = await db.tx(async (q) => {
    const rid = await q.insert(
      'INSERT INTO requests (listing_id, thread_id, customer_id, lender_id, kind, size_acres, budget, start_date, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      t.listing_id, t.id, req.user.id, t.lender_id, kind, size, budget, start, message,
    );
    await post(q, t, req.user, `${bits.join(' · ')}\n${message}`);
    return rid;
  });
  if (hit.hits.length) await scam.record(t.id, req.user.id, hit.hits, message);
  await notify(t.lender_id, 'request', `New request on ${l.title}`, `${req.user.name} wants to ${KIND_LABEL[kind]} it`, '#/requests');
  emailSeller(t.lender_id, { buyer: req.user.name, title: l.title, kind, size, budget, start, message, currency: l.currency });
  res.status(201).json({ id, thread_id: t.id });
});

// Sellers see requests on their land; customers see the ones they sent.
router.get('/', async (req, res) => {
  const seller = req.user.role === 'lender';
  if (!seller && req.user.role !== 'customer') return res.status(403).json({ error: 'Requests are for sellers and customers.' });
  const rows = await db.all(`
    SELECT r.*, l.title AS listing_title, l.currency, cu.name AS customer_name, le.name AS lender_name
    FROM requests r JOIN listings l ON l.id = r.listing_id
    JOIN users cu ON cu.id = r.customer_id JOIN users le ON le.id = r.lender_id
    WHERE ${seller ? 'r.lender_id' : 'r.customer_id'} = ? ORDER BY r.created_at DESC, r.id DESC`, req.user.id);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]));
  res.json({ results: rows, counts, role: req.user.role });
});

// Seller: accept, decline or close. Customer: withdraw (close). Both sides get told in the conversation.
router.post('/:id/status', async (req, res) => {
  const r = await db.get('SELECT * FROM requests WHERE id = ?', Number(req.params.id) || 0);
  const seller = r && r.lender_id === req.user.id;
  const buyer = r && r.customer_id === req.user.id;
  if (!seller && !buyer) return res.status(404).json({ error: 'Request not found.' });
  const status = v.oneOf(req.body.status, 'Status', seller ? ['accepted', 'declined', 'closed'] : ['closed']);
  if (r.status === 'closed') return res.status(400).json({ error: 'This request is closed.' });
  if (r.status === status) return res.status(400).json({ error: `This request is already ${status}.` });

  const l = await db.get('SELECT title FROM listings WHERE id = ?', r.listing_id);
  const t = await db.get('SELECT * FROM threads WHERE id = ?', r.thread_id);
  const words = { accepted: 'Accepted your request', declined: 'Declined your request', closed: seller ? 'Closed this request' : 'Withdrew the request' };
  await db.tx(async (q) => {
    await q.run('UPDATE requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', status, r.id);
    await post(q, t, req.user, `${words[status]}.`);
  });
  await notify(seller ? r.customer_id : r.lender_id, 'request', `Request ${status}`, `${req.user.name}: ${words[status].toLowerCase()} on ${l.title}`, seller ? `#/inbox/${t.id}` : '#/requests');
  res.json({ ok: true, status });
});

module.exports = router;
