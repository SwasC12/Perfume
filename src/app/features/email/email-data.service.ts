import { Injectable, computed, inject, signal } from '@angular/core';
import {
  Unsubscribe, addDoc, collection, deleteDoc, doc, onSnapshot, setDoc, updateDoc,
} from 'firebase/firestore';
import { getAuthInstance, getDb } from '../../firebase';
import { ShopAdminService } from '../../shop-admin.service';
import { CustomerProfile } from '../../models';
import { EmailBlock, EmailBrand, EmailTemplate, Vars, normalizeBrand, normalizeTemplate } from './render';

/** The shop Worker (sends through Amazon SES). Admin calls carry the Firebase ID token. */
const API = 'https://kauafragrances.co.za/api';

export type NewsletterStatus = 'draft' | 'scheduled' | 'sending' | 'sent';
export type NewsletterAudience = 'subscribers' | 'selected' | 'all';
/** 'custom': one-off emails (apology, notice) to everyone or chosen customers, listed apart from newsletters. */
export type EmailKind = 'newsletter' | 'custom';
export interface PickedRecipient { uid: string; name: string }
/** The Worker sends to at most this many hand-picked customers per email. */
export const MAX_PICKED = 500;

export interface Newsletter {
  id: string;
  subject: string;
  preheader: string;
  blocks: EmailBlock[];
  status: NewsletterStatus;
  kind?: EmailKind;
  /** Who gets it: everyone who opted in (default), only the customers picked by hand, or every customer ("all"). */
  audience?: NewsletterAudience;
  /** Customers picked by hand (audience "selected"); the Worker mails each at their account email. */
  pickedRecipients?: PickedRecipient[];
  scheduledAt?: number | null;
  sentAt?: number | null;
  recipients?: number;
  stats?: { sent: number; failed: number; batches?: number };
  sendErrors?: string[];
  /** While sending: last subscriber uid handled, lease end (ms), note (e.g. paused by a limit), emails per run. */
  sendCursor?: string | null;
  sendLeaseUntil?: number;
  sendNote?: string;
  perRun?: number;
  createdAt: number;
  updatedAt: number;
}

export interface SendResult {
  ok: boolean; error?: string; recipients?: number; stats?: { sent: number; failed: number };
  /** Newsletter: 'sending' while the cron sends the rest, 'sent' when done. */
  status?: NewsletterStatus; sent?: number; total?: number;
}

/** GET /api/email/usage — emails counted by the Worker's spend guard (SAST day / month). */
export interface EmailUsage {
  today: number; month: number; dailyLimit: number; monthlyLimit: number;
  /** The most the limits can be set to (hard maximums in the shop server's code). */
  dailyCeiling?: number; monthlyCeiling?: number;
  lastBlocked: { at: number; reason: string; kind: string } | null;
}

/** Firestore rejects `undefined` values: drop them. */
function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/**
 * Email templates (emailTemplates/{key}, shop brand in emailTemplates/_brand)
 * and newsletters (newsletters/{id}). A missing template doc means the Worker
 * sends its built-in email ("default").
 */
@Injectable({ providedIn: 'root' })
export class EmailDataService {
  private shop = inject(ShopAdminService);

  readonly templates = signal<Map<string, EmailTemplate>>(new Map());
  readonly brand = signal<Partial<EmailBrand> | null>(null);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

  readonly newsletters = signal<Newsletter[]>([]);
  readonly newslettersLoaded = signal(false);

  private unsubT?: Unsubscribe;
  private unsubN?: Unsubscribe;

  /** Customers who opted in to the newsletter (one per email). */
  readonly subscribers = computed(() => {
    const seen = new Set<string>();
    const out: CustomerProfile[] = [];
    for (const c of this.shop.customers()) {
      if ((c as CustomerProfile & { newsletter?: unknown }).newsletter !== true) continue;
      const email = String(c.email || '').trim().toLowerCase();
      if (!email || seen.has(email)) continue;
      seen.add(email);
      out.push(c);
    }
    return out;
  });

  start(): void {
    if (this.unsubT) return;
    this.unsubT = onSnapshot(
      collection(getDb(), 'emailTemplates'),
      (snap) => {
        const map = new Map<string, EmailTemplate>();
        let brand: Partial<EmailBrand> | null = null;
        for (const d of snap.docs) {
          const data = d.data() as Record<string, unknown>;
          if (d.id === '_brand') { brand = normalizeBrand(data['brand']); continue; }
          const t = normalizeTemplate(data);
          if (t) map.set(d.id, t);
        }
        this.templates.set(map);
        this.brand.set(brand);
        this.loaded.set(true);
        this.error.set(null);
      },
      (e) => {
        console.error(e);
        this.error.set('Could not load email templates.');
        this.loaded.set(true);
        this.unsubT = undefined;
      },
    );
  }

  startNewsletters(): void {
    if (this.unsubN) return;
    this.unsubN = onSnapshot(
      collection(getDb(), 'newsletters'),
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as Partial<Newsletter>;
          return {
            subject: '', preheader: '', blocks: [], status: 'draft', createdAt: 0, updatedAt: 0,
            ...data, id: d.id,
          } as Newsletter;
        });
        list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        this.newsletters.set(list);
        this.newslettersLoaded.set(true);
      },
      (e) => {
        console.error(e);
        this.error.set('Could not load newsletters.');
        this.newslettersLoaded.set(true);
        this.unsubN = undefined;
      },
    );
  }

  // ---------------------------------------------------------------- writes

  async saveTemplate(key: string, t: EmailTemplate): Promise<void> {
    await setDoc(doc(getDb(), 'emailTemplates', key), clean({
      key, subject: t.subject, preheader: t.preheader || '', blocks: t.blocks,
      ...(t.brand && Object.keys(t.brand).length ? { brand: t.brand } : {}),
      updatedAt: Date.now(),
    }));
  }

  /** Delete the saved template: the Worker goes back to its built-in email. */
  async removeTemplate(key: string): Promise<void> {
    await deleteDoc(doc(getDb(), 'emailTemplates', key));
  }

  async saveBrand(brand: Partial<EmailBrand>): Promise<void> {
    await setDoc(doc(getDb(), 'emailTemplates', '_brand'), clean({ brand, updatedAt: Date.now() }));
  }

  async createNewsletter(seed: Pick<Newsletter, 'subject' | 'preheader' | 'blocks'> & Partial<Pick<Newsletter, 'audience' | 'pickedRecipients' | 'kind'>>): Promise<string> {
    const now = Date.now();
    const ref = await addDoc(collection(getDb(), 'newsletters'), clean({
      subject: seed.subject, preheader: seed.preheader, blocks: seed.blocks,
      status: 'draft', scheduledAt: null, createdAt: now, updatedAt: now,
    }));
    return ref.id;
  }

  async saveNewsletter(id: string, patch: Partial<Omit<Newsletter, 'id'>>): Promise<void> {
    await updateDoc(doc(getDb(), 'newsletters', id), clean({ ...patch, updatedAt: Date.now() }));
  }

  async deleteNewsletter(id: string): Promise<void> {
    await deleteDoc(doc(getDb(), 'newsletters', id));
  }

  // ---------------------------------------------------------------- Worker calls

  adminEmail(): string {
    try { return getAuthInstance().currentUser?.email || ''; } catch { return ''; }
  }

  private async post(path: string, body: unknown): Promise<SendResult & Record<string, unknown>> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      const user = getAuthInstance().currentUser;
      if (user) headers['Authorization'] = 'Bearer ' + (await user.getIdToken());
    } catch { /* the Worker will refuse */ }
    try {
      const res = await fetch(API + path, { method: 'POST', headers, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) return { ...data, ok: false, error: String(data['error'] || 'Request failed (' + res.status + ')') };
      return { ...data, ok: data['ok'] !== false };
    } catch {
      return { ok: false, error: 'No connection to the shop server.' };
    }
  }

  /** Send one system email (unsaved editor content) with sample data to `to`. */
  sendTemplateTest(key: string, template: EmailTemplate, sampleData: Vars, to: string): Promise<SendResult> {
    return this.post('/email/test', { key, template: clean(template), sampleData: clean(sampleData), to });
  }

  sendNewsletterTest(template: EmailTemplate, to: string): Promise<SendResult> {
    return this.post('/email/test', { kind: 'newsletter', template: clean(template), to });
  }

  /** Change the daily / monthly email caps (the shop server enforces them straight away). */
  setLimits(daily: number, monthly: number): Promise<SendResult & Record<string, unknown>> {
    return this.post('/email/limits', { daily, monthly });
  }

  sendNewsletter(id: string): Promise<SendResult> {
    return this.post('/newsletter/send', { newsletterId: id });
  }

  /** Emails sent today / this month and the limits. Null when the Worker can't be reached. */
  async usage(): Promise<EmailUsage | null> {
    const headers: Record<string, string> = {};
    try {
      const user = getAuthInstance().currentUser;
      if (user) headers['Authorization'] = 'Bearer ' + (await user.getIdToken());
    } catch { /* the Worker will refuse */ }
    try {
      const res = await fetch(API + '/email/usage', { headers });
      if (!res.ok) return null;
      return (await res.json()) as EmailUsage;
    } catch {
      return null;
    }
  }
}
