import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ShopAdminService } from '../../shop-admin.service';
import { IconComponent } from '../../icon.component';
import { PRODUCT_SIZE_KEYS, PRODUCT_SIZE_LABELS, Product } from '../../models';
import { SelectorForm } from './promo-util';

type ListKey = 'categories' | 'genders' | 'tags' | 'sizeKeys';

const STD_GENDERS = ['men', 'women', 'unisex'];
const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

/**
 * Pick items by product, category, gender, tag and size. Edits the given
 * SelectorForm in place and emits `changed`. Every option comes from the real
 * catalogue (with the number of products it matches).
 */
@Component({
  selector: 'promo-selector',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; }
    .grp { display: flex; flex-direction: column; gap: 6px; }
    .grp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .chips { flex-wrap: wrap; overflow: visible; }
    .chip { min-height: 32px; }
    .pick { max-height: 240px; overflow-y: auto; border: 1px solid var(--line); border-radius: var(--r); padding: 4px 10px; }
    .chosen { display: flex; flex-wrap: wrap; gap: 6px; }
    .tagx { display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px 2px 10px; border-radius: 99px; background: var(--primary-soft); color: var(--primary); font-size: 13px; font-weight: 600; border: 0; cursor: pointer; font: inherit; }
  `],
  template: `
    @if (products()) {
      <div class="grp">
        <div class="grp-head">
          <span class="field-label">Products @if (sel().productIds.length) { <span class="muted">· {{ sel().productIds.length }} chosen</span> }</span>
          <button type="button" class="btn btn-ghost btn-sm" (click)="open.set(!open())">{{ open() ? 'Done' : sel().productIds.length ? 'Change' : 'Choose' }}</button>
        </div>
        @if (!open() && sel().productIds.length) {
          <div class="chosen">
            @for (id of sel().productIds; track id) {
              <button type="button" class="tagx" (click)="toggle('productIds', id)" [attr.aria-label]="'Remove ' + nameOf(id)">{{ nameOf(id) }} <app-icon name="x" [size]="14" /></button>
            }
          </div>
        }
        @if (open()) {
          <div class="search"><app-icon name="search" [size]="16" /><input type="search" placeholder="Search products…" aria-label="Search products" [ngModel]="q()" (ngModelChange)="q.set($event)" /></div>
          <div class="pick">
            @for (p of pickList(); track p.id) {
              <label class="check">
                <input type="checkbox" [checked]="sel().productIds.includes(p.id)" (change)="toggle('productIds', p.id)" />
                <span class="ellipsis">{{ p.name }} <span class="tiny muted">{{ meta(p) }}</span></span>
              </label>
            } @empty { <div class="small muted" style="padding: 8px 0">No products match.</div> }
            @if (pickMore() > 0) { <div class="tiny muted" style="padding: 6px 0">{{ pickMore() }} more — refine the search.</div> }
          </div>
          @if (sel().productIds.length) { <button type="button" class="btn btn-ghost btn-sm" style="align-self: flex-start" (click)="clear('productIds')">Clear products</button> }
        }
      </div>
    }

    <div class="grp">
      <span class="field-label">Gender</span>
      <div class="chips">
        @for (g of genders(); track g.value) {
          <button type="button" class="chip" [class.on]="has('genders', g.value)" (click)="toggle('genders', g.value)">{{ g.label }} <span class="n">{{ g.n }}</span></button>
        }
      </div>
    </div>

    <div class="grp">
      <span class="field-label">Size</span>
      <div class="chips">
        @for (s of sizes; track s.key) {
          <button type="button" class="chip" [class.on]="has('sizeKeys', s.key)" (click)="toggle('sizeKeys', s.key)">{{ s.label }}</button>
        }
      </div>
    </div>

    <div class="grp">
      <span class="field-label">Category</span>
      @if (categories().length) {
        <div class="chips">
          @for (c of categories(); track c.value) {
            <button type="button" class="chip" [class.on]="has('categories', c.value)" (click)="toggle('categories', c.value)">{{ c.value }} <span class="n">{{ c.n }}</span></button>
          }
        </div>
      } @else { <span class="tiny muted">No product has a category yet (set it on the product).</span> }
    </div>

    <div class="grp">
      <span class="field-label">Tag / collection</span>
      @if (tags().length) {
        <div class="chips">
          @for (t of tags(); track t.value) {
            <button type="button" class="chip" [class.on]="has('tags', t.value)" (click)="toggle('tags', t.value)">{{ t.value }} <span class="n">{{ t.n }}</span></button>
          }
        </div>
      } @else { <span class="tiny muted">No product has tags yet (add them on the product, e.g. “Oud collection”).</span> }
    </div>
    <span class="hint tiny muted">Nothing chosen = any item. Within a row any choice matches; across rows all must match (e.g. Men + 50ml = men’s 50ml).</span>
  `,
})
export class SelectorPickerComponent {
  private shop = inject(ShopAdminService);

  readonly sel = input.required<SelectorForm>();
  /** Show the product checklist. */
  readonly products = input(true);
  /** Bump to re-read the selector after an outside change. */
  readonly rev = input(0);
  readonly changed = output<void>();

  readonly open = signal(false);
  readonly q = signal('');
  private readonly local = signal(0);

  readonly sizes = PRODUCT_SIZE_KEYS.map((k) => ({ key: k as string, label: PRODUCT_SIZE_LABELS[k] }));

  private readonly names = computed(() => new Map(this.shop.products().map((p) => [p.id, p.name])));
  nameOf(id: string): string { return this.names().get(id) || 'Deleted product'; }
  meta(p: Product): string { return [p.gender, p.category].filter(Boolean).join(' · '); }

  private count(values: (p: Product) => string[]): Map<string, { value: string; n: number }> {
    const m = new Map<string, { value: string; n: number }>();
    for (const p of this.shop.products()) {
      for (const v of new Set(values(p).map((x) => String(x).trim()).filter(Boolean))) {
        const k = norm(v);
        const e = m.get(k) || { value: v, n: 0 };
        e.n++;
        m.set(k, e);
      }
    }
    return m;
  }

  readonly genders = computed(() => {
    this.rev(); this.local();
    const m = this.count((p) => [p.gender || '']);
    const out = STD_GENDERS.map((g) => ({ value: g, label: g[0].toUpperCase() + g.slice(1), n: m.get(g)?.n || 0 }));
    for (const [k, e] of m) if (!STD_GENDERS.includes(k)) out.push({ value: e.value, label: e.value, n: e.n });
    return out;
  });

  readonly categories = computed(() => {
    this.rev(); this.local();
    const m = this.count((p) => [p.category || '']);
    for (const c of this.sel().categories) if (!m.has(norm(c))) m.set(norm(c), { value: c, n: 0 });
    return [...m.values()].sort((a, b) => a.value.localeCompare(b.value));
  });

  readonly tags = computed(() => {
    this.rev(); this.local();
    const m = this.count((p) => p.tags || []);
    for (const t of this.sel().tags) if (!m.has(norm(t))) m.set(norm(t), { value: t, n: 0 });
    return [...m.values()].sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
  });

  private readonly pickAll = computed(() => {
    this.rev(); this.local();
    const q = this.q().trim().toLowerCase();
    const chosen = new Set(this.sel().productIds);
    return this.shop.products()
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.inspiredBy || '').toLowerCase().includes(q) || (p.category || '').toLowerCase().includes(q))
      .sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)));
  });
  readonly pickList = computed(() => this.pickAll().slice(0, 60));
  readonly pickMore = computed(() => Math.max(0, this.pickAll().length - 60));

  has(key: ListKey, v: string): boolean {
    return this.sel()[key].some((x) => norm(x) === norm(v));
  }

  toggle(key: ListKey | 'productIds', v: string): void {
    const arr = this.sel()[key];
    const i = key === 'productIds' ? arr.indexOf(v) : arr.findIndex((x) => norm(x) === norm(v));
    if (i >= 0) arr.splice(i, 1); else arr.push(v);
    this.local.update((n) => n + 1);
    this.changed.emit();
  }

  clear(key: ListKey | 'productIds'): void {
    this.sel()[key].splice(0);
    this.local.update((n) => n + 1);
    this.changed.emit();
  }
}
