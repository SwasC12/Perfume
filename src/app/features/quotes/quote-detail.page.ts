import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MoneyPipe, formatMoney } from '../../shared/money.pipe';
import { Router, RouterLink } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ShopAdminService } from '../../shop-admin.service';
import { UiService } from '../../core/ui.service';
import { IconComponent } from '../../icon.component';
import { SheetComponent } from '../../shared/sheet.component';
import { LottieComponent } from '../../shared/lottie.component';
import { LoaderComponent } from '../../shared/loader.component';
import { Quote, QuoteStatus, sizeOptions } from '../../models';
import {
  customerQuoteMessage, docsToPdf, ensureDocStyles, printDocs, quoteFilename, renderQuote, sendPdfToCustomer, sharePdf,
} from '../../order-docs';
import { prettyPhone } from '../pos/pos-customers';
import { QuotesService } from './quotes.service';
import { STATUS_LABEL, expiryText, quoteEditable, quoteStatus, shortDate, statusAttr, statusPill, units } from './quote-util';

type PayMethod = 'cash' | 'card';

/**
 * One quote: what was quoted, and the next step (send → accepted → paid →
 * convert to order). Converting writes the order exactly as quoted.
 */
@Component({
  standalone: true,
  imports: [RouterLink, MoneyPipe, IconComponent, SheetComponent, LoaderComponent, LottieComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './quote-detail.page.html',
  styles: [`
    .q-head-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .q-line { display: flex; align-items: flex-start; gap: 10px; padding: 10px 0; border-top: 1px solid var(--line-2); }
    .q-line:first-child { border-top: 0; }
    .q-line .li-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .q-line .q-amt { text-align: right; font-weight: 700; white-space: nowrap; }
    .q-line .q-amt s { display: block; font-size: 11.5px; font-weight: 500; }
    .q-save { font-size: 12px; font-weight: 650; color: var(--ok); }
    .q-hist { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
    .q-hist li { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; }
    .pay-method { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .pay-method button {
      display: flex; align-items: center; justify-content: center; gap: 8px; height: 54px;
      border: 2px solid var(--line); border-radius: var(--r-lg); background: var(--surface); font: 700 16px/1 var(--font); color: var(--ink-2); cursor: pointer;
    }
    .pay-method button.on { border-color: var(--primary); background: var(--primary-soft); color: var(--primary); }
    .pay-total { display: flex; flex-direction: column; align-items: center; gap: 2px; text-align: center; }
    .pay-total strong { font-size: 32px; font-weight: 800; letter-spacing: -.02em; line-height: 1.1; }
    .doc-preview { background: #fff; border: 1px solid var(--line); border-radius: var(--r); overflow: hidden; max-width: 820px; margin: 0 auto; width: 100%; }
    .more-list { display: flex; flex-direction: column; }
    .more-list .list-item { width: 100%; border: 0; border-top: 1px solid var(--line-2); background: none; font: inherit; color: inherit; text-align: left; cursor: pointer; }
    .more-list .list-item:first-child { border-top: 0; }
    .grow2 { flex: 2 !important; }
  `],
})
export class QuoteDetailPage implements OnInit, OnDestroy {
  readonly id = input<string>();
  /** ?send=1 (from "Save & send"): open the quotation straight away. */
  readonly send = input<string>();

  readonly shop = inject(ShopAdminService);
  readonly svc = inject(QuotesService);
  private ui = inject(UiService);
  private router = inject(Router);
  private sanitizer = inject(DomSanitizer);

  readonly statusLabel = STATUS_LABEL;
  readonly pill = statusPill;
  readonly attr = statusAttr;
  readonly date = shortDate;
  readonly units = units;
  readonly pretty = prettyPhone;

  readonly quote = computed<Quote | undefined>(() => {
    const id = this.id();
    return id ? this.svc.byId().get(id) : undefined;
  });
  private readonly now = signal(Date.now());
  private clock: ReturnType<typeof setInterval> | undefined;
  readonly status = computed<QuoteStatus | null>(() => {
    const q = this.quote();
    return q ? quoteStatus(q, this.now()) : null;
  });
  readonly expiry = computed(() => {
    const q = this.quote();
    return q ? expiryText(q, this.now()) : '';
  });
  readonly editable = computed(() => {
    const q = this.quote();
    return !!q && quoteEditable(q);
  });
  readonly bought = computed(() => (this.quote()?.items || []).filter((i) => !i.isGift));
  readonly giftLines = computed(() => (this.quote()?.items || []).filter((i) => i.isGift));
  readonly chargedFee = computed(() => {
    const q = this.quote();
    if (!q || q.deliveryMethod !== 'delivery') return 0;
    return Math.max(0, (Number(q.deliveryFee) || 0) - (q.promotion?.deliveryWaived || 0));
  });
  readonly history = computed(() => [...(this.quote()?.history || [])].sort((a, b) => b.at - a.at));

  /** The one next step (sticky primary button). */
  readonly primary = computed<'send' | 'pay' | 'convert' | 'order' | 'duplicate' | null>(() => {
    const q = this.quote();
    if (!q) return null;
    switch (q.status) {
      case 'draft': return 'send';
      case 'sent':
      case 'accepted':
      case 'expired': return 'pay';
      case 'paid': return 'convert';
      case 'converted': return 'order';
      case 'cancelled': return 'duplicate';
    }
  });

  readonly busy = signal<string | null>(null);
  readonly moreOpen = signal(false);
  readonly payOpen = signal(false);
  readonly payMethod = signal<PayMethod>('cash');

  // Quotation document
  readonly docOpen = signal(false);
  readonly docPreview = signal<SafeHtml | null>(null);
  private docSeq = 0;
  private autoSent = false;

  constructor() {
    effect(() => {
      const open = this.docOpen();
      const q = this.quote();
      const settings = this.shop.settings();
      if (!open || !q) { untracked(() => this.docPreview.set(null)); return; }
      const seq = ++this.docSeq;
      ensureDocStyles();
      void renderQuote(q, { settings }).then((html) => {
        if (seq === this.docSeq) this.docPreview.set(this.sanitizer.bypassSecurityTrustHtml(html));
      });
    });
    // "Save & send": open the quotation once the quote is here.
    effect(() => {
      const q = this.quote();
      if (!q || this.autoSent || !this.send()) return;
      this.autoSent = true;
      untracked(() => {
        this.docOpen.set(true);
        void this.router.navigate([], { queryParams: {}, replaceUrl: true });
      });
    });
  }

  ngOnInit(): void {
    this.svc.start();
    this.clock = setInterval(() => this.now.set(Date.now()), 60000);
  }
  ngOnDestroy(): void { clearInterval(this.clock); }

  // ---------------------------------------------------------------- send
  /** WhatsApp to the customer's phone / share sheet / print. Marks a draft as sent. */
  async docAction(action: 'whatsapp' | 'share' | 'print'): Promise<void> {
    const q = this.quote();
    if (!q || this.busy()) return;
    this.busy.set(action);
    try {
      const settings = this.shop.settings();
      const html = await renderQuote(q, { settings });
      const name = quoteFilename(q);
      const msg = customerQuoteMessage(q);
      let outcome: string;
      if (action === 'print') outcome = await printDocs([html], name, msg);
      else {
        const blob = await docsToPdf([html]);
        outcome = action === 'whatsapp' && q.customer?.phone
          ? await sendPdfToCustomer(blob, name, q.customer.phone, msg, () => this.ui.confirm({
              title: 'Attach the quote?',
              message: 'Send the quote PDF ' + q.number + ' into the WhatsApp chat with ' + (q.customer?.name || q.customer?.phone) + '?',
              confirmLabel: 'Attach PDF', cancelLabel: 'Not now',
            }))
          : await sharePdf(blob, name, msg);
      }
      if (outcome === 'cancelled') return;
      if (outcome === 'downloaded') this.ui.toast('PDF downloaded. Attach it in the WhatsApp chat', 'info');
      if (q.status === 'draft') {
        await this.svc.setStatus(q, 'sent', { sentAt: Date.now() }, action === 'print' ? 'Printed' : 'Sent to customer');
        this.ui.toast(`${q.number} marked as sent`, 'ok');
      } else if (q.status === 'sent' || q.status === 'accepted') {
        await this.svc.save(q.id, { sentAt: Date.now() }, action === 'print' ? 'Printed again' : 'Sent again', q.status);
      }
    } catch (e) {
      console.error(e);
      this.ui.toast(action === 'print' ? 'Could not print the quote' : 'Could not share the quote', 'err');
    } finally {
      this.busy.set(null);
    }
  }

  // -------------------------------------------------------------- status
  async markAccepted(): Promise<void> {
    const q = this.quote();
    if (!q || this.busy()) return;
    this.moreOpen.set(false);
    this.busy.set('accept');
    try {
      await this.svc.setStatus(q, 'accepted', { acceptedAt: Date.now() });
      this.ui.toast(`${q.number} accepted`, 'ok');
    } catch { this.ui.toast('Could not update the quote', 'err'); }
    finally { this.busy.set(null); }
  }

  openPay(): void {
    const q = this.quote();
    if (!q) return;
    this.payMethod.set(q.paymentMethod || 'cash');
    this.payOpen.set(true);
  }

  async recordPayment(): Promise<void> {
    const q = this.quote();
    if (!q || this.busy()) return;
    this.busy.set('pay');
    try {
      const m = this.payMethod();
      await this.svc.setStatus(q, 'paid', { paidAt: Date.now(), paymentMethod: m }, `Paid · ${m === 'cash' ? 'Cash' : 'Card'}`);
      this.payOpen.set(false);
      this.ui.toast(`${q.number} paid · convert it to an order to fulfil it`, 'ok');
    } catch { this.ui.toast('Could not record the payment', 'err'); }
    finally { this.busy.set(null); }
  }

  /** Short stock for the quoted lines (gifts included), as readable lines. */
  private stockProblems(q: Quote): string[] {
    const need = new Map<string, { name: string; size: string; qty: number; productId: string; sizeKey?: string }>();
    for (const i of q.items || []) {
      const k = i.productId + '|' + (i.sizeKey || '');
      const cur = need.get(k);
      if (cur) cur.qty += i.qty;
      else need.set(k, { name: i.name, size: i.size || '', qty: i.qty, productId: i.productId, sizeKey: i.sizeKey });
    }
    const products = new Map(this.shop.products().map((p) => [p.id, p]));
    const out: string[] = [];
    for (const n of need.values()) {
      const p = products.get(n.productId);
      const label = n.name + (n.size ? ' ' + n.size : '');
      if (!p) { out.push(`${label}: no longer in the catalogue`); continue; }
      const opt = sizeOptions(p).find((o) => o.key === n.sizeKey) ?? (n.sizeKey ? undefined : sizeOptions(p)[0]);
      const inStock = opt ? opt.size.inStock !== false : p.inStock !== false;
      const qty = opt ? opt.size.stockQty : p.stockQty;
      if (!inStock && qty == null) out.push(`${label}: marked out of stock`);
      else if (qty != null && Number(qty) < n.qty) out.push(`${label}: need ${n.qty}, ${Math.max(0, Number(qty))} in stock`);
    }
    return out;
  }

  async convert(): Promise<void> {
    const q = this.quote();
    if (!q || this.busy()) return;
    if (q.status !== 'paid') { this.ui.toast('Record the payment first', 'info'); return; }
    if (!navigator.onLine) { this.ui.toast('You are offline. Converting needs a connection', 'err'); return; }
    const short = this.stockProblems(q);
    const ok = await this.ui.confirm(short.length ? {
      title: 'Stock is short',
      message: `${short.join(' · ')}. Convert ${q.number} to an order anyway? Stock never goes below 0.`,
      confirmLabel: 'Convert anyway', danger: true,
    } : {
      title: `Convert ${q.number}?`,
      message: `Creates a paid order for ${q.customer?.name || 'this customer'} (${this.money(q.total)}) exactly as quoted, takes the stock and records the promotion.`,
      confirmLabel: 'Convert to order',
    });
    if (!ok) return;
    this.busy.set('convert');
    try {
      const r = await this.svc.convert(q);
      this.ui.toast(r.overLimit ? 'Order created · the promotion was over its limit (flagged on the order)' : 'Order created · ready to pack', r.overLimit ? 'info' : 'ok');
      await this.router.navigate(['/orders', r.orderId]);
    } catch (e) {
      console.error(e);
      this.ui.toast('Could not convert the quote. Try again: nothing is done twice', 'err');
    } finally {
      this.busy.set(null);
    }
  }

  async duplicate(): Promise<void> {
    const q = this.quote();
    if (!q || this.busy()) return;
    this.moreOpen.set(false);
    this.busy.set('duplicate');
    try {
      const r = await this.svc.duplicate(q);
      this.ui.toast(`Copied to ${r.number}`, 'ok');
      await this.router.navigate(['/quotes', r.id, 'edit']);
    } catch { this.ui.toast('Could not duplicate the quote', 'err'); }
    finally { this.busy.set(null); }
  }

  async cancelQuote(): Promise<void> {
    const q = this.quote();
    if (!q || this.busy()) return;
    this.moreOpen.set(false);
    const paid = q.status === 'paid';
    if (!(await this.ui.confirm({
      title: `Cancel ${q.number}?`,
      message: paid ? 'This quote is marked paid. Refund the customer yourself; cancelling only closes the quote.' : 'The quote stays in the list as cancelled.',
      confirmLabel: 'Cancel quote', cancelLabel: 'Keep', danger: true,
    }))) return;
    this.busy.set('cancel');
    try {
      await this.svc.setStatus(q, 'cancelled');
      this.ui.toast(`${q.number} cancelled`, 'ok');
    } catch { this.ui.toast('Could not cancel the quote', 'err'); }
    finally { this.busy.set(null); }
  }

  async deleteDraft(): Promise<void> {
    const q = this.quote();
    if (!q || this.busy() || q.status !== 'draft') return;
    this.moreOpen.set(false);
    if (!(await this.ui.confirm({ title: `Delete ${q.number}?`, message: 'This draft is removed for good.', confirmLabel: 'Delete', danger: true }))) return;
    this.busy.set('delete');
    try {
      await this.svc.remove(q);
      this.ui.toast(`${q.number} deleted`, 'ok');
      await this.router.navigate(['/quotes'], { replaceUrl: true });
    } catch { this.ui.toast('Could not delete the quote', 'err'); }
    finally { this.busy.set(null); }
  }

  openSend(): void { this.moreOpen.set(false); this.docOpen.set(true); }

  runPrimary(): void {
    switch (this.primary()) {
      case 'send': this.openSend(); break;
      case 'pay': this.openPay(); break;
      case 'convert': void this.convert(); break;
      case 'order': { const q = this.quote(); if (q?.orderId) void this.router.navigate(['/orders', q.orderId]); break; }
      case 'duplicate': void this.duplicate(); break;
    }
  }

  primaryLabel(): string {
    const q = this.quote();
    switch (this.primary()) {
      case 'send': return 'Send quote';
      case 'pay': return 'Record payment';
      case 'convert': return 'Convert to order';
      case 'order': return 'Open order' + (q?.orderReference ? ' ' + q.orderReference : '');
      case 'duplicate': return 'Duplicate';
      default: return '';
    }
  }

  lineTotal(price: number, qty: number, discount?: number): number { return price * qty - (discount || 0); }
  private money(v: number): string { return formatMoney(v, 2); }
  time(ms: number): string {
    return new Date(ms).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
}
