// Password gate for the back office. Everything sits behind a signed,
// HttpOnly session cookie; without it the app never reaches the browser.
//
// Required Worker secrets (wrangler secret put ...):
//   ADMIN_PASS            the access password
//   ADMIN_SESSION_SECRET  long random string (>= 32 chars) used to sign sessions
// If either is missing the gate fails closed (nobody gets in).
const COOKIE = '__Host-kf_admin';
const LEGACY_COOKIE = 'kf_admin'; // pre-v2 name, cleared on logout
const TOKEN_VERSION = 'v2';
const SESSION_DAYS = 30;
const enc = new TextEncoder();

// Applied to every response (gate page and app assets).
// script-src: the only inline script is Angular's critical-CSS loader
// (onload="this.media='all'"), allowed by hash. apis.google.com / firebaseapp.com
// are what Firebase Auth may load. 'wasm-unsafe-eval' is for the zxing scanner.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' 'unsafe-hashes' 'sha256-MhtPZXr7+LpJUY5qtMutB+qWfQtMaPccfe7QXtCcEYc=' https://apis.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "connect-src 'self' https: wss: data: blob:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob: https://*.firebaseapp.com https://apis.google.com",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

function secured(response) {
  const res = new Response(response.body, response);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
  return res;
}

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function timingSafe(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function configured(env) {
  return !!String(env.ADMIN_PASS || '').trim() && !!String(env.ADMIN_SESSION_SECRET || '');
}

// The signature also covers the current password, so changing ADMIN_PASS
// (or ADMIN_SESSION_SECRET) revokes every existing session.
async function signPayload(env, exp) {
  const expected = String(env.ADMIN_PASS || '').trim();
  const passTag = await hmac(env.ADMIN_SESSION_SECRET, 'pass|' + expected);
  return hmac(env.ADMIN_SESSION_SECRET, TOKEN_VERSION + '|' + exp + '|' + passTag);
}

async function issueToken(env) {
  const exp = String(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  return exp + '.' + (await signPayload(env, exp));
}

async function tokenValid(env, raw) {
  if (!raw || !configured(env)) return false;
  const parts = String(raw).split('.');
  if (parts.length !== 2) return false;
  const [exp, sig] = parts;
  if (!/^\d{1,15}$/.test(exp) || Number(exp) < Date.now()) return false;
  return timingSafe(sig, await signPayload(env, exp));
}

// Compare MACs of both values so neither content nor length leaks via timing.
async function passwordMatches(env, password) {
  const expected = String(env.ADMIN_PASS || '').trim();
  if (!expected) return false;
  const [a, b] = await Promise.all([
    hmac(env.ADMIN_SESSION_SECRET, 'pw|' + String(password).trim()),
    hmac(env.ADMIN_SESSION_SECRET, 'pw|' + expected),
  ]);
  return timingSafe(a, b);
}

function cookieFrom(request) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return '';
}

// In-memory limit: per Worker instance only, so on its own it is best-effort.
// The shared limit that covers every instance is edgeLimited() below.
const attempts = new Map();
function tooMany(ip) {
  const now = Date.now();
  const hits = (attempts.get(ip) || []).filter((t) => now - t < 5 * 60 * 1000);
  if (hits.length >= 8) return true;
  hits.push(now);
  attempts.set(ip, hits);
  if (attempts.size > 2000) attempts.clear();
  return false;
}

/** Cloudflare Rate Limiting binding (wrangler.jsonc -> ratelimits): one shared counter per IP across all instances. Fails open if the binding is missing. */
async function edgeLimited(env, ip) {
  if (!env.LOGIN_LIMITER || typeof env.LOGIN_LIMITER.limit !== 'function') return false;
  try {
    const r = await env.LOGIN_LIMITER.limit({ key: 'login:' + ip });
    return !!r && r.success === false;
  } catch { return false; }
}

function page(error) {
  const msg = error === 'slow' ? 'Too many attempts. Wait a few minutes and try again.'
    : error === 'config' ? 'The gate is not configured.'
    : error ? 'Wrong password. Try again.' : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Kauā Back Office</title>
<style>
  :root { color-scheme: dark; }
  body { margin:0; min-height:100vh; display:grid; place-items:center;
    background:#0b0b0c; color:#f5f5f7;
    font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Inter,sans-serif; }
  form { width:min(360px,90vw); background:#161617; padding:28px; border-radius:20px;
    border:1px solid rgba(255,255,255,.08); box-shadow:0 24px 60px rgba(0,0,0,.5); }
  h1 { font-size:17px; margin:0 0 4px; letter-spacing:-.02em; }
  p { font-size:13px; color:#8e8e93; margin:0 0 18px; }
  input { width:100%; padding:13px 14px; font-size:16px; border-radius:12px;
    border:1px solid rgba(255,255,255,.12); background:#0b0b0c; color:#fff; box-sizing:border-box; }
  input:focus { outline:none; border-color:#a9603e; box-shadow:0 0 0 3px rgba(169,96,62,.25); }
  button { width:100%; margin-top:12px; padding:13px; font-size:15px; font-weight:600;
    border:0; border-radius:12px; background:#a9603e; color:#fff; cursor:pointer; }
  button:active { transform:scale(.985); }
  .err { color:#ff453a; font-size:13px; margin:12px 0 0; }
</style></head><body>
<form method="POST" action="/__login">
  <h1>Kauā Back Office</h1>
  <p>Private. Enter the access password to continue.</p>
  <input type="password" name="password" autocomplete="current-password" autofocus required />
  <button type="submit">Unlock</button>
  ${msg ? '<p class="err">' + msg + '</p>' : ''}
</form></body></html>`;
}

function htmlResponse(body, status) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// Rumi Fragrances (sister company) catalogue for "Sync from Rumi" in the web
// admin. Only behind the password gate, and only ever fetches Rumi's product
// sitemap or an "Inspired By" product page — never an arbitrary URL.
const RUMI_ORIGIN = 'https://rumifragrances.co.za';
async function rumiProxy(url) {
  let target;
  try { target = new URL(url.searchParams.get('u') || ''); } catch { return new Response('Bad url', { status: 400 }); }
  const ok = target.origin === RUMI_ORIGIN && !target.search && !target.hash &&
    (target.pathname === '/sitemap/products-0' || /^\/product\/inspired-by-[a-z0-9-]+$/i.test(target.pathname));
  if (!ok) return new Response('Not allowed', { status: 403 });
  try {
    const res = await fetch(target.toString(), {
      headers: { 'User-Agent': 'KauaTracker/1.0 (sister-company catalogue sync)', Accept: 'text/html,application/xml' },
      cf: { cacheTtl: 900, cacheEverything: true },
    });
    return new Response(res.body, {
      status: res.status,
      headers: { 'Content-Type': res.headers.get('Content-Type') || 'text/plain', 'Cache-Control': 'no-store' },
    });
  } catch {
    return new Response('Upstream error', { status: 502 });
  }
}

// ---------- over-the-air updates for the Kaua Tracker app (/updates/*) ----------
// The phone app has no gate cookie, so it proves who it is with the admin's Firebase ID token
// (?t=..., valid for an hour). Only the shop admin's account may download updates. The files are
// also signed (see scripts/release-update.mjs), so the app rejects anything not signed by us.
const FIREBASE_PROJECT = 'perfume-3b075';
const UPDATE_ADMIN_UID = 'iQjj1HHAUAM6BzWGcoYWepQCpRx2';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache = { at: 0, keys: [] };

function b64urlBytes(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function googleKeys(force) {
  if (!force && jwksCache.keys.length && Date.now() - jwksCache.at < 3600000) return jwksCache.keys;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error('jwks ' + res.status);
  const data = await res.json();
  jwksCache = { at: Date.now(), keys: Array.isArray(data.keys) ? data.keys : [] };
  return jwksCache.keys;
}

/** True when `token` is a valid, unexpired Firebase ID token for the shop admin. Fails closed. */
async function isAdminIdToken(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3 || token.length > 4096) return false;
    const header = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[1])));
    if (header.alg !== 'RS256' || !header.kid) return false;
    const now = Math.floor(Date.now() / 1000);
    if (claims.aud !== FIREBASE_PROJECT || claims.iss !== 'https://securetoken.google.com/' + FIREBASE_PROJECT) return false;
    if (claims.sub !== UPDATE_ADMIN_UID || !(claims.exp > now) || !(claims.iat <= now + 300)) return false;
    let jwk = (await googleKeys(false)).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await googleKeys(true)).find((k) => k.kid === header.kid);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
  } catch {
    return false;
  }
}

/** The app runs at https://localhost inside the APK: let it read the manifest. */
function updateCors(request, headers) {
  const origin = request.headers.get('Origin') || '';
  if (origin === 'https://localhost' || origin === 'capacitor://localhost') {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
  }
  return headers;
}

async function serveUpdate(request, env, url) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: updateCors(request, new Headers({ 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '600' })) });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const name = url.pathname.slice('/updates/'.length);
  if (!/^(manifest\.json|web-\d{1,9}\.zip|app\.apk)$/.test(name)) return new Response('Not found', { status: 404 });
  const headers = updateCors(request, new Headers({ 'Cache-Control': 'no-store' }));
  if (!(await isAdminIdToken(url.searchParams.get('t')))) return new Response('Forbidden', { status: 403, headers });
  const asset = (p) => env.ASSETS.fetch(new Request(new URL('/updates/' + p, url.origin), { method: 'GET' }));
  if (name !== 'app.apk') {
    const res = await asset(name);
    // The SPA fallback answers unknown paths with index.html: never pass that off as an update file.
    if (!res.ok || /text\/html/.test(res.headers.get('Content-Type') || '')) return new Response('Not found', { status: 404, headers });
    headers.set('Content-Type', name.endsWith('.json') ? 'application/json' : 'application/zip');
    return new Response(request.method === 'HEAD' ? null : res.body, { status: 200, headers });
  }
  // The APK is stored in parts (Cloudflare's 25 MiB file cap): stream them back as one file.
  const manifestRes = await asset('manifest.json');
  if (!manifestRes.ok || /text\/html/.test(manifestRes.headers.get('Content-Type') || '')) return new Response('Not found', { status: 404, headers });
  let apk = null;
  try { apk = JSON.parse(JSON.parse(await manifestRes.text()).payload).apk; } catch { apk = null; }
  if (!apk || !(apk.parts > 0) || apk.parts > 10) return new Response('Not found', { status: 404, headers });
  headers.set('Content-Type', 'application/vnd.android.package-archive');
  headers.set('Content-Disposition', 'attachment; filename="KauaTracker-' + String(apk.versionName || 'update').replace(/[^0-9A-Za-z._-]/g, '') + '.apk"');
  headers.set('Content-Length', String(apk.size));
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
  const { readable, writable } = new TransformStream();
  (async () => {
    try {
      for (let i = 0; i < apk.parts; i++) {
        const part = await asset('app.apk.part' + i);
        if (!part.ok || !part.body || /text\/html/.test(part.headers.get('Content-Type') || '')) throw new Error('missing part ' + i);
        await part.body.pipeTo(writable, { preventClose: true });
      }
      await writable.close();
    } catch (e) {
      await writable.abort(e);
    }
  })();
  return new Response(readable, { status: 200, headers });
}

async function handle(request, env) {
  const url = new URL(request.url);

  // Updates are authorised by the admin's Firebase sign-in, not the gate cookie (see above).
  // The raw files (including the APK parts) are never served any other way.
  if (url.pathname.startsWith('/updates/')) return serveUpdate(request, env, url);

  if (url.pathname === '/__logout') {
    const headers = new Headers({ Location: '/', 'Cache-Control': 'no-store' });
    headers.append('Set-Cookie', COOKIE + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
    headers.append('Set-Cookie', LEGACY_COOKIE + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
    return new Response(null, { status: 302, headers });
  }

  if (!configured(env)) return htmlResponse(page('config'), 503);

  if (url.pathname === '/__login' && request.method === 'POST') {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (tooMany(ip) || (await edgeLimited(env, ip))) return htmlResponse(page('slow'), 429);
    let password = '';
    try {
      const form = await request.formData();
      password = String(form.get('password') || '').slice(0, 512);
    } catch { /* ignore */ }
    // Trimmed on both sides: piping a secret through PowerShell/wrangler can add
    // a trailing newline, which must not lock the owner out.
    if (!(await passwordMatches(env, password))) return htmlResponse(page('bad'), 401);
    const token = await issueToken(env);
    return new Response(null, {
      status: 302,
      headers: {
        Location: '/',
        'Cache-Control': 'no-store',
        'Set-Cookie': COOKIE + '=' + token + '; Path=/; Max-Age=' + SESSION_DAYS * 24 * 3600 + '; HttpOnly; Secure; SameSite=Lax',
      },
    });
  }

  if (await tokenValid(env, cookieFrom(request))) {
    if (url.pathname === '/api/rumi') return rumiProxy(url);
    return env.ASSETS.fetch(request);
  }

  return htmlResponse(page(null), 401);
}

export default {
  async fetch(request, env) {
    return secured(await handle(request, env));
  },
};
