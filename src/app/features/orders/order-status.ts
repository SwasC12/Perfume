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
  if (status === 'shipped') email.shipping(o);
  else if (status === 'paid' || status === 'fulfilled' || status === 'delivered') email.status(o, status);
}

/**
 * Order set to "packaged": email the customer once that it is packed and waiting for the courier.
 * Only online orders that are paid (not POS sales, cancelled or already shipped ones). Never throws.
 */
export async function notifyPacked(shop: ShopAdminService, email: EmailService, o: Order): Promise<void> {
  if (o.packedEmailAt || o.channel === 'pos' || !o.customer?.email) return;
  if (o.status !== 'paid' && o.status !== 'fulfilled') return;
  try {
    if (await email.packed(o)) await shop.markPackedEmailSent(o.id);
  } catch { /* the stage change itself already succeeded */ }
}
