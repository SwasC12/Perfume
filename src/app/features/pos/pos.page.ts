import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MoneyPipe, formatMoney } from '../../shared/money.pipe';
import { FormsModule } from '@angular/forms';
import { ShopAdminService } from '../../shop-admin.service';
import { UiService } from '../../core/ui.service';
import { ScanService } from '../../core/scan.service';
import { SheetComponent } from '../../shared/sheet.component';
import { LoaderComponent } from '../../shared/loader.component';
import { IconComponent } from '../../icon.component';
import { isCustomImage, placeholderFor, productImage } from '../../product-image';
import { CustomerDisplayService, DisplayLine } from '../../core/customer-display.service';
import { SoundManager } from '../../sound/sound-manager';
import { PromotionsService } from '../../promotions/promotions.service';
import { CartLine, CartQuote, PromoResult, customerKey, priceCart } from '../../promotions/engine';
import { cleanTags, tagCatalogue } from '../../shared/tag-input.component';
import {
  OrderItem, Product, ProductSize, ProductSizeKey,
  fromPrice, sizeAvailable, sizeEffectivePrice, sizeOptions,
} from '../../models';
import { LOW_STOCK } from '../products/product-util';
import { PosQueueService, PosSale, RecordResult } from './pos-queue.service';
import { CustomerPickerComponent } from './customer-picker.component';
import { PosCustomer, ago, prettyPhone } from './pos-customers';
import { LottieComponent } from '../../shared/lottie.component';

interface PosLine { product: Product; sizeKey?: ProductSizeKey; qty: number; }
type PayMethod = 'cash' | 'card';
type SheetStep = 'cart' | 'pay';

interface SizeOpt { key: ProductSizeKey; size: ProductSize; price: number; avail: boolean; }

interface Tile {
  p: Product;
  img: string;
  from: number;
  multi: boolean;
  opts: SizeOpt[];
  out: boolean;
  /** Tracked units across sizes, or null when not tracked. */
  qty: number | null;
  gender: string;
  category: string;
  /** Lower-case tags. */
  tags: string[];
  hay: string;
}

/** A free gift line from the applied promotion. */
interface GiftLine {
  key: string;
  productId: string;
  sizeKey: ProductSizeKey | null;
  name: string;
  size: string;
  qty: number;
  value: number;
  label: string;
  gender: string;
}

/** A ticket put on hold (stored on this device). */
interface ParkedSale {
  id: string;
  at: number;
  label: string;
  lines: { productId: string; sizeKey?: ProductSizeKey; qty: number }[];
  customer: PosCustomer | null;
  code: string;
  items: number;
  total: number;
}

/** What the success screen shows after a charge. */
interface DoneSale {
  seq: number;
  total: number;
  change: number;
  method: PayMethod;
  items: number;
  gifts: number;
  saved: number;
  promo: string | null;
  customer: string | null;
  reference: string | null;
  queued: boolean;
}

const PAGE = 120;
/** Body class while the till is open: hides the shell's bottom tab bar on phones. */
const BODY_CLASS = 'kf-pos-till';
const GENDERS = ['Men', 'Women'];
const PARK_KEY = 'kf_pos_parked';

function loadParked(): ParkedSale[] {
  try {
    const v = JSON.parse(localStorage.getItem(PARK_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

@Component({
  standalone: true,
  imports: [LottieComponent, FormsModule, MoneyPipe, NgTemplateOutlet, IconComponent, SheetComponent, LoaderComponent, CustomerPickerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  templateUrl: './pos.page.html',
  styleUrl: './pos.page.scss',
})
export class PosPage implements OnInit, OnDestroy {
  readonly shop = inject(ShopAdminService);
  readonly queue = inject(PosQueueService);
  private promos = inject(PromotionsService);
  private ui = inject(UiService);
  private scan = inject(ScanService);
  private display = inject(CustomerDisplayService);

  readonly search = signal('');
  readonly gender = signal('');
  readonly category = signal('');
  /** Tag filter (lower-case). */
  readonly tag = signal('');
  readonly limit = signal(PAGE);
  readonly cart = signal<PosLine[]>([]);
  readonly payment = signal<PayMethod>('cash');
  /** Optional buyer for this sale. */
  readonly picked = signal<PosCustomer | null>(null);
  readonly customerOpen = signal(false);
  /** Coupon code entered for this sale ('' = none) and the input box. */
  readonly code = signal('');
  readonly codeInput = signal('');
  readonly codeOpen = signal(false);
  /** Promotions taken out of this sale (they hit their limit while charging). */
  readonly excluded = signal<string[]>([]);
  readonly limitNotice = signal<string | null>(null);
  /** Cash tendered, typed on the keypad as text (e.g. "200", "150.5"). */
  readonly tendered = signal('');
  readonly sheet = signal<SheetStep | null>(null);
  readonly picker = signal<Tile | null>(null);
  readonly scanning = signal(false);
  readonly charging = signal(false);
  readonly done = signal<DoneSale | null>(null);
  readonly parked = signal<ParkedSale[]>(loadParked());
  readonly parkedOpen = signal(false);
  /** Product last added, for a brief tile flash. */
  readonly flash = signal<string | null>(null);
  /** Ticks so time-windowed promotions (happy hour, weekdays) switch on/off by themselves. */
  private readonly now = signal(Date.now());

  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  private clock: ReturnType<typeof setInterval> | undefined;
  private doneUnregister: (() => void) | null = null;
  private seq = 0;

  /** Last line that was added or changed: the customer display shows its bottle. */
  private focusKey: string | null = null;
  private prevQty = new Map<string, number>();
  /** After a sale, keep "Thank you" on the customer display for a moment. */
  private holdIdleUntil = 0;

  readonly ago = ago;
  readonly pretty = prettyPhone;

  constructor() {
    // Mirror the till on the customer display (another phone/tablet on /display).
    effect(() => {
      const cart = this.cart();
      const q = this.quote();
      const gifts = this.gifts();
      untracked(() => this.mirror(cart, q, gifts));
    });
  }

  ngOnInit(): void {
    document.body.classList.add(BODY_CLASS);
    this.queue.init();
    this.clock = setInterval(() => this.now.set(Date.now()), 30000);
  }
  ngOnDestroy(): void {
    document.body.classList.remove(BODY_CLASS);
    this.doneUnregister?.();
    clearTimeout(this.flashTimer);
    clearInterval(this.clock);
  }

  // ------------------------------------------------------------ catalogue
  /** All sellable products, pre-computed once per catalogue change. */
  private readonly tiles = computed<Tile[]>(() =>
    this.shop.products()
      .filter((p) => p.active !== false)
      .map((p) => {
        const opts: SizeOpt[] = sizeOptions(p).map((o) => ({
          ...o, price: sizeEffectivePrice(o.size), avail: sizeAvailable(o.size),
        }));
        let qty: number | null = null;
        for (const o of opts) if (o.size.stockQty != null) qty = (qty ?? 0) + Number(o.size.stockQty);
        const tags = cleanTags(p.tags);
        return {
          p,
          img: productImage(p),
          from: fromPrice(p),
          multi: opts.length > 1,
          opts,
          out: opts.length ? !opts.some((o) => o.avail) : !p.inStock,
          qty,
          gender: (p.gender || '').trim().toLowerCase(),
          category: (p.category || '').trim(),
          tags: tags.map((t) => t.toLowerCase()),
          hay: [p.name, p.inspiredBy, p.category, ...tags].filter(Boolean).join(' ').toLowerCase(),
        };
      }),
  );

  /** Gender chips that actually have products. */
  readonly genders = computed(() => {
    const have = new Set(this.tiles().map((t) => t.gender));
    return GENDERS.filter((g) => have.has(g.toLowerCase()));
  });

  /** Category chips, most used first. */
  readonly categories = computed(() => {
    const n = new Map<string, number>();
    for (const t of this.tiles()) if (t.category) n.set(t.category, (n.get(t.category) || 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([c]) => c);
  });

  /** Tag chips, most used first (one spelling per tag). */
  readonly tagChips = computed(() => tagCatalogue(this.tiles().map((t) => t.p)).slice(0, 24).map((t) => t.tag));

  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const g = this.gender().toLowerCase();
    const c = this.category();
    const tg = this.tag();
    return this.tiles().filter((t) =>
      (!g || t.gender === g) &&
      (!c || t.category === c) &&
      (!tg || t.tags.includes(tg)) &&
      (!q || t.hay.includes(q) || (t.p.barcode ?? '').toLowerCase() === q));
  });
  readonly shown = computed(() => this.filtered().slice(0, this.limit()));
  readonly filtering = computed(() => !!(this.search().trim() || this.gender() || this.category() || this.tag()));
  readonly anyFilter = computed(() => !!(this.gender() || this.category() || this.tag()));

  /** Units in the cart per product, for the tile badges. */
  readonly inCart = computed(() => {
    const m: Record<string, number> = {};
    for (const l of this.cart()) m[l.product.id] = (m[l.product.id] || 0) + l.qty;
    return m;
  });

  // -------------------------------------------------------------- pricing
  /** What the promotion engine knows about the buyer (only when one is picked). */
  private readonly facts = computed(() => {
    const c = this.picked();
    return c ? this.promos.customerFacts({ uid: c.uid || null, email: c.email || null, phone: c.phone || null, name: c.name || null }) : null;
  });

  private readonly engineLines = computed<CartLine[]>(() =>
    this.cart().map((l) => this.promos.cartLine(l.product, l.sizeKey, this.unit(l), l.qty)));

  /** The shared engine prices the sale: ONE promotion (the best) applies. */
  readonly quote = computed<CartQuote>(() => {
    const ex = new Set(this.excluded());
    const list = this.promos.all().filter((p) => !ex.has(p.id));
    const code = this.code();
    return priceCart(list, this.engineLines(), {
      channel: 'pos', now: this.now(), customer: this.facts(), giftStock: this.promos.giftStock(),
    }, code ? [code] : []);
  });
  readonly applied = computed<PromoResult | null>(() => (this.cart().length ? this.quote().applied : null));
  readonly subtotal = computed(() => this.quote().subtotal);
  readonly discountAmount = computed(() => this.quote().discount);
  readonly total = computed(() => this.quote().total);
  readonly itemCount = computed(() => this.cart().reduce((n, l) => n + l.qty, 0));
  readonly hints = computed(() => (this.cart().length ? this.quote().hints.slice(0, 2) : []));

  /** Saving per cart line index (rand). */
  readonly lineSavings = computed(() => {
    const m = new Map<number, number>();
    for (const s of this.applied()?.savings ?? []) m.set(s.line, (m.get(s.line) || 0) + s.cents / 100);
    return m;
  });

  /** The entered code's problem, if it isn't the one applying. */
  readonly codeError = computed<string | null>(() => {
    const c = this.code();
    if (!c) return null;
    return this.quote().rejectedCodes.find((r) => r.code === c)?.reason ?? null;
  });
  readonly codeApplied = computed(() => !!this.code() && this.applied()?.code?.toUpperCase() === this.code());

  /** Free gifts from the applied promotion, added to the sale automatically. */
  readonly gifts = computed<GiftLine[]>(() => {
    const a = this.applied();
    if (!a?.gifts?.length) return [];
    const products = this.shop.products();
    return a.gifts.map((g, i) => {
      const p = products.find((x) => x.id === g.productId);
      const opt = p ? sizeOptions(p).find((o) => !g.sizeKey || o.key === g.sizeKey) : undefined;
      const sizeKey = (opt?.key ?? (g.sizeKey as ProductSizeKey | null)) || null;
      return {
        key: g.productId + '|' + (sizeKey || '') + '|' + i,
        productId: g.productId, sizeKey,
        name: g.name || p?.name || 'Gift',
        size: opt?.size.size || p?.size || '',
        qty: Math.max(1, Number(g.qty) || 1),
        value: Number(g.value) || 0,
        label: p ? this.bottleLabel(p) : placeholderFor('', '100ml'),
        gender: p?.gender || '',
      };
    });
  });
  readonly giftCount = computed(() => this.gifts().reduce((n, g) => n + g.qty, 0));

  /** "5 orders · last 3d ago" for the picked customer. */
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

  // ---------------------------------------------------------------- cash
  readonly cash = computed<number | null>(() => {
    const t = this.tendered();
    if (!t) return null;
    const n = Number(t);
    return isNaN(n) ? null : n;
  });
  readonly change = computed(() => {
    const c = this.cash();
    return c != null ? Math.max(0, c - this.total()) : 0;
  });
  readonly cashShort = computed(() => {
    const c = this.cash();
    return this.payment() === 'cash' && c != null && c > 0 && c < this.total();
  });
  /** Quick tender buttons: exact, then the next round notes above the total. */
  readonly quickCash = computed(() => {
    const t = this.total();
    if (t <= 0) return [] as number[];
    const out = new Set<number>([Math.round(t * 100) / 100]);
    for (const step of [50, 100, 200, 500]) {
      const v = Math.ceil(t / step) * step;
      if (v > t) out.add(v);
    }
    return [...out].slice(0, 4);
  });
  readonly keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];

  // ---------------------------------------------------------------- cart
  unit(l: PosLine): number {
    const s = l.sizeKey ? l.product.sizes?.[l.sizeKey] : null;
    return s ? sizeEffectivePrice(s) : this.effPrice(l.product);
  }
  private effPrice(p: Product): number {
    return p.salePrice != null && p.salePrice > 0 && p.salePrice < p.price ? p.salePrice : p.price;
  }
  sizesOf(p: Product) { return sizeOptions(p); }
  sizeLabel(l: PosLine): string {
    const s = l.sizeKey ? l.product.sizes?.[l.sizeKey] : null;
    return s?.size || l.product.size || '';
  }
  lineKey(l: PosLine): string { return l.product.id + '|' + (l.sizeKey || ''); }

  stockLabel(t: Tile): { text: string; cls: string } | null {
    if (t.out) return { text: 'Out', cls: 'danger' };
    if (t.qty == null) return null;
    return { text: t.qty + ' left', cls: t.qty <= LOW_STOCK ? 'warn' : '' };
  }
  optStock(o: SizeOpt): string {
    if (!o.avail) return 'Out of stock';
    return o.size.stockQty != null ? o.size.stockQty + ' left' : 'In stock';
  }

  /** Tile tap: a single size adds at once, multi-size opens the size picker. */
  tap(t: Tile): void {
    if (t.multi) { this.picker.set(t); return; }
    this.add(t.p);
  }

  pick(t: Tile, key: ProductSizeKey): void {
    this.add(t.p, key);
    this.picker.set(null);
  }

  add(p: Product, chosen?: ProductSizeKey): void {
    const sizeKey = chosen ?? sizeOptions(p)[0]?.key;
    this.cart.update((list) => {
      const ex = list.find((l) => l.product.id === p.id && l.sizeKey === sizeKey);
      return ex
        ? list.map((l) => (l === ex ? { ...l, qty: l.qty + 1 } : l))
        : [...list, { product: p, sizeKey, qty: 1 }];
    });
    SoundManager.feedback('add');
    this.flash.set(p.id);
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.flash.set(null), 350);
  }

  setQty(l: PosLine, qty: number): void {
    if (qty <= 0) { this.removeLine(l); return; }
    SoundManager.feedback(qty > l.qty ? 'add' : 'remove');
    this.cart.update((list) => list.map((x) => (x === l ? { ...x, qty } : x)));
  }

  removeLine(l: PosLine): void {
    SoundManager.feedback('remove');
    this.cart.update((list) => list.filter((x) => x !== l));
    if (!this.cart().length && this.sheet() === 'cart') this.sheet.set(null);
  }

  changeSize(l: PosLine, newKey: ProductSizeKey): void {
    this.cart.update((list) => {
      const same = list.find((x) => x !== l && x.product.id === l.product.id && x.sizeKey === newKey);
      if (same) return list.filter((x) => x !== l).map((x) => (x === same ? { ...x, qty: x.qty + l.qty } : x));
      return list.map((x) => (x === l ? { ...x, sizeKey: newKey } : x));
    });
  }

  async clear(): Promise<void> {
    if (this.cart().length && !(await this.ui.confirm({ title: 'Clear sale?', message: 'Remove all items from this sale?', confirmLabel: 'Clear', danger: true }))) return;
    this.reset();
  }

  private reset(): void {
    this.cart.set([]);
    this.picked.set(null);
    this.tendered.set('');
    this.code.set('');
    this.codeInput.set('');
    this.codeOpen.set(false);
    this.excluded.set([]);
    this.limitNotice.set(null);
    this.customerOpen.set(false);
    this.sheet.set(null);
    this.payment.set('cash');
  }

  // ---------------------------------------------------- swipe to remove
  private swipe: { key: string; x: number; y: number; dx: number; locked: boolean | null } | null = null;
  readonly swipeKey = signal<string | null>(null);
  readonly swipeDx = signal(0);

  swipeStart(l: PosLine, ev: PointerEvent): void {
    if (ev.pointerType === 'mouse') return;
    this.swipe = { key: this.lineKey(l), x: ev.clientX, y: ev.clientY, dx: 0, locked: null };
  }
  swipeMove(ev: PointerEvent): void {
    const s = this.swipe;
    if (!s) return;
    const dx = ev.clientX - s.x, dy = ev.clientY - s.y;
    if (s.locked == null && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
      s.locked = Math.abs(dx) > Math.abs(dy) * 1.5;
      // Capture only once it's clearly a swipe, so taps on the stepper still click.
      if (s.locked) (ev.currentTarget as Element | null)?.setPointerCapture?.(ev.pointerId);
    }
    if (!s.locked) return;
    s.dx = Math.min(0, dx);
    this.swipeKey.set(s.key);
    this.swipeDx.set(s.dx);
  }
  swipeEnd(l: PosLine): void {
    const s = this.swipe;
    this.swipe = null;
    if (s?.locked && s.dx < -90) this.removeLine(l);
    this.swipeKey.set(null);
    this.swipeDx.set(0);
  }

  // ------------------------------------------------------------- search
  /** Enter in search (or a keyboard-wedge / Bluetooth scanner): add the barcode match / only hit. */
  onSearchEnter(): void {
    const q = this.search().trim().toLowerCase();
    if (!q) return;
    const exact = this.tiles().find((t) => (t.p.barcode ?? '').toLowerCase() === q);
    const list = this.filtered();
    const hit = exact ?? (list.length === 1 ? list[0] : null);
    if (!hit) {
      if (!list.length) { SoundManager.feedback('scanError'); this.ui.toast('No product with that code', 'err'); }
      return;
    }
    this.search.set('');
    if (hit.multi && !exact) { this.picker.set(hit); return; }
    this.add(hit.p);
    SoundManager.feedback('scanSuccess');
  }
  setSearch(v: string): void {
    this.search.set(v);
    this.limit.set(PAGE);
  }
  setGender(g: string): void { this.gender.set(this.gender() === g ? '' : g); this.limit.set(PAGE); }
  setCategory(c: string): void { this.category.set(this.category() === c ? '' : c); this.limit.set(PAGE); }
  setTag(t: string): void { const k = t.toLowerCase(); this.tag.set(this.tag() === k ? '' : k); this.limit.set(PAGE); }
  clearFilters(): void { this.gender.set(''); this.category.set(''); this.tag.set(''); this.search.set(''); this.limit.set(PAGE); }

  private focusSearch(): void {
    const el = document.getElementById('pos-search') as HTMLInputElement | null;
    el?.focus();
    el?.select();
  }

  /**
   * Laptop shortcuts (/ or F2 search, F4 customer, F8 park, F9 charge, Esc)
   * and keyboard-wedge / Bluetooth scanners: they type fast and end with
   * Enter; when no field has focus, collect those keys and add the barcode.
   */
  private wedge = { buf: '', at: 0 };
  onKey(ev: KeyboardEvent): void {
    const t = ev.target as HTMLElement | null;
    const inField = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (ev.ctrlKey || ev.altKey || ev.metaKey || this.scan.session()) return;
    if (this.done()) {
      if (ev.key === 'Enter' || ev.key === 'Escape' || ev.key === 'F9') { ev.preventDefault(); this.newSale(); }
      return;
    }
    const overlay = !!(this.picker() || this.customerOpen() || this.parkedOpen() || this.sheet());
    switch (ev.key) {
      case 'F2':
        ev.preventDefault();
        if (!overlay) this.focusSearch();
        return;
      case 'F4':
        ev.preventDefault();
        if (!this.customerOpen()) this.customerOpen.set(true);
        return;
      case 'F8':
        ev.preventDefault();
        if (!overlay) void this.park();
        return;
      case 'F9':
        ev.preventDefault();
        if (this.sheet() === 'pay') void this.checkout();
        else if (!this.picker() && !this.customerOpen() && !this.parkedOpen()) this.openPay();
        return;
      case 'Escape':
        if (this.picker()) { this.picker.set(null); return; }
        if (this.parkedOpen()) { this.parkedOpen.set(false); return; }
        if (this.customerOpen()) return; // the picker's own field may be in use
        if (this.sheet()) { this.sheet.set(null); return; }
        if (this.search() || this.anyFilter()) { ev.preventDefault(); this.clearFilters(); }
        if (inField) t!.blur();
        return;
    }
    if (inField || overlay) return;
    if (ev.key === '/') { ev.preventDefault(); this.focusSearch(); return; }
    const now = Date.now();
    if (now - this.wedge.at > 80) this.wedge.buf = '';
    this.wedge.at = now;
    if (ev.key === 'Enter') {
      const code = this.wedge.buf.trim().toLowerCase();
      this.wedge.buf = '';
      if (code.length < 4) return;
      ev.preventDefault();
      const hit = this.tiles().find((x) => (x.p.barcode ?? '').toLowerCase() === code);
      if (hit) { this.add(hit.p); SoundManager.feedback('scanSuccess'); }
      else { SoundManager.feedback('scanError'); this.ui.toast('No product with barcode ' + code, 'err'); }
      return;
    }
    if (ev.key.length === 1) this.wedge.buf += ev.key;
  }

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
    const promo = this.applied();
    this.ui.toast(promo ? `${c.name || 'Customer'} added · ${promo.name}` : `${c.name || 'Customer'} added to the sale`, 'ok');
  }
  clearCustomer(): void { this.picked.set(null); }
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
  }
  clearCode(): void { this.code.set(''); this.codeInput.set(''); this.codeOpen.set(false); }

  // ------------------------------------------------------------- parking
  /** Put this ticket on hold (stored on this device) and start a fresh one. */
  async park(silent = false): Promise<void> {
    const lines = this.cart();
    if (!lines.length) return;
    const c = this.picked();
    const at = Date.now();
    const p: ParkedSale = {
      id: at.toString(36) + Math.random().toString(36).slice(2, 6),
      at,
      label: c?.name || (c?.phone ? prettyPhone(c.phone) : 'Sale ' + new Date(at).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })),
      lines: lines.map((l) => ({ productId: l.product.id, sizeKey: l.sizeKey, qty: l.qty })),
      customer: c,
      code: this.code(),
      items: this.itemCount(),
      total: this.total(),
    };
    this.saveParked([p, ...this.parked()]);
    this.reset();
    if (!silent) this.ui.toast(`Parked · ${p.label}`, 'info');
  }

  resume(p: ParkedSale): void {
    if (this.cart().length) void this.park(true);
    const products = new Map(this.shop.products().map((x) => [x.id, x]));
    const lines: PosLine[] = [];
    let missing = 0;
    for (const l of p.lines) {
      const prod = products.get(l.productId);
      if (!prod) { missing++; continue; }
      lines.push({ product: prod, sizeKey: l.sizeKey, qty: l.qty });
    }
    this.saveParked(this.parked().filter((x) => x.id !== p.id));
    this.cart.set(lines);
    this.picked.set(p.customer);
    this.code.set(p.code || '');
    this.parkedOpen.set(false);
    this.ui.toast(missing ? `Resumed · ${missing} item${missing === 1 ? '' : 's'} no longer in the catalogue` : `Resumed · ${p.label}`, missing ? 'err' : 'ok');
  }

  async dropParked(p: ParkedSale): Promise<void> {
    if (!(await this.ui.confirm({ title: 'Delete parked sale?', message: `${p.label} · ${p.items} item${p.items === 1 ? '' : 's'}`, confirmLabel: 'Delete', danger: true }))) return;
    this.saveParked(this.parked().filter((x) => x.id !== p.id));
    if (!this.parked().length) this.parkedOpen.set(false);
  }

  private saveParked(list: ParkedSale[]): void {
    this.parked.set(list);
    try { localStorage.setItem(PARK_KEY, JSON.stringify(list)); } catch { /* storage full */ }
  }

  // ------------------------------------------------------------ payment
  openPay(): void {
    if (!this.cart().length) return;
    this.sheet.set('pay');
  }

  /** Payment → Back: phones return to the cart sheet; tablet/laptop already show the cart. */
  backFromPay(): void {
    this.sheet.set(window.matchMedia('(min-width: 768px)').matches ? null : 'cart');
  }

  setPayment(m: PayMethod): void {
    this.payment.set(m);
    if (m === 'card') this.tendered.set('');
  }

  /** Cash keypad. */
  key(k: string): void {
    const t = this.tendered();
    if (k === 'del') { this.tendered.set(t.slice(0, -1)); return; }
    if (k === '.') { if (!t.includes('.')) this.tendered.set((t || '0') + '.'); return; }
    if (t.includes('.') && t.split('.')[1].length >= 2) return;
    if (t.replace('.', '').length >= 7) return;
    this.tendered.set(t === '0' ? k : t + k);
  }
  quick(v: number): void { this.tendered.set(String(v)); }

  // ----------------------------------------------------------- checkout
  async checkout(): Promise<void> {
    const lines = this.cart();
    if (!lines.length || this.charging()) return;
    if (this.cashShort()) { this.ui.toast('Cash received is less than the total', 'err'); return; }
    const q = this.quote();
    const applied = q.applied;
    const promotion = applied ? this.promos.all().find((p) => p.id === applied.promotionId) ?? null : null;
    const savings = this.lineSavings();
    const items: OrderItem[] = lines.map((l, i) => {
      const s = l.sizeKey ? l.product.sizes?.[l.sizeKey] : null;
      const saved = savings.get(i);
      return {
        productId: l.product.id,
        sizeKey: l.sizeKey,
        name: l.product.name,
        size: s?.size || l.product.size,
        price: this.unit(l),
        qty: l.qty,
        discount: saved ? Math.round(saved * 100) / 100 : undefined,
      };
    });
    const gifts = this.gifts();
    for (const g of gifts) {
      items.push({ productId: g.productId, sizeKey: g.sizeKey ?? undefined, name: g.name, size: g.size || undefined, price: 0, qty: g.qty, isGift: true });
    }
    const c = this.picked();
    const sale: PosSale = {
      items, subtotal: q.subtotal, total: q.total,
      paymentMethod: this.payment(), status: 'fulfilled',
      customer: c ? { name: c.name.trim(), phone: c.phone.trim(), email: c.email.trim(), uid: c.uid || null } : null,
      customerKey: c ? customerKey({ uid: c.uid || null, email: c.email || null, phone: c.phone || null }) : null,
      applied, promotion,
    };
    const change = this.payment() === 'cash' && this.cash() ? this.change() : 0;

    // A sale with a promotion is checked live: if its limit ran out meanwhile, re-price before taking the money.
    if (applied && navigator.onLine) {
      this.charging.set(true);
      let res: RecordResult;
      try {
        res = await this.queue.record(sale, { enforce: true });
      } catch {
        res = { reference: '', queued: true };
      } finally {
        this.charging.set(false);
      }
      if (res.refused) {
        this.excluded.update((x) => [...x, applied.promotionId]);
        if (applied.code && applied.code.toUpperCase() === this.code()) { this.code.set(''); this.codeInput.set(''); }
        this.tendered.set('');
        const nowTotal = this.total();
        const newer = this.applied();
        this.limitNotice.set(`“${applied.name}” can’t be used: ${res.refused} ` +
          (newer ? `“${newer.name}” applies instead. ` : '') +
          `New total ${formatMoney(nowTotal, 2)}. Tell the customer, then tap Complete sale again.`);
        SoundManager.feedback('scanError');
        this.ui.toast(`${applied.name} just reached its limit — re-priced`, 'err');
        this.sheet.set('pay');
        return;
      }
      this.finishSale(sale, lines, gifts, change, res);
      return;
    }

    this.finishSale(sale, lines, gifts, change, null);
    const seq = this.seq;
    // The sale object is complete — the till is already clear for the next
    // customer while it is written. The queue never loses the sale.
    void this.queue.record(sale, { enforce: false }).then((r) => this.recorded(seq, r));
  }

  private finishSale(sale: PosSale, lines: PosLine[], gifts: GiftLine[], change: number, res: RecordResult | null): void {
    const applied = sale.applied;
    // Customer display: "Thank you" + confetti for a few seconds.
    this.holdIdleUntil = Date.now() + 8000;
    this.display.publishNow({
      state: 'paid', lines: [...lines.map((l) => this.displayLine(l)), ...gifts.map((g) => this.giftDisplayLine(g))], focus: null,
      subtotal: sale.subtotal, discount: applied?.discount ?? 0, promoName: applied?.name ?? null,
      total: sale.total, method: sale.paymentMethod, change,
    });
    const seq = ++this.seq;
    this.reset();
    this.showDone({
      seq, total: sale.total, change, method: sale.paymentMethod as PayMethod,
      items: lines.reduce((n, l) => n + l.qty, 0), gifts: gifts.reduce((n, g) => n + g.qty, 0),
      saved: applied?.discount ?? 0, promo: applied?.name ?? null,
      customer: sale.customer?.name || (sale.customer?.phone ? prettyPhone(sale.customer.phone) : null),
      reference: res?.reference || null, queued: res?.queued ?? false,
    });
  }

  private recorded(seq: number, r: RecordResult): void {
    const d = this.done();
    if (d && d.seq === seq) { this.done.set({ ...d, reference: r.reference, queued: r.queued }); return; }
    // Success screen already dismissed: fall back to a toast.
    if (r.queued) this.ui.toast('Saved offline — will sync', 'info');
    else this.ui.toast(`Sale recorded · ${r.reference}`, 'ok');
  }

  private showDone(d: DoneSale): void {
    this.done.set(d);
    SoundManager.feedback('sale'); // cha-ching
    this.doneUnregister?.();
    this.doneUnregister = this.ui.pushOverlay(() => this.newSale(true));
  }

  /** Close the success screen (button, or Android back). */
  newSale(fromBack = false): void {
    this.done.set(null);
    if (!fromBack) this.doneUnregister?.();
    this.doneUnregister = null;
  }

  sync(): void { void this.queue.flush(); }

  // ----------------------------------------------------- customer display
  private bottleLabel(p: Product): string {
    // The display shows a 100ml: use the 100ml photo, else the product photo, else the 100ml placeholder.
    const own100 = p.sizes?.size100?.imageUrl;
    return isCustomImage(own100) ? own100! : isCustomImage(p.imageUrl) ? p.imageUrl! : placeholderFor(p.gender, '100ml');
  }

  private displayLine(l: PosLine, saving?: number): DisplayLine {
    const s = l.sizeKey ? l.product.sizes?.[l.sizeKey] : null;
    return {
      productId: l.product.id, name: l.product.name, size: s?.size || l.product.size || '',
      qty: l.qty, price: this.unit(l), gender: l.product.gender || '', label: this.bottleLabel(l.product),
      saving: saving || undefined,
    };
  }

  private giftDisplayLine(g: GiftLine): DisplayLine {
    return { productId: g.productId, name: g.name, size: g.size, qty: g.qty, price: 0, gender: g.gender, label: g.label, gift: true };
  }

  private mirror(cart: PosLine[], q: CartQuote, gifts: GiftLine[]): void {
    const now = new Map(cart.map((l) => [this.lineKey(l), l.qty]));
    for (const [k, n] of now) if (n > (this.prevQty.get(k) ?? 0)) this.focusKey = k;
    if (this.focusKey && !now.has(this.focusKey)) this.focusKey = cart.length ? this.lineKey(cart[cart.length - 1]) : null;
    this.prevQty = now;
    if (!cart.length && Date.now() < this.holdIdleUntil) return;
    const saving = new Map<number, number>();
    for (const s of q.applied?.savings ?? []) saving.set(s.line, (saving.get(s.line) || 0) + s.cents / 100);
    const lines = [...cart.map((l, i) => this.displayLine(l, saving.get(i))), ...gifts.map((g) => this.giftDisplayLine(g))];
    const focusLine = cart.find((l) => this.lineKey(l) === this.focusKey);
    this.display.publish({
      state: cart.length ? 'cart' : 'idle',
      lines, focus: focusLine ? this.displayLine(focusLine) : null,
      subtotal: q.subtotal, discount: cart.length ? q.discount : 0, promoName: cart.length ? q.applied?.name ?? null : null,
      total: q.total,
    });
  }

  onImgError(ev: Event): void { (ev.target as HTMLImageElement).style.visibility = 'hidden'; }
  /** "Inspired By Armani SI" → "Armani SI" (the full name stays in the aria-label). */
  shortName(name: string): string { return name.replace(/^inspired\s+by\s+/i, '') || name; }
}
