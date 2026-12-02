import { Directive, computed, inject, input, signal } from '@angular/core';
import { LongPressDirective } from './long-press.directive';

/**
 * Multi-select state for one list (one per page instance).
 *
 *   readonly sel = new SelectionModel();
 *   sel.active()  // in selection mode
 *   sel.ids()     // selected ids
 */
export class SelectionModel {
  readonly active = signal(false);
  readonly ids = signal<ReadonlySet<string>>(new Set());
  readonly count = computed(() => this.ids().size);

  has(id: string): boolean { return this.ids().has(id); }

  /** Enter selection mode (optionally with a first row selected). */
  start(id?: string): void {
    this.active.set(true);
    if (id != null) this.ids.update((s) => new Set(s).add(id));
  }

  toggle(id: string): void {
    const n = new Set(this.ids());
    if (n.has(id)) n.delete(id); else n.add(id);
    this.ids.set(n);
    // Like Android: unticking the last row leaves selection mode.
    if (!n.size) this.active.set(false);
  }

  /** Select every id given (keeps what's already selected). */
  selectAll(ids: readonly string[]): void {
    this.active.set(true);
    this.ids.update((s) => { const n = new Set(s); for (const id of ids) n.add(id); return n; });
  }

  /** Leave selection mode and forget the selection. */
  clear(): void {
    this.ids.set(new Set());
    this.active.set(false);
  }

  /** The selected items out of a list, in list order. */
  pick<T>(list: readonly T[], idOf: (x: T) => string): T[] {
    const ids = this.ids();
    return list.filter((x) => ids.has(idOf(x)));
  }
}

/**
 * Makes a row selectable: long-press starts selection mode with this row
 * selected; while selecting, taps toggle the row instead of opening it.
 * Adds `.sel-row`, `.is-selecting` and `.selected` (check circle + tint,
 * styled by SelectionBarComponent).
 *
 *   <a class="list-item" [routerLink]="…" [kfSelectRow]="sel" [selectId]="o.id">…</a>
 */
@Directive({
  selector: '[kfSelectRow]',
  standalone: true,
  hostDirectives: [LongPressDirective],
  host: {
    class: 'sel-row',
    '[class.is-selecting]': 'model().active()',
    '[class.selected]': 'model().active() && model().has(selectId())',
    '[attr.aria-selected]': 'model().active() ? model().has(selectId()) : null',
  },
})
export class SelectRowDirective {
  readonly model = input.required<SelectionModel>({ alias: 'kfSelectRow' });
  readonly selectId = input.required<string>();

  private readonly lp = inject(LongPressDirective, { self: true });

  constructor() {
    this.lp.longpress.subscribe(() => {
      const m = this.model();
      const id = this.selectId();
      if (!m.active()) m.start(id);
      else if (!m.has(id)) m.toggle(id);
    });
    this.lp.interceptTap = () => {
      const m = this.model();
      if (!m.active()) return false;
      m.toggle(this.selectId());
      return true;
    };
  }
}

/**
 * Run a bulk write one item at a time (keeps Firestore and the UI calm).
 * `progress(done, total)` is called before each item. Failures are counted, not thrown.
 */
export async function runEach<T>(
  items: readonly T[],
  fn: (item: T) => Promise<unknown> | unknown,
  progress?: (done: number, total: number) => void,
): Promise<{ ok: number; failed: number }> {
  let ok = 0;
  let failed = 0;
  for (let i = 0; i < items.length; i++) {
    progress?.(i, items.length);
    try { await fn(items[i]); ok++; } catch (e) { console.error(e); failed++; }
  }
  return { ok, failed };
}

/** "3 orders", "1 order". */
export function plural(n: number, one: string, many = one + 's'): string {
  return `${n} ${n === 1 ? one : many}`;
}
