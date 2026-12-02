import { Directive, ElementRef, OnDestroy, inject, input, output } from '@angular/core';
import { SoundManager } from '../sound/sound-manager';

const HOLD_MS = 450;
const MOVE_PX = 8;

/**
 * Native-style long press on any element.
 *
 *   <a class="list-item" kfLongPress (longpress)="sel.start(o.id)">…</a>
 *
 * - Touch / pen / mouse: hold ~450 ms without moving more than 8 px.
 * - Scrolling (or the browser taking over the gesture) cancels it.
 * - Laptop: right-click (contextmenu) counts as a long press.
 * - A light haptic tick when it fires, and the click that follows the
 *   long press is swallowed so the row doesn't also open.
 *
 * `interceptTap` (set by SelectRowDirective) lets another directive take over
 * plain taps, e.g. toggle a row in selection mode instead of navigating.
 */
@Directive({
  selector: '[kfLongPress]',
  standalone: true,
})
export class LongPressDirective implements OnDestroy {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** Turn the gesture off without removing the attribute. */
  readonly kfLongPressDisabled = input(false);
  readonly longpress = output<Event>();

  /** Return true to swallow a plain tap (no long press involved). */
  interceptTap: ((ev: MouseEvent) => boolean) | null = null;

  private timer: ReturnType<typeof setTimeout> | undefined;
  private resetTimer: ReturnType<typeof setTimeout> | undefined;
  private startX = 0;
  private startY = 0;
  private pointerId: number | null = null;
  /** The current press already fired: swallow the click / context menu that follows. */
  private fired = false;

  private readonly onDown = (ev: PointerEvent) => {
    this.fired = false;
    clearTimeout(this.resetTimer);
    this.cancel();
    if (this.kfLongPressDisabled() || !ev.isPrimary || ev.button !== 0) return;
    this.pointerId = ev.pointerId;
    this.startX = ev.clientX;
    this.startY = ev.clientY;
    window.addEventListener('scroll', this.onScroll, { capture: true, passive: true });
    this.timer = setTimeout(() => this.fire(ev), HOLD_MS);
  };

  private readonly onMove = (ev: PointerEvent) => {
    if (this.pointerId !== ev.pointerId || this.timer === undefined) return;
    if (Math.abs(ev.clientX - this.startX) > MOVE_PX || Math.abs(ev.clientY - this.startY) > MOVE_PX) this.cancel();
  };

  private readonly onEnd = () => {
    this.cancel();
    // No click may follow (Android often skips it after a long press): forget after a moment.
    if (this.fired) this.resetTimer = setTimeout(() => (this.fired = false), 800);
  };

  private readonly onScroll = () => this.cancel();

  private readonly onContextMenu = (ev: MouseEvent) => {
    if (this.kfLongPressDisabled()) return;
    // Long press on touch also raises the browser's context menu / link preview: block it.
    ev.preventDefault();
    if (!this.fired) this.fire(ev);
  };

  private readonly onClick = (ev: MouseEvent) => {
    if (this.fired) {
      this.fired = false;
      this.swallow(ev);
      return;
    }
    if (this.interceptTap?.(ev)) this.swallow(ev);
  };

  constructor() {
    const s = this.el.style;
    s.setProperty('-webkit-touch-callout', 'none');
    s.setProperty('-webkit-user-select', 'none');
    s.setProperty('user-select', 'none');
    this.el.addEventListener('pointerdown', this.onDown);
    this.el.addEventListener('pointermove', this.onMove, { passive: true });
    this.el.addEventListener('pointerup', this.onEnd);
    this.el.addEventListener('pointercancel', this.onEnd);
    this.el.addEventListener('pointerleave', this.onEnd);
    this.el.addEventListener('contextmenu', this.onContextMenu);
    // Capture: runs before routerLink / (click) handlers on the element and its children.
    this.el.addEventListener('click', this.onClick, true);
  }

  ngOnDestroy(): void {
    this.cancel();
    clearTimeout(this.resetTimer);
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointermove', this.onMove);
    this.el.removeEventListener('pointerup', this.onEnd);
    this.el.removeEventListener('pointercancel', this.onEnd);
    this.el.removeEventListener('pointerleave', this.onEnd);
    this.el.removeEventListener('contextmenu', this.onContextMenu);
    this.el.removeEventListener('click', this.onClick, true);
  }

  private fire(ev: Event): void {
    this.cancel();
    this.fired = true;
    SoundManager.feedback('select');
    this.longpress.emit(ev);
  }

  private cancel(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.pointerId = null;
    window.removeEventListener('scroll', this.onScroll, { capture: true });
  }

  private swallow(ev: Event): void {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    ev.stopPropagation();
  }
}
