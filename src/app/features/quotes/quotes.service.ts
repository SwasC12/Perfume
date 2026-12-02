import { Injectable, computed, inject, signal } from '@angular/core';
import {
  Unsubscribe, arrayUnion, collection, deleteDoc, doc, getDoc, onSnapshot, runTransaction, setDoc, updateDoc,
} from 'firebase/firestore';
import { getDb } from '../../firebase';
import { ShopAdminService } from '../../shop-admin.service';
import { PromotionsService } from '../../promotions/promotions.service';
import type { PromoResult, Promotion } from '../../promotions/engine';
import { Quote, QuoteHistoryEntry, QuoteStatus } from '../../models';

/** A quote before it has an id / number. */
export type QuoteDraft = Omit<Quote, 'id' | 'number' | 'createdAt' | 'updatedAt' | 'history'> & { history?: QuoteHistoryEntry[] };

/** How long a write may wait for the server before we call it "saved on this device". */
const ACK_MS = 6000;

/**
 * Quotes (quotes/{id}): priced by the same promotion engine as the till, but
 * they never touch stock or promotion counts until they are converted into an
 * order (orders/quote-{id}, written through PromotionsService.commitSale so the
 * order and its promotion redemption land together).
 */
@Injectable({ providedIn: 'root' })
export class QuotesService {
  private shop = inject(ShopAdminService);
  private promos = inject(PromotionsService);

  readonly quotes = signal<Quote[]>([]);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  private unsub?: Unsubscribe;

  readonly byId = computed(() => new Map(this.quotes().map((q) => [q.id, q])));

  /** Live listener (idempotent; started by the quote screens). */
  start(): void {
    if (this.unsub) return;
    this.unsub = onSnapshot(
      collection(getDb(), 'quotes'),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...(d.data() as Omit<Quote, 'id'>), id: d.id }) as Quote);
        list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        this.quotes.set(list);
        this.loaded.set(true);
        this.error.set(null);
      },
      (e) => {
        console.error(e);
        this.error.set('Could not load quotes.');
        this.loaded.set(true);
        this.unsub = undefined;
      },
    );
  }

  // ------------------------------------------------------------- writes

  /** Create a quote with the next Q-0001 style number. */
  async create(data: QuoteDraft, note = 'Created'): Promise<{ id: string; number: string; synced: boolean }> {
    const db = getDb();
    const ref = doc(collection(db, 'quotes'));
    const number = await this.nextNumber();
    const now = Date.now();
    const q: Omit<Quote, 'id'> = {
      ...data,
      number,
      createdAt: now,
      updatedAt: now,
      history: [...(data.history || []), { at: now, status: data.status, note }],
    };
    const synced = await settle(setDoc(ref, clean(q)));
    return { id: ref.id, number, synced };
  }

  /** Replace the editable parts of a quote. */
  async save(id: string, patch: Partial<Quote>, note?: string, status?: QuoteStatus): Promise<boolean> {
    const now = Date.now();
    const data: Record<string, any> = { ...clean(patch), updatedAt: now }; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (note && status) data['history'] = arrayUnion(clean({ at: now, status, note }));
    return settle(updateDoc(doc(getDb(), 'quotes', id), data));
  }

  async setStatus(q: Quote, status: QuoteStatus, extra: Partial<Quote> = {}, note?: string): Promise<boolean> {
    return this.save(q.id, { ...extra, status }, note || label(status), status);
  }

  async remove(q: Quote): Promise<void> {
    await settle(deleteDoc(doc(getDb(), 'quotes', q.id)));
  }

  /** A fresh draft with the same lines, customer and terms. */
  async duplicate(q: Quote, validDays = 14): Promise<{ id: string; number: string; synced: boolean }> {
    const draft: QuoteDraft = {
      status: 'draft',
      customer: q.customer ? { ...q.customer } : null,
      customerKey: q.customerKey ?? null,
      items: q.items.map((i) => ({ ...i })),
      subtotal: q.subtotal, discount: q.discount, promotion: q.promotion ?? null, code: q.code ?? null,
      promoResult: q.promoResult ?? null, promotionDef: q.promotionDef ?? null,
      deliveryMethod: q.deliveryMethod, deliveryFee: q.deliveryFee, total: q.total,
      validUntil: endOfDay(Date.now() + validDays * 86400000),
      notes: q.notes || '',
      sentAt: null, acceptedAt: null, paidAt: null, paymentMethod: null, orderId: null, orderReference: null, stockDone: false,
    };
    return this.create(draft, `Duplicated from ${q.number}`);
  }

  // --------------------------------------------------------- conversion

  /**
   * Paid quote → order orders/quote-{id} (fixed id: retries never duplicate).
   * Order + promotion redemption in one transaction, then the public status
   * doc, then stock (ticked off on the quote so it is never taken twice).
   */
  async convert(q: Quote): Promise<{ orderId: string; overLimit: boolean }> {
    const db = getDb();
    const orderId = 'quote-' + q.id;
    const now = Date.now();

    let reference = q.orderReference || '';
    if (!reference) {
      reference = await this.freshReference();
      await updateDoc(doc(db, 'quotes', q.id), { orderReference: reference, updatedAt: now });
    }

    const applied = (q.promoResult as PromoResult | null) || null;
    const promotion: Promotion | null = applied
      ? this.promos.all().find((p) => p.id === applied.promotionId) ?? ((q.promotionDef as Promotion | null) || null)
      : null;
    const waived = applied?.deliveryWaived || 0;
    const c = q.customer;
    const order: Record<string, unknown> = {
      reference, uid: c?.uid || null, channel: 'pos', source: 'quote', quoteId: q.id, quoteNumber: q.number,
      paymentMethod: q.paymentMethod || 'cash',
      customer: { name: c?.name?.trim() || 'Walk-in', email: c?.email?.trim() || '', phone: c?.phone?.trim() || '', note: q.notes?.trim() || undefined },
      customerKey: q.customerKey || null,
      deliveryMethod: q.deliveryMethod || 'collection',
      deliveryFee: Math.max(0, (q.deliveryMethod === 'delivery' ? Number(q.deliveryFee) || 0 : 0) - waived),
      subtotal: q.subtotal,
      ...this.promos.orderFields(applied),
      items: q.items, total: q.total,
      status: 'paid', stage: 'placed',
      paidAt: q.paidAt || now, createdAt: now, updatedAt: now,
      stockReserved: true,
    };

    const res = await this.promos.commitSale({
      orderRef: doc(db, 'orders', orderId),
      order,
      applied: promotion ? applied : null,
      promotion,
      customer: q.customerKey || null,
      channel: 'pos',
      enforce: false,
    });

    try {
      await setDoc(doc(db, 'orderStatus', reference), { reference, status: 'paid', total: q.total, createdAt: now, updatedAt: now }, { merge: true });
    } catch { /* non-fatal: only the public order-status page uses it */ }

    // Re-read: another device may have finished the stock step already.
    const fresh = await getDoc(doc(db, 'quotes', q.id)).catch(() => null);
    const stockDone = fresh?.exists() ? !!(fresh.data() as Quote).stockDone : !!q.stockDone;
    if (!stockDone) {
      await this.shop.decrementStockForOrder(q.items);
      await updateDoc(doc(db, 'quotes', q.id), { stockDone: true, updatedAt: Date.now() });
    }

    await updateDoc(doc(db, 'quotes', q.id), {
      status: 'converted', orderId, updatedAt: Date.now(),
      history: arrayUnion({ at: Date.now(), status: 'converted', note: `Order ${reference}` }),
    });
    return { orderId, overLimit: !!res.overLimit };
  }

  // ------------------------------------------------------------ helpers

  /** Q-0001 from counters/quotes; Q-X… (random) when the server can't be reached. */
  private async nextNumber(): Promise<string> {
    const db = getDb();
    const random = () => 'Q-X' + Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => CHARS[b % CHARS.length]).join('');
    if (!navigator.onLine) return random();
    try {
      const n = await Promise.race([
        runTransaction(db, async (tx) => {
          const ref = doc(db, 'counters', 'quotes');
          const s = await tx.get(ref);
          const next = (s.exists() ? Number((s.data() as { next?: number }).next) || 0 : 0) + 1;
          tx.set(ref, { next, updatedAt: Date.now() }, { merge: true });
          return next;
        }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), ACK_MS)),
      ]);
      return 'Q-' + String(n).padStart(4, '0');
    } catch {
      return random();
    }
  }

  /** KF-XXXXX order reference that isn't used yet. */
  private async freshReference(): Promise<string> {
    const pick = () => 'KF-' + Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => CHARS[b % CHARS.length]).join('');
    let reference = pick();
    for (let i = 0; i < 5; i++) {
      try {
        if (!(await getDoc(doc(getDb(), 'orderStatus', reference))).exists()) break;
      } catch { break; }
      reference = pick();
    }
    return reference;
  }
}

const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Wait for the server, but not forever: offline writes stay queued on the device. */
async function settle(p: Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const r = await Promise.race([
    p.then(() => true),
    new Promise<false>((res) => { timer = setTimeout(() => res(false), ACK_MS); }),
  ]);
  clearTimeout(timer);
  return r;
}

/** Firestore rejects undefined; drop them (deep). */
function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (_k, x) => (x === undefined ? undefined : x)));
}

export function endOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function label(s: QuoteStatus): string {
  return ({ draft: 'Draft', sent: 'Sent to customer', accepted: 'Accepted', paid: 'Payment recorded', converted: 'Converted to order', expired: 'Expired', cancelled: 'Cancelled' } as Record<QuoteStatus, string>)[s];
}
