// Original Lottie animations for Kaua Tracker, generated from code so they
// stay on-brand and licence-free.   node scripts/build-lottie.mjs
// Output: public/lottie/*.json (played by <kf-lottie> with lottie-web).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const out = path.join(root, 'public/lottie');
fs.mkdirSync(out, { recursive: true });

// ---------- helpers (Bodymovin 5.x schema) ----------
const hex = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, 1]; };
const st = (v) => ({ a: 0, k: v });
const ease = { i: { x: [0.2], y: [1] }, o: { x: [0.3], y: [0] } };
const ease3 = { i: { x: [0.2, 0.2, 0.2], y: [1, 1, 1] }, o: { x: [0.3, 0.3, 0.3], y: [0, 0, 0] } };
/** Animated property from [[frame, value], ...]. */
const anim = (keys, dims = 1) => ({
  a: 1,
  k: keys.map(([t, v], i) => (i < keys.length - 1 ? { t, s: Array.isArray(v) ? v : [v], ...(dims === 3 ? ease3 : ease) } : { t, s: Array.isArray(v) ? v : [v] })),
});
const tr = (extra = {}) => ({ ty: 'tr', p: st([0, 0]), a: st([0, 0]), s: st([100, 100]), r: st(0), o: st(100), sk: st(0), sa: st(0), ...extra });
const fill = (color, o = 100) => ({ ty: 'fl', c: st(hex(color)), o: typeof o === 'number' ? st(o) : o, r: 1 });
const stroke = (color, w, o = 100) => ({ ty: 'st', c: st(hex(color)), o: typeof o === 'number' ? st(o) : o, w: st(w), lc: 2, lj: 2, ml: 4 });
const ellipse = (w, h, p = [0, 0]) => ({ ty: 'el', p: st(p), s: st([w, h]), d: 1 });
const rect = (w, h, r = 0, p = [0, 0]) => ({ ty: 'rc', p: st(p), s: st([w, h]), r: st(r), d: 1 });
const pathShape = (pts, closed = false) => ({
  ty: 'sh', ks: st({ i: pts.map(() => [0, 0]), o: pts.map(() => [0, 0]), v: pts, c: closed }),
});
const group = (items, transform = {}) => ({ ty: 'gr', it: [...items, tr(transform)] });
const layer = (ind, nm, shapes, ks = {}, op = 60) => ({
  ddd: 0, ind, ty: 4, nm, sr: 1, ao: 0, ip: 0, op, st: 0, bm: 0,
  ks: { o: st(100), r: st(0), p: st([100, 100, 0]), a: st([0, 0, 0]), s: st([100, 100, 100]), ...ks },
  shapes,
});
const comp = (nm, op, layers, w = 200, h = 200) => ({ v: '5.7.4', fr: 60, ip: 0, op, w, h, nm, ddd: 0, assets: [], layers });

// ---------- 1. success: ring pops, tick draws, a soft pulse ----------
const success = comp('kaua-success', 70, [
  layer(1, 'tick', [group([
    pathShape([[-26, 2], [-8, 20], [28, -18]]),
    { ty: 'tm', s: st(0), e: anim([[16, 0], [38, 100]]), o: st(0), m: 1 },
    stroke('#FFFFFF', 12),
  ])], {}, 70),
  layer(2, 'disc', [group([ellipse(120, 120), fill('#16A34A')])], { s: anim([[0, [0, 0, 100]], [14, [112, 112, 100]], [22, [100, 100, 100]]], 3) }, 70),
  layer(3, 'pulse', [group([ellipse(120, 120), stroke('#16A34A', 6)])], {
    s: anim([[10, [100, 100, 100]], [50, [150, 150, 100]]], 3),
    o: anim([[10, 60], [50, 0]]),
  }, 70),
]);

// ---------- 2. empty: a Kauā bottle floats, sparkles twinkle (loops) ----------
const sparkle = (ind, x, y, size, delay) => layer(ind, 'sparkle' + ind, [group([
  pathShape([[0, -size], [size * 0.22, -size * 0.22], [size, 0], [size * 0.22, size * 0.22], [0, size], [-size * 0.22, size * 0.22], [-size, 0], [-size * 0.22, -size * 0.22]], true),
  fill('#E0A93B'),
])], {
  p: st([x, y, 0]),
  s: anim([[delay, [0, 0, 100]], [delay + 14, [110, 110, 100]], [delay + 28, [0, 0, 100]], [120, [0, 0, 100]]], 3),
  r: anim([[delay, 0], [delay + 28, 90]]),
}, 120);

// Lottie draws the FIRST shape on top, so this list runs front → back.
const bottle = layer(10, 'bottle', [
  // wooden cap + neck
  group([rect(32, 30, 6), fill('#C99762')], { p: st([0, -48]) }),
  group([rect(20, 8, 2), fill('#C9D6E6')], { p: st([0, -30]) }),
  // glass outline + shine (in front of the oil)
  group([rect(70, 82, 14), stroke('#123B70', 4)], { p: st([0, 14]) }),
  group([pathShape([[-26, -14], [-26, 38]]), stroke('#FFFFFF', 4, 70)], {}),
  // label with its two black rules
  group([pathShape([[-18, 11], [18, 11]]), stroke('#141414', 2)], {}),
  group([pathShape([[-18, 31], [18, 31]]), stroke('#141414', 2)], {}),
  group([rect(44, 28, 3), fill('#F4EFE4')], { p: st([0, 21]) }),
  // golden oil (gently sloshing height)
  group([rect(60, 56, 9), fill('#E0A93B')], { p: anim([[0, [0, 25]], [60, [0, 23]], [120, [0, 25]]]) }),
  // glass body behind everything
  group([rect(70, 82, 14), fill('#EAF2FB')], { p: st([0, 14]) }),
], { p: anim([[0, [100, 104, 0]], [60, [100, 96, 0]], [120, [100, 104, 0]]], 3) }, 120);

const shadow = layer(11, 'shadow', [group([ellipse(64, 10), fill('#123B70', 14)])], {
  p: st([100, 166, 0]),
  s: anim([[0, [100, 100, 100]], [60, [82, 82, 100]], [120, [100, 100, 100]]], 3),
}, 120);

const empty = comp('kaua-empty', 120, [
  sparkle(1, 52, 62, 9, 0),
  sparkle(2, 150, 56, 7, 30),
  sparkle(3, 146, 124, 6, 62),
  bottle,
  shadow,
]);

fs.writeFileSync(path.join(out, 'success.json'), JSON.stringify(success));
fs.writeFileSync(path.join(out, 'empty.json'), JSON.stringify(empty));
console.log('Lottie animations written to public/lottie/');
