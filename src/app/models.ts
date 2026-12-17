export interface Oil {
  id: string;
  name: string;
  imageUrl?: string;
  amountMl: number | null; // remaining ml (null if not tracked)
  capacityMl: number | null; // full bottle size, for the fill bar
  lowThresholdMl: number | null; // flag as "running low" at/below this
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface RumiProduct {
  id: string; // Rumi product id, or a generated id for manual entries
  name: string;
  fromPrice: number | null; // "from" price in ZAR
  priceHtml?: string;
  inStock: boolean;
  imageUrl?: string;
  permalink?: string;
  source: 'rumi' | 'manual';
  updatedAt: number;
  notes?: string;
}

export interface WishlistItem {
  id: string;
  name: string;
  imageUrl?: string;
  price: number | null; // "from" price in ZAR
  permalink?: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

// ---- Shop (shared with the Kauā Fragrances storefront) ----

export type ProductSizeKey = 'size30' | 'size50' | 'size100';
export const PRODUCT_SIZE_KEYS: ProductSizeKey[] = ['size30', 'size50', 'size100'];
export const PRODUCT_SIZE_LABELS: Record<ProductSizeKey, string> = {
  size30: '30ml',
  size50: '50ml',
  size100: '100ml',
};

export interface ProductSize {
  size: string;
  price: number;
  salePrice?: number | null;
  cost?: number | null;
  stockQty: number | null;
  inStock: boolean;
  imageUrl?: string;
}

export interface Product {
  id: string;
  name: string;
  description?: string;
  size?: string;
  price: number;
  salePrice?: number | null;
  stockQty: number | null;
  inStock: boolean;
  active: boolean;
  imageUrl?: string;
  sizes?: Partial<Record<ProductSizeKey, ProductSize>>;
  gallery?: string[];
  category?: string;
  gender?: string;
  /** Free-form labels (e.g. "Oud collection", "Bestseller") for filters and promotions. */
  tags?: string[];
  inspiredBy?: string;
  /** Printed barcode (EAN/UPC/Code128) for scanning; QR labels use KF-PRODUCT:<id>. */
  barcode?: string;
  notesTop?: string;
  notesHeart?: string;
  notesBase?: string;
  longDescription?: string;
  featured?: boolean;
  cost?: number | null; // unit cost, for profit/margin + inventory valuation
  ratingSum?: number;
  ratingCount?: number;
  createdAt: number;
  updatedAt: number;
}

export interface Review {
  id: string;
  productId: string;
  name: string;
  rating: number; // 1–5
  text?: string;
  approved?: boolean;
  createdAt: number;
}

// Business expense / spend line for the Budgeting tab.
export interface Expense {
  id: string;
  date: number; // epoch ms of the expense date
  category: string; // e.g. Oils, Bottles, Packaging, Marketing, Rent, Other
  description?: string;
  amount: number; // ZAR
  createdAt: number;
}

export const EXPENSE_CATEGORIES = ['Oils', 'Bottles', 'Packaging', 'Labels', 'Marketing', 'Market fees', 'Transport', 'Equipment', 'Other'];

export interface OrderItem {
  productId: string;
  sizeKey?: ProductSizeKey;
  name: string;
  size?: string;
  price: number;
  qty: number;
  isGift?: boolean;
  /** Promotion saving on this line (rand), when one applied. */
  discount?: number;
}

/** A promotion applied to an order (one per sale). */
export interface OrderPromotion {
  id: string;
  name: string;
  code?: string | null;
  method: 'coupon' | 'automatic';
  amount: number;
  deliveryWaived?: number;
  /** Recorded while offline and found over its limit when it synced. */
  overLimit?: boolean;
}

export interface OrderCustomer {
  name: string;
  email: string;
  phone: string;
  note?: string;
}

export interface Address {
  line1: string;
  line2?: string;
  city: string;
  province: string;
  postalCode: string;
  country: string;
}

export interface Referral {
  id: string;
  code: string;
  uid: string;
  email: string;
  name?: string;
  count: number;
  rewards: number;
  lifetime: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface CustomerProfile {
  uid: string;
  name: string;
  email: string;
  phone: string;
  billing?: Address;
  delivery?: Address;
  updatedAt: number;
}

export type DiscountScope = 'online' | 'pos' | 'both';

export type DiscountMechanic = 'order' | 'item' | 'bundle';
export type BundleReward = 'percent' | 'fixed' | 'price' | 'free';

export interface Discount {
  code: string; // stored uppercase; also the doc id
  type: 'percent' | 'fixed'; // used by 'order' and 'item' mechanics
  value: number; // percent (0–100) or rand amount
  active: boolean;
  scope?: DiscountScope; // where the code may be used (default 'both')
  minSpend?: number; // minimum subtotal to qualify
  maxUses?: number | null; // total redemption limit (null = unlimited)
  usedCount?: number; // times redeemed
  expiresAt?: number | null; // epoch ms; null = no expiry
  mechanic?: DiscountMechanic; // how the discount works (default 'order')
  bundleQty?: number; // multi-buy group size N
  bundleReward?: BundleReward; // how each complete group is rewarded
  bundleValue?: number; // % off group / R off group / group price
  bundleFree?: number; // # cheapest items free per group (reward 'free')
  bundleFreePercent?: number; // % off those "free" items (default 100 = free; 50 = half price)
  // ---- Optional extras (absent on older codes = no effect) ----
  startsAt?: number | null; // not valid before this (epoch ms)
  freeDelivery?: boolean; // online delivery fee becomes 0 (no effect at the till)
  productIds?: string[] | null; // only these products count
  gender?: string | null; // only this Product.gender (men | women, any case)
  category?: string | null; // only this Product.category (any case)
  sizeKeys?: string[] | null; // only these sizes (size30 | size50 | size100)
  minQty?: number | null; // minimum number of (qualifying) items
  maxDiscount?: number | null; // cap on the discount in rand
  oncePerCustomer?: boolean; // online: one use per account / email (checked by the Worker)
  firstOrderOnly?: boolean; // online: no previous paid order (checked by the Worker)
  updatedAt?: number;
}

export interface RestockRequest {
  id: string;
  productId: string;
  productName: string;
  email: string;
  createdAt: number;
  notified: boolean;
}

export type OrderStatus = 'pending' | 'paid' | 'fulfilled' | 'shipped' | 'delivered' | 'cancelled';
export type DeliveryMethod = 'delivery' | 'collection';
export type FulfilStage = 'placed' | 'mixed' | 'labelled' | 'packaged' | 'shipped';
export const FULFIL_STAGES: FulfilStage[] = ['placed', 'mixed', 'labelled', 'packaged', 'shipped'];

export interface Order {
  id: string;
  reference: string;
  uid?: string | null;
  customer: OrderCustomer;
  delivery?: Address;
  deliveryMethod?: DeliveryMethod;
  deliveryFee?: number;
  subtotal?: number;
  discountCode?: string;
  discountAmount?: number;
  /** Promotion engine record (newer orders). discountCode/discountAmount stay filled for older screens. */
  promotions?: OrderPromotion[];
  /** Stable customer identity (uid / email / phone) — see promotions/engine customerKey(). */
  customerKey?: string | null;
  items: OrderItem[];
  total: number;
  status: OrderStatus;
  stage?: FulfilStage;
  /** When the "order packed" email went out (sent once per order). */
  packedEmailAt?: number | null;
  /** When the "on its way" (shipped) email went out, and the waybill it carried. Sent once per waybill. */
  shippedEmailAt?: number | null;
  shippedEmailWaybill?: string | null;
  channel?: 'online' | 'pos';
  paymentMethod?: string; // cash | card | eft | yoco
  courier?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  referralCode?: string;
  referralRewardApplied?: boolean;
  stockReserved?: boolean;
  stockRestored?: boolean;
  discountCounted?: boolean;
  paidAt?: number;
  cancelledReason?: string;
  createdAt: number;
  updatedAt: number;
}

export interface StoreSettings {
  storeOpen?: boolean;
  storeClosedMessage?: string;
  deliveryEnabled?: boolean;
  collectionEnabled?: boolean;
  deliveryFee?: number;
  freeDeliveryThreshold?: number | null;
  collectionNote?: string;
  whatsappNumber?: string;
  contactEmail?: string;
  contactPhone?: string;
  bankName?: string;
  bankAccountName?: string;
  bankAccountNumber?: string;
  bankBranchCode?: string;
  bankAccountType?: string;
  companyName?: string;
  companyRegistration?: string;
  companyAddress?: string;
  vatNumber?: string;
  // Custom placeholder images (data URLs) set from the Image Manager tab.
  placeholderMen?: string;
  placeholderWomen?: string;
  placeholderMen30?: string;
  placeholderMen50?: string;
  placeholderMen100?: string;
  placeholderWomen30?: string;
  placeholderWomen50?: string;
  placeholderWomen100?: string;
  updatedAt?: number;
}

export interface Banner {
  id: string;
  title: string;
  subtitle?: string;
  imageUrl?: string;
  /** Optional portrait/square image the shop shows on phones instead of imageUrl. */
  mobileImageUrl?: string;
  ctaText?: string;
  ctaLink?: string;
  active: boolean;
}

export function sizeOptions(p: Product): { key: ProductSizeKey; size: ProductSize }[] {
  const out: { key: ProductSizeKey; size: ProductSize }[] = [];
  if (p.sizes) {
    for (const key of PRODUCT_SIZE_KEYS) {
      const size = p.sizes[key];
      if (size && Number(size.price) > 0) out.push({ key, size });
    }
  }
  if (out.length) return out;
  if (Number(p.price) > 0) {
    out.push({ key: 'size30', size: {
      size: p.size || 'Default', price: p.price, salePrice: p.salePrice, cost: p.cost,
      stockQty: p.stockQty, inStock: p.inStock, imageUrl: p.imageUrl,
    }});
  }
  return out;
}

export function sizeEffectivePrice(s: ProductSize): number {
  return s.salePrice != null && Number(s.salePrice) > 0 && Number(s.salePrice) < Number(s.price)
    ? Number(s.salePrice) : Number(s.price) || 0;
}

export function sizeOnSale(s: ProductSize): boolean {
  return s.salePrice != null && Number(s.salePrice) > 0 && Number(s.salePrice) < Number(s.price);
}

export function fromPrice(p: Product): number {
  const opts = sizeOptions(p);
  return opts.length ? Math.min(...opts.map((o) => sizeEffectivePrice(o.size))) : Number(p.price) || 0;
}

export function sizeAvailable(s: ProductSize): boolean {
  return !!s.inStock && (s.stockQty == null || Number(s.stockQty) > 0);
}

export interface SiteContent {
  announcementText?: string;
  announcementActive?: boolean;
  heroTitle?: string;
  heroSubtitle?: string;
  heroImageUrl?: string;
  heroCtaText?: string;
  heroCtaLink?: string;
  banners?: Banner[];
  featuredTitle?: string;
  updatedAt?: number;
}

export interface RumiSyncResponse {
  products: RumiProduct[];
  count: number;
  inStockCount: number;
  fetchedAt: number;
}

// ---- Quotes (admin: priced like the till, become an order once paid) ----

export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'paid' | 'converted' | 'expired' | 'cancelled';
export const QUOTE_STATUSES: QuoteStatus[] = ['draft', 'sent', 'accepted', 'paid', 'converted', 'expired', 'cancelled'];

export interface QuoteCustomer {
  name: string;
  phone: string;
  email: string;
  uid?: string | null;
}

/** The promotion the engine applied when the quote was priced (one per sale). */
export interface QuotePromotion {
  id: string;
  name: string;
  code?: string | null;
  method: 'coupon' | 'automatic';
  amount: number;
  deliveryWaived?: number;
}

export interface QuoteHistoryEntry {
  at: number;
  status: QuoteStatus;
  note?: string;
}

export interface Quote {
  id: string;
  /** Human number, e.g. Q-0001 (Q-X… when created offline). */
  number: string;
  status: QuoteStatus;
  customer: QuoteCustomer | null;
  customerKey: string | null;
  /** Bought lines (price = unit price, discount = promotion saving) + free gift lines (isGift, price 0). */
  items: OrderItem[];
  subtotal: number;
  /** Promotion money off the items. */
  discount: number;
  promotion: QuotePromotion | null;
  /** Coupon code typed on the quote ('' / null = none). */
  code?: string | null;
  /** Engine result + promotion definition at pricing time (used to record the redemption on conversion). */
  promoResult?: unknown;
  promotionDef?: unknown;
  deliveryMethod: DeliveryMethod;
  /** Manual delivery fee (rand) before any promotion waiver. */
  deliveryFee: number;
  total: number;
  /** End of the day the prices are valid until (epoch ms). */
  validUntil: number;
  notes?: string;
  createdAt: number;
  updatedAt: number;
  sentAt?: number | null;
  acceptedAt?: number | null;
  paidAt?: number | null;
  /** Card or cash only (no EFT). */
  paymentMethod?: 'cash' | 'card' | null;
  /** Set once converted: orders/{orderId}. */
  orderId?: string | null;
  orderReference?: string | null;
  /** Conversion progress (so a retry never decrements stock twice). */
  stockDone?: boolean;
  history: QuoteHistoryEntry[];
}
