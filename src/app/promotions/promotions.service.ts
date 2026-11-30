import { Injectable, computed, inject, signal } from '@angular/core';
import {
  collection, deleteDoc, doc, DocumentReference, getDoc, onSnapshot, runTransaction, setDoc, Unsubscribe, updateDoc,
} from 'firebase/firestore';
import { getDb } from '../firebase';
import { ShopAdminService } from '../shop-admin.service';
import { Discount, Order, OrderPromotion, Product, ProductSizeKey, sizeOptions } from '../models';
import {
  CartLine, Channel, CustomerFacts, Promotion, PromoResult, customerKey, fromLegacyDiscount, giftKey,
  legacyPromotionId, redemptionId, usageId, LegacyDiscount,
} from './engine';

/** What a till/checkout knows about who is buying. */
export interface BuyerIdentity { uid?: string | null; email?: string | null; phone?: string | null; name?: string | null }

/**
 * Admin-side promotions: live definitions, the old discount codes (read
 * through the engine's legacy converter — unchanged in Firestore), customer
 * history for customer rules, and transactional redemption recording.
 *
 * The maths lives in ./engine.ts (generated copy of the shared engine).
 */
@Injectable({ providedIn: 'root' })
export class PromotionsService {
  private shop = inject(ShopAdminService);

  /** New-style promotions (promotions/{id}). */
  readonly promotions = signal<Promotion[]>([]);
  readonly loaded = signal(false);
  private unsub?: Unsubscribe;

  /** Every promotion the engine should consider: new ones + old codes. */
  readonly all = computed<Promotion[]>(() => [
    ...this.promotions(),
    ...this.shop.discounts().map((d) => fromLegacyDiscount(d as unknown as LegacyDiscount)),
  ]);

  start(): void {
    if (this.unsub) return;
    this.unsub = onSnapshot(
      collection(getDb(), 'promotions'),
      (snap) => {
        this.promotions.set(snap.docs.map((d) => ({ ...(d.data() as Promotion), id: d.id })));
        this.loaded.set(true);
      },
      () => { this.promotions.set([]); this.loaded.set(true); },
    );
  }

  stop(): void {
    this.unsub?.();
    this.unsub = undefined;
    this.promotions.set([]);
    this.loaded.set(false);
  }

  // ------------------------------------------------------------------ CRUD

  /** Create or update. Coupon codes stay unique via promoCodes/{CODE}. */
  async save(p: Promotion): Promise<string> {
    const db = getDb();
    const id = p.id && !p.id.startsWith('legacy:') ? p.id : doc(collection(db, 'promotions')).id;
    const code = p.method === 'coupon' ? String(p.code || '').trim().toUpperCase() : '';
    if (p.method === 'coupon' && !/^[A-Z0-9_-]{3,30}$/.test(code)) throw new Error('Codes are 3–30 letters, numbers, - or _.');
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'promotions', id);
      const prev = await tx.get(ref);
      const prevCode = prev.exists() ? String((prev.data() as Promotion).code || '').toUpperCase() : '';
      if (code && code !== prevCode) {
        const ptr = await tx.get(doc(db, 'promoCodes', code));
        if (ptr.exists() && (ptr.data() as { promotionId: string }).promotionId !== id) throw new Error(`The code ${code} is already used by another promotion.`);
        const old = await tx.get(doc(db, 'discounts', code));
        if (old.exists()) throw new Error(`The code ${code} is already an existing discount code.`);
      }
      const data = clean({ ...p, id, code: code || null, usedCount: prev.exists() ? (prev.data() as Promotion).usedCount ?? 0 : 0, updatedAt: Date.now(), createdAt: prev.exists() ? (prev.data() as any).createdAt ?? Date.now() : Date.now() });
      tx.set(ref, data);
      if (prevCode && prevCode !== code) tx.delete(doc(db, 'promoCodes', prevCode));
      if (code) tx.set(doc(db, 'promoCodes', code), { promotionId: id, updatedAt: Date.now() });
    });
    return id;
  }

  async setState(p: Promotion, state: Promotion['state']): Promise<void> {
    if (p.legacy) {
      await updateDoc(doc(getDb(), 'discounts', String(p.code)), { active: state === 'active' });
      return;
    }
    await updateDoc(doc(getDb(), 'promotions', p.id), { state, updatedAt: Date.now() });
  }

  async remove(p: Promotion): Promise<void> {
    if (p.legacy) { await deleteDoc(doc(getDb(), 'discounts', String(p.code))); return; }
    await runTransaction(getDb(), async (tx) => {
      tx.delete(doc(getDb(), 'promotions', p.id));
      if (p.code) tx.delete(doc(getDb(), 'promoCodes', String(p.code).toUpperCase()));
    });
  }

  // -------------------------------------------------------------- customers

  /**
   * What the engine needs to know about a buyer, from the orders already in
   * memory (works offline at the till). Matches by uid, email or phone.
   */
  customerFacts(who: BuyerIdentity | null | undefined, excludeOrderId?: string): CustomerFacts | null {
    if (!who) return null;
    const key = customerKey(who);
    if (!key) return null;
    const email = String(who.email || '').trim().toLowerCase();
    const phone = digits(who.phone);
    const mine = this.shop.orders().filter((o) => {
      if (excludeOrderId && o.id === excludeOrderId) return false;
      if (who.uid && o.uid === who.uid) return true;
      if (email && String(o.customer?.email || '').trim().toLowerCase() === email) return true;
      if (phone && digits(o.customer?.phone) === phone) return true;
      return !!o.customerKey && o.customerKey === key;
    });
    const paid = mine.filter((o) => ['paid', 'fulfilled', 'shipped', 'delivered'].includes(o.status));
    const promoUses: Record<string, number> = {};
    for (const o of mine) {
      if (o.status === 'cancelled') continue;
      const ids = new Set<string>();
      for (const pr of o.promotions || []) ids.add(pr.id);
      if (o.discountCode) ids.add(legacyPromotionId(o.discountCode));
      for (const id of ids) promoUses[id] = (promoUses[id] || 0) + 1;
    }
    return {
      key,
      paidOrderCount: paid.length,
      lastPaidOrderAt: paid.reduce((m, o) => Math.max(m, o.paidAt || o.createdAt || 0), 0) || null,
      promoUses,
    };
  }

  // ------------------------------------------------------------- engine I/O

  /** A till line → engine line. */
  cartLine(product: Product, sizeKeyIn: ProductSizeKey | undefined | null, unitPrice: number, qty: number): CartLine {
    // Products without a sizes map get a made-up 'size30' from sizeOptions();
    // don't let the engine treat those bottles as 30ml.
    const sizeKey = sizeKeyIn && product.sizes?.[sizeKeyIn] ? sizeKeyIn : null;
    const s = sizeKey ? product.sizes?.[sizeKey] : null;
    const onSale = s ? Number(s.salePrice) > 0 && Number(s.salePrice) < Number(s.price) : Number(product.salePrice) > 0 && Number(product.salePrice) < Number(product.price);
    return {
      productId: product.id, name: product.name, sizeKey: sizeKey || null, size: s?.size || product.size || null,
      unitPrice, qty, gender: product.gender || null, category: product.category || null, tags: product.tags || null, onSale,
    };
  }

  /** Live stock for every promotion gift, for the engine's gift checks. */
  giftStock(): Record<string, number | null> {
    const out: Record<string, number | null> = {};
    const products = new Map(this.shop.products().map((p) => [p.id, p]));
    for (const pr of this.all()) {
      for (const g of pr.gifts || []) {
        const p = products.get(g.productId);
        if (!p) { out[giftKey(g.productId, g.sizeKey)] = 0; continue; }
        const opt = sizeOptions(p).find((o) => !g.sizeKey || o.key === g.sizeKey);
        const qty = opt ? opt.size.stockQty : p.stockQty;
        const inStock = opt ? opt.size.inStock !== false : p.inStock !== false;
        out[giftKey(g.productId, g.sizeKey)] = !inStock ? 0 : qty == null ? null : Number(qty);
      }
    }
    return out;
  }

  /** Order fields describing the applied promotion (null = none). */
  orderFields(applied: PromoResult | null, overLimit = false): { promotions: OrderPromotion[]; discountCode?: string; discountAmount?: number } {
    if (!applied) return { promotions: [] };
    return {
      promotions: [{
        id: applied.promotionId, name: applied.name, code: applied.code, method: applied.method,
        amount: applied.discount, deliveryWaived: applied.deliveryWaived || undefined, overLimit: overLimit || undefined,
      }],
      discountCode: applied.code || undefined,
      discountAmount: applied.discount || undefined,
    };
  }

  /**
   * Write a sale and its promotion redemption atomically.
   *  - enforce = true (live sale): if the promotion's total / per-customer limit
   *    was reached meanwhile, nothing is written and { ok: false } comes back,
   *    so the till can re-price without it.
   *  - enforce = false (syncing an offline sale): the money was already taken,
   *    so the sale is always written; an exceeded limit is flagged instead.
   * Fixed redemption ids make retries safe (never counted twice).
   */
  async commitSale(opts: {
    orderRef: DocumentReference;
    order: Record<string, unknown>;
    applied: PromoResult | null;
    promotion: Promotion | null;
    customer: string | null;
    channel: Channel;
    enforce: boolean;
  }): Promise<{ ok: boolean; reason?: string; overLimit?: boolean }> {
    const db = getDb();
    const { orderRef, applied, promotion, customer } = opts;
    let overLimit = false;
    let refused: string | null = null;
    await runTransaction(db, async (tx) => {
      overLimit = false;
      refused = null;
      const existing = await tx.get(orderRef);
      if (existing.exists()) {
        // Already written by an earlier attempt: report what was recorded then.
        const prev = (existing.data() as Order).promotions || [];
        overLimit = prev.some((x) => x.overLimit);
        return;
      }
      if (!applied || !promotion) {
        tx.set(orderRef, clean(opts.order));
        return;
      }
      const redRef = doc(db, 'promoRedemptions', redemptionId(orderRef.id, promotion.id));
      const promoRef = promotion.legacy ? doc(db, 'discounts', String(promotion.code)) : doc(db, 'promotions', promotion.id);
      const usageRef = customer ? doc(db, 'promoUsage', usageId(promotion.id, customer)) : null;
      const [red, pr, usage] = await Promise.all([tx.get(redRef), tx.get(promoRef), usageRef ? tx.get(usageRef) : Promise.resolve(null)]);
      if (!pr.exists()) { refused = 'This promotion no longer exists.'; if (opts.enforce) return; }
      const used = pr.exists() ? Number((pr.data() as any).usedCount) || 0 : 0;
      const total = promotion.legacy ? (pr.data() as any)?.maxUses ?? null : promotion.limits?.totalUses ?? null;
      const per = promotion.limits?.perCustomer ?? null;
      const usedByCustomer = usage && usage.exists() ? Number((usage.data() as any).count) || 0 : 0;
      if (total != null && used >= total) overLimit = true;
      if (per != null && per > 0 && customer && usedByCustomer >= per && !promotion.legacy) overLimit = true;
      if (overLimit && opts.enforce) { refused = 'This promotion has just reached its limit.'; return; }

      const fields = this.orderFields(applied, overLimit);
      tx.set(orderRef, clean({ ...opts.order, ...fields, discountCounted: promotion.legacy ? true : undefined, promotionCounted: true }));
      if (!red.exists()) {
        if (pr.exists()) tx.update(promoRef, { usedCount: used + 1 });
        tx.set(redRef, clean({
          orderId: orderRef.id, promotionId: promotion.id, code: promotion.code || null, name: promotion.name,
          channel: opts.channel, customerKey: customer, amount: applied.discount, deliveryWaived: applied.deliveryWaived || 0,
          giftValue: applied.giftValueCents / 100, orderTotal: (opts.order as any).total ?? null, overLimit: overLimit || undefined,
          createdAt: Date.now(),
        }));
        if (usageRef) tx.set(usageRef, { promotionId: promotion.id, customerKey: customer, count: usedByCustomer + 1, updatedAt: Date.now() });
      }
    });
    if (refused && opts.enforce) return { ok: false, reason: refused };
    return { ok: true, overLimit };
  }

  /** Read a single promotion fresh (for the editor). */
  async get(id: string): Promise<Promotion | null> {
    const s = await getDoc(doc(getDb(), 'promotions', id));
    return s.exists() ? ({ ...(s.data() as Promotion), id: s.id }) : null;
  }

  /** Old discount code → its promotion form (for the editor's "convert"). */
  legacyAsPromotion(d: Discount): Promotion {
    return fromLegacyDiscount(d as unknown as LegacyDiscount);
  }

  /** Store a duplicate of an old code as a new promotion (old code untouched). */
  async saveAll(list: Promotion[]): Promise<void> {
    for (const p of list) await this.save(p);
  }

  /** Raw write used by tests/tools. */
  async rawSet(id: string, data: Partial<Promotion>): Promise<void> {
    await setDoc(doc(getDb(), 'promotions', id), clean(data), { merge: true });
  }
}

/** Firestore rejects undefined; drop them (deep). */
function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (_k, x) => (x === undefined ? undefined : x)));
}

function digits(s: unknown): string {
  let d = String(s || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10 && d.startsWith('0')) d = '27' + d.slice(1);
  return d.length >= 9 ? d : '';
}

/** Convenience: the identity of an order's buyer. */
export function orderBuyer(o: Order): BuyerIdentity {
  return { uid: o.uid || null, email: o.customer?.email || null, phone: o.customer?.phone || null, name: o.customer?.name || null };
}
