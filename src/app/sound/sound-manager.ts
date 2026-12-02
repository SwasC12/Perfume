/**
 * SoundManager — one central audio/haptic engine for the whole back office.
 *
 * Sounds are pre-rendered WAV files (see scripts/gen-sounds.mjs) decoded once
 * into AudioBuffers, so playback is immediate and never touches the network
 * after first load. Nothing here depends on being online or on a plugin.
 */
export type Cue =
  | 'scanSuccess'
  | 'scanError'
  | 'duplicate'
  | 'stockReceived'
  | 'orderCompleted'
  | 'orderDispatched'
  | 'lowStock'
  | 'confirm'
  | 'notify'
  | 'button'
  // everyday actions (softer, warmer)
  | 'sale'
  | 'add'
  | 'remove'
  | 'delete'
  | 'saved'
  | 'sent'
  | 'select'
  | 'warning'
  | 'celebrate'
  | 'open';

const FILES: Record<Cue, string> = {
  scanSuccess: 'sounds/scanner_success.wav',
  scanError: 'sounds/scanner_error.wav',
  duplicate: 'sounds/scanner_duplicate.wav',
  stockReceived: 'sounds/stock_received.wav',
  orderCompleted: 'sounds/order_completed.wav',
  orderDispatched: 'sounds/order_dispatched.wav',
  lowStock: 'sounds/low_stock.wav',
  confirm: 'sounds/ui_confirm.wav',
  notify: 'sounds/notification_general.wav',
  button: 'sounds/button_tap.wav',
  sale: 'sounds/ui_sale.wav',
  add: 'sounds/ui_add.wav',
  remove: 'sounds/ui_remove.wav',
  delete: 'sounds/ui_delete.wav',
  saved: 'sounds/ui_saved.wav',
  sent: 'sounds/ui_sent.wav',
  select: 'sounds/ui_select.wav',
  warning: 'sounds/ui_warning.wav',
  celebrate: 'sounds/ui_celebrate.wav',
  open: 'sounds/ui_open.wav',
};

/** Everyday action sounds play a little softer than scanner/notification cues. */
const SOFT: Cue[] = ['add', 'remove', 'select', 'open', 'delete', 'saved', 'sent', 'warning'];

const VIBRATION: Record<Cue, number | number[]> = {
  scanSuccess: 40,
  scanError: [35, 60, 35],
  duplicate: 20,
  stockReceived: 90,
  orderCompleted: [35, 50, 35],
  orderDispatched: 60,
  lowStock: 120,
  confirm: 15,
  notify: [30, 60, 30],
  button: 10,
  sale: [40, 40, 80],
  add: 12,
  remove: 8,
  delete: [20, 40, 20],
  saved: 18,
  sent: 15,
  select: 15,
  warning: [25, 50, 25],
  celebrate: [30, 40, 30, 40, 90],
  open: 0,
};

export type BeepTone = 'classic' | 'high' | 'low' | 'chirp';
export const BEEP_TONES: { key: BeepTone; label: string }[] = [
  { key: 'classic', label: 'Classic' },
  { key: 'high', label: 'High' },
  { key: 'low', label: 'Low' },
  { key: 'chirp', label: 'Chirp' },
];
const TONE_FILES: Record<BeepTone, string> = {
  classic: 'sounds/scanner_success.wav',
  high: 'sounds/scanner_success_high.wav',
  low: 'sounds/scanner_success_low.wav',
  chirp: 'sounds/scanner_success_chirp.wav',
};

const KEY = 'kf.sound.v1';

export interface SoundPrefs {
  master: boolean;
  volume: number;
  cues: Record<Cue, boolean>;
  vibration: boolean;
  vibrateScanner: boolean;
  vibrateNotifications: boolean;
  buttonSound: boolean;
  continuousScan: boolean;
  /** Decode beep, like a handheld scanner's decode-tone setting. */
  beepTone: BeepTone;
  /** Use the phone volume keys as a scan trigger (APK only). */
  volumeTrigger: boolean;
  /** Volume key anywhere in the app scans into the focused text field. */
  fieldTrigger: boolean;
}

function defaults(): SoundPrefs {
  return {
    master: true,
    volume: 0.85,
    cues: {
      scanSuccess: true,
      scanError: true,
      duplicate: true,
      stockReceived: true,
      orderCompleted: true,
      orderDispatched: true,
      lowStock: true,
      confirm: true,
      notify: true,
      button: false,
      sale: true,
      add: true,
      remove: true,
      delete: true,
      saved: true,
      sent: true,
      select: true,
      warning: true,
      celebrate: true,
      open: true,
    },
    vibration: true,
    vibrateScanner: true,
    vibrateNotifications: true,
    buttonSound: false,
    continuousScan: true,
    beepTone: 'classic',
    volumeTrigger: true,
    fieldTrigger: false,
  };
}

class SoundManagerImpl {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loading: Promise<void> | null = null;
  private lastAt = new Map<Cue, number>();
  private prefs: SoundPrefs = defaults();

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<SoundPrefs>;
        this.prefs = {
          ...defaults(),
          ...saved,
          cues: { ...defaults().cues, ...(saved.cues ?? {}) },
        };
      }
    } catch {
      /* corrupted prefs fall back to defaults */
    }
  }

  get settings(): SoundPrefs {
    return this.prefs;
  }

  save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.prefs));
    } catch {
      /* storage can be unavailable in private mode */
    }
  }

  set<K extends keyof SoundPrefs>(key: K, value: SoundPrefs[K]): void {
    this.prefs[key] = value;
    this.save();
  }

  setCue(cue: Cue, on: boolean): void {
    this.prefs.cues[cue] = on;
    this.save();
  }

  /** Must be called from a user gesture once (mobile audio unlock). */
  async unlock(): Promise<void> {
    const ctx = this.context();
    if (ctx && ctx.state === 'suspended') {
      try { await ctx.resume(); } catch { /* ignore */ }
    }
    void this.preload();
  }

  /** Decode every sound once, in the background. */
  private fileFor(cue: Cue): string {
    return cue === 'scanSuccess' ? TONE_FILES[this.prefs.beepTone] ?? FILES.scanSuccess : FILES[cue];
  }

  /** Decode every sound once, in the background. */
  async preload(): Promise<void> {
    if (this.loading) return this.loading;
    const ctx = this.context();
    if (!ctx) return;
    const files = Array.from(new Set([...Object.values(FILES), ...Object.values(TONE_FILES)]));
    this.loading = (async () => {
      await Promise.all(files.map(async (file) => {
        if (this.buffers.has(file)) return;
        try {
          const res = await fetch(file);
          if (!res.ok) return;
          this.buffers.set(file, await ctx.decodeAudioData((await res.arrayBuffer()).slice(0)));
        } catch {
          /* a missing file must never break the app */
        }
      }));
    })();
    return this.loading;
  }

  private context(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  /** Play one cue. Silently no-ops when disabled or unloaded. */
  play(cue: Cue): void {
    if (!this.prefs.master) return;
    if (cue === 'button' && !this.prefs.buttonSound) return;
    if (!this.prefs.cues[cue]) return;

    // Guard against the same cue retriggering within one animation frame burst.
    const now = performance.now();
    if ((this.lastAt.get(cue) ?? 0) + 90 > now) return;
    this.lastAt.set(cue, now);

    const ctx = this.context();
    const buffer = this.buffers.get(this.fileFor(cue));
    if (!ctx || !buffer) {
      this.loading = null;
      void this.preload();
      return;
    }
    try {
      if (ctx.state === 'suspended') void ctx.resume();
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = buffer;
      // Scanner cues stay loud; notifications sit slightly back so a scan beep
      // is never buried by a chime.
      const base = cue === 'scanSuccess' || cue === 'scanError' ? 1 : SOFT.includes(cue) ? 0.6 : 0.85;
      gain.gain.value = Math.max(0, Math.min(1, this.prefs.volume)) * base;
      src.connect(gain).connect(ctx.destination);
      src.start();
    } catch {
      /* never let audio break a workflow */
    }
  }

  /** Haptics: native patterns where supported, silently ignored otherwise. */
  vibrate(cue: Cue): void {
    if (!this.prefs.vibration) return;
    const isScan = cue === 'scanSuccess' || cue === 'scanError' || cue === 'duplicate';
    if (isScan && !this.prefs.vibrateScanner) return;
    if (!isScan && !this.prefs.vibrateNotifications) return;
    const pattern = VIBRATION[cue];
    if (!pattern) return;
    try {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(pattern as number | number[]);
      }
    } catch {
      /* ignore */
    }
  }

  /** Convenience: cue + haptic in one call. */
  feedback(cue: Cue): void {
    this.play(cue);
    this.vibrate(cue);
  }
}

export const SoundManager = new SoundManagerImpl();
