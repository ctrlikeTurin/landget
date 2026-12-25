// Renders the 1200x630 share image (public/og.png) from the logo mark. Run: node scripts/make-og.js
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');
const logo = fs.readFileSync(path.join(__dirname, '..', 'public', 'logo.svg'), 'utf8').replace(/<svg[^>]*>/, '').replace('</svg>', '');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#145c29"/><stop offset=".6" stop-color="#1d7a37"/><stop offset="1" stop-color="#2f9a4d"/></linearGradient></defs>
<rect width="1200" height="630" fill="url(#g)"/>
<path d="M0 520 C300 450 600 560 1200 470 L1200 630 L0 630Z" fill="#f2b24a" opacity=".9"/>
<path d="M0 560 C350 500 700 600 1200 530 L1200 630 L0 630Z" fill="#a4502a" opacity=".85"/>
<g transform="translate(90 96) scale(5)">${logo}</g>
<text x="90" y="340" font-family="Georgia, 'Times New Roman', serif" font-weight="700" font-size="76" fill="#fff">Land in Kenya,</text>
<text x="90" y="425" font-family="Georgia, 'Times New Roman', serif" font-weight="700" font-size="76" fill="#fff">checked before you see it</text>
<text x="256" y="188" font-family="Georgia, 'Times New Roman', serif" font-weight="700" font-size="64" fill="#fff">FarmAnswer</text>
</svg>`;
sharp(Buffer.from(svg), { density: 144 }).resize(1200, 630).png().toFile(path.join(__dirname, '..', 'public', 'og.png')).then(() => console.log('wrote og.png'));
