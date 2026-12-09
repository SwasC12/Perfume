import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ShopAdminService } from '../../shop-admin.service';
import { Order } from '../../models';
import { UiService } from '../../core/ui.service';
import { IconComponent } from '../../icon.component';
import { LoaderComponent } from '../../shared/loader.component';
import { LottieComponent } from '../../shared/lottie.component';
import { EmailDataService } from './email-data.service';
import { BlockEditorComponent } from './block-editor.component';
import { EmailPreviewComponent } from './email-preview.component';
import { VarInserter } from './var-inserter';
import {
  EmailBlock, EmailTemplate, SITE_URL, VARIABLES, Vars, defaultTemplate, normalizeTemplate, orderVars, productCard,
  renderEmail, sampleVars, templateInfo,
} from './render';

const ORDER_KEYS = ['order-receipt', 'status-paid', 'status-shipped', 'status-delivered', 'admin-new-order'];
const SAMPLE_KEYS = ['customer', 'order', 'tracking', 'product', 'reset', 'alert'];

function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }

/** /emails/:key — block editor + live preview for one system email. */
@Component({
  standalone: true,
  imports: [RouterLink, IconComponent, LoaderComponent, LottieComponent, BlockEditorComponent, EmailPreviewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './email-edit.page.html',
  styleUrl: './email-editor.scss',
})
export class EmailEditPage {
  readonly key = input<string>();

  readonly data = inject(EmailDataService);
  private shop = inject(ShopAdminService);
  private ui = inject(UiService);

  readonly info = computed(() => templateInfo(this.key() || ''));
  readonly saved = computed(() => this.data.templates().get(this.key() || '') || null);
  readonly isOrder = computed(() => ORDER_KEYS.includes(this.key() || ''));

  readonly subject = signal('');
  readonly preheader = signal('');
  readonly blocks = signal<EmailBlock[]>([]);
  readonly ready = signal(false);
  readonly dirty = signal(false);
  readonly saving = signal(false);
  readonly testing = signal(false);
  readonly tab = signal<'edit' | 'preview'>('edit');
  readonly sample = signal<'sample' | 'real'>('sample');
  readonly inserter = new VarInserter();
  private seededKey = '';

  readonly chips = computed(() => (this.info()?.variables || []).map((path) => ({ path, label: VARIABLES[path] || path, token: '{{' + path + '}}' })));

  /** Most recent online order with a customer — "real" preview data. */
  private readonly latestOrder = computed(() => {
    let best: Order | null = null;
    for (const o of this.shop.orders()) {
      if (!o.customer?.email) continue;
      if (!best || (o.createdAt || 0) > (best.createdAt || 0)) best = o;
    }
    return best;
  });

  readonly canUseReal = computed(() => (this.isOrder() && !!this.latestOrder()) || (this.key() === 'restock' && this.shop.products().length > 0));

  readonly vars = computed<Vars>(() => {
    const key = this.key() || '';
    const v = sampleVars(key, SITE_URL);
    if (this.sample() === 'real') {
      const o = this.latestOrder();
      if (this.isOrder() && o) Object.assign(v, orderVars(o, SITE_URL));
      const p = this.shop.products().find((x) => x.active !== false && !!x.imageUrl) || this.shop.products()[0];
      if (key === 'restock' && p) v['product'] = productCard(p, SITE_URL);
    }
    return v;
  });

  readonly draft = computed<EmailTemplate>(() => ({
    key: this.key(), subject: this.subject(), preheader: this.preheader(), blocks: this.blocks(),
    ...(this.saved()?.brand ? { brand: this.saved()!.brand } : {}),
  }));

  readonly rendered = computed(() => renderEmail(this.draft(), this.vars(), { brand: this.data.brand() }));

  constructor() {
    this.data.start();
    effect(() => {
      const key = this.key() || '';
      if (!this.data.loaded() || !templateInfo(key) || this.seededKey === key) return;
      const t = untracked(() => this.data.templates().get(key)) || defaultTemplate(key);
      if (!t) return;
      this.seededKey = key;
      this.load(t);
      this.dirty.set(false);
      this.ready.set(true);
    });
  }

  private load(t: EmailTemplate): void {
    const c = clone(t);
    this.subject.set(c.subject);
    this.preheader.set(c.preheader || '');
    this.blocks.set(c.blocks);
  }

  touch(): void { this.dirty.set(true); }

  setSubject(ev: Event): void { this.subject.set((ev.target as HTMLInputElement).value); this.touch(); }
  setPreheader(ev: Event): void { this.preheader.set((ev.target as HTMLInputElement).value); this.touch(); }

  trackSubject(ev: Event): void {
    this.inserter.track(ev, 'Subject', (v) => { this.subject.set(v); this.touch(); });
  }
  trackPreheader(ev: Event): void {
    this.inserter.track(ev, 'Preview text', (v) => { this.preheader.set(v); this.touch(); });
  }

  insertVar(path: string): void {
    if (!this.inserter.insert(path)) this.ui.toast('Tap into a text field first, then pick the variable.', 'info');
  }

  async save(): Promise<void> {
    const key = this.key() || '';
    const t = normalizeTemplate(this.draft());
    if (!t) { this.ui.toast('Add a subject and at least one block.', 'err'); return; }
    this.saving.set(true);
    try {
      await this.data.saveTemplate(key, this.draft());
      this.dirty.set(false);
      this.ui.toast(this.saved() ? 'Saved' : 'Saved — this email now uses your design', 'ok');
    } catch (e) {
      console.error(e);
      this.ui.toast('Could not save. Check your connection.', 'err');
    } finally {
      this.saving.set(false);
    }
  }

  async resetToDefault(): Promise<void> {
    const ok = await this.ui.confirm({
      title: 'Start from the built-in design?',
      message: 'The editor is replaced with the email the shop sends today. Nothing changes for customers until you press Save.',
      confirmLabel: 'Load built-in design',
    });
    if (!ok) return;
    const t = defaultTemplate(this.key() || '');
    if (t) { this.load(t); this.touch(); }
  }

  async removeCustom(): Promise<void> {
    const ok = await this.ui.confirm({
      title: 'Use the built-in email again?',
      message: 'Your saved design for this email is deleted and the shop goes back to its built-in email.',
      confirmLabel: 'Delete my design',
      danger: true,
    });
    if (!ok) return;
    try {
      await this.data.removeTemplate(this.key() || '');
      const t = defaultTemplate(this.key() || '');
      if (t) this.load(t);
      this.dirty.set(false);
      this.ui.toast('Back to the built-in email', 'ok');
    } catch {
      this.ui.toast('Could not delete. Check your connection.', 'err');
    }
  }

  async sendTest(): Promise<void> {
    const to = this.data.adminEmail();
    if (!to) { this.ui.toast('Sign in with an email address to get test emails.', 'err'); return; }
    if (!normalizeTemplate(this.draft())) { this.ui.toast('Add a subject and at least one block.', 'err'); return; }
    this.testing.set(true);
    const v = this.vars();
    const sampleData: Vars = {};
    for (const k of SAMPLE_KEYS) if (v[k]) sampleData[k] = v[k];
    const r = await this.data.sendTemplateTest(this.key() || '', this.draft(), sampleData, to);
    this.testing.set(false);
    this.ui.toast(r.ok ? 'Test sent to ' + to : r.error || 'Could not send the test.', r.ok ? 'ok' : 'err');
  }
}
