/**
 * Chart wrappers. Every chart in the app goes through these so axes, grid, tooltip,
 * colours and empty states stay identical.
 *
 * Palette (validated with the dataviz validator, light surface): chart-1…6 in tailwind.config.ts.
 * Hues are assigned in fixed order by series, never by rank. Status colours (success/danger)
 * are reserved for state (punched in/out, present/absent) and always come with a label.
 */
import { type ReactNode } from 'react';
import {
  Bar,
  BarChart as RBarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart as RLineChart,
  Pie,
  PieChart as RPieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState } from '@/components/ui/Feedback';

export const CHART_COLORS = ['#2563EB', '#D97706', '#0D9488', '#9333EA', '#DB2777', '#65A30D'] as const;
export const STATUS_COLORS = { success: '#40A636', danger: '#F54747', warning: '#F59E0B', neutral: '#9CA3AF' } as const;

const AXIS = { stroke: '#9CA3AF', fontSize: 12, tickLine: false, axisLine: false } as const;
const GRID = { stroke: '#F3F4F6', vertical: false } as const;

export interface Series {
  key: string;
  label: string;
  /** Override palette slot (e.g. a status colour). */
  color?: string;
}

interface CommonProps<T> {
  data: T[];
  xKey: keyof T & string;
  series: Series[];
  height?: number;
  /** Accessible summary of what the chart shows. */
  ariaLabel: string;
  valueFormatter?: (v: number) => string;
  emptyText?: string;
}

function ChartTooltip({ active, payload, label, valueFormatter }: { active?: boolean; payload?: any[]; label?: ReactNode; valueFormatter?: (v: number) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line bg-white px-3 py-2 text-xs shadow-menu">
      {label !== undefined && <p className="mb-1 font-medium text-ink">{label}</p>}
      {payload.map((p) => (
        <p key={p.dataKey ?? p.name} className="flex items-center gap-2 text-ink">
          <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: p.color ?? p.payload?.fill }} />
          <span className="text-ink-muted">{p.name}</span>
          <span className="ml-auto font-medium tabular-nums">{valueFormatter ? valueFormatter(p.value) : p.value}</span>
        </p>
      ))}
    </div>
  );
}

const isEmpty = (data: unknown[]) => data.length === 0;
const legendFmt = (v: string) => <span className="text-xs text-ink">{v}</span>;

export function BarChart<T extends object>({ data, xKey, series, height = 240, ariaLabel, valueFormatter, emptyText, stacked }: CommonProps<T> & { stacked?: boolean }) {
  if (isEmpty(data)) return <EmptyState compact title={emptyText ?? 'Nothing to show'} />;
  return (
    <div role="img" aria-label={ariaLabel} style={{ height }}>
      <div aria-hidden className="h-full w-full">
      <ResponsiveContainer width="100%" height="100%">
        <RBarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }} barGap={2} barCategoryGap="30%">
          <CartesianGrid {...GRID} />
          <XAxis dataKey={xKey} {...AXIS} />
          <YAxis {...AXIS} allowDecimals={false} />
          <Tooltip cursor={{ fill: 'rgba(37,99,235,0.06)' }} content={<ChartTooltip valueFormatter={valueFormatter} />} />
          {series.length > 1 && <Legend iconType="circle" iconSize={8} formatter={legendFmt} />}
          {series.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              fill={s.color ?? CHART_COLORS[i % CHART_COLORS.length]}
              stackId={stacked ? 'stack' : undefined}
              radius={stacked && i < series.length - 1 ? 0 : [4, 4, 0, 0]}
              maxBarSize={28}
              stroke="#fff"
              strokeWidth={stacked ? 1 : 0}
            />
          ))}
        </RBarChart>
      </ResponsiveContainer>
      </div>
    </div>
  );
}

export function LineChart<T extends object>({ data, xKey, series, height = 240, ariaLabel, valueFormatter, emptyText }: CommonProps<T>) {
  if (isEmpty(data)) return <EmptyState compact title={emptyText ?? 'Nothing to show'} />;
  return (
    <div role="img" aria-label={ariaLabel} style={{ height }}>
      <div aria-hidden className="h-full w-full">
      <ResponsiveContainer width="100%" height="100%">
        <RLineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -16 }}>
          <CartesianGrid {...GRID} />
          <XAxis dataKey={xKey} {...AXIS} />
          <YAxis {...AXIS} />
          <Tooltip cursor={{ stroke: '#9CA3AF', strokeDasharray: '3 3' }} content={<ChartTooltip valueFormatter={valueFormatter} />} />
          {series.length > 1 && <Legend iconType="circle" iconSize={8} formatter={legendFmt} />}
          {series.map((s, i) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={s.color ?? CHART_COLORS[i % CHART_COLORS.length]}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }}
            />
          ))}
        </RLineChart>
      </ResponsiveContainer>
      </div>
    </div>
  );
}

export interface PieDatum {
  name: string;
  value: number;
  color?: string;
}

export function DonutChart({ data, height = 220, ariaLabel, valueFormatter, emptyText }: { data: PieDatum[]; height?: number; ariaLabel: string; valueFormatter?: (v: number) => string; emptyText?: string }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0) return <EmptyState compact title={emptyText ?? 'Nothing to show'} />;
  return (
    <div role="img" aria-label={ariaLabel} style={{ height }}>
      <div aria-hidden className="h-full w-full">
      <ResponsiveContainer width="100%" height="100%">
        <RPieChart>
          <Pie rootTabIndex={-1} data={data} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="85%" paddingAngle={1} stroke="#fff" strokeWidth={2}>
            {data.map((d, i) => (
              <Cell key={d.name} fill={d.color ?? CHART_COLORS[i % CHART_COLORS.length]} />
            ))}
          </Pie>
          <Tooltip content={<ChartTooltip valueFormatter={valueFormatter} />} />
          <Legend iconType="circle" iconSize={8} layout="vertical" align="right" verticalAlign="middle" formatter={legendFmt} />
        </RPieChart>
      </ResponsiveContainer>
      </div>
    </div>
  );
}

/**
 * Semicircle gauge (reference "Real Time Status"): green share vs red share with a centred total.
 * Pure SVG so it renders crisply at any size and needs no chart library.
 */
export function GaugeChart({
  value,
  total,
  centerLabel,
  goodLabel = 'In',
  badLabel = 'Out',
  size = 220,
}: {
  value: number;
  total: number;
  centerLabel: string;
  goodLabel?: string;
  badLabel?: string;
  size?: number;
}) {
  const r = 80;
  const stroke = 18;
  const len = Math.PI * r;
  const share = total > 0 ? Math.min(1, value / total) : 0;
  const goodLen = len * share;
  const gap = share > 0 && share < 1 ? 3 : 0;
  return (
    <figure className="flex flex-col items-center" style={{ width: size }}>
      <svg
        viewBox="0 0 200 112"
        width={size}
        role="img"
        aria-label={`${value} of ${total} ${goodLabel.toLowerCase()}, ${total - value} ${badLabel.toLowerCase()}`}
      >
        <path d="M 20 100 A 80 80 0 0 1 180 100" fill="none" stroke={total > 0 ? STATUS_COLORS.danger : '#E5E7EB'} strokeWidth={stroke} />
        {share > 0 && (
          <path
            d="M 20 100 A 80 80 0 0 1 180 100"
            fill="none"
            stroke={STATUS_COLORS.success}
            strokeWidth={stroke}
            strokeDasharray={`${Math.max(0, goodLen - gap)} ${len}`}
          />
        )}
        <text x="100" y="86" textAnchor="middle" className="fill-ink text-[15px] font-semibold">
          {total}
        </text>
        <text x="100" y="104" textAnchor="middle" className="fill-ink text-[12px] font-semibold">
          {centerLabel}
        </text>
      </svg>
    </figure>
  );
}
