const jwt = require('jsonwebtoken');
const db = require('../db');
const { configured } = require('../lib/mail');

const COOKIE = 'll_token';
const secret = () => {
  const s = process.env.JWT_SECRET;
  if (!s || s === 'change-me') {
    if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET must be set in production');
    return 'dev-only-secret';
  }
  return s;
};

function issue(res, user) {
  const token = jwt.sign({ id: user.id, role: user.role, v: user.token_version || 0 }, secret(), { expiresIn: '7d' });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 3600 * 1000,
  });
}

// Attaches req.user when a valid cookie is present; never rejects.
async function loadUser(req, _res, next) {
  const token = req.cookies && req.cookies[COOKIE];
  if (token) {
    let id; let version = 0;
    try { ({ id, v: version = 0 } = jwt.verify(token, secret())); } catch { /* invalid or expired token: treat as anonymous */ }
    if (id) {
      try {
        const u = await db.get('SELECT id, name, email, phone, role, staff_role, suspended, email_verified, last_seen, token_version FROM users WHERE id = ?', id);
        if (u && !u.suspended && u.token_version === version) {
          req.user = u;
          await require('../lib/activity').seen(req, u);
        }
      } catch (e) { return next(e); }
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  next();
}

const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have access to this.' });
  next();
};

// Settings, scam rules and staff accounts are for super admins only. A moderator can review, but not reconfigure or remove.
const requireSuper = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  if (req.user.role !== 'admin' || req.user.staff_role === 'moderator') return res.status(403).json({ error: 'Only a super admin can do this.' });
  next();
};

// Sellers must prove their email before publishing anything. Admins are set up by the operator.
function requireVerifiedEmail(req, res, next) {
  // Without a mail provider nobody could ever receive a code, so don't lock sellers out. Tests use the in-memory outbox.
  if (process.env.NODE_ENV !== 'test' && !configured()) return next();
  if (req.user.role !== 'admin' && !req.user.email_verified) {
    return res.status(403).json({ error: 'Verify your email address first.', code: 'email_unverified' });
  }
  next();
}

module.exports = { COOKIE, issue, loadUser, requireAuth, requireRole, requireSuper, requireVerifiedEmail };
