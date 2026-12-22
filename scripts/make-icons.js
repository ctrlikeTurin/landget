// Renders the PNG app icons Android and the Play Store need from the logo. Run: node scripts/make-icons.js
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(out, { recursive: true });
const bubble = (inset) => `<g transform="translate(${inset} ${inset}) scale(${(32 - 2 * inset) / 32})">
  <path d="M8 6h16a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H15l-5.5 5v-5H8a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z" fill="#fff"/>
  <path d="M16 19v-7" stroke="#155f2a" stroke-width="1.8" stroke-linecap="round" fill="none"/>
  <path d="M16 14c-3.4.2-5-1.6-5-4.4 3.200-.1 5 1.500 5 4.400zM16 12.500c0-2.800 1.800-4.400 5-4.300 0 2.800-1.700 4.500-5 4.300z" fill="#1d7a37"/></g>`;
// "any": rounded tile as in the site logo. "maskable": full-bleed green with the mark inside the 80% safe zone.
const any = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1d7a37"/>' + bubble(0) + '</svg>';
const maskable = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#1d7a37"/>' + bubble(5) + '</svg>';
(async () => {
  for (const [name, svg, size] of [['icon-192.png', any, 192], ['icon-512.png', any, 512], ['maskable-512.png', maskable, 512], ['apple-touch-icon.png', maskable, 180]]) {
    await sharp(Buffer.from(svg), { density: 600 }).resize(size, size).png().toFile(path.join(out, name));
    console.log('wrote', name);
  }
})();
