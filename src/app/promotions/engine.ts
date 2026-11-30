// GENERATED COPY — do not edit. Source: kf-publicsite/shared/promotions/engine.ts (npm run sync-engine)
// engine-hash: 1b6a2c0de2aa5888
/*
 * Kauā promotion engine — ONE source of truth for discounts.
 *
 * Used by: the shop Worker (authoritative for online orders), the storefront
 * checkout (display), and the admin app's POS (authoritative for till sales,
 * which also work offline). Same code everywhere, so a cart prices the same
 * on every channel.
 *
 * Source of truth: kf-publicsite/shared/promotions/engine.ts
 * The admin app gets a byte-identical copy via `npm run sync-engine`
 * (kf-publicsite/scripts/sync-engine.mjs). Never edit the copy.
 *
 * Rules for this file (so Node, the Worker bundler and Angular can all load it
 * as-is): no imports, no enums, no namespaces, no constructor parameter
 * properties — only type annotations that can simply be erased.
 *
 * Money: callers pass rand (e.g. 149.99). Internally everything is integer
 * cents; results carry both cents and rand.
 */

// ===========================================================================
// Types
// ===========================================================================

export type Channel = 'online' | 'pos';
export type PromoMethod = 'coupon' | 'automatic';
/** Stored state. The live status (scheduled / expired / depleted) is derived. */
export type PromoState = 'draft' | 'active' | 'paused';
export type PromoStatus = 'draft' | 'scheduled' | 'active' | 'paused' | 'expired' | 'depleted';

/** One cart line, as every channel describes it to the engine. */
export interface CartLine {
  productId: string;
  name?: string;
  /** size30 | size50 | size100 (or null for unsized products). */
  sizeKey?: string | null;
  /** Size label like "50ml" — used when there is no sizeKey. */
  size?: string | null;
  /** Unit price in rand after any product sale price. */
  unitPrice: number;
  qty: number;
  gender?: string | null;
  category?: string | null;
  tags?: string[] | null;
  /** The unit price is a product sale price (for "exclude sale items"). */
  onSale?: boolean;
  /** Free gift / referral reward line: never discounted, never counts. */
  isGift?: boolean;
}

/** Which items: any field set narrows the match (fields are AND, values in a field are OR). */
export interface Selector {
  productIds?: string[] | null;
  categories?: string[] | null;
  genders?: string[] | null;
  tags?: string[] | null;
  sizeKeys?: string[] | null;
}

export interface Targeting {
  /** Empty / null = every item. */
  include?: Selector | null;
  /** Items matching this never qualify. */
  exclude?: Selector | null;
  /** Items already at a product sale price don't qualify. */
  excludeSaleItems?: boolean;
}

export type ConditionField =
  | 'subtotal'              // whole cart, rand
  | 'quantity'              // whole cart, units
  | 'qualifyingSubtotal'    // items matching the targeting, rand
  | 'qualifyingQuantity'    // items matching the targeting, units
  | 'uniqueProducts'        // distinct products in the cart
  | 'productInCart'         // product id(s)
  | 'categoryInCart'
  | 'genderInCart'
  | 'tagInCart'
  | 'sizeInCart'            // size30 | size50 | size100
  | 'channel'               // online | pos
  | 'dayOfWeek'             // 0 = Sunday … 6 = Saturday (South African time)
  | 'timeOfDay'             // "HH:MM" (South African time)
  | 'customerOrderCount'    // paid orders before this one
  | 'firstOrder'            // true / false
  | 'daysSinceLastOrder'    // whole days since the last paid order
  | 'customer';             // customer key(s): uid / email / phone

export type Operator = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'notContains' | 'in' | 'notIn';

export interface Condition {
  field: ConditionField;
  op: Operator;
  value: number | string | boolean | (string | number)[];
}

/** AND ("all") / OR ("any") group; groups nest. */
export interface ConditionGroup {
  match: 'all' | 'any';
  items: (Condition | ConditionGroup)[];
}

/** Where the money comes off. */
export type ApplyTo =
  | 'qualifying'     // the qualifying items as a whole (percent of / amount off their subtotal)
  | 'each'           // every qualifying unit
  | 'cheapest'       // the cheapest `count` qualifying units
  | 'mostExpensive'; // the dearest `count` qualifying units

export type Reward =
  | { kind: 'percent'; percent: number; applyTo: ApplyTo; count?: number | null }
  | { kind: 'fixed'; amount: number; applyTo: ApplyTo; count?: number | null }
  /** Promotional price per qualifying unit (never raises a price). */
  | { kind: 'price'; price: number }
  /**
   * Multi-buy: qualifying units are grouped into sets of `groupSize`, most
   * expensive first; leftovers stay full price. Each complete set gets:
   *   percent → `value`% off the set
   *   fixed   → R`value` off the set
   *   price   → the set costs R`value`
   *   free    → its cheapest `freeCount` units are free (or `freePercent`% off)
   */
  | { kind: 'multibuy'; groupSize: number; reward: 'percent' | 'fixed' | 'price' | 'free'; value?: number | null; freeCount?: number | null; freePercent?: number | null; sameProduct?: boolean | null }
  /**
   * Buy X get Y. "Buy" items are the qualifying items (targeting); "get"
   * items match `get` (null = the same qualifying items). Each application
   * takes the dearest `buyQty` buy items and the cheapest `getQty` get items
   * (never the same bottle twice) and rewards the get items:
   *   free -> free, percent -> value% off, fixed -> R value off, price -> cost R value.
   * Repeats while the cart allows, up to limits.maxApplications.
   */
  | { kind: 'bxgy'; buyQty: number; getQty: number; get?: Selector | null; reward: 'free' | 'percent' | 'fixed' | 'price'; value?: number | null }
  /**
   * Tiers: the highest tier reached applies. basis = quantity (qualifying
   * units) or spend (qualifying rand). Each tier gives percent off / R off the
   * qualifying items, or a price per qualifying unit.
   */
  | { kind: 'tiered'; basis: 'quantity' | 'spend'; tiers: { min: number; type: 'percent' | 'fixed' | 'price'; value: number }[] }
  /**
   * Bundle: a set made of components (e.g. 1 x any men's 50ml + 1 x any
   * women's 50ml). Every complete set gets the bundle price / % off / R off.
   * Bottles are never reused between sets; up to limits.maxApplications sets.
   */
  | { kind: 'bundle'; components: { selector: Selector; qty: number; label?: string | null }[]; pricing: 'price' | 'percent' | 'fixed'; value: number }
  /** No money off the items (e.g. free delivery or a free gift only). */
  | { kind: 'none' };

/** A free gift added to the order when the promotion applies. */
export interface Gift {
  productId: string;
  sizeKey?: string | null;
  name: string;
  qty: number;
  /** Retail value per unit (rand) - used to rank offers and show the saving. */
  value: number;
}

export interface Schedule {
  startsAt?: number | null; // epoch ms
  endsAt?: number | null;   // epoch ms
  /** Only on these weekdays (0 = Sunday), South African time. */
  weekdays?: number[] | null;
  /** Daily window "HH:MM"–"HH:MM", South African time (may cross midnight). */
  timeFrom?: string | null;
  timeTo?: string | null;
}

export interface Limits {
  /** Total redemptions across everyone. */
  totalUses?: number | null;
  /** Redemptions per customer. */
  perCustomer?: number | null;
  /** Cap on the discount, rand. */
  maxDiscount?: number | null;
  /** At most this many units get a discount (cheapest/dearest/each/price). */
  maxDiscountedUnits?: number | null;
  /** At most this many multi-buy sets per order. */
  maxApplications?: number | null;
}

export interface Promotion {
  id: string;
  /** Internal name (admin). */
  name: string;
  /** Customer-facing wording. */
  description?: string | null;
  method: PromoMethod;
  /** Coupon code (uppercase) when method = coupon. */
  code?: string | null;
  channels: Channel[];
  state: PromoState;
  schedule?: Schedule | null;
  targeting?: Targeting | null;
  /** Whole-cart spend needed (rand). */
  minSpend?: number | null;
  /** Qualifying units needed. */
  minQty?: number | null;
  conditions?: ConditionGroup | null;
  reward: Reward;
  freeDelivery?: boolean;
  /** Free gifts added automatically when the promotion applies. */
  gifts?: Gift[] | null;
  limits?: Limits | null;
  /** Higher wins a tie. */
  priority?: number | null;
  /** Redemptions so far (maintained by the redemption writer). */
  usedCount?: number | null;
  /** Converted from an old discount code: keeps its exact old behaviour. */
  legacy?: boolean;
}

/** What the caller knows about the customer (any field may be missing). */
export interface CustomerFacts {
  /** Stable key, see customerKey(). */
  key?: string | null;
  /** Paid orders before this one. */
  paidOrderCount?: number | null;
  lastPaidOrderAt?: number | null;
  /** Past redemptions of each promotion by this customer, keyed by promotion id. */
  promoUses?: Record<string, number> | null;
}

export interface PriceContext {
  channel: Channel;
  now?: number;
  /** Unknown customer = undefined / null. */
  customer?: CustomerFacts | null;
  /** Online: the delivery fee before promotions (rand). */
  deliveryFee?: number | null;
  /** Online: 'delivery' | 'collection'. */
  deliveryMethod?: 'delivery' | 'collection' | null;
  /** Units in stock per gift, keyed giftKey(productId, sizeKey). Missing = unknown (assume available). */
  giftStock?: Record<string, number | null> | null;
}

export interface LineSaving {
  line: number;    // index into the cart lines
  cents: number;
}

export interface PromoResult {
  promotionId: string;
  name: string;
  code: string | null;
  method: PromoMethod;
  ok: boolean;
  /** Why it didn't apply (customer-facing). */
  reason: string | null;
  /** Money off the items. */
  discountCents: number;
  discount: number;
  /** Delivery fee waived (online). */
  deliveryWaivedCents: number;
  deliveryWaived: number;
  /** Per-line split of the item discount (sums to discountCents). */
  savings: LineSaving[];
  /** Lines that qualified. */
  qualifying: number[];
  /** Step-by-step explanation. */
  breakdown: string[];
  /** "Add 1 more eligible bottle to save R40" style nudge, when close. */
  hint: string | null;
  priority: number;
  /** Free gifts to add (stock checked). */
  gifts: Gift[];
  /** Retail value of the gifts, cents (counts when ranking offers). */
  giftValueCents: number;
}

export interface CartQuote {
  subtotalCents: number;
  subtotal: number;
  /** The one promotion applied (one discount per sale), or null. */
  applied: PromoResult | null;
  discountCents: number;
  discount: number;
  deliveryFeeCents: number;
  deliveryFee: number;
  totalCents: number;
  total: number;
  /** Every promotion considered, applied or not. */
  considered: PromoResult[];
  /** Codes the customer entered that didn't apply, with the reason. */
  rejectedCodes: { code: string; reason: string }[];
  /** Near-miss nudges from automatic promotions. */
  hints: string[];
}

// ===========================================================================
// Small helpers
// ===========================================================================

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** South Africa is UTC+2 all year (no daylight saving). */
const SA_OFFSET_MS = 2 * 3600 * 1000;

export const toCents = (rand: number): number => Math.round((Number(rand) || 0) * 100);
export const toRand = (cents: number): number => Math.round(cents) / 100;
const norm = (s: unknown): string => String(s ?? '').trim().toLowerCase();
const nonEmpty = (a: unknown[] | null | undefined): boolean => !!a && a.length > 0;

/** "5 Dec 2026" in South African time. */
export function fmtDay(ms: number): string {
  const d = new Date(Number(ms) + SA_OFFSET_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "R40", "R12.50". */
export function fmtRand(cents: number): string {
  const r = toRand(cents);
  return 'R' + (Number.isInteger(r) ? String(r) : r.toFixed(2));
}

/** South African weekday (0 = Sunday) and minutes since midnight. */
export function saClock(now: number): { weekday: number; minutes: number } {
  const d = new Date(now + SA_OFFSET_MS);
  return { weekday: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

function hhmm(s: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  return h < 24 && mi < 60 ? h * 60 + mi : null;
}

/**
 * Stable customer identity across channels: signed-in uid, else email, else
 * phone (SA numbers normalised so 082… and +2782… match).
 */
export function customerKey(c: { uid?: string | null; email?: string | null; phone?: string | null }): string | null {
  if (c.uid) return 'uid:' + String(c.uid);
  const email = norm(c.email);
  if (email) return 'email:' + email;
  let d = String(c.phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10 && d.startsWith('0')) d = '27' + d.slice(1);
  return d.length >= 9 ? 'phone:' + d : null;
}

/** size30/size50/size100 for a line (from its sizeKey, else a "50ml" label). */
export function lineSizeKey(l: CartLine): string {
  if (l.sizeKey) return String(l.sizeKey);
  const m = /(\d+)\s*ml/i.exec(String(l.size || ''));
  return m && ['30', '50', '100'].includes(m[1]) ? 'size' + m[1] : '';
}

function selectorEmpty(s: Selector | null | undefined): boolean {
  return !s || !(nonEmpty(s.productIds) || nonEmpty(s.categories) || nonEmpty(s.genders) || nonEmpty(s.tags) || nonEmpty(s.sizeKeys));
}

function matchesSelector(s: Selector, l: CartLine): boolean {
  if (nonEmpty(s.productIds) && !s.productIds!.includes(String(l.productId || ''))) return false;
  if (nonEmpty(s.categories) && !s.categories!.some((c) => norm(c) === norm(l.category))) return false;
  if (nonEmpty(s.genders) && !s.genders!.some((g) => norm(g) === norm(l.gender))) return false;
  if (nonEmpty(s.tags)) {
    const tags = (l.tags || []).map(norm);
    if (!s.tags!.some((t) => tags.includes(norm(t)))) return false;
  }
  if (nonEmpty(s.sizeKeys) && !s.sizeKeys!.includes(lineSizeKey(l))) return false;
  return true;
}

/** Does the promotion narrow which items count? */
export function isTargeted(p: Promotion): boolean {
  const t = p.targeting;
  return !!t && (!selectorEmpty(t.include) || !selectorEmpty(t.exclude) || !!t.excludeSaleItems);
}

/** Can this line count towards / receive the promotion? */
export function lineQualifies(p: Promotion, l: CartLine): boolean {
  if (l.isGift || !(l.qty > 0)) return false;
  const t = p.targeting;
  if (!t) return true;
  if (t.excludeSaleItems && l.onSale) return false;
  if (!selectorEmpty(t.exclude) && matchesSelector(t.exclude!, l)) return false;
  if (!selectorEmpty(t.include) && !matchesSelector(t.include!, l)) return false;
  return true;
}

interface Unit { line: number; cents: number; product: string }

/** Can this line take part at all (not a gift, not excluded)? Ignores the include list. */
function lineEligible(p: Promotion, l: CartLine): boolean {
  if (l.isGift || !(l.qty > 0)) return false;
  const t = p.targeting;
  if (!t) return true;
  if (t.excludeSaleItems && l.onSale) return false;
  if (!selectorEmpty(t.exclude) && matchesSelector(t.exclude!, l)) return false;
  return true;
}

/** Every unit that may take part (for bundles and "get" groups). */
function eligibleUnits(p: Promotion, lines: CartLine[]): Unit[] {
  const out: Unit[] = [];
  lines.forEach((l, i) => {
    if (!lineEligible(p, l)) return;
    const c = toCents(l.unitPrice);
    for (let k = 0; k < l.qty; k++) out.push({ line: i, cents: c, product: String(l.productId) });
  });
  return out;
}

export function giftKey(productId: string, sizeKey?: string | null): string {
  return String(productId) + '|' + String(sizeKey || '');
}

/** Every qualifying unit, one entry per bottle. */
function qualifyingUnits(p: Promotion, lines: CartLine[]): Unit[] {
  const out: Unit[] = [];
  lines.forEach((l, i) => {
    if (!lineQualifies(p, l)) return;
    const c = toCents(l.unitPrice);
    for (let k = 0; k < l.qty; k++) out.push({ line: i, cents: c, product: String(l.productId) });
  });
  return out;
}

function cartSubtotalCents(lines: CartLine[]): number {
  return lines.reduce((s, l) => s + (l.isGift ? 0 : toCents(l.unitPrice) * Math.max(0, l.qty)), 0);
}

function cartUnits(lines: CartLine[]): number {
  return lines.reduce((n, l) => n + (l.isGift ? 0 : Math.max(0, l.qty)), 0);
}

// ===========================================================================
// Status & schedule
// ===========================================================================

/** Live status for lists and checks. */
export function promoStatus(p: Promotion, now = Date.now()): PromoStatus {
  if (p.state === 'draft') return 'draft';
  if (p.state === 'paused') return 'paused';
  const s = p.schedule || {};
  if (s.endsAt && now > s.endsAt) return 'expired';
  const total = p.limits?.totalUses;
  if (total != null && (p.usedCount || 0) >= total) return 'depleted';
  if (s.startsAt && now < s.startsAt) return 'scheduled';
  return 'active';
}

/** Is `now` inside the weekday / time-of-day window? (null = no window) */
function windowError(p: Promotion, now: number): string | null {
  const s = p.schedule;
  if (!s) return null;
  const { weekday, minutes } = saClock(now);
  if (nonEmpty(s.weekdays) && !s.weekdays!.includes(weekday)) {
    const names = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
    return 'This offer is only valid on ' + s.weekdays!.slice().sort().map((d) => names[d]).join(', ') + '.';
  }
  const from = hhmm(s.timeFrom), to = hhmm(s.timeTo);
  if (from != null && to != null && from !== to) {
    const inside = from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
    if (!inside) return `This offer is only valid between ${s.timeFrom} and ${s.timeTo}.`;
  }
  return null;
}

// ===========================================================================
// Conditions (AND / OR, nested)
// ===========================================================================

interface CondFacts {
  subtotal: number; quantity: number; qualifyingSubtotal: number; qualifyingQuantity: number;
  uniqueProducts: number; products: string[]; categories: string[]; genders: string[]; tags: string[]; sizes: string[];
  channel: Channel; dayOfWeek: number; timeOfDay: number;
  customerKnown: boolean; customerOrderCount: number | null; firstOrder: boolean | null;
  daysSinceLastOrder: number | null; customer: string | null;
}

function compare(actual: unknown, op: Operator, expected: Condition['value']): boolean {
  const list = Array.isArray(expected) ? expected.map((v) => norm(v)) : [norm(expected)];
  if (Array.isArray(actual)) {
    const have = actual.map(norm);
    switch (op) {
      case 'contains': case 'in': case 'eq': return list.some((v) => have.includes(v));
      case 'notContains': case 'notIn': case 'neq': return !list.some((v) => have.includes(v));
      default: return false;
    }
  }
  if (typeof actual === 'number') {
    const e = Number(Array.isArray(expected) ? expected[0] : expected);
    switch (op) {
      case 'eq': return actual === e;
      case 'neq': return actual !== e;
      case 'gt': return actual > e;
      case 'gte': return actual >= e;
      case 'lt': return actual < e;
      case 'lte': return actual <= e;
      case 'in': return list.map(Number).includes(actual);
      case 'notIn': return !list.map(Number).includes(actual);
      default: return false;
    }
  }
  const a = norm(actual);
  switch (op) {
    case 'eq': case 'in': return list.includes(a);
    case 'neq': case 'notIn': return !list.includes(a);
    case 'contains': return list.some((v) => a.includes(v));
    case 'notContains': return !list.some((v) => a.includes(v));
    default: return false;
  }
}

const CUSTOMER_FIELDS: ConditionField[] = ['customerOrderCount', 'firstOrder', 'daysSinceLastOrder', 'customer'];

function evalCondition(c: Condition, f: CondFacts): boolean {
  if (CUSTOMER_FIELDS.includes(c.field) && !f.customerKnown) return false;
  switch (c.field) {
    case 'subtotal': return compare(f.subtotal, c.op, c.value);
    case 'quantity': return compare(f.quantity, c.op, c.value);
    case 'qualifyingSubtotal': return compare(f.qualifyingSubtotal, c.op, c.value);
    case 'qualifyingQuantity': return compare(f.qualifyingQuantity, c.op, c.value);
    case 'uniqueProducts': return compare(f.uniqueProducts, c.op, c.value);
    case 'productInCart': return compare(f.products, c.op, c.value);
    case 'categoryInCart': return compare(f.categories, c.op, c.value);
    case 'genderInCart': return compare(f.genders, c.op, c.value);
    case 'tagInCart': return compare(f.tags, c.op, c.value);
    case 'sizeInCart': return compare(f.sizes, c.op, c.value);
    case 'channel': return compare(f.channel, c.op, c.value);
    case 'dayOfWeek': return compare(f.dayOfWeek, c.op, c.value);
    case 'timeOfDay': {
      const v = Array.isArray(c.value) ? c.value[0] : c.value;
      const e = hhmm(String(v));
      return e != null && compare(f.timeOfDay, c.op, e);
    }
    case 'customerOrderCount': return f.customerOrderCount != null && compare(f.customerOrderCount, c.op, c.value);
    case 'firstOrder': return f.firstOrder != null && compare(f.firstOrder ? 'true' : 'false', c.op, String(c.value));
    case 'daysSinceLastOrder': return f.daysSinceLastOrder != null && compare(f.daysSinceLastOrder, c.op, c.value);
    case 'customer': return f.customer != null && compare(f.customer, c.op, c.value);
  }
  return false;
}

function isGroup(x: Condition | ConditionGroup): x is ConditionGroup {
  return (x as ConditionGroup).items !== undefined;
}

export function evalConditions(g: ConditionGroup | null | undefined, f: CondFacts): boolean {
  if (!g || !g.items || !g.items.length) return true;
  const test = (x: Condition | ConditionGroup) => (isGroup(x) ? evalConditions(x, f) : evalCondition(x, f));
  return g.match === 'any' ? g.items.some(test) : g.items.every(test);
}

/** Does the condition tree look at the customer? */
function usesCustomer(g: ConditionGroup | null | undefined): boolean {
  if (!g) return false;
  return g.items.some((x) => (isGroup(x) ? usesCustomer(x) : CUSTOMER_FIELDS.includes(x.field)));
}

function factsFor(p: Promotion, lines: CartLine[], ctx: PriceContext, now: number): CondFacts {
  const real = lines.filter((l) => !l.isGift && l.qty > 0);
  const q = real.filter((l) => lineQualifies(p, l));
  const { weekday, minutes } = saClock(now);
  const cu = ctx.customer;
  const paid = cu && cu.paidOrderCount != null ? Number(cu.paidOrderCount) : null;
  const last = cu && cu.lastPaidOrderAt ? Number(cu.lastPaidOrderAt) : null;
  return {
    subtotal: toRand(cartSubtotalCents(real)),
    quantity: cartUnits(real),
    qualifyingSubtotal: toRand(cartSubtotalCents(q)),
    qualifyingQuantity: cartUnits(q),
    uniqueProducts: new Set(real.map((l) => l.productId)).size,
    products: real.map((l) => l.productId),
    categories: real.map((l) => String(l.category || '')),
    genders: real.map((l) => String(l.gender || '')),
    tags: real.flatMap((l) => l.tags || []),
    sizes: real.map(lineSizeKey),
    channel: ctx.channel,
    dayOfWeek: weekday,
    timeOfDay: minutes,
    customerKnown: !!cu,
    customerOrderCount: paid,
    firstOrder: paid == null ? null : paid === 0,
    daysSinceLastOrder: last == null ? null : Math.floor((now - last) / 86400000),
    customer: cu?.key ?? null,
  };
}

// ===========================================================================
// Reward maths
// ===========================================================================

/** Floating per-unit discounts (cents), before rounding. */
interface Raw { per: number[]; note: string; units: Unit[]; unmet?: { reason: string; hint: string | null } }

function rawSavings(p: Promotion, qualifyingUnits: Unit[], lines: CartLine[]): Raw {
  const r0 = p.reward;
  if (r0.kind === 'bxgy') return bxgySavings(p, r0, qualifyingUnits, lines);
  if (r0.kind === 'bundle') return bundleSavings(p, r0, lines);
  if (r0.kind === 'tiered') return tieredSavings(r0, qualifyingUnits);
  return { ...simpleSavings(p, qualifyingUnits), units: qualifyingUnits };
}

function simpleSavings(p: Promotion, units: Unit[]): { per: number[]; note: string } {
  const r = p.reward;
  const per = units.map(() => 0);
  const lim = p.limits || {};
  const capUnits = (n: number) => (lim.maxDiscountedUnits && lim.maxDiscountedUnits > 0 ? Math.min(n, lim.maxDiscountedUnits) : n);

  // Order of units by price, keeping their index.
  const byPrice = (desc: boolean) => units.map((u, i) => ({ i, c: u.cents })).sort((a, b) => (desc ? b.c - a.c : a.c - b.c) || a.i - b.i);

  if (r.kind === 'percent' || r.kind === 'fixed') {
    const value = r.kind === 'percent' ? Number(r.percent) || 0 : toCents(r.amount);
    if (r.applyTo === 'qualifying') {
      // Percent of / amount off the qualifying subtotal, spread by price.
      const base = units.reduce((s, u) => s + u.cents, 0);
      if (!base) return { per, note: '' };
      const total = r.kind === 'percent' ? (base * value) / 100 : Math.min(value, base);
      units.forEach((u, i) => (per[i] = (total * u.cents) / base));
      return { per, note: r.kind === 'percent' ? `${value}% off the qualifying items` : `${fmtRand(value)} off the qualifying items` };
    }
    let pick: number[];
    if (r.applyTo === 'each') {
      pick = capUnits(units.length) < units.length ? byPrice(true).slice(0, capUnits(units.length)).map((x) => x.i) : units.map((_, i) => i);
    } else {
      const n = capUnits(Math.max(1, Number(r.count) || 1));
      pick = byPrice(r.applyTo === 'mostExpensive').slice(0, n).map((x) => x.i);
    }
    for (const i of pick) per[i] = r.kind === 'percent' ? (units[i].cents * value) / 100 : Math.min(value, units[i].cents);
    const what = r.applyTo === 'each' ? 'each qualifying item' : r.applyTo === 'cheapest' ? `the cheapest ${pick.length > 1 ? pick.length + ' items' : 'item'}` : `the most expensive ${pick.length > 1 ? pick.length + ' items' : 'item'}`;
    return { per, note: (r.kind === 'percent' ? `${value}% off ` : `${fmtRand(value)} off `) + what };
  }

  if (r.kind === 'price') {
    const price = toCents(r.price);
    const order = byPrice(true).slice(0, capUnits(units.length));
    for (const { i } of order) per[i] = Math.max(0, units[i].cents - price);
    return { per, note: `Special price ${fmtRand(price)} per item` };
  }

  if (r.kind === 'multibuy') {
    const n = Math.max(1, Math.floor(Number(r.groupSize) || 1));
    const sorted = byPrice(true); // most expensive first (legacy behaviour)
    // Sets across all qualifying items (mix and match), or only within one product.
    const sets: { i: number; c: number }[][] = [];
    if (r.sameProduct) {
      const byProduct = new Map<string, { i: number; c: number }[]>();
      for (const x of sorted) byProduct.set(units[x.i].product, [...(byProduct.get(units[x.i].product) || []), x]);
      for (const list of byProduct.values()) for (let k = 0; k + n <= list.length; k += n) sets.push(list.slice(k, k + n));
      sets.sort((a, b) => b.reduce((t, x) => t + x.c, 0) - a.reduce((t, x) => t + x.c, 0));
    } else {
      for (let k = 0; k + n <= sorted.length; k += n) sets.push(sorted.slice(k, k + n));
    }
    let groups = sets.length;
    if (lim.maxApplications && lim.maxApplications > 0) groups = Math.min(groups, lim.maxApplications);
    const value = Number(r.value) || 0;
    for (let g = 0; g < groups; g++) {
      const set = sets[g];
      const setSum = set.reduce((s, x) => s + x.c, 0);
      if (r.reward === 'percent') set.forEach((x) => (per[x.i] = (x.c * value) / 100));
      else if (r.reward === 'fixed' || r.reward === 'price') {
        const off = r.reward === 'fixed' ? toCents(value) : Math.max(0, setSum - toCents(value));
        // Spread the set's saving across its units by price (amount may exceed set for 'fixed'; capped later).
        set.forEach((x) => (per[x.i] = setSum ? (off * x.c) / setSum : 0));
      } else {
        const k = Math.max(1, Math.floor(Number(r.freeCount) || 1));
        const pct = Number(r.freePercent) > 0 && Number(r.freePercent) < 100 ? Number(r.freePercent) : 100;
        for (let j = 0; j < k && j < set.length; j++) {
          const x = set[set.length - 1 - j]; // cheapest in the set
          per[x.i] = (x.c * pct) / 100;
        }
      }
    }
    const what = r.reward === 'percent' ? `${value}% off` : r.reward === 'fixed' ? `${fmtRand(toCents(value))} off` : r.reward === 'price' ? `for ${fmtRand(toCents(value))}` : (Number(r.freePercent) > 0 && Number(r.freePercent) < 100 ? `${r.freeCount || 1} at ${r.freePercent}% off` : `${r.freeCount || 1} free`);
    return { per, note: `Every ${n} qualifying items: ${what}` + (groups ? ` (${groups} set${groups === 1 ? '' : 's'})` : '') };
  }
  return { per, note: '' };
}

/** Reward one "get" unit. */
function rewardUnit(kind: 'free' | 'percent' | 'fixed' | 'price', value: number, cents: number): number {
  if (kind === 'free') return cents;
  if (kind === 'percent') return (cents * Math.min(100, Math.max(0, value))) / 100;
  if (kind === 'fixed') return Math.min(toCents(value), cents);
  return Math.max(0, cents - toCents(value)); // price
}

function rewardWords(kind: 'free' | 'percent' | 'fixed' | 'price', value: number): string {
  return kind === 'free' ? 'free' : kind === 'percent' ? value + '% off' : kind === 'fixed' ? fmtRand(toCents(value)) + ' off' : 'for ' + fmtRand(toCents(value));
}

function bxgySavings(p: Promotion, r: Extract<Reward, { kind: 'bxgy' }>, qual: Unit[], lines: CartLine[]): Raw {
  const buyQty = Math.max(1, Math.floor(Number(r.buyQty) || 1));
  const getQty = Math.max(1, Math.floor(Number(r.getQty) || 1));
  const value = Number(r.value) || 0;
  const name = p.description || p.name;
  // One pool of every eligible bottle; buy items must qualify, get items must match `get`.
  const units = eligibleUnits(p, lines);
  const qualLines = new Set(qual.map((q) => q.line));
  const separate = !!r.get && !selectorEmpty(r.get);
  const isBuy = units.map((u) => qualLines.has(u.line));
  const isGet = units.map((u, i) => (separate ? matchesSelector(r.get!, lines[u.line]) : isBuy[i]));
  const per = units.map(() => 0);
  const used = units.map(() => false);
  const desc = units.map((u, i) => ({ i, c: u.cents })).sort((a, b) => b.c - a.c || a.i - b.i);
  const asc = desc.slice().reverse();
  const maxApps = p.limits?.maxApplications && p.limits.maxApplications > 0 ? p.limits.maxApplications : Infinity;
  let apps = 0;
  while (apps < maxApps) {
    // Reserve the cheapest reward items first, then the dearest remaining buy items.
    const gets = asc.filter((x) => isGet[x.i] && !used[x.i]).slice(0, getQty);
    if (gets.length < getQty) break;
    const getSet = new Set(gets.map((x) => x.i));
    const buys = desc.filter((x) => isBuy[x.i] && !used[x.i] && !getSet.has(x.i)).slice(0, buyQty);
    if (buys.length < buyQty) break;
    for (const x of buys) used[x.i] = true;
    for (const x of gets) { used[x.i] = true; per[x.i] = rewardUnit(r.reward, value, x.c); }
    apps++;
  }
  const note = 'Buy ' + buyQty + ', get ' + getQty + ' ' + rewardWords(r.reward, value) + (apps ? ' (x' + apps + ')' : '');
  if (!apps) {
    const haveBuy = isBuy.filter(Boolean).length;
    const haveGet = isGet.filter(Boolean).length;
    let hint: string;
    if (!separate) {
      const k = Math.max(1, buyQty + getQty - haveBuy);
      hint = 'Add ' + k + ' more qualifying ' + (k === 1 ? 'item' : 'items') + ' to get ' + name + '.';
    } else if (haveBuy < buyQty) {
      const k = buyQty - haveBuy;
      hint = 'Add ' + k + ' more qualifying ' + (k === 1 ? 'item' : 'items') + ' to get ' + name + '.';
    } else {
      const k = Math.max(1, getQty - haveGet);
      hint = 'Add ' + k + ' reward ' + (k === 1 ? 'item' : 'items') + ' to get ' + name + '.';
    }
    return { per, note, units, unmet: { reason: 'Buy ' + buyQty + ' qualifying ' + (buyQty === 1 ? 'item' : 'items') + ' and add ' + getQty + ' reward ' + (getQty === 1 ? 'item' : 'items') + ' to use this offer.', hint } };
  }
  return { per, note, units };
}

function tieredSavings(r: Extract<Reward, { kind: 'tiered' }>, units: Unit[]): Raw {
  const per = units.map(() => 0);
  const tiers = (r.tiers || []).filter((t) => Number(t.min) > 0).slice().sort((a, b) => a.min - b.min);
  const spend = r.basis === 'spend';
  const measure = spend ? units.reduce((t, u) => t + u.cents, 0) : units.length;
  const reachedTier = (t: { min: number }) => (spend ? measure >= toCents(t.min) : measure >= t.min);
  const reached = tiers.filter(reachedTier);
  const tier = reached.length ? reached[reached.length - 1] : null;
  const next = tiers.find((t) => !reachedTier(t)) || null;
  const label = (t: { type: string; value: number }) =>
    t.type === 'percent' ? t.value + '% off' : t.type === 'fixed' ? fmtRand(toCents(t.value)) + ' off' : fmtRand(toCents(t.value)) + ' each';
  const nextHint = next
    ? (spend
      ? 'Spend ' + fmtRand(toCents(next.min) - measure) + ' more on qualifying items for ' + label(next) + '.'
      : 'Add ' + (next.min - measure) + ' more qualifying ' + (next.min - measure === 1 ? 'item' : 'items') + ' for ' + label(next) + '.')
    : null;
  if (!tier) {
    const first = tiers[0];
    const reason = !first ? 'This offer has no tiers set up.'
      : spend ? 'Spend at least ' + fmtRand(toCents(first.min)) + ' on qualifying items to use this offer.'
        : 'Add at least ' + first.min + ' qualifying items to use this offer.';
    return { per, note: '', units, unmet: { reason, hint: nextHint } };
  }
  const base = units.reduce((t, u) => t + u.cents, 0);
  if (tier.type === 'percent') units.forEach((u, i) => (per[i] = (u.cents * tier.value) / 100));
  else if (tier.type === 'fixed') {
    const off = Math.min(toCents(tier.value), base);
    units.forEach((u, i) => (per[i] = base ? (off * u.cents) / base : 0));
  } else units.forEach((u, i) => (per[i] = Math.max(0, u.cents - toCents(tier.value))));
  const basis = spend ? 'spend ' + fmtRand(toCents(tier.min)) + '+' : tier.min + '+ items';
  return { per, note: 'Tier ' + basis + ': ' + label(tier) + (nextHint ? ' (next: ' + nextHint.replace(/.$/, '') + ')' : ''), units };
}

function bundleSavings(p: Promotion, r: Extract<Reward, { kind: 'bundle' }>, lines: CartLine[]): Raw {
  const units = eligibleUnits(p, lines);
  const per = units.map(() => 0);
  const comps = (r.components || []).filter((c) => (Number(c.qty) || 0) > 0);
  const used = units.map(() => false);
  const desc = units.map((u, i) => ({ i, c: u.cents })).sort((a, b) => b.c - a.c || a.i - b.i);
  const maxApps = p.limits?.maxApplications && p.limits.maxApplications > 0 ? p.limits.maxApplications : Infinity;
  const fits = (c: { selector: Selector }, x: { i: number }) => matchesSelector(c.selector || {}, lines[units[x.i].line]);
  let sets = 0;
  let missing: string[] = [];
  while (comps.length && sets < maxApps) {
    const taken: number[] = [];
    const lack: string[] = [];
    // Narrowest components first, so broad ones don't take their bottles.
    const order = comps
      .map((c) => ({ c, n: desc.filter((x) => !used[x.i] && fits(c, x)).length }))
      .sort((a, b) => a.n - b.n);
    for (const { c } of order) {
      const pick = desc.filter((x) => !used[x.i] && !taken.includes(x.i) && fits(c, x)).slice(0, c.qty);
      if (pick.length < c.qty) lack.push((c.qty - pick.length) + ' x ' + (c.label || 'matching item'));
      taken.push(...pick.map((x) => x.i));
    }
    if (lack.length) { if (!sets) missing = lack; break; }
    const sum = taken.reduce((t, i) => t + units[i].cents, 0);
    const off = r.pricing === 'price' ? Math.max(0, sum - toCents(r.value)) : r.pricing === 'percent' ? (sum * r.value) / 100 : Math.min(toCents(r.value), sum);
    for (const i of taken) { used[i] = true; per[i] = sum ? (off * units[i].cents) / sum : 0; }
    sets++;
  }
  const what = r.pricing === 'price' ? 'for ' + fmtRand(toCents(r.value)) : r.pricing === 'percent' ? r.value + '% off' : fmtRand(toCents(r.value)) + ' off';
  if (!sets) {
    const need = missing.join(', ') || 'the bundle items';
    return { per, note: '', units, unmet: { reason: 'Add the full bundle to use this offer: ' + need + '.', hint: 'Add ' + need + ' to get ' + (p.description || p.name) + '.' } };
  }
  return { per, note: 'Bundle ' + what + (sets > 1 ? ' (x' + sets + ')' : ''), units };
}

/**
 * Round the total once (like the old engine), then split it into whole
 * cents per line so the parts always add up exactly (largest remainder).
 */
function allocate(units: Unit[], per: number[], totalCents: number): LineSaving[] {
  const byLine = new Map<number, number>();
  per.forEach((v, i) => byLine.set(units[i].line, (byLine.get(units[i].line) || 0) + v));
  const raw = [...byLine.entries()].filter(([, v]) => v > 0);
  const sum = raw.reduce((s, [, v]) => s + v, 0);
  if (!sum || totalCents <= 0) return [];
  const parts = raw.map(([line, v]) => {
    const exact = (v / sum) * totalCents;
    return { line, cents: Math.floor(exact), rem: exact - Math.floor(exact) };
  });
  let left = totalCents - parts.reduce((s, p) => s + p.cents, 0);
  parts.slice().sort((a, b) => b.rem - a.rem || a.line - b.line).forEach((p) => { if (left > 0) { p.cents++; left--; } });
  return parts.filter((p) => p.cents > 0).map(({ line, cents }) => ({ line, cents })).sort((a, b) => a.line - b.line);
}

// ===========================================================================
// Evaluate one promotion
// ===========================================================================

function result(p: Promotion, partial: Partial<PromoResult>): PromoResult {
  const discountCents = partial.discountCents || 0;
  const deliveryWaivedCents = partial.deliveryWaivedCents || 0;
  return {
    promotionId: p.id,
    name: p.name,
    code: p.code ? String(p.code).toUpperCase() : null,
    method: p.method,
    ok: false,
    reason: null,
    savings: [],
    qualifying: [],
    breakdown: [],
    hint: null,
    priority: Number(p.priority) || 0,
    gifts: [],
    giftValueCents: 0,
    ...partial,
    discountCents,
    discount: toRand(discountCents),
    deliveryWaivedCents,
    deliveryWaived: toRand(deliveryWaivedCents),
  };
}

function minUnitsFor(p: Promotion): number {
  return p.reward.kind === 'multibuy' ? Math.max(1, Math.floor(Number(p.reward.groupSize) || 1)) : 0;
}

/**
 * Can this promotion be used on this cart, and what is it worth?
 * Messages and check order match the old discount-code engine exactly for
 * legacy codes (the storefront shows them to shoppers).
 */
export function evaluatePromotion(p: Promotion, lines: CartLine[], ctx: PriceContext): PromoResult {
  const now = ctx.now ?? Date.now();
  const isCode = p.method === 'coupon';
  const word = isCode ? 'code' : 'offer';
  const fail = (reason: string, extra: Partial<PromoResult> = {}) => result(p, { ok: false, reason, ...extra });
  const real = lines.filter((l) => !l.isGift && l.qty > 0);
  const subtotal = cartSubtotalCents(real);

  // --- state, channel, schedule, limits (legacy order) ---
  if (p.state !== 'active') return fail(`This ${word} is not active.`);
  if (!p.channels || !p.channels.includes(ctx.channel)) {
    return fail(ctx.channel === 'pos' ? `This ${word} can't be used at the till.` : `This ${word} isn't valid online.`);
  }
  const s = p.schedule || {};
  if (s.startsAt && now < s.startsAt) return fail(`This ${word} is only valid from ${fmtDay(s.startsAt)}.`);
  if (s.endsAt && now > s.endsAt) return fail(`This ${word} has expired.`);
  const lim = p.limits || {};
  if (lim.totalUses != null && (p.usedCount || 0) >= lim.totalUses) return fail(`This ${word} has reached its usage limit.`);
  const win = windowError(p, now);
  if (win) return fail(win);

  // --- spend / targeting / quantity ---
  const units = qualifyingUnits(p, real);
  const targeted = isTargeted(p);
  const what = targeted ? 'qualifying items' : 'items';
  const qualifying = [...new Set(units.map((u) => u.line))];

  if (p.minSpend && subtotal < toCents(p.minSpend)) {
    const short = toCents(p.minSpend) - subtotal;
    return fail(`Spend at least R${p.minSpend} to use this ${word}.`, { hint: `Spend ${fmtRand(short)} more to get ${p.description || p.name}.`, qualifying });
  }
  if (targeted && units.length === 0) return fail(`This ${word} isn't valid for the items in your cart.`);
  if (p.minQty && units.length < p.minQty) {
    const k = p.minQty - units.length;
    return fail(`Add at least ${p.minQty} ${what} to use this ${word}.`, { hint: `Add ${k} more ${k === 1 ? what.replace(/s$/, '') : what} to get ${p.description || p.name}.`, qualifying });
  }
  const need = minUnitsFor(p);
  if (need && units.length < need) {
    const k = need - units.length;
    return fail(`Add at least ${need} ${what} to use this ${word}.`, { hint: `Add ${k} more ${k === 1 ? what.replace(/s$/, '') : what} to get ${p.description || p.name}.`, qualifying });
  }

  // --- grouped conditions ---
  const facts = factsFor(p, real, ctx, now);
  // A customer is only required when the rules can't pass without one
  // (e.g. "spend R300 OR first order" still works for a walk-in who spends R300).
  const conditionsNeedCustomer = usesCustomer(p.conditions) && !evalConditions(p.conditions, { ...facts, customerKnown: false });
  const needsCustomer = conditionsNeedCustomer || (lim.perCustomer != null && lim.perCustomer > 0);
  const skipCustomerRules = !!p.legacy && ctx.channel === 'pos'; // old codes never checked customers at the till
  if (needsCustomer && !ctx.customer && !skipCustomerRules) {
    if (ctx.channel === 'pos') return fail('Pick the customer to use this ' + word + '.');
    return fail(lim.perCustomer
      ? `Please sign in to use this ${word} — it's limited to one use per customer.`
      : `Please sign in to use this ${word} — it's for first orders only.`);
  }
  if (!skipCustomerRules && ctx.customer) {
    if (lim.perCustomer != null && lim.perCustomer > 0) {
      const used = Number(ctx.customer.promoUses?.[p.id] || 0);
      if (used >= lim.perCustomer) return fail(isCode ? "You've already used this code." : "You've already had this offer.");
    }
  }
  if (!evalConditions(p.conditions, skipCustomerRules ? { ...facts, customerKnown: false } : facts)) {
    if (skipCustomerRules && usesCustomer(p.conditions)) {
      // Legacy first-order code at the till: customer rule ignored, rest must pass.
      const stripped = stripCustomer(p.conditions);
      if (!evalConditions(stripped, facts)) return fail(`This ${word} isn't valid for this cart.`);
    } else if (p.legacy && facts.firstOrder === false) {
      return fail('This code is only for your first order.');
    } else {
      return fail(`This ${word} isn't valid for this cart.`);
    }
  }

  // --- value ---
  const raw = rawSavings(p, units, real);
  if (raw.unmet) return fail(raw.unmet.reason, { hint: raw.unmet.hint, qualifying });
  const pool = raw.units;
  const baseCents = pool.reduce((t, u) => t + u.cents, 0);
  let total = Math.round(raw.per.reduce((t, v) => t + v, 0));
  const r = p.reward;
  if (p.legacy && r.kind === 'multibuy' && r.reward === 'price') {
    // Old "N for R…" codes netted all sets together (a cheap set could offset a dear one).
    const n = Math.max(1, Math.floor(Number(r.groupSize) || 1));
    const sorted = units.map((u) => u.cents).sort((a, b) => b - a);
    const groups = Math.floor(sorted.length / n);
    const partSum = sorted.slice(0, groups * n).reduce((t, c) => t + c, 0);
    total = Math.round(Math.max(0, partSum - groups * toCents(Number(r.value) || 0)));
  }
  const breakdown: string[] = [];
  if (raw.note) breakdown.push(raw.note);
  if (lim.maxDiscount != null && lim.maxDiscount > 0 && total > toCents(lim.maxDiscount)) {
    total = toCents(lim.maxDiscount);
    breakdown.push(`Capped at ${fmtRand(total)}`);
  }
  if (total > baseCents) total = baseCents; // never more than the items cost
  const savings = allocate(pool, raw.per, total);

  let waived = 0;
  if (p.freeDelivery && ctx.channel === 'online' && ctx.deliveryMethod === 'delivery' && (ctx.deliveryFee || 0) > 0) {
    waived = toCents(ctx.deliveryFee || 0);
    breakdown.push(`Free delivery (${fmtRand(waived)})`);
  }

  // Old multi-buy codes were valid once the set was complete, even at R0.
  const legacyMultibuy = !!p.legacy && p.reward.kind === 'multibuy';
  // Free gifts (stock checked; a gift that's out of stock is skipped).
  const gifts: Gift[] = [];
  let giftValue = 0;
  const outOfStock: string[] = [];
  for (const g of p.gifts || []) {
    const qty = Math.max(1, Math.floor(Number(g.qty) || 1));
    const stock = ctx.giftStock ? ctx.giftStock[giftKey(g.productId, g.sizeKey)] : undefined;
    if (stock != null && stock < qty) { outOfStock.push(g.name); continue; }
    gifts.push({ ...g, qty });
    giftValue += toCents(g.value) * qty;
    breakdown.push('Free gift: ' + qty + ' x ' + g.name);
  }
  if (outOfStock.length) breakdown.push('Gift out of stock: ' + outOfStock.join(', '));

  if (total <= 0 && waived <= 0 && !legacyMultibuy && !gifts.length) {
    if (outOfStock.length) return fail('Sorry, the free gift is out of stock.');
    if (p.freeDelivery && ctx.channel === 'pos') return fail(`This ${word} only gives free delivery on online orders.`);
    if (!p.freeDelivery) return fail(`This ${word} gives no discount on your cart.`);
    // Free-delivery-only promotion on an order that pays no delivery: valid, worth nothing.
  }
  if (total > 0) breakdown.push(`You save ${fmtRand(total)}`);
  return result(p, { ok: true, discountCents: total, deliveryWaivedCents: waived, savings, qualifying, breakdown, gifts, giftValueCents: giftValue });
}

function stripCustomer(g: ConditionGroup | null | undefined): ConditionGroup | null {
  if (!g) return null;
  const items = g.items
    .map((x) => (isGroup(x) ? stripCustomer(x) : CUSTOMER_FIELDS.includes(x.field) ? null : x))
    .filter((x): x is Condition | ConditionGroup => !!x && (!isGroup(x) || x.items.length > 0));
  return { match: g.match, items };
}

// ===========================================================================
// Price a cart: one discount per sale
// ===========================================================================

/**
 * Price a cart. Automatic promotions apply on their own; coupon promotions
 * only when their code is entered. ONE discount per sale: the most valuable
 * eligible promotion wins (ties: higher priority, then an entered code).
 */
export function priceCart(promotions: Promotion[], lines: CartLine[], ctx: PriceContext, codes: string[] = []): CartQuote {
  const entered = codes.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean);
  const real = lines.filter((l) => !l.isGift && l.qty > 0);
  const subtotalCents = cartSubtotalCents(real);
  const feeCents = toCents(ctx.deliveryFee || 0);

  const considered: PromoResult[] = [];
  for (const p of promotions) {
    if (p.method === 'coupon' && !(p.code && entered.includes(String(p.code).toUpperCase()))) continue;
    considered.push(evaluatePromotion(p, lines, ctx));
  }
  const value = (r: PromoResult) => r.discountCents + r.deliveryWaivedCents + r.giftValueCents;
  const eligible = considered.filter((r) => r.ok);
  eligible.sort((a, b) => value(b) - value(a) || b.priority - a.priority || (a.method === 'coupon' ? -1 : 1) - (b.method === 'coupon' ? -1 : 1));
  const applied = eligible.length ? eligible[0] : null;

  const rejectedCodes: { code: string; reason: string }[] = [];
  for (const code of entered) {
    const r = considered.find((x) => x.code === code);
    if (!r) rejectedCodes.push({ code, reason: 'That code is not valid.' });
    else if (!r.ok) rejectedCodes.push({ code, reason: r.reason || 'That code can’t be used.' });
    else if (applied && applied !== r) rejectedCodes.push({ code, reason: `A better offer already applies: ${applied.name}. Only one discount per sale.` });
  }

  const hints = considered
    .filter((r) => !r.ok && r.method === 'automatic' && r.hint)
    .map((r) => r.hint as string);

  const discountCents = applied ? applied.discountCents : 0;
  const deliveryFeeCents = Math.max(0, feeCents - (applied ? applied.deliveryWaivedCents : 0));
  const totalCents = Math.max(0, subtotalCents - discountCents + deliveryFeeCents);
  return {
    subtotalCents, subtotal: toRand(subtotalCents),
    applied, discountCents, discount: toRand(discountCents),
    deliveryFeeCents, deliveryFee: toRand(deliveryFeeCents),
    totalCents, total: toRand(totalCents),
    considered, rejectedCodes, hints,
  };
}

// ===========================================================================
// Old discount codes (discounts/{CODE}) → promotions, with identical behaviour
// ===========================================================================

/** Shape of an old discount code document (kept as-is in Firestore). */
export interface LegacyDiscount {
  code: string;
  type?: 'percent' | 'fixed';
  value?: number;
  active?: boolean;
  scope?: 'online' | 'pos' | 'both';
  minSpend?: number | null;
  maxUses?: number | null;
  usedCount?: number | null;
  expiresAt?: number | null;
  mechanic?: 'order' | 'item' | 'bundle';
  bundleQty?: number | null;
  bundleReward?: 'percent' | 'fixed' | 'price' | 'free' | null;
  bundleValue?: number | null;
  bundleFree?: number | null;
  bundleFreePercent?: number | null;
  startsAt?: number | null;
  freeDelivery?: boolean;
  productIds?: string[] | null;
  gender?: string | null;
  category?: string | null;
  sizeKeys?: string[] | null;
  minQty?: number | null;
  maxDiscount?: number | null;
  oncePerCustomer?: boolean;
  firstOrderOnly?: boolean;
}

export function legacyPromotionId(code: string): string {
  return 'legacy:' + String(code || '').trim().toUpperCase();
}

export function fromLegacyDiscount(d: LegacyDiscount): Promotion {
  const code = String(d.code || '').trim().toUpperCase();
  const mech = d.mechanic || 'order';
  const value = Number(d.value || 0);
  let reward: Reward;
  if (mech === 'item') {
    reward = d.type === 'percent' ? { kind: 'percent', percent: value, applyTo: 'each' } : { kind: 'fixed', amount: value, applyTo: 'each' };
  } else if (mech === 'bundle') {
    reward = {
      kind: 'multibuy',
      groupSize: Math.max(1, Number(d.bundleQty) || 1),
      reward: d.bundleReward || 'percent',
      value: Number(d.bundleValue || 0),
      freeCount: Math.max(1, Number(d.bundleFree) || 1),
      freePercent: d.bundleFreePercent ?? null,
    };
  } else {
    reward = d.type === 'percent' ? { kind: 'percent', percent: value, applyTo: 'qualifying' } : { kind: 'fixed', amount: value, applyTo: 'qualifying' };
  }
  const include: Selector = {
    productIds: d.productIds && d.productIds.length ? d.productIds.slice() : null,
    genders: norm(d.gender) ? [String(d.gender)] : null,
    categories: norm(d.category) ? [String(d.category)] : null,
    sizeKeys: d.sizeKeys && d.sizeKeys.length ? d.sizeKeys.slice() : null,
  };
  const scope = d.scope || 'both';
  return {
    id: legacyPromotionId(code),
    name: code,
    description: null,
    method: 'coupon',
    code,
    channels: scope === 'both' ? ['online', 'pos'] : [scope],
    state: d.active === true ? 'active' : 'paused',
    schedule: { startsAt: d.startsAt || null, endsAt: d.expiresAt || null },
    targeting: selectorEmpty(include) ? null : { include },
    minSpend: d.minSpend || null,
    minQty: d.minQty || null,
    conditions: d.firstOrderOnly === true ? { match: 'all', items: [{ field: 'firstOrder', op: 'eq', value: true }] } : null,
    reward,
    freeDelivery: d.freeDelivery === true,
    limits: {
      totalUses: d.maxUses ?? null,
      perCustomer: d.oncePerCustomer === true ? 1 : null,
      maxDiscount: d.maxDiscount != null && Number(d.maxDiscount) > 0 ? Number(d.maxDiscount) : null,
    },
    priority: 0,
    usedCount: Number(d.usedCount) || 0,
    legacy: true,
  };
}

// ===========================================================================
// Redemption bookkeeping helpers (the writers live with each channel)
// ===========================================================================

/** Document id for one promotion used on one order: retries can't double-count. */
export function redemptionId(orderId: string, promotionId: string): string {
  return (String(orderId) + '__' + String(promotionId)).replace(/[\/#?\[\]]/g, '_');
}

/** Document id for one customer's running use of one promotion. */
export function usageId(promotionId: string, key: string): string {
  return (String(promotionId) + '__' + String(key)).replace(/[\/#?\[\]]/g, '_');
}
