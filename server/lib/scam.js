// The scam-phrase watchlist. Admins manage plain phrases (no regular expressions, so a typo can't
// slow the server down). A message containing one is either let through and flagged for review, or blocked.
const db = require('../db');

const STARTER_PHRASES = [
  'deposit before viewing', 'pay before viewing', 'send money first', 'transport fee', 'processing fee',
  'western union', 'pay before you visit', 'send the deposit',
];

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

let ready = null;
let cache = null;
let at = 0;

// Fills the list once, on a brand-new database. Deleting a starter phrase later is respected.
function ensure() {
  if (!ready) {
    ready = (async () => {
      await db.ready;
      if (await db.get("SELECT 1 FROM settings WHERE key = 'scam_seeded'")) return;
      for (const p of STARTER_PHRASES) await db.run('INSERT INTO scam_rules (phrase, action) VALUES (?, ?) ON CONFLICT(phrase) DO NOTHING', p, 'flag');
      await db.run("INSERT INTO settings (key, value) VALUES ('scam_seeded', 'true') ON CONFLICT(key) DO NOTHING");
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

async function rules() {
  await ensure();
  if (cache && Date.now() - at < 10000) return cache;
  cache = await db.all('SELECT id, phrase, action FROM scam_rules WHERE active = 1');
  at = Date.now();
  return cache;
}

const invalidate = () => { cache = null; };

// Returns { block, hits }: the first blocking rule (or null) and every rule the text matched.
async function scan(text) {
  const t = norm(text);
  if (!t) return { block: null, hits: [] };
  const hits = (await rules()).filter((r) => t.includes(r.phrase));
  return { block: hits.find((r) => r.action === 'block') || null, hits };
}

async function record(threadId, fromUser, hits, text) {
  const snippet = String(text).replace(/\s+/g, ' ').trim().slice(0, 240);
  for (const h of hits) {
    await db.run('INSERT INTO flagged_messages (thread_id, from_user, phrase, snippet) VALUES (?, ?, ?, ?)', threadId, fromUser, h.phrase, snippet);
  }
}

const BLOCKED = "This message can't be sent. FarmAnswer does not allow messages that ask for money before the land has been seen.";

module.exports = { scan, record, invalidate, norm, BLOCKED, STARTER_PHRASES };
