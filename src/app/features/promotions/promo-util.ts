/**
 * Promotions admin: the builder's form model, its conversion to / from the
 * engine's Promotion, validation and plain-language summaries.
 *
 * No maths lives here — prices always come from ../../promotions/engine.ts.
 */
import {
  ApplyTo, Condition, ConditionField, ConditionGroup, Gift, Operator, Promotion, PromoState, PromoStatus, Reward, Selector,
  customerKey, fmtDay, promoStatus,
} from '../../promotions/engine';
import {
  CustomerProfile, Discount, Order, PRODUCT_SIZE_LABELS, Product, ProductSizeKey, sizeOptions,
} from '../../models';

// ----------------------------------------------------------------- types

export type PromoType = 'percent' | 'fixed' | 'price' | 'multibuy' | 'bxgy' | 'bundle' | 'tiered' | 'spend' | 'gift' | 'delivery';

export interface TypeInfo { id: PromoType; icon: string; title: string; sub: string }

export const PROMO_TYPES: TypeInfo[] = [
  { id: 'percent', icon: 'percent', title: '% off', sub: 'e.g. 20% off men’s 50ml, or the cheapest item' },
  { id: 'fixed', icon: 'wallet', title: 'R off', sub: 'R off the order, each item or the cheapest item' },
  { id: 'price', icon: 'tag', title: 'Special price', sub: 'Temporary price per item, e.g. R249 each' },
  { id: 'multibuy', icon: 'layers', title: 'Multi-buy / mix & match', sub: 'e.g. any 3 for R600, or 3 for 2' },
  { id: 'bxgy', icon: 'bag', title: 'Buy X get Y', sub: 'Buy 2 get 1 free / half price / R off' },
  { id: 'bundle', icon: 'box', title: 'Bundle', sub: 'e.g. 1 men’s + 1 women’s 50ml for R700' },
  { id: 'tiered', icon: 'chart', title: 'Quantity tiers', sub: 'Buy 3+ save 10%, 5+ save 20%' },
  { id: 'spend', icon: 'target', title: 'Spend tiers', sub: 'Spend R500 save R50, R1000 save R150' },
  { id: 'gift', icon: 'star', title: 'Free gift only', sub: 'A free product when the rules are met' },
  { id: 'delivery', icon: 'truck', title: 'Free delivery', sub: 'Online delivery fee becomes R0' },
];

export const typeInfo = (t: PromoType | null | undefined): TypeInfo | undefined => PROMO_TYPES.find((x) => x.id === t);

export interface TierRow { min: number | null; type: 'percent' | 'fixed' | 'price'; value: number | null }
export interface BundleRow { selector: SelectorForm; qty: number | null; label: string }
export interface GiftRow { productId: string; sizeKey: string; qty: number | null }

/** Selector with always-present arrays (easy to bind). */
export interface SelectorForm { productIds: string[]; categories: string[]; genders: string[]; tags: string[]; sizeKeys: string[] }

export interface PromoForm {
  id: string | null;
  usedCount: number;
  // basics
  name: string;
  description: string;
  method: 'automatic' | 'coupon';
  code: string;
  online: boolean;
  pos: boolean;
  state: PromoState;
  startDate: string; startTime: string;
  endDate: string; endTime: string;
  weekdays: number[];
  timeFrom: string; timeTo: string;
  // mechanics
  type: PromoType | null;
  percent: number | null;
  amount: number | null;
  applyTo: ApplyTo;
  count: number | null;
  price: number | null;
  mbGroup: number | null;
  mbReward: 'percent' | 'fixed' | 'price' | 'free';
  mbValue: number | null;
  mbFreeCount: number | null;
  mbFreePercent: number | null;
  mbSame: boolean;
  bxBuy: number | null;
  bxGet: number | null;
  bxSeparate: boolean;
  bxGetSel: SelectorForm;
  bxReward: 'free' | 'percent' | 'fixed' | 'price';
  bxValue: number | null;
  components: BundleRow[];
  bundlePricing: 'price' | 'percent' | 'fixed';
  bundleValue: number | null;
  tiers: TierRow[];
  gifts: GiftRow[];
  freeDelivery: boolean;
  // eligibility
  include: SelectorForm;
  exclude: SelectorForm;
  excludeSaleItems: boolean;
  // conditions
  minSpend: number | null;
  minQty: number | null;
  conditions: ConditionGroup;
  // limits
  totalUses: number | null;
  perCustomer: number | null;
  maxDiscount: number | null;
  maxDiscountedUnits: number | null;
  maxApplications: number | null;
  priority: number | null;
}

export const emptySelector = (): SelectorForm => ({ productIds: [], categories: [], genders: [], tags: [], sizeKeys: [] });

export function emptyForm(): PromoForm {
  return {
    id: null, usedCount: 0,
    name: '', description: '', method: 'automatic', code: '', online: true, pos: true, state: 'active',
    startDate: '', startTime: '00:00', endDate: '', endTime: '23:59', weekdays: [], timeFrom: '', timeTo: '',
    type: null,
    percent: null, amount: null, applyTo: 'qualifying', count: 1, price: null,
    mbGroup: 3, mbReward: 'price', mbValue: null, mbFreeCount: 1, mbFreePercent: 100, mbSame: false,
    bxBuy: 2, bxGet: 1, bxSeparate: false, bxGetSel: emptySelector(), bxReward: 'free', bxValue: null,
    components: [{ selector: emptySelector(), qty: 1, label: '' }, { selector: emptySelector(), qty: 1, label: '' }],
    bundlePricing: 'price', bundleValue: null,
    tiers: [{ min: null, type: 'percent', value: null }, { min: null, type: 'percent', value: null }],
    gifts: [], freeDelivery: false,
    include: emptySelector(), exclude: emptySelector(), excludeSaleItems: false,
    minSpend: null, minQty: null, conditions: { match: 'all', items: [] },
    totalUses: null, perCustomer: null, maxDiscount: null, maxDiscountedUnits: null, maxApplications: null,
    priority: 0,
  };
}

// --------------------------------------------------------------- SA time

const SA_MS = 2 * 3600 * 1000;

/** "2026-12-01" + "08:30" (South African time) → epoch ms. */
export function saToMs(date: string, time: string, endOfMinute = false): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '');
  if (!m) return null;
  const t = /^(\d{1,2}):(\d{2})$/.exec(time || '') || ['', '0', '0'];
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +t[1], +t[2]) - SA_MS;
  return endOfMinute ? ms + 59_999 : ms;
}

export function msToSaDate(ms: number): string {
  const d = new Date(ms + SA_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function msToSaTime(ms: number): string {
  const d = new Date(ms + SA_MS);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

export const isHHMM = (s: string | null | undefined): boolean => /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(s || '').trim());

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Monday-first display order. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

// ------------------------------------------------------- form ↔ promotion

const nn = (v: unknown): number | null => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const num = (v: unknown): number => nn(v) ?? 0;

function selForm(s: Selector | null | undefined): SelectorForm {
  return {
    productIds: [...(s?.productIds || [])], categories: [...(s?.categories || [])], genders: [...(s?.genders || [])],
    tags: [...(s?.tags || [])], sizeKeys: [...(s?.sizeKeys || [])],
  };
}

export function selectorIsEmpty(s: SelectorForm | Selector | null | undefined): boolean {
  return !s || !((s.productIds?.length || 0) + (s.categories?.length || 0) + (s.genders?.length || 0) + (s.tags?.length || 0) + (s.sizeKeys?.length || 0));
}

function toSelector(s: SelectorForm): Selector | null {
  if (selectorIsEmpty(s)) return null;
  const out: Selector = {};
  if (s.productIds.length) out.productIds = [...s.productIds];
  if (s.categories.length) out.categories = [...s.categories];
  if (s.genders.length) out.genders = [...s.genders];
  if (s.tags.length) out.tags = [...s.tags];
  if (s.sizeKeys.length) out.sizeKeys = [...s.sizeKeys];
  return out;
}

/** Which builder type a stored promotion is. */
export function typeOf(p: Promotion): PromoType {
  const r = p.reward;
  switch (r.kind) {
    case 'percent': return 'percent';
    case 'fixed': return 'fixed';
    case 'price': return 'price';
    case 'multibuy': return 'multibuy';
    case 'bxgy': return 'bxgy';
    case 'bundle': return 'bundle';
    case 'tiered': return r.basis === 'spend' ? 'spend' : 'tiered';
    default: return (p.gifts || []).length ? 'gift' : p.freeDelivery ? 'delivery' : 'gift';
  }
}

function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)); }

export function formFromPromotion(p: Promotion): PromoForm {
  const f = emptyForm();
  const s = p.schedule || {};
  const t = typeOf(p);
  Object.assign(f, {
    id: p.id || null, usedCount: Number(p.usedCount) || 0,
    name: p.name || '', description: p.description || '', method: p.method, code: p.code || '',
    online: (p.channels || []).includes('online'), pos: (p.channels || []).includes('pos'), state: p.state,
    startDate: s.startsAt ? msToSaDate(s.startsAt) : '', startTime: s.startsAt ? msToSaTime(s.startsAt) : '00:00',
    endDate: s.endsAt ? msToSaDate(s.endsAt) : '', endTime: s.endsAt ? msToSaTime(s.endsAt) : '23:59',
    weekdays: [...(s.weekdays || [])], timeFrom: s.timeFrom || '', timeTo: s.timeTo || '',
    type: t,
    include: selForm(p.targeting?.include), exclude: selForm(p.targeting?.exclude), excludeSaleItems: !!p.targeting?.excludeSaleItems,
    minSpend: p.minSpend ?? null, minQty: p.minQty ?? null,
    conditions: p.conditions ? clone(p.conditions) : { match: 'all', items: [] },
    totalUses: p.limits?.totalUses ?? null, perCustomer: p.limits?.perCustomer ?? null, maxDiscount: p.limits?.maxDiscount ?? null,
    maxDiscountedUnits: p.limits?.maxDiscountedUnits ?? null, maxApplications: p.limits?.maxApplications ?? null,
    priority: p.priority ?? 0,
    gifts: (p.gifts || []).map((g) => ({ productId: g.productId, sizeKey: g.sizeKey || '', qty: g.qty })),
    freeDelivery: !!p.freeDelivery,
  } satisfies Partial<PromoForm>);
  const r = p.reward;
  switch (r.kind) {
    case 'percent': f.percent = r.percent; f.applyTo = r.applyTo; f.count = r.count ?? 1; break;
    case 'fixed': f.amount = r.amount; f.applyTo = r.applyTo; f.count = r.count ?? 1; break;
    case 'price': f.price = r.price; break;
    case 'multibuy':
      f.mbGroup = r.groupSize; f.mbReward = r.reward; f.mbValue = r.value ?? null; f.mbFreeCount = r.freeCount ?? 1;
      f.mbFreePercent = r.freePercent ?? 100; f.mbSame = !!r.sameProduct; break;
    case 'bxgy':
      f.bxBuy = r.buyQty; f.bxGet = r.getQty; f.bxSeparate = !selectorIsEmpty(r.get); f.bxGetSel = selForm(r.get);
      f.bxReward = r.reward; f.bxValue = r.value ?? null; break;
    case 'bundle':
      f.components = r.components.map((c) => ({ selector: selForm(c.selector), qty: c.qty, label: c.label || '' }));
      f.bundlePricing = r.pricing; f.bundleValue = r.value; break;
    case 'tiered':
      f.tiers = r.tiers.map((x) => ({ min: x.min, type: x.type, value: x.value })); break;
  }
  return f;
}

export interface BuildContext { products: Product[] }

/** Form → engine Promotion. Never throws (gaps become 0) so the preview can run on a half-filled form. */
export function buildPromotion(f: PromoForm, ctx: BuildContext): Promotion {
  let reward: Reward;
  switch (f.type) {
    case 'percent': reward = { kind: 'percent', percent: num(f.percent), applyTo: f.applyTo, count: usesCount(f.applyTo) ? Math.max(1, Math.floor(num(f.count) || 1)) : null }; break;
    case 'fixed': reward = { kind: 'fixed', amount: num(f.amount), applyTo: f.applyTo, count: usesCount(f.applyTo) ? Math.max(1, Math.floor(num(f.count) || 1)) : null }; break;
    case 'price': reward = { kind: 'price', price: num(f.price) }; break;
    case 'multibuy':
      reward = {
        kind: 'multibuy', groupSize: Math.max(1, Math.floor(num(f.mbGroup) || 1)), reward: f.mbReward,
        value: f.mbReward === 'free' ? null : num(f.mbValue),
        freeCount: f.mbReward === 'free' ? Math.max(1, Math.floor(num(f.mbFreeCount) || 1)) : null,
        freePercent: f.mbReward === 'free' && num(f.mbFreePercent) > 0 && num(f.mbFreePercent) < 100 ? num(f.mbFreePercent) : null,
        sameProduct: f.mbSame || null,
      };
      break;
    case 'bxgy':
      reward = {
        kind: 'bxgy', buyQty: Math.max(1, Math.floor(num(f.bxBuy) || 1)), getQty: Math.max(1, Math.floor(num(f.bxGet) || 1)),
        get: f.bxSeparate ? toSelector(f.bxGetSel) : null, reward: f.bxReward, value: f.bxReward === 'free' ? null : num(f.bxValue),
      };
      break;
    case 'bundle':
      reward = {
        kind: 'bundle', pricing: f.bundlePricing, value: num(f.bundleValue),
        components: f.components.map((c, i) => ({
          selector: toSelector(c.selector) || {}, qty: Math.max(1, Math.floor(num(c.qty) || 1)),
          label: c.label.trim() || componentLabel(c.selector, ctx.products) || 'item ' + (i + 1),
        })),
      };
      break;
    case 'tiered':
    case 'spend':
      reward = {
        kind: 'tiered', basis: f.type === 'spend' ? 'spend' : 'quantity',
        tiers: f.tiers.map((t) => ({ min: num(t.min), type: t.type, value: num(t.value) })),
      };
      break;
    default: reward = { kind: 'none' };
  }
  const channels: Promotion['channels'] = [];
  if (f.online) channels.push('online');
  if (f.pos) channels.push('pos');
  const include = toSelector(f.include);
  const exclude = toSelector(f.exclude);
  const startsAt = f.startDate ? saToMs(f.startDate, f.startTime || '00:00') : null;
  const endsAt = f.endDate ? saToMs(f.endDate, f.endTime || '23:59', true) : null;
  const windowOn = isHHMM(f.timeFrom) && isHHMM(f.timeTo);
  const p: Promotion = {
    id: f.id || '',
    name: f.name.trim(),
    description: f.description.trim() || null,
    method: f.method,
    code: f.method === 'coupon' ? f.code.trim().toUpperCase() || null : null,
    channels,
    state: f.state,
    schedule: {
      startsAt, endsAt,
      weekdays: f.weekdays.length && f.weekdays.length < 7 ? [...f.weekdays].sort() : null,
      timeFrom: windowOn ? f.timeFrom.trim() : null,
      timeTo: windowOn ? f.timeTo.trim() : null,
    },
    targeting: include || exclude || f.excludeSaleItems ? { include, exclude, excludeSaleItems: f.excludeSaleItems || undefined } : null,
    minSpend: nn(f.minSpend) && num(f.minSpend) > 0 ? num(f.minSpend) : null,
    minQty: nn(f.minQty) && num(f.minQty) > 0 ? Math.floor(num(f.minQty)) : null,
    conditions: f.conditions.items.length ? clone(f.conditions) : null,
    reward,
    freeDelivery: f.type === 'delivery' || f.freeDelivery || undefined,
    gifts: f.gifts.length ? f.gifts.map((g) => giftFor(g, ctx.products)).filter((g): g is Gift => !!g) : null,
    limits: {
      totalUses: posOrNull(f.totalUses, true),
      perCustomer: posOrNull(f.perCustomer, true),
      maxDiscount: posOrNull(f.maxDiscount),
      maxDiscountedUnits: limitApplies('maxDiscountedUnits', f) ? posOrNull(f.maxDiscountedUnits, true) : null,
      maxApplications: limitApplies('maxApplications', f) ? posOrNull(f.maxApplications, true) : null,
    },
    priority: Math.floor(num(f.priority)),
    usedCount: f.usedCount,
  };
  return p;
}

function posOrNull(v: unknown, int = false): number | null {
  const n = nn(v);
  if (n == null || n < 0) return null;
  return int ? Math.floor(n) : n;
}

export const usesCount = (a: ApplyTo): boolean => a === 'cheapest' || a === 'mostExpensive';

/** Which optional limits mean something for the chosen type. */
export function limitApplies(limit: 'maxDiscountedUnits' | 'maxApplications' | 'maxDiscount', f: PromoForm): boolean {
  const t = f.type;
  if (limit === 'maxDiscountedUnits') return (t === 'percent' || t === 'fixed') ? f.applyTo !== 'qualifying' : t === 'price';
  if (limit === 'maxApplications') return t === 'multibuy' || t === 'bxgy' || t === 'bundle';
  return t !== 'gift' && t !== 'delivery' && t !== null;
}

export function giftFor(g: GiftRow, products: Product[]): Gift | null {
  const p = products.find((x) => x.id === g.productId);
  if (!p) return null;
  const opt = sizeOptions(p).find((o) => !g.sizeKey || o.key === g.sizeKey) || sizeOptions(p)[0];
  const hasSizes = !!p.sizes && Object.keys(p.sizes).length > 0;
  const sizeLabel = hasSizes && opt ? PRODUCT_SIZE_LABELS[opt.key] : '';
  return {
    productId: p.id,
    sizeKey: hasSizes && opt ? opt.key : null,
    name: [p.name, sizeLabel].filter(Boolean).join(' '),
    qty: Math.max(1, Math.floor(num(g.qty) || 1)),
    value: opt ? Number(opt.size.price) || 0 : Number(p.price) || 0,
  };
}

// ------------------------------------------------------------ validation

export interface ValidateContext {
  products: Product[];
  promotions: Promotion[];
  discounts: Discount[];
  /** Saving as a draft: only the essentials must be right. */
  draft: boolean;
}

/** Errors keyed "section.field". Sections: basics, mech, elig, cond, limits, priority. */
export function validateForm(f: PromoForm, ctx: ValidateContext): Record<string, string> {
  const e: Record<string, string> = {};
  const full = !ctx.draft;
  const neg = (key: string, v: unknown, label: string) => { if (nn(v) != null && num(v) < 0) e[key] = `${label} can't be negative.`; };

  // Basics
  if (!f.name.trim()) e['basics.name'] = 'Give it a name (only you see this).';
  if (f.method === 'coupon') {
    const code = f.code.trim().toUpperCase();
    if (!code) e['basics.code'] = 'Enter the code customers type.';
    else if (!/^[A-Z0-9_-]{3,30}$/.test(code)) e['basics.code'] = 'Codes are 3–30 letters, numbers, - or _ (no spaces).';
    else if (ctx.discounts.some((d) => String(d.code).toUpperCase() === code)) e['basics.code'] = `${code} is already a classic code.`;
    else if (ctx.promotions.some((p) => !p.legacy && p.id !== f.id && String(p.code || '').toUpperCase() === code)) e['basics.code'] = `${code} is already used by another promotion.`;
  }
  if (!f.online && !f.pos) e['basics.channels'] = 'Pick at least one place: online or the till.';
  if (f.startDate && !saToMs(f.startDate, f.startTime)) e['basics.start'] = 'Invalid start date.';
  if (f.startDate && f.startTime && !isHHMM(f.startTime)) e['basics.start'] = 'Start time must be HH:MM.';
  if (f.endDate && f.endTime && !isHHMM(f.endTime)) e['basics.end'] = 'End time must be HH:MM.';
  if (f.startDate && f.endDate) {
    const a = saToMs(f.startDate, f.startTime), b = saToMs(f.endDate, f.endTime, true);
    if (a != null && b != null && b <= a) e['basics.end'] = 'The end is before the start.';
  }
  if (f.timeFrom || f.timeTo) {
    if (!isHHMM(f.timeFrom) || !isHHMM(f.timeTo)) e['basics.window'] = 'Enter both times as HH:MM, or clear both.';
    else if (f.timeFrom === f.timeTo) e['basics.window'] = 'From and to can’t be the same time.';
  }

  // Mechanics
  if (!f.type) e['mech.type'] = 'Choose what kind of promotion this is.';
  const pct = (key: string, v: unknown, label = 'Percentage') => {
    const n = nn(v);
    if (n == null) { if (full) e[key] = `Enter the ${label.toLowerCase()}.`; }
    else if (n <= 0 || n > 100) e[key] = `${label} must be between 1 and 100.`;
  };
  const money = (key: string, v: unknown, label: string, allowZero = false) => {
    const n = nn(v);
    if (n == null) { if (full) e[key] = `Enter the ${label.toLowerCase()}.`; }
    else if (n < 0 || (!allowZero && n === 0)) e[key] = `${label} must be more than R0.`;
  };
  const intMin = (key: string, v: unknown, min: number, label: string) => {
    const n = nn(v);
    if (n == null) { if (full) e[key] = `Enter ${label.toLowerCase()}.`; }
    else if (!Number.isInteger(n) || n < min) e[key] = `${label} must be a whole number of at least ${min}.`;
  };
  switch (f.type) {
    case 'percent':
      pct('mech.percent', f.percent);
      if (usesCount(f.applyTo)) intMin('mech.count', f.count, 1, 'How many items');
      break;
    case 'fixed':
      money('mech.amount', f.amount, 'Amount');
      if (usesCount(f.applyTo)) intMin('mech.count', f.count, 1, 'How many items');
      break;
    case 'price':
      money('mech.price', f.price, 'Special price', true);
      if (full && selectorIsEmpty(f.include)) e['elig.include'] = 'A special price needs the products it applies to (choose them under Eligibility).';
      break;
    case 'multibuy':
      intMin('mech.mbGroup', f.mbGroup, 2, 'Set size');
      if (f.mbReward === 'free') {
        intMin('mech.mbFreeCount', f.mbFreeCount, 1, 'Items free per set');
        if (nn(f.mbFreeCount) != null && nn(f.mbGroup) != null && num(f.mbFreeCount) >= num(f.mbGroup)) e['mech.mbFreeCount'] = 'Must be fewer than the set size.';
        pct('mech.mbFreePercent', f.mbFreePercent, 'Discount on those items');
      } else if (f.mbReward === 'percent') pct('mech.mbValue', f.mbValue);
      else money('mech.mbValue', f.mbValue, f.mbReward === 'price' ? 'Set price' : 'Amount', f.mbReward === 'price');
      break;
    case 'bxgy':
      intMin('mech.bxBuy', f.bxBuy, 1, 'Buy quantity');
      intMin('mech.bxGet', f.bxGet, 1, 'Get quantity');
      if (f.bxReward === 'percent') pct('mech.bxValue', f.bxValue);
      else if (f.bxReward === 'fixed') money('mech.bxValue', f.bxValue, 'Amount');
      else if (f.bxReward === 'price') money('mech.bxValue', f.bxValue, 'Reward price', true);
      if (f.bxSeparate && selectorIsEmpty(f.bxGetSel) && full) e['mech.bxGetSel'] = 'Choose the reward products, or switch to "same items".';
      break;
    case 'bundle':
      if (!f.components.length) e['mech.components'] = 'Add the bundle’s parts.';
      f.components.forEach((c, i) => intMin('mech.comp.' + i, c.qty, 1, 'Quantity'));
      if (f.components.reduce((n, c) => n + Math.max(0, num(c.qty)), 0) < 2 && full) e['mech.components'] = 'A bundle needs at least 2 items in total.';
      if (f.bundlePricing === 'percent') pct('mech.bundleValue', f.bundleValue);
      else money('mech.bundleValue', f.bundleValue, f.bundlePricing === 'price' ? 'Bundle price' : 'Amount', f.bundlePricing === 'price');
      break;
    case 'tiered':
    case 'spend': {
      if (!f.tiers.length) e['mech.tiers'] = 'Add at least one tier.';
      let prev = -Infinity;
      f.tiers.forEach((t, i) => {
        const k = 'mech.tier.' + i;
        const min = nn(t.min), v = nn(t.value);
        if (min == null || v == null) { if (full) e[k] = 'Fill in the threshold and the saving.'; return; }
        if (min <= 0) { e[k] = 'The threshold must be more than 0.'; return; }
        if (f.type === 'tiered' && !Number.isInteger(min)) { e[k] = 'Item counts are whole numbers.'; return; }
        if (min <= prev) { e[k] = 'Tiers must go up: each threshold higher than the one above.'; return; }
        prev = min;
        if (t.type === 'percent' && (v <= 0 || v > 100)) e[k] = 'Percentage must be between 1 and 100.';
        else if (t.type === 'fixed' && v <= 0) e[k] = 'Amount must be more than R0.';
        else if (t.type === 'price' && v < 0) e[k] = 'Price can’t be negative.';
      });
      break;
    }
    case 'gift':
      if (!f.gifts.length && full) e['mech.gifts'] = 'Add the free gift.';
      break;
    case 'delivery':
      if (!f.online) e['basics.channels'] = 'Free delivery only works online — tick Online.';
      break;
  }
  f.gifts.forEach((g, i) => {
    if (!g.productId) e['mech.gift.' + i] = 'Choose the gift product.';
    else if (!ctx.products.some((p) => p.id === g.productId)) e['mech.gift.' + i] = 'This product no longer exists.';
    else intMin('mech.gift.' + i, g.qty, 1, 'Quantity');
  });

  // Conditions
  neg('cond.minSpend', f.minSpend, 'Minimum spend');
  neg('cond.minQty', f.minQty, 'Minimum items');
  const condErrs = conditionTreeErrors(f.conditions, true);
  if (condErrs) e['cond.tree'] = condErrs;

  // Limits
  neg('limits.totalUses', f.totalUses, 'Total uses');
  neg('limits.perCustomer', f.perCustomer, 'Uses per customer');
  neg('limits.maxDiscount', f.maxDiscount, 'Maximum discount');
  neg('limits.maxDiscountedUnits', f.maxDiscountedUnits, 'Maximum discounted items');
  neg('limits.maxApplications', f.maxApplications, 'Maximum sets');
  if (nn(f.priority) != null && !Number.isInteger(num(f.priority))) e['priority.priority'] = 'Priority is a whole number.';
  return e;
}

// ---------------------------------------------------------- conditions

export type ValueKind = 'money' | 'int' | 'products' | 'categories' | 'genders' | 'tags' | 'sizes' | 'channel' | 'weekdays' | 'time' | 'bool' | 'customers';

export interface FieldInfo { field: ConditionField; label: string; kind: ValueKind; ops: Operator[]; group: string }

const NUM_OPS: Operator[] = ['gte', 'gt', 'lte', 'lt', 'eq', 'neq'];
const LIST_OPS: Operator[] = ['in', 'notIn'];

export const CONDITION_FIELDS: FieldInfo[] = [
  { field: 'subtotal', label: 'Cart total (R)', kind: 'money', ops: NUM_OPS, group: 'Cart' },
  { field: 'quantity', label: 'Items in cart', kind: 'int', ops: NUM_OPS, group: 'Cart' },
  { field: 'qualifyingSubtotal', label: 'Eligible items total (R)', kind: 'money', ops: NUM_OPS, group: 'Cart' },
  { field: 'qualifyingQuantity', label: 'Eligible items count', kind: 'int', ops: NUM_OPS, group: 'Cart' },
  { field: 'uniqueProducts', label: 'Different fragrances', kind: 'int', ops: NUM_OPS, group: 'Cart' },
  { field: 'productInCart', label: 'Cart has product', kind: 'products', ops: LIST_OPS, group: 'Items' },
  { field: 'categoryInCart', label: 'Cart has category', kind: 'categories', ops: LIST_OPS, group: 'Items' },
  { field: 'genderInCart', label: 'Cart has gender', kind: 'genders', ops: LIST_OPS, group: 'Items' },
  { field: 'tagInCart', label: 'Cart has tag', kind: 'tags', ops: LIST_OPS, group: 'Items' },
  { field: 'sizeInCart', label: 'Cart has size', kind: 'sizes', ops: LIST_OPS, group: 'Items' },
  { field: 'channel', label: 'Channel', kind: 'channel', ops: ['eq', 'neq'], group: 'When & where' },
  { field: 'dayOfWeek', label: 'Day of week', kind: 'weekdays', ops: LIST_OPS, group: 'When & where' },
  { field: 'timeOfDay', label: 'Time of day', kind: 'time', ops: ['gte', 'lt', 'lte', 'gt'], group: 'When & where' },
  { field: 'firstOrder', label: 'First order', kind: 'bool', ops: ['eq'], group: 'Customer' },
  { field: 'customerOrderCount', label: 'Previous paid orders', kind: 'int', ops: NUM_OPS, group: 'Customer' },
  { field: 'daysSinceLastOrder', label: 'Days since last order', kind: 'int', ops: NUM_OPS, group: 'Customer' },
  { field: 'customer', label: 'Customer', kind: 'customers', ops: LIST_OPS, group: 'Customer' },
];

export const fieldInfo = (f: ConditionField): FieldInfo => CONDITION_FIELDS.find((x) => x.field === f) || CONDITION_FIELDS[0];

export function opLabel(op: Operator, kind: ValueKind): string {
  const list = kind === 'products' || kind === 'categories' || kind === 'genders' || kind === 'tags' || kind === 'sizes';
  if (list) return op === 'in' ? 'contains any of' : 'contains none of';
  if (kind === 'weekdays' || kind === 'customers') return op === 'in' ? 'is one of' : 'is not one of';
  if (kind === 'time') return ({ gte: 'is from', gt: 'is after', lt: 'is before', lte: 'is up to' } as Record<string, string>)[op] || op;
  return ({ eq: 'is', neq: 'is not', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' } as Record<string, string>)[op] || op;
}

export function defaultValue(kind: ValueKind): Condition['value'] {
  switch (kind) {
    case 'money': case 'int': return null as unknown as number;
    case 'channel': return 'pos';
    case 'time': return '17:00';
    case 'bool': return true;
    default: return [];
  }
}

export function newCondition(field: ConditionField = 'subtotal'): Condition {
  const fi = fieldInfo(field);
  return { field, op: fi.ops[0], value: defaultValue(fi.kind) };
}

export const isGroup = (x: Condition | ConditionGroup): x is ConditionGroup => (x as ConditionGroup).items !== undefined;

/** Inline error for one condition row (null = fine). */
export function conditionError(c: Condition): string | null {
  const fi = fieldInfo(c.field);
  if (!fi.ops.includes(c.op)) return 'Pick a comparison.';
  switch (fi.kind) {
    case 'money': case 'int': {
      const n = nn(c.value);
      if (n == null) return 'Enter a number.';
      if (n < 0) return 'Must be 0 or more.';
      if (fi.kind === 'int' && !Number.isInteger(n)) return 'Whole numbers only.';
      return null;
    }
    case 'time': return isHHMM(String(c.value)) ? null : 'Use HH:MM, e.g. 17:30.';
    case 'bool': case 'channel': return null;
    default: return Array.isArray(c.value) && c.value.length ? null : 'Choose at least one.';
  }
}

/** First problem in a condition tree, as a sentence (null = fine). */
export function conditionTreeErrors(g: ConditionGroup, top = false): string | null {
  if (!g.items.length) return top ? null : 'An empty group would always pass — add a condition or remove the group.';
  for (const x of g.items) {
    const err = isGroup(x) ? conditionTreeErrors(x) : conditionError(x);
    if (err) return isGroup(x) ? err : `${fieldInfo(x.field).label}: ${err}`;
  }
  return null;
}

/** True when any rule (at any depth) looks at the customer. */
export function usesCustomerRules(g: ConditionGroup | null | undefined): boolean {
  if (!g) return false;
  return g.items.some((x) => (isGroup(x) ? usesCustomerRules(x) : fieldInfo(x.field).group === 'Customer'));
}

export function countConditions(g: ConditionGroup | null | undefined): number {
  if (!g) return 0;
  return g.items.reduce((n, x) => n + (isGroup(x) ? countConditions(x) : 1), 0);
}

// ---------------------------------------------------------- customers

export interface CustomerEntry { id: string; name: string; sub: string; keys: string[]; uid?: string; email?: string; phone?: string }

/** Every known buyer (accounts + order customers), with every key they may be identified by. */
export function customerDirectory(profiles: CustomerProfile[], orders: Order[]): CustomerEntry[] {
  const out: CustomerEntry[] = [];
  const seen = new Map<string, CustomerEntry>();
  const add = (who: { uid?: string | null; email?: string | null; phone?: string | null; name?: string | null }) => {
    const keys = [
      who.uid ? customerKey({ uid: who.uid }) : null,
      who.email ? customerKey({ email: who.email }) : null,
      who.phone ? customerKey({ phone: who.phone }) : null,
    ].filter((k): k is string => !!k);
    if (!keys.length) return;
    const existing = keys.map((k) => seen.get(k)).find(Boolean);
    if (existing) {
      for (const k of keys) if (!existing.keys.includes(k)) { existing.keys.push(k); seen.set(k, existing); }
      if (!existing.uid && who.uid) existing.uid = who.uid;
      if (!existing.email && who.email) existing.email = who.email;
      if (!existing.phone && who.phone) existing.phone = who.phone;
      if (existing.name === 'Unnamed' && who.name) existing.name = who.name;
      return;
    }
    const e: CustomerEntry = {
      id: keys[0], name: (who.name || '').trim() || 'Unnamed', sub: '', keys: [...keys],
      uid: who.uid || undefined, email: who.email || undefined, phone: who.phone || undefined,
    };
    out.push(e);
    for (const k of keys) seen.set(k, e);
  };
  for (const c of profiles) add({ uid: c.uid, email: c.email, phone: c.phone, name: c.name });
  for (const o of orders) add({ uid: o.uid, email: o.customer?.email, phone: o.customer?.phone, name: o.customer?.name });
  for (const e of out) e.sub = [e.phone, e.email].filter(Boolean).join(' · ') || (e.uid ? 'Account' : '');
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------- summaries

const rand = (v: number | null | undefined): string => {
  const n = Number(v) || 0;
  return 'R' + (Number.isInteger(n) ? String(n) : n.toFixed(2));
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export type NameOf = (id: string) => string | undefined;

/** "3 products · Men · 50ml" (empty = ''). */
export function selectorSummary(s: Selector | SelectorForm | null | undefined, nameOf: NameOf): string {
  if (!s || selectorIsEmpty(s)) return '';
  const bits: string[] = [];
  const ids = s.productIds || [];
  if (ids.length === 1) bits.push(nameOf(ids[0]) || '1 product');
  else if (ids.length) bits.push(plural(ids.length, 'product'));
  if (s.genders?.length) bits.push(s.genders.map(cap).join('/'));
  if (s.categories?.length) bits.push(s.categories.join('/'));
  if (s.tags?.length) bits.push(s.tags.map((t) => '#' + t).join(' '));
  if (s.sizeKeys?.length) bits.push(s.sizeKeys.map((k) => PRODUCT_SIZE_LABELS[k as ProductSizeKey] || k).join('/'));
  return bits.join(' · ');
}

function componentLabel(s: SelectorForm, products: Product[]): string {
  const nameOf = (id: string) => products.find((p) => p.id === id)?.name;
  return selectorSummary(s, nameOf) || 'any item';
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function appliesTo(p: Promotion, nameOf: NameOf): string {
  const inc = selectorSummary(p.targeting?.include, nameOf);
  const exc = selectorSummary(p.targeting?.exclude, nameOf);
  const parts = [inc || 'Everything'];
  if (exc) parts.push('excl. ' + exc);
  if (p.targeting?.excludeSaleItems) parts.push('excl. sale items');
  return parts.join(', ');
}

function where(applyTo: ApplyTo, count: number | null | undefined, targeted: boolean): string {
  const n = Math.max(1, Number(count) || 1);
  switch (applyTo) {
    case 'each': return targeted ? 'each eligible item' : 'each item';
    case 'cheapest': return n > 1 ? `the cheapest ${n} items` : 'the cheapest item';
    case 'mostExpensive': return n > 1 ? `the ${n} dearest items` : 'the dearest item';
    default: return targeted ? 'the eligible items' : 'the order';
  }
}

const tierWords = (t: { type: string; value: number }) =>
  t.type === 'percent' ? `${t.value}% off` : t.type === 'fixed' ? `${rand(t.value)} off` : `${rand(t.value)} each`;

/** The reward in plain words, e.g. "Buy 2, get 1 free". */
export function rewardSummary(p: Promotion, nameOf: NameOf = () => undefined): string {
  const r = p.reward;
  const targeted = !selectorIsEmpty(p.targeting?.include);
  let s = '';
  switch (r.kind) {
    case 'percent': s = `${r.percent}% off ${where(r.applyTo, r.count, targeted)}`; break;
    case 'fixed': s = `${rand(r.amount)} off ${where(r.applyTo, r.count, targeted)}`; break;
    case 'price': s = `Special price ${rand(r.price)} each`; break;
    case 'multibuy': {
      const n = r.groupSize;
      const deal = r.reward === 'price' ? `any ${n} for ${rand(r.value)}`
        : r.reward === 'percent' ? `any ${n}: ${r.value}% off`
          : r.reward === 'fixed' ? `any ${n}: ${rand(r.value)} off`
            : `buy ${n}, cheapest ${r.freeCount || 1} ${r.freePercent && r.freePercent < 100 ? r.freePercent + '% off' : 'free'}`;
      s = cap(deal) + (r.sameProduct ? ' (same fragrance)' : '');
      break;
    }
    case 'bxgy': {
      const reward = r.reward === 'free' ? 'free' : r.reward === 'percent' ? `at ${r.value}% off` : r.reward === 'fixed' ? `at ${rand(r.value)} off` : `for ${rand(r.value)} each`;
      const from = r.get && !selectorIsEmpty(r.get) ? ` from ${selectorSummary(r.get, nameOf)}` : '';
      s = `Buy ${r.buyQty}, get ${r.getQty}${from} ${reward}`;
      break;
    }
    case 'bundle': {
      const parts = r.components.map((c) => `${c.qty} × ${c.label || selectorSummary(c.selector, nameOf) || 'any item'}`).join(' + ');
      const price = r.pricing === 'price' ? `for ${rand(r.value)}` : r.pricing === 'percent' ? `${r.value}% off` : `${rand(r.value)} off`;
      s = `Bundle ${parts} ${price}`;
      break;
    }
    case 'tiered':
      s = (r.tiers || []).map((t) => (r.basis === 'spend' ? `Spend ${rand(t.min)}+: ` : `${t.min}+ items: `) + tierWords(t)).join(' · ') || 'Tiers not set';
      break;
    default: s = '';
  }
  const extras: string[] = [];
  const gifts = p.gifts || [];
  if (gifts.length) extras.push('free ' + gifts.map((g) => (g.qty > 1 ? g.qty + ' × ' : '') + g.name).join(' + '));
  if (p.freeDelivery) extras.push('free delivery');
  if (!s) return extras.length ? cap(extras.join(' + ')) : 'No reward set';
  return extras.length ? `${s} + ${extras.join(' + ')}` : s;
}

export function channelLabel(p: Promotion): string {
  const c = p.channels || [];
  return c.includes('online') && c.includes('pos') ? 'Online & till' : c.includes('online') ? 'Online' : c.includes('pos') ? 'Till' : 'Nowhere';
}

export function datesLabel(p: Promotion): string {
  const s = p.schedule || {};
  const bits: string[] = [];
  if (s.startsAt && s.endsAt) bits.push(`${fmtDay(s.startsAt)} – ${fmtDay(s.endsAt)}`);
  else if (s.startsAt) bits.push(`From ${fmtDay(s.startsAt)}`);
  else if (s.endsAt) bits.push(`Until ${fmtDay(s.endsAt)}`);
  if (s.weekdays?.length) bits.push(WEEK_ORDER.filter((d) => s.weekdays!.includes(d)).map((d) => WEEKDAYS[d]).join(', '));
  if (s.timeFrom && s.timeTo) bits.push(`${s.timeFrom}–${s.timeTo}`);
  return bits.join(' · ') || 'No end date';
}

export const STATUS_LABEL: Record<PromoStatus, string> = {
  draft: 'Draft', scheduled: 'Scheduled', active: 'Active', paused: 'Paused', expired: 'Expired', depleted: 'Used up',
};

export function statusClass(s: PromoStatus): string {
  return s === 'active' ? 'ok' : s === 'scheduled' ? 'info' : s === 'expired' ? 'danger' : s === 'depleted' || s === 'paused' ? 'warn' : '';
}

export { promoStatus };

/** One plain-language sentence for the whole promotion. */
export function promoSentence(p: Promotion, nameOf: NameOf, customerName: (key: string) => string | undefined = () => undefined): string {
  const bits: string[] = [];
  const how = p.method === 'coupon' ? `With code ${p.code || '…'}` : 'Automatically';
  bits.push(`${how}, ${channelLabel(p).toLowerCase().replace('till', 'at the till')}: ${lowerFirst(rewardSummary(p, nameOf))}`);
  const inc = selectorSummary(p.targeting?.include, nameOf);
  const exc = selectorSummary(p.targeting?.exclude, nameOf);
  if (inc && p.reward.kind !== 'bundle') bits.push(`on ${inc}`);
  if (exc) bits.push(`excluding ${exc}`);
  if (p.targeting?.excludeSaleItems) bits.push('not on items already on sale');
  const req: string[] = [];
  if (p.minSpend) req.push(`a spend of at least ${rand(p.minSpend)}`);
  if (p.minQty) req.push(`at least ${p.minQty} eligible items`);
  const nCond = countConditions(p.conditions);
  if (nCond) req.push(describeConditions(p.conditions!, nameOf, customerName, req.length > 0));
  let s = bits.join(' ');
  if (req.length) s += '. Needs ' + req.join(' and ');
  const d = datesLabel(p);
  if (d !== 'No end date') s += `. Runs ${d}`;
  const lim: string[] = [];
  if (p.limits?.totalUses != null) lim.push(`${p.limits.totalUses} uses in total`);
  if (p.limits?.perCustomer) lim.push(`${p.limits.perCustomer} per customer`);
  if (p.limits?.maxDiscount) lim.push(`at most ${rand(p.limits.maxDiscount)} off`);
  if (lim.length) s += `. Limit: ${lim.join(', ')}`;
  return s + '.';
}

const lowerFirst = (s: string) => (s && !/^[A-Z]{2}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** Plain description of a condition tree, e.g. "(cart total is at least R300 and …)". */
export function describeConditions(g: ConditionGroup, nameOf: NameOf, customerName: (key: string) => string | undefined, nested = false): string {
  const parts = g.items.map((x) => (isGroup(x) ? describeConditions(x, nameOf, customerName, true) : describeCondition(x, nameOf, customerName)));
  const s = parts.join(g.match === 'any' ? ' or ' : ' and ');
  return nested && parts.length > 1 ? `(${s})` : s;
}

export function describeCondition(c: Condition, nameOf: NameOf, customerName: (key: string) => string | undefined): string {
  const fi = fieldInfo(c.field);
  const op = opLabel(c.op, fi.kind);
  const list = Array.isArray(c.value) ? c.value : [c.value];
  let v: string;
  switch (fi.kind) {
    case 'money': v = rand(Number(c.value)); break;
    case 'products': v = list.map((id) => nameOf(String(id)) || 'a deleted product').join(', '); break;
    case 'sizes': v = list.map((k) => PRODUCT_SIZE_LABELS[k as ProductSizeKey] || String(k)).join(', '); break;
    case 'weekdays': v = list.map((d) => WEEKDAYS[Number(d)]).join(', '); break;
    case 'channel': v = c.value === 'pos' ? 'the till' : 'online'; break;
    case 'bool': return c.value === true || c.value === 'true' ? 'it is their first order' : 'it is not their first order';
    case 'customers': {
      const names = [...new Set(list.map((k) => customerName(String(k)) || 'a customer'))];
      v = names.join(', ');
      break;
    }
    default: v = list.join(', ');
  }
  return `${fi.label.toLowerCase().replace(' (r)', '')} ${op} ${v}`;
}

// --------------------------------------------------------- duplication

/** A copy ready for the builder: new id, no code, draft. */
export function duplicateForm(p: Promotion): PromoForm {
  const f = formFromPromotion({ ...p, legacy: false });
  f.id = null;
  f.usedCount = 0;
  f.name = (p.legacy ? `Copy of code ${p.code}` : `${p.name} (copy)`).slice(0, 80);
  f.code = '';
  f.state = 'draft';
  return f;
}
