import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { AttendanceOverviewDTO } from '@fieldops/shared';
import { Badge, Card, CardBody, CardHeader, CardSkeleton, DataTable, DotStat, ErrorState, IconButton, SearchInput, SegmentedControl, Select, type ColumnDef } from '@/components/ui';
import { BarChart, CHART_COLORS, GaugeChart, LineChart, STATUS_COLORS } from '@/components/charts';
import { dayLabel, EmployeeCell, TeamFilter, Toolbar } from '@/components/attendance';
import { useListState } from '@/hooks/useListState';
import { useAttendanceOverview } from '@/services/attendance';

type Live = AttendanceOverviewDTO['liveStatus'][number];
type Off = AttendanceOverviewDTO['offDuty'][number];
type LiveFilter = 'all' | 'in' | 'out' | 'none';
const PERIODS = [7, 14, 30] as const;

const STATE_BADGE: Record<Live['state'], JSX.Element> = {
  in: <Badge tone="success" dot>Punched In</Badge>,
  out: <Badge tone="danger" dot>Punched Out</Badge>,
  none: <Badge tone="neutral">Not punched</Badge>,
};

export default function AttendanceOverviewPage() {
  const ls = useListState({ filterKeys: ['teamId', 'days'] as const });
  const days = PERIODS.find((p) => String(p) === ls.filters.days[0]) ?? 7;
  const q = useAttendanceOverview({ days, teamId: ls.filters.teamId });
  const [live, setLive] = useState<LiveFilter>('all');
  const [search, setSearch] = useState('');
  const d = q.data;

  const series = useMemo(() => (d?.series ?? []).map((p) => ({ ...p, label: dayLabel(p.date).date })), [d]);
  const liveRows = useMemo(() => {
    const t = search.trim().toLowerCase();
    return (d?.liveStatus ?? []).filter((r) => (live === 'all' || r.state === live) && (!t || r.employee.name.toLowerCase().includes(t) || r.employee.code.toLowerCase().includes(t)));
  }, [d, live, search]);

  const liveColumns = useMemo<ColumnDef<Live>[]>(
    () => [
      { id: 'employee', accessorFn: (r) => r.employee.name, header: 'Employee', cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} sub={row.original.team} /> },
      { id: 'in', accessorFn: (r) => r.firstIn ?? '', header: 'Punched In', cell: ({ row }) => <span className="tabular-nums">{row.original.firstIn ?? '—'}</span> },
      { id: 'out', accessorFn: (r) => r.lastOut ?? '', header: 'Punched Out', cell: ({ row }) => <span className="tabular-nums">{row.original.lastOut ?? '—'}</span> },
      { id: 'location', header: 'Last Location', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 max-w-[260px]">{row.original.lastAddress ?? '—'}</span> },
      { id: 'state', accessorFn: (r) => r.state, header: 'Status', cell: ({ row }) => STATE_BADGE[row.original.state] },
    ],
    [],
  );
  const offColumns = useMemo<ColumnDef<Off>[]>(
    () => [
      { id: 'employee', accessorFn: (r) => r.employee.name, header: 'Employee', cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      { id: 'team', accessorFn: (r) => r.team ?? '', header: 'Team Name', cell: ({ row }) => row.original.team ?? '—' },
      { id: 'reason', accessorFn: (r) => r.reason, header: 'Status', cell: ({ row }) => <Badge tone={row.original.reason === 'Public Holiday' ? 'info' : row.original.reason === 'On Leave' ? 'violet' : 'neutral'}>{row.original.reason}</Badge> },
    ],
    [],
  );

  const toolbar = (
    <Toolbar title="Overview">
      <Select
        ariaLabel="Period"
        value={String(days)}
        onValueChange={(v) => ls.setFilters({ days: v === '7' ? [] : [v] })}
        options={PERIODS.map((p) => ({ value: String(p), label: `Last ${p} days` }))}
        className="w-36"
      />
      <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
      <IconButton label="Refresh overview" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
    </Toolbar>
  );

  if (q.error && !d)
    return (
      <>
        {toolbar}
        <Card>
          <ErrorState onRetry={() => void q.refetch()} description={q.error.message} />
        </Card>
      </>
    );
  if (!d)
    return (
      <>
        {toolbar}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <CardSkeleton />
          <CardSkeleton className="lg:col-span-2" />
        </div>
      </>
    );

  const t = d.totals;
  return (
    <>
      {toolbar}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3" aria-busy={q.isPlaceholderData || undefined}>
        <Card>
          <CardHeader title={`Real time Status (${t.employees})`} info="Today, in the company time zone. Updates every minute." />
          <CardBody className="flex flex-col items-center gap-3">
            <GaugeChart value={t.punchedIn} total={t.punchedIn + t.punchedOut} centerLabel="Punched today" goodLabel="Punched in" badLabel="Punched out" />
            <div className="grid w-full grid-cols-2 gap-2">
              <DotStat value={t.punchedIn} label="Punched In" tone="success" />
              <DotStat value={t.punchedOut} label="Punched Out" tone="danger" />
              <DotStat value={t.notMarked} label="Not Marked" tone="warning" />
              <DotStat value={t.offDuty} label="Off Duty" tone="neutral" />
            </div>
          </CardBody>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Attendance Overview" info="Employees per day by attendance status." />
          <CardBody>
            <BarChart
              data={series}
              xKey="label"
              stacked
              ariaLabel={`Attendance over the last ${days} days: present, absent, weekly off and holiday counts per day`}
              series={[
                { key: 'present', label: 'Present', color: STATUS_COLORS.success },
                { key: 'absent', label: 'Absent', color: STATUS_COLORS.danger },
                { key: 'weeklyOff', label: 'Weekly Off', color: STATUS_COLORS.neutral },
                { key: 'holiday', label: 'Public Holiday', color: CHART_COLORS[0] },
              ]}
            />
          </CardBody>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Average Working Hours" info="Average hours between punch-in and punch-out, for employees who punched." />
          <CardBody>
            <LineChart data={series} xKey="label" series={[{ key: 'avgHours', label: 'Average hours' }]} valueFormatter={(v) => `${v} h`} ariaLabel={`Average working hours per day over the last ${days} days`} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={`Off Duty Employees (${d.offDuty.length})`} />
          <div className="p-2">
            <DataTable caption="Off duty employees today" columns={offColumns} data={d.offDuty} getRowId={(r) => r.employee.id} pageSize={5} emptyTitle="Everyone is scheduled to work today" />
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader
          title={`Employees (${d.liveStatus.length})`}
          actions={
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
              <SegmentedControl<LiveFilter>
                ariaLabel="Punch status"
                size="sm"
                value={live}
                onChange={setLive}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'in', label: 'Punched In', count: t.punchedIn, tone: 'success' },
                  { value: 'out', label: 'Punched Out', count: t.punchedOut, tone: 'danger' },
                  { value: 'none', label: 'Not punched' },
                ]}
              />
              <SearchInput value={search} onChange={setSearch} placeholder="Search Here.." label="Search employees" className="w-full sm:w-52" />
            </div>
          }
        />
        <div className="p-2">
          <DataTable caption="Today's punch status" columns={liveColumns} data={liveRows} getRowId={(r) => r.employee.id} pageSize={10} emptyTitle="No employees match" />
        </div>
      </Card>
    </>
  );
}
