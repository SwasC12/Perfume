import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { UiService } from '../../core/ui.service';
import { IconComponent } from '../../icon.component';
import { SheetComponent } from '../../shared/sheet.component';
import { LoaderComponent } from '../../shared/loader.component';
import { EmailDataService, EmailUsage } from './email-data.service';
import { EmailPreviewComponent } from './email-preview.component';
import {
  DEFAULT_BRAND, EmailBrand, SITE_URL, TEMPLATES, defaultTemplate, renderEmail, resolveBrand, sampleVars,
} from './render';

type BrandKey = keyof EmailBrand;
const COLOURS: { key: BrandKey; label: string }[] = [
  { key: 'accent', label: 'Buttons' },
  { key: 'accentText', label: 'Button text' },
  { key: 'text', label: 'Headings' },
  { key: 'body', label: 'Body text' },
  { key: 'muted', label: 'Grey text' },
  { key: 'link', label: 'Links' },
  { key: 'background', label: 'Page background' },
  { key: 'surface', label: 'Email background' },
  { key: 'panel', label: 'Boxes' },
  { key: 'border', label: 'Lines' },
];

/** /emails — every email the shop sends, default or customised, plus the shop brand. */
@Component({
  standalone: true,
  imports: [RouterLink, DatePipe, IconComponent, SheetComponent, LoaderComponent, EmailPreviewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="page">
  <header class="page-head compact">
    <div>
      <h1 class="page-title">Emails</h1>
      <p class="page-sub">{{ customised() }} of {{ total }} customised · the rest use the built-in design</p>
    </div>
    <div class="page-actions">
      <button type="button" class="btn" (click)="openBrand()"><app-icon name="settings" [size]="16" /> Brand</button>
      <a class="btn btn-primary" routerLink="/emails/newsletters"><app-icon name="bell" [size]="16" /> Newsletters</a>
    </div>
  </header>

  @if (data.error(); as e) { <div class="notice danger">{{ e }}</div> }

  @if (usage(); as u) {
    <section class="card card-pad usage" aria-label="Email usage">
      <p class="small"><strong>Emails sent:</strong> today <span class="num">{{ u.today }}/{{ u.dailyLimit }}</span> · this month <span class="num">{{ u.month }}/{{ u.monthlyLimit }}</span>
        <span class="muted">(≈ {{ cost(u.month) }} estimate)</span></p>
      <div class="usage-row">
        <p class="tiny muted">Amazon SES, about US$0.10 per 1,000 emails. Sending stops by itself at these limits.</p>
        <button type="button" class="btn btn-sm" (click)="openLimits(u)">Change limits</button>
      </div>
      @if (recentBlock(u); as b) {
        <div class="notice danger">Email was blocked {{ b.at | date: 'd MMM, HH:mm' }}: {{ b.reason }}</div>
      }
    </section>
  } @else if (usageError()) {
    <p class="tiny muted">Couldn’t load email usage from the shop server.</p>
  }

  <a class="card card-pad nl-card" routerLink="/emails/custom">
    <div>
      <strong>Custom emails</strong>
      <p class="small muted">Design your own email, like an apology or a notice, and send it to every customer or the ones you choose.</p>
    </div>
    <app-icon name="chevron-right" [size]="18" />
  </a>

  <a class="card card-pad nl-card" routerLink="/emails/newsletters">
    <div>
      <strong>Newsletters</strong>
      <p class="small muted">Write a newsletter with products from the shop and send it to {{ data.subscribers().length }} subscriber{{ data.subscribers().length === 1 ? '' : 's' }}.</p>
    </div>
    <app-icon name="chevron-right" [size]="18" />
  </a>

  @if (!data.loaded()) {
    <kf-loader label="Loading emails…" />
  } @else {
    @for (g of groups(); track g.name) {
      <h2 class="section-title muted grp">{{ g.name }}</h2>
      <div class="list">
        @for (t of g.rows; track t.key) {
          <a class="list-item" [routerLink]="['/emails', t.key]">
            <div class="li-main">
              <span class="li-title">{{ t.title }}
                <span class="pill" [class.info]="!!t.saved">{{ t.saved ? 'customised' : 'default' }}</span>
              </span>
              <span class="li-sub">{{ t.when }}</span>
            </div>
            <div class="li-end">
              @if (t.saved?.updatedAt) { <span class="tiny muted">{{ t.saved!.updatedAt | date: 'd MMM' }}</span> }
              <app-icon name="chevron-right" [size]="16" />
            </div>
          </a>
        }
      </div>
    }
  }
</div>

@if (limitsOpen()) {
  <kf-sheet title="Email limits" subtitle="The most emails the shop may send. Sending stops by itself when one is reached." (closed)="limitsOpen.set(false)">
    <div class="form">
      <div class="field">
        <label for="lim-day">Per day</label>
        <input id="lim-day" type="number" min="1" [max]="limitMax().daily" inputmode="numeric" [value]="limDaily()" (input)="limDaily.set(+$any($event.target).value)" />
        <span class="hint">Up to {{ limitMax().daily }}. Welcome, verification and password emails stop at 75% of this, so the rest of the day is kept for order emails.</span>
      </div>
      <div class="field">
        <label for="lim-month">Per month</label>
        <input id="lim-month" type="number" min="1" [max]="limitMax().monthly" inputmode="numeric" [value]="limMonthly()" (input)="limMonthly.set(+$any($event.target).value)" />
        <span class="hint">Up to {{ limitMax().monthly }}. The first 3,000 a month are free on Amazon SES for your first year, then about {{ cost(1000) }} per 1,000. At {{ limMonthly() || 0 }} a month that's at most ≈ {{ cost(limMonthly() || 0) }}.</span>
      </div>
      @if (limitError()) { <div class="notice danger">{{ limitError() }}</div> }
    </div>
    <ng-container sheet-actions>
      <button type="button" class="btn" (click)="limitsOpen.set(false)">Cancel</button>
      <button type="button" class="btn btn-primary" (click)="saveLimits()" [disabled]="savingLimits()">
        @if (savingLimits()) { <kf-loader [size]="18" inline /> } Save limits
      </button>
    </ng-container>
  </kf-sheet>
}

@if (brandOpen()) {
  <kf-sheet title="Email brand" subtitle="Logo, words and colours used by every customised email and newsletter." size="wide" (closed)="brandOpen.set(false)">
    <div class="brand-grid">
      <div class="form stack-sm">
        <div class="field-row">
          <div class="field">
            <label for="b-name">Name in the header</label>
            <input id="b-name" type="text" maxlength="60" [value]="brand().name" (input)="setBrand('name', $event)" />
          </div>
          <div class="field">
            <label for="b-tag">Tagline</label>
            <input id="b-tag" type="text" maxlength="80" [value]="brand().tagline" (input)="setBrand('tagline', $event)" />
          </div>
        </div>
        <div class="field">
          <label for="b-logo">Logo image (https, PNG)</label>
          <input id="b-logo" type="url" maxlength="500" [value]="brand().logoUrl" (input)="setBrand('logoUrl', $event)" />
        </div>
        <div class="colours">
          @for (c of colours; track c.key) {
            <label class="colour">
              <input type="color" [value]="brand()[c.key]" (input)="setBrand(c.key, $event)" />
              <span class="small">{{ c.label }}</span>
            </label>
          }
        </div>
        <div class="field-row">
          <div class="field">
            <label for="b-mail">Contact email (footer)</label>
            <input id="b-mail" type="email" maxlength="120" [value]="brand().contactEmail" (input)="setBrand('contactEmail', $event)" />
          </div>
          <div class="field">
            <label for="b-foot">Footer line</label>
            <input id="b-foot" type="text" maxlength="120" [value]="brand().footerNote" (input)="setBrand('footerNote', $event)" />
          </div>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" (click)="brand.set(defaults())"><app-icon name="refresh" [size]="15" /> Back to Kauā defaults</button>
      </div>
      <kf-email-preview class="hide-phone" [html]="brandPreview().html" [text]="brandPreview().text" [subject]="brandPreview().subject" />
    </div>
    <ng-container sheet-actions>
      <button type="button" class="btn" (click)="brandOpen.set(false)">Cancel</button>
      <button type="button" class="btn btn-primary" (click)="saveBrand()" [disabled]="savingBrand()">
        @if (savingBrand()) { <kf-loader [size]="18" inline /> } Save brand
      </button>
    </ng-container>
  </kf-sheet>
}
  `,
  styles: [`
    .nl-card { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: inherit; text-decoration: none; margin-bottom: 8px; }
    .nl-card p { margin-top: 2px; }
    .usage { margin-bottom: 8px; display: grid; gap: 4px; }
    .usage .notice { margin-top: 6px; }
    .usage-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .grp { margin: 18px 0 8px; }
    .li-title .pill { margin-left: 6px; }
    .brand-grid { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); }
    @media (min-width: 1000px) { .brand-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
    .colours { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); }
    .colour { display: flex; align-items: center; gap: 8px; cursor: pointer; }
    .colour input { width: 34px; height: 30px; padding: 0; border: 1px solid var(--line); border-radius: 8px; background: none; flex: none; }
  `],
})
export class EmailsPage {
  readonly data = inject(EmailDataService);
  private ui = inject(UiService);

  readonly total = TEMPLATES.length;
  readonly colours = COLOURS;
  readonly brandOpen = signal(false);
  readonly savingBrand = signal(false);
  readonly brand = signal<EmailBrand>({ ...DEFAULT_BRAND });
  readonly usage = signal<EmailUsage | null>(null);
  readonly usageError = signal(false);

  // ---- email caps (Change limits)
  readonly limitsOpen = signal(false);
  readonly savingLimits = signal(false);
  readonly limDaily = signal(300);
  readonly limMonthly = signal(3000);
  readonly limitError = signal('');
  readonly limitMax = computed(() => ({ daily: this.usage()?.dailyCeiling || 1000, monthly: this.usage()?.monthlyCeiling || 10000 }));

  openLimits(u: EmailUsage): void {
    this.limDaily.set(u.dailyLimit);
    this.limMonthly.set(u.monthlyLimit);
    this.limitError.set('');
    this.limitsOpen.set(true);
  }

  async saveLimits(): Promise<void> {
    const d = Math.floor(this.limDaily()), m = Math.floor(this.limMonthly()), max = this.limitMax();
    if (!(d >= 1 && d <= max.daily)) { this.limitError.set('Per day must be between 1 and ' + max.daily + '.'); return; }
    if (!(m >= 1 && m <= max.monthly)) { this.limitError.set('Per month must be between 1 and ' + max.monthly + '.'); return; }
    if (m < d) { this.limitError.set("Per month can't be lower than per day."); return; }
    this.savingLimits.set(true);
    const r = await this.data.setLimits(d, m);
    this.savingLimits.set(false);
    if (!r.ok) { this.limitError.set(r.error || 'Could not save the limits.'); return; }
    this.limitsOpen.set(false);
    this.ui.toast('Email limits saved: ' + d + ' a day, ' + m + ' a month', 'ok');
    void this.loadUsage();
  }

  readonly groups = computed(() => {
    const saved = this.data.templates();
    return (['Orders', 'Customers', 'Shop inbox'] as const).map((name) => ({
      name,
      rows: TEMPLATES.filter((t) => t.group === name).map((t) => ({ ...t, saved: saved.get(t.key) || null })),
    }));
  });

  readonly customised = computed(() => TEMPLATES.filter((t) => this.data.templates().has(t.key)).length);

  readonly brandPreview = computed(() =>
    renderEmail(defaultTemplate('welcome')!, sampleVars('welcome', SITE_URL), { brand: this.brand() }));

  constructor() {
    this.data.start();
    void this.loadUsage();
  }

  async loadUsage(): Promise<void> {
    const u = await this.data.usage();
    this.usage.set(u);
    this.usageError.set(!u);
  }

  /** Rough SES cost: US$0.10 per 1,000 emails at ~R18 per US$. */
  cost(emails: number): string {
    const r = (emails / 1000) * 0.1 * 18;
    return 'R' + (r < 10 ? r.toFixed(2) : Math.round(r).toString());
  }

  /** The last block, when it happened in the past 7 days. */
  recentBlock(u: EmailUsage): EmailUsage['lastBlocked'] {
    const b = u.lastBlocked;
    return b && b.at > Date.now() - 7 * 24 * 3600 * 1000 ? b : null;
  }

  defaults(): EmailBrand {
    return { ...DEFAULT_BRAND };
  }

  openBrand(): void {
    this.brand.set(resolveBrand(this.data.brand()));
    this.brandOpen.set(true);
  }

  setBrand(key: BrandKey, ev: Event): void {
    const v = (ev.target as HTMLInputElement).value;
    this.brand.update((b) => ({ ...b, [key]: key === 'logoWidth' ? Number(v) || b.logoWidth : v }));
  }

  async saveBrand(): Promise<void> {
    const b = this.brand();
    if (b.logoUrl && !/^https:\/\//i.test(b.logoUrl)) { this.ui.toast('The logo must be an https:// image link.', 'err'); return; }
    // Store only what differs from the Kauā defaults.
    const diff: Partial<EmailBrand> = {};
    for (const k of Object.keys(DEFAULT_BRAND) as BrandKey[]) {
      if (b[k] !== DEFAULT_BRAND[k]) (diff as Record<string, unknown>)[k] = b[k];
    }
    this.savingBrand.set(true);
    try {
      await this.data.saveBrand(diff);
      this.brandOpen.set(false);
      this.ui.toast('Brand saved', 'ok');
    } catch {
      this.ui.toast('Could not save. Check your connection.', 'err');
    } finally {
      this.savingBrand.set(false);
    }
  }
}
