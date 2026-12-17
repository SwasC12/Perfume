import { Injectable, computed, signal } from '@angular/core';
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  getDocs,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { getDoc, setDoc, increment } from 'firebase/firestore';
import { getDb } from './firebase';
import { Order, OrderItem, OrderStatus, Product, SiteContent, StoreSettings, CustomerProfile, Discount, RestockRequest, Expense, Review, Referral } from './models';

@Injectable({ providedIn: 'root' })
export class ShopAdminService {
  readonly products = signal<Product[]>([]);
  readonly orders = signal<Order[]>([]);
  readonly siteContent = signal<SiteContent | null>(null);
  readonly settings = signal<StoreSettings | null>(null);
  readonly customers = signal<CustomerProfile[]>([]);
  readonly referrals = signal<Referral[]>([]);
  readonly discounts = signal<Discount[]>([]);
  readonly restockRequests = signal<RestockRequest[]>([]);
  readonly expenses = signal<Expense[]>([]);
  readonly reviews = signal<Review[]>([]);
  readonly loadingProducts = signal(false);
  readonly loadingOrders = signal(false);
  readonly error = signal<string | null>(null);

  readonly pendingOrderCount = computed(
    () => this.orders().filter((o) => o.status === 'pending').length,
  );

  private unsubProducts?: Unsubscribe;
  private unsubOrders?: Unsubscribe;
  private unsubContent?: Unsubscribe;
  private unsubSettings?: Unsubscribe;
  private unsubCustomers?: Unsubscribe;
  private unsubDiscounts?: Unsubscribe;
  private unsubRestock?: Unsubscribe;
  private unsubExpenses?: Unsubscribe;
  private unsubReviews?: Unsubscribe;
  private unsubReferrals?: Unsubscribe;

  /** Start live listeners (call once the admin is signed in). */
  start(): void {
    if (this.unsubProducts) return; // already started
    const db = getDb();

    this.unsubSettings = onSnapshot(
      doc(db, 'settings', 'store'),
      (snap) => this.settings.set(snap.exists() ? (snap.data() as StoreSettings) : {}),
      () => this.settings.set({}),
    );

    this.unsubCustomers = onSnapshot(
      collection(db, 'customers'),
      (snap) => this.customers.set(snap.docs.map((d) => ({ uid: d.id, ...(d.data() as Omit<CustomerProfile, 'uid'>) }))),
      () => this.customers.set([]),
    );

    this.unsubReferrals = onSnapshot(
      collection(db, 'referrals'),
      (snap) => this.referrals.set(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Referral, 'id'>) }))),
      () => this.referrals.set([]),
    );

    this.unsubDiscounts = onSnapshot(
      collection(db, 'discounts'),
      (snap) => this.discounts.set(snap.docs.map((d) => ({ ...(d.data() as Discount), code: d.id }))),
      () => this.discounts.set([]),
    );

    this.unsubRestock = onSnapshot(
      collection(db, 'restockRequests'),
      (snap) => this.restockRequests.set(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RestockRequest, 'id'>) }))),
      () => this.restockRequests.set([]),
    );

    this.unsubExpenses = onSnapshot(
      collection(db, 'expenses'),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Expense, 'id'>) }));
        list.sort((a, b) => (b.date || 0) - (a.date || 0));
        this.expenses.set(list);
      },
      () => this.expenses.set([]),
    );

    this.unsubReviews = onSnapshot(
      collection(db, 'reviews'),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Review, 'id'>) }));
        list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        this.reviews.set(list);
      },
      () => this.reviews.set([]),
    );

    this.unsubContent = onSnapshot(
      doc(db, 'siteContent', 'home'),
      (snap) => this.siteContent.set(snap.exists() ? (snap.data() as SiteContent) : {}),
      () => this.siteContent.set({}),
    );

    this.loadingProducts.set(true);
    this.unsubProducts = onSnapshot(
      query(collection(db, 'products'), orderBy('name')),
      (snap) => {
        this.products.set(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) })));
        this.loadingProducts.set(false);
      },
      () => { this.error.set('Could not load products.'); this.loadingProducts.set(false); },
    );

    this.loadingOrders.set(true);
    this.unsubOrders = onSnapshot(
      query(collection(db, 'orders'), orderBy('createdAt', 'desc')),
      (snap) => {
        this.orders.set(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) })));
        this.loadingOrders.set(false);
      },
      () => { this.error.set('Could not load orders.'); this.loadingOrders.set(false); },
    );
  }

  stop(): void {
    this.unsubProducts?.();
    this.unsubOrders?.();
    this.unsubContent?.();
    this.unsubSettings?.();
    this.unsubCustomers?.();
    this.unsubDiscounts?.();
    this.unsubRestock?.();
    this.unsubExpenses?.();
    this.unsubReviews?.();
    this.unsubReferrals?.();
    this.unsubProducts = undefined;
    this.unsubOrders = undefined;
    this.unsubContent = undefined;
    this.unsubSettings = undefined;
    this.unsubCustomers = undefined;
    this.unsubDiscounts = undefined;
    this.unsubRestock = undefined;
    this.products.set([]);
    this.orders.set([]);
    this.siteContent.set(null);
    this.settings.set(null);
    this.customers.set([]);
    this.referrals.set([]);
    this.unsubReferrals = undefined;
    this.discounts.set([]);
    this.restockRequests.set([]);
    this.expenses.set([]);
    this.reviews.set([]);
    this.unsubExpenses = undefined;
    this.unsubReviews = undefined;
  }

  // ---- Reviews (moderation) ----
  async approveReview(r: Review): Promise<void> {
    await updateDoc(doc(getDb(), 'reviews', r.id), { approved: true });
    // Add this review to the product's cached rating aggregate.
    try {
      await updateDoc(doc(getDb(), 'products', r.productId), {
        ratingSum: increment(r.rating), ratingCount: increment(1),
      });
    } catch { /* aggregate best-effort */ }
  }
  async deleteReview(r: Review): Promise<void> {
    // If it was already counted, roll the aggregate back.
    if (r.approved) {
      try {
        await updateDoc(doc(getDb(), 'products', r.productId), {
          ratingSum: increment(-r.rating), ratingCount: increment(-1),
        });
      } catch { /* best-effort */ }
    }
    await deleteDoc(doc(getDb(), 'reviews', r.id));
  }

  // ---- Expenses (budgeting) ----
  async addExpense(e: Omit<Expense, 'id' | 'createdAt'>): Promise<void> {
    await addDoc(collection(getDb(), 'expenses'), { ...e, createdAt: Date.now() });
  }
  async deleteExpense(id: string): Promise<void> {
    await deleteDoc(doc(getDb(), 'expenses', id));
  }

  async markRestockNotified(id: string): Promise<void> {
    await updateDoc(doc(getDb(), 'restockRequests', id), { notified: true });
  }

  // ---- Discounts ----
  async saveDiscount(d: Discount): Promise<void> {
    const code = d.code.trim().toUpperCase();
    await setDoc(doc(getDb(), 'discounts', code), {
      type: d.type, value: d.value, active: d.active,
      scope: d.scope ?? 'both', minSpend: d.minSpend ?? 0, maxUses: d.maxUses ?? null,
      usedCount: d.usedCount ?? 0, expiresAt: d.expiresAt ?? null,
      mechanic: d.mechanic ?? 'order',
      bundleQty: d.bundleQty ?? null, bundleReward: d.bundleReward ?? null,
      bundleValue: d.bundleValue ?? null, bundleFree: d.bundleFree ?? null,
      bundleFreePercent: d.bundleFreePercent ?? null,
      // Optional extras (null / false / empty = no effect).
      startsAt: d.startsAt ?? null,
      freeDelivery: d.freeDelivery === true,
      productIds: d.productIds?.length ? d.productIds : null,
      gender: d.gender || null,
      category: d.category || null,
      sizeKeys: d.sizeKeys?.length ? d.sizeKeys : null,
      minQty: d.minQty ?? null,
      maxDiscount: d.maxDiscount ?? null,
      oncePerCustomer: d.oncePerCustomer === true,
      firstOrderOnly: d.firstOrderOnly === true,
      updatedAt: Date.now(),
    });
  }
  async deleteDiscount(code: string): Promise<void> {
    await deleteDoc(doc(getDb(), 'discounts', code));
  }
  async getDiscount(code: string): Promise<Discount | null> {
    const s = await getDoc(doc(getDb(), 'discounts', code.trim().toUpperCase()));
    return s.exists() ? { code: s.id, ...(s.data() as Omit<Discount, 'code'>) } : null;
  }
  async incrementDiscountUse(code: string): Promise<void> {
    try { await updateDoc(doc(getDb(), 'discounts', code.trim().toUpperCase()), { usedCount: increment(1) }); } catch { /* non-fatal */ }
  }

  // ---- Site content (CMS) ----
  async saveSiteContent(data: SiteContent): Promise<void> {
    await setDoc(doc(getDb(), 'siteContent', 'home'), { ...data, updatedAt: Date.now() });
  }

  /** Merge only the Image Manager slots — the storefront reads these. */
  async savePlaceholderImages(fields: Record<string, string>): Promise<void> {
    await setDoc(doc(getDb(), 'siteContent', 'home'), { ...fields, updatedAt: Date.now() }, { merge: true });
  }

  // ---- Store settings ----
  async saveStoreSettings(data: StoreSettings): Promise<void> {
    await setDoc(doc(getDb(), 'settings', 'store'), { ...data, updatedAt: Date.now() });
  }

  /** Merge a few fields into store settings without clobbering the rest (e.g. placeholder images). */
  async updateStoreSettings(partial: Partial<StoreSettings>): Promise<void> {
    await setDoc(doc(getDb(), 'settings', 'store'), { ...partial, updatedAt: Date.now() }, { merge: true });
  }

  /** Reduce stock for the ordered items (products that track quantity). */
  async decrementStockForOrder(items: OrderItem[]): Promise<void> {
    const prods = this.products();
    for (const it of items) {
      const p = prods.find((x) => x.id === it.productId);
      if (!p) continue;
      try {
        if (it.sizeKey && p.sizes && p.sizes[it.sizeKey]) {
          const sizes = JSON.parse(JSON.stringify(p.sizes));
          const size = sizes[it.sizeKey];
          if (size.stockQty == null) continue;
          const next = Math.max(0, Number(size.stockQty) - it.qty);
          size.stockQty = next;
          if (next <= 0) size.inStock = false;
          await updateDoc(doc(getDb(), 'products', p.id), { sizes, updatedAt: Date.now() });
        } else if (p.stockQty != null) {
          const next = Math.max(0, p.stockQty - it.qty);
          await updateDoc(doc(getDb(), 'products', p.id), {
            stockQty: next, inStock: next > 0 ? p.inStock : false, updatedAt: Date.now(),
          });
        }
      } catch { /* skip */ }
    }
  }

  /** Put stock back when an online order is cancelled or expires. */
  async restoreStockForOrder(order: Order): Promise<void> {
    if (!order.stockReserved || order.stockRestored) return;
    for (const it of order.items || []) {
      try {
        const snap = await getDoc(doc(getDb(), 'products', it.productId));
        if (!snap.exists()) continue;
        const p = snap.data() as Product;
        if (it.sizeKey && p.sizes && p.sizes[it.sizeKey]) {
          const sizes = JSON.parse(JSON.stringify(p.sizes));
          const size = sizes[it.sizeKey];
          if (size.stockQty == null) continue;
          size.stockQty = Number(size.stockQty) + it.qty;
          size.inStock = true;
          await updateDoc(doc(getDb(), 'products', it.productId), { sizes, updatedAt: Date.now() });
        } else if (p.stockQty != null) {
          await updateDoc(doc(getDb(), 'products', it.productId), {
            stockQty: increment(it.qty),
            inStock: true,
            updatedAt: Date.now(),
          });
        }
      } catch { /* keep restoring the rest */ }
    }
    await updateDoc(doc(getDb(), 'orders', order.id), {
      stockRestored: true,
      updatedAt: Date.now(),
    });
  }

  /** Count a promo redemption once, when the order is actually paid. */
  async countDiscount(order: Order): Promise<void> {
    if (!order.discountCode || !(order.discountAmount || 0) || order.discountCounted) return;
    try {
      await updateDoc(doc(getDb(), 'discounts', order.discountCode.trim().toUpperCase()), {
        usedCount: increment(1),
      });
      await updateDoc(doc(getDb(), 'orders', order.id), {
        discountCounted: true,
        updatedAt: Date.now(),
      });
    } catch { /* non-fatal */ }
  }

  /** Release a promo redemption if a paid order is later cancelled. */
  async releaseDiscount(order: Order): Promise<void> {
    if (!order.discountCode || !order.discountCounted) return;
    try {
      await updateDoc(doc(getDb(), 'discounts', order.discountCode.trim().toUpperCase()), {
        usedCount: increment(-1),
      });
      await updateDoc(doc(getDb(), 'orders', order.id), {
        discountCounted: false,
        updatedAt: Date.now(),
      });
    } catch { /* non-fatal */ }
  }

  async setOrderTracking(order: Order, courier: string, trackingNumber: string, trackingUrl = ''): Promise<void> {
    const c = courier.trim().slice(0, 80) || null;
    const t = trackingNumber.trim().slice(0, 80) || null;
    const u = trackingUrl.trim().slice(0, 500) || null;
    const now = Date.now();
    await updateDoc(doc(getDb(), 'orders', order.id), { courier: c, trackingNumber: t, trackingUrl: u, updatedAt: now });
    try {
      await setDoc(doc(getDb(), 'orderStatus', order.reference), {
        reference: order.reference, courier: c, trackingNumber: t, trackingUrl: u, updatedAt: now,
      }, { merge: true });
    } catch { /* non-fatal */ }
  }

  // ---- POS (in-person sale) ----
  async createPosOrder(data: {
    items: OrderItem[]; subtotal: number; total: number;
    customerName: string; paymentMethod: string; status: OrderStatus;
    discountCode?: string; discountAmount?: number;
    /** Stable id for retries: the same sale always writes the same order doc. */
    saleId?: string; reference?: string; createdAt?: number;
  }): Promise<string> {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    // Crypto RNG (32 chars divides 256 evenly, so it's uniform). Retry on a
    // collision so a POS sale never overwrites another order's public status.
    const pick = () => 'KF-' + Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => chars[b % chars.length]).join('');
    let reference = data.reference || pick();
    for (let i = 0; i < 5 && !data.reference; i++) {
      try {
        if (!(await getDoc(doc(getDb(), 'orderStatus', reference))).exists()) break;
      } catch { break; }
      reference = pick();
    }
    const now = data.createdAt || Date.now();
    const target = data.saleId ? doc(getDb(), 'orders', 'pos-' + data.saleId) : doc(collection(getDb(), 'orders'));
    await setDoc(target, {
      reference, uid: null, channel: 'pos', paymentMethod: data.paymentMethod,
      customer: { name: data.customerName || 'Walk-in', email: '', phone: '' },
      deliveryMethod: 'collection', deliveryFee: 0,
      subtotal: data.subtotal,
      discountCode: data.discountAmount ? data.discountCode : undefined,
      discountAmount: data.discountAmount || undefined,
      stage: 'shipped', items: data.items, total: data.total,
      status: data.status, createdAt: now, updatedAt: now,
      stockReserved: true,
      discountCounted: !!(data.discountAmount && data.discountCode),
    });
    try {
      await setDoc(doc(getDb(), 'orderStatus', reference),
        { reference, status: data.status, total: data.total, createdAt: now, updatedAt: now });
    } catch { /* non-fatal */ }
    return reference;
  }

  // ---- Products ----
  async addProduct(data: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>): Promise<void> {
    const now = Date.now();
    await addDoc(collection(getDb(), 'products'), { ...data, createdAt: now, updatedAt: now });
  }

  async updateProduct(id: string, data: Partial<Product>): Promise<void> {
    await updateDoc(doc(getDb(), 'products', id), { ...data, updatedAt: Date.now() });
  }

  async deleteProduct(id: string): Promise<void> {
    await deleteDoc(doc(getDb(), 'products', id));
  }

  /**
   * Bulk-set the base price for one bottle size across the whole catalogue.
   * Only products that actually have that size are touched; per-product prices
   * and sale prices stay editable afterwards.
   */
  async setAllSizePrices(sizeKey: 'size30' | 'size50' | 'size100', price: number): Promise<number> {
    const snap = await getDocs(collection(getDb(), 'products'));
    const now = Date.now();
    let updated = 0;
    let pending = 0;
    let batch = writeBatch(getDb());
    for (const d of snap.docs) {
      const data = d.data() as Product;
      const sizes = data.sizes as Record<string, { price?: number }> | undefined;
      if (!sizes || !sizes[sizeKey]) continue;
      batch.update(d.ref, { ['sizes.' + sizeKey + '.price']: price, updatedAt: now });
      pending++;
      updated++;
      if (pending >= 400) {
        await batch.commit();
        batch = writeBatch(getDb());
        pending = 0;
      }
    }
    if (pending) await batch.commit();
    return updated;
  }

  // ---- Orders ----
  async setOrderStatus(order: Order, status: OrderStatus): Promise<void> {
    const now = Date.now();
    const patch: Record<string, any> = { status, updatedAt: now };
    if (status === 'paid') patch['paidAt'] = now;
    if (status === 'cancelled') patch['cancelledReason'] = 'admin';
    await updateDoc(doc(getDb(), 'orders', order.id), patch);
    // Keep the public tracking doc in sync.
    try {
      await setDoc(doc(getDb(), 'orderStatus', order.reference),
        { reference: order.reference, status, total: order.total, updatedAt: now }, { merge: true });
    } catch { /* non-fatal */ }
  }

  async deleteOrder(id: string): Promise<void> {
    await deleteDoc(doc(getDb(), 'orders', id));
  }

  async setOrderStage(id: string, stage: string): Promise<void> {
    await updateDoc(doc(getDb(), 'orders', id), { stage, updatedAt: Date.now() });
  }

  async markShippedEmailSent(id: string, waybill: string | null): Promise<void> {
    await updateDoc(doc(getDb(), 'orders', id), { shippedEmailAt: Date.now(), shippedEmailWaybill: waybill || null });
  }

  async markPackedEmailSent(id: string): Promise<void> {
    await updateDoc(doc(getDb(), 'orders', id), { packedEmailAt: Date.now() });
  }
}
