import { useEffect, useState } from 'react';
import { Battery, BatteryFull, BatteryLow, BatteryMedium, BatteryWarning, MapPin, MapPinOff, RefreshCw } from 'lucide-react';
import type { LiveEmployeeRow, LocalMoment } from '@fieldops/shared';
import { IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { addDaysKey, keyLabel } from '@/components/attendance';

/* ---------------- Time ---------------- */

/** "14:05" → "2:05 PM" */
export function clock(hhmm: string) {
  const h = +hhmm.slice(0, 2);
  return `${h % 12 || 12}:${hhmm.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Today at 8:53 AM", "Yesterday at …", "02-12-2026 at …" (company-local). */
export function momentLabel(m: Pick<LocalMoment, 'date' | 'time'>, today: string) {
  const day = m.date === today ? 'Today' : m.date === addDaysKey(today, -1) ? 'Yesterday' : keyLabel(m.date);
  return `${day} at ${clock(m.time)}`;
}

/** "just now", "25 minutes ago", "3 hours ago", "2 days ago". */
export function timeAgo(iso: string, now: number) {
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/** "7h 32m", "45m", "0m" */
export function duration(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** Re-renders every `ms` so relative times ("5 minutes ago") stay current between polls. */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

export function UpdatedAt({ generatedAt, fetching, onRefresh, now }: { generatedAt?: string; fetching: boolean; onRefresh: () => void; now: number }) {
  return (
    <span className="flex items-center gap-1 text-xs text-ink-muted">
      {generatedAt && <span aria-live="polite">Updated {timeAgo(generatedAt, now)}</span>}
      <IconButton label="Refresh now" size="sm" icon={<RefreshCw className={fetching ? 'animate-spin' : undefined} />} onClick={onRefresh} />
    </span>
  );
}

/* ---------------- Live state ---------------- */

export type LiveTone = 'success' | 'danger' | 'warning' | 'neutral';
export const liveTone = (r: Pick<LiveEmployeeRow, 'state' | 'inactive'>): LiveTone => (r.inactive ? 'warning' : r.state === 'in' ? 'success' : r.state === 'out' ? 'danger' : 'neutral');

const lineTone: Record<LiveTone, string> = {
  success: 'bg-success-soft text-success-ink',
  danger: 'bg-danger-soft text-danger-ink',
  warning: 'bg-warning-soft text-warning-ink',
  neutral: 'bg-gray-100 text-ink',
};

/** "Punched In : Today at 8:53 AM" (or Out, off-duty reason, Not punched). */
export function punchText(r: LiveEmployeeRow, today: string) {
  if (r.state === 'in' && r.punchedIn) return `Punched In : ${momentLabel(r.punchedIn, today)}${r.inactive ? ' · Inactive' : ''}`;
  if (r.state === 'out' && r.punchedOut) return `Punched Out : ${momentLabel(r.punchedOut, today)}`;
  return r.offReason ?? 'Not punched in today';
}

export function PunchLine({ row, today, className }: { row: LiveEmployeeRow; today: string; className?: string }) {
  return <p className={cn('rounded px-2 py-1 text-xs font-medium', lineTone[liveTone(row)], className)}>{punchText(row, today)}</p>;
}

/** Reference "Manual" chip: punch recorded by someone other than the employee's phone. */
export const SOURCE_LABEL: Record<string, string | undefined> = { manual: 'Manual', simulator: 'Simulator', auto: 'Auto punch-out' };

/* ---------------- Device ---------------- */

export type BatteryBucket = 'low' | 'medium' | 'high' | 'unknown';
export const batteryBucket = (level: number | null | undefined): BatteryBucket => (level == null ? 'unknown' : level < 20 ? 'low' : level <= 50 ? 'medium' : 'high');

export function BatteryIndicator({ level, className }: { level: number | null | undefined; className?: string }) {
  const b = batteryBucket(level);
  const Icon = b === 'unknown' ? Battery : b === 'low' ? (level! < 10 ? BatteryWarning : BatteryLow) : b === 'medium' ? BatteryMedium : BatteryFull;
  const tone = b === 'low' ? 'text-danger-ink' : b === 'medium' ? 'text-warning-ink' : b === 'high' ? 'text-success-ink' : 'text-ink-muted';
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs tabular-nums', tone, className)}>
      <Icon aria-hidden className="h-4 w-4" />
      <span>{level == null ? <span className="sr-only">Battery unknown</span> : <><span className="sr-only">Battery </span>{level}%</>}</span>
      {level == null && <span aria-hidden>—</span>}
    </span>
  );
}

export function GpsIndicator({ on, className }: { on: boolean | null | undefined; className?: string }) {
  if (on == null)
    return (
      <span className={cn('inline-flex items-center gap-1 text-xs text-ink-muted', className)}>
        <MapPin aria-hidden className="h-4 w-4" />
        GPS unknown
      </span>
    );
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs', on ? 'text-success-ink' : 'text-danger-ink', className)}>
      {on ? <MapPin aria-hidden className="h-4 w-4" /> : <MapPinOff aria-hidden className="h-4 w-4" />}
      GPS {on ? 'on' : 'off'}
    </span>
  );
}

export const coords = (lat: number, lng: number) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
export const placeText = (l: { address: string | null; lat: number; lng: number }) => l.address ?? coords(l.lat, l.lng);

/* ---------------- Filters shared by Live Location and Card View ---------------- */

export type StateFilter = 'all' | 'in' | 'out';
export type BatteryFilter = 'all' | BatteryBucket;
export type GpsFilter = 'all' | 'on' | 'off' | 'unknown';

export function matchesLive(r: LiveEmployeeRow, f: { state: StateFilter; battery: BatteryFilter; gps: GpsFilter; search: string }) {
  if (f.state !== 'all' && r.state !== f.state) return false;
  if (f.battery !== 'all' && batteryBucket(r.lastLocation?.battery) !== f.battery) return false;
  if (f.gps !== 'all') {
    const g = r.lastLocation?.gpsOn;
    if ((f.gps === 'unknown' && g != null) || (f.gps === 'on' && g !== true) || (f.gps === 'off' && g !== false)) return false;
  }
  const t = f.search.trim().toLowerCase();
  return !t || r.employee.name.toLowerCase().includes(t) || r.employee.code.toLowerCase().includes(t) || r.phone.replace(/\s/g, '').includes(t.replace(/\s/g, ''));
}

export const BATTERY_OPTIONS: { value: BatteryFilter; label: string }[] = [
  { value: 'all', label: 'Battery: All' },
  { value: 'low', label: 'Below 20%' },
  { value: 'medium', label: '20% – 50%' },
  { value: 'high', label: 'Above 50%' },
  { value: 'unknown', label: 'No data' },
];
export const GPS_OPTIONS: { value: GpsFilter; label: string }[] = [
  { value: 'all', label: 'GPS: All' },
  { value: 'on', label: 'GPS on' },
  { value: 'off', label: 'GPS off' },
  { value: 'unknown', label: 'No data' },
];
