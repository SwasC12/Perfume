/**
 * Promotion analytics — only real data:
 *  - orders.promotions[] (new engine) and orders.discountCode / discountAmount
 *    (classic codes and orders written before promotions[] existed);
 *  - promoRedemptions/{orderId__promoId} records written with each sale.
 * Nothing is estimated. Attribution = "orders where this promotion was applied".
 */
import { Injectable } from '@angular/core';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { getDb } from '../../firebase';
import { Order } from '../../models';
import { legacyPromotionId } from '../../promotions/engine';
import { isSold } from '../orders/order-util';

export interface RedemptionDoc {
  id: string;
  orderId: string;
  promotionId: string;
  code?: string | null;
  name?: string;
  channel?: 'online' | 'pos';
  customerKey?: string | null;
  amount?: number;
  deliveryWaived?: number;
  giftValue?: number;
  orderTotal?: number | null;
  overLimit?: boolean;
  createdAt?: number;
}

@Injectable({ providedIn: 'root' })
export class PromoRedemptionsService {
  /** Redemption records for one promotion (admin-only collection). */
  async forPromotion(promotionId: string): Promise<RedemptionDoc[]> {
    const snap = await getDocs(query(collection(getDb(), 'promoRedemptions'), where('promotionId', '==', promotionId)));
    return snap.docs
      .map((d) => ({ ...(d.data() as Omit<RedemptionDoc, 'id'>), id: d.id }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }
}

/** The promotion(s) an order used, with the money they took off. */
export function orderPromos(o: Order): { id: string; name: string; code: string | null; amount: number; deliveryWaived: number }[] {
  if (o.promotions?.length) {
    return o.promotions.map((p) => ({ id: p.id, name: p.name, code: p.code || null, amount: Number(p.amount) || 0, deliveryWaived: Number(p.deliveryWaived) || 0 }));
  }
  if (o.discountCode) {
    const code = String(o.discountCode).toUpperCase();
    return [{ id: legacyPromotionId(code), name: code, code, amount: Number(o.discountAmount) || 0, deliveryWaived: 0 }];
  }
  return [];
}

export interface ProductLine { key: string; name: string; size: string; qty: number; sales: number }
export interface ChannelLine { channel: 'online' | 'pos'; orders: number; sales: number; discount: number }

export interface PromoStats {
  /** Paid (or later) orders where this promotion was applied, newest first. */
  orders: Order[];
  orderCount: number;
  /** Awaiting payment / cancelled — shown separately, not counted. */
  pendingCount: number;
  cancelledCount: number;
  discount: number;
  deliveryWaived: number;
  sales: number;
  aov: number;
  units: number;
  giftUnits: number;
  topProducts: ProductLine[];
  byChannel: ChannelLine[];
  firstAt: number | null;
  lastAt: number | null;
}

/** Stats for one promotion id (classic codes: legacyPromotionId(code)). */
export function statsFor(promotionId: string, all: Order[]): PromoStats {
  const used = all.filter((o) => orderPromos(o).some((p) => p.id === promotionId));
  const sold = used.filter(isSold).sort((a, b) => b.createdAt - a.createdAt);
  const products = new Map<string, ProductLine>();
  const channels = new Map<'online' | 'pos', ChannelLine>();
  let discount = 0, waived = 0, sales = 0, units = 0, giftUnits = 0;
  for (const o of sold) {
    const pr = orderPromos(o).find((p) => p.id === promotionId)!;
    discount += pr.amount;
    waived += pr.deliveryWaived;
    sales += Number(o.total) || 0;
    const ch = o.channel === 'pos' ? 'pos' : 'online';
    const c = channels.get(ch) || { channel: ch, orders: 0, sales: 0, discount: 0 };
    c.orders++; c.sales += Number(o.total) || 0; c.discount += pr.amount;
    channels.set(ch, c);
    for (const i of o.items || []) {
      if (i.isGift) { giftUnits += i.qty || 0; continue; }
      units += i.qty || 0;
      const key = i.productId + '|' + (i.sizeKey || i.size || '');
      const line = products.get(key) || { key, name: i.name, size: i.size || '', qty: 0, sales: 0 };
      line.qty += i.qty || 0;
      line.sales += (Number(i.price) || 0) * (i.qty || 0) - (Number(i.discount) || 0);
      products.set(key, line);
    }
  }
  return {
    orders: sold,
    orderCount: sold.length,
    pendingCount: used.filter((o) => o.status === 'pending').length,
    cancelledCount: used.filter((o) => o.status === 'cancelled').length,
    discount: round2(discount),
    deliveryWaived: round2(waived),
    sales: round2(sales),
    aov: sold.length ? round2(sales / sold.length) : 0,
    units,
    giftUnits,
    topProducts: [...products.values()].sort((a, b) => b.qty - a.qty || b.sales - a.sales).slice(0, 8),
    byChannel: [...channels.values()].sort((a, b) => b.orders - a.orders),
    firstAt: sold.length ? sold[sold.length - 1].createdAt : null,
    lastAt: sold.length ? sold[0].createdAt : null,
  };
}

export interface OverallStats { orders: number; discount: number; sales: number; share: number; top: { id: string; name: string; orders: number } | null }

/** Across all promotions, paid orders since `since` (ms). */
export function overallStats(all: Order[], since: number): OverallStats {
  const sold = all.filter((o) => isSold(o) && (o.createdAt || 0) >= since);
  const withPromo = sold.filter((o) => orderPromos(o).length > 0);
  const counts = new Map<string, { id: string; name: string; orders: number }>();
  let discount = 0, sales = 0;
  for (const o of withPromo) {
    sales += Number(o.total) || 0;
    for (const p of orderPromos(o)) {
      discount += p.amount;
      const c = counts.get(p.id) || { id: p.id, name: p.name, orders: 0 };
      c.orders++;
      counts.set(p.id, c);
    }
  }
  const top = [...counts.values()].sort((a, b) => b.orders - a.orders)[0] || null;
  return { orders: withPromo.length, discount: round2(discount), sales: round2(sales), share: sold.length ? withPromo.length / sold.length : 0, top };
}

/** Orders per promotion id (paid or later), for the list's usage column. */
export function orderCountsById(all: Order[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const o of all) {
    if (!isSold(o)) continue;
    for (const p of orderPromos(o)) m.set(p.id, (m.get(p.id) || 0) + 1);
  }
  return m;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
