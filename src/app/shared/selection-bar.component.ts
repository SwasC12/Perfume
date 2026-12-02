import { ChangeDetectionStrategy, Component, OnDestroy, ViewEncapsulation, computed, effect, inject, input } from '@angular/core';
import { UiService } from '../core/ui.service';
import { IconComponent } from '../icon.component';
import { LoaderComponent } from './loader.component';
import { SelectionModel } from './selection';

/**
 * Bottom action bar for multi-select (long-press a row to start). Put it at
 * the end of `.page`; project the actions as `button.sel-act`:
 *
 *   <kf-selection-bar [sel]="sel" [allIds]="visibleIds()" [busy]="busy()">
 *     <button class="sel-act" (click)="markPaid()"><app-icon name="check" /> Mark paid</button>
 *     <button class="sel-act danger" (click)="remove()"><app-icon name="trash" /> Delete</button>
 *   </kf-selection-bar>
 *
 * Sits above the tab bar on phones, floats at the bottom on laptop. Android
 * back and Escape leave selection mode. Also styles selectable rows
 * (`[kfSelectRow]`): check circle + tint while selecting.
 */
@Component({
  selector: 'kf-selection-bar',
  standalone: true,
  imports: [IconComponent, LoaderComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  host: { '(document:keydown.escape)': 'onEscape($event)' },
  template: `
    @if (sel().active()) { <div class="sb-spacer" aria-hidden="true"></div> }
    <div class="sb" [class.on]="sel().active()" role="toolbar" aria-label="Selection actions" [attr.aria-hidden]="!sel().active()">
      <div class="sb-top">
        <button type="button" class="btn btn-ghost btn-icon btn-sm" (click)="sel().clear()" aria-label="Exit selection" title="Exit selection (Esc)">
          <app-icon name="x" [size]="18" />
        </button>
        <span class="sb-count" aria-live="polite">
          @if (busy()) {
            <kf-loader [size]="18" inline /> {{ busy() }}
          } @else if (sel().count()) {
            {{ sel().count() }} selected
          } @else {
            Tap {{ noun() }} to select
          }
        </span>
        @if (allIds().length > 1 || !sel().count()) {
          <button type="button" class="btn btn-ghost btn-sm" [disabled]="!!busy()" (click)="toggleAll()">
            {{ allSelected() ? 'Unselect all' : 'Select all' }}
          </button>
        }
      </div>
      <div class="sb-acts" [class.busy]="!!busy() || !sel().count()"><ng-content /></div>
    </div>
  `,
  styles: [`
    kf-selection-bar { display: contents; }
    .sb-spacer { height: 120px; }
    .sb {
      position: fixed; left: 0; right: 0; bottom: calc(var(--tabbar-h) + var(--safe-b)); z-index: 50;
      display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px;
      padding: 6px 10px 8px; background: var(--surface); border-top: 1px solid var(--line);
      box-shadow: 0 -6px 20px rgba(15, 27, 45, .08);
      transform: translateY(calc(100% + var(--tabbar-h) + var(--safe-b))); visibility: hidden;
      transition: transform .2s var(--ease), visibility 0s linear .2s;
    }
    .sb.on { transform: none; visibility: visible; transition: transform .22s var(--ease), visibility 0s; }
    .sb-top { display: flex; align-items: center; gap: 6px; flex: 1 1 auto; min-width: 0; }
    .sb-count { flex: 1; min-width: 0; font-weight: 700; font-size: 15px; display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sb-acts { display: flex; gap: 4px; flex: 1 1 100%; overflow-x: auto; scrollbar-width: none; }
    .sb-acts::-webkit-scrollbar { display: none; }
    .sb-acts.busy { opacity: .5; pointer-events: none; }
    .sel-act {
      flex: 1 0 auto; min-width: 66px; min-height: 52px; padding: 6px 8px;
      display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
      border: 0; border-radius: var(--r); background: none; color: var(--ink, inherit); cursor: pointer;
      font: 600 11.5px/1.1 var(--font); white-space: nowrap;
    }
    .sel-act:hover { background: var(--surface-2); }
    .sel-act:active { background: var(--surface-3); }
    .sel-act:disabled { opacity: .45; pointer-events: none; }
    .sel-act.danger { color: var(--danger); }
    @media (min-width: 768px) {
      .sb-spacer { height: 84px; }
      .sb-acts { flex: 0 1 auto; }
      .sel-act { flex: 0 0 auto; flex-direction: row; min-height: 38px; gap: 6px; padding: 0 12px; font-size: 13.5px; }
    }
    @media (min-width: 1200px) {
      .sb {
        left: calc(var(--sidebar-w) + 24px); right: 24px; bottom: 16px;
        border: 1px solid var(--line); border-radius: var(--r-lg); padding: 8px 10px;
        box-shadow: var(--shadow-3, 0 10px 30px rgba(15, 27, 45, .18));
        transform: translateY(calc(100% + 24px));
      }
      .sb.on { transform: none; }
    }

    /* Selectable rows ([kfSelectRow]) */
    .sel-row.is-selecting { cursor: pointer; }
    .sel-row.is-selecting::before {
      content: ''; flex: none; width: 22px; height: 22px; border-radius: 50%; box-sizing: border-box;
      border: 2px solid #B8C4D4; background: var(--surface) center / 14px no-repeat;
    }
    .sel-row.is-selecting.selected::before {
      border-color: var(--primary);
      background-color: var(--primary);
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='20 6 9 17 4 12'/%3E%3C/svg%3E");
    }
    .sel-row.selected.selected, .list-item.sel-row.selected:hover { background: var(--primary-soft); }
    tr.sel-row.is-selecting::before { content: none; }
    tr.sel-row.is-selecting > td:first-child { position: relative; padding-left: 46px; }
    tr.sel-row.is-selecting > td:first-child::before {
      content: ''; position: absolute; left: 14px; top: 50%; margin-top: -11px; width: 22px; height: 22px;
      border-radius: 50%; box-sizing: border-box; border: 2px solid #B8C4D4; background: var(--surface) center / 14px no-repeat;
    }
    tr.sel-row.selected > td { background: var(--primary-soft); }
    tr.sel-row.selected > td:first-child::before {
      border-color: var(--primary); background-color: var(--primary);
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='20 6 9 17 4 12'/%3E%3C/svg%3E");
    }
    @media (prefers-reduced-motion: reduce) { .sb, .sb.on { transition: none; } }
  `],
})
export class SelectionBarComponent implements OnDestroy {
  private readonly ui = inject(UiService);

  readonly sel = input.required<SelectionModel>();
  /** Ids "Select all" selects (usually the rows currently shown). */
  readonly allIds = input<readonly string[]>([]);
  /** Busy caption (e.g. "Deleting 3 of 8…"); shows the perfume loader and locks the actions. */
  readonly busy = input<string | null>(null);
  /** "Tap orders to select" while nothing is selected yet. */
  readonly noun = input('rows');

  readonly allSelected = computed(() => {
    const ids = this.sel().ids();
    const all = this.allIds();
    return all.length > 0 && all.every((id) => ids.has(id));
  });

  private unregister: (() => void) | null = null;

  constructor() {
    // Android back / browser back leaves selection mode first.
    effect(() => {
      const sel = this.sel();
      const on = sel.active();
      if (on && !this.unregister) {
        this.unregister = this.ui.pushOverlay(() => { this.unregister = null; sel.clear(); });
      } else if (!on && this.unregister) {
        this.unregister();
        this.unregister = null;
      }
    });
  }

  toggleAll(): void {
    if (this.allSelected()) this.sel().clear();
    else this.sel().selectAll(this.allIds());
  }

  onEscape(ev: Event): void {
    if (!this.sel().active() || this.busy()) return;
    // A confirm / sheet on top closes first; otherwise this leaves selection mode.
    if (this.ui.closeTopOverlay()) ev.preventDefault();
  }

  ngOnDestroy(): void {
    this.unregister?.();
    this.unregister = null;
  }
}
