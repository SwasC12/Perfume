import { Order, OrderStatus } from '../../models';
import { ShopAdminService } from '../../shop-admin.service';
import { EmailService } from '../../email.service';

/**
 * Status changes shared by the order screen and the bulk actions on the order
 * list, so stock, promotion counts and customer emails always match.
 */

/** Why a status can't be set yet (the fulfilment safety gate), or null when it can. */
export function statusBlockReason(o: Order, status: OrderStatus): string | null {
  // Never fulfil until every fulfilment step has been worked through.
  if ((status === 'fulfilled' || status === 'shipped' || status === 'delivered') && o.stage !== 'shipped') {
    return 'Work through all fulfilment steps first';
  }
  return null;
}

/**
 * Forward steps the order list offers in bulk (same as the order screen's
 * "next" button, only where the safety gate allows it).
 */
export function canBulkMark(o: Order, status: 'paid' | 'shipped' | 'delivered'): boolean {
  if (statusBlockReason(o, status)) return false;
  switch (status) {
    case 'paid': return o.status === 'pending';
    case 'shipped': return o.status === 'paid' || o.status === 'fulfilled';
    case 'delivered': return o.status === 'fulfilled' || o.status === 'shipped';
  }
}

/** Write the status and run its side effects (stock, promo counts, emails). Throws on failure. */
export async function applyOrderStatus(shop: ShopAdminService, email: EmailService, o: Order, status: OrderStatus): Promise<void> {
  await shop.setOrderStatus(o, status);
  if (status === 'paid') {
    // New orders reserve stock when placed; only legacy orders still need this.
    if (!o.stockReserved) await shop.decrementStockForOrder(o.items);
    await shop.countDiscount(o);
  }
  if (status === 'cancelled') {
    await shop.restoreStockForOrder(o);
    await shop.releaseDiscount(o);
  }
  if (status === 'shipped') void notifyShipped(shop, email, o);
  else if (status === 'paid' || status === 'fulfilled' || status === 'delivered') email.status(o, status);
}

/**
 * Order set to "packaged": email the customer once that it is packed and waiting for the courier.
 * Only online orders that are paid (not POS sales, cancelled or already shipped ones). Never throws.
 */
export type PackedEmail = 'sent' | 'already' | 'skipped' | 'failed';

export async function notifyPacked(shop: ShopAdminService, email: EmailService, o: Order): Promise<PackedEmail> {
  if (o.packedEmailAt) return 'already';
  if (o.channel === 'pos' || !o.customer?.email) return 'skipped';
  if (o.status !== 'paid' && o.status !== 'fulfilled') return 'skipped';
  try {
    if (!(await email.packed(o))) return 'failed';
    await shop.markPackedEmailSent(o.id).catch(() => {});
    return 'sent';
  } catch {
    return 'failed'; // the stage change itself already succeeded
  }
}

/** One line for the toast after an order is packed. Null when there is nothing to say. */
export function packedEmailMessage(r: PackedEmail, o: Order): { text: string; kind: 'ok' | 'err' | 'info' } | null {
  const who = o.customer?.name || o.customer?.email || 'the customer';
  switch (r) {
    case 'sent': return { text: 'Emailed ' + who + ': order packed', kind: 'ok' };
    case 'failed': return { text: 'Packed, but the email to ' + who + ' could not be sent', kind: 'err' };
    case 'already': return { text: who + ' was already emailed that it is packed', kind: 'info' };
    default: return null;
  }
}

/**
 * The waybill the customer was last emailed, or null if they never got the "on its way" email.
 * Orders shipped before this was recorded: a saved waybill on a shipped order was already emailed.
 */
export function emailedWaybill(o: Order): string | null {
  if (o.shippedEmailAt) return (o.shippedEmailWaybill || o.trackingNumber || '').trim();
  if ((o.status === 'shipped' || o.status === 'delivered') && (o.trackingNumber || '').trim()) return (o.trackingNumber || '').trim();
  return null;
}

export type ShippedEmail = 'sent' | 'already' | 'skipped' | 'failed';

/**
 * "Your order is on its way": sent once per order. `resend` sends it again (e.g. a corrected waybill,
 * after the admin agreed). Never throws.
 */
export async function notifyShipped(shop: ShopAdminService, email: EmailService, o: Order, resend = false): Promise<ShippedEmail> {
  if (o.channel === 'pos' || !o.customer?.email) return 'skipped';
  if (!resend && emailedWaybill(o) !== null) return 'already';
  try {
    if (!(await email.shipping(o))) return 'failed';
    await shop.markShippedEmailSent(o.id, (o.trackingNumber || '').trim() || null).catch(() => {});
    return 'sent';
  } catch {
    return 'failed';
  }
}
