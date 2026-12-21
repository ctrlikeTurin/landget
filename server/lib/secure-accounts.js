// The demo passwords are printed in the public README, so on a live site no account may still use one.
// Runs at startup in production. It changes passwords only: listings and accounts stay as they are.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');

const DEMO = {
  'wanjiru@example.com': 'Lender#123',
  'mugisha@example.com': 'Lender#123',
  'otieno@example.com': 'Lender#123',
  'customer@example.com': 'Customer#123',
};
// "Admin" is what an unquoted Admin#12345 in .env turns into.
const DEFAULT_ADMIN = ['Admin#12345', 'Admin'];

async function secureAccounts(env = process.env) {
  const set = (id, password) => db.run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', bcrypt.hashSync(password, 10), id);

  for (const [email, password] of Object.entries(DEMO)) {
    const u = await db.get('SELECT id, password_hash FROM users WHERE email = ?', email);
    if (u && bcrypt.compareSync(password, u.password_hash)) {
      await set(u.id, crypto.randomBytes(24).toString('base64url'));
      console.warn(`[security] locked demo account ${email}: it still had its published password`);
    }
  }

  const strong = env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.length >= 12 && !DEFAULT_ADMIN.includes(env.ADMIN_PASSWORD);
  // Recovery: set ADMIN_PASSWORD_RESET=yes with a new ADMIN_PASSWORD, deploy once, sign in, then delete the switch.
  const reset = String(env.ADMIN_PASSWORD_RESET || '').toLowerCase() === 'yes';
  if (reset && !strong) console.error('[security] ADMIN_PASSWORD_RESET ignored: ADMIN_PASSWORD must be 12+ characters and not a default.');
  for (const a of await db.all("SELECT id, email, password_hash FROM users WHERE role = 'admin'")) {
    if (reset && strong) {
      await set(a.id, env.ADMIN_PASSWORD);
      console.warn(`[security] admin ${a.email}: password reset from ADMIN_PASSWORD. Remove ADMIN_PASSWORD_RESET now.`);
      continue;
    }
    if (!DEFAULT_ADMIN.some((p) => bcrypt.compareSync(p, a.password_hash))) continue;
    if (strong) {
      await set(a.id, env.ADMIN_PASSWORD);
      console.warn(`[security] admin ${a.email} had the default password; it is now ADMIN_PASSWORD`);
    } else {
      // Not locked: that would leave no way in. Say so loudly instead.
      console.error(`[security] admin ${a.email} still has the default password. Set ADMIN_PASSWORD (12+ characters) and redeploy.`);
    }
  }
}

module.exports = secureAccounts;
