import { Injectable, inject, signal } from '@angular/core';
import { doc, setDoc } from 'firebase/firestore';
import { getDb } from '../../firebase';
import { ShopAdminService } from '../../shop-admin.service';
import { UiService } from '../../core/ui.service';
import { PromotionsService } from '../../promotions/promotions.service';
import type { PromoResult, Promotion } from '../../promotions/engine';
import type { OrderItem, OrderStatus } from '../../models';

/** A till sale, complete and self-contained (it may sit on the device for days). */
export interface PosSale {
  /** Bought items (price = unit price, discount = promotion saving on the line) + free gift lines (isGift, price 0). */
  items: OrderItem[];
  subtotal: number;
  total: number;
  paymentMethod: string;
  status: OrderStatus;
  /** Optional buyer (stored on the order only). */
  customer: { name: string; phone: string; email: string; uid?: string | null } | null;
  /** customerKey() of the buyer (uid / email / phone), null for a walk-in. */
  customerKey: string | null;
  /** The ONE promotion applied: the engine result and a snapshot of its definition. */
  applied: PromoResult | null;
  promotion: Promotion | null;
}

/** A sale plus how far its write got, so a retry never doubles anything. */
interface QueuedSale extends PosSale {
  /** 2 = promotion-engine sale. Older queued sales (no v) keep the old write path. */
  v?: 2;
  saleId: string;
  reference: string;
  createdAt: number;
  orderDone?: boolean;
  statusDone?: boolean;
  stockDone?: boolean;
  /** The order was written while its promotion was already over a limit (flagged on the order). */
  overLimit?: boolean;
  /** In memory only: why a live write was refused. */
  refusedReason?: string;
  // ---- legacy (v1) fields ----
  customerName?: string;
  discountCode?: string;
  discountAmount?: number;
  discountDone?: boolean;
}

export interface RecordResult {
  reference: string;
  /** Saved on the device, will sync. */
  queued: boolean;
  /** Live sale refused because its promotion just reached a limit (nothing was written). */
  refused?: string;
}

const KEY = 'kf_pos_queue';
/** A live sale with a promotion waits this long for the server before it is kept offline instead. */
const LIVE_TIMEOUT_MS = 8000;

/**
 * Records POS sales. Offline-first and idempotent:
 *  - every sale has a fixed id → order doc orders/pos-{saleId}; the order and
 *    its promotion redemption are written in one transaction
 *    (PromotionsService.commitSale), which is a no-op if the order exists;
 *  - each step (order, public status, stock) is ticked off and persisted, so a
 *    retry never repeats a finished step;
 *  - the sale is saved on the device BEFORE the network write, so closing the
 *    app mid-write never loses it.
 * Live sales enforce promotion limits (refused → the till re-prices); sales
 * synced later never are (the money was taken) — an exceeded limit is flagged.
 */
@Injectable({ providedIn: 'root' })
export class PosQueueService {
  private shop = inject(ShopAdminService);
  private ui = inject(UiService);
  private promos = inject(PromotionsService);

  readonly pending = signal(0);
  readonly syncing = signal(false);
  private started = false;
  /** Sales being written right now by record(); flush() leaves them alone. */
  private inflight = new Set<string>();
  /** Live sales still being written by record(): not "offline" yet, so not counted in `pending`. */
  private live = new Set<string>();

  init(): void {
    if (this.started) return;
    this.started = true;
    this.pending.set(this.read().length);
    window.addEventListener('online', () => void this.flush());
    // Anything left from an earlier session (e.g. app closed mid-write).
    setTimeout(() => void this.flush(), 4000);
  }

  /**
   * Record a sale. `enforce` (live sale): if its promotion has just reached a
   * limit, nothing is written and `refused` comes back.
   */
  async record(sale: PosSale, opts: { enforce: boolean } = { enforce: false }): Promise<RecordResult> {
    const q: QueuedSale = {
      ...sale,
      v: 2,
      saleId: Date.now().toString(36) + '-' + Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join(''),
      reference: this.newReference(),
      createdAt: Date.now(),
    };
    const online = navigator.onLine;
    if (online) { this.live.add(q.saleId); this.inflight.add(q.saleId); }
    this.upsert(q);
    if (!online) return { reference: q.reference, queued: true };

    let handedOff = false;
    try {
      const enforce = opts.enforce && !!q.applied;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<'timeout'>((res) => { timer = setTimeout(() => res('timeout'), LIVE_TIMEOUT_MS); });
      // Work on a copy: if we stop waiting, a late finish must not tick steps on the stored sale.
      const work: QueuedSale = { ...q };
      const r = await Promise.race([this.writeOrder(work, enforce), timeout]).catch(() => 'error' as const);
      clearTimeout(timer);
      if (r === 'refused') {
        this.remove(q.saleId);
        return { reference: q.reference, queued: false, refused: work.refusedReason || 'This promotion has just reached its limit.' };
      }
      if (r !== 'ok') {
        // Slow or failed: it stays on the device; flush() finishes it (never refused, idempotent).
        this.retrySoon();
        return { reference: q.reference, queued: true };
      }
      this.upsert(work);
      // Status + stock don't hold up the till.
      handedOff = true; // finish() owns the in-flight markers from here
      void this.finish(work).finally(() => { this.live.delete(work.saleId); this.refreshPending(); });
      return { reference: q.reference, queued: false };
    } finally {
      if (!handedOff) {
        this.inflight.delete(q.saleId);
        this.live.delete(q.saleId);
        this.refreshPending();
      }
    }
  }

  /** Write any sales that were saved on this device. */
  async flush(): Promise<void> {
    if (this.syncing() || !navigator.onLine) return;
    const list = this.read().filter((s) => !this.inflight.has(s.saleId));
    if (!list.length) return;
    this.syncing.set(true);
    let done = 0, flagged = 0;
    try {
      for (const sale of list) {
        this.inflight.add(sale.saleId);
        try {
          await this.commit(sale);
          this.remove(sale.saleId);
          done++;
          if (sale.overLimit) flagged++;
        } catch {
          this.upsert(sale); // keep the steps that did finish
        } finally {
          this.inflight.delete(sale.saleId);
        }
      }
    } finally {
      this.syncing.set(false);
    }
    if (done > 0) this.ui.toast(`Synced ${done} offline sale${done === 1 ? '' : 's'}`, 'ok');
    if (flagged > 0) this.ui.toast(`${flagged} synced sale${flagged === 1 ? '' : 's'} went over a promotion limit (flagged on the order)`, 'info');
  }

  // ------------------------------------------------------------- steps

  /** Order + promotion redemption, in one transaction (no-op if the order exists). */
  private async writeOrder(s: QueuedSale, enforce: boolean): Promise<'ok' | 'refused'> {
    if (s.orderDone) return 'ok';
    const promotion = s.applied ? (this.promos.all().find((p) => p.id === s.applied!.promotionId) ?? s.promotion) : null;
    const r = await this.promos.commitSale({
      orderRef: doc(getDb(), 'orders', 'pos-' + s.saleId),
      order: this.orderDoc(s),
      applied: s.applied,
      promotion,
      customer: s.customerKey,
      channel: 'pos',
      enforce,
    });
    if (!r.ok) { s.refusedReason = r.reason; return 'refused'; }
    s.orderDone = true;
    if (r.overLimit) s.overLimit = true;
    return 'ok';
  }

  /** Remaining steps after the order exists; on failure the sale stays queued. */
  private async finish(s: QueuedSale): Promise<void> {
    this.inflight.add(s.saleId);
    try {
      await this.commit(s);
      this.remove(s.saleId);
    } catch {
      this.upsert(s);
      this.retrySoon();
    } finally {
      this.inflight.delete(s.saleId);
    }
  }

  private async commit(s: QueuedSale): Promise<void> {
    if (s.v !== 2) { await this.commitLegacy(s); return; }
    if (!s.orderDone) {
      const r = await this.writeOrder(s, false);
      if (r !== 'ok') throw new Error('Order not written');
      this.upsert(s);
    }
    if (!s.statusDone) {
      try {
        await setDoc(doc(getDb(), 'orderStatus', s.reference),
          { reference: s.reference, status: s.status, total: s.total, createdAt: s.createdAt, updatedAt: Date.now() });
      } catch { /* non-fatal: only the public order-status page uses it */ }
      s.statusDone = true;
      this.upsert(s);
    }
    if (!s.stockDone) {
      await this.shop.decrementStockForOrder(s.items);
      s.stockDone = true;
      this.upsert(s);
    }
  }

  /** The order document (promotion fields are filled in by commitSale). */
  private orderDoc(s: QueuedSale): Record<string, unknown> {
    const c = s.customer;
    return {
      reference: s.reference, uid: null, channel: 'pos', paymentMethod: s.paymentMethod, saleId: s.saleId,
      customer: { name: c?.name?.trim() || 'Walk-in', email: c?.email?.trim() || '', phone: c?.phone?.trim() || '' },
      customerKey: s.customerKey || null,
      deliveryMethod: 'collection', deliveryFee: 0,
      subtotal: s.subtotal,
      ...this.promos.orderFields(null),
      stage: 'shipped', items: s.items, total: s.total,
      status: s.status, createdAt: s.createdAt, updatedAt: s.createdAt,
      stockReserved: true,
    };
  }

  /** Sales queued by the previous version (before promotions): the old steps. */
  private async commitLegacy(s: QueuedSale): Promise<void> {
    if (!s.orderDone) {
      await this.shop.createPosOrder({
        items: s.items, subtotal: s.subtotal, total: s.total, customerName: s.customerName || '',
        paymentMethod: s.paymentMethod, status: s.status, discountCode: s.discountCode, discountAmount: s.discountAmount,
        saleId: s.saleId, reference: s.reference, createdAt: s.createdAt,
      });
      s.orderDone = true;
      this.upsert(s);
    }
    if (!s.stockDone) {
      await this.shop.decrementStockForOrder(s.items);
      s.stockDone = true;
      this.upsert(s);
    }
    if (!s.discountDone) {
      if (s.discountCode && (s.discountAmount || 0) > 0) await this.shop.incrementDiscountUse(s.discountCode);
      s.discountDone = true;
    }
  }

  // ------------------------------------------------------------ storage

  private newReference(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return 'KF-' + Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => chars[b % chars.length]).join('');
  }

  private read(): QueuedSale[] {
    try {
      const list: QueuedSale[] = JSON.parse(localStorage.getItem(KEY) || '[]');
      // Sales queued by a much older version have no id yet: give them one.
      let changed = false;
      for (const s of list) {
        if (!s.saleId) { s.saleId = 'legacy-' + Math.random().toString(36).slice(2, 10); s.reference = s.reference || this.newReference(); s.createdAt = s.createdAt || Date.now(); changed = true; }
      }
      if (changed) this.write(list);
      return list;
    } catch { return []; }
  }

  private write(q: QueuedSale[]): void {
    try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* storage full: nothing better to do */ }
    this.pending.set(q.filter((x) => !this.live.has(x.saleId)).length);
  }

  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retrySoon(): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => void this.flush(), 20000);
  }

  private refreshPending(): void {
    this.pending.set(this.read().filter((x) => !this.live.has(x.saleId)).length);
  }

  /** Insert or update one sale (read-modify-write, so concurrent steps never drop another sale). */
  private upsert(s: QueuedSale): void {
    const copy: QueuedSale = { ...s };
    delete copy.refusedReason;
    const list = this.read();
    const i = list.findIndex((x) => x.saleId === s.saleId);
    if (i >= 0) list[i] = copy; else list.push(copy);
    this.write(list);
  }

  private remove(saleId: string): void {
    this.write(this.read().filter((x) => x.saleId !== saleId));
  }
}
