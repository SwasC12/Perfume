// Build every app icon from brand/icon/kaua-tracker-icon.svg.
//   node scripts/build-icons.mjs
// Writes: assets/ (inputs for @capacitor/assets → Android mipmaps incl. the
// adaptive icon) and public/ (web favicons, PWA icons, apple-touch-icon).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const svg = fs.readFileSync(path.join(root, 'brand/icon/kaua-tracker-icon.svg'), 'utf8');

// Full icon, adaptive-icon background only, and foreground only (the art
// already sits inside Android's 66% safe zone, so masks never cut it).
const full = svg;
const background = svg.replace(/<g id="art">[\s\S]*<\/g>\s*<\/svg>/, '</svg>');
const art = /<g id="art">[\s\S]*<\/g>(?=\s*<\/svg>)/.exec(svg)[0];
const defs = /<defs>[\s\S]*<\/defs>/.exec(svg)[0];
const foreground = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${defs}<g transform="translate(512 512) scale(1) translate(-512 -512)">${art}</g></svg>`;

const png = (s, size) => sharp(Buffer.from(s), { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
fs.writeFileSync(path.join(root, 'assets/icon-only.png'), await png(full, 1024));
fs.writeFileSync(path.join(root, 'assets/icon-foreground.png'), await png(foreground, 1024));
fs.writeFileSync(path.join(root, 'assets/icon-background.png'), await png(background, 1024));

// Web / PWA icons.
const pub = (f) => path.join(root, 'public', f);
for (const [file, size] of [['icon-512.png', 512], ['icon-192.png', 192], ['apple-touch-icon.png', 180], ['favicon-48.png', 48], ['favicon-32.png', 32], ['favicon-16.png', 16]]) {
  fs.writeFileSync(pub(file), await png(full, size));
}
// favicon.ico holding 16/32/48 PNGs (ICO allows embedded PNG images).
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map((s) => png(full, s)));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const dir = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s, 0); e.writeUInt8(s, 1); e.writeUInt8(0, 2); e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
  e.writeUInt32LE(images[i].length, 8); e.writeUInt32LE(offset, 12);
  offset += images[i].length;
  return e;
});
fs.writeFileSync(pub('favicon.ico'), Buffer.concat([header, ...dir, ...images]));
console.log('Icons written: assets/icon-*.png and public/ favicons + PWA icons.');
