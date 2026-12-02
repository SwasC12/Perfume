import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { IconComponent } from '../../icon.component';
import { LoaderComponent } from '../../shared/loader.component';
import { LottieComponent } from '../../shared/lottie.component';
import { Quote, QuoteStatus } from '../../models';
import { QuotesService } from './quotes.service';
import { STATUS_LABEL, expiringSoon, expiryText, quoteStatus, shortDate, statusAttr, statusPill, units } from './quote-util';

type Filter = 'all' | 'open' | QuoteStatus;
const FILTERS: Filter[] = ['open', 'all', 'draft', 'sent', 'accepted', 'paid', 'converted', 'expired', 'cancelled'];
const PAGE = 100;

@Component({
  standalone: true,
  imports: [RouterLink, CurrencyPipe, IconComponent, LoaderComponent, LottieComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="page">
  <header class="page-head compact">
    <div>
      <h1 class="page-title">Quotes</h1>
      <p class="page-sub">{{ subtitle() }}</p>
    </div>
    <div class="page-actions">
      <a class="btn btn-primary" routerLink="/quotes/new"><app-icon name="plus" [size]="16" /> New quote</a>
    </div>
  </header>

  <div class="toolbar">
    <div class="search">
      <app-icon name="search" [size]="16" />
      <input type="search" placeholder="Search number, customer, phone, product…" aria-label="Search quotes"
             [value]="search()" (input)="onSearch($any($event.target).value)" />
    </div>
  </div>

  <div class="chips" aria-label="Filter by status">
    @for (f of filters; track f) {
      @if (f === 'open' || f === 'all' || counts()[f]) {
        <button class="chip" [class.on]="filter() === f" (click)="setFilter(f)">
          {{ label(f) }} <span class="n">{{ counts()[f] || 0 }}</span>
        </button>
      }
    }
  </div>

  @if (!svc.loaded()) {
    <kf-loader label="Loading quotes…" />
  } @else if (svc.error() && !svc.quotes().length) {
    <div class="notice danger"><app-icon name="alert" [size]="18" /><span>{{ svc.error() }} Check the Firestore rules for the quotes collection.</span></div>
  } @else if (!filtered().length) {
    <div class="empty">
      <kf-lottie class="empty-anim" name="empty" [size]="104" loop />
      <h3>{{ svc.quotes().length ? 'No quotes here' : 'No quotes yet' }}</h3>
      <p>{{ svc.quotes().length ? 'Nothing matches this search or filter.' : 'Build a quote like a till sale. It becomes an order once the customer pays.' }}</p>
      @if (!svc.quotes().length) { <a class="btn btn-primary" routerLink="/quotes/new"><app-icon name="plus" [size]="16" /> New quote</a> }
      @else { <button class="btn" (click)="reset()">Show all</button> }
    </div>
  } @else {
    <div class="list">
      @for (r of visible(); track r.q.id) {
        <a class="list-item" [routerLink]="['/quotes', r.q.id]">
          <span class="avatar">{{ initials(r.q) }}</span>
          <div class="li-main">
            <span class="li-title">
              <span class="mono">{{ r.q.number }}</span>
              <span [class]="pill(r.status)" [attr.data-status]="attr(r.status)">{{ statusLabel[r.status] }}</span>
            </span>
            <span class="li-sub ellipsis">{{ r.q.customer?.name || r.q.customer?.phone || 'No customer' }} · {{ units(r.q) }} item{{ units(r.q) === 1 ? '' : 's' }}</span>
          </div>
          <div class="li-end">
            <span class="num">{{ r.q.total | currency:'ZAR':'symbol-narrow':'1.0-2' }}</span>
            @if (r.expiry) {
              <span class="tiny" [class.text-danger]="r.status === 'expired'" [class.text-warn]="r.soon" [class.muted]="r.status !== 'expired' && !r.soon">{{ r.expiry }}</span>
            } @else {
              <span class="tiny muted">{{ date(r.q.paidAt || r.q.updatedAt || r.q.createdAt) }}</span>
            }
          </div>
        </a>
      }
    </div>
    @if (filtered().length > limit()) {
      <button class="btn btn-block" (click)="limit.set(limit() + 100)">Show more ({{ filtered().length - limit() }} left)</button>
    }
  }
</div>
  `,
})
export class QuotesPage implements OnInit, OnDestroy {
  readonly svc = inject(QuotesService);

  readonly filters = FILTERS;
  readonly statusLabel = STATUS_LABEL;
  readonly search = signal('');
  readonly filter = signal<Filter>('open');
  readonly limit = signal(PAGE);
  /** Ticks so "expires in" stays right while the screen is open. */
  private readonly now = signal(Date.now());
  private clock: ReturnType<typeof setInterval> | undefined;

  readonly units = units;
  readonly pill = statusPill;
  readonly attr = statusAttr;
  readonly date = shortDate;

  ngOnInit(): void {
    this.svc.start();
    this.clock = setInterval(() => this.now.set(Date.now()), 60000);
  }
  ngOnDestroy(): void { clearInterval(this.clock); }

  private readonly rows = computed(() => {
    const now = this.now();
    return this.svc.quotes().map((q) => ({
      q, status: quoteStatus(q, now), expiry: expiryText(q, now), soon: expiringSoon(q, now),
      hay: [q.number, q.customer?.name, q.customer?.phone, q.customer?.email, q.notes, ...(q.items || []).map((i) => i.name)]
        .filter(Boolean).join(' ').toLowerCase(),
      digits: String(q.customer?.phone || '').replace(/\D/g, ''),
    }));
  });

  readonly counts = computed(() => {
    const c: Record<string, number> = { all: 0, open: 0 };
    for (const r of this.rows()) {
      c['all']++;
      c[r.status] = (c[r.status] || 0) + 1;
      if (isOpen(r.status)) c['open']++;
    }
    return c;
  });

  readonly filtered = computed(() => {
    const f = this.filter();
    const q = this.search().trim().toLowerCase();
    const d = q.replace(/\D/g, '');
    return this.rows().filter((r) =>
      (f === 'all' || (f === 'open' ? isOpen(r.status) : r.status === f)) &&
      (!q || r.hay.includes(q) || (d.length >= 3 && r.digits.includes(d.startsWith('0') ? d.slice(1) : d))));
  });
  readonly visible = computed(() => this.filtered().slice(0, this.limit()));

  readonly subtitle = computed(() => {
    const c = this.counts();
    if (!c['all']) return 'Price it like the till, convert it once paid';
    const open = c['open'] || 0;
    const paid = c['paid'] || 0;
    return `${open} open${paid ? ` · ${paid} paid, to convert` : ''}`;
  });

  label(f: Filter): string { return f === 'all' ? 'All' : f === 'open' ? 'Open' : STATUS_LABEL[f]; }
  setFilter(f: Filter): void { this.filter.set(f); this.limit.set(PAGE); }
  onSearch(v: string): void { this.search.set(v); this.limit.set(PAGE); }
  reset(): void { this.search.set(''); this.filter.set('all'); this.limit.set(PAGE); }

  initials(q: Quote): string {
    const n = (q.customer?.name || '').trim();
    return n ? n.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') : 'Q';
  }
}

/** Still needs something from us: drafts, sent, accepted, and paid-but-not-converted. */
function isOpen(s: QuoteStatus): boolean {
  return s === 'draft' || s === 'sent' || s === 'accepted' || s === 'paid';
}
