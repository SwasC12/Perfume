import { signal } from '@angular/core';

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * Remembers the last focused text field of an editor so a variable chip can
 * drop "{{customer.firstName}}" at the caret. Chips use (mousedown) with
 * preventDefault so the field keeps focus.
 */
export class VarInserter {
  private el: Field | null = null;
  private apply: ((value: string) => void) | null = null;
  /** Label of the field that will receive the variable. */
  readonly target = signal<string>('');

  track(ev: Event, label: string, apply: (value: string) => void): void {
    const el = ev.target as Field | null;
    if (!el || typeof el.value !== 'string') return;
    this.el = el;
    this.apply = apply;
    this.target.set(label);
  }

  forget(el: EventTarget | null): void {
    if (el && el === this.el) { this.el = null; this.apply = null; this.target.set(''); }
  }

  /** Insert `{{path}}` at the caret of the tracked field. False when none is focused. */
  insert(path: string): boolean {
    const el = this.el;
    const apply = this.apply;
    if (!el || !apply || !el.isConnected) return false;
    const token = '{{' + path + '}}';
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const next = el.value.slice(0, start) + token + el.value.slice(end);
    el.value = next;
    apply(next);
    const pos = start + token.length;
    setTimeout(() => {
      try { el.focus(); el.setSelectionRange(pos, pos); } catch { /* some inputs don't support it */ }
    });
    return true;
  }
}
