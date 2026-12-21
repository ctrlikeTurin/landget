// Loads a file made by scripts/backup.js into an EMPTY database (a new Supabase project, or a test DB).
//   node scripts/restore.js backups/farmanswer-2026-12-21.json
// It refuses to run when the database already has accounts, so it cannot overwrite live data.
const fs = require('fs');
const db = require('../server/db');
const { TABLES } = require('./backup');

async function restore(data) {
  await db.ready;
  const existing = await db.get('SELECT COUNT(*) AS n FROM users');
  if (Number(existing.n) > 0) throw new Error('This database already has accounts. Restore only into an empty one.');
  const counts = {};
  await db.tx(async (q) => {
    for (const t of TABLES) {
      const rows = (data.tables && data.tables[t]) || [];
      for (const row of rows) {
        const cols = Object.keys(row);
        await q.run(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => row[c]));
      }
      counts[t] = rows.length;
    }
  });
  // Postgres hands out the next id from a counter that the explicit ids above did not move.
  if (process.env.DATABASE_URL) {
    for (const t of TABLES) {
      if (t === 'settings') continue;
      await db.run(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 0) + 1, false)`);
    }
  }
  return counts;
}

if (require.main === module) {
  (async () => {
    const file = process.argv[2];
    if (!file) throw new Error('Usage: node scripts/restore.js <backup file>');
    const counts = await restore(JSON.parse(fs.readFileSync(file, 'utf8')));
    console.log(`Restored: ${Object.entries(counts).map(([t, n]) => `${t} ${n}`).join(', ')}`);
    process.exit(0);
  })().catch((e) => { console.error('Restore failed:', e.message); process.exit(1); });
}

module.exports = { restore };
