// Platform controls an admin can change without a deploy. Values are JSON in the settings table.
// Reads are cached for a few seconds, so a change takes effect almost at once without a query per request.
const db = require('../db');
const v = require('./validate');

const DEFAULTS = {
  signups_open: true,            // false pauses new accounts (kill switch for a spam attack)
  new_conversations_open: true,  // false stops buyers opening new chats, offers and requests; existing chats continue
  banner: '',                    // a notice shown at the top of every page
  max_active_listings: 20,       // per seller, drafts included, rejected not
  max_requests_per_day: 10,      // per buyer, in any 24 hours
};

const SPEC = {
  signups_open: { type: 'bool', label: 'Accept new sign-ups' },
  new_conversations_open: { type: 'bool', label: 'Allow new conversations, offers and requests' },
  banner: { type: 'text', max: 240, label: 'Site-wide notice' },
  max_active_listings: { type: 'int', min: 1, max: 500, label: 'Listings per seller' },
  max_requests_per_day: { type: 'int', min: 1, max: 200, label: 'Requests per buyer per day' },
};

let cache = null;
let at = 0;

async function all() {
  if (cache && Date.now() - at < 5000) return cache;
  const rows = await db.all('SELECT key, value FROM settings');
  const out = { ...DEFAULTS };
  for (const r of rows) {
    if (!(r.key in DEFAULTS)) continue;
    try { out[r.key] = JSON.parse(r.value); } catch { /* keep the default */ }
  }
  cache = out;
  at = Date.now();
  return out;
}

const get = async (key) => (await all())[key];

function parse(key, raw) {
  const s = SPEC[key];
  if (!s) throw new v.ValidationError('Unknown setting.');
  if (s.type === 'bool') {
    if (typeof raw === 'boolean') return raw;
    if (raw === 'true' || raw === 'false') return raw === 'true';
    throw new v.ValidationError(`${s.label} must be on or off.`);
  }
  if (s.type === 'int') {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < s.min || n > s.max) throw new v.ValidationError(`${s.label} must be a whole number from ${s.min} to ${s.max}.`);
    return n;
  }
  return String(raw === undefined || raw === null ? '' : raw).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, s.max);
}

async function set(key, raw, userId) {
  const value = parse(key, raw);
  await db.run(
    `INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`,
    key, JSON.stringify(value), userId || null);
  cache = null;
  return value;
}

module.exports = { all, get, set, DEFAULTS, SPEC };
