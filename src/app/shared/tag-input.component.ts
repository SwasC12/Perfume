import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { IconComponent } from '../icon.component';

/** Trim, collapse spaces, drop empties and case-insensitive duplicates (first spelling wins). */
export function cleanTags(list: readonly unknown[] | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list || []) {
    const t = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const k = t.toLowerCase();
    if (!t || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/**
 * Every tag used across products, most used first, one spelling per tag
 * (the most common one), case-insensitive.
 */
export function tagCatalogue(products: readonly { tags?: string[] | null }[]): { tag: string; n: number }[] {
  const byKey = new Map<string, { n: number; spell: Map<string, number> }>();
  for (const p of products) {
    for (const t of cleanTags(p.tags)) {
      const k = t.toLowerCase();
      const e = byKey.get(k) ?? { n: 0, spell: new Map<string, number>() };
      e.n++;
      e.spell.set(t, (e.spell.get(t) || 0) + 1);
      byKey.set(k, e);
    }
  }
  return [...byKey.values()]
    .map((e) => ({ tag: [...e.spell.entries()].sort((a, b) => b[1] - a[1])[0][0], n: e.n }))
    .sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag));
}

/**
 * Chip input for free-form tags. Type and press Enter / comma to add; tap a
 * suggestion (existing tags) to add it; tap × on a chip to remove it.
 * Two-way bound: `[(tags)]="list"`.
 */
@Component({
  selector: 'kf-tag-input',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ti" (click)="box.focus()">
      @for (t of tags(); track t.toLowerCase()) {
        <span class="ti-chip">{{ t }}
          <button type="button" (click)="remove(t); $event.stopPropagation()" [attr.aria-label]="'Remove ' + t"><app-icon name="x" [size]="12" /></button>
        </span>
      }
      <input #box type="text" [id]="inputId()" [value]="text()" autocomplete="off" enterkeyhint="done"
             [placeholder]="tags().length ? 'Add tag…' : placeholder()" aria-label="Add a tag"
             (input)="onInput(box.value)" (keydown)="onKey($event, box)" (blur)="commit(box)" />
    </div>
    @if (matches().length) {
      <div class="ti-sugg" aria-label="Suggestions">
        @for (s of matches(); track s) {
          <button type="button" class="chip" (mousedown)="$event.preventDefault()" (click)="add(s); box.value = ''; text.set('')">+ {{ s }}</button>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 6px; }
    .ti {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-height: var(--control-h, 44px);
      padding: 5px 8px; border: 1px solid var(--line); border-radius: var(--r); background: var(--surface); cursor: text;
    }
    .ti:focus-within { border-color: var(--primary); box-shadow: 0 0 0 3px var(--primary-soft); }
    .ti input { flex: 1; min-width: 90px; border: 0 !important; box-shadow: none !important; padding: 4px !important; min-height: 30px !important; background: none !important; }
    .ti-chip {
      display: inline-flex; align-items: center; gap: 2px; height: 28px; padding: 0 4px 0 10px; border-radius: 99px;
      background: var(--primary-soft); color: var(--primary); font: 650 13px/1 var(--font);
    }
    .ti-chip button { width: 22px; height: 22px; border: 0; border-radius: 50%; background: none; color: inherit; display: grid; place-items: center; cursor: pointer; }
    .ti-sugg { display: flex; flex-wrap: wrap; gap: 6px; }
    .ti-sugg .chip { height: 28px; padding: 0 10px; font-size: 12.5px; }
  `],
})
export class TagInputComponent {
  readonly tags = model<string[]>([]);
  /** Existing tags to suggest (any spelling; matched case-insensitively). */
  readonly suggestions = input<string[]>([]);
  readonly placeholder = input('e.g. Bestseller, Oud, Summer');
  readonly inputId = input<string | null>(null);

  readonly text = signal('');

  readonly matches = computed(() => {
    const have = new Set(this.tags().map((t) => t.toLowerCase()));
    const q = this.text().trim().toLowerCase();
    return this.suggestions()
      .filter((s) => !have.has(s.toLowerCase()) && (!q || s.toLowerCase().includes(q)))
      .slice(0, q ? 8 : 10);
  });

  onInput(v: string): void {
    if (v.includes(',')) {
      const parts = v.split(',');
      for (const p of parts.slice(0, -1)) this.add(p);
      this.text.set(parts[parts.length - 1]);
      return;
    }
    this.text.set(v);
  }

  onKey(ev: KeyboardEvent, box: HTMLInputElement): void {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      this.commit(box);
    } else if (ev.key === 'Backspace' && !box.value && this.tags().length) {
      this.tags.set(this.tags().slice(0, -1));
    }
  }

  commit(box: HTMLInputElement): void {
    if (box.value.trim()) this.add(box.value);
    box.value = '';
    this.text.set('');
  }

  add(raw: string): void {
    const t = String(raw).replace(/\s+/g, ' ').trim();
    if (!t) return;
    // Reuse the existing spelling of a known tag ("bestseller" → "Bestseller").
    const known = this.suggestions().find((s) => s.toLowerCase() === t.toLowerCase());
    this.tags.set(cleanTags([...this.tags(), known ?? t]));
  }

  remove(t: string): void {
    this.tags.set(this.tags().filter((x) => x.toLowerCase() !== t.toLowerCase()));
  }
}
