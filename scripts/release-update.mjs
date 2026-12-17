// Stages an over-the-air update for the Kaua Tracker app inside the web build, so the next
// `npx wrangler deploy` publishes it at https://admin.kauafragrances.co.za/updates/.
//
//   npm run release            web update only (the screens): phones pick it up on next launch
//   npm run release:apk        also ships a new APK (only needed for native changes: plugins, permissions)
//
// What it writes to dist/perfume-app/browser/updates/:
//   web-<build>.zip            the built app (everything in the web build except updates/)
//   app.apk.part0, part1, ...  the newest released APK, split (Cloudflare caps a file at 25 MiB)
//   manifest.json              { payload, sig }: payload is JSON, sig is ECDSA P-256 / SHA-256 over it
//
// The app accepts an update only when the signature matches the public key built into it
// (src/app/update-key.ts) and the zip's SHA-256 matches the signed payload. The private key
// lives only on this PC: %USERPROFILE%/.kaua/update-signing-key.pem (or KAUA_UPDATE_KEY=path).
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const root = fileURLToPath(new URL('..', import.meta.url));
const web = join(root, 'dist', 'perfume-app', 'browser');
const out = join(web, 'updates');
const keep = join(root, 'release');            // gitignored: the last released APK lives here between releases
const withApk = process.argv.includes('--apk');
const PART = 20 * 1024 * 1024;

const keyPath = process.env.KAUA_UPDATE_KEY || join(homedir(), '.kaua', 'update-signing-key.pem');
if (!existsSync(keyPath)) throw new Error('Signing key not found at ' + keyPath);
if (!existsSync(join(web, 'index.html'))) throw new Error('No web build. Run npm run build first.');

const version = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// 1. The web bundle (files at the zip root, as the updater expects).
rmSync(out, { recursive: true, force: true });
const files = {};
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (p === out) continue;
    if (statSync(p).isDirectory()) walk(p);
    else files[relative(web, p).split(sep).join('/')] = readFileSync(p);
  }
})(web);
const zip = Buffer.from(zipSync(files, { level: 9 }));
mkdirSync(out, { recursive: true });
const zipName = 'web-' + version.build + '.zip';
writeFileSync(join(out, zipName), zip);

// 2. The APK: a fresh one with --apk, else the last one released (so phones on an old APK still see it).
mkdirSync(keep, { recursive: true });
if (withApk) {
  const built = join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  if (!existsSync(built)) throw new Error('No APK. Build it first (gradlew assembleDebug).');
  const gradle = readFileSync(join(root, 'android', 'app', 'build.gradle'), 'utf8');
  const code = Number((/versionCode\s+(\d+)/.exec(gradle) || [])[1]);
  if (!code) throw new Error('versionCode not found in build.gradle');
  copyFileSync(built, join(keep, 'app.apk'));
  writeFileSync(join(keep, 'app.json'), JSON.stringify({ versionCode: code, versionName: version.version + '.' + code }) + '\n');
}
let apk = null;
if (existsSync(join(keep, 'app.apk')) && existsSync(join(keep, 'app.json'))) {
  const info = JSON.parse(readFileSync(join(keep, 'app.json'), 'utf8'));
  const bytes = readFileSync(join(keep, 'app.apk'));
  const parts = Math.ceil(bytes.length / PART);
  for (let i = 0; i < parts; i++) writeFileSync(join(out, 'app.apk.part' + i), bytes.subarray(i * PART, (i + 1) * PART));
  apk = { versionCode: info.versionCode, versionName: info.versionName, parts, size: bytes.length, sha256: sha256(bytes) };
}

// 3. The signed manifest.
const payload = JSON.stringify({
  build: version.build,
  version: version.version,
  label: 'v' + version.version + ' (build ' + version.build + ')',
  zip: zipName,
  size: zip.length,
  sha256: sha256(zip),
  // A web bundle may rely on native code: phones older than this APK get the APK first.
  minNative: apk ? apk.versionCode : 0,
  apk,
  at: new Date().toISOString(),
});
const key = createPrivateKey(readFileSync(keyPath));
const sig = sign('sha256', Buffer.from(payload), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
writeFileSync(join(out, 'manifest.json'), JSON.stringify({ payload, sig }) + '\n');

console.log('Update staged: build ' + version.build + ' (' + (zip.length / 1048576).toFixed(1) + ' MB web)' +
  (apk ? ', APK ' + apk.versionName + ' in ' + apk.parts + ' parts' : ', no APK yet') + '. Now run: npx wrangler deploy');
