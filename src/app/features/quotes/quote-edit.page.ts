import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MoneyPipe, formatMoney } from '../../shared/money.pipe';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ShopAdminService } from '../../shop-admin.service';
import { UiService } from '../../core/ui.service';
import { ScanService } from '../../core/scan.service';
import { SheetComponent } from '../../shared/sheet.component';
import { LoaderComponent } from '../../shared/loader.component';
import { LottieComponent } from '../../shared/lottie.component';
import { IconComponent } from '../../icon.component';
import { productImage } from '../../product-image';
import { PromotionsService } from '../../promotions/promotions.service';
import { CartLine, CartQuote, PromoResult, customerKey, priceCart } from '../../promotions/engine';
import { cleanTags, tagCatalogue } from '../../shared/tag-input.component';
import {
  DeliveryMethod, OrderItem, Product, ProductSize, ProductSizeKey, Quote, QuotePromotion,
  fromPrice, sizeAvailable, sizeEffectivePrice, sizeOptions,
} from '../../models';
import { LOW_STOCK } from '../products/product-util';
import { CustomerPickerComponent } from '../pos/customer-picker.component';
import { PosCustomer, ago, prettyPhone } from '../pos/pos-customers';
import { QuoteDraft, QuotesService, endOfDay } from './quotes.service';
import { fromDateInput, quoteEditable, toDateInput } from './quote-util';

interface Line { product: Product; sizeKey?: ProductSizeKey; qty: number; }
interface SizeOpt { key: ProductSizeKey; size: ProductSize; price: number; avail: boolean; }
interface Tile {
  p: Product; img: string; from: number; multi: boolean; opts: SizeOpt[]; out: boolean;
  qty: number | null; gender: string; category: string; tags: string[]; hay: string;
}
interface GiftLine { key: string; productId: string; sizeKey: ProductSizeKey | null; name: string; size: string; qty: number; }

const PAGE = 120;
const GENDERS = ['Men', 'Women'];
/** Same body class as the till: fixed full-height frame, no tab bar on phones. */
const BODY_CLASS = 'kf-pos-till';
const VALID_DAYS = 14;

/**
 * Quote builder: the till's product grid + ticket, priced by the same
 * promotion engine, but it saves a quote instead of taking money.
 * Nothing here touches stock or promotion counts.
 */
@Component({
  standalone: true,
  imports: [FormsModule, MoneyPipe, NgTemplateOutlet, IconComponent, SheetComponent, LoaderComponent, LottieComponent, CustomerPickerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './quote-edit.page.html',
  styleUrls: ['../pos/pos.page.scss', './quote-edit.page.scss'],
})
export class QuoteEditPage implements OnInit, OnDestroy {
  /** Route param: undefined on /quotes/new. */
  readonly id = input<string>();

  readonly shop = inject(ShopAdminService);
  private quotes = inject(QuotesService);
  private promos = inject(PromotionsService);
  private ui = inject(UiService);
  private scan = inject(ScanService);
  private router = inject(Router);

  readonly search = signal('');
  readonly gender = signal('');
  readonly category = signal('');
  readonly tag = signal('');
  readonly limit = signal(PAGE);
  readonly cart = signal<Line[]>([]);
  readonly picked = signal<PosCustomer | null>(null);
  readonly customerOpen = signal(false);
  readonly code = signal('');
  readonly codeInput = signal('');
  readonly codeOpen = signal(false);
  readonly deliveryMethod = signal<DeliveryMethod>('collection');
  readonly deliveryFee = signal(0);
  readonly validUntil = signal(toDateInput(endOfDay(Date.now() + VALID_DAYS * 86400000)));
  readonly notes = signal('');
  readonly sheet = signal<'cart' | 'details' | null>(null);
  readonly picker = signal<Tile | null>(null);
  readonly scanning = signal(false);
  readonly saving = signal<'save' | 'send' | null>(null);
  readonly flash = signal<string | null>(null);
  private readonly now = signal(Date.now());
  /** The quote was loaded into the builder (edit mode). */
  readonly ready = signal(false);
  private loadedFor: string | null = null;
  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  private dirty = false;

  readonly pretty = prettyPhone;

  /** The quote being edited (live). */
  readonly existing = computed<Quote | undefined>(() => {
    const id = this.id();
    return id ? this.quotes.byId().get(id) : undefined;
  });
  readonly isNew = computed(() => !this.id());

  constructor() {
    // Edit mode: fill the builder once, when the quote and the catalogue are in.
    effect(() => {
      const id = this.id();
      if (!id) { untracked(() => this.ready.set(true)); return; }
      const q = this.existing();
      const products = this.shop.products();
      const loaded = this.quotes.loaded();
      if (this.loadedFor === id) return;
      if (loaded && !q) {
        untracked(() => { this.ui.toast('Quote not found', 'err'); void this.router.navigate(['/quotes']); });
        this.loadedFor = id;
        return;
      }
      if (!q || !products.length) return;
      this.loadedFor = id;
      untracked(() => this.fill(q, products));
    });
  }

  ngOnInit(): void {
    document.body.classList.add(BODY_CLASS);
    this.quotes.start();
  }
  ngOnDestroy(): void {
    document.body.classList.remove(BODY_CLASS);
    clearTimeout(this.flashTimer);
  }

  private fill(q: Quote, products: Product[]): void {
    if (!quoteEditable(q)) {
      this.ui.toast(`${q.number} is ${q.status}: its lines can no longer change`, 'info');
      void this.router.navigate(['/quotes', q.id], { replaceUrl: true });
      return;
    }
    const map = new Map(products.map((p) => [p.id, p]));
    const lines: Line[] = [];
    let missing = 0;
    for (const it of q.items || []) {
      if (it.isGift) continue;
      const p = map.get(it.productId);
      if (!p) { missing++; continue; }
      lines.push({ product: p, sizeKey: it.sizeKey, qty: it.qty });
    }
    this.cart.set(lines);
    this.picked.set(q.customer ? { name: q.customer.name || '', phone: q.customer.phone || '', email: q.customer.email || '', uid: q.customer.uid || null } : null);
    this.code.set((q.code || '').toUpperCase());
    this.deliveryMethod.set(q.deliveryMethod || 'collection');
    this.deliveryFee.set(Number(q.deliveryFee) || 0);
    this.validUntil.set(toDateInput(q.validUntil || endOfDay(Date.now() + VALID_DAYS * 86400000)));
    this.notes.set(q.notes || '');
    this.ready.set(true);
    if (missing) this.ui.toast(`${missing} item${missing === 1 ? ' is' : 's are'} no longer in the catalogue and were left out`, 'err');
  }

  // ------------------------------------------------------------ catalogue
  private readonly tiles = computed<Tile[]>(() =>
    this.shop.products()
      .filter((p) => p.active !== false)
      .map((p) => {
        const opts: SizeOpt[] = sizeOptions(p).map((o) => ({ ...o, price: sizeEffectivePrice(o.size), avail: sizeAvailable(o.size) }));
        let qty: number | null = null;
        for (const o of opts) if (o.size.stockQty != null) qty = (qty ?? 0) + Number(o.size.stockQty);
        const tags = cleanTags(p.tags);
        return {
          p, img: productImage(p), from: fromPrice(p), multi: opts.length > 1, opts,
          out: opts.length ? !opts.some((o) => o.avail) : !p.inStock, qty,
          gender: (p.gender || '').trim().toLowerCase(), category: (p.category || '').trim(),
          tags: tags.map((t) => t.toLowerCase()),
          hay: [p.name, p.inspiredBy, p.category, ...tags].filter(Boolean).join(' ').toLowerCase(),
        };
      }),
  );
  readonly genders = computed(() => {
    const have = new Set(this.tiles().map((t) => t.gender));
    return GENDERS.filter((g) => have.has(g.toLowerCase()));
  });
  readonly categories = computed(() => {
    const n = new Map<string, number>();
    for (const t of this.tiles()) if (t.category) n.set(t.category, (n.get(t.category) || 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([c]) => c);
  });
  readonly tagChips = computed(() => tagCatalogue(this.tiles().map((t) => t.p)).slice(0, 24).map((t) => t.tag));
  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const g = this.gender().toLowerCase();
    const c = this.category();
    const tg = this.tag();
    return this.tiles().filter((t) =>
      (!g || t.gender === g) && (!c || t.category === c) && (!tg || t.tags.includes(tg)) &&
      (!q || t.hay.includes(q) || (t.p.barcode ?? '').toLowerCase() === q));
  });
  readonly shown = computed(() => this.filtered().slice(0, this.limit()));
  readonly filtering = computed(() => !!(this.search().trim() || this.gender() || this.category() || this.tag()));
  readonly anyFilter = computed(() => !!(this.gender() || this.category() || this.tag()));
  readonly inCart = computed(() => {
    const m: Record<string, number> = {};
    for (const l of this.cart()) m[l.product.id] = (m[l.product.id] || 0) + l.qty;
    return m;
  });

  // -------------------------------------------------------------- pricing
  private readonly facts = computed(() => {
    const c = this.picked();
    return c ? this.promos.customerFacts({ uid: c.uid || null, email: c.email || null, phone: c.phone || null, name: c.name || null }) : null;
  });
  private readonly engineLines = computed<CartLine[]>(() =>
    this.cart().map((l) => this.promos.cartLine(l.product, l.sizeKey, this.unit(l), l.qty)));
  readonly fee = computed(() => (this.deliveryMethod() === 'delivery' ? Math.max(0, Number(this.deliveryFee()) || 0) : 0));

  /** The same engine and rules as the till (channel 'pos'): one promotion, the best, applies. */
  readonly quote = computed<CartQuote>(() => {
    const code = this.code();
    return priceCart(this.promos.all(), this.engineLines(), {
      channel: 'pos', now: this.now(), customer: this.facts(), giftStock: this.promos.giftStock(),
      deliveryFee: this.fee(), deliveryMethod: this.deliveryMethod(),
    }, code ? [code] : []);
  });
  readonly applied = computed<PromoResult | null>(() => (this.cart().length ? this.quote().applied : null));
  readonly subtotal = computed(() => this.quote().subtotal);
  readonly discountAmount = computed(() => this.quote().discount);
  readonly total = computed(() => this.quote().total);
  readonly chargedFee = computed(() => this.quote().deliveryFee);
  readonly itemCount = computed(() => this.cart().reduce((n, l) => n + l.qty, 0));
  readonly hints = computed(() => (this.cart().length ? this.quote().hints.slice(0, 2) : []));
  readonly lineSavings = computed(() => {
    const m = new Map<number, number>();
    for (const s of this.applied()?.savings ?? []) m.set(s.line, (m.get(s.line) || 0) + s.cents / 100);
    return m;
  });
  readonly codeError = computed<string | null>(() => {
    const c = this.code();
    if (!c) return null;
    return this.quote().rejectedCodes.find((r) => r.code === c)?.reason ?? null;
  });
  readonly codeApplied = computed(() => !!this.code() && this.applied()?.code?.toUpperCase() === this.code());
  readonly gifts = computed<GiftLine[]>(() => {
    const a = this.applied();
    if (!a?.gifts?.length) return [];
    const products = this.shop.products();
    return a.gifts.map((g, i) => {
      const p = products.find((x) => x.id === g.productId);
      const opt = p ? sizeOptions(p).find((o) => !g.sizeKey || o.key === g.sizeKey) : undefined;
      const sizeKey = (opt?.key ?? (g.sizeKey as ProductSizeKey | null)) || null;
      return { key: g.productId + '|' + (sizeKey || '') + '|' + i, productId: g.productId, sizeKey, name: g.name || p?.name || 'Gift', size: opt?.size.size || p?.size || '', qty: Math.max(1, Number(g.qty) || 1) };
    });
  });
  readonly giftCount = computed(() => this.gifts().reduce((n, g) => n + g.qty, 0));

  readonly customerInfo = computed(() => {
    const c = this.picked();
    if (!c) return '';
    const f = this.facts();
    const bits: string[] = [];
    if (c.phone && c.name) bits.push(prettyPhone(c.phone));
    const n = f?.paidOrderCount ?? 0;
    bits.push(n ? `${n} order${n === 1 ? '' : 's'}${f?.lastPaidOrderAt ? ' · last ' + ago(f.lastPaidOrderAt) : ''}` : 'New customer');
    return bits.join(' · ');
  });

  /** "Collection · valid until 16 Dec" for the details row. */
  readonly detailsSummary = computed(() => {
    const until = fromDateInput(this.validUntil());
    const bits = [this.deliveryMethod() === 'delivery' ? 'Delivery ' + (this.fee() ? formatMoney(this.fee()) : 'free') : 'Collection'];
    bits.push(until ? 'valid until ' + new Date(until).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' }) : 'no expiry date');
    if (this.notes().trim()) bits.push('note');
    return bits.join(' · ');
  });

  readonly title = computed(() => {
    const q = this.existing();
    return q ? q.number : 'New quote';
  });

  // ---------------------------------------------------------------- cart
  unit(l: Line): number {
    const s = l.sizeKey ? l.product.sizes?.[l.sizeKey] : null;
    if (s) return sizeEffectivePrice(s);
    const p = l.product;
    return p.salePrice != null && p.salePrice > 0 && p.salePrice < p.price ? p.salePrice : p.price;
  }
  sizesOf(p: Product) { return sizeOptions(p); }
  sizeLabel(l: Line): string {
    const s = l.sizeKey ? l.product.sizes?.[l.sizeKey] : null;
    return s?.size || l.product.size || '';
  }
  lineKey(l: Line): string { return l.product.id + '|' + (l.sizeKey || ''); }
  stockLabel(t: Tile): { text: string; cls: string } | null {
    if (t.out) return { text: 'Out', cls: 'danger' };
    if (t.qty == null) return null;
    return { text: t.qty + ' left', cls: t.qty <= LOW_STOCK ? 'warn' : '' };
  }
  optStock(o: SizeOpt): string {
    if (!o.avail) return 'Out of stock';
    return o.size.stockQty != null ? o.size.stockQty + ' left' : 'In stock';
  }

  tap(t: Tile): void {
    if (t.multi) { this.picker.set(t); return; }
    this.add(t.p);
  }
  pick(t: Tile, key: ProductSizeKey): void { this.add(t.p, key); this.picker.set(null); }

  add(p: Product, chosen?: ProductSizeKey): void {
    const sizeKey = chosen ?? sizeOptions(p)[0]?.key;
    this.cart.update((list) => {
      const ex = list.find((l) => l.product.id === p.id && l.sizeKey === sizeKey);
      return ex ? list.map((l) => (l === ex ? { ...l, qty: l.qty + 1 } : l)) : [...list, { product: p, sizeKey, qty: 1 }];
    });
    this.dirty = true;
    this.flash.set(p.id);
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.flash.set(null), 350);
  }
  setQty(l: Line, qty: number): void {
    if (qty <= 0) { this.removeLine(l); return; }
    this.cart.update((list) => list.map((x) => (x === l ? { ...x, qty } : x)));
    this.dirty = true;
  }
  removeLine(l: Line): void {
    this.cart.update((list) => list.filter((x) => x !== l));
    this.dirty = true;
    if (!this.cart().length && this.sheet() === 'cart') this.sheet.set(null);
  }
  changeSize(l: Line, newKey: ProductSizeKey): void {
    this.cart.update((list) => {
      const same = list.find((x) => x !== l && x.product.id === l.product.id && x.sizeKey === newKey);
      if (same) return list.filter((x) => x !== l).map((x) => (x === same ? { ...x, qty: x.qty + l.qty } : x));
      return list.map((x) => (x === l ? { ...x, sizeKey: newKey } : x));
    });
    this.dirty = true;
  }
  async clear(): Promise<void> {
    if (this.cart().length && !(await this.ui.confirm({ title: 'Clear items?', message: 'Remove all items from this quote?', confirmLabel: 'Clear', danger: true }))) return;
    this.cart.set([]);
    this.dirty = true;
    this.sheet.set(null);
  }

  // ------------------------------------------------------------- search
  onSearchEnter(): void {
    const q = this.search().trim().toLowerCase();
    if (!q) return;
    const exact = this.tiles().find((t) => (t.p.barcode ?? '').toLowerCase() === q);
    const list = this.filtered();
    const hit = exact ?? (list.length === 1 ? list[0] : null);
    if (!hit) { if (!list.length) this.ui.toast('No product with that code', 'err'); return; }
    this.search.set('');
    if (hit.multi && !exact) { this.picker.set(hit); return; }
    this.add(hit.p);
  }
  setSearch(v: string): void { this.search.set(v); this.limit.set(PAGE); }
  setGender(g: string): void { this.gender.set(this.gender() === g ? '' : g); this.limit.set(PAGE); }
  setCategory(c: string): void { this.category.set(this.category() === c ? '' : c); this.limit.set(PAGE); }
  setTag(t: string): void { const k = t.toLowerCase(); this.tag.set(this.tag() === k ? '' : k); this.limit.set(PAGE); }
  clearFilters(): void { this.gender.set(''); this.category.set(''); this.tag.set(''); this.search.set(''); this.limit.set(PAGE); }

  async scanItems(): Promise<void> {
    this.scanning.set(true);
    try {
      await this.scan.streamProducts((p) => this.add(p.product, p.sizeKey));
    } finally {
      this.scanning.set(false);
    }
  }

  // ------------------------------------------------------------ customer
  setCustomer(c: PosCustomer): void {
    this.picked.set(c);
    this.customerOpen.set(false);
    this.dirty = true;
  }
  clearCustomer(): void { this.picked.set(null); this.dirty = true; }
  initials(c: PosCustomer): string {
    const n = (c.name || '').trim();
    return n ? n.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') : '#';
  }

  // -------------------------------------------------------------- coupon
  applyCode(): void {
    const c = this.codeInput().trim().toUpperCase();
    if (!c) return;
    this.code.set(c);
    this.codeOpen.set(false);
    this.dirty = true;
  }
  clearCode(): void { this.code.set(''); this.codeInput.set(''); this.codeOpen.set(false); this.dirty = true; }

  // ------------------------------------------------------------- details
  setDelivery(m: DeliveryMethod): void { this.deliveryMethod.set(m); this.dirty = true; }
  setFee(v: unknown): void { const n = Number(v); this.deliveryFee.set(isNaN(n) || n < 0 ? 0 : Math.round(n * 100) / 100); this.dirty = true; }
  setValid(v: string): void { this.validUntil.set(v); this.dirty = true; }
  setNotes(v: string): void { this.notes.set(v); this.dirty = true; }
  isWide(): boolean { return window.matchMedia('(min-width: 768px)').matches; }
  validIn(days: number): void { this.setValid(toDateInput(endOfDay(Date.now() + days * 86400000))); }

  // ---------------------------------------------------------------- save
  /** Save; `send` then opens the quotation to share with the customer. */
  async save(send = false): Promise<void> {
    if (this.saving()) return;
    if (!this.cart().length) { this.ui.toast('Add at least one item', 'info'); return; }
    const until = fromDateInput(this.validUntil());
    if (!until) { this.ui.toast('Choose a valid-until date', 'err'); this.sheet.set('details'); return; }
    const c = this.picked();
    if (!c && !(await this.ui.confirm({
      title: 'No customer?',
      message: 'A quote is easier to follow up with a name and phone number. Save it without a customer?',
      confirmLabel: 'Save anyway', cancelLabel: 'Add customer',
    }))) { this.customerOpen.set(true); return; }

    const q = this.quote();
    const applied = q.applied;
    const promotionDef = applied ? this.promos.all().find((p) => p.id === applied.promotionId) ?? null : null;
    const savings = this.lineSavings();
    const items: OrderItem[] = this.cart().map((l, i) => {
      const s = l.sizeKey ? l.product.sizes?.[l.sizeKey] : null;
      const saved = savings.get(i);
      return {
        productId: l.product.id, sizeKey: l.sizeKey, name: l.product.name, size: s?.size || l.product.size,
        price: this.unit(l), qty: l.qty, discount: saved ? Math.round(saved * 100) / 100 : undefined,
      };
    });
    for (const g of this.gifts()) {
      items.push({ productId: g.productId, sizeKey: g.sizeKey ?? undefined, name: g.name, size: g.size || undefined, price: 0, qty: g.qty, isGift: true });
    }
    const promotion: QuotePromotion | null = applied ? {
      id: applied.promotionId, name: applied.name, code: applied.code, method: applied.method,
      amount: applied.discount, deliveryWaived: applied.deliveryWaived || undefined,
    } : null;
    const body = {
      customer: c ? { name: c.name.trim(), phone: c.phone.trim(), email: c.email.trim(), uid: c.uid || null } : null,
      customerKey: c ? customerKey({ uid: c.uid || null, email: c.email || null, phone: c.phone || null }) : null,
      items, subtotal: q.subtotal, discount: q.discount, promotion, code: this.code() || null,
      promoResult: applied ?? null, promotionDef,
      deliveryMethod: this.deliveryMethod(), deliveryFee: this.fee(), total: q.total,
      validUntil: until, notes: this.notes().trim(),
    };

    this.saving.set(send ? 'send' : 'save');
    try {
      const ex = this.existing();
      let id: string;
      let synced: boolean;
      if (ex) {
        id = ex.id;
        synced = await this.quotes.save(id, body, this.dirty ? 'Edited' : undefined, ex.status);
        this.ui.toast(synced ? `${ex.number} saved` : `${ex.number} saved on this device · will sync`, synced ? 'ok' : 'info');
      } else {
        const draft: QuoteDraft = {
          ...body, status: 'draft',
          sentAt: null, acceptedAt: null, paidAt: null, paymentMethod: null, orderId: null, orderReference: null, stockDone: false,
        };
        const r = await this.quotes.create(draft);
        id = r.id;
        synced = r.synced;
        this.ui.toast(synced ? `Quote ${r.number} saved` : `Quote ${r.number} saved on this device · will sync`, synced ? 'ok' : 'info');
      }
      this.dirty = false;
      await this.router.navigate(['/quotes', id], { replaceUrl: true, queryParams: send ? { send: 1 } : {} });
    } catch (e) {
      console.error(e);
      this.ui.toast('Could not save the quote', 'err');
    } finally {
      this.saving.set(null);
    }
  }

  cancel(): void {
    const ex = this.existing();
    void this.router.navigate(ex ? ['/quotes', ex.id] : ['/quotes']);
  }

  onImgError(ev: Event): void { (ev.target as HTMLImageElement).style.visibility = 'hidden'; }
  shortName(name: string): string { return name.replace(/^inspired\s+by\s+/i, '') || name; }
}
