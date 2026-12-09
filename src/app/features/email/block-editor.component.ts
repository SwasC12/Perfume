import { ChangeDetectionStrategy, Component, computed, inject, input, model, signal } from '@angular/core';
import { ShopAdminService } from '../../shop-admin.service';
import { Product } from '../../models';
import { IconComponent } from '../../icon.component';
import { SheetComponent } from '../../shared/sheet.component';
import { BLOCK_TYPES, BlockType, EmailBlock, SITE_URL, VARIABLES, blockId, productCard } from './render';
import { VarInserter } from './var-inserter';

type TextField = 'text' | 'label' | 'url' | 'src' | 'alt' | 'href' | 'value';

const HINTS: Partial<Record<BlockType, string>> = {
  items: "Lists the order's items with prices.",
  totals: 'Subtotal, discount, delivery and the total.',
  tracking: "Courier, waybill and tracking link. Hidden when there's no tracking info.",
  reference: 'A dashed box that makes the order number stand out.',
  divider: 'A thin line.',
};

/**
 * Block list editor shared by the template and newsletter editors: add,
 * reorder, duplicate, delete, and per-block fields. One block is open at a
 * time so the list stays short on a phone.
 */
@Component({
  selector: 'kf-block-editor',
  standalone: true,
  imports: [IconComponent, SheetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './block-editor.component.html',
  styleUrl: './block-editor.component.scss',
})
export class BlockEditorComponent {
  private shop = inject(ShopAdminService);

  readonly blocks = model.required<EmailBlock[]>();
  /** Offer order blocks (items, totals, tracking, reference). */
  readonly orderBlocks = input(false);
  /** Variables this email has (for "only show when…"). */
  readonly variables = input<string[]>([]);
  readonly inserter = input.required<VarInserter>();
  readonly readonly = input(false);

  readonly open = signal<string | null>(null);
  readonly adding = signal(false);
  readonly picking = signal<string | null>(null);
  readonly pickQuery = signal('');
  readonly hints = HINTS;
  readonly urlPlaceholder = 'https://… or {{shop.url}}';

  readonly types = computed(() =>
    BLOCK_TYPES.filter((t) => this.orderBlocks() || (!t.orderOnly && t.type !== 'reference')));

  readonly pickList = computed(() => {
    const q = this.pickQuery().trim().toLowerCase();
    return this.shop.products()
      .filter((p) => p.active !== false)
      .filter((p) => !q || (p.name || '').toLowerCase().includes(q) || (p.inspiredBy || '').toLowerCase().includes(q))
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
      .slice(0, 60);
  });

  label(type: BlockType): string {
    return BLOCK_TYPES.find((t) => t.type === type)?.label || type;
  }

  varLabel(path: string): string {
    return VARIABLES[path] || path;
  }

  summary(b: EmailBlock): string {
    switch (b.type) {
      case 'heading':
      case 'text': return (b.text || '').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').slice(0, 90) || 'Empty';
      case 'button': return (b.label || 'Button') + (b.url ? ' → ' + b.url : '');
      case 'image': return b.alt || b.src || 'No image yet';
      case 'spacer': return (b.height ?? 20) + 'px';
      case 'products': return (b.products || []).map((p) => p.name).join(', ') || 'No products yet';
      case 'reference': return b.value || '{{order.reference}}';
      case 'totals': return b.text || 'Total';
      case 'tracking': return b.text || 'Delivery';
      default: return '';
    }
  }

  toggle(id: string): void {
    this.open.update((cur) => (cur === id ? null : id));
  }

  patch(id: string, p: Partial<EmailBlock>): void {
    this.blocks.update((list) => list.map((b) => (b.id === id ? { ...b, ...p } : b)));
  }

  set(id: string, field: TextField, ev: Event): void {
    this.patch(id, { [field]: (ev.target as HTMLInputElement).value } as Partial<EmailBlock>);
  }

  setNum(id: string, field: 'width' | 'height', ev: Event): void {
    const n = Number((ev.target as HTMLInputElement).value);
    this.patch(id, { [field]: Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined } as Partial<EmailBlock>);
  }

  setShowIf(id: string, ev: Event): void {
    const v = (ev.target as HTMLSelectElement).value;
    this.patch(id, { showIf: v || undefined });
  }

  track(ev: Event, label: string, id: string, field: TextField): void {
    this.inserter().track(ev, label, (v) => this.patch(id, { [field]: v } as Partial<EmailBlock>));
  }

  move(i: number, d: -1 | 1): void {
    this.blocks.update((list) => {
      const j = i + d;
      if (j < 0 || j >= list.length) return list;
      const next = list.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  duplicate(i: number): void {
    const copy: EmailBlock = { ...JSON.parse(JSON.stringify(this.blocks()[i])), id: blockId() };
    this.blocks.update((list) => [...list.slice(0, i + 1), copy, ...list.slice(i + 1)]);
    this.open.set(copy.id);
  }

  remove(i: number): void {
    const gone = this.blocks()[i];
    this.blocks.update((list) => list.filter((_, k) => k !== i));
    if (gone && this.open() === gone.id) this.open.set(null);
  }

  add(type: BlockType): void {
    const b = this.newBlock(type);
    const openId = this.open();
    this.blocks.update((list) => {
      const at = openId ? list.findIndex((x) => x.id === openId) : -1;
      return at >= 0 ? [...list.slice(0, at + 1), b, ...list.slice(at + 1)] : [...list, b];
    });
    this.adding.set(false);
    this.open.set(b.id);
    if (type === 'products') { this.pickQuery.set(''); this.picking.set(b.id); }
  }

  private newBlock(type: BlockType): EmailBlock {
    const id = blockId();
    switch (type) {
      case 'heading': return { id, type, text: 'New heading' };
      case 'text': return { id, type, text: 'Write something here. Use **bold** and [links](https://kauafragrances.co.za).' };
      case 'button': return { id, type, label: 'Shop now', url: '{{shop.url}}' };
      case 'image': return { id, type, src: '', alt: '', href: '', width: 544, align: 'center' };
      case 'spacer': return { id, type, height: 20 };
      case 'products': return { id, type, products: [], columns: 2, label: 'Shop now' };
      case 'reference': return { id, type, text: 'Order reference', value: '{{order.reference}}' };
      case 'totals': return { id, type, text: 'Total paid' };
      case 'tracking': return { id, type, text: 'Delivery', label: 'Track your parcel →' };
      default: return { id, type };
    }
  }

  // ---------------------------------------------------------------- products

  openPicker(id: string): void {
    this.pickQuery.set('');
    this.picking.set(id);
  }

  addProduct(p: Product): void {
    const id = this.picking();
    if (!id) return;
    const card = productCard(p, SITE_URL);
    const b = this.blocks().find((x) => x.id === id);
    if (!b) return;
    if ((b.products || []).some((c) => c.productId && c.productId === p.id)) { this.picking.set(null); return; }
    this.patch(id, { products: [...(b.products || []), card].slice(0, 12) });
    this.picking.set(null);
  }

  removeProduct(id: string, idx: number): void {
    const b = this.blocks().find((x) => x.id === id);
    if (b) this.patch(id, { products: (b.products || []).filter((_, k) => k !== idx) });
  }

  setCard(id: string, idx: number, field: 'name' | 'price' | 'note', ev: Event): void {
    const b = this.blocks().find((x) => x.id === id);
    if (!b) return;
    const v = (ev.target as HTMLInputElement).value;
    this.patch(id, { products: (b.products || []).map((c, k) => (k === idx ? { ...c, [field]: v } : c)) });
  }

  productPrice(p: Product): string {
    return productCard(p, SITE_URL).price;
  }
}
