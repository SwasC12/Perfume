import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MoneyPipe } from '../../shared/money.pipe';
import { RouterLink } from '@angular/router';
import { ShopAdminService } from '../../shop-admin.service';
import { IconComponent } from '../../icon.component';
import { SheetComponent } from '../../shared/sheet.component';
import { CustomerProfile, Order } from '../../models';
import { addressText, initials, orderDate } from '../orders/order-util';
import { LottieComponent } from '../../shared/lottie.component';
import { SelectRowDirective, SelectionModel, plural } from '../../shared/selection';
import { SelectionBarComponent } from '../../shared/selection-bar.component';
import { UiService } from '../../core/ui.service';
import { getAuthInstance } from '../../firebase';

/** The shop Worker. Admin endpoints check the Firebase ID token against ADMIN_UID. */
const SHOP_API = 'https://kauafragrances.co.za/api';
interface UnverifiedUser { uid: string; email: string; name: string; createdAt: number; lastLoginAt: number; }

type CustomerRow = CustomerProfile & { orders: number; spent: number };
type Sort = 'spent' | 'orders' | 'name';

@Component({
  standalone: true,
  imports: [LottieComponent, RouterLink, MoneyPipe, IconComponent, SheetComponent, SelectRowDirective, SelectionBarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="page">
  <header class="page-head compact">
    <div>
      <h1 class="page-title">Customers</h1>
      <p class="page-sub">{{ stats().length }} registered · {{ buyers() }} with orders</p>
    </div>
  </header>

  <!-- Accounts that signed up but never verified their email -->
  @if (unverified().length) {
    <section class="card unverified">
      <div class="unv-head">
        <div>
          <h3 class="section-title">Unverified sign-ups ({{ unverified().length }})</h3>
          <p class="tiny muted">These people created an account but never confirmed their email, so they can't check out.</p>
          <label class="tiny muted unv-pct">Apology discount <input type="number" min="0" max="50" step="5" [value]="apologyPct()" (input)="apologyPct.set(+$any($event.target).value || 0)" aria-label="Apology discount percent" /> % off (0 = no code)</label>
        </div>
        @if (unverified().length > 1) {
          <button type="button" class="btn btn-primary" [disabled]="unvBusy()" (click)="verifyAll()">Verify all + send apology</button>
        }
      </div>
      <div class="list">
        @for (u of unverified(); track u.uid) {
          <div class="list-item">
            <span class="avatar">{{ ini(u.name || u.email) }}</span>
            <div class="li-main">
              <span class="li-title">{{ u.name || 'No name' }}</span>
              <span class="li-sub">{{ u.email }} · signed up {{ date(u.createdAt) }}</span>
            </div>
            <div class="li-end">
              <button type="button" class="btn btn-sm btn-primary" [disabled]="unvBusy()" (click)="verify(u, true)">Verify + apologise</button>
              <button type="button" class="btn btn-sm" [disabled]="unvBusy()" (click)="verify(u, false)">Verify only</button>
            </div>
          </div>
        }
      </div>
    </section>
  } @else if (unvError()) {
    <p class="tiny muted">{{ unvError() }} <button type="button" class="btn btn-sm" (click)="loadUnverified()">Retry</button></p>
  }

  @if (stats().length === 0) {
    <div class="card">
      <div class="empty">
        <kf-lottie class="empty-anim" name="empty" [size]="104" loop />
        <h3>No registered customers yet</h3>
        <p>Customers who create an account on the shop appear here.</p>
      </div>
    </div>
  } @else {
    <div class="toolbar">
      <div class="search">
        <app-icon name="search" [size]="16" />
        <input type="search" placeholder="Search name, email, phone…" aria-label="Search customers"
               [value]="search()" (input)="onSearch($any($event.target).value)" />
      </div>
      <div class="seg" aria-label="Sort">
        <button type="button" [class.on]="sort() === 'spent'" (click)="sort.set('spent')">Top spend</button>
        <button type="button" [class.on]="sort() === 'orders'" (click)="sort.set('orders')">Orders</button>
        <button type="button" [class.on]="sort() === 'name'" (click)="sort.set('name')">Name</button>
      </div>
    </div>

    @if (filtered().length === 0) {
      <div class="list"><div class="list-empty">Nothing matches your search.</div></div>
    } @else {
      <div class="list">
        @for (c of visible(); track c.uid) {
          <button type="button" class="list-item" (click)="selectedUid.set(c.uid)" [kfSelectRow]="sel" [selectId]="c.uid">
            <span class="avatar">{{ ini(c.name || c.email) }}</span>
            <div class="li-main">
              <span class="li-title">{{ c.name || 'No name' }}</span>
              <span class="li-sub">{{ c.email }}@if (c.phone) { · {{ c.phone }}}</span>
            </div>
            <div class="li-end">
              <span class="num">{{ c.spent | money:0 }}</span>
              <span class="tiny muted">{{ c.orders }} order{{ c.orders === 1 ? '' : 's' }}</span>
            </div>
          </button>
        }
      </div>
      @if (filtered().length > limit()) {
        <button class="btn btn-block" (click)="limit.set(limit() + 100)">Show more ({{ filtered().length - limit() }} left)</button>
      }
    }
  }

  <kf-selection-bar [sel]="sel" [allIds]="visibleIds()" noun="customers">
    <button type="button" class="sel-act" (click)="copy('phone')"><app-icon name="copy" [size]="20" /> Copy phone numbers</button>
    <button type="button" class="sel-act" (click)="copy('email')"><app-icon name="copy" [size]="20" /> Copy emails</button>
  </kf-selection-bar>

  @if (selected(); as c) {
    <kf-sheet [title]="c.name || 'Customer'" [subtitle]="c.email" size="wide" (closed)="selectedUid.set(null)">
      <div class="stack-lg">
        <div class="grid-3">
          <div class="card stat"><span class="stat-label">Orders</span><span class="stat-value">{{ c.orders }}</span></div>
          <div class="card stat"><span class="stat-label">Spent</span><span class="stat-value">{{ c.spent | money:0 }}</span></div>
          <div class="card stat"><span class="stat-label">Average order</span><span class="stat-value">{{ (c.orders ? c.spent / c.orders : 0) | money:0 }}</span></div>
        </div>

        <dl class="kv">
          <dt>Email</dt><dd><a [href]="'mailto:' + c.email">{{ c.email }}</a></dd>
          <dt>Phone</dt><dd>@if (c.phone) { <a [href]="'tel:' + c.phone">{{ c.phone }}</a> } @else { — }</dd>
          <dt>Delivery address</dt><dd>{{ addr(c.delivery) || '—' }}</dd>
          <dt>Billing address</dt><dd>{{ addr(c.billing) || '—' }}</dd>
        </dl>

        <div class="stack-sm">
          <h3 class="section-title muted">Orders ({{ selectedOrders().length }})</h3>
          @if (selectedOrders().length === 0) {
            <div class="list"><div class="list-empty">No orders yet.</div></div>
          } @else {
            <div class="list">
              @for (o of selectedOrders(); track o.id) {
                <a class="list-item" [routerLink]="['/orders', o.id]">
                  <div class="li-main">
                    <span class="li-title"><span class="mono">{{ o.reference }}</span> <span class="pill" [attr.data-status]="o.status">{{ o.status }}</span></span>
                    <span class="li-sub">{{ date(o.createdAt) }}</span>
                  </div>
                  <div class="li-end"><span class="num">{{ o.total | money }}</span></div>
                </a>
              }
            </div>
          }
        </div>
      </div>
      <ng-container sheet-actions>
        <button class="btn" (click)="selectedUid.set(null)">Close</button>
      </ng-container>
    </kf-sheet>
  }
</div>
  `,
  styles: [`.unverified{padding:16px;margin-bottom:16px;border-left:4px solid var(--warn,#D98E1F)}.unv-head{display:flex;gap:12px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;margin-bottom:10px}.unv-pct{display:flex;align-items:center;gap:6px;margin-top:8px}.unv-pct input{width:64px;min-height:34px;padding:0 8px}.unverified .li-end{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}`],
})
export class CustomersPage {
  readonly shop = inject(ShopAdminService);

  readonly search = signal('');
  readonly sort = signal<Sort>('spent');
  readonly limit = signal(100);
  readonly selectedUid = signal<string | null>(null);

  readonly ini = initials;
  readonly addr = addressText;
  readonly date = orderDate;

  /** Customers with order stats (cancelled orders don't count). */
  readonly stats = computed<CustomerRow[]>(() => {
    const byUid = new Map<string, { orders: number; spent: number }>();
    for (const o of this.shop.orders()) {
      if (!o.uid || o.status === 'cancelled') continue;
      const e = byUid.get(o.uid) ?? { orders: 0, spent: 0 };
      e.orders += 1; e.spent += o.total; byUid.set(o.uid, e);
    }
    return this.shop.customers().map((c) => ({ ...c, ...(byUid.get(c.uid) ?? { orders: 0, spent: 0 }) }));
  });

  readonly buyers = computed(() => this.stats().filter((c) => c.orders > 0).length);

  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    let list = this.stats();
    if (q) list = list.filter((c) => [c.name, c.email, c.phone].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)));
    const s = this.sort();
    return [...list].sort((a, b) =>
      s === 'name' ? (a.name || a.email || '').localeCompare(b.name || b.email || '')
        : s === 'orders' ? b.orders - a.orders || b.spent - a.spent
          : b.spent - a.spent);
  });
  readonly visible = computed(() => this.filtered().slice(0, this.limit()));

  readonly selected = computed(() => {
    const uid = this.selectedUid();
    return uid ? this.stats().find((c) => c.uid === uid) ?? null : null;
  });
  readonly selectedOrders = computed<Order[]>(() => {
    const uid = this.selectedUid();
    return uid ? this.shop.orders().filter((o) => o.uid === uid) : [];
  });

  // ---------------- Unverified sign-ups (shop Worker, admin token) ----------------
  readonly unverified = signal<UnverifiedUser[]>([]);
  readonly unvBusy = signal(false);
  /** % off on the one-time code in the apology email. */
  readonly apologyPct = signal(15);
  readonly unvError = signal<string | null>(null);

  constructor() {
    void this.loadUnverified();
    // Profiles created at sign-up used to hold only the newsletter choice: fill in
    // missing names / emails from the login records once per visit.
    effect(() => {
      const missing = this.shop.customers().filter((c) => !String(c.name || "").trim() || !String(c.email || "").trim()).map((c) => c.uid);
      if (!missing.length || this.backfilled) return;
      this.backfilled = true;
      untracked(() => void this.adminFetch("/admin/backfill-profiles", { method: "POST", body: JSON.stringify({ uids: missing }) }).catch(() => { this.backfilled = false; }));
    });
  }
  private backfilled = false;

  private async adminFetch(path: string, init?: RequestInit): Promise<any> {
    const user = (await getAuthInstance()).currentUser;
    if (!user) throw new Error('Sign in again');
    const res = await fetch(SHOP_API + path, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await user.getIdToken()) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Request failed (' + res.status + ')');
    return data;
  }

  async loadUnverified(): Promise<void> {
    this.unvError.set(null);
    try {
      const data = await this.adminFetch('/admin/unverified-users');
      this.unverified.set(Array.isArray(data.users) ? data.users : []);
    } catch (e: any) {
      this.unvError.set('Could not check for unverified sign-ups: ' + (e?.message || 'error'));
    }
  }

  async verify(u: UnverifiedUser, notify: boolean): Promise<boolean> {
    this.unvBusy.set(true);
    try {
      const r = await this.adminFetch('/admin/verify-user', { method: 'POST', body: JSON.stringify({ uid: u.uid, notify, discountPercent: notify ? this.apologyPct() : 0 }) });
      this.unverified.update((list) => list.filter((x) => x.uid !== u.uid));
      if (r.error) this.ui.toast(r.error, 'err');
      else this.ui.toast(u.email + (r.emailed ? ' verified, apology sent' + (r.code ? ' with code ' + r.code : '') : ' verified'), 'ok');
      return true;
    } catch (e: any) {
      this.ui.toast('Could not verify ' + u.email + ': ' + (e?.message || 'error'), 'err');
      return false;
    } finally {
      this.unvBusy.set(false);
    }
  }

  async verifyAll(): Promise<void> {
    let done = 0;
    for (const u of [...this.unverified()]) if (await this.verify(u, true)) done++;
    this.ui.toast(plural(done, 'account') + ' verified and emailed', 'ok');
  }

  onSearch(v: string): void { this.search.set(v); this.limit.set(100); }

  // ---------------- Long-press multi-select ----------------
  private readonly ui = inject(UiService);
  readonly sel = new SelectionModel();
  readonly visibleIds = computed(() => this.visible().map((c) => c.uid));

  /** Copy the selected customers' phone numbers / emails, one per line. */
  async copy(field: 'phone' | 'email'): Promise<void> {
    const chosen = this.sel.pick(this.stats(), (c) => c.uid);
    const values = [...new Set(chosen.map((c) => String(c[field] || '').trim()).filter(Boolean))];
    const what = field === 'phone' ? 'phone number' : 'email';
    if (!values.length) { this.ui.toast(`None of these customers have a ${what}`, 'info'); return; }
    if (!(await copyText(values.join('\n')))) { this.ui.toast('Could not copy', 'err'); return; }
    const missing = chosen.filter((c) => !String(c[field] || '').trim()).length;
    this.ui.toast(`Copied ${plural(values.length, what)}${missing > 0 ? ` · ${missing} without` : ''}`, 'ok');
    this.sel.clear();
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older WebViews: fall back to a hidden textarea.
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
