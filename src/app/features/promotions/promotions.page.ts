import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { MoneyPipe } from '../../shared/money.pipe';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ShopAdminService } from '../../shop-admin.service';
import { PromotionsService } from '../../promotions/promotions.service';
import { Promotion, PromoStatus } from '../../promotions/engine';
import { UiService } from '../../core/ui.service';
import { IconComponent } from '../../icon.component';
import { SheetComponent } from '../../shared/sheet.component';
import { LoaderComponent } from '../../shared/loader.component';
import {
  PROMO_TYPES, PromoType, STATUS_LABEL, appliesTo, formFromPromotion, validateForm, channelLabel, datesLabel, promoStatus, rewardSummary, statusClass, typeInfo, typeOf,
} from './promo-util';
import { overallStats } from './promo-analytics';
import { LottieComponent } from '../../shared/lottie.component';
import { SelectRowDirective, SelectionModel, plural, runEach } from '../../shared/selection';
import { SelectionBarComponent } from '../../shared/selection-bar.component';

interface Row {
  p: Promotion;
  status: PromoStatus;
  type: PromoType;
  typeTitle: string;
  icon: string;
  reward: string;
  applies: string;
  channel: string;
  dates: string;
  used: number;
  limit: number | null;
  legacy: boolean;
}

type StatusFilter = 'all' | PromoStatus;
type MethodFilter = '' | 'automatic' | 'coupon' | 'classic';

const STATUS_ORDER: PromoStatus[] = ['active', 'scheduled', 'draft', 'paused', 'depleted', 'expired'];

@Component({
  standalone: true,
  imports: [
    LottieComponent, FormsModule, RouterLink, MoneyPipe, DecimalPipe, IconComponent, SheetComponent, LoaderComponent,
    SelectRowDirective, SelectionBarComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './promotions.page.html',
  styleUrl: './promotions.page.scss',
})
export class PromotionsPage {
  readonly shop = inject(ShopAdminService);
  readonly promos = inject(PromotionsService);
  private ui = inject(UiService);
  private router = inject(Router);

  readonly types = PROMO_TYPES;
  readonly statusLabel = STATUS_LABEL;
  readonly statusClass = statusClass;

  readonly status = signal<StatusFilter>('all');
  readonly type = signal<PromoType | ''>('');
  readonly channel = signal<'' | 'online' | 'pos'>('');
  readonly method = signal<MethodFilter>('');
  readonly query = signal('');
  readonly filtersOpen = signal(false);
  readonly limit = signal(100);

  /** Row whose action sheet is open. */
  readonly acting = signal<Row | null>(null);
  readonly busy = signal(false);

  private readonly names = computed(() => new Map(this.shop.products().map((p) => [p.id, p.name])));
  private readonly nameOf = (id: string) => this.names().get(id);

  readonly rows = computed<Row[]>(() => {
    const now = Date.now();
    return this.promos.all().map((p) => {
      const t = typeOf(p);
      const ti = typeInfo(t)!;
      return {
        p, status: promoStatus(p, now), type: t, typeTitle: ti.title, icon: ti.icon,
        reward: rewardSummary(p, this.nameOf), applies: appliesTo(p, this.nameOf), channel: channelLabel(p), dates: datesLabel(p),
        used: Number(p.usedCount) || 0, limit: p.limits?.totalUses ?? null, legacy: !!p.legacy,
      };
    }).sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || (b.p.priority || 0) - (a.p.priority || 0) || a.p.name.localeCompare(b.p.name));
  });

  /** Rows after every filter except status (status chips show counts of these). */
  private readonly base = computed(() => {
    const q = this.query().trim().toLowerCase();
    const t = this.type(), ch = this.channel(), m = this.method();
    return this.rows().filter((r) => {
      if (t && r.type !== t) return false;
      if (ch && !(r.p.channels || []).includes(ch)) return false;
      if (m === 'classic' && !r.legacy) return false;
      if (m === 'automatic' && r.p.method !== 'automatic') return false;
      if (m === 'coupon' && (r.p.method !== 'coupon' || r.legacy)) return false;
      if (q && !(`${r.p.name} ${r.p.code || ''} ${r.p.description || ''} ${r.reward} ${r.applies}`.toLowerCase().includes(q))) return false;
      return true;
    });
  });

  readonly statusChips = computed(() => {
    const counts = new Map<PromoStatus, number>();
    for (const r of this.base()) counts.set(r.status, (counts.get(r.status) || 0) + 1);
    return STATUS_ORDER.filter((s) => counts.get(s)).map((s) => ({ s, n: counts.get(s)! }));
  });

  readonly filtered = computed(() => {
    const s = this.status();
    return s === 'all' ? this.base() : this.base().filter((r) => r.status === s);
  });
  readonly visible = computed(() => this.filtered().slice(0, this.limit()));
  readonly baseCount = computed(() => this.base().length);
  readonly activeFilters = computed(() => [this.type(), this.channel(), this.method()].filter(Boolean).length);
  readonly liveCount = computed(() => this.rows().filter((r) => r.status === 'active').length);

  /** Last 30 days, from real paid orders only. */
  readonly summary = computed(() => overallStats(this.shop.orders(), Date.now() - 30 * 86400000));

  clearFilters(): void {
    this.type.set(''); this.channel.set(''); this.method.set(''); this.query.set(''); this.status.set('all');
  }

  // ---------------------------------------------------------------- actions

  edit(r: Row): void {
    this.acting.set(null);
    if (r.legacy) void this.router.navigate(['/promotions/classic'], { queryParams: { code: r.p.code } });
    else void this.router.navigate(['/promotions', r.p.id]);
  }

  duplicate(r: Row): void {
    this.acting.set(null);
    void this.router.navigate(['/promotions/new'], { queryParams: { from: r.p.id } });
  }

  redemptions(r: Row): void {
    this.acting.set(null);
    void this.router.navigate(['/promotions', r.p.id, 'redemptions']);
  }

  /** Pause / resume / activate a draft. */
  toggleLabel(r: Row): string {
    if (r.p.state === 'active') return 'Pause';
    return r.p.state === 'draft' ? 'Activate' : 'Resume';
  }

  async toggle(r: Row): Promise<void> {
    if (this.busy()) return;
    const next = r.p.state === 'active' ? 'paused' : 'active';
    if (next === 'active' && !r.legacy) {
      // A draft may be half-built: activate only if it passes the builder's full checks.
      const errs = validateForm(formFromPromotion(r.p), {
        products: this.shop.products(), promotions: this.promos.all(), discounts: this.shop.discounts(), draft: false,
      });
      const first = Object.values(errs)[0];
      if (first) {
        this.ui.toast('Finish it first: ' + first, 'err');
        this.edit(r);
        return;
      }
    }
    this.busy.set(true);
    try {
      await this.promos.setState(r.p, next);
      this.ui.toast(next === 'active' ? `${r.p.name} is on` : `${r.p.name} paused`, 'ok');
      this.acting.set(null);
    } catch {
      this.ui.toast('Could not update — are you online?', 'err');
    } finally {
      this.busy.set(false);
    }
  }

  // ---------------------------------------------------------------- long-press multi-select

  readonly sel = new SelectionModel();
  readonly bulkBusy = signal<string | null>(null);
  readonly visibleIds = computed(() => this.visible().map((r) => r.p.id));
  private readonly selectedRows = computed(() => this.sel.pick(this.rows(), (r) => r.p.id));
  readonly selCounts = computed(() => {
    const list = this.selectedRows();
    return {
      pausable: list.filter((r) => r.p.state === 'active').length,
      resumable: list.filter((r) => r.p.state === 'paused').length,
    };
  });

  private label(r: Row): string { return r.legacy ? String(r.p.code) : r.p.name; }

  async bulkPause(): Promise<void> {
    if (this.bulkBusy()) return;
    const targets = this.selectedRows().filter((r) => r.p.state === 'active');
    if (!targets.length) return;
    if (!(await this.ui.confirm({
      title: `Pause ${plural(targets.length, 'promotion')}?`,
      message: `${plural(targets.length, 'promotion')} stop applying online and at the till until you resume them.`,
      confirmLabel: 'Pause',
    }))) return;
    const res = await runEach(targets, (r) => this.promos.setState(r.p, 'paused'),
      (d, t) => this.bulkBusy.set(`Pausing ${d + 1} of ${t}…`));
    this.bulkBusy.set(null);
    this.finishBulk(res, 'paused');
  }

  /** Resume paused ones only (drafts need finishing in the builder first). */
  async bulkResume(): Promise<void> {
    if (this.bulkBusy()) return;
    const paused = this.selectedRows().filter((r) => r.p.state === 'paused');
    // Same check as resuming one: a promotion must pass the builder's full checks to go live.
    const ctx = { products: this.shop.products(), promotions: this.promos.all(), discounts: this.shop.discounts(), draft: false };
    const targets = paused.filter((r) => r.legacy || !Object.values(validateForm(formFromPromotion(r.p), ctx)).some(Boolean));
    const invalid = paused.length - targets.length;
    if (!targets.length) { this.ui.toast('These need finishing in the editor before they can go live', 'err'); return; }
    if (!(await this.ui.confirm({
      title: `Resume ${plural(targets.length, 'promotion')}?`,
      message: `${plural(targets.length, 'promotion')} go live again straight away.`
        + (invalid ? ` ${plural(invalid, 'other')} need finishing in the editor first and stay paused.` : ''),
      confirmLabel: 'Resume',
    }))) return;
    const res = await runEach(targets, (r) => this.promos.setState(r.p, 'active'),
      (d, t) => this.bulkBusy.set(`Resuming ${d + 1} of ${t}…`));
    this.bulkBusy.set(null);
    this.finishBulk(res, 'resumed');
  }

  async bulkDelete(): Promise<void> {
    if (this.bulkBusy()) return;
    const targets = this.selectedRows();
    if (!targets.length) return;
    const classic = targets.filter((r) => r.legacy).length;
    if (!(await this.ui.confirm({
      title: `Delete ${plural(targets.length, 'promotion')}?`,
      message: `Delete ${plural(targets.length, 'promotion')}${classic ? ` (including ${plural(classic, 'classic code')})` : ''}: ${targets.slice(0, 3).map((r) => this.label(r)).join(', ')}${targets.length > 3 ? '…' : ''}? They stop working everywhere straight away. Past orders keep their discount record.`,
      confirmLabel: `Delete ${targets.length}`,
      danger: true,
    }))) return;
    const res = await runEach(targets, (r) => this.promos.remove(r.p), (d, t) => this.bulkBusy.set(`Deleting ${d + 1} of ${t}…`));
    this.bulkBusy.set(null);
    this.finishBulk(res, 'deleted');
  }

  private finishBulk(r: { ok: number; failed: number }, verb: string): void {
    if (r.failed) this.ui.toast(`${plural(r.ok, 'promotion')} ${verb} · ${r.failed} failed — are you online?`, 'err');
    else this.ui.toast(`${plural(r.ok, 'promotion')} ${verb}`, 'ok');
    this.sel.clear();
  }

  async remove(r: Row): Promise<void> {
    const what = r.legacy ? `classic code ${r.p.code}` : `“${r.p.name}”`;
    const ok = await this.ui.confirm({
      title: 'Delete promotion?',
      message: `Delete ${what}? It stops working everywhere straight away. Past orders keep their discount record.`,
      confirmLabel: 'Delete', danger: true,
    });
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.promos.remove(r.p);
      this.ui.toast('Deleted', 'ok');
      this.acting.set(null);
    } catch {
      this.ui.toast('Delete failed — are you online?', 'err');
    } finally {
      this.busy.set(false);
    }
  }
}
