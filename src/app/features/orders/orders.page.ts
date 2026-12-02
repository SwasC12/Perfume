import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { ShopAdminService } from '../../shop-admin.service';
import { EmailService } from '../../email.service';
import { UiService } from '../../core/ui.service';
import { ScanService } from '../../core/scan.service';
import { IconComponent } from '../../icon.component';
import { Order, OrderStatus } from '../../models';
import { DocKind } from '../../order-docs';
import { ORDER_STATUSES, deliveryLine, itemCount, timeAgo } from './order-util';
import { runDocs } from './doc-actions';
import { applyOrderStatus, canBulkMark } from './order-status';
import { LottieComponent } from '../../shared/lottie.component';
import { SheetComponent } from '../../shared/sheet.component';
import { LoaderComponent } from '../../shared/loader.component';
import { SelectRowDirective, SelectionModel, plural, runEach } from '../../shared/selection';
import { SelectionBarComponent } from '../../shared/selection-bar.component';

type Filter = 'all' | OrderStatus;
type BulkStatus = 'paid' | 'shipped' | 'delivered';

@Component({
  standalone: true,
  imports: [LottieComponent, RouterLink, CurrencyPipe, IconComponent, SheetComponent, LoaderComponent, SelectRowDirective, SelectionBarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="page">
  <header class="page-head compact">
    <div>
      <h1 class="page-title">Orders</h1>
      <p class="page-sub">{{ subtitle() }}</p>
    </div>
    <div class="page-actions">
      @if (shop.orders().length) {
        <button class="btn" [class.btn-soft]="sel.active()" (click)="toggleSelecting()" title="Or long-press an order">
          <app-icon name="check" [size]="16" /> {{ sel.active() ? 'Done' : 'Select' }}
        </button>
        <button class="btn" (click)="exportCsv()"><app-icon name="download" [size]="16" /> <span class="hide-phone">Export </span>CSV</button>
      }
      <button class="btn btn-primary" (click)="scanOrder()"><app-icon name="qr" [size]="16" /> Scan order</button>
    </div>
  </header>

  <div class="toolbar">
    <div class="search">
      <app-icon name="search" [size]="16" />
      <input type="search" placeholder="Search reference, customer, email, phone…" aria-label="Search orders"
             [value]="search()" (input)="onSearch($any($event.target).value)" />
    </div>
  </div>

  <div class="chips" aria-label="Filter by status">
    @for (f of filters; track f) {
      <button class="chip" [class.on]="filter() === f" (click)="setFilter(f)">
        {{ f === 'all' ? 'All' : f }} <span class="n">{{ counts()[f] }}</span>
      </button>
    }
  </div>

  @if (shop.loadingOrders() && shop.orders().length === 0) {
    <div class="list">
      @for (i of [1, 2, 3, 4, 5]; track i) {
        <div class="list-item"><div class="li-main"><div class="skeleton" style="height:14px;width:40%"></div><div class="skeleton" style="height:12px;width:65%"></div></div></div>
      }
    </div>
  } @else if (filtered().length === 0) {
    <div class="card">
      <div class="empty">
        <kf-lottie class="empty-anim" name="empty" [size]="104" loop />
        <h3>No orders</h3>
        <p>{{ search() ? 'Nothing matches your search.' : filter() === 'all' ? 'Orders placed on your shop will appear here in real time.' : 'No ' + filter() + ' orders.' }}</p>
      </div>
    </div>
  } @else {
    <div class="list">
      @for (o of visible(); track o.id) {
        <a class="list-item" [routerLink]="['/orders', o.id]" [kfSelectRow]="sel" [selectId]="o.id">
          <div class="li-main">
            <span class="li-title">
              <span class="mono">{{ o.reference }}</span>
              <span class="pill" [attr.data-status]="o.status">{{ o.status }}</span>
              @if (o.channel === 'pos') { <span class="pill plain">POS</span> }
            </span>
            <span class="li-sub">
              {{ who(o) }} · {{ items(o) }} item{{ items(o) === 1 ? '' : 's' }}@if (o.stage && o.stage !== 'placed' && o.status === 'paid') { · {{ o.stage }}}@if (o.referralRewardApplied) { · free 30 ml gift}@if (o.referralCode) { · ref {{ o.referralCode }}}
            </span>
          </div>
          <div class="li-end">
            <span class="num">{{ o.total | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span>
            <span class="tiny muted">{{ ago(o.createdAt) }}</span>
          </div>
        </a>
      }
    </div>
    @if (filtered().length > limit()) {
      <button class="btn btn-block" (click)="limit.set(limit() + 100)">Show more ({{ filtered().length - limit() }} left)</button>
    }
  }

  <kf-selection-bar [sel]="sel" [allIds]="visibleIds()" [busy]="busy()" noun="orders">
    @if (eligible().paid) {
      <button type="button" class="sel-act" (click)="bulkStatus('paid')"><app-icon name="wallet" [size]="20" /> Mark paid</button>
    }
    @if (eligible().shipped) {
      <button type="button" class="sel-act" (click)="bulkStatus('shipped')"><app-icon name="truck" [size]="20" /> Mark shipped</button>
    }
    @if (eligible().delivered) {
      <button type="button" class="sel-act" (click)="bulkStatus('delivered')"><app-icon name="package" [size]="20" /> Mark delivered</button>
    }
    <button type="button" class="sel-act" (click)="docsOpen.set(true)"><app-icon name="printer" [size]="20" /> Print / share</button>
    <button type="button" class="sel-act danger" (click)="bulkDelete()"><app-icon name="trash" [size]="20" /> Delete</button>
  </kf-selection-bar>
</div>

@if (docsOpen()) {
  <kf-sheet title="Print or share" [subtitle]="selCount() + ' as one A4 PDF'" (closed)="docsOpen.set(false)">
    <div class="stack">
      <div class="seg" aria-label="Document type">
        <button type="button" [class.on]="batchKind() === 'slip'" (click)="batchKind.set('slip')">Packing slips</button>
        <button type="button" [class.on]="batchKind() === 'invoice'" (click)="batchKind.set('invoice')">Invoices</button>
      </div>
      <p class="small muted">Share sends the PDF to WhatsApp or another app. Print opens the print dialog.</p>
    </div>
    <ng-container sheet-actions>
      <button class="btn" [disabled]="!!docBusy()" (click)="batch('share')">
        @if (docBusy() === 'share') { <kf-loader [size]="18" inline /> Preparing… } @else { <app-icon name="share" [size]="16" /> Share }
      </button>
      <button class="btn btn-primary" [disabled]="!!docBusy()" (click)="batch('print')">
        @if (docBusy() === 'print') { <kf-loader [size]="18" inline /> Preparing… } @else { <app-icon name="printer" [size]="16" /> Print }
      </button>
    </ng-container>
  </kf-sheet>
}
  `,
})
export class OrdersPage {
  readonly shop = inject(ShopAdminService);
  private email = inject(EmailService);
  private ui = inject(UiService);
  private scan = inject(ScanService);
  private router = inject(Router);

  readonly filters: Filter[] = ['all', ...ORDER_STATUSES];
  readonly filter = signal<Filter>('all');
  readonly search = signal('');
  readonly limit = signal(100);

  /** Long-press multi-select (also the batch print/share selection). */
  readonly sel = new SelectionModel();
  readonly busy = signal<string | null>(null);
  readonly docsOpen = signal(false);
  readonly batchKind = signal<DocKind>('slip');
  readonly docBusy = signal<'print' | 'share' | null>(null);

  readonly counts = computed(() => {
    const c: Record<string, number> = { all: 0 };
    for (const s of ORDER_STATUSES) c[s] = 0;
    for (const o of this.shop.orders()) { c['all']++; c[o.status] = (c[o.status] || 0) + 1; }
    return c;
  });

  readonly filtered = computed<Order[]>(() => {
    const f = this.filter();
    const q = this.search().trim().toLowerCase();
    let list = f === 'all' ? this.shop.orders() : this.shop.orders().filter((o) => o.status === f);
    if (q) {
      list = list.filter((o) =>
        [o.reference, o.customer?.name, o.customer?.email, o.customer?.phone]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q)),
      );
    }
    return list;
  });

  readonly visible = computed(() => this.filtered().slice(0, this.limit()));
  readonly visibleIds = computed(() => this.visible().map((o) => o.id));

  /** Selected orders, live (deleted ones drop out). */
  readonly selectedOrders = computed(() => this.sel.pick(this.shop.orders(), (o) => o.id));
  readonly selCount = computed(() => plural(this.selectedOrders().length, 'order'));
  /** How many selected orders each bulk status step is valid for. */
  readonly eligible = computed(() => {
    const list = this.selectedOrders();
    return {
      paid: list.filter((o) => canBulkMark(o, 'paid')).length,
      shipped: list.filter((o) => canBulkMark(o, 'shipped')).length,
      delivered: list.filter((o) => canBulkMark(o, 'delivered')).length,
    };
  });

  readonly subtitle = computed(() => {
    const c = this.counts();
    if (!c['all']) return 'No orders yet';
    const bits: string[] = [];
    if (c['paid']) bits.push(`${c['paid']} to pack`);
    if (c['pending']) bits.push(`${c['pending']} awaiting payment`);
    return bits.length ? bits.join(' · ') : 'All caught up';
  });

  readonly items = itemCount;
  readonly ago = timeAgo;
  /** Customer name (POS walk-ins may have none). */
  who(o: Order): string { return (o.customer as Order['customer'] | undefined)?.name || 'Walk-in'; }

  onSearch(v: string): void { this.search.set(v); this.limit.set(100); }
  setFilter(f: Filter): void { this.filter.set(f); this.limit.set(100); }

  toggleSelecting(): void {
    if (this.sel.active()) this.sel.clear();
    else this.sel.start();
  }

  async batch(action: 'print' | 'share'): Promise<void> {
    if (this.docBusy()) return;
    const orders = this.selectedOrders();
    this.docBusy.set(action);
    try {
      const outcome = await runDocs(action, this.batchKind(), orders, this.shop.settings(), (t, k) => this.ui.toast(t, k));
      if (outcome && outcome !== 'cancelled') { this.docsOpen.set(false); this.sel.clear(); }
    } finally {
      this.docBusy.set(null);
    }
  }

  /** Mark paid / shipped / delivered — only orders where that step is valid; same side effects as the order screen. */
  async bulkStatus(status: BulkStatus): Promise<void> {
    if (this.busy()) return;
    const chosen = this.selectedOrders();
    const targets = chosen.filter((o) => canBulkMark(o, status));
    if (!targets.length) { this.ui.toast(`None of these can be marked ${status} yet`, 'info'); return; }
    const skipped = chosen.length - targets.length;
    const ok = await this.ui.confirm({
      title: `Mark ${plural(targets.length, 'order')} ${status}?`,
      message: `${plural(targets.length, 'order')} will be marked ${status} and the customers emailed.`
        + (status === 'paid' ? ' Stock and promotion use are counted, as on the order screen.' : '')
        + (skipped ? ` ${plural(skipped, 'other selected order')} can't be marked ${status} and will be left as they are.` : ''),
      confirmLabel: `Mark ${status}`,
    });
    if (!ok) return;
    const r = await runEach(targets, (o) => applyOrderStatus(this.shop, this.email, o, status),
      (d, t) => this.busy.set(`Updating ${d + 1} of ${t}…`));
    this.busy.set(null);
    this.finish(r, `marked ${status}`, 'order');
  }

  async bulkDelete(): Promise<void> {
    if (this.busy()) return;
    const targets = this.selectedOrders();
    if (!targets.length) return;
    const ok = await this.ui.confirm({
      title: `Delete ${plural(targets.length, 'order')}?`,
      message: `Delete ${plural(targets.length, 'order')} (${targets.slice(0, 3).map((o) => o.reference).join(', ')}${targets.length > 3 ? '…' : ''})? This can't be undone.`,
      confirmLabel: `Delete ${targets.length}`,
      danger: true,
    });
    if (!ok) return;
    const r = await runEach(targets, (o) => this.shop.deleteOrder(o.id), (d, t) => this.busy.set(`Deleting ${d + 1} of ${t}…`));
    this.busy.set(null);
    this.finish(r, 'deleted', 'order');
  }

  private finish(r: { ok: number; failed: number }, verb: string, noun: string): void {
    if (r.failed) this.ui.toast(`${plural(r.ok, noun)} ${verb} · ${r.failed} failed`, 'err');
    else this.ui.toast(`${plural(r.ok, noun)} ${verb}`, 'ok');
    this.sel.clear();
  }

  async scanOrder(): Promise<void> {
    const o = await this.scan.pickOrder();
    if (o) void this.router.navigate(['/orders', o.id]);
  }

  exportCsv(): void {
    const rows = [['Reference', 'Date', 'Status', 'Customer', 'Email', 'Phone', 'Method', 'Delivery', 'Items', 'Total']];
    for (const o of this.shop.orders()) {
      rows.push([
        o.reference,
        new Date(o.createdAt).toISOString().slice(0, 10),
        o.status,
        o.customer?.name ?? '',
        o.customer?.email ?? '',
        o.customer?.phone ?? '',
        o.deliveryMethod ?? '',
        deliveryLine(o),
        (o.items || []).map((i) => `${i.qty}x ${i.name}${i.size ? ' (' + i.size + ')' : ''}`).join('; '),
        String(o.total),
      ]);
    }
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kaua-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    this.ui.toast('Orders exported', 'ok');
  }
}
