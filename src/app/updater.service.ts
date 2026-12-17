import { Injectable, NgZone, inject, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { getAuthInstance } from './firebase';
import { APP_BUILD } from './version';
import { UPDATE_PUBLIC_KEY } from './update-key';

/**
 * Over-the-air updates for the Android app (scripts/release-update.mjs + /updates/* on the admin Worker).
 *
 *  - Screens (the web bundle): downloaded quietly in the background, verified, and used from the next
 *    launch. "Restart now" applies it straight away. If a new bundle fails to start, the updater rolls
 *    back to the last good one by itself (notifyAppReady below).
 *  - Native changes (a new APK): the app offers a one-tap download; Android's installer does the rest.
 *
 * An update is accepted only when the manifest's ECDSA signature matches the key built into this app
 * and the zip's SHA-256 matches the signed value (checked natively by the updater).
 */
const BASE = 'https://admin.kauafragrances.co.za/updates/';
const CHECK_EVERY_MS = 15 * 60 * 1000;

interface Payload {
  build: number;
  version: string;
  label: string;
  zip: string;
  size: number;
  sha256: string;
  minNative: number;
  apk: { versionCode: number; versionName: string; parts: number; size: number; sha256: string } | null;
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function verified(manifest: { payload?: unknown; sig?: unknown }): Promise<Payload | null> {
  if (typeof manifest.payload !== 'string' || typeof manifest.sig !== 'string') return null;
  const key = await crypto.subtle.importKey('spki', b64ToBytes(UPDATE_PUBLIC_KEY), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64ToBytes(manifest.sig), new TextEncoder().encode(manifest.payload));
  if (!ok) return null;
  const p = JSON.parse(manifest.payload) as Payload;
  if (!Number.isInteger(p.build) || !/^web-\d{1,9}\.zip$/.test(p.zip) || !/^[0-9a-f]{64}$/.test(p.sha256)) return null;
  return p;
}

@Injectable({ providedIn: 'root' })
export class UpdaterService {
  private zone = inject(NgZone);

  /** A new version of the screens is downloaded and will be used from the next launch. */
  readonly ready = signal<{ id: string; label: string } | null>(null);
  /** A newer APK is available (native change). */
  readonly apk = signal<{ versionName: string } | null>(null);
  readonly status = signal<string>('');
  readonly busy = signal(false);

  private started = false;
  private lastCheck = 0;

  get supported(): boolean { return Capacitor.isNativePlatform(); }

  /** Call once at startup (before sign-in): confirms this bundle works, so it is not rolled back. */
  start(): void {
    if (this.started || !this.supported) return;
    this.started = true;
    void CapacitorUpdater.notifyAppReady().catch(() => {});
    void CapApp.addListener('resume', () => void this.check());
  }

  /** Look for an update (throttled unless `force`). Needs the admin to be signed in. */
  async check(force = false): Promise<void> {
    if (!this.supported || this.busy()) return;
    if (!force && Date.now() - this.lastCheck < CHECK_EVERY_MS) return;
    const user = getAuthInstance().currentUser;
    if (!user) return;
    this.lastCheck = Date.now();
    this.busy.set(true);
    try {
      const token = encodeURIComponent(await user.getIdToken());
      const res = await fetch(BASE + 'manifest.json?t=' + token, { cache: 'no-store' });
      if (!res.ok) { this.set('Update check failed (' + res.status + ').'); return; }
      const p = await verified(await res.json());
      if (!p) { this.set('Update rejected: the signature did not match.'); return; }

      const native = Number((await CapApp.getInfo()).build) || 0;
      if (p.apk && p.apk.versionCode > native) this.zone.run(() => this.apk.set({ versionName: p.apk!.versionName }));
      if (native < (p.minNative || 0)) { this.set('Install the new app version first.'); return; }
      if (p.build <= APP_BUILD) { this.set('Up to date (' + p.label + ').'); return; }

      const version = String(p.build);
      const list = await CapacitorUpdater.list();
      let bundle = list.bundles.find((b) => b.version === version && b.status !== 'error');
      if (!bundle) {
        this.set('Downloading ' + p.label + '…');
        bundle = await CapacitorUpdater.download({ url: BASE + p.zip + '?t=' + token, version, checksum: p.sha256 });
      }
      await CapacitorUpdater.next({ id: bundle.id });
      this.zone.run(() => this.ready.set({ id: bundle!.id, label: p.label }));
      this.set(p.label + ' is ready. It is used from the next launch.');
    } catch (e) {
      this.set('Update check failed: ' + String((e as Error)?.message || e).slice(0, 120));
    } finally {
      this.zone.run(() => this.busy.set(false));
    }
  }

  /** Switch to the downloaded version now (reloads the app). */
  async applyNow(): Promise<void> {
    const r = this.ready();
    if (r) await CapacitorUpdater.set({ id: r.id });
  }

  /** Download the new APK in the browser; Android then offers to install it. */
  async installApk(): Promise<void> {
    const user = getAuthInstance().currentUser;
    if (!user) return;
    const url = BASE + 'app.apk?t=' + encodeURIComponent(await user.getIdToken(true));
    await Browser.open({ url });
  }

  private set(msg: string): void { this.zone.run(() => this.status.set(msg)); }
}
