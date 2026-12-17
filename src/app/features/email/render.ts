// GENERATED COPY — do not edit. Source: kf-publicsite/shared/email/render.ts (npm run sync-email)
// email-hash: 40d50386af73d53d
/*
 * Kauā email renderer — ONE source of truth for every email the shop sends.
 *
 * Used by: the shop Worker (renders the real emails) and the admin app's
 * email builder (renders the live preview). Same code in both places, so the
 * preview IS the email.
 *
 * Source of truth: kf-publicsite/shared/email/render.ts
 * The admin app gets a byte-identical copy via `npm run sync-email`
 * (kf-publicsite/scripts/sync-email.mjs). Never edit the copy.
 *
 * Rules for this file (so Node, the Worker bundler and Angular can all load it
 * as-is): no imports, no enums, no namespaces, no constructor parameter
 * properties — only type annotations that can simply be erased. Index
 * signatures are read with brackets (the admin app is strict about it).
 *
 * Templates live in Firestore `emailTemplates/{key}` (shop brand in
 * `emailTemplates/_brand`); newsletters in `newsletters/{id}`. A template is
 * a subject, a preheader and a list of blocks. Text can use **bold**,
 * [links](https://…) and {{variables}}. Every variable value is HTML-escaped;
 * URLs must be http(s) or mailto.
 */

// ===========================================================================
// Types
// ===========================================================================

export type BlockType =
  | 'heading' | 'text' | 'button' | 'image' | 'divider' | 'spacer'
  | 'reference' | 'items' | 'totals' | 'tracking' | 'products';

export interface ProductCard {
  productId?: string;
  name: string;
  price: string;
  imageUrl: string;
  url: string;
  note?: string;
}

export interface EmailBlock {
  id: string;
  type: BlockType;
  /** heading / text body; reference + tracking title; totals "Total paid" label. */
  text?: string;
  size?: 'lg' | 'md' | 'sm';
  align?: 'left' | 'center';
  muted?: boolean;
  /** button label; tracking link label; products button label. */
  label?: string;
  /** button link. */
  url?: string;
  /** image */
  src?: string;
  alt?: string;
  href?: string;
  width?: number;
  /** spacer height (px). */
  height?: number;
  /** reference value, e.g. {{order.reference}}. */
  value?: string;
  /** product highlight cards. */
  products?: ProductCard[];
  columns?: 1 | 2;
  /** Only render when this variable has a value (e.g. "customer.note"). */
  showIf?: string;
}

export interface EmailBrand {
  name: string;
  tagline: string;
  logoUrl: string;
  logoWidth: number;
  background: string;
  surface: string;
  text: string;
  body: string;
  muted: string;
  accent: string;
  accentText: string;
  link: string;
  panel: string;
  border: string;
  siteUrl: string;
  contactEmail: string;
  footerNote: string;
}

export interface EmailTemplate {
  key?: string;
  subject: string;
  preheader: string;
  blocks: EmailBlock[];
  brand?: Partial<EmailBrand>;
  updatedAt?: number;
}

export interface RenderOptions {
  /** Shop-wide brand (emailTemplates/_brand); the template's own brand wins. */
  brand?: Partial<EmailBrand> | null;
  /** Adds the unsubscribe footer (newsletters). */
  unsubscribeUrl?: string;
  /** Footer line explaining why they get it (newsletters). */
  footerReason?: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export type Vars = { [key: string]: unknown };

export type TemplateKey =
  | 'order-receipt' | 'status-paid' | 'status-packed' | 'status-shipped' | 'status-delivered'
  | 'restock' | 'welcome' | 'password-reset' | 'admin-new-order' | 'admin-alert';

export interface TemplateInfo {
  key: TemplateKey;
  title: string;
  group: 'Orders' | 'Customers' | 'Shop inbox';
  /** When the system sends it. */
  when: string;
  /** Variables this email fills in. */
  variables: string[];
}

// ===========================================================================
// Constants
// ===========================================================================

export const SITE_URL = 'https://kauafragrances.co.za';

export const BLOCK_TYPES: { type: BlockType; label: string; orderOnly?: boolean }[] = [
  { type: 'heading', label: 'Heading' },
  { type: 'text', label: 'Text' },
  { type: 'button', label: 'Button' },
  { type: 'image', label: 'Image' },
  { type: 'products', label: 'Products' },
  { type: 'divider', label: 'Divider' },
  { type: 'spacer', label: 'Spacer' },
  { type: 'reference', label: 'Reference box' },
  { type: 'items', label: 'Order items', orderOnly: true },
  { type: 'totals', label: 'Order totals', orderOnly: true },
  { type: 'tracking', label: 'Tracking box', orderOnly: true },
];

const KNOWN_TYPES: string[] = BLOCK_TYPES.map(function (b) { return b.type; });

export const DEFAULT_BRAND: EmailBrand = {
  name: 'KAUĀ FRAGRANCES',
  tagline: 'one spray to last the day',
  logoUrl: SITE_URL + '/logo-mark.png',
  logoWidth: 60,
  background: '#f4f3f0',
  surface: '#ffffff',
  text: '#141210',
  body: '#3b352f',
  muted: '#7d766c',
  accent: '#141210',
  accentText: '#ffffff',
  link: '#7a4a2b',
  panel: '#f7f5f1',
  border: '#eeeeee',
  siteUrl: SITE_URL,
  contactEmail: 'hello@kauafragrances.co.za',
  footerNote: 'One spray to last the day',
};

/** Every variable the builder offers, with a label for the picker. */
export const VARIABLES: { [path: string]: string } = {
  'customer.name': 'Customer name',
  'customer.firstName': 'First name',
  'customer.email': 'Customer email',
  'customer.phone': 'Customer phone',
  'customer.note': 'Order note',
  'order.reference': 'Order reference',
  'order.total': 'Order total',
  'order.subtotal': 'Subtotal',
  'order.discount': 'Discount amount',
  'order.discountLabel': 'Discount code / offer',
  'order.deliveryLabel': 'Delivery / Collection',
  'order.deliveryFee': 'Delivery fee',
  'order.destination': 'Delivery address',
  'order.destinationLabel': '"Deliver to" / "Collection"',
  'order.itemCount': 'Number of items',
  'order.trackUrl': 'Track-order link',
  'tracking.courier': 'Courier',
  'tracking.number': 'Tracking number',
  'tracking.url': 'Tracking link',
  'product.name': 'Product name',
  'product.price': 'Product price',
  'product.imageUrl': 'Product image',
  'product.url': 'Product link',
  'reset.url': 'Password reset link',
  'reset.expiresIn': 'Link lifetime',
  'alert.title': 'Alert title',
  'alert.body': 'Alert details',
  'shop.url': 'Shop link',
  'shop.email': 'Shop email',
  'year': 'Current year',
  'unsubscribeUrl': 'Unsubscribe link',
};

const ORDER_VARS = [
  'customer.name', 'customer.firstName', 'customer.email', 'order.reference', 'order.total', 'order.subtotal',
  'order.discount', 'order.discountLabel', 'order.deliveryLabel', 'order.deliveryFee', 'order.destination',
  'order.destinationLabel', 'order.itemCount', 'order.trackUrl',
];
const COMMON_VARS = ['shop.url', 'shop.email', 'year'];
const TRACK_VARS = ['tracking.courier', 'tracking.number', 'tracking.url'];

export const TEMPLATES: TemplateInfo[] = [
  { key: 'order-receipt', title: 'Order receipt', group: 'Orders',
    when: 'When a card payment is confirmed on the shop (Yoco).',
    variables: ORDER_VARS.concat(COMMON_VARS) },
  { key: 'status-paid', title: 'Payment received', group: 'Orders',
    when: 'When you mark an order paid in the app.',
    variables: ORDER_VARS.concat(TRACK_VARS, COMMON_VARS) },
  { key: 'status-packed', title: 'Order packed', group: 'Orders',
    when: 'When an order is set to the Packaged stage (order page or scanner). Sent once per order.',
    variables: ORDER_VARS.concat(TRACK_VARS, COMMON_VARS) },
  { key: 'status-shipped', title: 'Order shipped', group: 'Orders',
    when: 'When you mark an order fulfilled / shipped or add a waybill.',
    variables: ORDER_VARS.concat(TRACK_VARS, COMMON_VARS) },
  { key: 'status-delivered', title: 'Order delivered', group: 'Orders',
    when: 'When you mark an order delivered.',
    variables: ORDER_VARS.concat(TRACK_VARS, COMMON_VARS) },
  { key: 'restock', title: 'Back in stock', group: 'Customers',
    when: 'When you notify shoppers that a product is back.',
    variables: ['product.name', 'product.url'].concat(COMMON_VARS) },
  { key: 'welcome', title: 'Welcome', group: 'Customers',
    when: 'When someone creates an account on the shop.',
    variables: ['customer.name', 'customer.firstName', 'customer.email'].concat(COMMON_VARS) },
  { key: 'password-reset', title: 'Password reset', group: 'Customers',
    when: 'When a customer asks to reset their password.',
    variables: ['reset.url', 'reset.expiresIn', 'customer.email'].concat(COMMON_VARS) },
  { key: 'admin-new-order', title: 'New paid order (to you)', group: 'Shop inbox',
    when: 'Sent to orders@ when an order is paid online.',
    variables: ['alert.title', 'alert.body', 'customer.phone', 'customer.note'].concat(ORDER_VARS, COMMON_VARS) },
  { key: 'admin-alert', title: 'Shop alert (to you)', group: 'Shop inbox',
    when: 'Sent to orders@ for problems, e.g. a payment on a cancelled order.',
    variables: ['alert.title', 'alert.body'].concat(COMMON_VARS) },
];

export const TEMPLATE_KEYS: TemplateKey[] = TEMPLATES.map(function (t) { return t.key; });

export const NEWSLETTER_VARIABLES = ['customer.firstName', 'customer.name', 'shop.url', 'shop.email', 'year', 'unsubscribeUrl'];

export function templateInfo(key: string): TemplateInfo | null {
  for (const t of TEMPLATES) if (t.key === key) return t;
  return null;
}

// ===========================================================================
// Small helpers
// ===========================================================================

let idSeq = 0;
export function blockId(): string {
  idSeq = (idSeq + 1) % 100000;
  return 'b' + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6) + idSeq;
}

export function escapeHtml(s: unknown): string {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;';
  });
}

export function money(v: unknown): string {
  return 'R' + (Number(v) || 0).toFixed(2).replace(/\.00$/, '');
}

/** http(s) or mailto only — anything else (javascript:, data:, …) is dropped. */
export function safeUrl(u: unknown, imagesOnly?: boolean): string {
  const s = String(u == null ? '' : u).trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return s;
  if (!imagesOnly && /^mailto:[^\s"'<>]+$/i.test(s)) return s;
  return '';
}

function clip(v: unknown, n: number): string {
  return typeof v === 'string' ? v.slice(0, n) : '';
}

function colour(v: unknown, fallback: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim()) ? v.trim() : fallback;
}

/** Read "a.b.c" from the data. */
export function lookup(data: Vars | null | undefined, path: string): unknown {
  let cur: unknown = data;
  for (const k of String(path).split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as { [key: string]: unknown })[k];
  }
  return cur;
}

function valueText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

const VAR_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

/** Plain-text interpolation (subjects, URLs, plain-text email). */
export function fillText(src: unknown, data: Vars): string {
  return String(src == null ? '' : src).replace(VAR_RE, function (_m, p: string) { return valueText(lookup(data, p)); });
}

/** Escaped HTML interpolation, newlines → <br>. Values are never re-parsed. */
function fillHtml(src: string, data: Vars): string {
  const parts = src.split(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const piece = i % 2 === 0 ? parts[i] : valueText(lookup(data, parts[i]));
    out += escapeHtml(piece).replace(/\r?\n/g, '<br>');
  }
  return out;
}

/** **bold**, [label](url) and {{variables}} → safe inline HTML. */
export function inlineHtml(src: unknown, data: Vars, linkColour: string): string {
  const s = String(src == null ? '' : src);
  const linkRe = /\[([^\]\n]{1,200})\]\(([^)\s]{1,1000})\)/g;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(s))) {
    out += boldHtml(s.slice(last, m.index), data);
    const href = safeUrl(fillText(m[2], data));
    const label = boldHtml(m[1], data);
    out += href
      ? '<a href="' + escapeHtml(href) + '" style="color:' + linkColour + ';font-weight:700;text-decoration:underline">' + label + '</a>'
      : label;
    last = m.index + m[0].length;
  }
  return out + boldHtml(s.slice(last), data);
}

function boldHtml(s: string, data: Vars): string {
  const parts = s.split(/\*\*([^*\n][^*]*?)\*\*/);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    out += i % 2 === 0 ? fillHtml(parts[i], data) : '<strong>' + fillHtml(parts[i], data) + '</strong>';
  }
  return out;
}

/** Same markup → plain text: links become "label (url)". */
function inlineText(src: unknown, data: Vars): string {
  return fillText(
    String(src == null ? '' : src)
      .replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,1000})\)/g, function (_m, label: string, url: string) {
        const href = safeUrl(fillText(url, data));
        return href ? label + ' (' + href + ')' : label;
      })
      .replace(/\*\*([^*\n][^*]*?)\*\*/g, '$1'),
    data,
  );
}

function shown(b: EmailBlock, data: Vars): boolean {
  if (!b.showIf) return true;
  const v = lookup(data, b.showIf);
  if (Array.isArray(v)) return v.length > 0;
  return v != null && v !== '' && v !== false && v !== 0;
}

// ===========================================================================
// Validation (Firestore docs are untrusted input)
// ===========================================================================

function normalizeCard(raw: unknown): ProductCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { [key: string]: unknown };
  const card: ProductCard = {
    name: clip(r['name'], 160),
    price: clip(r['price'], 60),
    imageUrl: clip(r['imageUrl'], 1000),
    url: clip(r['url'], 1000),
  };
  if (typeof r['productId'] === 'string') card.productId = clip(r['productId'], 80);
  if (typeof r['note'] === 'string') card.note = clip(r['note'], 400);
  return card;
}

export function normalizeBlock(raw: unknown, i: number): EmailBlock | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { [key: string]: unknown };
  const type = String(r['type'] || '');
  if (KNOWN_TYPES.indexOf(type) < 0) return null;
  const b: EmailBlock = { id: clip(r['id'], 40) || 'b' + i, type: type as BlockType };
  const strings: [keyof EmailBlock, number][] = [
    ['text', 5000], ['label', 200], ['url', 1000], ['src', 1000], ['alt', 300], ['href', 1000], ['value', 300], ['showIf', 80],
  ];
  for (const [k, n] of strings) {
    const v = r[k as string];
    if (typeof v === 'string') (b as unknown as { [key: string]: unknown })[k as string] = v.slice(0, n);
  }
  const size = r['size'];
  const align = r['align'];
  const width = r['width'];
  const height = r['height'];
  const columns = r['columns'];
  if (size === 'lg' || size === 'md' || size === 'sm') b.size = size;
  if (align === 'left' || align === 'center') b.align = align;
  if (r['muted'] === true) b.muted = true;
  if (typeof width === 'number' && width > 0) b.width = Math.min(600, Math.round(width));
  if (typeof height === 'number' && height >= 0) b.height = Math.min(120, Math.round(height));
  if (columns === 1 || columns === 2) b.columns = columns;
  if (Array.isArray(r['products'])) {
    b.products = (r['products'] as unknown[]).slice(0, 12).map(normalizeCard).filter(function (c): c is ProductCard { return !!c; });
  }
  return b;
}

export function normalizeBrand(raw: unknown): Partial<EmailBrand> {
  const out: Partial<EmailBrand> = {};
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as { [key: string]: unknown };
  for (const k of ['background', 'surface', 'text', 'body', 'muted', 'accent', 'accentText', 'link', 'panel', 'border'] as const) {
    if (typeof r[k] === 'string' && colour(r[k], '') !== '') out[k] = colour(r[k], '');
  }
  for (const k of ['name', 'tagline', 'contactEmail', 'footerNote'] as const) {
    if (typeof r[k] === 'string') out[k] = clip(r[k], 120);
  }
  if (typeof r['logoUrl'] === 'string') out.logoUrl = r['logoUrl'] === '' ? '' : safeUrl(r['logoUrl'], true);
  if (typeof r['siteUrl'] === 'string' && safeUrl(r['siteUrl'])) out.siteUrl = safeUrl(r['siteUrl']).replace(/\/+$/, '');
  const lw = r['logoWidth'];
  if (typeof lw === 'number' && lw > 0) out.logoWidth = Math.min(240, Math.round(lw));
  return out;
}

/** A clean template, or null when the doc is unusable (callers then fall back). */
export function normalizeTemplate(raw: unknown): EmailTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { [key: string]: unknown };
  const subject = clip(r['subject'], 250).trim();
  if (!subject || !Array.isArray(r['blocks'])) return null;
  const blocks = (r['blocks'] as unknown[]).slice(0, 80)
    .map(normalizeBlock).filter(function (b): b is EmailBlock { return !!b; });
  if (!blocks.length) return null;
  const t: EmailTemplate = { subject: subject, preheader: clip(r['preheader'], 250), blocks: blocks };
  if (typeof r['key'] === 'string') t.key = clip(r['key'], 60);
  if (r['brand'] && typeof r['brand'] === 'object') t.brand = normalizeBrand(r['brand']);
  if (typeof r['updatedAt'] === 'number') t.updatedAt = r['updatedAt'];
  return t;
}

export function resolveBrand(shopBrand?: Partial<EmailBrand> | null, own?: Partial<EmailBrand> | null): EmailBrand {
  const b: EmailBrand = Object.assign({}, DEFAULT_BRAND, normalizeBrand(shopBrand), normalizeBrand(own));
  return b;
}

// ===========================================================================
// Data builders (Firestore order / product → template variables)
// ===========================================================================

function addressLine(d: unknown): string {
  if (!d || typeof d !== 'object') return '';
  const r = d as { [key: string]: unknown };
  return ['line1', 'line2', 'city', 'province', 'postalCode', 'country']
    .map(function (k) { return valueText(r[k]).trim(); }).filter(Boolean).join(', ');
}

export interface OrderLineView { name: string; size: string; qty: number; price: number; isGift: boolean }

/** Common variables every email gets. */
export function baseVars(siteUrl?: string): Vars {
  const url = (safeUrl(siteUrl) || SITE_URL).replace(/\/+$/, '');
  return {
    shop: { url: url, email: 'hello@kauafragrances.co.za', name: 'Kauā Fragrances' },
    year: String(new Date().getFullYear()),
  };
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** Variables for an order email (customer, order, tracking). */
export function orderVars(order: unknown, siteUrl?: string): Vars {
  const o = (order && typeof order === 'object' ? order : {}) as { [key: string]: unknown };
  const c = (o['customer'] && typeof o['customer'] === 'object' ? o['customer'] : {}) as { [key: string]: unknown };
  const base = baseVars(siteUrl);
  const shopUrl = String((base['shop'] as { [key: string]: unknown })['url']);
  const collection = o['deliveryMethod'] === 'collection';
  const rawItems = Array.isArray(o['items']) ? (o['items'] as unknown[]).slice(0, 60) : [];
  const items: OrderLineView[] = rawItems.map(function (x) {
    const i = (x && typeof x === 'object' ? x : {}) as { [key: string]: unknown };
    return { name: valueText(i['name']).slice(0, 160), size: valueText(i['size']).slice(0, 40),
      qty: Number(i['qty']) || 0, price: Number(i['price']) || 0, isGift: i['isGift'] === true };
  });
  const promos = Array.isArray(o['promotions']) ? (o['promotions'] as unknown[]) : [];
  const firstPromo = (promos[0] && typeof promos[0] === 'object' ? promos[0] : {}) as { [key: string]: unknown };
  const discountLabel = valueText(o['discountCode']) || valueText(firstPromo['name']);
  const discount = Number(o['discountAmount']) || 0;
  const fee = Number(o['deliveryFee']) || 0;
  const subtotal = o['subtotal'] == null ? null : Number(o['subtotal']) || 0;
  const name = valueText(c['name']).trim() || 'there';
  const dest = collection ? 'Collection' : addressLine(o['delivery']);
  return Object.assign(base, {
    customer: {
      name: name, firstName: firstName(name), email: valueText(c['email']), phone: valueText(c['phone']), note: valueText(c['note']),
    },
    order: {
      reference: valueText(o['reference']) || 'KF-',
      status: valueText(o['status']),
      total: money(o['total']),
      subtotal: subtotal == null ? '' : money(subtotal),
      discount: discount ? money(discount) : '',
      discountLabel: discountLabel,
      deliveryLabel: collection ? 'Collection' : 'Delivery',
      deliveryFee: fee === 0 ? 'Free' : money(fee),
      destination: dest,
      destinationLabel: collection ? 'Collection' : 'Deliver to',
      itemCount: String(items.reduce(function (s, i) { return s + i.qty; }, 0)),
      trackUrl: shopUrl + '/track',
      items: items,
      amounts: { subtotal: subtotal, discount: discount, deliveryFee: fee, total: Number(o['total']) || 0 },
    },
    tracking: {
      courier: valueText(o['courier']),
      number: valueText(o['trackingNumber']),
      url: safeUrl(o['trackingUrl']),
    },
  });
}

/** Variables for one product (restock / highlights). */
export function productCard(p: unknown, siteUrl?: string): ProductCard {
  const r = (p && typeof p === 'object' ? p : {}) as { [key: string]: unknown };
  const base = (safeUrl(siteUrl) || SITE_URL).replace(/\/+$/, '');
  const sizes = (r['sizes'] && typeof r['sizes'] === 'object' ? r['sizes'] : null) as { [key: string]: unknown } | null;
  let price = 0;
  if (sizes) {
    for (const k of ['size30', 'size50', 'size100']) {
      const s = (sizes[k] && typeof sizes[k] === 'object' ? sizes[k] : null) as { [key: string]: unknown } | null;
      if (!s) continue;
      const sp = Number(s['salePrice']) > 0 ? Number(s['salePrice']) : Number(s['price']) || 0;
      if (sp > 0 && (price === 0 || sp < price)) price = sp;
    }
  }
  if (!price) price = Number(r['salePrice']) > 0 ? Number(r['salePrice']) : Number(r['price']) || 0;
  const id = valueText(r['id']);
  return {
    productId: id || undefined,
    name: valueText(r['name']),
    price: price ? (sizes ? 'From ' : '') + money(price) : '',
    imageUrl: safeUrl(r['imageUrl'], true),
    url: id ? base + '/product/' + encodeURIComponent(id) : base,
  };
}

// ===========================================================================
// Sample data (admin preview + test sends)
// ===========================================================================

export const SAMPLE_ORDER = {
  reference: 'KF-7Q2MX',
  status: 'paid',
  customer: { name: 'Thandi Mokoena', email: 'thandi@example.com', phone: '082 555 0199', note: 'Please gift wrap' },
  items: [
    { name: 'Velvet Oud', size: '50ml', qty: 1, price: 450 },
    { name: 'Rose Noir', size: '30ml', qty: 2, price: 280 },
    { name: 'Mini Vial', size: '', qty: 1, price: 0, isGift: true },
  ],
  subtotal: 1010,
  discountCode: 'WELCOME10',
  discountAmount: 101,
  deliveryMethod: 'delivery',
  deliveryFee: 0,
  total: 909,
  delivery: { line1: '12 Jacaranda Street', city: 'Pretoria', province: 'Gauteng', postalCode: '0181', country: 'South Africa' },
  courier: 'The Courier Guy',
  trackingNumber: 'TCG123456789',
  trackingUrl: 'https://thecourierguy.co.za/tracking',
};

export function sampleVars(key: string, siteUrl?: string): Vars {
  const v = orderVars(SAMPLE_ORDER, siteUrl);
  const shopUrl = String(lookup(v, 'shop.url'));
  v['product'] = { name: 'Velvet Oud', price: 'From R280', imageUrl: SITE_URL + '/logo-mark.png', url: shopUrl };
  v['reset'] = { url: shopUrl + '/reset-password?token=sample', expiresIn: '30 minutes' };
  v['alert'] = key === 'admin-alert'
    ? { title: 'Payment received for cancelled order KF-7Q2MX', body: 'Yoco took payment for order KF-7Q2MX (R909) after it was cancelled. Refund the customer or reopen and fulfil the order.' }
    : { title: 'New paid order KF-7Q2MX', body: 'Thandi Mokoena · R909' };
  v['unsubscribeUrl'] = shopUrl + '/api/newsletter/unsubscribe?t=sample';
  return v;
}

// ===========================================================================
// Default designs (today's built-in emails, as editable blocks)
// ===========================================================================

function B(type: BlockType, extra?: Partial<EmailBlock>): EmailBlock {
  return Object.assign({ id: blockId(), type: type }, extra || {});
}

const TRACK_BTN = function (label: string): EmailBlock { return B('button', { label: label, url: '{{order.trackUrl}}' }); };
const TRACK_BOX = function (): EmailBlock { return B('tracking', { text: 'Delivery', label: 'Track your parcel →' }); };

export function defaultTemplate(key: string): EmailTemplate | null {
  const t = function (subject: string, preheader: string, blocks: EmailBlock[]): EmailTemplate {
    return { key: key, subject: subject, preheader: preheader, blocks: blocks };
  };
  switch (key) {
    case 'order-receipt': return t('Payment received — order {{order.reference}}',
      'Thank you — order {{order.reference}} is confirmed.', [
        B('heading', { text: 'Payment received ✓', size: 'lg' }),
        B('text', { text: 'Thank you, {{customer.name}} — your card payment went through and your order is confirmed.' }),
        B('reference', { text: 'Order reference', value: '{{order.reference}}' }),
        B('items'),
        B('totals', { text: 'Total paid' }),
        B('text', { text: '**{{order.destinationLabel}}:** {{order.destination}}', size: 'sm', showIf: 'order.destination' }),
        B('text', { text: "We'll get it mixed, packed and on its way — you'll get an email at each step. Questions? Just reply to this email." }),
        TRACK_BTN('Track order'),
      ]);
    case 'status-paid': return t('Payment received — order {{order.reference}}',
      "We've received your payment for {{order.reference}}.", [
        B('heading', { text: 'Payment received ✓' }),
        B('text', { text: "Thanks, {{customer.name}} — we've received your payment for order **{{order.reference}}** ({{order.total}}). We're getting it ready and will let you know when it's on its way." }),
        TRACK_BOX(),
        TRACK_BTN('Track order'),
      ]);
    case 'status-packed': return t('Your order {{order.reference}} has been packed',
      'Packed and awaiting collection by our courier.', [
        B('heading', { text: 'Your order is packed and ready' }),
        B('text', { text: 'Hi {{customer.firstName}},' }),
        B('text', { text: 'Your order **{{order.reference}}** has been packed and is now awaiting collection by our courier.' }),
        B('items'),
        B('text', { text: "**What happens next?** As soon as the courier collects your parcel, we'll send you a dispatch confirmation with your tracking number, so you can follow its progress all the way to your door." }),
        B('text', { text: 'Thank you for shopping with Kauā Fragrances. If you have any questions, simply reply to this email and we will be happy to help.' }),
        TRACK_BTN('View order status'),
      ]);
    case 'status-shipped': return t('Your order {{order.reference}} is on its way',
      'Order {{order.reference}} has been dispatched.', [
        B('heading', { text: 'Your order is on its way 🖤' }),
        B('text', { text: 'Good news, {{customer.name}} — order **{{order.reference}}** has been dispatched. Thank you for choosing Kauā Fragrances. One spray to last the day.' }),
        TRACK_BOX(),
        TRACK_BTN('Track order'),
      ]);
    case 'status-delivered': return t('Order {{order.reference}} delivered',
      'Order {{order.reference}} has been delivered.', [
        B('heading', { text: 'Delivered 🖤' }),
        B('text', { text: 'Good news, {{customer.name}} — order **{{order.reference}}** has been delivered. We hope you love it. One spray to last the day.' }),
        TRACK_BOX(),
        TRACK_BTN('View order'),
      ]);
    case 'restock': return t('Back in stock: {{product.name}}',
      '{{product.name}} is back — grab yours before it goes.', [
        B('heading', { text: "It's back 🖤" }),
        B('text', { text: "**{{product.name}}** is back in stock at Kauā Fragrances. These move fast — grab yours before it's gone." }),
        B('button', { label: 'Shop now', url: '{{product.url}}' }),
      ]);
    case 'welcome': return t('Welcome to Kauā Fragrances',
      'Thanks for creating an account.', [
        B('heading', { text: 'Welcome, {{customer.name}} 🖤' }),
        B('text', { text: 'Thanks for creating an account at Kauā Fragrances. You can now check out faster and track your orders.' }),
        B('text', { text: 'long-lasting and beautifully made — one spray to last the day.' }),
        B('button', { label: 'Browse fragrances', url: '{{shop.url}}' }),
      ]);
    case 'password-reset': return t('Reset your Kauā Fragrances password',
      'Choose a new password — the link expires in {{reset.expiresIn}}.', [
        B('heading', { text: 'Reset your password' }),
        B('text', { text: 'We received a request to reset the password for your Kauā Fragrances account. Click the button below to choose a new password. This link expires in {{reset.expiresIn}} and can only be used once.' }),
        B('button', { label: 'Choose a new password', url: '{{reset.url}}' }),
        B('text', { text: "If you didn't request this, you can ignore this email — your password won't change.", size: 'sm', muted: true }),
      ]);
    case 'admin-new-order': return t('{{alert.title}}', '{{alert.body}}', [
      B('heading', { text: 'Order {{order.reference}}', size: 'md' }),
      B('text', { text: '{{alert.body}}', showIf: 'alert.body' }),
      B('text', { text: '**{{customer.name}}** — {{customer.email}} · {{customer.phone}}' }),
      B('items'),
      B('totals', { text: 'Total paid' }),
      B('text', { text: '**{{order.destinationLabel}}:** {{order.destination}}', size: 'sm', muted: true, showIf: 'order.destination' }),
      B('text', { text: '**Note:** {{customer.note}}', size: 'sm', muted: true, showIf: 'customer.note' }),
      B('text', { text: 'Paid by card (Yoco).', size: 'sm', muted: true }),
    ]);
    case 'admin-alert': return t('{{alert.title}}', '{{alert.body}}', [
      B('heading', { text: '{{alert.title}}', size: 'md' }),
      B('text', { text: '{{alert.body}}' }),
    ]);
  }
  return null;
}

/** Starter design for a one-off custom email (apology, notice): no products, just words and a button. */
export function defaultCustomEmail(): EmailTemplate {
  return {
    subject: 'A note from Kauā Fragrances',
    preheader: '',
    blocks: [
      B('heading', { text: 'Hi {{customer.firstName}},', size: 'lg' }),
      B('text', { text: 'Write your message here.' }),
      B('button', { label: 'Visit the shop', url: '{{shop.url}}', align: 'center' }),
      B('text', { text: 'Thank you,\nKauā Fragrances', size: 'sm' }),
    ],
  };
}

export function defaultNewsletter(): EmailTemplate {
  return {
    subject: 'New at Kauā Fragrances',
    preheader: 'Fresh scents, picked for you.',
    blocks: [
      B('heading', { text: 'Hello {{customer.firstName}} 🖤', size: 'lg' }),
      B('text', { text: "Here's what's new at Kauā Fragrances this month." }),
      B('products', { products: [], columns: 2, label: 'Shop now' }),
      B('button', { label: 'Shop all fragrances', url: '{{shop.url}}', align: 'center' }),
    ],
  };
}

// ===========================================================================
// Rendering
// ===========================================================================

const FONT = "'Segoe UI',system-ui,-apple-system,Helvetica,Arial,sans-serif";

function buttonHtml(label: string, href: string, br: EmailBrand, align: string): string {
  return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="' + align + '" style="margin:18px ' +
    (align === 'center' ? 'auto' : '0') + ' 6px"><tr><td bgcolor="' + br.accent + '" style="background:' + br.accent +
    ';border-radius:999px;mso-padding-alt:13px 26px"><a href="' + escapeHtml(href) + '" style="display:inline-block;padding:13px 26px;' +
    'font-family:' + FONT + ';font-size:15px;font-weight:700;letter-spacing:0.02em;color:' + br.accentText +
    ';text-decoration:none;border-radius:999px">' + label + '</a></td></tr></table>';
}

function itemsHtml(data: Vars, br: EmailBrand): string {
  const items = lookup(data, 'order.items');
  if (!Array.isArray(items) || !items.length) return '';
  const rows = (items as OrderLineView[]).map(function (i) {
    const td = 'padding:9px 0;border-bottom:1px solid ' + br.border + ';font-size:14px;color:' + br.text + ';font-family:' + FONT;
    return '<tr><td style="' + td + '">' + (Number(i.qty) || 0) + ' × ' + escapeHtml(i.name) +
      (i.size ? ' <span style="color:' + br.muted + '">(' + escapeHtml(i.size) + ')</span>' : '') +
      (i.isGift ? ' <span style="color:' + br.muted + '">— gift</span>' : '') +
      '</td><td align="right" style="' + td + ';text-align:right;white-space:nowrap">' +
      (i.isGift ? 'Free' : money((Number(i.price) || 0) * (Number(i.qty) || 0))) + '</td></tr>';
  }).join('');
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:14px 0 4px">' + rows + '</table>';
}

function totalsHtml(b: EmailBlock, data: Vars, br: EmailBrand): string {
  const a = lookup(data, 'order.amounts') as { [key: string]: unknown } | undefined;
  if (!a || typeof a !== 'object') return '';
  const line = function (k: string, v: string): string {
    const td = 'padding:4px 0;font-size:13px;font-family:' + FONT;
    return '<tr><td style="' + td + ';color:' + br.muted + '">' + k + '</td><td align="right" style="' + td + ';text-align:right;color:' + br.text + '">' + v + '</td></tr>';
  };
  const label = valueText(lookup(data, 'order.discountLabel'));
  const fee = Number(a['deliveryFee']) || 0;
  let rows = '';
  if (a['subtotal'] != null) rows += line('Subtotal', money(a['subtotal']));
  if (Number(a['discount'])) rows += line('Discount' + (label ? ' (' + escapeHtml(label) + ')' : ''), '−' + money(a['discount']));
  rows += line(escapeHtml(valueText(lookup(data, 'order.deliveryLabel')) || 'Delivery'), fee === 0 ? 'Free' : money(fee));
  const strong = 'padding:12px 0;font-weight:800;font-size:15px;color:' + br.text + ';font-family:' + FONT;
  rows += '<tr><td style="' + strong + '">' + fillHtml(b.text || 'Total', data) + '</td><td align="right" style="' + strong + ';text-align:right">' + money(a['total']) + '</td></tr>';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:4px 0 14px">' + rows + '</table>';
}

function trackingHtml(b: EmailBlock, data: Vars, br: EmailBrand): string {
  const courier = valueText(lookup(data, 'tracking.courier'));
  const num = valueText(lookup(data, 'tracking.number'));
  const url = safeUrl(lookup(data, 'tracking.url'));
  if (!courier && !num && !url) return '';
  const row = function (k: string, v: string): string { return '<div><strong>' + k + ':</strong> ' + escapeHtml(v) + '</div>'; };
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0"><tr><td bgcolor="' + br.panel +
    '" style="background:' + br.panel + ';border-radius:12px;padding:14px 18px;font-family:' + FONT + ';font-size:14px;line-height:1.6;color:' + br.body + '">' +
    '<div style="font-weight:800;text-transform:uppercase;letter-spacing:0.05em;font-size:11px;color:' + br.muted + ';margin-bottom:6px">' + fillHtml(b.text || 'Delivery', data) + '</div>' +
    (courier ? row('Courier', courier) : '') + (num ? row('Tracking', num) : '') +
    (url ? '<div style="margin-top:6px"><a href="' + escapeHtml(url) + '" style="color:' + br.link + ';font-weight:700">' + fillHtml(b.label || 'Track your parcel →', data) + '</a></div>' : '') +
    '</td></tr></table>';
}

function cardsFor(b: EmailBlock, data: Vars): ProductCard[] {
  return (b.products || []).map(function (c) {
    return {
      name: fillText(c.name, data), price: fillText(c.price, data),
      imageUrl: safeUrl(fillText(c.imageUrl, data), true), url: safeUrl(fillText(c.url, data)),
      note: c.note ? fillText(c.note, data) : '',
    };
  }).filter(function (c) { return !!c.name.trim(); });
}

function productsHtml(b: EmailBlock, data: Vars, br: EmailBrand): string {
  const cards = cardsFor(b, data);
  if (!cards.length) return '';
  const cols = b.columns === 1 || cards.length === 1 ? 1 : 2;
  const pct = cols === 1 ? 100 : 50;
  const cell = function (c: ProductCard): string {
    const img = c.imageUrl
      ? '<img src="' + escapeHtml(c.imageUrl) + '" alt="' + escapeHtml(c.name) + '" width="' + (cols === 1 ? 260 : 240) +
        '" style="display:block;width:100%;max-width:' + (cols === 1 ? 260 : 240) + 'px;height:auto;border:0;border-radius:12px;margin:0 auto 10px;background:' + br.panel + '">'
      : '';
    const linked = function (inner: string): string {
      return c.url ? '<a href="' + escapeHtml(c.url) + '" style="text-decoration:none;color:' + br.text + '">' + inner + '</a>' : inner;
    };
    return '<td class="kf-col" width="' + pct + '%" valign="top" align="center" style="width:' + pct + '%;padding:8px;font-family:' + FONT + ';text-align:center">' +
      linked(img) +
      '<div style="font-size:15px;font-weight:800;color:' + br.text + ';line-height:1.35">' + linked(escapeHtml(c.name)) + '</div>' +
      (c.price ? '<div style="font-size:14px;color:' + br.muted + ';margin-top:3px">' + escapeHtml(c.price) + '</div>' : '') +
      (c.note ? '<div style="font-size:13px;color:' + br.body + ';margin-top:6px;line-height:1.5">' + escapeHtml(c.note) + '</div>' : '') +
      (c.url ? buttonHtml(fillHtml(b.label || 'Shop now', data), c.url, br, 'center') : '') +
      '</td>';
  };
  let rows = '';
  for (let i = 0; i < cards.length; i += cols) {
    const slice = cards.slice(i, i + cols);
    rows += '<tr>' + slice.map(cell).join('') + (slice.length < cols ? '<td class="kf-col" width="' + pct + '%" style="width:' + pct + '%"></td>' : '') + '</tr>';
  }
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0">' + rows + '</table>';
}

export function renderBlock(b: EmailBlock, data: Vars, br: EmailBrand): string {
  if (!shown(b, data)) return '';
  const align = b.align === 'center' ? 'center' : 'left';
  switch (b.type) {
    case 'heading': {
      const fs = b.size === 'lg' ? 23 : b.size === 'sm' ? 17 : b.size === 'md' ? 20 : 22;
      return '<h1 style="margin:0 0 10px;font-family:' + FONT + ';font-size:' + fs + 'px;line-height:1.3;font-weight:800;color:' +
        br.text + ';text-align:' + align + '">' + inlineHtml(b.text, data, br.link) + '</h1>';
    }
    case 'text': {
      const fs = b.size === 'sm' ? 13 : b.size === 'lg' ? 17 : 15;
      const col = b.muted ? br.muted : br.body;
      return String(b.text || '').split(/\n\s*\n/).map(function (para) {
        return '<p style="margin:0 0 14px;font-family:' + FONT + ';font-size:' + fs + 'px;line-height:1.6;color:' + col +
          ';text-align:' + align + '">' + inlineHtml(para, data, br.link) + '</p>';
      }).join('');
    }
    case 'button': {
      const href = safeUrl(fillText(b.url, data));
      if (!href) return '';
      return buttonHtml(fillHtml(b.label || 'Open', data), href, br, align);
    }
    case 'image': {
      const src = safeUrl(fillText(b.src, data), true);
      if (!src) return '';
      const w = b.width || 544;
      const img = '<img src="' + escapeHtml(src) + '" alt="' + escapeHtml(fillText(b.alt, data)) + '" width="' + w +
        '" style="display:block;width:100%;max-width:' + w + 'px;height:auto;border:0;border-radius:12px;margin:0 auto">';
      const href = safeUrl(fillText(b.href, data));
      return '<div style="margin:6px 0 16px;text-align:' + (b.align === 'left' ? 'left' : 'center') + '">' +
        (href ? '<a href="' + escapeHtml(href) + '">' + img + '</a>' : img) + '</div>';
    }
    case 'divider':
      return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0"><tr><td style="border-top:1px solid ' +
        br.border + ';font-size:1px;line-height:1px">&nbsp;</td></tr></table>';
    case 'spacer': {
      const h = b.height == null ? 20 : b.height;
      return '<div style="height:' + h + 'px;line-height:' + h + 'px;font-size:1px">&nbsp;</div>';
    }
    case 'reference': {
      const v = fillText(b.value || '{{order.reference}}', data);
      if (!v.trim()) return '';
      return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 6px"><tr><td align="center" style="border:2px dashed ' +
        br.text + ';border-radius:12px;padding:14px;font-family:' + FONT + ';text-align:center">' +
        '<div style="font-size:12px;color:' + br.muted + ';text-transform:uppercase;letter-spacing:0.08em">' + fillHtml(b.text || 'Order reference', data) + '</div>' +
        '<div style="font-size:26px;font-weight:800;letter-spacing:3px;margin-top:4px;color:' + br.text + '">' + escapeHtml(v) + '</div></td></tr></table>';
    }
    case 'items': return itemsHtml(data, br);
    case 'totals': return totalsHtml(b, data, br);
    case 'tracking': return trackingHtml(b, data, br);
    case 'products': return productsHtml(b, data, br);
  }
  return '';
}

function blockText(b: EmailBlock, data: Vars): string {
  if (!shown(b, data)) return '';
  switch (b.type) {
    case 'heading': return inlineText(b.text, data).toUpperCase();
    case 'text': return inlineText(b.text, data);
    case 'button': {
      const href = safeUrl(fillText(b.url, data));
      return href ? fillText(b.label || 'Open', data) + ': ' + href : '';
    }
    case 'image': {
      const href = safeUrl(fillText(b.href, data));
      const alt = fillText(b.alt, data);
      return alt ? '[' + alt + ']' + (href ? ' ' + href : '') : '';
    }
    case 'divider': return '----------';
    case 'spacer': return '';
    case 'reference': {
      const v = fillText(b.value || '{{order.reference}}', data);
      return v ? fillText(b.text || 'Order reference', data) + ': ' + v : '';
    }
    case 'items': {
      const items = lookup(data, 'order.items');
      if (!Array.isArray(items)) return '';
      return (items as OrderLineView[]).map(function (i) {
        return i.qty + ' x ' + i.name + (i.size ? ' (' + i.size + ')' : '') + ' — ' + (i.isGift ? 'Free' : money(i.price * i.qty));
      }).join('\n');
    }
    case 'totals': {
      const a = lookup(data, 'order.amounts') as { [key: string]: unknown } | undefined;
      if (!a) return '';
      const out: string[] = [];
      if (a['subtotal'] != null) out.push('Subtotal: ' + money(a['subtotal']));
      if (Number(a['discount'])) out.push('Discount: −' + money(a['discount']));
      out.push((valueText(lookup(data, 'order.deliveryLabel')) || 'Delivery') + ': ' + (Number(a['deliveryFee']) ? money(a['deliveryFee']) : 'Free'));
      out.push(fillText(b.text || 'Total', data) + ': ' + money(a['total']));
      return out.join('\n');
    }
    case 'tracking': {
      const out: string[] = [];
      const c = valueText(lookup(data, 'tracking.courier'));
      const n = valueText(lookup(data, 'tracking.number'));
      const u = safeUrl(lookup(data, 'tracking.url'));
      if (c) out.push('Courier: ' + c);
      if (n) out.push('Tracking: ' + n);
      if (u) out.push('Track your parcel: ' + u);
      return out.join('\n');
    }
    case 'products':
      return cardsFor(b, data).map(function (c) {
        return c.name + (c.price ? ' — ' + c.price : '') + (c.note ? '\n' + c.note : '') + (c.url ? '\n' + c.url : '');
      }).join('\n\n');
  }
  return '';
}

/** Template + data → subject, email-safe HTML and a plain-text alternative. */
export function renderEmail(template: EmailTemplate, data: Vars, opts?: RenderOptions): RenderedEmail {
  const o = opts || {};
  const br = resolveBrand(o.brand, template.brand);
  const vars: Vars = Object.assign({}, data);
  if (o.unsubscribeUrl) vars['unsubscribeUrl'] = o.unsubscribeUrl;
  const subject = fillText(template.subject, vars).replace(/[\r\n]+/g, ' ').trim().slice(0, 250) || 'Kauā Fragrances';
  const preheader = fillText(template.preheader, vars).replace(/\s+/g, ' ').trim().slice(0, 250);
  const body = template.blocks.map(function (b) { return renderBlock(b, vars, br); }).join('\n');
  const unsub = safeUrl(o.unsubscribeUrl);
  const site = br.siteUrl;
  const siteLabel = site.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const year = String(new Date().getFullYear());

  const logo = br.logoUrl
    ? '<img src="' + escapeHtml(br.logoUrl) + '" alt="' + escapeHtml(br.name) + '" width="' + br.logoWidth +
      '" style="display:block;margin:0 auto;width:' + br.logoWidth + 'px;max-width:' + br.logoWidth + 'px;height:auto;border:0">'
    : '';
  const footerLink = 'color:' + br.muted + ';text-decoration:underline;font-weight:600';
  const html = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">' +
    '<title>' + escapeHtml(subject) + '</title>' +
    '<style>:root{color-scheme:light only;supported-color-schemes:light only}body{margin:0;padding:0;-webkit-text-size-adjust:100%}' +
    'img{-ms-interpolation-mode:bicubic}a{color:' + br.link + '}' +
    '@media only screen and (max-width:620px){.kf-px{padding-left:18px!important;padding-right:18px!important}' +
    '.kf-col{display:block!important;width:100%!important;box-sizing:border-box}}</style></head>' +
    '<body style="margin:0;padding:0;background:' + br.background + '" bgcolor="' + br.background + '">' +
    (preheader ? '<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:' +
      br.background + '">' + escapeHtml(preheader) + '&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>' : '') +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + br.background + '" style="background:' + br.background + '">' +
    '<tr><td align="center" style="padding:24px 10px">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">' +
    '<tr><td align="center" bgcolor="' + br.surface + '" style="background:' + br.surface + ';padding:28px 20px;border-bottom:3px solid ' + br.text + ';font-family:' + FONT + ';color:' + br.text + '">' +
    logo +
    (br.name ? '<div style="font-weight:800;letter-spacing:5px;font-size:20px;margin-top:8px;color:' + br.text + '">' + escapeHtml(br.name) + '</div>' : '') +
    (br.tagline ? '<div style="font-style:italic;color:' + br.muted + ';font-size:13px;margin-top:3px">' + escapeHtml(br.tagline) + '</div>' : '') +
    '</td></tr>' +
    '<tr><td class="kf-px" bgcolor="' + br.surface + '" style="background:' + br.surface + ';padding:30px 28px;font-family:' + FONT + ';color:' + br.text + '">' +
    body + '</td></tr>' +
    '<tr><td align="center" style="padding:20px;font-family:' + FONT + ';font-size:12px;line-height:1.7;color:' + br.muted + ';text-align:center">' +
    '<a href="' + escapeHtml(site) + '" style="color:' + br.muted + ';text-decoration:none;font-weight:600">' + escapeHtml(siteLabel) + '</a>' +
    (br.contactEmail ? ' &nbsp;·&nbsp; ' + escapeHtml(br.contactEmail) : '') + '<br>' +
    '&copy; ' + year + ' Kauā Fragrances' + (br.footerNote ? ' · ' + escapeHtml(br.footerNote) : '') +
    (unsub ? '<br><span style="color:' + br.muted + '">' + escapeHtml(o.footerReason || "You're receiving this because you subscribed to news from Kauā Fragrances.") +
      '</span><br><a href="' + escapeHtml(unsub) + '" style="' + footerLink + '">Unsubscribe</a>' : '') +
    '</td></tr></table></td></tr></table></body></html>';

  const textParts = template.blocks.map(function (b) { return blockText(b, vars); }).filter(function (s) { return !!s && !!s.trim(); });
  const text = [br.name || 'Kauā Fragrances', '']
    .concat(textParts.join('\n\n'), '', '--', site + (br.contactEmail ? ' · ' + br.contactEmail : ''))
    .concat(unsub ? ['', 'Unsubscribe: ' + unsub] : [])
    .join('\n');

  return { subject: subject, html: html, text: text };
}
