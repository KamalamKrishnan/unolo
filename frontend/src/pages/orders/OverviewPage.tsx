import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, RefreshCw } from 'lucide-react';
import {
  ORDER_METRIC_LABELS,
  ORDER_METRICS,
  ORDER_PERIOD_LABELS,
  ORDER_PERIODS,
  ORDER_STATUS_LABELS,
  type OrderKpisDTO,
  type OrderMetric,
  type OrderPeriod,
  type OrderStatus,
  type OrderSummaryRowDTO,
} from '@fieldops/shared';
import { Card, CardBody, CardHeader, CardSkeleton, DataTable, EmptyState, ErrorState, IconButton, SearchInput, Select, useToast, type ColumnDef } from '@/components/ui';
import { DonutChart, LineChart, STATUS_COLORS } from '@/components/charts';
import { addDaysKey, RangeControl, Toolbar, useRangeParam } from '@/components/attendance';
import { useMoney } from '@/components/orders';
import { Can } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { ApiError } from '@/services/api';
import { downloadOrderSummaryCsv, useOrderKpis, useOrderStats, useOrderSummary, useOrderTrend, useTopProducts } from '@/services/orders';

const MAX_DAYS = 93;
const shortDay = (key: string) => `${key.slice(8)}-${key.slice(5, 7)}`;
/** Status colours are reserved for state: approved good, rejected bad, pending waiting, cancelled neutral. */
const STATUS_COLOR: Record<OrderStatus, string> = { pending: STATUS_COLORS.warning, approved: STATUS_COLORS.success, rejected: STATUS_COLORS.danger, cancelled: STATUS_COLORS.neutral };

function Change({ today, yesterday }: { today: number; yesterday: number }) {
  if (yesterday === 0) return null;
  const change = Math.round(((today - yesterday) / yesterday) * 100);
  const up = change >= 0;
  return (
    <span className={`inline-flex items-center text-sm ${up ? 'text-success-ink' : 'text-danger-ink'}`}>
      {up ? <ArrowUp className="h-3.5 w-3.5" aria-hidden /> : <ArrowDown className="h-3.5 w-3.5" aria-hidden />}
      {Math.abs(change)}%<span className="sr-only">{up ? ' up' : ' down'} on yesterday</span>
    </span>
  );
}

function Kpi({ title, info, value, today, yesterday, yesterdayLabel }: { title: string; info: string; value: string; today: number; yesterday: number; yesterdayLabel: string }) {
  const long = value.length > 12;
  return (
    <Card aria-label={title}>
      <CardHeader title={title} info={info} />
      <CardBody className="flex flex-col gap-2">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className={`${long ? 'text-2xl' : 'text-3xl'} whitespace-nowrap font-semibold tabular-nums`}>{value}</span>
          <Change today={today} yesterday={yesterday} />
        </p>
        <span className="w-fit rounded-full border border-line px-2.5 py-0.5 text-sm tabular-nums">{yesterdayLabel} Yesterday</span>
      </CardBody>
    </Card>
  );
}

function Kpis({ k }: { k: OrderKpisDTO }) {
  const money = useMoney();
  const n = Number;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi title="Today's Orders" info="Orders placed today, not counting rejected or cancelled ones." value={String(k.today.orders)} today={k.today.orders} yesterday={k.yesterday.orders} yesterdayLabel={String(k.yesterday.orders)} />
      <Kpi title="Today's Order Value" info="Total value (after discounts, with tax) of today's orders." value={money(k.today.value)} today={n(k.today.value)} yesterday={n(k.yesterday.value)} yesterdayLabel={money(k.yesterday.value)} />
      <Kpi
        title="Average Product Price"
        info="Value before tax divided by the units sold today."
        value={money(k.today.avgProductPrice)}
        today={n(k.today.avgProductPrice)}
        yesterday={n(k.yesterday.avgProductPrice)}
        yesterdayLabel={money(k.yesterday.avgProductPrice)}
      />
      <Kpi
        title="Average Discount"
        info="Discount as a share of list value, and the average discount per order."
        value={`${Number(k.today.avgDiscountPct)}% (${money(k.today.avgDiscount)})`}
        today={n(k.today.avgDiscountPct)}
        yesterday={n(k.yesterday.avgDiscountPct)}
        yesterdayLabel={`${Number(k.yesterday.avgDiscountPct)}% (${money(k.yesterday.avgDiscount)})`}
      />
    </div>
  );
}

const PeriodSelect = ({ value, onChange, label }: { value: OrderPeriod; onChange: (v: OrderPeriod) => void; label: string }) => (
  <Select<OrderPeriod> variant="pill" ariaLabel={label} value={value} onValueChange={onChange} options={ORDER_PERIODS.map((p) => ({ value: p, label: ORDER_PERIOD_LABELS[p] }))} />
);
const MetricSelect = ({ value, onChange, label }: { value: OrderMetric; onChange: (v: OrderMetric) => void; label: string }) => (
  <Select<OrderMetric> variant="pill" ariaLabel={label} value={value} onValueChange={onChange} options={ORDER_METRICS.map((m) => ({ value: m, label: ORDER_METRIC_LABELS[m] }))} />
);

function TrendCard() {
  const [metric, setMetric] = useState<OrderMetric>('quantity');
  const [period, setPeriod] = useState<OrderPeriod>('week');
  const q = useOrderTrend({ metric, period });
  const money = useMoney();
  const data = useMemo(() => (q.data?.points ?? []).map((p) => ({ label: shortDay(p.date), value: p.value === null ? null : Number(p.value) })), [q.data]);
  const fmt = (v: number) => (metric === 'value' ? money(String(v)) : String(v));
  const summary = q.data ? `${ORDER_METRIC_LABELS[metric]} per day, ${ORDER_PERIOD_LABELS[period].toLowerCase()}: ${q.data.points.filter((p) => p.value !== null).map((p) => `${p.date} ${fmt(Number(p.value))}`).join(', ')}.` : '';
  return (
    <Card>
      <CardHeader
        title="Orders Overview"
        info="Per day, for orders not rejected or cancelled."
        actions={
          <div className="flex flex-wrap gap-2">
            <MetricSelect value={metric} onChange={setMetric} label="Orders overview metric" />
            <PeriodSelect value={period} onChange={setPeriod} label="Orders overview period" />
          </div>
        }
      />
      <CardBody>
        {q.error ? (
          <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
        ) : (
          <LineChart data={data} xKey="label" series={[{ key: 'value', label: ORDER_METRIC_LABELS[metric] }]} ariaLabel={summary} valueFormatter={fmt} height={240} emptyText="No orders in this period" />
        )}
      </CardBody>
    </Card>
  );
}

function StatsCard() {
  const [metric, setMetric] = useState<OrderMetric>('quantity');
  const [period, setPeriod] = useState<OrderPeriod>('week');
  const q = useOrderStats({ metric, period });
  const money = useMoney();
  const fmt = (v: number) => (metric === 'value' ? money(String(v)) : String(v));
  const byTeam = (q.data?.byTeam ?? []).map((t) => ({ name: t.name, value: Number(t.value) })).filter((t) => t.value > 0);
  const byStatus = (q.data?.byStatus ?? []).map((s) => ({ name: ORDER_STATUS_LABELS[s.status], value: Number(s.value), color: STATUS_COLOR[s.status] })).filter((s) => s.value > 0);
  return (
    <Card>
      <CardHeader
        title="Order Stats"
        info="By team counts orders not rejected or cancelled; by status counts every order."
        actions={
          <div className="flex flex-wrap gap-2">
            <MetricSelect value={metric} onChange={setMetric} label="Order stats metric" />
            <PeriodSelect value={period} onChange={setPeriod} label="Order stats period" />
          </div>
        }
      />
      <CardBody>
        {q.error ? (
          <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-medium">Total orders by team</h3>
              <DonutChart data={byTeam} ariaLabel={`By team: ${byTeam.map((t) => `${t.name} ${fmt(t.value)}`).join(', ')}`} valueFormatter={fmt} emptyText="Nothing to show." height={220} />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-medium">Total orders by status</h3>
              <DonutChart data={byStatus} ariaLabel={`By status: ${byStatus.map((s) => `${s.name} ${fmt(s.value)}`).join(', ')}`} valueFormatter={fmt} emptyText="Nothing to show." height={220} />
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function TopProductsCard() {
  const [period, setPeriod] = useState<OrderPeriod>('week');
  const [search, setSearch] = useState('');
  const q = useTopProducts({ period, search });
  const money = useMoney();
  const list = q.data ?? [];
  const max = Math.max(1, ...list.map((p) => Number(p.value)));
  return (
    <Card className="h-full">
      <CardHeader title="Top Performing Products by value" info="The ten products with the highest order value in the period." actions={<PeriodSelect value={period} onChange={setPeriod} label="Top products period" />} />
      <CardBody className="flex flex-col gap-3">
        <SearchInput value={search} onChange={setSearch} variant="filled" placeholder="Search Here..." label="Search products" />
        {q.error ? (
          <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
        ) : q.isPending ? null : list.length === 0 ? (
          <EmptyState compact title="Nothing To Show" />
        ) : (
          <ol className="flex flex-col gap-3" aria-label="Top performing products">
            {list.map((p, i) => (
              <li key={p.productId ?? p.code} className="flex items-center gap-3">
                <span className="w-5 text-right text-sm tabular-nums text-ink-muted">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate font-medium">{p.name}</span>
                    <span className="shrink-0 tabular-nums">{money(p.value)}</span>
                  </div>
                  <p className="text-xs text-ink-muted">
                    {p.code} · {p.quantity} units
                  </p>
                  <div className="mt-1 h-1.5 rounded-full bg-gray-100" aria-hidden>
                    <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(Number(p.value) / max) * 100}%` }} />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardBody>
    </Card>
  );
}

function SummaryTable() {
  const toast = useToast();
  const money = useMoney();
  const ls = useListState({ defaultSort: 'value:desc' });
  const range = useRangeParam((t) => ({ from: addDaysKey(t, -6), to: t }), MAX_DAYS);
  const q = useOrderSummary({ from: range.from, to: range.to, search: ls.search, page: ls.page, pageSize: ls.pageSize, sort: ls.sort });
  const [exporting, setExporting] = useState(false);
  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadOrderSummaryCsv({ from: range.from, to: range.to, search: ls.search, sort: ls.sort });
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };
  const columns = useMemo<ColumnDef<OrderSummaryRowDTO>[]>(
    () => [
      { id: 'name', accessorFn: (r) => r.name, header: 'SKU Name', minSize: 200, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
      { id: 'code', accessorFn: (r) => r.code, header: 'SKU ID', cell: ({ row }) => row.original.code },
      { id: 'category', header: 'Category', enableSorting: false, cell: ({ row }) => row.original.category ?? '—' },
      { id: 'orders', accessorFn: (r) => r.orders, header: 'Orders', cell: ({ row }) => <span className="tabular-nums">{row.original.orders}</span> },
      { id: 'quantity', accessorFn: (r) => r.quantity, header: 'Quantity', cell: ({ row }) => <span className="tabular-nums">{row.original.quantity}</span> },
      { id: 'value', accessorFn: (r) => r.value, header: 'Value', cell: ({ row }) => <span className="tabular-nums">{money(row.original.value)}</span> },
    ],
    [],
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-1 pt-1">
        <h2 className="mr-auto text-base font-medium">
          Orders Summary {q.data ? `(${q.data.total})` : ''}
          <span className="ml-2 text-sm font-normal text-ink-muted">grouped by product</span>
        </h2>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here" label="Search the orders summary by product" className="w-full sm:w-56" />
        <RangeControl from={range.from} to={range.to} today={range.today} maxDays={MAX_DAYS} onChange={range.setRange} />
        <Can permission="orders:export">
          <IconButton label="Download orders summary as CSV" icon={<Download />} onClick={() => void exportCsv()} disabled={exporting} />
        </Can>
      </div>
      <DataTable
        caption="Orders summary by product"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.productId ?? r.code}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        sorting={ls.sorting}
        onSortingChange={ls.setSorting}
        emptyTitle="Nothing To Show"
        emptyDescription="Products appear here once orders are placed in the chosen dates."
      />
    </>
  );
}

export default function OrdersOverviewPage() {
  const kpis = useOrderKpis();
  return (
    <>
      <Toolbar title="Orders Overview">
        <IconButton label="Refresh today's figures" icon={<RefreshCw className={kpis.isFetching ? 'animate-spin' : undefined} />} onClick={() => void kpis.refetch()} />
      </Toolbar>
      {kpis.error && !kpis.data ? (
        <Card>
          <ErrorState onRetry={() => void kpis.refetch()} description={kpis.error.message} />
        </Card>
      ) : kpis.data ? (
        <Kpis k={kpis.data} />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <CardSkeleton key={i} height={130} />
          ))}
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          <TrendCard />
          <StatsCard />
        </div>
        <TopProductsCard />
      </div>
      <SummaryTable />
    </>
  );
}
