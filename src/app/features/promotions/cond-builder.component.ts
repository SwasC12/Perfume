import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ShopAdminService } from '../../shop-admin.service';
import { IconComponent } from '../../icon.component';
import { PRODUCT_SIZE_KEYS, PRODUCT_SIZE_LABELS } from '../../models';
import { Condition, ConditionField, ConditionGroup } from '../../promotions/engine';
import {
  CONDITION_FIELDS, CustomerEntry, WEEKDAYS, WEEK_ORDER, conditionError, conditionTreeErrors, customerDirectory, defaultValue,
  fieldInfo, isGroup, newCondition, opLabel,
} from './promo-util';

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
const FIELD_GROUPS = [...new Set(CONDITION_FIELDS.map((f) => f.group))].map((g) => ({ g, fields: CONDITION_FIELDS.filter((f) => f.group === g) }));

/** One condition: field + comparison + a value picker that suits the field. */
@Component({
  selector: 'promo-cond-row',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: block; }
    .crow { display: grid; gap: 8px; grid-template-columns: 1fr; padding: 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); }
    @media (min-width: 640px) { .crow { grid-template-columns: minmax(0, 1.1fr) minmax(0, .9fr) minmax(0, 1.4fr) auto; align-items: start; } }
    .chips { flex-wrap: wrap; overflow: visible; }
    .chip { min-height: 30px; padding: 0 10px; }
    .results { border: 1px solid var(--line); border-radius: var(--r); max-height: 200px; overflow-y: auto; }
    .results button { display: flex; width: 100%; text-align: left; gap: 8px; padding: 8px 10px; border: 0; border-top: 1px solid var(--line-2); background: none; font: inherit; color: inherit; cursor: pointer; }
    .results button:first-child { border-top: 0; }
    .results button:hover { background: var(--surface-2); }
    .tagx { display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px 2px 10px; border-radius: 99px; background: var(--primary-soft); color: var(--primary); font-size: 13px; font-weight: 600; border: 0; cursor: pointer; }
    .vals { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .err { grid-column: 1 / -1; font-size: 12.5px; color: var(--danger); }
  `],
  template: `
    @let c = cond();
    @let fi = info();
    <div class="crow">
      <select [ngModel]="c.field" (ngModelChange)="setField($event)" aria-label="Condition field">
        @for (g of fieldGroups; track g.g) {
          <optgroup [label]="g.g">
            @for (f of g.fields; track f.field) { <option [value]="f.field">{{ f.label }}</option> }
          </optgroup>
        }
      </select>
      <select [ngModel]="c.op" (ngModelChange)="c.op = $event; emit()" aria-label="Comparison">
        @for (o of fi.ops; track o) { <option [value]="o">{{ label(o) }}</option> }
      </select>

      <div class="vals">
        @switch (fi.kind) {
          @case ('money') { <input type="number" min="0" step="0.01" inputmode="decimal" placeholder="R" aria-label="Amount" [ngModel]="c.value" (ngModelChange)="c.value = $event; emit()" /> }
          @case ('int') { <input type="number" min="0" step="1" inputmode="numeric" aria-label="Number" [ngModel]="c.value" (ngModelChange)="c.value = $event; emit()" /> }
          @case ('time') { <input type="time" aria-label="Time (SA)" [ngModel]="c.value" (ngModelChange)="c.value = $event; emit()" /> }
          @case ('bool') {
            <select aria-label="Yes or no" [ngModel]="c.value" (ngModelChange)="c.value = $event; emit()">
              <option [ngValue]="true">Yes — first order</option>
              <option [ngValue]="false">No — has ordered before</option>
            </select>
          }
          @case ('channel') {
            <select aria-label="Channel" [ngModel]="c.value" (ngModelChange)="c.value = $event; emit()">
              <option value="online">Online</option>
              <option value="pos">Till (POS)</option>
            </select>
          }
          @case ('weekdays') {
            <div class="chips">
              @for (d of weekOrder; track d) {
                <button type="button" class="chip" [class.on]="hasVal(d)" (click)="toggleVal(d)">{{ weekdays[d] }}</button>
              }
            </div>
          }
          @case ('sizes') {
            <div class="chips">
              @for (s of sizes; track s.key) { <button type="button" class="chip" [class.on]="hasVal(s.key)" (click)="toggleVal(s.key)">{{ s.label }}</button> }
            </div>
          }
          @case ('genders') {
            <div class="chips">
              @for (g of options().genders; track g) { <button type="button" class="chip" [class.on]="hasVal(g)" (click)="toggleVal(g)">{{ g }}</button> }
            </div>
          }
          @case ('categories') {
            @if (options().categories.length) {
              <div class="chips">
                @for (g of options().categories; track g) { <button type="button" class="chip" [class.on]="hasVal(g)" (click)="toggleVal(g)">{{ g }}</button> }
              </div>
            } @else { <span class="tiny muted">No categories on products yet.</span> }
          }
          @case ('tags') {
            @if (options().tags.length) {
              <div class="chips">
                @for (g of options().tags; track g) { <button type="button" class="chip" [class.on]="hasVal(g)" (click)="toggleVal(g)">{{ g }}</button> }
              </div>
            } @else { <span class="tiny muted">No tags on products yet.</span> }
          }
          @case ('products') {
            @if (list().length) {
              <div class="chips">
                @for (id of list(); track id) { <button type="button" class="tagx" (click)="toggleVal(id)">{{ productName(id) }} <app-icon name="x" [size]="13" /></button> }
              </div>
            }
            <div class="search"><app-icon name="search" [size]="16" /><input type="search" placeholder="Add a product…" aria-label="Search products" [ngModel]="q()" (ngModelChange)="q.set($event)" /></div>
            @if (q().trim()) {
              <div class="results">
                @for (p of productHits(); track p.id) { <button type="button" (click)="toggleVal(p.id); q.set('')">{{ p.name }}</button> }
                @empty { <div class="small muted" style="padding: 8px 10px">No match.</div> }
              </div>
            }
          }
          @case ('customers') {
            @if (list().length) {
              <div class="chips">
                @for (e of chosenCustomers(); track e.id) { <button type="button" class="tagx" (click)="removeCustomer(e)">{{ e.name }} <app-icon name="x" [size]="13" /></button> }
              </div>
            }
            <div class="search"><app-icon name="search" [size]="16" /><input type="search" placeholder="Name, phone or email…" aria-label="Search customers" [ngModel]="q()" (ngModelChange)="q.set($event)" /></div>
            @if (q().trim()) {
              <div class="results">
                @for (e of customerHits(); track e.id) {
                  <button type="button" (click)="addCustomer(e); q.set('')"><span class="ellipsis">{{ e.name }}</span> <span class="tiny muted ellipsis">{{ e.sub }}</span></button>
                } @empty { <div class="small muted" style="padding: 8px 10px">No customer matches.</div> }
              </div>
            }
          }
        }
      </div>

      <button type="button" class="btn btn-ghost btn-icon btn-sm" (click)="removed.emit()" aria-label="Remove condition" title="Remove"><app-icon name="trash" [size]="16" /></button>
      @if (showErrors() && error(); as err) { <span class="err">{{ err }}</span> }
    </div>
  `,
})
export class CondRowComponent {
  private shop = inject(ShopAdminService);

  readonly cond = input.required<Condition>();
  readonly showErrors = input(false);
  readonly rev = input(0);
  readonly changed = output<void>();
  readonly removed = output<void>();

  readonly fieldGroups = FIELD_GROUPS;
  readonly weekdays = WEEKDAYS;
  readonly weekOrder = WEEK_ORDER;
  readonly sizes = PRODUCT_SIZE_KEYS.map((k) => ({ key: k as string, label: PRODUCT_SIZE_LABELS[k] }));
  readonly q = signal('');
  private readonly local = signal(0);

  readonly info = computed(() => { this.local(); this.rev(); return fieldInfo(this.cond().field); });
  readonly list = computed<(string | number)[]>(() => { this.local(); this.rev(); const v = this.cond().value; return Array.isArray(v) ? v : []; });
  readonly error = computed(() => { this.local(); this.rev(); return conditionError(this.cond()); });

  readonly options = computed(() => {
    const cats = new Map<string, string>(), tags = new Map<string, string>(), gens = new Map<string, string>();
    for (const g of ['men', 'women', 'unisex']) gens.set(g, g);
    for (const p of this.shop.products()) {
      if (p.category?.trim()) cats.set(norm(p.category), p.category.trim());
      if (p.gender?.trim()) gens.set(norm(p.gender), norm(p.gender));
      for (const t of p.tags || []) if (String(t).trim()) tags.set(norm(t), String(t).trim());
    }
    const sort = (m: Map<string, string>) => [...m.values()].sort((a, b) => a.localeCompare(b));
    return { categories: sort(cats), tags: sort(tags), genders: [...gens.values()] };
  });

  private readonly names = computed(() => new Map(this.shop.products().map((p) => [p.id, p.name])));
  productName(id: string | number): string { return this.names().get(String(id)) || 'Deleted product'; }
  readonly productHits = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.shop.products().filter((p) => p.name.toLowerCase().includes(q)).slice(0, 8);
  });

  private readonly directory = computed(() => customerDirectory(this.shop.customers(), this.shop.orders()));
  readonly customerHits = computed(() => {
    const q = this.q().trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return this.directory().filter((e) => e.name.toLowerCase().includes(q) || (e.email || '').toLowerCase().includes(q)
      || (digits.length >= 3 && String(e.phone || '').replace(/\D/g, '').includes(digits))).slice(0, 8);
  });
  readonly chosenCustomers = computed(() => {
    const keys = new Set(this.list().map(String));
    const seen = new Set<string>();
    const out: CustomerEntry[] = [];
    for (const e of this.directory()) if (e.keys.some((k) => keys.has(k)) && !seen.has(e.id)) { seen.add(e.id); out.push(e); }
    // Keys no longer in the directory still count — show them so they can be removed.
    const known = new Set(out.flatMap((e) => e.keys));
    for (const k of keys) if (!known.has(k)) out.push({ id: k, name: k.replace(/^[a-z]+:/, ''), sub: '', keys: [k] });
    return out;
  });

  label(o: string): string { return opLabel(o as Condition['op'], this.info().kind); }

  setField(f: ConditionField): void {
    const c = this.cond();
    const fi = fieldInfo(f);
    c.field = f;
    c.op = fi.ops[0];
    c.value = defaultValue(fi.kind);
    this.q.set('');
    this.emit();
  }

  hasVal(v: string | number): boolean { return this.list().some((x) => norm(x) === norm(v)); }

  toggleVal(v: string | number): void {
    const c = this.cond();
    const arr = Array.isArray(c.value) ? [...c.value] : [];
    const i = arr.findIndex((x) => norm(x) === norm(v));
    if (i >= 0) arr.splice(i, 1); else arr.push(v);
    c.value = arr;
    this.emit();
  }

  /** A customer is stored under every key they may be identified by (account, email, phone). */
  addCustomer(e: CustomerEntry): void {
    const c = this.cond();
    const arr = Array.isArray(c.value) ? c.value.map(String) : [];
    for (const k of e.keys) if (!arr.includes(k)) arr.push(k);
    c.value = arr;
    this.emit();
  }

  removeCustomer(e: CustomerEntry): void {
    const c = this.cond();
    c.value = (Array.isArray(c.value) ? c.value.map(String) : []).filter((k) => !e.keys.includes(k));
    this.emit();
  }

  emit(): void {
    this.local.update((n) => n + 1);
    this.changed.emit();
  }
}

/** AND / OR group; groups nest (up to 3 levels). */
@Component({
  selector: 'promo-cond-group',
  standalone: true,
  imports: [IconComponent, CondRowComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: block; }
    .grp { display: flex; flex-direction: column; gap: 8px; }
    .grp.nested { padding: 10px; border: 1px dashed var(--line); border-radius: var(--r); background: var(--surface-2); }
    .head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .joiner { font-size: 11px; font-weight: 800; letter-spacing: .08em; color: var(--muted); text-transform: uppercase; padding-left: 4px; }
    .adds { display: flex; flex-wrap: wrap; gap: 6px; }
    .err { font-size: 12.5px; color: var(--danger); }
  `],
  template: `
    @let g = group();
    <div class="grp" [class.nested]="depth() > 0">
      @if (g.items.length > 1 || depth() > 0) {
        <div class="head">
          <div class="seg">
            <button type="button" [class.on]="g.match === 'all'" (click)="setMatch('all')">All of these (AND)</button>
            <button type="button" [class.on]="g.match === 'any'" (click)="setMatch('any')">Any of these (OR)</button>
          </div>
          <span class="spacer"></span>
          @if (depth() > 0) { <button type="button" class="btn btn-ghost btn-sm" (click)="removed.emit()"><app-icon name="trash" [size]="14" /> Remove group</button> }
        </div>
      }
      @for (x of g.items; track $index; let i = $index) {
        @if (i > 0) { <span class="joiner">{{ g.match === 'all' ? 'and' : 'or' }}</span> }
        @if (asGroup(x); as sub) {
          <promo-cond-group [group]="sub" [depth]="depth() + 1" [showErrors]="showErrors()" [rev]="rev() + local()" (changed)="emit()" (removed)="removeAt(i)" />
        } @else {
          <promo-cond-row [cond]="asCond(x)" [showErrors]="showErrors()" [rev]="rev() + local()" (changed)="emit()" (removed)="removeAt(i)" />
        }
      }
      @if (showErrors() && depth() > 0 && !g.items.length) { <span class="err">{{ emptyError }}</span> }
      <div class="adds">
        <button type="button" class="btn btn-sm" (click)="add()"><app-icon name="plus" [size]="14" /> Condition</button>
        @if (depth() < 2) { <button type="button" class="btn btn-sm btn-ghost" (click)="addGroup()"><app-icon name="layers" [size]="14" /> Group</button> }
      </div>
    </div>
  `,
})
export class CondGroupComponent {
  readonly group = input.required<ConditionGroup>();
  readonly depth = input(0);
  readonly showErrors = input(false);
  readonly rev = input(0);
  readonly changed = output<void>();
  readonly removed = output<void>();

  readonly local = signal(0);
  readonly emptyError = conditionTreeErrors({ match: 'all', items: [] }) || '';

  asGroup(x: Condition | ConditionGroup): ConditionGroup | null { return isGroup(x) ? x : null; }
  asCond(x: Condition | ConditionGroup): Condition { return x as Condition; }

  setMatch(m: 'all' | 'any'): void { this.group().match = m; this.emit(); }
  add(): void { this.group().items.push(newCondition()); this.emit(); }
  addGroup(): void {
    this.group().items.push({ match: this.group().match === 'all' ? 'any' : 'all', items: [newCondition(), newCondition('qualifyingQuantity')] });
    this.emit();
  }
  removeAt(i: number): void { this.group().items.splice(i, 1); this.emit(); }

  emit(): void {
    this.local.update((n) => n + 1);
    this.changed.emit();
  }
}
