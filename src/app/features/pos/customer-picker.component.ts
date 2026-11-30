import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, ViewChild, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ShopAdminService } from '../../shop-admin.service';
import { SheetComponent } from '../../shared/sheet.component';
import { IconComponent } from '../../icon.component';
import { DirEntry, PosCustomer, ago, buildDirectory, phoneIntl, prettyPhone, searchDirectory } from './pos-customers';

/**
 * Optional "who is buying" lookup for the till. Search by phone (any SA
 * form: 082…, +27 82…), name or email over customer profiles and past
 * buyers; or quick-add a new customer (name + phone, stored on the order).
 */
@Component({
  selector: 'kf-pos-customer-picker',
  standalone: true,
  imports: [FormsModule, SheetComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <kf-sheet [title]="adding() ? 'New customer' : 'Customer'" [subtitle]="adding() ? 'Saved on this sale' : 'Optional · search by phone, name or email'" (closed)="closed.emit()">
      @if (!adding()) {
        <div class="cp-search">
          <div class="search">
            <app-icon name="search" [size]="16" />
            <input #q type="search" autocomplete="off" enterkeyhint="search" aria-label="Search customers"
                   [attr.inputmode]="mode() === 'phone' ? 'tel' : 'text'"
                   [placeholder]="mode() === 'phone' ? 'Phone number…' : 'Name or email…'"
                   [ngModel]="query()" (ngModelChange)="query.set($event)" (keyup.enter)="enterPick()" />
          </div>
          <div class="seg" role="radiogroup" aria-label="Keyboard">
            <button type="button" [class.on]="mode() === 'phone'" (click)="setMode('phone')" aria-label="Phone keypad">123</button>
            <button type="button" [class.on]="mode() === 'text'" (click)="setMode('text')" aria-label="Letters keyboard">Abc</button>
          </div>
        </div>
        <div class="cp-results">
          @if (!query().trim() && results().length) { <p class="section-title muted cp-lbl">Recent customers</p> }
          @for (c of results(); track c.id) {
            <button type="button" class="cp-row" (click)="pick(c)">
              <span class="avatar">{{ initials(c) }}</span>
              <span class="li-main">
                <span class="li-title ellipsis">{{ c.name || 'No name' }}</span>
                <span class="li-sub ellipsis">{{ c.intl ? pretty(c.phone) : '' }}{{ c.intl && c.email ? ' · ' : '' }}{{ c.email }}</span>
              </span>
              <span class="li-end">
                <span class="tiny bold">{{ c.orders }} order{{ c.orders === 1 ? '' : 's' }}</span>
                @if (c.lastAt) { <span class="tiny muted">{{ ago(c.lastAt) }}</span> }
              </span>
            </button>
          } @empty {
            @if (query().trim()) {
              <p class="muted small center cp-none">No customer matches “{{ query().trim() }}”.</p>
            } @else {
              <p class="muted small center cp-none">Type a phone number to find a customer.</p>
            }
          }
        </div>
      } @else {
        <div class="form stack-sm">
          <div class="field">
            <label for="cp-name">Name</label>
            <input id="cp-name" #nameBox type="text" autocomplete="off" enterkeyhint="next" [(ngModel)]="newName" placeholder="e.g. Thandi" />
          </div>
          <div class="field">
            <label for="cp-phone">Phone</label>
            <input id="cp-phone" type="tel" inputmode="tel" autocomplete="off" enterkeyhint="done" [(ngModel)]="newPhone" placeholder="e.g. 082 123 4567" (keyup.enter)="addNew()" />
            @if (newPhone.trim() && !phoneOk()) { <span class="error">Check the number (at least 9 digits).</span> }
          </div>
        </div>
      }
      <ng-container sheet-actions>
        @if (!adding()) {
          <button type="button" class="btn" (click)="closed.emit()">Skip</button>
          <button type="button" class="btn btn-primary grow2" (click)="startAdd()"><app-icon name="plus" [size]="16" /> New customer</button>
        } @else {
          <button type="button" class="btn" (click)="adding.set(false)">Back</button>
          <button type="button" class="btn btn-primary grow2" (click)="addNew()" [disabled]="!newName.trim() && !phoneOk()">Add to sale</button>
        }
      </ng-container>
    </kf-sheet>
  `,
  styles: [`
    .cp-search { display: flex; gap: 8px; align-items: center; }
    .cp-search .search { flex: 1; min-width: 0; }
    .cp-search .seg { flex: none; }
    .cp-search .seg button { padding: 0 10px; }
    .cp-results { display: flex; flex-direction: column; margin-top: 8px; min-height: 180px; }
    .cp-lbl { margin: 4px 0 2px; }
    .cp-row {
      display: flex; align-items: center; gap: 10px; min-height: 54px; padding: 6px 4px; border: 0; border-bottom: 1px solid var(--line-2);
      background: none; font: inherit; color: inherit; text-align: left; cursor: pointer;
    }
    .cp-row:active { background: var(--surface-3); }
    .cp-row .li-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .cp-row .li-end { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex: none; }
    .cp-none { padding: 28px 0; }
    .grow2 { flex: 2 !important; }
  `],
})
export class CustomerPickerComponent implements AfterViewInit {
  private shop = inject(ShopAdminService);
  readonly picked = output<PosCustomer>();
  readonly closed = output<void>();
  @ViewChild('q') qRef?: ElementRef<HTMLInputElement>;

  readonly query = signal('');
  readonly mode = signal<'phone' | 'text'>('phone');
  readonly adding = signal(false);
  newName = '';
  newPhone = '';

  private readonly dir = computed(() => buildDirectory(this.shop.customers(), this.shop.orders()));
  readonly results = computed(() => searchDirectory(this.dir(), this.query(), 30));

  readonly ago = ago;
  readonly pretty = prettyPhone;

  ngAfterViewInit(): void {
    // Laptop/tablet: type straight away. Phones: let the cashier choose (keyboard covers the list).
    if (window.matchMedia('(min-width: 768px)').matches) setTimeout(() => this.qRef?.nativeElement.focus(), 60);
  }

  setMode(m: 'phone' | 'text'): void {
    this.mode.set(m);
    setTimeout(() => this.qRef?.nativeElement.focus(), 0);
  }

  initials(c: DirEntry): string {
    const n = (c.name || c.email || '?').trim();
    return n.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?';
  }

  phoneOk(): boolean { return phoneIntl(this.newPhone).length >= 9; }

  pick(c: DirEntry): void {
    this.picked.emit({ name: c.name, phone: c.phone, email: c.email, uid: c.uid || null });
  }

  enterPick(): void {
    const r = this.results();
    if (this.query().trim() && r.length === 1) this.pick(r[0]);
  }

  startAdd(): void {
    const q = this.query().trim();
    const digits = q.replace(/[\s()+-]/g, '');
    if (/^\d{3,}$/.test(digits)) { this.newPhone = q; this.newName = ''; }
    else { this.newName = q; this.newPhone = ''; }
    this.adding.set(true);
  }

  addNew(): void {
    const name = this.newName.trim();
    if (!name && !this.phoneOk()) return;
    if (this.newPhone.trim() && !this.phoneOk()) return;
    // Already known by that number: keep their email / account so their history counts.
    const intl = phoneIntl(this.newPhone);
    const known = intl.length >= 9 ? this.dir().find((e) => e.intl === intl) : undefined;
    this.picked.emit({ name: name || known?.name || '', phone: this.newPhone.trim(), email: known?.email || '', uid: known?.uid || null });
  }
}
