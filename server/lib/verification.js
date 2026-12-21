// Six-digit email codes: hashed at rest, short-lived, and limited to a few guesses.
const crypto = require('crypto');
const db = require('../db');
const { sendMail } = require('./mail');

const TTL_MS = 15 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

const hash = (userId, code) => crypto.createHash('sha256').update(`${userId}:${code}`).digest('hex');

// Returns whether the message went out; a mail failure never undoes the account.
async function sendCode(user) {
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  await db.run('UPDATE users SET verify_code_hash = ?, verify_expires = ?, verify_sent = ?, verify_attempts = 0 WHERE id = ?',
    hash(user.id, code), Date.now() + TTL_MS, Date.now(), user.id);
  try {
    await sendMail(user.email, 'Your FarmAnswer verification code',
      `Your FarmAnswer verification code is ${code}.\n\nIt expires in 15 minutes. If you didn't sign up, ignore this email.`, { code, preheader: `Your code is ${code}` });
    return true;
  } catch (e) {
    console.warn('[mail] verification email failed:', e.message);
    await db.run('UPDATE users SET verify_sent = NULL WHERE id = ?', user.id); // allow an immediate retry
    return false;
  }
}

// Returns an error message, or null when the address is now verified.
async function confirmCode(userId, code) {
  // Count the attempt first, in one statement, so parallel guesses can't exceed the limit.
  const counted = await db.run('UPDATE users SET verify_attempts = verify_attempts + 1 WHERE id = ? AND verify_attempts < ? AND verify_expires > ?',
    userId, MAX_ATTEMPTS, Date.now());
  if (!counted.changes) return 'That code has expired or had too many tries. Request a new one.';
  const done = await db.run('UPDATE users SET email_verified = 1, verify_code_hash = NULL, verify_expires = NULL WHERE id = ? AND verify_code_hash = ?',
    userId, hash(userId, String(code || '').trim()));
  return done.changes ? null : 'That code is not correct.';
}

async function secondsUntilResend(userId) {
  const row = await db.get('SELECT verify_sent FROM users WHERE id = ?', userId);
  return Math.max(0, Math.ceil(((row.verify_sent || 0) + RESEND_MS - Date.now()) / 1000));
}

module.exports = { sendCode, confirmCode, secondsUntilResend };
