import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { TASK_STATUS_LABELS, type TaskEmployeeSummary, type TaskOverviewDTO, type TaskStatus } from '@fieldops/shared';
import { Card, CardBody, CardHeader, CardSkeleton, DataTable, DotStat, EmptyState, ErrorState, IconButton, MultiSelect, SearchInput, Select, type ColumnDef } from '@/components/ui';
import { BarChart, DonutChart, STATUS_COLORS } from '@/components/charts';
import { addDaysKey, EmployeeCell, RangeControl, TeamFilter, Toolbar, useRangeParam } from '@/components/attendance';
import { minutesLabel } from '@/components/tasks';
import { useListState } from '@/hooks/useListState';
import { useTaskOptions, useTaskOverview } from '@/services/tasks';

const MAX_DAYS = 93;
/** Status colours (reserved for state), stacked bottom → top: done first. */
const STATUS_SERIES: { key: TaskStatus; color: string }[] = [
  { key: 'completed', color: STATUS_COLORS.success },
  { key: 'in_progress', color: '#2563EB' },
  { key: 'delayed', color: STATUS_COLORS.warning },
  { key: 'not_started', color: STATUS_COLORS.neutral },
];
const DOT_TONE: Record<TaskStatus, 'neutral' | 'warning' | 'info' | 'success'> = { not_started: 'neutral', delayed: 'warning', in_progress: 'info', completed: 'success' };
const shortDay = (key: string) => `${key.slice(8)}/${key.slice(5, 7)}`;
type Metric = 'completed' | 'rate';

function TopPerformers({ rows }: { rows: TaskEmployeeSummary[] }) {
  const [metric, setMetric] = useState<Metric>('completed');
  const [search, setSearch] = useState('');
  const rate = (r: TaskEmployeeSummary) => (r.total ? Math.round((r.completed / r.total) * 100) : 0);
  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return rows
      .filter((r) => !s || r.employee.name.toLowerCase().includes(s) || r.employee.code.toLowerCase().includes(s))
      .sort((a, b) => (metric === 'rate' ? rate(b) - rate(a) : 0) || b.completed - a.completed || a.employee.name.localeCompare(b.employee.name))
      .slice(0, 5);
  }, [rows, metric, search]);
  const max = Math.max(1, ...list.map((r) => (metric === 'rate' ? 100 : r.completed)));
  return (
    <Card>
      <CardHeader
        title="Top Performing Employees"
        info="Ranked by tasks completed in the period, or by the share of their tasks they completed."
        actions={
          <Select<Metric>
            variant="pill"
            ariaLabel="Rank by"
            value={metric}
            onValueChange={setMetric}
            options={[
              { value: 'completed', label: 'Tasks completed' },
              { value: 'rate', label: 'Completion rate' },
            ]}
          />
        }
      />
      <CardBody className="flex flex-col gap-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Search Employee…" label="Search top performers" />
        {list.length === 0 ? (
          <EmptyState compact title={rows.length ? 'No one matches' : 'No tasks in this period'} />
        ) : (
          <ol className="flex flex-col gap-3" aria-label="Top performing employees">
            {list.map((r, i) => {
              const value = metric === 'rate' ? rate(r) : r.completed;
              return (
                <li key={r.employee.id} className="flex items-center gap-3">
                  <span className="w-5 text-right text-sm tabular-nums text-ink-muted">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="truncate font-medium">{r.employee.name}</span>
                      <span className="shrink-0 tabular-nums">{metric === 'rate' ? `${value}%` : `${value} of ${r.total}`}</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-gray-100" aria-hidden>
                      <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(value / max) * 100}%` }} />
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </CardBody>
    </Card>
  );
}

function Summary({ d }: { d: TaskOverviewDTO }) {
  return (
    <Card>
      <CardHeader title="Task Status" info="Tasks scheduled in the period. Delayed means not started after the scheduled start time." />
      <CardBody className="flex flex-col gap-4">
        <div>
          <p className="text-3xl font-semibold tabular-nums">{d.completionRate}%</p>
          <p className="text-sm text-ink-muted">
            completed · {d.counts.completed} of {d.counts.total} tasks
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {(['not_started', 'delayed', 'in_progress', 'completed'] as const).map((s) => (
            <DotStat key={s} value={d.counts[s]} label={TASK_STATUS_LABELS[s]} tone={DOT_TONE[s]} />
          ))}
        </div>
      </CardBody>
    </Card>
  );
}

const Mini = ({ title, value, note, info }: { title: string; value: string; note: string; info: string }) => (
  <Card>
    <CardHeader title={title} info={info} />
    <CardBody>
      <p className="text-3xl font-semibold tabular-nums">{value}</p>
      <p className="text-sm text-ink-muted">{note}</p>
    </CardBody>
  </Card>
);

export default function TasksOverviewPage() {
  const ls = useListState({ filterKeys: ['teamId', 'templateId'] as const });
  const range = useRangeParam((t) => ({ from: addDaysKey(t, -6), to: t }), MAX_DAYS);
  const q = useTaskOverview({ from: range.from, to: range.to, teamId: ls.filters.teamId, templateId: ls.filters.templateId });
  const options = useTaskOptions();
  const d = q.data;

  const columns = useMemo<ColumnDef<TaskEmployeeSummary>[]>(
    () => [
      { id: 'employee', header: 'Employee', enableSorting: false, minSize: 200, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} sub={row.original.team} /> },
      { id: 'completed', header: 'Tasks Completed', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{`${row.original.completed} / ${row.original.total}`}</span> },
      { id: 'avgPerDay', header: 'Avg Tasks / Day', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.avgPerDay}</span> },
      { id: 'avgDuration', header: 'Average Duration', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{minutesLabel(row.original.avgDurationMinutes)}</span> },
      { id: 'totalDuration', header: 'Total Duration', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{minutesLabel(row.original.totalDurationMinutes)}</span> },
      { id: 'forms', header: 'Forms Submitted', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.formsSubmitted}</span> },
    ],
    [],
  );

  const daily = useMemo(() => (d?.daily ?? []).map((x) => ({ ...x, label: shortDay(x.date) })), [d]);
  const dailySummary = d ? `Tasks per day from ${d.from} to ${d.to}: ${d.counts.completed} completed, ${d.counts.in_progress} in progress, ${d.counts.delayed} delayed, ${d.counts.not_started} not yet started.` : '';
  const typeSummary = d ? `Tasks by type: ${d.byTemplate.map((t) => `${t.name} ${t.count}`).join(', ')}.` : '';

  return (
    <>
      <Toolbar title="Tasks Overview">
        <RangeControl from={range.from} to={range.to} today={range.today} maxDays={MAX_DAYS} onChange={range.setRange} />
        <MultiSelect
          value={ls.filters.templateId}
          onChange={(v) => ls.setFilters({ templateId: v })}
          options={(options.data?.templates ?? []).map((t) => ({ value: t.id, label: t.name }))}
          placeholder="All task types"
          className="w-44"
        />
        <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        <IconButton label="Refresh overview" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
      </Toolbar>
      {q.error && !d ? (
        <Card>
          <ErrorState onRetry={() => void q.refetch()} description={q.error.message} />
        </Card>
      ) : !d ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <CardSkeleton key={i} height={200} />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            <Summary d={d} />
            <Mini
              title="Started on Time"
              value={d.onTimeRate === null ? '—' : `${d.onTimeRate}%`}
              note={d.onTimeRate === null ? 'No task started yet' : 'of started tasks began by their scheduled time'}
              info="Share of started tasks whose start was no later than the scheduled start time."
            />
            <Mini title="Average Duration" value={minutesLabel(d.avgDurationMinutes)} note="from start to completion" info="Average time from starting to completing a task, for completed tasks." />
            <TopPerformers rows={d.employees} />
          </div>
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Tasks Overview" info="Tasks per scheduled day, by status." />
              <CardBody>
                <BarChart
                  data={daily}
                  xKey="label"
                  stacked
                  ariaLabel={dailySummary}
                  emptyText="No tasks in this period"
                  series={STATUS_SERIES.map((s) => ({ key: s.key, label: TASK_STATUS_LABELS[s.key], color: s.color }))}
                  height={260}
                />
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Task Distribution" info="Tasks in the period by task type." />
              <CardBody>
                <DonutChart data={d.byTemplate.map((t) => ({ name: t.name, value: t.count }))} ariaLabel={typeSummary} emptyText="No tasks in this period" height={260} />
              </CardBody>
            </Card>
          </div>
          <h2 className="px-1 pt-1 text-base font-medium">Task Summary</h2>
          <DataTable
            caption="Task summary by employee"
            columns={columns}
            data={d.employees}
            getRowId={(r) => r.employee.id}
            refreshing={q.isPlaceholderData}
            pageSize={10}
            emptyTitle="No tasks in this period"
            emptyDescription="Employees appear here once they have tasks in the chosen dates."
          />
        </>
      )}
    </>
  );
}
