// Example listings carry realistic AI-generated pictures of Kenyan land (public/demo/ai-*, disclosed on /credits).
// Idempotent: a listing whose first photo is already an ai-* file is left alone.
const fs = require('fs');
const path = require('path');
const db = require('../db');
const storage = require('./storage');

const DIR = path.join(__dirname, '..', '..', 'public', 'demo');
// listing title contains -> photo set
const SETS = [
  ['near Nakuru', 'nakuru'], ['Naivasha', 'naivasha'], ['Kajiado', 'kajiado'], ['Kisumu', 'kisumu'],
  ['Thika Road', 'thika'], ["Murang'a", 'muranga'], ['Laikipia', 'laikipia'],
];

async function installDemoPhotos() {
  const rows = await db.all("SELECT id, title FROM listings WHERE is_example = 1");
  let done = 0;
  for (const l of rows) {
    const set = SETS.find(([needle]) => l.title.includes(needle));
    if (!set) continue;
    const files = [1, 2, 3].map((n) => `ai-${set[1]}-${n}.jpg`).filter((f) => fs.existsSync(path.join(DIR, f)));
    if (!files.length) continue;
    const old = await db.all('SELECT filename FROM photos WHERE listing_id = ? ORDER BY position, id', l.id);
    if (old.length === files.length && old[0].filename.startsWith('demo-ai-')) continue;
    for (const f of files) await storage.put('public', `demo-${f}`, fs.readFileSync(path.join(DIR, f)), 'image/jpeg');
    await db.run('DELETE FROM photos WHERE listing_id = ?', l.id);
    for (const [i, f] of files.entries()) await db.run('INSERT INTO photos (listing_id, filename, position) VALUES (?, ?, ?)', l.id, `demo-${f}`, i);
    const keep = new Set(files.map((f) => `demo-${f}`));
    for (const o of old) if (!keep.has(o.filename)) await storage.remove('public', o.filename);
    done++;
  }
  return done;
}
module.exports = installDemoPhotos;
