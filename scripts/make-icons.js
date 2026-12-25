// Renders the PNG app icons Android and the Play Store need from the logo (pin + sprout mark; keep in step with public/logo.svg). Run: node scripts/make-icons.js
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(out, { recursive: true });
const bubble = (inset) => `<g transform="translate(${inset} ${inset}) scale(${(32 - 2 * inset) / 32})"><path d="M16 4.500C11.300 4.500 7.500 8.300 7.500 13c0 6.200 8.500 14.500 8.500 14.500S24.500 19.200 24.500 13c0-4.700-3.800-8.500-8.500-8.500z" fill="#fff"/><path d="M16 21v-8.500" stroke="#155f2a" stroke-width="1.700" stroke-linecap="round" fill="none"/><path d="M16 16.500c-3.300.1-4.900-1.700-4.900-4.400 3.100-.1 4.900 1.500 4.900 4.400z" fill="#1d7a37"/><path d="M16 14.200c0-2.800 1.700-4.500 4.900-4.400 0 2.800-1.700 4.600-4.900 4.400z" fill="#e8a02c"/></g>`;
// "any": rounded tile as in the site logo. "maskable": full-bleed green with the mark inside the 80% safe zone.
const any = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1d7a37"/>' + bubble(0) + '</svg>';
const maskable = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#1d7a37"/>' + bubble(5) + '</svg>';
(async () => {
  for (const [name, svg, size] of [['icon-192.png', any, 192], ['icon-512.png', any, 512], ['maskable-512.png', maskable, 512], ['apple-touch-icon.png', maskable, 180]]) {
    await sharp(Buffer.from(svg), { density: 600 }).resize(size, size).png().toFile(path.join(out, name));
    console.log('wrote', name);
  }
})();
