import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

/** Native helpers implemented in android/.../KfDevicePlugin.java. */
interface KfDevicePlugin {
  setTriggerEnabled(opts: { enabled: boolean }): Promise<void>;
  shareToWhatsApp(opts: { path: string; phone?: string; text?: string }): Promise<void>;
  openWhatsAppChat(opts: { phone: string; text?: string }): Promise<void>;
  addListener(event: 'trigger', fn: (e: { key: 'up' | 'down'; action?: 'press' | 'release' }) => void): Promise<PluginListenerHandle>;
}

const KfDevice = registerPlugin<KfDevicePlugin>('KfDevice');
export const isAndroidApp = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

/** Volume keys are only captured while at least one subscriber wants them. */
let subscribers = 0;

/**
 * Volume keys → scan trigger. `fn` runs when a key is pressed; the optional
 * `onRelease` runs when it is let go (hold-to-scan, like a handheld trigger).
 * Returns an unsubscribe function.
 */
export async function onHardwareTrigger(fn: () => void, onRelease?: () => void): Promise<() => void> {
  if (!isAndroidApp()) return () => {};
  try {
    subscribers++;
    if (subscribers === 1) await KfDevice.setTriggerEnabled({ enabled: true });
    const handle = await KfDevice.addListener('trigger', (e) => {
      if (e?.action === 'release') onRelease?.();
      else fn();
    });
    let done = false;
    return () => {
      if (done) return;
      done = true;
      void handle.remove();
      subscribers = Math.max(0, subscribers - 1);
      if (subscribers === 0) void KfDevice.setTriggerEnabled({ enabled: false }).catch(() => {});
    };
  } catch {
    return () => {};
  }
}

/** South African numbers → international digits (0821234567 → 27821234567). */
export function waDigits(phone: string | null | undefined): string {
  let d = String(phone || '').replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0') && d.length === 10) d = '27' + d.slice(1);
  if (d.length === 9 && /^[6-8]/.test(d)) d = '27' + d;
  return d;
}

/** Open the customer's WhatsApp chat with a file attached (APK only). */
export async function whatsappFile(path: string, phone: string, text: string): Promise<boolean> {
  if (!isAndroidApp()) return false;
  await KfDevice.shareToWhatsApp({ path, phone: waDigits(phone), text });
  return true;
}

/** Resolves true when the app comes back to the foreground, false after `ms`. */
function nextResume(ms: number): { promise: Promise<boolean>; cancel: () => void } {
  let handle: PluginListenerHandle | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done: (v: boolean) => void = () => {};
  const promise = new Promise<boolean>((resolve) => {
    done = (v) => { clearTimeout(timer); void handle?.remove(); resolve(v); };
    timer = setTimeout(() => done(false), ms);
    void CapApp.addListener('resume', () => done(true)).then((h) => { handle = h; });
  });
  return { promise, cancel: () => done(false) };
}

/**
 * Customer not saved as a contact? WhatsApp only drops a shared file straight into chats that already
 * exist. So: 1) open the chat by number (works for anyone) with the message typed in; 2) when the
 * admin comes back to the app, `ask` whether to attach the PDF, which then goes into that chat.
 */
export async function whatsappChatThenFile(path: string, phone: string, text: string, ask: () => Promise<boolean>): Promise<'whatsapp' | 'cancelled'> {
  const digits = waDigits(phone);
  const back = nextResume(15 * 60 * 1000);
  try {
    await KfDevice.openWhatsAppChat({ phone: digits, text });
  } catch (e) {
    back.cancel();
    throw e;
  }
  if (!(await back.promise)) return 'cancelled';
  if (!(await ask())) return 'cancelled';
  await KfDevice.shareToWhatsApp({ path, phone: digits });
  return 'whatsapp';
}
