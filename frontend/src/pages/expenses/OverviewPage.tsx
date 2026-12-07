import { useMemo, useState } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, RefreshCw } from 'lucide-react';
import {
  EXPENSE_METRIC_LABELS,
  EXPENSE_METRICS,
  EXPENSE_PERIOD_LABELS,
  EXPENSE_PERIODS,
  type ExpenseFigure,
  type ExpenseKpisDTO,
  type ExpenseMetric,
  type ExpensePeriod,
} from '@fieldops/shared';
import { Card, CardBody, CardHeader, CardSkeleton, EmptyState, ErrorState, IconButton, SearchInput, Select } from '@/components/ui';
import { DonutChart, LineChart } from '@/components/charts';
import { Toolbar } from '@/components/attendance';
import { useMoney } from '@/components/orders';
import { expenseKeys, useExpenseByCategory, useExpenseKpis, useExpenseTrend, useTopExpenseTeams } from '@/services/expenses';

const shortDay = (key: string) => `${key.slice(8)}-${key.slice(5, 7)}`;

/** These are costs and backlogs, so a rise is shown as bad (red) and a fall as good (green). */
function Change({ now, yesterday }: { now: number; yesterday: number }) {
  if (yesterday === 0) return null;
  const change = Math.round(((now - yesterday) / yesterday) * 100);
  if (change === 0) return <span className="text-sm text-ink-muted">0%</span>;
  const up = change > 0;
  return (
    <span className={`inline-flex items-center text-sm ${up ? 'text-danger-ink' : 'text-success-ink'}`}>
      {up ? <ArrowUp className="h-3.5 w-3.5" aria-hidden /> : <ArrowDown className="h-3.5 w-3.5" aria-hidden />}
      {Math.abs(change)}%<span className="sr-only">{up ? ' up' : ' down'} on yesterday</span>
    </span>
  );
}

function Kpi({ title, info, now, yesterday }: { title: string; info: string; now: ExpenseFigure; yesterday: ExpenseFigure }) {
  const money = useMoney();
  const value = `${now.count} (${money(now.amount)})`;
  return (
    <Card aria-label={title}>
      <CardHeader title={title} info={info} />
      <CardBody className="flex flex-col gap-2">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className={`${value.length > 14 ? 'text-2xl' : 'text-3xl'} whitespace-nowrap font-semibold tabular-nums`}>{value}</span>
          <Change now={Number(now.amount)} yesterday={Number(yesterday.amount)} />
        </p>
        <span className="w-fit rounded-full border border-line px-2.5 py-0.5 text-sm tabular-nums">
          {yesterday.count} ({money(yesterday.amount)}) Yesterday
        </span>
      </CardBody>
    </Card>
  );
}

function Kpis({ k }: { k: ExpenseKpisDTO }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi title="Total Pending Expenses" info="Claims waiting for approval, with the amount claimed. Compared with the end of yesterday." now={k.now.pending} yesterday={k.yesterday.pending} />
      <Kpi title="Approved Expenses" info="Claims approved and waiting to be paid, with the approved amount." now={k.now.approved} yesterday={k.yesterday.approved} />
      <Kpi title="Overdue Pending Requests" info={`Claims pending for ${k.pendingOverdueDays} days or more (Settings → Expense → Additional Settings).`} now={k.now.overduePending} yesterday={k.yesterday.overduePending} />
      <Kpi title="Overdue Approved Requests" info={`Claims approved ${k.approvedOverdueDays} days ago or more and still unpaid.`} now={k.now.overdueApproved} yesterday={k.yesterday.overdueApproved} />
    </div>
  );
}

const PeriodSelect = ({ value, onChange, label }: { value: ExpensePeriod; onChange: (v: ExpensePeriod) => void; label: string }) => (
  <Select<ExpensePeriod> variant="pill" ariaLabel={label} value={value} onValueChange={onChange} options={EXPENSE_PERIODS.map((p) => ({ value: p, label: EXPENSE_PERIOD_LABELS[p] }))} />
);
const MetricSelect = ({ value, onChange, label }: { value: ExpenseMetric; onChange: (v: ExpenseMetric) => void; label: string }) => (
  <Select<ExpenseMetric> variant="pill" ariaLabel={label} value={value} onValueChange={onChange} options={EXPENSE_METRICS.map((m) => ({ value: m, label: EXPENSE_METRIC_LABELS[m] }))} />
);
function useFormat(metric: ExpenseMetric) {
  const money = useMoney();
  return (v: number) => (metric === 'count' ? String(v) : money(String(v)));
}

function TrendCard() {
  const [metric, setMetric] = useState<ExpenseMetric>('claimed');
  const [period, setPeriod] = useState<ExpensePeriod>('month');
  const q = useExpenseTrend({ metric, period });
  const fmt = useFormat(metric);
  const data = useMemo(() => (q.data?.points ?? []).map((p) => ({ label: shortDay(p.date), value: p.value === null ? null : Number(p.value) })), [q.data]);
  const summary = q.data ? `${EXPENSE_METRIC_LABELS[metric]} per expense date, ${EXPENSE_PERIOD_LABELS[period].toLowerCase()}: ${q.data.points.filter((p) => p.value !== null).map((p) => `${p.date} ${fmt(Number(p.value))}`).join(', ')}.` : '';
  return (
    <Card>
      <CardHeader
        title="Expenses Overview"
        info="Per expense date. Claimed amount and number of requests leave out rejected and withdrawn claims; approved amount counts approved and paid claims."
        actions={
          <div className="flex flex-wrap gap-2">
            <MetricSelect value={metric} onChange={setMetric} label="Expenses overview metric" />
            <PeriodSelect value={period} onChange={setPeriod} label="Expenses overview period" />
          </div>
        }
      />
      <CardBody>
        {q.error ? (
          <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
        ) : (
          <LineChart data={data} xKey="label" series={[{ key: 'value', label: EXPENSE_METRIC_LABELS[metric] }]} ariaLabel={summary} valueFormatter={fmt} height={240} emptyText="Nothing To Show" />
        )}
      </CardBody>
    </Card>
  );
}

function CategoryCard() {
  const [metric, setMetric] = useState<ExpenseMetric>('claimed');
  const [period, setPeriod] = useState<ExpensePeriod>('month');
  const q = useExpenseByCategory({ metric, period });
  const fmt = useFormat(metric);
  // Colours follow the category (alphabetical), not its rank, so they stay put when the metric changes.
  const data = (q.data?.data ?? []).map((d) => ({ name: d.name, value: Number(d.value) }));
  return (
    <Card>
      <CardHeader
        title="Pie Chart"
        info="Share of each expense category in the period."
        actions={
          <div className="flex flex-wrap gap-2">
            <MetricSelect value={metric} onChange={setMetric} label="Pie chart metric" />
            <PeriodSelect value={period} onChange={setPeriod} label="Pie chart period" />
          </div>
        }
      />
      <CardBody>
        {q.error ? (
          <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
        ) : (
          <DonutChart data={[...data].sort((a, b) => a.name.localeCompare(b.name))} ariaLabel={`By category: ${data.map((d) => `${d.name} ${fmt(d.value)}`).join(', ')}`} valueFormatter={fmt} emptyText="Nothing To Show" height={240} />
        )}
      </CardBody>
    </Card>
  );
}

function TopTeamsCard() {
  const [period, setPeriod] = useState<ExpensePeriod>('month');
  const [search, setSearch] = useState('');
  const q = useTopExpenseTeams({ period, search });
  const money = useMoney();
  const list = q.data ?? [];
  const max = Math.max(1, ...list.map((t) => Number(t.claimed)));
  return (
    <Card className="h-full">
      <CardHeader title="Top Expenses by Teams" info="The ten teams with the highest claimed amount in the period (rejected and withdrawn claims left out)." actions={<PeriodSelect value={period} onChange={setPeriod} label="Top teams period" />} />
      <CardBody className="flex flex-col gap-3">
        <SearchInput value={search} onChange={setSearch} variant="filled" placeholder="Search Here..." label="Search teams" />
        {q.error ? (
          <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
        ) : q.isPending ? null : list.length === 0 ? (
          <EmptyState compact title="Nothing To Show" />
        ) : (
          <ol className="flex flex-col gap-3" aria-label="Top expenses by teams">
            {list.map((t, i) => (
              <li key={t.teamId ?? 'none'} className="flex items-center gap-3">
                <span className="w-5 text-right text-sm tabular-nums text-ink-muted">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate font-medium">{t.name}</span>
                    <span className="shrink-0 tabular-nums">{money(t.claimed)}</span>
                  </div>
                  <p className="text-xs text-ink-muted">
                    {t.count} {t.count === 1 ? 'claim' : 'claims'} · {money(t.approved)} approved
                  </p>
                  <div className="mt-1 h-1.5 rounded-full bg-gray-100" aria-hidden>
                    <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(Number(t.claimed) / max) * 100}%` }} />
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

export default function ExpenseOverviewPage() {
  const kpis = useExpenseKpis();
  const qc = useQueryClient();
  const fetching = useIsFetching({ queryKey: expenseKeys.all }) > 0;
  return (
    <>
      <Toolbar title="Expense Overview">
        <IconButton label="Refresh the overview" icon={<RefreshCw className={fetching ? 'animate-spin' : undefined} />} onClick={() => void qc.invalidateQueries({ queryKey: expenseKeys.all })} />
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
          <CategoryCard />
        </div>
        <TopTeamsCard />
      </div>
    </>
  );
}
