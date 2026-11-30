import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ShopAdminService } from '../../shop-admin.service';
import { PromotionsService } from '../../promotions/promotions.service';
import { IconComponent } from '../../icon.component';
import { LoaderComponent } from '../../shared/loader.component';
import { Order } from '../../models';
import { orderDateTime } from '../orders/order-util';
import { PromoRedemptionsService, RedemptionDoc, orderPromos, statsFor } from './promo-analytics';
import { STATUS_LABEL, promoStatus, rewardSummary, statusClass } from './promo-util';
import { LottieComponent } from '../../shared/lottie.component';

@Component({
  standalone: true,
  imports: [LottieComponent, RouterLink, CurrencyPipe, IconComponent, LoaderComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .stats { display: grid; gap: 10px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    @media (min-width: 768px) { .stats { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    .bar-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; font-size: 14px; }
    .bar-row .bar { grid-column: 1 / -1; }
  `],
  template: `
<div class="page">
  <header class="page-head compact">
    <div>
      <a class="back" routerLink="/promotions"><app-icon name="chevron-left" [size]="16" /> Promotions</a>
      <h1 class="page-title row nowrap"><span class="ellipsis">{{ title() }}</span>
        @if (promo(); as p) { <span [class]="'pill ' + statusClass(status()!)">{{ statusLabel[status()!] }}</span> }</h1>
      <p class="page-sub">{{ promo() ? reward() : 'This promotion no longer exists — showing past orders only.' }}</p>
    </div>
    <div class="page-actions">
      @if (promo(); as p) {
        <a class="btn" [routerLink]="p.legacy ? ['/promotions/classic'] : ['/promotions', p.id]" [queryParams]="p.legacy ? { code: p.code } : {}"><app-icon name="edit" [size]="16" /> Edit</a>
      }
    </div>
  </header>

  <p class="small muted">Orders where this {{ isClassic() ? 'code' : 'promotion' }} was applied, counted once paid. {{ isClassic() ? 'Classic codes are matched by the code on the order.' : 'Matched by the promotion recorded on the order.' }}</p>

  @if (shop.loadingOrders() && !shop.orders().length) {
    <kf-loader label="Loading orders…" />
  } @else if (!s().orderCount) {
    <div class="card"><div class="empty">
      <kf-lottie class="empty-anim" name="empty" [size]="104" loop />
      <h3>No redemptions yet</h3>
      <p>No paid order has used it so far.@if (s().pendingCount) { {{ s().pendingCount }} order{{ s().pendingCount === 1 ? ' is' : 's are' }} awaiting payment. }</p>
    </div></div>
  } @else {
    <div class="stats">
      <div class="card stat"><span class="stat-label">Orders</span><span class="stat-value">{{ s().orderCount }}</span><span class="stat-note">{{ range() }}</span></div>
      <div class="card stat"><span class="stat-label">Discount given</span><span class="stat-value">{{ s().discount | currency:'ZAR':'symbol-narrow':'1.0-0' }}</span>
        @if (s().deliveryWaived) { <span class="stat-note">+ {{ s().deliveryWaived | currency:'ZAR':'symbol-narrow':'1.0-0' }} delivery waived</span> }</div>
      <div class="card stat"><span class="stat-label">Sales on those orders</span><span class="stat-value">{{ s().sales | currency:'ZAR':'symbol-narrow':'1.0-0' }}</span><span class="stat-note">what customers paid</span></div>
      <div class="card stat"><span class="stat-label">Average order</span><span class="stat-value">{{ s().aov | currency:'ZAR':'symbol-narrow':'1.0-0' }}</span><span class="stat-note">{{ s().units }} bottle{{ s().units === 1 ? '' : 's' }}@if (s().giftUnits) { · {{ s().giftUnits }} gift item{{ s().giftUnits === 1 ? '' : 's' }} }</span></div>
    </div>
    @if (s().pendingCount || s().cancelledCount) {
      <p class="tiny muted">Not counted: {{ s().pendingCount }} awaiting payment, {{ s().cancelledCount }} cancelled.</p>
    }

    <div class="split even">
      <section class="card">
        <div class="card-head"><h2>Top products in these orders</h2></div>
        <div class="card-body stack-sm">
          @for (t of s().topProducts; track t.key) {
            <div class="bar-row">
              <span class="ellipsis">{{ t.name }} <span class="muted small">{{ t.size }}</span></span>
              <span class="num small">{{ t.qty }} · {{ t.sales | currency:'ZAR':'symbol-narrow':'1.0-0' }}</span>
              <div class="bar"><i [style.width.%]="100 * t.qty / s().topProducts[0].qty"></i></div>
            </div>
          } @empty { <p class="small muted">No products recorded on these orders.</p> }
          <span class="tiny muted">Units and sales after per-line savings, gifts excluded.</span>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><h2>By channel</h2></div>
        <div class="card-body stack-sm">
          @for (c of s().byChannel; track c.channel) {
            <div class="bar-row">
              <span>{{ c.channel === 'pos' ? 'Till (POS)' : 'Online' }}</span>
              <span class="num small">{{ c.orders }} order{{ c.orders === 1 ? '' : 's' }} · {{ c.sales | currency:'ZAR':'symbol-narrow':'1.0-0' }} · −{{ c.discount | currency:'ZAR':'symbol-narrow':'1.0-0' }}</span>
              <div class="bar"><i [style.width.%]="100 * c.orders / s().orderCount"></i></div>
            </div>
          }
        </div>
      </section>
    </div>

    <section class="card">
      <div class="card-head"><h2>Orders</h2><span class="small muted">{{ s().orderCount }}</span></div>
      <div class="list">
        @for (o of shownOrders(); track o.id) {
          <a class="list-item" [routerLink]="['/orders', o.id]">
            <div class="li-main">
              <span class="li-title"><span class="mono">{{ o.reference }}</span> <span class="pill" [attr.data-status]="o.status">{{ o.status }}</span></span>
              <span class="li-sub ellipsis">{{ o.customer.name || 'Walk-in' }} · {{ o.channel === 'pos' ? 'Till' : 'Online' }} · {{ dateTime(o.createdAt) }}</span>
            </div>
            <div class="li-end"><span class="num">{{ o.total | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span><span class="tiny text-ok">−{{ saving(o) | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span></div>
          </a>
        }
      </div>
      @if (s().orders.length > shownOrders().length) {
        <div class="card-foot"><button class="btn btn-block" (click)="limit.set(limit() + 50)">Show more</button></div>
      }
    </section>
  }

  <section class="card">
    <div class="card-head"><h2>Redemption records</h2></div>
    <div class="card-body small">
      @if (records() === null && !recordError()) {
        <kf-loader [size]="20" inline label="Loading…" />
      } @else if (recordError()) {
        <span class="text-danger">{{ recordError() }}</span>
      } @else if (!records()!.length) {
        <span class="muted">No redemption records{{ isClassic() ? ' — classic-code orders placed before the new engine have none; the orders above still count.' : ' yet.' }}</span>
      } @else {
        <p>{{ records()!.length }} recorded redemption{{ records()!.length === 1 ? '' : 's' }} (these drive the usage limits) · {{ recordedAmount() | currency:'ZAR':'symbol-narrow':'1.0-2' }} off in total.</p>
        @if (overLimit()) { <p class="text-warn">{{ overLimit() }} were made offline at the till and went over a limit when they synced.</p> }
      }
    </div>
  </section>
</div>
  `,
})
export class PromotionRedemptionsPage {
  readonly id = input<string>();

  readonly shop = inject(ShopAdminService);
  private promos = inject(PromotionsService);
  private redemptions = inject(PromoRedemptionsService);

  readonly statusLabel = STATUS_LABEL;
  readonly statusClass = statusClass;
  readonly dateTime = orderDateTime;
  readonly limit = signal(50);

  readonly promo = computed(() => this.promos.all().find((p) => p.id === this.id()) || null);
  readonly isClassic = computed(() => (this.id() || '').startsWith('legacy:'));
  readonly status = computed(() => (this.promo() ? promoStatus(this.promo()!) : null));
  private readonly names = computed(() => new Map(this.shop.products().map((p) => [p.id, p.name])));
  readonly reward = computed(() => (this.promo() ? rewardSummary(this.promo()!, (id) => this.names().get(id)) : ''));
  readonly title = computed(() => {
    const p = this.promo();
    if (p) return p.legacy ? 'Code ' + p.code : p.name;
    const id = this.id() || '';
    return id.startsWith('legacy:') ? 'Code ' + id.slice(7) : 'Redemptions';
  });

  readonly s = computed(() => statsFor(this.id() || '', this.shop.orders()));
  readonly shownOrders = computed(() => this.s().orders.slice(0, this.limit()));
  readonly range = computed(() => {
    const s = this.s();
    if (!s.firstAt || !s.lastAt) return '';
    const d = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    return s.firstAt === s.lastAt ? d(s.firstAt) : `${d(s.firstAt)} – ${d(s.lastAt)}`;
  });

  saving(o: Order): number {
    return orderPromos(o).find((p) => p.id === this.id())?.amount || 0;
  }

  readonly records = signal<RedemptionDoc[] | null>(null);
  readonly recordError = signal<string | null>(null);
  readonly recordedAmount = computed(() => (this.records() || []).reduce((t, r) => t + (Number(r.amount) || 0), 0));
  readonly overLimit = computed(() => (this.records() || []).filter((r) => r.overLimit).length);

  constructor() {
    effect(() => {
      const id = this.id();
      if (!id) return;
      this.records.set(null);
      this.recordError.set(null);
      this.redemptions.forPromotion(id)
        .then((r) => { if (this.id() === id) this.records.set(r); })
        .catch(() => { if (this.id() === id) this.recordError.set('Could not load redemption records — are you online?'); });
    });
  }
}
