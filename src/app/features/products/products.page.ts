import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MoneyPipe, formatMoney } from '../../shared/money.pipe';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ShopAdminService } from '../../shop-admin.service';
import { EmailService } from '../../email.service';
import { UiService } from '../../core/ui.service';
import { ScanService } from '../../core/scan.service';
import { IconComponent } from '../../icon.component';
import { SheetComponent } from '../../shared/sheet.component';
import { TagInputComponent, cleanTags, tagCatalogue } from '../../shared/tag-input.component';
import { LoaderComponent } from '../../shared/loader.component';
import { SelectRowDirective, SelectionModel, plural, runEach } from '../../shared/selection';
import { SelectionBarComponent } from '../../shared/selection-bar.component';
import { STARTER_CATALOGUE } from '../../starter-catalogue';
import { isCustomImage, productImage } from '../../product-image';
import { Product, fromPrice, sizeOptions } from '../../models';
import { LottieComponent } from '../../shared/lottie.component';
import {
  LOW_STOCK, hasRumiDescription, hideBrokenImg, notifyPendingRestock, numOrNull, pendingRestockCount, productInStock, trackedStock,
} from './product-util';

type Filter = 'all' | 'low' | 'out' | 'hidden' | 'waiting' | 'gender' | 'rumi';
type BulkKey = 'size30' | 'size50' | 'size100';

interface Row {
  p: Product;
  img: string;
  from: number;
  multi: boolean;
  sizes: string;
  inStock: boolean;
  qty: number | null;
  low: boolean;
  waiting: number;
  /** Lower-case tags, for the tag filter. */
  tags: string[];
  /** Description still copied from Rumi's oil listings. */
  rumi: boolean;
  hay: string;
}

@Component({
  standalone: true,
  imports: [
    LottieComponent, FormsModule, RouterLink, MoneyPipe, IconComponent, SheetComponent,
    TagInputComponent, LoaderComponent, SelectRowDirective, SelectionBarComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './products.page.html',
  styleUrl: './products.page.scss',
})
export class ProductsPage {
  readonly shop = inject(ShopAdminService);
  private readonly email = inject(EmailService);
  private readonly ui = inject(UiService);
  private readonly scan = inject(ScanService);
  private readonly router = inject(Router);

  readonly search = signal('');
  readonly filter = signal<Filter>('all');
  /** Tag filter (lower-case), '' = any. */
  readonly tag = signal('');
  readonly limit = signal(100);
  readonly toolsOpen = signal(false);
  readonly busy = signal<string | null>(null);
  readonly hideImg = hideBrokenImg;

  /** Precomputed once per products/restock change so filtering is cheap. */
  readonly rows = computed<Row[]>(() => {
    const waitingBy = new Map<string, number>();
    for (const r of this.shop.restockRequests()) {
      if (!r.notified) waitingBy.set(r.productId, (waitingBy.get(r.productId) ?? 0) + 1);
    }
    return this.shop.products().map((p) => {
      const opts = sizeOptions(p);
      const inStock = productInStock(p);
      const qty = trackedStock(p);
      return {
        p,
        img: productImage(p),
        from: fromPrice(p),
        multi: opts.length > 1,
        sizes: opts.map((o) => o.size.size).join(' · ') || '—',
        inStock,
        qty,
        low: inStock && qty != null && qty <= LOW_STOCK,
        waiting: waitingBy.get(p.id) ?? 0,
        tags: cleanTags(p.tags).map((t) => t.toLowerCase()),
        rumi: hasRumiDescription(p),
        hay: [p.name, p.inspiredBy, p.barcode, p.category, p.gender, ...(p.tags || [])].filter(Boolean).join(' ').toLowerCase(),
      };
    });
  });

  readonly counts = computed<Record<Filter, number>>(() => {
    const r = this.rows();
    return {
      all: r.length,
      low: r.filter((x) => x.low).length,
      out: r.filter((x) => !x.inStock).length,
      hidden: r.filter((x) => !x.p.active).length,
      waiting: r.filter((x) => x.waiting > 0).length,
      // The shop sells Men / Women only: anything else needs fixing.
      gender: r.filter((x) => (x.p.gender !== 'Men' && x.p.gender !== 'Women') || /french/i.test(String(x.p.category || ''))).length,
      rumi: r.filter((x) => x.rumi).length,
    };
  });

  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const f = this.filter();
    const tag = this.tag();
    return this.rows().filter((x) => {
      if (tag && !x.tags.includes(tag)) return false;
      if (f === 'low' && !x.low) return false;
      if (f === 'out' && x.inStock) return false;
      if (f === 'hidden' && x.p.active) return false;
      if (f === 'waiting' && !x.waiting) return false;
      if (f === 'rumi' && !x.rumi) return false;
      if (f === 'gender' && !((x.p.gender !== 'Men' && x.p.gender !== 'Women') || /french/i.test(String(x.p.category || '')))) return false;
      return !q || x.hay.includes(q);
    });
  });
  readonly visible = computed(() => this.filtered().slice(0, this.limit()));
  readonly visibleIds = computed(() => this.visible().map((r) => r.p.id));

  // ---------------- Long-press multi-select ----------------
  readonly sel = new SelectionModel();
  readonly bulkBusy = signal<string | null>(null);
  readonly selectedProducts = computed(() => this.sel.pick(this.shop.products(), (p) => p.id));
  readonly selHidden = computed(() => this.selectedProducts().filter((p) => !p.active).length);
  readonly selLive = computed(() => this.selectedProducts().filter((p) => p.active).length);
  readonly tagSheet = signal(false);
  readonly newTags = signal<string[]>([]);
  readonly allTags = computed(() => tagCatalogue(this.shop.products()).map((t) => t.tag));

  async bulkActive(active: boolean): Promise<void> {
    if (this.bulkBusy()) return;
    const targets = this.selectedProducts().filter((p) => p.active !== active);
    if (!targets.length) return;
    const r = await runEach(targets, (p) => this.shop.updateProduct(p.id, { active }),
      (d, t) => this.bulkBusy.set(`${active ? 'Showing' : 'Hiding'} ${d + 1} of ${t}…`));
    this.bulkBusy.set(null);
    this.finishBulk(r, active ? 'now live on the shop' : 'hidden from the shop');
  }

  openTagSheet(): void {
    this.newTags.set([]);
    this.tagSheet.set(true);
  }

  async bulkAddTags(): Promise<void> {
    const add = cleanTags(this.newTags());
    if (!add.length || this.bulkBusy()) return;
    const targets = this.selectedProducts();
    const r = await runEach(targets, (p) => {
      const next = cleanTags([...(p.tags || []), ...add]);
      // Nothing new for this one: skip the write.
      if (next.length === cleanTags(p.tags).length) return;
      return this.shop.updateProduct(p.id, { tags: next });
    }, (d, t) => this.bulkBusy.set(`Tagging ${d + 1} of ${t}…`));
    this.bulkBusy.set(null);
    this.tagSheet.set(false);
    this.finishBulk(r, 'tagged ' + add.join(', '));
  }

  async bulkDelete(): Promise<void> {
    if (this.bulkBusy()) return;
    const targets = this.selectedProducts();
    if (!targets.length) return;
    if (!(await this.ui.confirm({
      title: `Delete ${plural(targets.length, 'product')}?`,
      message: `Delete ${plural(targets.length, 'product')} (${targets.slice(0, 3).map((p) => p.name).join(', ')}${targets.length > 3 ? '…' : ''}) from the catalogue and the shop? This can't be undone. To take them off the shop for now, use Hide instead.`,
      confirmLabel: `Delete ${targets.length}`,
      danger: true,
    }))) return;
    const r = await runEach(targets, (p) => this.shop.deleteProduct(p.id), (d, t) => this.bulkBusy.set(`Deleting ${d + 1} of ${t}…`));
    this.bulkBusy.set(null);
    this.finishBulk(r, 'deleted');
  }

  private finishBulk(r: { ok: number; failed: number }, verb: string): void {
    if (r.failed) this.ui.toast(`${plural(r.ok, 'product')} ${verb} · ${r.failed} failed`, 'err');
    else this.ui.toast(`${plural(r.ok, 'product')} ${verb}`, 'ok');
    this.sel.clear();
  }

  readonly filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'low', label: 'Low stock' },
    { key: 'out', label: 'Out of stock' },
    { key: 'hidden', label: 'Hidden' },
    { key: 'waiting', label: 'Waiting' },
    { key: 'gender', label: 'Needs gender' },
    { key: 'rumi', label: 'Copied from Rumi' },
  ];

  setFilter(f: Filter): void { this.filter.set(f); this.limit.set(100); }
  /** Tag chips (most used first). */
  readonly tagChips = computed(() => tagCatalogue(this.shop.products()).slice(0, 30));
  setTag(t: string): void { const k = t.toLowerCase(); this.tag.set(this.tag() === k ? '' : k); this.limit.set(100); }
  setSearch(q: string): void { this.search.set(q); this.limit.set(100); }

  async scanFind(): Promise<void> {
    const picked = await this.scan.pickProduct();
    if (picked) void this.router.navigate(['/products', picked.product.id]);
  }

  async toggleActive(p: Product, ev?: Event): Promise<void> {
    try {
      await this.shop.updateProduct(p.id, { active: !p.active });
      this.ui.toast(p.active ? 'Hidden from shop' : 'Now live on shop', 'ok');
    } catch {
      if (ev) (ev.target as HTMLInputElement).checked = p.active;
      this.ui.toast('Update failed', 'err');
    }
  }

  async notifyRestock(p: Product): Promise<void> {
    const n = pendingRestockCount(this.shop, p.id);
    if (!n) return;
    if (!(await this.ui.confirm({
      title: 'Back in stock?',
      message: `Mark "${p.name}" in stock and email the ${n} ${n === 1 ? 'person' : 'people'} waiting?`,
      confirmLabel: 'Notify',
    }))) return;
    this.busy.set('notify-' + p.id);
    try {
      if (!p.inStock) await this.shop.updateProduct(p.id, { inStock: true });
      const sent = await notifyPendingRestock(this.shop, this.email, p.id, p.name);
      this.ui.toast(`Marked in stock · notified ${sent}`, 'ok');
    } catch { this.ui.toast('Notify failed', 'err'); }
    finally { this.busy.set(null); }
  }

  // ---------------- Tools: bulk price per size ----------------
  readonly bulkRows: { key: BulkKey; label: string }[] = [
    { key: 'size30', label: '30 ml' },
    { key: 'size50', label: '50 ml' },
    { key: 'size100', label: '100 ml' },
  ];
  readonly bulkPrice = signal<Record<BulkKey, number | null>>(this.loadBulkPrices());

  private loadBulkPrices(): Record<BulkKey, number | null> {
    try {
      const raw = localStorage.getItem('kf.bulkPrices');
      if (raw) {
        const p = JSON.parse(raw) as Record<string, number | null>;
        return { size30: p['size30'] ?? null, size50: p['size50'] ?? null, size100: p['size100'] ?? null };
      }
    } catch { /* ignore */ }
    return { size30: null, size50: null, size100: null };
  }

  setBulkPrice(key: BulkKey, value: unknown): void {
    const n = numOrNull(value);
    this.bulkPrice.update((p) => {
      const next = { ...p, [key]: n };
      try { localStorage.setItem('kf.bulkPrices', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }

  async applyBulkPrice(key: BulkKey, label: string): Promise<void> {
    const price = Number(this.bulkPrice()[key]);
    if (!(price > 0)) { this.ui.toast('Enter a price first', 'err'); return; }
    if (!(await this.ui.confirm({
      title: `Set every ${label} price?`,
      message: `Every product with a ${label} size will cost ${formatMoney(price)}. Individual and sale prices stay editable.`,
      confirmLabel: 'Apply',
    }))) return;
    this.busy.set(key);
    try {
      const n = await this.shop.setAllSizePrices(key, price);
      this.ui.toast(n ? n + ' product' + (n === 1 ? '' : 's') + ' updated' : 'No products have that size', n ? 'ok' : 'info');
    } catch {
      this.ui.toast('Could not update prices', 'err');
    } finally {
      this.busy.set(null);
    }
  }

  // ---------------- Tools: bulk cost ----------------
  bulkCostValue: number | null = null;
  bulkCostOnlyMissing = true;

  async applyBulkCost(): Promise<void> {
    const cost = numOrNull(this.bulkCostValue);
    if (cost == null || cost < 0) { this.ui.toast('Enter a cost', 'err'); return; }
    const targets = this.shop.products().filter((p) => (this.bulkCostOnlyMissing ? p.cost == null : true));
    if (!targets.length) { this.ui.toast('Nothing to update', 'info'); return; }
    this.busy.set('cost');
    let done = 0;
    try {
      for (const p of targets) {
        try { await this.shop.updateProduct(p.id, { cost }); done++; } catch { /* skip */ }
      }
      this.bulkCostValue = null;
      this.ui.toast(`Set cost on ${done} product${done === 1 ? '' : 's'}`, 'ok');
    } finally { this.busy.set(null); }
  }

  // ---------------- Tools: starter catalogue ----------------
  readonly starterCount = STARTER_CATALOGUE.length;

  async importStarter(): Promise<void> {
    if (!(await this.ui.confirm({
      title: 'Import starter fragrances',
      confirmLabel: 'Import',
      message: `Import ${STARTER_CATALOGUE.length} starter fragrances (15 men + 15 ladies) into your shop? Products with the same name are skipped. Prices are Rumi's — adjust them after importing.`,
    }))) return;
    this.busy.set('starter');
    const existing = new Set(this.shop.products().map((p) => p.name.trim().toLowerCase()));
    let added = 0;
    try {
      for (const s of STARTER_CATALOGUE) {
        if (existing.has(s.name.trim().toLowerCase())) continue;
        try {
          await this.shop.addProduct({
            name: s.name, price: s.price, salePrice: null, stockQty: null,
            inStock: true, active: true, featured: false,
            gender: s.gender, inspiredBy: s.inspiredBy,
          });
          added++;
        } catch { /* skip failures */ }
      }
    } finally { this.busy.set(null); }
    this.ui.toast(added ? `Imported ${added} fragrances` : 'All already imported', added ? 'ok' : 'info');
  }

  // ---------------- Tools: clear old Rumi image links ----------------
  readonly rumiImageCount = computed(
    () => this.shop.products().filter((p) => p.imageUrl && !isCustomImage(p.imageUrl)).length,
  );

  async cleanRumiImages(): Promise<void> {
    const n = this.rumiImageCount();
    if (!n) return;
    if (!(await this.ui.confirm({
      title: 'Use placeholders?',
      message: `Remove the old Rumi image links from ${n} product${n === 1 ? '' : 's'}? They'll show the branded placeholder until you add your own photo.`,
      confirmLabel: 'Remove links',
    }))) return;
    this.busy.set('clean');
    let done = 0;
    try {
      for (const p of this.shop.products()) {
        if (p.imageUrl && !isCustomImage(p.imageUrl)) {
          try { await this.shop.updateProduct(p.id, { imageUrl: '' }); done++; } catch { /* skip */ }
        }
      }
      this.ui.toast(`Cleared ${done} image link${done === 1 ? '' : 's'}`, 'ok');
    } finally {
      this.busy.set(null);
    }
  }
}
