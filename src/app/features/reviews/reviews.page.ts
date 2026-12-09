import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ShopAdminService } from '../../shop-admin.service';
import { UiService } from '../../core/ui.service';
import { IconComponent } from '../../icon.component';
import { Review } from '../../models';
import { LottieComponent } from '../../shared/lottie.component';
import { SelectRowDirective, SelectionModel, plural, runEach } from '../../shared/selection';
import { SelectionBarComponent } from '../../shared/selection-bar.component';

@Component({
  standalone: true,
  imports: [LottieComponent, IconComponent, DatePipe, RouterLink, SelectRowDirective, SelectionBarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page narrow">
      <header class="page-head compact">
        <div>
          <h1 class="page-title">Reviews</h1>
          <p class="page-sub">Approved reviews show on the shop and count toward the star rating.</p>
        </div>
      </header>

      <div class="seg">
        <button type="button" [class.on]="view() === 'pending'" (click)="setView('pending')">
          Pending @if (pending().length) { <span class="badge alert">{{ pending().length }}</span> }
        </button>
        <button type="button" [class.on]="view() === 'approved'" (click)="setView('approved')">
          Approved <span class="badge">{{ approved().length }}</span>
        </button>
      </div>

      @if (!list().length) {
        <div class="empty">
          <kf-lottie class="empty-anim" name="empty" [size]="104" loop />
          <h3>{{ view() === 'pending' ? 'No reviews waiting' : 'No approved reviews yet' }}</h3>
          <p>{{ view() === 'pending' ? 'New reviews from shoppers land here first.' : 'Approve pending reviews to show them on the shop.' }}</p>
        </div>
      } @else {
        <div class="list">
          @for (r of visible(); track r.id) {
            <div class="list-item rv" [kfSelectRow]="sel" [selectId]="r.id">
              <div class="li-main">
                <span class="stars" [attr.aria-label]="r.rating + ' out of 5 stars'">
                  @for (n of stars; track n) { <app-icon name="star" [size]="14" [filled]="n <= r.rating" [class.on]="n <= r.rating" /> }
                </span>
                <span class="li-title">{{ r.name }}</span>
                <span class="li-sub">
                  <a [routerLink]="['/products', r.productId]">{{ productName(r.productId) }}</a> · {{ r.createdAt | date:'d MMM y' }}
                </span>
                @if (r.text) { <p class="rv-text">{{ r.text }}</p> }
              </div>
              <div class="rv-actions">
                @if (!r.approved) {
                  <button type="button" class="btn btn-sm btn-ok" (click)="approve(r)" [disabled]="busy() === r.id">
                    <app-icon name="check" [size]="14" /> Approve
                  </button>
                }
                <button type="button" class="btn btn-sm btn-ghost btn-icon" (click)="remove(r)" [disabled]="busy() === r.id" aria-label="Delete review">
                  <app-icon name="trash" [size]="16" />
                </button>
              </div>
            </div>
          }
        </div>
        @if (list().length > visible().length) {
          <button type="button" class="btn btn-block" (click)="limit.set(limit() + 100)">Show more ({{ list().length - visible().length }} left)</button>
        }
      }

      <kf-selection-bar [sel]="sel" [allIds]="visibleIds()" [busy]="bulkBusy()" noun="reviews">
        @if (selPending()) {
          <button type="button" class="sel-act" (click)="bulkApprove()"><app-icon name="check" [size]="20" /> Approve</button>
        }
        <button type="button" class="sel-act danger" (click)="bulkDelete()"><app-icon name="trash" [size]="20" /> Delete</button>
      </kf-selection-bar>
    </div>
  `,
  styles: [`
    .rv { align-items: flex-start; }
    .rv .li-sub a { color: inherit; text-decoration: underline; text-decoration-color: var(--line); }
    .stars { display: flex; gap: 2px; color: var(--line); }
    .stars .on { color: #F59E0B; }
    .rv-text { font-size: 14px; color: var(--ink-2); margin-top: 4px; white-space: pre-line; overflow-wrap: anywhere; }
    .rv-actions { display: flex; gap: 6px; align-items: center; flex: none; }
    .seg .badge { margin-left: 6px; }
  `],
})
export class ReviewsPage {
  private readonly shop = inject(ShopAdminService);
  private readonly ui = inject(UiService);

  readonly view = signal<'pending' | 'approved'>('pending');
  readonly busy = signal<string | null>(null);
  readonly limit = signal(100);
  readonly stars = [1, 2, 3, 4, 5];

  readonly pending = computed(() => this.shop.reviews().filter((r) => !r.approved));
  readonly approved = computed(() => this.shop.reviews().filter((r) => r.approved));
  readonly list = computed(() => (this.view() === 'pending' ? this.pending() : this.approved()));
  readonly visible = computed(() => this.list().slice(0, this.limit()));
  private readonly names = computed(() => new Map(this.shop.products().map((p) => [p.id, p.name])));

  productName(id: string): string { return this.names().get(id) ?? 'Unknown product'; }

  setView(v: 'pending' | 'approved'): void { this.view.set(v); this.limit.set(100); this.sel.clear(); }

  // ---------------- Long-press multi-select ----------------
  readonly sel = new SelectionModel();
  readonly bulkBusy = signal<string | null>(null);
  readonly visibleIds = computed(() => this.visible().map((r) => r.id));
  private readonly selectedReviews = computed(() => this.sel.pick(this.shop.reviews(), (r) => r.id));
  readonly selPending = computed(() => this.selectedReviews().filter((r) => !r.approved).length);

  async bulkApprove(): Promise<void> {
    if (this.bulkBusy()) return;
    const targets = this.selectedReviews().filter((r) => !r.approved);
    if (!targets.length) return;
    const res = await runEach(targets, (r) => this.shop.approveReview(r), (d, t) => this.bulkBusy.set(`Approving ${d + 1} of ${t}…`));
    this.bulkBusy.set(null);
    this.finishBulk(res, 'approved');
  }

  async bulkDelete(): Promise<void> {
    if (this.bulkBusy()) return;
    const targets = this.selectedReviews();
    if (!targets.length) return;
    if (!(await this.ui.confirm({
      title: `Delete ${plural(targets.length, 'review')}?`,
      message: `Delete ${plural(targets.length, 'review')}? Approved ones come off the shop and out of the star rating. This can't be undone.`,
      confirmLabel: `Delete ${targets.length}`,
      danger: true,
    }))) return;
    const res = await runEach(targets, (r) => this.shop.deleteReview(r), (d, t) => this.bulkBusy.set(`Deleting ${d + 1} of ${t}…`));
    this.bulkBusy.set(null);
    this.finishBulk(res, 'deleted');
  }

  private finishBulk(r: { ok: number; failed: number }, verb: string): void {
    if (r.failed) this.ui.toast(`${plural(r.ok, 'review')} ${verb} · ${r.failed} failed`, 'err');
    else this.ui.toast(`${plural(r.ok, 'review')} ${verb}`, 'ok');
    this.sel.clear();
  }

  async approve(r: Review): Promise<void> {
    this.busy.set(r.id);
    try { await this.shop.approveReview(r); this.ui.toast('Review approved', 'ok'); }
    catch { this.ui.toast('Approve failed — are you signed in?', 'err'); }
    finally { this.busy.set(null); }
  }

  async remove(r: Review): Promise<void> {
    if (!(await this.ui.confirm({
      title: 'Delete review?',
      message: `Delete this review by ${r.name}?`,
      confirmLabel: 'Delete',
      danger: true,
    }))) return;
    this.busy.set(r.id);
    try { await this.shop.deleteReview(r); this.ui.toast('Review deleted', 'ok'); }
    catch { this.ui.toast('Delete failed', 'err'); }
    finally { this.busy.set(null); }
  }
}
