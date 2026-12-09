import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';

/**
 * Live preview of a rendered email: the exact HTML the Worker sends, in a
 * sandboxed iframe (no scripts). Desktop / phone width, or the plain-text part.
 */
@Component({
  selector: 'kf-email-preview',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pv-bar">
      <div class="seg" aria-label="Preview size">
        <button type="button" [class.on]="mode() === 'desktop'" (click)="mode.set('desktop')">Desktop</button>
        <button type="button" [class.on]="mode() === 'phone'" (click)="mode.set('phone')">Phone</button>
        <button type="button" [class.on]="mode() === 'text'" (click)="mode.set('text')">Plain text</button>
      </div>
    </div>
    <div class="pv-meta">
      <div class="ellipsis"><span class="muted">Subject:</span> <strong>{{ subject() }}</strong></div>
      @if (preheader()) { <div class="ellipsis small muted">{{ preheader() }}</div> }
    </div>
    @if (mode() === 'text') {
      <pre class="pv-text">{{ text() }}</pre>
    } @else {
      <div class="pv-stage" [class.phone]="mode() === 'phone'">
        <iframe #frame title="Email preview" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                [srcdoc]="doc()" [style.height.px]="height()" (load)="fit()"></iframe>
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .pv-bar { display: flex; justify-content: center; margin-bottom: 10px; }
    .pv-meta { padding: 10px 12px; border: 1px solid var(--line); border-bottom: 0; border-radius: var(--r) var(--r) 0 0; background: var(--surface); font-size: 14px; }
    .pv-stage { border: 1px solid var(--line); border-radius: 0 0 var(--r) var(--r); background: #f4f3f0; overflow: hidden; }
    .pv-stage iframe { display: block; width: 100%; border: 0; background: #f4f3f0; min-height: 360px; }
    .pv-stage.phone { padding: 14px 0; background: var(--line-2); }
    .pv-stage.phone iframe { width: 375px; max-width: 100%; margin: 0 auto; border-radius: 18px; box-shadow: var(--shadow-1); }
    .pv-text {
      margin: 0; padding: 14px; border: 1px solid var(--line); border-radius: 0 0 var(--r) var(--r); background: var(--surface);
      white-space: pre-wrap; word-break: break-word; font-size: 13px; line-height: 1.55; max-height: 70vh; overflow: auto;
    }
  `],
})
export class EmailPreviewComponent {
  private sanitizer = inject(DomSanitizer);

  readonly html = input.required<string>();
  readonly text = input('');
  readonly subject = input('');
  readonly preheader = input('');

  readonly mode = signal<'desktop' | 'phone' | 'text'>('desktop');
  readonly height = signal(600);
  private frame = viewChild<ElementRef<HTMLIFrameElement>>('frame');

  /** Links open in a new tab instead of inside the preview. */
  readonly doc = computed(() =>
    this.sanitizer.bypassSecurityTrustHtml(this.html().replace('<head>', '<head><base target="_blank">')));

  constructor() {
    // Narrower width = taller email: measure again after switching.
    effect(() => {
      if (this.mode() !== 'text') { this.height.set(600); setTimeout(() => this.fit(), 30); }
    });
  }

  fit(): void {
    const f = this.frame()?.nativeElement;
    try {
      const h = f?.contentDocument?.body?.scrollHeight || 0;
      if (h > 0) this.height.set(Math.min(Math.max(h + 4, 360), 4000));
    } catch { /* cross-origin: keep the default height */ }
  }
}
