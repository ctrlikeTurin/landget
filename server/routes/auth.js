const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { issue, COOKIE, requireAuth } = require('../middleware/auth');
const v = require('../lib/validate');
const { checkEmail } = require('../lib/email');
const { configured, sendMail } = require('../lib/mail');
const { sendCode, confirmCode, secondsUntilResend } = require('../lib/verification');
const google = require('../lib/google');
const settings = require('../lib/settings');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 1000 : 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again in 15 minutes.' },
});

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role,
  ...(u.role === 'admin' ? { staff_role: u.staff_role === 'moderator' ? 'moderator' : 'super' } : {}),
  // Reported as verified when no mail provider is set up, because nobody could receive a code.
  email_verified: !!u.email_verified || (process.env.NODE_ENV !== 'test' && !configured()) });

const passwordProblem = (pw) => (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)
  ? 'Password must be at least 8 characters and include a letter and a number.' : null);

const codeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 1000 : 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many verification attempts. Try again in 15 minutes.' },
});

router.post('/register', loginLimiter, async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.status(201).json({ verification_sent: true }); // honeypot: only bots fill the hidden field
  const name = v.str(b.name, 'Name', { min: 2, max: 80, required: true });
  const email = await checkEmail(b.email);
  const phone = v.str(b.phone, 'Phone', { max: 30 }) || null;
  const role = v.oneOf(b.role, 'Role', ['lender', 'customer']); // admins are created only by the seed
  const password = String(b.password || '');
  if (passwordProblem(password)) return res.status(400).json({ error: passwordProblem(password) });
  if (await db.get('SELECT 1 FROM users WHERE email = ?', email)) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }
  if (!(await settings.get('signups_open'))) return res.status(503).json({ error: 'New sign-ups are paused for a short while. Please try again later.' });
  const hash = bcrypt.hashSync(password, 10);
  const id = await db.insert('INSERT INTO users (name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?)', name, email, phone, hash, role);
  const user = await db.get('SELECT * FROM users WHERE id = ?', id);
  issue(res, user);
  res.locals.actor = user;
  const sent = await sendCode(user);
  res.status(201).json({ user: publicUser(user), verification_sent: sent });
});

router.post('/login', loginLimiter, async (req, res) => {
  const email = v.email(req.body && req.body.email);
  const user = await db.get('SELECT * FROM users WHERE email = ?', email);
  // Compare even when the user is missing so response time doesn't reveal which emails exist.
  const ok = bcrypt.compareSync(String((req.body && req.body.password) || ''), user ? user.password_hash : '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
  if (!user || !ok) return res.status(401).json({ error: 'Email or password is incorrect.' });
  if (user.suspended) return res.status(403).json({ error: 'This account has been suspended. Contact support.' });
  issue(res, user);
  res.locals.actor = user;
  res.json({ user: publicUser(user) });
});

// "Continue with Google": signs in, or creates the account when the email is new.
router.post('/google', loginLimiter, async (req, res) => {
  const audience = google.clientId();
  if (!audience) return res.status(404).json({ error: 'Google sign-in is not set up.' });
  let g;
  try { g = await google.verify(String((req.body && req.body.credential) || ''), audience); } catch (e) {
    console.warn('[google] sign-in refused:', e.message);
    return res.status(401).json({ error: 'Google sign-in failed. Please try again.' });
  }
  let user = await db.get('SELECT * FROM users WHERE email = ?', g.email);
  if (user) {
    if (user.role === 'admin') return res.status(403).json({ error: 'Admins sign in with their password.' });
    if (user.suspended) return res.status(403).json({ error: 'This account has been suspended. Contact support.' });
    if (!user.email_verified) { await db.run('UPDATE users SET email_verified = 1 WHERE id = ?', user.id); user.email_verified = 1; }
  } else {
    const role = req.body && req.body.role;
    if (!['lender', 'customer'].includes(role)) return res.json({ needs_role: true });
    if (!(await settings.get('signups_open'))) return res.status(503).json({ error: 'New sign-ups are paused for a short while. Please try again later.' });
    const name = g.name.slice(0, 80).padEnd(2, ' ');
    const id = await db.insert('INSERT INTO users (name, email, phone, password_hash, role, email_verified) VALUES (?, ?, ?, ?, ?, 1)',
      name, g.email, null, bcrypt.hashSync(crypto.randomBytes(24).toString('base64url'), 10), role);
    user = await db.get('SELECT * FROM users WHERE id = ?', id);
  }
  issue(res, user);
  res.locals.actor = user;
  res.json({ user: publicUser(user) });
});

router.post('/verify-email', requireAuth, codeLimiter, async (req, res) => {
  if (!req.user.email_verified) {
    const error = await confirmCode(req.user.id, req.body.code);
    if (error) return res.status(400).json({ error });
  }
  res.json({ user: publicUser({ ...req.user, email_verified: 1 }) });
});

router.post('/resend-code', requireAuth, codeLimiter, async (req, res) => {
  if (req.user.email_verified) return res.status(400).json({ error: 'Your email is already verified.' });
  const wait = await secondsUntilResend(req.user.id);
  if (wait) return res.status(429).json({ error: `Please wait ${wait} seconds before asking for another code.` });
  if (!(await sendCode(req.user))) return res.status(502).json({ error: 'We could not send the email. Try again later.' });
  res.json({ ok: true });
});

// Lets someone who mistyped their address fix it before verifying.
router.post('/change-email', requireAuth, codeLimiter, async (req, res) => {
  if (req.user.email_verified) return res.status(400).json({ error: 'A verified email cannot be changed here.' });
  const row = await db.get('SELECT password_hash FROM users WHERE id = ?', req.user.id);
  if (!bcrypt.compareSync(String(req.body.password || ''), row.password_hash)) return res.status(400).json({ error: 'Password is incorrect.' });
  const email = await checkEmail(req.body.email);
  if (await db.get('SELECT 1 FROM users WHERE email = ? AND id != ?', email, req.user.id)) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }
  await db.run('UPDATE users SET email = ? WHERE id = ?', email, req.user.id);
  const user = { ...req.user, email };
  res.json({ user: publicUser(user), verification_sent: await sendCode(user) });
});

// Password reset: a single-use link, valid for an hour, stored only as a hash.
// The answer never says whether the address has an account.
const RESET_TTL_MS = 60 * 60 * 1000;
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');

router.post('/forgot-password', codeLimiter, async (req, res) => {
  if (req.body && req.body.website) return res.json({ ok: true }); // honeypot
  const email = v.email(req.body && req.body.email);
  const user = await db.get('SELECT id, email, suspended FROM users WHERE email = ?', email);
  if (user && !user.suspended) {
    const token = crypto.randomBytes(32).toString('hex');
    await db.run('UPDATE users SET reset_hash = ?, reset_expires = ? WHERE id = ?', sha(token), Date.now() + RESET_TTL_MS, user.id);
    const base = String(process.env.APP_URL || 'http://localhost:3000').split(',')[0].trim().replace(/\/$/, '');
    try {
      await sendMail(user.email, 'Reset your FarmAnswer password',
        `Use this link to choose a new password. It works once and expires in one hour:

${base}/reset/${token}

If you didn't ask for this, ignore this email and your password stays as it is.`, { cta: 'Choose a new password' });
    } catch (e) { console.warn('[mail] reset email failed:', e.message); }
  }
  res.json({ ok: true });
});

router.post('/reset-password', codeLimiter, async (req, res) => {
  const token = String((req.body && req.body.token) || '');
  const password = String((req.body && req.body.password) || '');
  if (passwordProblem(password)) return res.status(400).json({ error: passwordProblem(password) });
  const bad = { error: 'This reset link is invalid or has expired. Ask for a new one.' };
  if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).json(bad);
  // One statement: the link works once, and only before it expires.
  const done = await db.run('UPDATE users SET password_hash = ?, token_version = token_version + 1, reset_hash = NULL, reset_expires = NULL WHERE reset_hash = ? AND reset_expires > ?',
    bcrypt.hashSync(password, 10), sha(token), Date.now());
  if (!done.changes) return res.status(400).json(bad);
  res.json({ ok: true });
});

router.post('/logout', (_req, res) => {
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  res.json({ user: req.user ? publicUser(req.user) : null });
});

router.patch('/me', requireAuth, async (req, res) => {
  const name = v.str(req.body.name, 'Name', { min: 2, max: 80, required: true });
  const phone = v.str(req.body.phone, 'Phone', { max: 30 }) || null;
  await db.run('UPDATE users SET name = ?, phone = ? WHERE id = ?', name, phone, req.user.id);
  res.json({ user: publicUser({ ...req.user, name, phone }) });
});

module.exports = router;
