const crypto = require('crypto');
const multer = require('multer');
const storage = require('./storage');

const IMAGE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const DOC_TYPES = { ...IMAGE_TYPES, 'application/pdf': '.pdf' };
const MB = 1024 * 1024;

// Magic-byte check so a renamed executable can't pass as an image or PDF.
function sniff(file) {
  const b = file.buffer.subarray(0, 12);
  const checks = {
    'image/jpeg': () => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    'image/png': () => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    'image/webp': () => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP',
    'application/pdf': () => b.subarray(0, 5).toString() === '%PDF-',
  };
  return !!(checks[file.mimetype] && checks[file.mimetype]());
}

// Held in memory (max 12 files x 10MB) until validated, then written to storage.
const listingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * MB, files: 12, fields: 60 },
  fileFilter: (_req, file, cb) => {
    if (!['photos', 'deed', 'id_doc'].includes(file.fieldname)) return cb(new Error('Unexpected file field.'));
    const allowed = file.fieldname === 'photos' ? IMAGE_TYPES : DOC_TYPES;
    if (!allowed[file.mimetype]) return cb(new Error(file.fieldname === 'photos' ? 'Photos must be JPG, PNG or WebP.' : 'Documents must be PDF, JPG, PNG or WebP.'));
    cb(null, true);
  },
}).fields([{ name: 'photos', maxCount: 10 }, { name: 'deed', maxCount: 1 }, { name: 'id_doc', maxCount: 1 }]);

const bucketFor = (f) => (f.fieldname === 'photos' ? 'public' : 'private');

// Validates sizes and content; files get a random `filename` but are NOT stored yet.
// Routes call storeFiles() once the rest of the input is valid.
function handleListingUpload(req, res, next) {
  listingUpload(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Files must be 10MB or smaller (photos 5MB).' : err.message });
    for (const f of Object.values(req.files || {}).flat()) {
      if (f.fieldname === 'photos' && f.size > 5 * MB) return res.status(400).json({ error: 'Each photo must be 5MB or smaller.' });
      if (!sniff(f)) return res.status(400).json({ error: 'One of the files is not a valid image or PDF.' });
      // The user-supplied filename is never used.
      f.filename = crypto.randomBytes(16).toString('hex') + (f.fieldname === 'photos' ? IMAGE_TYPES : DOC_TYPES)[f.mimetype];
    }
    next();
  });
}

// One camera photo for the on-site check. Phone photos run large, so allow 10MB.
const sitePhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * MB, files: 1, fields: 10 },
  fileFilter: (_req, file, cb) => cb(IMAGE_TYPES[file.mimetype] ? null : new Error('The photo must be JPG, PNG or WebP.'), !!IMAGE_TYPES[file.mimetype]),
}).single('photo');

function handleSitePhoto(req, res, next) {
  sitePhotoUpload(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The photo must be 10MB or smaller.' : err.message });
    if (!req.file) return res.status(400).json({ error: 'Take a photo of the land first.' });
    if (!sniff(req.file)) return res.status(400).json({ error: 'That file is not a valid image.' });
    req.file.filename = crypto.randomBytes(16).toString('hex') + IMAGE_TYPES[req.file.mimetype];
    next();
  });
}

// Phone photos are 3-5 MB; on a slow connection that is the whole page. Listing photos are
// shrunk to at most 1600px on the long side (same format, so the file name stays valid), which
// also drops the camera's EXIF data, including GPS. If sharp is missing or fails, the original is kept.
let sharp; try { sharp = require('sharp'); } catch { sharp = null; }
async function shrink(f) {
  if (!sharp || f.fieldname !== 'photos') return;
  try {
    let img = sharp(f.buffer, { failOn: 'none' }).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
    img = f.mimetype === 'image/png' ? img.png({ compressionLevel: 9, palette: true }) : f.mimetype === 'image/webp' ? img.webp({ quality: 78 }) : img.jpeg({ quality: 78, progressive: true });
    const out = await img.toBuffer();
    if (out.length < f.buffer.length) { f.buffer = out; f.size = out.length; }
  } catch { /* keep the original */ }
}

async function storeFiles(files) {
  const all = Object.values(files || {}).flat();
  await Promise.all(all.map(async (f) => { await shrink(f); await storage.put(bucketFor(f), f.filename, f.buffer, f.mimetype); }));
}
async function discardFiles(files) {
  await Promise.all(Object.values(files || {}).flat().map((f) => storage.remove(bucketFor(f), f.filename)));
}

module.exports = { handleListingUpload, handleSitePhoto, storeFiles, discardFiles };
