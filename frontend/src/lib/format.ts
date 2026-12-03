import { format, isValid } from 'date-fns';

/** Reference panel shows dates as DD-MM-YYYY. */
export const DATE_FORMAT = 'dd-MM-yyyy';

export function formatDate(value: Date | string | number | null | undefined, pattern = DATE_FORMAT): string {
  if (value === null || value === undefined || value === '') return '';
  const d = value instanceof Date ? value : new Date(value);
  return isValid(d) ? format(d, pattern) : '';
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]![0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]![0] ?? '') : (parts[0]![1] ?? '');
  return (first + last).toUpperCase();
}

export function formatNumber(n: number, opts?: Intl.NumberFormatOptions) {
  return new Intl.NumberFormat('en-IN', opts).format(n);
}

export function formatCurrency(n: number, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 2 }).format(n);
}
