import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { UiService } from '../../core/ui.service';
import { IconComponent } from '../../icon.component';
import { LoaderComponent } from '../../shared/loader.component';
import { LottieComponent } from '../../shared/lottie.component';
import { EmailDataService, EmailKind, Newsletter, NewsletterStatus } from './email-data.service';
import { defaultCustomEmail, defaultNewsletter } from './render';

export const NL_STATUS: Record<NewsletterStatus, { label: string; cls: string }> = {
  draft: { label: 'draft', cls: 'pill' },
  scheduled: { label: 'scheduled', cls: 'pill info' },
  sending: { label: 'sending…', cls: 'pill warn' },
  sent: { label: 'sent', cls: 'pill ok' },
};

/** /emails/newsletters — drafts, scheduled and sent newsletters. */
@Component({
  standalone: true,
  imports: [RouterLink, DatePipe, IconComponent, LoaderComponent, LottieComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="page">
  <header class="page-head compact">
    <div>
      <a class="back" routerLink="/emails"><app-icon name="chevron-left" [size]="16" /> Emails</a>
      @if (custom()) {
        <h1 class="page-title">Custom emails</h1>
        <p class="page-sub">Your own emails, like an apology or a notice, to every customer or the ones you choose.</p>
      } @else {
        <h1 class="page-title">Newsletters</h1>
        <p class="page-sub">{{ data.subscribers().length }} subscriber{{ data.subscribers().length === 1 ? '' : 's' }} (customers who said yes to news)</p>
      }
    </div>
    <div class="page-actions">
      <button type="button" class="btn btn-primary" (click)="create()" [disabled]="creating()">
        @if (creating()) { <kf-loader [size]="18" inline /> } @else { <app-icon name="plus" [size]="16" /> }
        {{ custom() ? 'New email' : 'New newsletter' }}
      </button>
    </div>
  </header>

  <div class="chips">
    @for (f of filters; track f.key) {
      <button type="button" class="chip" [class.on]="filter() === f.key" (click)="filter.set(f.key)">{{ f.label }} <span class="n">{{ count(f.key) }}</span></button>
    }
  </div>

  @if (!data.newslettersLoaded()) {
    <kf-loader label="Loading…" />
  } @else if (rows().length === 0) {
    <div class="card"><div class="empty">
      <kf-lottie class="empty-anim" name="empty" [size]="104" loop />
      <h3>{{ filter() !== 'all' ? 'Nothing here' : custom() ? 'No custom emails yet' : 'No newsletters yet' }}</h3>
      @if (custom()) {
        <p>Design an email, preview it, send yourself a test, then send it to everyone or just the customers you pick. Keep a design as a draft and use Duplicate to send it again later.</p>
      } @else {
        <p>Write one with products from the shop, preview it, send yourself a test, then send it to your subscribers.</p>
      }
      <button type="button" class="btn btn-primary" (click)="create()">{{ custom() ? 'New email' : 'New newsletter' }}</button>
    </div></div>
  } @else {
    <div class="list">
      @for (n of rows(); track n.id) {
        <a class="list-item" [routerLink]="[base(), n.id]">
          <div class="li-main">
            <span class="li-title"><span class="ellipsis">{{ n.subject || 'Untitled' }}</span> <span [class]="status[n.status].cls">{{ status[n.status].label }}</span></span>
            <span class="li-sub">
              @switch (n.status) {
                @case ('sent') { Sent {{ n.sentAt | date: 'd MMM y, HH:mm' }} · {{ n.stats?.sent ?? n.recipients ?? 0 }} handed to Amazon SES{{ n.stats?.failed ? ' · ' + n.stats!.failed + ' failed' : '' }} }
                @case ('scheduled') { Goes out {{ n.scheduledAt | date: 'd MMM y, HH:mm' }} }
                @case ('sending') { Sending… {{ (n.stats?.sent ?? 0) + (n.stats?.failed ?? 0) }} of {{ n.recipients ?? 0 }} }
                @default { Edited {{ n.updatedAt | date: 'd MMM, HH:mm' }} · {{ n.blocks.length }} block{{ n.blocks.length === 1 ? '' : 's' }} }
              }
            </span>
          </div>
          <div class="li-end"><app-icon name="chevron-right" [size]="16" /></div>
        </a>
      }
    </div>
  }
</div>
  `,
})
export class NewslettersPage {
  /** From the route: 'custom' for /emails/custom. */
  readonly kind = input<EmailKind>('newsletter');
  readonly custom = computed(() => this.kind() === 'custom');
  readonly base = computed(() => (this.custom() ? '/emails/custom' : '/emails/newsletters'));
  /** This list's emails only (newsletters and custom emails share the collection). */
  private readonly mine = computed(() => this.data.newsletters().filter((n) => (n.kind === 'custom') === this.custom()));
  readonly data = inject(EmailDataService);
  private ui = inject(UiService);
  private router = inject(Router);

  readonly status = NL_STATUS;
  readonly creating = signal(false);
  readonly filter = signal<'all' | NewsletterStatus>('all');
  readonly filters: { key: 'all' | NewsletterStatus; label: string }[] = [
    { key: 'all', label: 'All' }, { key: 'draft', label: 'Drafts' }, { key: 'scheduled', label: 'Scheduled' }, { key: 'sent', label: 'Sent' },
  ];

  readonly rows = computed<Newsletter[]>(() => {
    const f = this.filter();
    return this.mine().filter((n) => f === 'all' || n.status === f);
  });

  constructor() {
    this.data.start();
    this.data.startNewsletters();
  }

  count(key: 'all' | NewsletterStatus): number {
    return key === 'all' ? this.mine().length : this.mine().filter((n) => n.status === key).length;
  }

  async create(): Promise<void> {
    this.creating.set(true);
    try {
      const id = await this.data.createNewsletter(this.custom()
        ? { ...defaultCustomEmail(), kind: 'custom', audience: 'selected', pickedRecipients: [] }
        : defaultNewsletter());
      await this.router.navigate([this.base(), id]);
    } catch (e) {
      console.error(e);
      this.ui.toast('Could not create the email. Check your connection.', 'err');
    } finally {
      this.creating.set(false);
    }
  }
}
