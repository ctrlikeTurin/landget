// Exports every table to one JSON file, so the data survives losing the hosted database.
//   node scripts/backup.js [file]        uses DATABASE_URL (Postgres) or DB_PATH / data/landlink.db (SQLite)
// The file holds password hashes and private details: keep it private, never commit it (backups/ is ignored).
// Uploaded photos and documents live in Supabase Storage and are not part of this file.
const fs = require('fs');
const path = require('path');
const db = require('../server/db');

// Parents before children, so a restore satisfies the foreign keys.
const TABLES = ['users', 'listings', 'photos', 'saves', 'threads', 'offers', 'requests', 'messages', 'notifications', 'reports', 'site_checks', 'activity', 'settings', 'scam_rules', 'flagged_messages'];

async function exportAll() {
  await db.ready;
  const data = { app: 'farmanswer', exported_at: new Date().toISOString(), tables: {} };
  for (const t of TABLES) data.tables[t] = await db.all(`SELECT * FROM ${t}`);
  return data;
}

if (require.main === module) {
  (async () => {
    const data = await exportAll();
    const file = process.argv[2] || path.join('backups', `farmanswer-${new Date().toISOString().slice(0, 10)}.json`);
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
    console.log(`Saved ${file}: ${Object.entries(data.tables).map(([t, r]) => `${t} ${r.length}`).join(', ')}`);
    process.exit(0);
  })().catch((e) => { console.error('Backup failed:', e.message); process.exit(1); });
}

module.exports = { TABLES, exportAll };
