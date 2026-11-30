import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ShopAdminService } from '../../shop-admin.service';
import { PromotionsService } from '../../promotions/promotions.service';
import { IconComponent } from '../../icon.component';
import { PRODUCT_SIZE_LABELS, Product, ProductSizeKey, sizeEffectivePrice, sizeOptions } from '../../models';
import {
  CartLine, CustomerFacts, PriceContext, Promotion, evaluatePromotion, giftKey, priceCart, toRand,
} from '../../promotions/engine';
import { customerDirectory, saToMs } from './promo-util';

interface SimLine { productId: string; sizeKey: string; qty: number }

/**
 * Cart simulator: builds a real cart from the catalogue and prices it with the
 * shared engine — this promotion on its own (evaluatePromotion) and against
 * every other live promotion and code (priceCart, one discount per sale).
 */
@Component({
  selector: 'promo-simulator',
  standalone: true,
  imports: [FormsModule, CurrencyPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; }
    .line { display: grid; grid-template-columns: minmax(0, 1fr) 84px 64px auto; gap: 6px; align-items: center; }
    .line select, .line input { min-width: 0; padding-left: 8px; padding-right: 22px; }
    .line input { padding-right: 6px; }
    .res { border: 1px solid var(--line); border-radius: var(--r); padding: 12px; display: flex; flex-direction: column; gap: 8px; }
    .res.ok { border-color: var(--ok); background: var(--ok-soft); }
    .res.no { background: var(--surface-2); }
    .res h4 { margin: 0; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
    .rl { display: flex; justify-content: space-between; gap: 8px; font-size: 13.5px; }
    .rl .q { color: var(--ok); font-weight: 700; }
    ul { margin: 0; padding-left: 18px; font-size: 13px; }
    .who { display: flex; flex-direction: column; gap: 6px; }
    .results { border: 1px solid var(--line); border-radius: var(--r); max-height: 180px; overflow-y: auto; }
    .results button { display: flex; width: 100%; text-align: left; gap: 8px; padding: 8px 10px; border: 0; border-top: 1px solid var(--line-2); background: none; font: inherit; color: inherit; cursor: pointer; }
    .results button:first-child { border-top: 0; }
    .elig { font-size: 11px; font-weight: 700; color: var(--ok); }
  `],
  template: `
    <div class="stack-sm">
      <span class="field-label">Cart</span>
      @for (l of lines(); track $index; let i = $index) {
        <div class="line">
          <select [ngModel]="l.productId" (ngModelChange)="setProduct(i, $event)" aria-label="Product">
            <option value="">Choose product…</option>
            @for (p of products(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }
          </select>
          <select [ngModel]="l.sizeKey" (ngModelChange)="patch(i, { sizeKey: $event })" aria-label="Size" [disabled]="!l.productId">
            @for (o of sizesOf(l.productId); track o.key) { <option [value]="o.key">{{ o.label }}</option> }
          </select>
          <input type="number" min="1" step="1" inputmode="numeric" aria-label="Quantity" [ngModel]="l.qty" (ngModelChange)="patch(i, { qty: $event })" />
          <button type="button" class="btn btn-ghost btn-icon btn-sm" (click)="removeLine(i)" aria-label="Remove line"><app-icon name="x" [size]="16" /></button>
        </div>
        @if (lineInfo()[i]; as li) {
          <div class="tiny muted" style="margin-top: -4px">{{ li.price | currency:'ZAR':'symbol-narrow':'1.0-2' }} each{{ li.onSale ? ' (sale price)' : '' }}
            @if (li.qualifies) { · <span class="elig">eligible</span> }</div>
        }
      }
      <button type="button" class="btn btn-sm" style="align-self: flex-start" (click)="addLine()"><app-icon name="plus" [size]="14" /> Add item</button>
    </div>

    <div class="field-row">
      <div class="field">
        <span class="field-label">Channel</span>
        <div class="seg block">
          <button type="button" [class.on]="channel() === 'pos'" (click)="channel.set('pos')">Till</button>
          <button type="button" [class.on]="channel() === 'online'" (click)="channel.set('online')">Online</button>
        </div>
      </div>
      @if (channel() === 'online') {
        <div class="field">
          <span class="field-label">Delivery</span>
          <div class="seg block">
            <button type="button" [class.on]="delivery() === 'delivery'" (click)="delivery.set('delivery')">Deliver</button>
            <button type="button" [class.on]="delivery() === 'collection'" (click)="delivery.set('collection')">Collect</button>
          </div>
        </div>
      }
    </div>

    <div class="who">
      <span class="field-label">Customer</span>
      <div class="seg block">
        <button type="button" [class.on]="who() === 'none'" (click)="who.set('none')">Unknown</button>
        <button type="button" [class.on]="who() === 'new'" (click)="who.set('new')">New customer</button>
        <button type="button" [class.on]="who() === 'pick'" (click)="who.set('pick')">Existing</button>
      </div>
      @if (who() === 'pick') {
        @if (picked(); as e) {
          <div class="row between small"><span><strong>{{ e.name }}</strong> <span class="muted">{{ e.sub }}</span></span><button type="button" class="btn btn-ghost btn-sm" (click)="pickedId.set('')">Change</button></div>
          @if (facts(); as f) { <span class="tiny muted">{{ f.paidOrderCount }} paid order{{ f.paidOrderCount === 1 ? '' : 's' }} before@if (f.lastPaidOrderAt) { · last {{ daysAgo(f.lastPaidOrderAt) }} days ago }</span> }
        } @else {
          <div class="search"><app-icon name="search" [size]="16" /><input type="search" placeholder="Name, phone or email…" aria-label="Search customers" [ngModel]="q()" (ngModelChange)="q.set($event)" /></div>
          @if (q().trim()) {
            <div class="results">
              @for (e of hits(); track e.id) { <button type="button" (click)="pickedId.set(e.id); q.set('')"><span class="ellipsis">{{ e.name }}</span><span class="tiny muted ellipsis">{{ e.sub }}</span></button> }
              @empty { <div class="small muted" style="padding: 8px 10px">No customer matches.</div> }
            </div>
          }
        }
      }
    </div>

    <div class="stack">
      <div class="field">
        <label for="sim-code">Code entered</label>
        <input id="sim-code" type="text" autocomplete="off" style="text-transform: uppercase" placeholder="None" [ngModel]="code()" (ngModelChange)="code.set($event)" />
        @if (promo().method === 'coupon' && promo().code && norm(code()) !== promo().code) {
          <button type="button" class="btn btn-ghost btn-sm" style="align-self: flex-start" (click)="code.set(promo().code || '')">Enter {{ promo().code }}</button>
        }
      </div>
      <div class="field">
        <label for="sim-at">Test at (SA time)</label>
        <div class="row" style="gap: 6px">
          <input id="sim-at" type="date" style="flex: 1 1 140px; min-width: 0" [ngModel]="atDate()" (ngModelChange)="atDate.set($event)" aria-label="Date" />
          <input type="time" style="flex: 1 1 100px; min-width: 0" [ngModel]="atTime()" (ngModelChange)="atTime.set($event)" aria-label="Time" />
        </div>
        @if (atDate()) { <button type="button" class="btn btn-ghost btn-sm" style="align-self: flex-start" (click)="atDate.set(''); atTime.set('')">Use now</button> }
      </div>
    </div>

    @if (!cart().length) {
      <p class="small muted">Add items to see what this promotion does to a real cart.</p>
    } @else {
      @let r = single();
      <div class="res" [class.ok]="r.ok" [class.no]="!r.ok">
        <h4>This promotion{{ promo().state !== 'active' ? ' (tested as if active)' : '' }}{{ promo().method === 'coupon' ? ' — as if the code was entered' : '' }}</h4>
        @if (r.ok) {
          <div class="rl"><span>Regular total</span><span class="num">{{ quote().subtotal | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span></div>
          @for (s of r.savings; track s.line) {
            <div class="rl"><span class="ellipsis">{{ cart()[s.line].qty }} × {{ cart()[s.line].name }}</span><span class="num q">−{{ toRand(s.cents) | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span></div>
          }
          @if (r.deliveryWaived) { <div class="rl"><span>Delivery waived</span><span class="num q">−{{ r.deliveryWaived | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span></div> }
          @for (g of r.gifts; track g.productId + (g.sizeKey || '')) { <div class="rl"><span>Free gift: {{ g.qty }} × {{ g.name }}</span><span class="num muted">worth {{ g.value * g.qty | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span></div> }
          <div class="rl bold"><span>Saving</span><span class="num">{{ r.discount + r.deliveryWaived | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span></div>
          <div class="rl bold"><span>Total with this promotion</span><span class="num">{{ ownTotal() | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span></div>
          <span class="tiny muted">Eligible lines: {{ r.qualifying.length ? r.qualifying.map(nameAt).join(', ') : 'none (order-level)' }}</span>
          @if (r.breakdown.length) { <ul>@for (b of r.breakdown; track $index) { <li>{{ b }}</li> }</ul> }
        } @else {
          <div class="small"><strong>Doesn’t apply:</strong> {{ r.reason }}</div>
          @if (r.hint) { <div class="small"><app-icon name="zap" [size]="14" /> {{ r.hint }}</div> }
        }
      </div>

      @let qo = quote();
      <div class="res">
        <h4>At checkout — all live promotions</h4>
        @if (qo.applied; as a) {
          @if (a.promotionId === liveId()) {
            <div class="small text-ok bold">This promotion would be applied.</div>
          } @else {
            <div class="small"><strong>{{ a.name }}</strong> would be applied instead{{ r.ok ? ' — it is worth more (one discount per sale)' : '' }}.</div>
          }
        } @else {
          <div class="small muted">No promotion applies to this cart.</div>
        }
        <div class="rl"><span>Subtotal</span><span class="num">{{ qo.subtotal | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span></div>
        @if (qo.discount) { <div class="rl"><span>Discount</span><span class="num q">−{{ qo.discount | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span></div> }
        @if (channel() === 'online') { <div class="rl"><span>{{ delivery() === 'collection' ? 'Collection' : 'Delivery' }}</span><span class="num">{{ qo.deliveryFee ? (qo.deliveryFee | currency:'ZAR':'symbol-narrow':'1.0-2') : 'Free' }}</span></div> }
        @if (qo.applied?.gifts?.length) { <div class="rl"><span>Free gifts</span><span>{{ giftText(qo.applied!.gifts) }}</span></div> }
        <div class="rl bold"><span>Customer pays</span><span class="num">{{ qo.total | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span></div>
        @for (rc of qo.rejectedCodes; track rc.code) { <div class="tiny text-warn">{{ rc.code }}: {{ rc.reason }}</div> }
        @for (h of qo.hints; track $index) { <div class="tiny muted"><app-icon name="zap" [size]="12" /> {{ h }}</div> }
        @if (feeNote()) { <span class="tiny muted">{{ feeNote() }}</span> }
      </div>
    }
  `,
})
export class CartSimulatorComponent {
  private shop = inject(ShopAdminService);
  private promos = inject(PromotionsService);

  /** The promotion being built (from the form, any state). */
  readonly promo = input.required<Promotion>();

  readonly lines = signal<SimLine[]>([{ productId: '', sizeKey: '', qty: 1 }]);
  readonly channel = signal<'pos' | 'online'>('pos');
  readonly delivery = signal<'delivery' | 'collection'>('delivery');
  readonly who = signal<'none' | 'new' | 'pick'>('none');
  readonly pickedId = signal('');
  readonly q = signal('');
  readonly code = signal('');
  readonly atDate = signal('');
  readonly atTime = signal('');

  readonly toRand = toRand;
  norm(s: string): string { return String(s || '').trim().toUpperCase(); }

  readonly products = computed(() => this.shop.products().filter((p) => sizeOptions(p).length).slice().sort((a, b) => a.name.localeCompare(b.name)));
  private readonly byId = computed(() => new Map(this.shop.products().map((p) => [p.id, p])));

  sizesOf(id: string): { key: string; label: string }[] {
    const p = this.byId().get(id);
    if (!p) return [];
    const real = !!p.sizes && Object.keys(p.sizes).length > 0;
    return sizeOptions(p).map((o) => ({ key: o.key, label: real ? PRODUCT_SIZE_LABELS[o.key] : (o.size.size || 'One size') }));
  }

  setProduct(i: number, id: string): void {
    const first = this.sizesOf(id)[0]?.key || '';
    this.patch(i, { productId: id, sizeKey: first });
  }
  patch(i: number, v: Partial<SimLine>): void { this.lines.update((ls) => ls.map((l, k) => (k === i ? { ...l, ...v } : l))); }
  addLine(): void { this.lines.update((ls) => [...ls, { productId: '', sizeKey: '', qty: 1 }]); }
  removeLine(i: number): void { this.lines.update((ls) => ls.filter((_, k) => k !== i)); }

  /** Engine cart lines (only complete rows). */
  readonly cart = computed<CartLine[]>(() => {
    const out: CartLine[] = [];
    for (const l of this.lines()) {
      const p = this.byId().get(l.productId);
      const qty = Math.floor(Number(l.qty) || 0);
      if (!p || qty < 1) continue;
      const opt = sizeOptions(p).find((o) => o.key === l.sizeKey) || sizeOptions(p)[0];
      if (!opt) continue;
      const real = !!p.sizes?.[opt.key];
      out.push(this.promos.cartLine(p, real ? (opt.key as ProductSizeKey) : null, sizeEffectivePrice(opt.size), qty));
    }
    return out;
  });

  /** Per simulator row: price and whether it qualifies (aligned with lines()). */
  readonly lineInfo = computed(() => {
    const promo = this.promo();
    const res = this.single();
    let k = 0;
    return this.lines().map((l) => {
      const p = this.byId().get(l.productId);
      if (!p || !(Math.floor(Number(l.qty) || 0) >= 1)) return null;
      const idx = k++;
      const line = this.cart()[idx];
      return line ? { price: line.unitPrice, onSale: !!line.onSale, qualifies: res.qualifying.includes(idx) || (res.ok && !promo.targeting && res.discount > 0) } : null;
    });
  });

  nameAt = (i: number): string => this.cart()[i]?.name + (this.cart()[i]?.sizeKey ? ' ' + PRODUCT_SIZE_LABELS[this.cart()[i].sizeKey as ProductSizeKey] : '');

  private readonly directory = computed(() => customerDirectory(this.shop.customers(), this.shop.orders()));
  readonly hits = computed(() => {
    const q = this.q().trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return this.directory().filter((e) => e.name.toLowerCase().includes(q) || (e.email || '').toLowerCase().includes(q)
      || (digits.length >= 3 && String(e.phone || '').replace(/\D/g, '').includes(digits))).slice(0, 8);
  });
  readonly picked = computed(() => this.directory().find((e) => e.id === this.pickedId()) || null);

  readonly facts = computed<CustomerFacts | null>(() => {
    const w = this.who();
    if (w === 'new') return { key: 'sim:new-customer', paidOrderCount: 0, lastPaidOrderAt: null, promoUses: {} };
    if (w === 'pick') {
      const e = this.picked();
      return e ? this.promos.customerFacts({ uid: e.uid, email: e.email, phone: e.phone, name: e.name }) : null;
    }
    return null;
  });

  daysAgo(ms: number): number { return Math.floor((this.now() - ms) / 86400000); }

  readonly now = computed(() => (this.atDate() ? saToMs(this.atDate(), this.atTime() || '12:00') || Date.now() : Date.now()));

  private readonly fee = computed(() => {
    if (this.channel() !== 'online' || this.delivery() !== 'delivery') return 0;
    const s = this.shop.settings();
    const subtotal = this.cart().reduce((t, l) => t + l.unitPrice * l.qty, 0);
    if (s?.freeDeliveryThreshold && subtotal >= s.freeDeliveryThreshold) return 0;
    return Number(s?.deliveryFee) || 0;
  });
  readonly feeNote = computed(() => {
    if (this.channel() !== 'online' || this.delivery() !== 'delivery') return '';
    const s = this.shop.settings();
    if (!s?.deliveryFee) return 'No delivery fee is set in Settings, so free delivery saves nothing here.';
    if (this.fee() === 0) return `Delivery is already free over R${s.freeDeliveryThreshold} (store setting).`;
    return `Delivery fee R${s.deliveryFee} from Settings.`;
  });

  private readonly ctx = computed<PriceContext>(() => {
    const promo = this.promo();
    const stock: Record<string, number | null> = { ...this.promos.giftStock() };
    for (const g of promo.gifts || []) stock[giftKey(g.productId, g.sizeKey)] = this.stockOf(g.productId, g.sizeKey);
    return {
      channel: this.channel(), now: this.now(), customer: this.facts(),
      deliveryFee: this.fee(), deliveryMethod: this.channel() === 'online' ? this.delivery() : null, giftStock: stock,
    };
  });

  private stockOf(productId: string, sizeKey?: string | null): number | null {
    const p: Product | undefined = this.byId().get(productId);
    if (!p) return 0;
    const opt = sizeOptions(p).find((o) => !sizeKey || o.key === sizeKey);
    const inStock = opt ? opt.size.inStock !== false : p.inStock !== false;
    const qty = opt ? opt.size.stockQty : p.stockQty;
    return !inStock ? 0 : qty == null ? null : Number(qty);
  }

  /** The draft as the engine sees it: active, with a stable id. */
  private readonly live = computed<Promotion>(() => {
    const p = this.promo();
    return { ...p, id: p.id || 'draft:new', name: p.name || 'This promotion', state: 'active' };
  });

  readonly liveId = computed(() => this.live().id);
  readonly single = computed(() => evaluatePromotion(this.live(), this.cart(), this.ctx()));

  readonly quote = computed(() => {
    const me = this.live();
    const others = this.promos.all().filter((p) => p.id !== me.id);
    const codes = this.code().trim() ? [this.code().trim()] : [];
    return priceCart([...others, me], this.cart(), this.ctx(), codes);
  });

  /** Total if this promotion were the one applied. */
  readonly ownTotal = computed(() => {
    const r = this.single();
    const fee = Math.max(0, this.fee() - (r.ok ? r.deliveryWaived : 0));
    return Math.max(0, toRand(Math.round(this.quote().subtotal * 100) - r.discountCents + Math.round(fee * 100)));
  });

  giftText(gifts: { qty: number; name: string }[]): string { return gifts.map((g) => `${g.qty} × ${g.name}`).join(', '); }
}
