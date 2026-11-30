import type { CustomerProfile, Order } from '../../models';

/** Who is buying at the till (all optional; stored on the order only). */
export interface PosCustomer {
  name: string;
  phone: string;
  email: string;
  /** Online account, when picked from the customer profiles. */
  uid?: string | null;
}

/** One searchable person: a profile, a past buyer, or both merged. */
export interface DirEntry extends PosCustomer {
  id: string;
  /** Paid orders (online + till). */
  orders: number;
  lastAt: number | null;
  /** Phone as 27XXXXXXXXX and as 0XXXXXXXXX (both forms match a search). */
  intl: string;
  local: string;
  hay: string;
}

const PAID = new Set(['paid', 'fulfilled', 'shipped', 'delivered']);

/** Digits only; SA numbers in international form (082… and +2782… → 2782…). */
export function phoneIntl(s: unknown): string {
  let d = String(s ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10 && d.startsWith('0')) d = '27' + d.slice(1);
  return d;
}

/** 2782… → 082… (for display and "starts with 0" searches). */
export function phoneLocal(intl: string): string {
  return intl.length === 11 && intl.startsWith('27') ? '0' + intl.slice(2) : intl;
}

/** "0821234567" → "082 123 4567" (other numbers unchanged). */
export function prettyPhone(s: string | null | undefined): string {
  const l = phoneLocal(phoneIntl(s));
  return l.length === 10 && l.startsWith('0') ? `${l.slice(0, 3)} ${l.slice(3, 6)} ${l.slice(6)}` : String(s ?? '');
}

const isWalkIn = (n: string) => !n || /^walk[\s-]?in$/i.test(n.trim());

/**
 * Everyone the till can look up: customer profiles plus past buyers from
 * orders (name / phone / email), merged by phone or email, with their order
 * count and last visit.
 */
export function buildDirectory(profiles: readonly CustomerProfile[], orders: readonly Order[]): DirEntry[] {
  const list: DirEntry[] = [];
  const byPhone = new Map<string, DirEntry>();
  const byEmail = new Map<string, DirEntry>();
  const byUid = new Map<string, DirEntry>();
  const byName = new Map<string, DirEntry>();

  const index = (e: DirEntry) => {
    if (e.intl.length >= 9) byPhone.set(e.intl, e);
    if (e.email) byEmail.set(e.email.toLowerCase(), e);
    if (e.uid) byUid.set(e.uid, e);
    if (!e.intl && !e.email && e.name) byName.set(e.name.toLowerCase(), e);
  };
  const make = (c: PosCustomer, id: string): DirEntry => {
    const intl = phoneIntl(c.phone);
    return { ...c, id, orders: 0, lastAt: null, intl: intl.length >= 9 ? intl : '', local: intl.length >= 9 ? phoneLocal(intl) : '', hay: '' };
  };

  for (const p of profiles) {
    const e = make({ name: (p.name || '').trim(), phone: (p.phone || '').trim(), email: (p.email || '').trim(), uid: p.uid }, 'u:' + p.uid);
    list.push(e);
    index(e);
  }

  // Newest first, so a person's latest name / number wins.
  const sorted = [...orders].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  for (const o of sorted) {
    const c = o.customer;
    if (!c) continue;
    const name = (c.name || '').trim();
    const intl = phoneIntl(c.phone);
    const email = (c.email || '').trim();
    const hasPhone = intl.length >= 9;
    if (!hasPhone && !email && isWalkIn(name)) continue;
    let e: DirEntry | null =
      (o.uid ? byUid.get(o.uid) : undefined) ??
      (email ? byEmail.get(email.toLowerCase()) : undefined) ??
      (hasPhone ? byPhone.get(intl) : undefined) ?? null;
    if (!e && !hasPhone && !email) e = byName.get(name.toLowerCase()) ?? null;
    if (!e) {
      e = make({ name: isWalkIn(name) ? '' : name, phone: (c.phone || '').trim(), email, uid: o.uid || null }, hasPhone ? 'p:' + intl : email ? 'e:' + email.toLowerCase() : 'n:' + name.toLowerCase());
      list.push(e);
    } else {
      if (!e.name && !isWalkIn(name)) e.name = name;
      if (!e.intl && hasPhone) { e.phone = (c.phone || '').trim(); e.intl = intl; e.local = phoneLocal(intl); }
      if (!e.email && email) e.email = email;
    }
    index(e);
    if (PAID.has(o.status)) {
      e.orders++;
      const at = o.paidAt || o.createdAt || 0;
      if (at && (!e.lastAt || at > e.lastAt)) e.lastAt = at;
    }
  }

  for (const e of list) e.hay = [e.name, e.email].filter(Boolean).join(' ').toLowerCase();
  return list.filter((e) => e.name || e.intl || e.email);
}

/** Phone (digits, any SA form), name or email. Empty query → most recent customers. */
export function searchDirectory(dir: readonly DirEntry[], query: string, limit = 30): DirEntry[] {
  const q = query.trim().toLowerCase();
  const rank = (a: DirEntry, b: DirEntry) => (b.lastAt || 0) - (a.lastAt || 0) || b.orders - a.orders;
  if (!q) return dir.filter((e) => e.lastAt).sort(rank).slice(0, limit);
  const d = q.replace(/[\s()+-]/g, '');
  const phoneish = /^\d{3,}$/.test(d);
  let hits: DirEntry[];
  if (phoneish) {
    let digits = d;
    if (digits.startsWith('00')) digits = digits.slice(2);
    const asLocal = digits.startsWith('27') ? '0' + digits.slice(2) : digits;
    const asIntl = digits.startsWith('0') ? '27' + digits.slice(1) : digits;
    hits = dir.filter((e) => e.intl && (e.intl.includes(digits) || e.local.includes(asLocal) || e.intl.includes(asIntl)));
  } else {
    const words = q.split(/\s+/);
    hits = dir.filter((e) => words.every((w) => e.hay.includes(w)));
  }
  return hits.sort(rank).slice(0, limit);
}

/** "3d ago" / "today" style. */
export function ago(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return '';
  const days = Math.floor((now - ms) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return days + 'd ago';
  if (days < 365) return Math.floor(days / 30) + 'mo ago';
  return Math.floor(days / 365) + 'y ago';
}
