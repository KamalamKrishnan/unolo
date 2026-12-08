/**
 * Building blocks shared by the Attendance screens: company-timezone dates, status chips and
 * legend, the date-range control (URL-synced), the team filter and the sticky calendar grid.
 */
import { useMemo, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import { Info } from 'lucide-react';
import { DAY_STATUS_LABELS, type DayStatus } from '@fieldops/shared';
import { DateRangePicker, EmptyState, ErrorState, IconButton, MultiSelect, Pagination, Popover, Skeleton, useToast } from '@/components/ui';
import { useSession } from '@/contexts/SessionContext';
import { usePermissions } from '@/hooks/usePermission';
import { cn } from '@/lib/cn';
import { useOrgOptions } from '@/services/organization';

/* ------------------------------------------------------------------ */
/* Dates (calendar days are in the company timezone)                  */
/* ------------------------------------------------------------------ */

export function todayIn(tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export const useCompanyToday = () => todayIn(useSession().session.company.timezone);

export function addDaysKey(key: string, n: number) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
export function rangeKeys(from: string, to: string) {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDaysKey(d, 1)) out.push(d);
  return out;
}
/** Local Date (midnight) for a key, for the date pickers. */
export const keyToDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
};
export const dateToKey = (d: Date) => format(d, 'yyyy-MM-dd');
export const weekdayOf = (key: string) => new Date(`${key}T00:00:00Z`).getUTCDay();
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Mon", "01 Dec" */
export const dayLabel = (key: string) => ({ dow: DOW[weekdayOf(key)]!, date: `${key.slice(8)} ${MON[+key.slice(5, 7) - 1]}` });
/** "DD-MM-YYYY" for a key, matching formatDate elsewhere. */
export const keyLabel = (key: string) => `${key.slice(8)}-${key.slice(5, 7)}-${key.slice(0, 4)}`;

/* ------------------------------------------------------------------ */
/* Date range in the URL                                               */
/* ------------------------------------------------------------------ */

const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Range kept in ?from=&to= so links and back/forward restore it. Invalid or over-long ranges
 * fall back to the default. `defaultRange` gets today's key.
 */
export function useRangeParam(defaultRange: (today: string) => { from: string; to: string }, maxDays: number) {
  const [sp, setSp] = useSearchParams();
  const today = useCompanyToday();
  const def = defaultRange(today);
  const f = sp.get('from') ?? '';
  const t = sp.get('to') ?? '';
  const valid = KEY_RE.test(f) && KEY_RE.test(t) && f <= t && daysBetween(f, t) < maxDays;
  const range = valid ? { from: f, to: t } : def;
  const setRange = (r: { from: string; to: string }) =>
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('from', r.from);
        next.set('to', r.to);
        next.delete('page');
        return next;
      },
      { replace: true },
    );
  return { ...range, today, setRange };
}

export function RangeControl({
  from,
  to,
  onChange,
  maxDays,
  today,
  allowFuture = false,
  label = 'Date range',
}: {
  from: string;
  to: string;
  onChange: (r: { from: string; to: string }) => void;
  maxDays: number;
  today: string;
  allowFuture?: boolean;
  label?: string;
}) {
  const toast = useToast();
  const startOfWeek = addDaysKey(today, -((weekdayOf(today) + 6) % 7)); // Monday
  const presets = [
    { label: 'Today', range: [today, today] },
    { label: 'Last 7 days', range: [addDaysKey(today, -6), today] },
    { label: 'This week', range: [startOfWeek, allowFuture ? addDaysKey(startOfWeek, 6) : today] },
    ...(allowFuture ? [{ label: 'Next 7 days', range: [today, addDaysKey(today, 6)] }] : []),
    { label: 'This month', range: [`${today.slice(0, 8)}01`, today] },
  ].map((p) => ({ label: p.label, range: () => ({ from: keyToDate(p.range[0]!), to: keyToDate(p.range[1]!) }) }));
  return (
    <div className="w-full sm:w-[240px]">
    <DateRangePicker
      ariaLabel={label}
      value={{ from: keyToDate(from), to: keyToDate(to) }}
      presets={presets}
      maxDate={allowFuture ? undefined : keyToDate(today)}
      className="w-full min-w-0"
      onChange={(r) => {
        if (!r?.from) return;
        const next = { from: dateToKey(r.from), to: dateToKey(r.to ?? r.from) };
        if (daysBetween(next.from, next.to) >= maxDays) {
          toast.info(`Choose at most ${maxDays} days`, `Showing ${maxDays} days from ${keyLabel(next.from)}.`);
          next.to = addDaysKey(next.from, maxDays - 1);
        }
        onChange(next);
      }}
    />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Team filter (needs organization:view to list teams)                 */
/* ------------------------------------------------------------------ */

type TeamFilterProps = { value: string[]; onChange: (v: string[]) => void };

export function TeamFilter(props: TeamFilterProps) {
  const { can } = usePermissions();
  // Only mount (and fetch teams) for users who may list them.
  return can('organization:view') ? <TeamSelect {...props} /> : null;
}

function TeamSelect({ value, onChange }: TeamFilterProps) {
  const options = useOrgOptions();
  return (
    <MultiSelect
      value={value}
      onChange={onChange}
      options={(options.data?.teams ?? []).map((t) => ({ value: t.id, label: t.name }))}
      placeholder="All teams"
      className="w-44"
    />
  );
}

/* ------------------------------------------------------------------ */
/* Status chips + legend                                               */
/* ------------------------------------------------------------------ */

export const STATUS_STYLE: Record<DayStatus, string> = {
  P: 'bg-success-soft text-success-ink',
  A: 'bg-danger-soft text-danger-ink',
  WO: 'bg-gray-100 text-gray-700',
  PH: 'bg-info-soft text-info-ink',
  HD: 'bg-warning-soft text-warning-ink',
  L: 'bg-violet-soft text-violet',
  NR: 'border border-dashed border-line-input text-ink-muted',
  '-': 'text-ink-faint',
};

/** Corner markers, as in the reference legend. */
const MARKERS = {
  pending: { className: 'border-t-warning', label: 'Pending regularisation request' },
  regularisation: { className: 'border-t-success', label: 'Approved regularisation' },
  admin: { className: 'border-t-primary', label: 'Marked by an admin' },
} as const;

export function StatusChip({ status, override, pending, className }: { status: DayStatus; override?: 'admin' | 'regularisation' | null; pending?: boolean; className?: string }) {
  const marker = pending ? MARKERS.pending : override ? MARKERS[override] : null;
  return (
    <span className={cn('relative inline-flex h-7 min-w-9 items-center justify-center overflow-hidden rounded-md px-1.5 text-xs font-semibold tabular-nums', STATUS_STYLE[status], className)}>
      {status}
      {marker && <span aria-hidden className={cn('absolute right-0 top-0 h-0 w-0 border-l-[8px] border-t-[8px] border-l-transparent', marker.className)} />}
    </span>
  );
}

export function statusDescription(c: { status: DayStatus; override?: 'admin' | 'regularisation' | null; pendingRequest?: boolean; firstIn?: string | null; lastOut?: string | null; lateMinutes?: number | null }) {
  const parts: string[] = [DAY_STATUS_LABELS[c.status]];
  if (c.firstIn || c.lastOut) parts.push(`in ${c.firstIn ?? '—'}, out ${c.lastOut ?? '—'}`);
  if (c.lateMinutes) parts.push(`late by ${c.lateMinutes} min`);
  if (c.override) parts.push(MARKERS[c.override].label.toLowerCase());
  if (c.pendingRequest) parts.push('regularisation pending');
  return parts.join(', ');
}

export function StatusLegend() {
  const shown: DayStatus[] = ['P', 'A', 'HD', 'WO', 'PH', 'L', 'NR', '-'];
  return (
    <Popover ariaLabel="Legend" align="end" trigger={<IconButton label="Show legend" icon={<Info />} />} className="w-72 p-3">
      <p className="mb-2 text-sm font-semibold text-ink">Legend</p>
      <ul className="flex flex-col gap-1.5 text-sm">
        {shown.map((s) => (
          <li key={s} className="flex items-center gap-2">
            <StatusChip status={s} />
            <span>{DAY_STATUS_LABELS[s]}</span>
          </li>
        ))}
        {(Object.keys(MARKERS) as (keyof typeof MARKERS)[]).map((k) => (
          <li key={k} className="flex items-center gap-2">
            <StatusChip status="P" pending={k === 'pending'} override={k === 'pending' ? null : k} className="bg-gray-50 text-transparent" />
            <span>{MARKERS[k].label}</span>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

/* ------------------------------------------------------------------ */
/* Page toolbar                                                        */
/* ------------------------------------------------------------------ */

export function Toolbar({ title, count, children }: { title: string; count?: number; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-white px-4 py-2">
      <h1 className="text-lg font-medium">
        {title}
        {count !== undefined && <span className="tabular-nums"> ({count})</span>}
      </h1>
      <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export const EmployeeCell = ({ name, code, sub }: { name: string; code: string; sub?: string | null }) => (
  <div className="min-w-0">
    <p className="truncate font-medium text-ink">{name}</p>
    <p className="truncate text-xs text-ink-muted">
      {code}
      {sub ? ` · ${sub}` : ''}
    </p>
  </div>
);

/* ------------------------------------------------------------------ */
/* Calendar grid: sticky employee column × one column per day          */
/* ------------------------------------------------------------------ */

export interface CalendarGridProps<R> {
  caption: string;
  rows: R[];
  rowKey: (r: R) => string;
  days: string[];
  today: string;
  renderEmployee: (r: R) => ReactNode;
  renderCell: (r: R, dayIndex: number) => ReactNode;
  /** Extra trailing columns (e.g. muster totals). */
  extra?: { header: string; render: (r: R) => ReactNode }[];
  loading?: boolean;
  refreshing?: boolean;
  error?: unknown;
  onRetry?: () => void;
  pagination: { page: number; pageSize: number; total: number; onPageChange: (p: number) => void; onPageSizeChange: (n: number) => void };
  emptyTitle: string;
  emptyDescription?: ReactNode;
}

export function CalendarGrid<R>({ caption, rows, rowKey, days, today, renderEmployee, renderCell, extra = [], loading, refreshing, error, onRetry, pagination, emptyTitle, emptyDescription }: CalendarGridProps<R>) {
  const headers = useMemo(() => days.map((d) => ({ key: d, ...dayLabel(d) })), [days]);
  const th = 'border-b border-line bg-white px-1.5 py-2 text-center text-table-head text-ink';
  return (
    <section className="min-w-0 rounded-card border border-line bg-white">
      {error && !rows.length ? (
        <ErrorState onRetry={onRetry} description={error instanceof Error ? error.message : undefined} />
      ) : (
        <div role="region" aria-label={`${caption} (scrollable)`} tabIndex={0} className="scrollbar-thin relative min-w-0 overflow-auto" style={{ maxHeight: 'calc(100vh - 260px)' }} aria-busy={refreshing || undefined}>
          <table className={cn('w-full border-separate border-spacing-0 text-table-cell', refreshing && 'opacity-60 transition-opacity')}>
            <caption className="sr-only">{caption}</caption>
            <thead className="sticky top-0 z-20">
              <tr>
                <th scope="col" className={cn(th, 'sticky left-0 z-30 min-w-[200px] text-left shadow-[1px_0_0_#DEE2E6]')}>
                  Employee Name
                </th>
                {headers.map((h) => (
                  <th key={h.key} scope="col" className={cn(th, 'min-w-[64px] font-medium', h.key === today && 'text-primary')}>
                    <span className="block text-[11px] uppercase text-ink-muted">{h.dow}</span>
                    <span className="block whitespace-nowrap">{h.date}</span>
                  </th>
                ))}
                {extra.map((x) => (
                  <th key={x.header} scope="col" className={cn(th, 'min-w-[72px] bg-gray-50')}>
                    {x.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading
                ? Array.from({ length: 6 }, (_, i) => (
                    <tr key={i}>
                      <td className="border-b border-line-subtle p-3" colSpan={days.length + extra.length + 1}>
                        <Skeleton className="h-6 w-full" />
                      </td>
                    </tr>
                  ))
                : rows.map((r) => (
                    <tr key={rowKey(r)} className="group">
                      <th scope="row" className="sticky left-0 z-10 max-w-[240px] border-b border-line-subtle bg-white px-3 py-2 text-left font-normal shadow-[1px_0_0_#DEE2E6] group-hover:bg-gray-50">
                        {renderEmployee(r)}
                      </th>
                      {days.map((d, i) => (
                        <td key={d} className={cn('border-b border-line-subtle px-1 py-1.5 text-center group-hover:bg-gray-50', d === today && 'bg-info-soft/40')}>
                          {renderCell(r, i)}
                        </td>
                      ))}
                      {extra.map((x) => (
                        <td key={x.header} className="border-b border-line-subtle bg-gray-50 px-2 text-center font-semibold tabular-nums">
                          {x.render(r)}
                        </td>
                      ))}
                    </tr>
                  ))}
            </tbody>
          </table>
          {!loading && rows.length === 0 && <EmptyState title={emptyTitle} description={emptyDescription} className="py-10" />}
        </div>
      )}
      {pagination.total > 0 && (
        <div className="border-t border-line px-3 py-2">
          <Pagination {...pagination} />
        </div>
      )}
    </section>
  );
}
