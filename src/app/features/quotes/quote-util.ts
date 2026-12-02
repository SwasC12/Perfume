import { Quote, QuoteStatus } from '../../models';

const DAY = 86400000;

/** Open quotes whose validUntil has passed show as expired (stored status is unchanged). */
export function quoteStatus(q: Quote, now = Date.now()): QuoteStatus {
  if ((q.status === 'draft' || q.status === 'sent' || q.status === 'accepted') && q.validUntil && q.validUntil < now) return 'expired';
  return q.status;
}

/** Lines and prices may still change. */
export function quoteEditable(q: Quote): boolean {
  return q.status === 'draft' || q.status === 'sent';
}

/** "Expires today" / "Expires in 3 days" / "Expired 2 days ago" ('' once paid / converted / cancelled). */
export function expiryText(q: Quote, now = Date.now()): string {
  if (!q.validUntil || q.status === 'paid' || q.status === 'converted' || q.status === 'cancelled') return '';
  const days = Math.floor(q.validUntil / DAY - startOfDay(now) / DAY);
  if (q.validUntil < now) {
    const ago = Math.max(0, Math.floor((startOfDay(now) - startOfDay(q.validUntil)) / DAY));
    return ago === 0 ? 'Expired today' : ago === 1 ? 'Expired yesterday' : `Expired ${ago} days ago`;
  }
  if (days <= 0) return 'Expires today';
  if (days === 1) return 'Expires tomorrow';
  return `Expires in ${days} days`;
}

export function expiringSoon(q: Quote, now = Date.now()): boolean {
  return quoteStatus(q, now) !== 'expired' && !!expiryText(q, now) && q.validUntil - now < 3 * DAY;
}

/** Pill classes for a status. */
export function statusPill(s: QuoteStatus): string {
  return ({ draft: 'pill', sent: 'pill info', accepted: 'pill warn', paid: 'pill', converted: 'pill ok', expired: 'pill danger', cancelled: 'pill' } as Record<QuoteStatus, string>)[s];
}
/** data-status for the global pill colours (paid / cancelled reuse the order colours). */
export function statusAttr(s: QuoteStatus): string | null {
  return s === 'paid' || s === 'cancelled' ? s : null;
}

export const STATUS_LABEL: Record<QuoteStatus, string> = {
  draft: 'Draft', sent: 'Sent', accepted: 'Accepted', paid: 'Paid', converted: 'Converted', expired: 'Expired', cancelled: 'Cancelled',
};

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** epoch ms → 'YYYY-MM-DD' (local) for <input type="date">. */
export function toDateInput(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 'YYYY-MM-DD' → end of that local day (epoch ms), or null. */
export function fromDateInput(v: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999).getTime();
}

export function shortDate(ms: number | null | undefined): string {
  return ms ? new Date(ms).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

export function units(q: Quote): number {
  return (q.items || []).filter((i) => !i.isGift).reduce((n, i) => n + i.qty, 0);
}
