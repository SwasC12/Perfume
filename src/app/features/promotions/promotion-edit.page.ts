import { MoneyPipe, formatMoney } from '../../shared/money.pipe';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ShopAdminService } from '../../shop-admin.service';
import { PromotionsService } from '../../promotions/promotions.service';
import { UiService } from '../../core/ui.service';
import { IconComponent } from '../../icon.component';
import { LoaderComponent } from '../../shared/loader.component';
import { PRODUCT_SIZE_LABELS, sizeOptions } from '../../models';
import { ApplyTo, Condition, ConditionField } from '../../promotions/engine';
import { SelectorPickerComponent } from './selector-picker.component';
import { CondGroupComponent } from './cond-builder.component';
import { CartSimulatorComponent } from './cart-simulator.component';
import { LottieComponent } from '../../shared/lottie.component';
import {
  GiftRow, PROMO_TYPES, PromoForm, PromoType, STATUS_LABEL, WEEKDAYS, WEEK_ORDER, buildPromotion, countConditions, customerDirectory,
  duplicateForm, emptyForm, emptySelector, formFromPromotion, giftFor, limitApplies, promoSentence, promoStatus, rewardSummary,
  selectorIsEmpty, selectorSummary, statusClass, typeInfo, usesCount, usesCustomerRules, validateForm,
} from './promo-util';

type Section = 'basics' | 'mech' | 'elig' | 'cond' | 'limits' | 'priority';

@Component({
  standalone: true,
  imports: [LottieComponent, FormsModule, NgTemplateOutlet, RouterLink, IconComponent, LoaderComponent, SelectorPickerComponent, CondGroupComponent, CartSimulatorComponent, MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './promotion-edit.page.html',
  styleUrl: './promotion-edit.page.scss',
})
export class PromotionEditPage {
  /** Route param (absent on /promotions/new). */
  readonly id = input<string>();
  /** ?from=<id>: start as a copy of that promotion (or classic code). */
  readonly from = input<string>();

  readonly shop = inject(ShopAdminService);
  private promos = inject(PromotionsService);
  private ui = inject(UiService);
  private router = inject(Router);

  readonly types = PROMO_TYPES;
  readonly weekdays = WEEKDAYS;
  readonly weekOrder = WEEK_ORDER;
  readonly statusLabel = STATUS_LABEL;
  readonly statusClass = statusClass;
  readonly usesCount = usesCount;

  /** Plain form model, edited in place; `rev` makes the computed views re-read it. */
  f: PromoForm = emptyForm();
  private readonly rev = signal(0);
  readonly revNum = computed(() => this.rev());
  readonly ready = signal(false);
  readonly notFound = signal(false);
  readonly saving = signal(false);
  readonly showErrors = signal(false);
  readonly open = signal<Set<Section>>(new Set(['basics', 'mech']));
  /** Original stored state (for the save button wording). */
  private readonly origState = signal<PromoForm['state'] | null>(null);
  private initFor: string | null = null;

  constructor() {
    effect(() => {
      const id = this.id();
      const from = this.from();
      const loaded = this.promos.loaded();
      const all = this.promos.all();
      const key = `${id || 'new'}|${from || ''}`;
      if (this.initFor === key) return;
      untracked(() => {
        if (id && id.startsWith('legacy:')) {
          this.initFor = key;
          void this.router.navigate(['/promotions/classic'], { queryParams: { code: id.slice(7) }, replaceUrl: true });
          return;
        }
        if (id) {
          if (!loaded) return;
          const p = this.promos.promotions().find((x) => x.id === id);
          this.initFor = key;
          if (!p) { this.notFound.set(true); this.ready.set(true); return; }
          this.f = formFromPromotion(p);
          this.origState.set(p.state);
          this.open.set(new Set(['basics', 'mech']));
        } else if (from) {
          const p = all.find((x) => x.id === from);
          if (!p && !loaded) return;
          this.initFor = key;
          this.f = p ? duplicateForm(p) : emptyForm();
          this.open.set(new Set(['basics', 'mech']));
        } else {
          this.initFor = key;
          this.f = emptyForm();
        }
        this.ready.set(true);
        this.touch();
      });
    });
  }

  touch(): void { this.rev.update((n) => n + 1); }

  // ------------------------------------------------------------ derived

  private readonly names = computed(() => new Map(this.shop.products().map((p) => [p.id, p.name])));
  readonly nameOf = (id: string) => this.names().get(id);
  private readonly directory = computed(() => customerDirectory(this.shop.customers(), this.shop.orders()));
  readonly customerName = (key: string) => this.directory().find((e) => e.keys.includes(key))?.name;

  /** The promotion as it would be saved (lenient: drives the preview). */
  readonly draft = computed(() => { this.rev(); return buildPromotion(this.f, { products: this.shop.products() }); });
  readonly sentence = computed(() => promoSentence(this.draft(), this.nameOf, this.customerName));
  readonly liveStatus = computed(() => promoStatus(this.draft()));

  readonly errors = computed(() => {
    this.rev();
    return validateForm(this.f, {
      products: this.shop.products(), promotions: this.promos.all(), discounts: this.shop.discounts(), draft: this.f.state === 'draft',
    });
  });
  err(key: string): string | null { return this.showErrors() ? this.errors()[key] || null : null; }
  sectionErrors(s: Section): number { return this.showErrors() ? Object.keys(this.errors()).filter((k) => k.startsWith(s + '.')).length : 0; }
  readonly errorCount = computed(() => (this.showErrors() ? Object.keys(this.errors()).length : 0));

  readonly typeInfo = computed(() => { this.rev(); return typeInfo(this.f.type); });
  readonly title = computed(() => { this.rev(); return this.f.id ? this.f.name || 'Edit promotion' : 'New promotion'; });

  /** One-line summaries for collapsed section headers. */
  readonly summaries = computed(() => {
    this.rev();
    const f = this.f, p = this.draft();
    const ch = [f.online && 'online', f.pos && 'till'].filter(Boolean).join(' & ') || 'no channel';
    const inc = selectorSummary(f.include, this.nameOf), exc = selectorSummary(f.exclude, this.nameOf);
    const nCond = countConditions(f.conditions) + (f.minSpend ? 1 : 0) + (f.minQty ? 1 : 0);
    const lim = [f.totalUses != null && `${f.totalUses} total`, f.perCustomer && `${f.perCustomer}/customer`, f.maxDiscount && `max ${formatMoney(f.maxDiscount)}`].filter(Boolean);
    return {
      basics: `${f.method === 'coupon' ? 'Code ' + (f.code.toUpperCase() || '…') : 'Automatic'} · ${ch} · ${STATUS_LABEL[f.state]}`,
      mech: f.type ? rewardSummary(p, this.nameOf) : 'Choose a type',
      elig: [inc ? 'Only ' + inc : 'Everything', exc && 'excl. ' + exc, f.excludeSaleItems && 'no sale items'].filter(Boolean).join(' · '),
      cond: nCond ? `${nCond} rule${nCond === 1 ? '' : 's'}` : 'None — always applies',
      limits: lim.length ? lim.join(' · ') : 'No limits',
      priority: `Priority ${f.priority || 0}`,
    };
  });

  isOpen(s: Section): boolean { return this.open().has(s); }
  toggle(s: Section): void {
    this.open.update((set) => { const n = new Set(set); if (n.has(s)) n.delete(s); else n.add(s); return n; });
  }

  // ------------------------------------------------------------ basics

  hasDay(d: number): boolean { this.rev(); return this.f.weekdays.includes(d); }
  toggleDay(d: number): void {
    const w = this.f.weekdays;
    const i = w.indexOf(d);
    if (i >= 0) w.splice(i, 1); else w.push(d);
    this.touch();
  }
  setMethod(m: 'automatic' | 'coupon'): void { this.f.method = m; this.touch(); }
  setState(s: PromoForm['state']): void { this.f.state = s; this.touch(); }

  // ------------------------------------------------------------ mechanics

  choose(t: PromoType): void {
    const f = this.f;
    f.type = t;
    if (t === 'delivery') f.online = true;
    if (t === 'spend' && f.tiers.every((x) => x.min == null)) f.tiers.forEach((x) => (x.type = 'fixed'));
    if (t === 'tiered' && f.tiers.every((x) => x.min == null)) f.tiers.forEach((x) => (x.type = 'percent'));
    if (t === 'gift' && !f.gifts.length) this.addGift();
    this.touch();
  }
  clearType(): void { this.f.type = null; this.touch(); }
  setApplyTo(a: ApplyTo): void { this.f.applyTo = a; this.touch(); }

  addTier(): void {
    const last = this.f.tiers[this.f.tiers.length - 1];
    this.f.tiers.push({ min: null, type: last?.type || (this.f.type === 'spend' ? 'fixed' : 'percent'), value: null });
    this.touch();
  }
  removeTier(i: number): void { this.f.tiers.splice(i, 1); this.touch(); }

  addComponent(): void { this.f.components.push({ selector: emptySelector(), qty: 1, label: '' }); this.touch(); }
  removeComponent(i: number): void { this.f.components.splice(i, 1); this.touch(); }
  componentSummary(i: number): string { this.rev(); return selectorSummary(this.f.components[i].selector, this.nameOf) || 'Any item'; }
  readonly openComponent = signal<number | null>(null);

  addGift(): void { this.f.gifts.push({ productId: '', sizeKey: '', qty: 1 }); this.touch(); }
  removeGift(i: number): void { this.f.gifts.splice(i, 1); this.touch(); }
  giftProducts = computed(() => this.shop.products().filter((p) => sizeOptions(p).length).slice().sort((a, b) => a.name.localeCompare(b.name)));
  giftSizes(g: GiftRow): { key: string; label: string; stock: string }[] {
    const p = this.shop.products().find((x) => x.id === g.productId);
    if (!p) return [];
    const real = !!p.sizes && Object.keys(p.sizes).length > 0;
    return sizeOptions(p).map((o) => ({
      key: real ? o.key : '',
      label: real ? PRODUCT_SIZE_LABELS[o.key] : o.size.size || 'One size',
      stock: o.size.inStock === false ? 'out of stock' : o.size.stockQty == null ? '' : `${o.size.stockQty} in stock`,
    }));
  }
  setGiftProduct(g: GiftRow, id: string): void {
    g.productId = id;
    g.sizeKey = this.giftSizes(g)[0]?.key || '';
    this.touch();
  }
  giftValue(g: GiftRow): number | null { this.rev(); return giftFor(g, this.shop.products())?.value ?? null; }

  // ------------------------------------------------------------ conditions

  /** One-tap customer rules (they become normal conditions you can edit). */
  quickAdd(kind: 'first' | 'returning' | 'inactive' | 'selected' | 'spend2'): void {
    const items = this.f.conditions.items;
    const add = (field: ConditionField, op: Condition['op'], value: Condition['value']) => items.push({ field, op, value });
    switch (kind) {
      case 'first': add('firstOrder', 'eq', true); break;
      case 'returning': add('customerOrderCount', 'gte', 1); break;
      case 'inactive': add('daysSinceLastOrder', 'gte', 60); break;
      case 'selected': add('customer', 'in', []); break;
      case 'spend2':
        this.f.conditions.match = 'all';
        add('subtotal', 'gte', 300);
        add('quantity', 'gte', 2);
        break;
    }
    this.open.update((s) => new Set([...s, 'cond']));
    this.touch();
  }

  /** The engine needs a known customer whenever a customer rule appears anywhere, or a per-customer limit is set. */
  readonly needsCustomer = computed(() => { this.rev(); return usesCustomerRules(this.f.conditions) || (Number(this.f.perCustomer) || 0) > 0; });

  // ------------------------------------------------------------ eligibility

  readonly showExclude = signal(false);
  readonly hasInclude = computed(() => { this.rev(); return !selectorIsEmpty(this.f.include); });
  readonly hasExclude = computed(() => { this.rev(); return !selectorIsEmpty(this.f.exclude); });

  limitApplies(l: 'maxDiscountedUnits' | 'maxApplications' | 'maxDiscount'): boolean { this.rev(); return limitApplies(l, this.f); }

  // ------------------------------------------------------------ save

  readonly primaryLabel = computed(() => {
    this.rev();
    if (this.f.state === 'draft') return 'Save draft';
    if (this.f.state === 'paused') return 'Save (paused)';
    return this.origState() === 'active' ? 'Save changes' : 'Save & activate';
  });

  async save(asDraft = false): Promise<void> {
    if (this.saving()) return;
    const prevState = this.f.state;
    if (asDraft) this.f.state = 'draft';
    this.touch();
    const errs = this.errors();
    const keys = Object.keys(errs);
    if (keys.length) {
      this.f.state = prevState;
      this.touch();
      this.showErrors.set(true);
      const secs = new Set(keys.map((k) => k.split('.')[0] as Section));
      this.open.update((s) => new Set([...s, ...secs]));
      this.ui.toast(errs[keys[0]], 'err');
      return;
    }
    const p = buildPromotion(this.f, { products: this.shop.products() });
    this.saving.set(true);
    try {
      await this.promos.save(p);
      this.ui.toast(p.state === 'draft' ? 'Draft saved' : p.state === 'active' ? 'Promotion saved — it’s live' : 'Promotion saved (paused)', 'ok');
      void this.router.navigate(['/promotions']);
    } catch (e: unknown) {
      const msg = e instanceof Error && e.message ? e.message : 'Save failed — are you online?';
      this.ui.toast(msg, 'err');
    } finally {
      this.saving.set(false);
    }
  }

  async remove(): Promise<void> {
    const p = this.promos.promotions().find((x) => x.id === this.f.id);
    if (!p) return;
    if (!(await this.ui.confirm({ title: 'Delete promotion?', message: `Delete “${p.name}”? It stops working everywhere straight away.`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      await this.promos.remove(p);
      this.ui.toast('Deleted', 'ok');
      void this.router.navigate(['/promotions']);
    } catch {
      this.ui.toast('Delete failed — are you online?', 'err');
    }
  }
}
