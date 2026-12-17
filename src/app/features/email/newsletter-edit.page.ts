import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { UiService } from '../../core/ui.service';
import { IconComponent } from '../../icon.component';
import { LoaderComponent } from '../../shared/loader.component';
import { LottieComponent } from '../../shared/lottie.component';
import { SheetComponent } from '../../shared/sheet.component';
import { EmailDataService, EmailKind, MAX_PICKED, Newsletter, NewsletterAudience, PickedRecipient } from './email-data.service';
import { ShopAdminService } from '../../shop-admin.service';
import { BlockEditorComponent } from './block-editor.component';
import { EmailPreviewComponent } from './email-preview.component';
import { VarInserter } from './var-inserter';
import { NL_STATUS } from './newsletters.page';
import {
  EmailBlock, EmailTemplate, NEWSLETTER_VARIABLES, SITE_URL, VARIABLES, normalizeTemplate, renderEmail, sampleVars,
} from './render';

function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }

/** Local "YYYY-MM-DDTHH:mm" for <input type="datetime-local">. */
function localInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

/** /emails/newsletters/:id — write, preview, test and send a newsletter. */
@Component({
  standalone: true,
  imports: [
    RouterLink, DatePipe, IconComponent, LoaderComponent, LottieComponent, SheetComponent, BlockEditorComponent, EmailPreviewComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './newsletter-edit.page.html',
  styleUrl: './email-editor.scss',
})
export class NewsletterEditPage {
  readonly id = input<string>();
  /** From the route: 'custom' for /emails/custom/:id (one-off emails to everyone or chosen customers). */
  readonly kind = input<EmailKind>('newsletter');
  readonly custom = computed(() => this.kind() === 'custom');
  readonly base = computed(() => (this.custom() ? '/emails/custom' : '/emails/newsletters'));
  readonly noun = computed(() => (this.custom() ? 'email' : 'newsletter'));

  readonly data = inject(EmailDataService);
  private ui = inject(UiService);
  private router = inject(Router);

  readonly statusInfo = NL_STATUS;
  readonly nl = computed<Newsletter | null>(() => this.data.newsletters().find((n) => n.id === this.id()) || null);
  readonly notFound = computed(() => this.data.newslettersLoaded() && !this.nl());
  readonly locked = computed(() => this.nl()?.status === 'sent' || this.nl()?.status === 'sending');
  readonly subscriberCount = computed(() => this.data.subscribers().length);

  // ---- Who it goes to: all subscribers, or customers picked by hand ----
  private shop = inject(ShopAdminService);
  readonly audience = signal<NewsletterAudience>('subscribers');
  readonly picked = signal<Map<string, string>>(new Map());
  readonly pickerOpen = signal(false);
  readonly pickerQuery = signal('');
  readonly pickerFilter = signal<'all' | 'subscribed' | 'buyers' | 'picked'>('all');
  readonly maxPicked = MAX_PICKED;

  /** Every customer with an email, once per address, with what helps to choose. */
  readonly customerRows = computed(() => {
    const orders = new Map<string, number>();
    for (const o of this.shop.orders()) {
      if (o.uid && o.status !== 'cancelled' && o.status !== 'pending') orders.set(o.uid, (orders.get(o.uid) || 0) + 1);
    }
    const seen = new Set<string>();
    const rows: { uid: string; name: string; email: string; nl: 'yes' | 'no' | 'out'; orders: number }[] = [];
    for (const c of this.shop.customers()) {
      const email = String(c.email || '').trim().toLowerCase();
      if (!email || seen.has(email)) continue;
      seen.add(email);
      const n = (c as { newsletter?: boolean }).newsletter;
      rows.push({ uid: c.uid, name: String(c.name || '').trim(), email, nl: n === true ? 'yes' : n === false ? 'out' : 'no', orders: orders.get(c.uid) || 0 });
    }
    return rows.sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
  });
  readonly pickerRows = computed(() => {
    const q = this.pickerQuery().trim().toLowerCase();
    const f = this.pickerFilter();
    const picked = this.picked();
    return this.customerRows().filter((r) =>
      (f === 'all' || (f === 'subscribed' && r.nl === 'yes') || (f === 'buyers' && r.orders > 0) || (f === 'picked' && picked.has(r.uid))) &&
      (!q || r.name.toLowerCase().includes(q) || r.email.includes(q)));
  });
  /** Picked customers who never said yes to news (fine for order/account news, not for marketing). */
  readonly pickedNotOptedIn = computed(() => {
    const picked = this.picked();
    return this.customerRows().filter((r) => picked.has(r.uid) && r.nl !== 'yes').length;
  });
  readonly audienceCount = computed(() => {
    const a = this.audience();
    return a === 'selected' ? this.picked().size : a === 'all' ? this.customerRows().length : this.subscriberCount();
  });
  readonly audienceLabel = computed(() => {
    const n = this.audienceCount();
    const a = this.audience();
    return a === 'selected' ? n + ' chosen customer' + (n === 1 ? '' : 's')
      : a === 'all' ? 'all ' + n + ' customer' + (n === 1 ? '' : 's')
      : n + ' subscriber' + (n === 1 ? '' : 's');
  });

  setAudience(a: NewsletterAudience): void {
    if (this.locked() || this.audience() === a) return;
    this.audience.set(a);
    this.touch();
    if (a === 'selected' && this.picked().size === 0) this.openPicker();
  }
  openPicker(): void {
    this.pickerQuery.set('');
    this.pickerFilter.set(this.picked().size ? 'picked' : 'all');
    this.pickerOpen.set(true);
  }
  isPicked(uid: string): boolean { return this.picked().has(uid); }
  togglePick(r: { uid: string; name: string }): void {
    if (this.locked()) return;
    const m = new Map(this.picked());
    if (m.has(r.uid)) m.delete(r.uid);
    else if (m.size >= MAX_PICKED) { this.ui.toast('You can pick up to ' + MAX_PICKED + ' customers per email.', 'info'); return; }
    else m.set(r.uid, r.name);
    this.picked.set(m);
    this.touch();
  }
  pickAllShown(): void {
    const m = new Map(this.picked());
    for (const r of this.pickerRows()) { if (m.size >= MAX_PICKED) break; m.set(r.uid, r.name); }
    this.picked.set(m);
    this.touch();
  }
  clearShown(): void {
    const m = new Map(this.picked());
    for (const r of this.pickerRows()) m.delete(r.uid);
    this.picked.set(m);
    this.touch();
  }
  private pickedList(): PickedRecipient[] {
    return [...this.picked()].map(([uid, name]) => ({ uid, name: name || '' }));
  }

  /** "Sending… 40 of 230 — the rest go out automatically over the next ~50 minutes" (live from the doc). */
  readonly progressText = computed(() => {
    const n = this.nl();
    if (!n || n.status !== 'sending') return '';
    const done = (n.stats?.sent ?? 0) + (n.stats?.failed ?? 0);
    const total = n.recipients ?? 0;
    const left = Math.max(0, total - done);
    const perRun = n.perRun || 40;
    const mins = Math.ceil(left / perRun) * 10;
    const when = mins <= 10 ? 'within the next 10 minutes' : 'over the next ~' + (mins < 120 ? mins + ' minutes' : Math.round(mins / 60) + ' hours');
    return 'Sending… ' + done + ' of ' + total + (left > 0 ? ' — the rest go out automatically ' + when : '') + '.';
  });

  readonly subject = signal('');
  readonly preheader = signal('');
  readonly blocks = signal<EmailBlock[]>([]);
  readonly ready = signal(false);
  readonly dirty = signal(false);
  readonly saving = signal(false);
  readonly testing = signal(false);
  readonly sending = signal(false);
  readonly scheduling = signal(false);
  readonly scheduleAt = signal('');
  readonly tab = signal<'edit' | 'preview'>('edit');
  readonly inserter = new VarInserter();
  private seededId = '';

  readonly chips = NEWSLETTER_VARIABLES.filter((p) => p !== 'unsubscribeUrl')
    .map((path) => ({ path, label: VARIABLES[path] || path, token: '{{' + path + '}}' }));

  readonly draft = computed<EmailTemplate>(() => ({ subject: this.subject(), preheader: this.preheader(), blocks: this.blocks() }));

  readonly rendered = computed(() => {
    const v = sampleVars('newsletter', SITE_URL);
    return renderEmail(this.draft(), v, { brand: this.data.brand(), unsubscribeUrl: SITE_URL + '/api/newsletter/unsubscribe?t=preview' });
  });

  constructor() {
    this.data.start();
    this.data.startNewsletters();
    effect(() => {
      const n = this.nl();
      const id = this.id() || '';
      if (!n || this.seededId === id) return;
      this.seededId = id;
      this.subject.set(n.subject || '');
      this.preheader.set(n.preheader || '');
      this.blocks.set(clone(n.blocks || []));
      this.audience.set(n.audience === 'selected' || n.audience === 'all' ? n.audience : n.kind === 'custom' ? 'selected' : 'subscribers');
      this.picked.set(new Map((n.pickedRecipients || []).map((p) => [p.uid, p.name || ''] as [string, string])));
      this.dirty.set(false);
      this.ready.set(true);
    });
  }

  touch(): void { this.dirty.set(true); }
  setSubject(ev: Event): void { this.subject.set((ev.target as HTMLInputElement).value); this.touch(); }
  setPreheader(ev: Event): void { this.preheader.set((ev.target as HTMLInputElement).value); this.touch(); }
  trackSubject(ev: Event): void { this.inserter.track(ev, 'Subject', (v) => { this.subject.set(v); this.touch(); }); }
  trackPreheader(ev: Event): void { this.inserter.track(ev, 'Preview text', (v) => { this.preheader.set(v); this.touch(); }); }

  insertVar(path: string): void {
    if (!this.inserter.insert(path)) this.ui.toast('Tap into a text field first, then pick the variable.', 'info');
  }

  private valid(): boolean {
    if (!normalizeTemplate(this.draft())) { this.ui.toast('Add a subject and at least one block.', 'err'); return false; }
    return true;
  }

  async save(quiet = false): Promise<boolean> {
    const id = this.id();
    if (!id || this.locked()) return false;
    this.saving.set(true);
    try {
      await this.data.saveNewsletter(id, {
        subject: this.subject(), preheader: this.preheader(), blocks: this.blocks(),
        audience: this.audience(), pickedRecipients: this.pickedList(),
      });
      this.dirty.set(false);
      if (!quiet) this.ui.toast('Saved', 'ok');
      return true;
    } catch (e) {
      console.error(e);
      this.ui.toast('Could not save. Check your connection.', 'err');
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  async sendTest(): Promise<void> {
    const to = this.data.adminEmail();
    if (!to) { this.ui.toast('Sign in with an email address to get test emails.', 'err'); return; }
    if (!this.valid()) return;
    this.testing.set(true);
    const r = await this.data.sendNewsletterTest(this.draft(), to);
    this.testing.set(false);
    this.ui.toast(r.ok ? 'Test sent to ' + to : r.error || 'Could not send the test.', r.ok ? 'ok' : 'err');
  }

  async sendAll(): Promise<void> {
    const id = this.id();
    const n = this.audienceCount();
    const chosen = this.audience() === 'selected';
    if (!id || this.locked()) return;
    if (!this.valid()) return;
    if (n === 0) {
      this.ui.toast(chosen ? 'Pick at least one customer first.' : 'No subscribers yet — customers opt in at sign-up or checkout.', 'info');
      if (chosen) this.openPicker();
      return;
    }
    const ok = await this.ui.confirm({
      title: 'Send to ' + this.audienceLabel() + '?',
      message: '“' + this.subject() + '” goes out now to ' + (chosen
        ? 'the ' + n + ' customer' + (n === 1 ? '' : 's') + ' you picked, at the email on their account'
        : this.audience() === 'all' ? 'every customer with an account (' + n + '), at the email on their account'
        : n + ' customer' + (n === 1 ? '' : 's') + ' who said yes to news') +
        '. Each email has its own unsubscribe link. This can’t be undone.',
      confirmLabel: 'Send to ' + n,
      danger: true,
    });
    if (!ok) return;
    if (this.dirty() && !(await this.save(true))) return;
    this.sending.set(true);
    const r = await this.data.sendNewsletter(id);
    this.sending.set(false);
    if (r.ok && r.status === 'sending') {
      this.ui.toast('Sending… ' + (r.sent ?? 0) + ' of ' + (r.total ?? n) + ' — the rest go out automatically.', 'ok');
    } else if (r.ok) {
      const s = r.stats;
      this.ui.toast('Sent to ' + (s?.sent ?? r.recipients ?? n) + (s?.failed ? ' · ' + s.failed + ' failed' : ''), s?.failed ? 'info' : 'ok');
    } else {
      this.ui.toast(r.error || 'Could not send the newsletter.', 'err');
    }
  }

  openSchedule(): void {
    if (!this.valid()) return;
    const at = this.nl()?.scheduledAt || Date.now() + 60 * 60 * 1000;
    this.scheduleAt.set(localInput(at));
    this.scheduling.set(true);
  }

  async schedule(): Promise<void> {
    const id = this.id();
    const at = new Date(this.scheduleAt()).getTime();
    if (!id || !Number.isFinite(at)) { this.ui.toast('Pick a date and time.', 'err'); return; }
    if (at < Date.now() + 5 * 60 * 1000) { this.ui.toast('Pick a time at least 5 minutes from now.', 'err'); return; }
    if (this.audienceCount() === 0) { this.ui.toast(this.audience() === 'selected' ? 'Pick at least one customer first.' : 'No subscribers yet.', 'info'); return; }
    try {
      await this.data.saveNewsletter(id, {
        subject: this.subject(), preheader: this.preheader(), blocks: this.blocks(), status: 'scheduled', scheduledAt: at,
        audience: this.audience(), pickedRecipients: this.pickedList(),
      });
      this.dirty.set(false);
      this.scheduling.set(false);
      this.ui.toast('Scheduled', 'ok');
    } catch {
      this.ui.toast('Could not schedule. Check your connection.', 'err');
    }
  }

  async unschedule(): Promise<void> {
    const id = this.id();
    if (!id) return;
    try {
      await this.data.saveNewsletter(id, { status: 'draft', scheduledAt: null });
      this.ui.toast('Back to draft', 'ok');
    } catch {
      this.ui.toast('Could not update. Check your connection.', 'err');
    }
  }

  async duplicate(): Promise<void> {
    try {
      const id = await this.data.createNewsletter({
        subject: this.subject() + ' (copy)', preheader: this.preheader(), blocks: clone(this.blocks()),
        audience: this.audience(), pickedRecipients: this.pickedList(), kind: this.custom() ? 'custom' : 'newsletter',
      });
      this.seededId = '';
      await this.router.navigate([this.base(), id]);
    } catch {
      this.ui.toast('Could not duplicate. Check your connection.', 'err');
    }
  }

  async remove(): Promise<void> {
    const id = this.id();
    if (!id) return;
    const ok = await this.ui.confirm({
      title: 'Delete this newsletter?', message: 'It is removed from the list. Emails already sent stay sent.',
      confirmLabel: 'Delete', danger: true,
    });
    if (!ok) return;
    try {
      await this.data.deleteNewsletter(id);
      await this.router.navigate([this.base()]);
      this.ui.toast('Deleted', 'ok');
    } catch {
      this.ui.toast('Could not delete. Check your connection.', 'err');
    }
  }
}
