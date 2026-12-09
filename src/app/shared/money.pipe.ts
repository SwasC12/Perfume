import { Pipe, PipeTransform } from '@angular/core';

const NBSP = ' ';

/**
 * Rand amounts the same way everywhere: "R1 234.50", whole amounts "R1 234",
 * negatives "-R50". `digits` = 0 rounds to whole rand (summaries, charts).
 */
export function formatMoney(value: number | string | null | undefined, digits?: 0 | 2): string {
  const n = Number(value);
  if (value == null || value === '' || !Number.isFinite(n)) return '';
  const abs = Math.abs(n);
  const cents = Math.round(abs * 100);
  const showCents = digits === 2 || (digits !== 0 && cents % 100 !== 0);
  const whole = digits === 0 ? Math.round(abs) : Math.floor(cents / 100);
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const out = 'R' + grouped + (showCents ? '.' + String(cents % 100).padStart(2, '0') : '');
  return (n < 0 && (showCents ? cents : whole) !== 0 ? '-' : '') + out;
}

/** `{{ x | money }}` → R1 234.50 (R450 when whole) · `{{ x | money:0 }}` → R1 235 · `{{ x | money:2 }}` → R450.00 */
@Pipe({ name: 'money', standalone: true, pure: true })
export class MoneyPipe implements PipeTransform {
  transform(value: number | string | null | undefined, digits?: 0 | 2): string {
    return formatMoney(value, digits);
  }
}
