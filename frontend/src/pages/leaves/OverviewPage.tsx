import { useMemo } from 'react';
import { RefreshCw } from 'lucide-react';
import { LEAVE_SESSION_LABELS, type LeaveOverviewDTO } from '@fieldops/shared';
import { Badge, ButtonLink, Card, CardBody, CardHeader, CardSkeleton, DataTable, EmptyState, ErrorState, IconButton, Select, type ColumnDef } from '@/components/ui';
import { BarChart } from '@/components/charts';
import { EmployeeCell, TeamFilter, Toolbar, useCompanyToday } from '@/components/attendance';
import { daysLabel } from '@/components/leaves';
import { useListState } from '@/hooks/useListState';
import { useLeaveOverview } from '@/services/leaves';

type OnLeave = LeaveOverviewDTO['onLeaveToday'][number];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym: string) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;

export default function LeaveOverviewPage() {
  const today = useCompanyToday();
  const ls = useListState({ filterKeys: ['teamId', 'month', 'year'] as const });
  const thisMonth = today.slice(0, 7);
  const thisYear = +today.slice(0, 4);
  const month = ls.filters.month[0] ?? thisMonth;
  const year = Number(ls.filters.year[0] ?? thisYear);
  const q = useLeaveOverview({ month, year, teamId: ls.filters.teamId });
  const d = q.data;

  // The last 24 months (newest first) and a few years around this one.
  const monthOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    let y = thisYear;
    let m = +thisMonth.slice(5, 7);
    for (let i = 0; i < 24; i++) {
      const v = `${y}-${String(m).padStart(2, '0')}`;
      out.push({ value: v, label: monthLabel(v) });
      if (--m === 0) {
        m = 12;
        y--;
      }
    }
    return out;
  }, [thisMonth, thisYear]);
  const yearOptions = [thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => ({ value: String(y), label: String(y) }));

  const byType = useMemo(() => (d?.byType ?? []).map((t) => ({ name: t.leaveType.name, days: t.days })), [d]);
  const byMonth = useMemo(() => (d?.byMonth ?? []).map((m) => ({ label: MONTHS[+m.month.slice(5, 7) - 1]!, days: m.days })), [d]);
  const yearTotal = byMonth.reduce((s, m) => s + m.days, 0);

  const columns = useMemo<ColumnDef<OnLeave>[]>(
    () => [
      { id: 'employee', accessorFn: (r) => r.employee.name, header: 'Employee', cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      { id: 'team', accessorFn: (r) => r.team ?? '', header: 'Team Name', cell: ({ row }) => row.original.team ?? '—' },
      { id: 'type', accessorFn: (r) => r.leaveType, header: 'Leave Type', cell: ({ row }) => <Badge tone="violet">{row.original.leaveType}</Badge> },
      { id: 'session', accessorFn: (r) => r.session, header: 'Session', cell: ({ row }) => LEAVE_SESSION_LABELS[row.original.session] },
    ],
    [],
  );

  const toolbar = (
    <Toolbar title="Overview">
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
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </>
    );

  return (
    <>
      {toolbar}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-busy={q.isPlaceholderData || undefined}>
        <Card>
          <CardBody className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm text-ink-muted">Pending leave requests</p>
              <p className="text-2xl font-medium tabular-nums">{d.pendingRequests}</p>
            </div>
            <ButtonLink to="/leaves/requests" variant="outline" size="sm" aria-label="Review pending leave requests">
              Review
            </ButtonLink>
          </CardBody>
        </Card>
        <Card>
          <CardBody className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm text-ink-muted">Pending comp off requests</p>
              <p className="text-2xl font-medium tabular-nums">{d.pendingCompOff}</p>
            </div>
            <ButtonLink to="/leaves/comp-off" variant="outline" size="sm" aria-label="Review pending comp off requests">
              Review
            </ButtonLink>
          </CardBody>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" aria-busy={q.isPlaceholderData || undefined}>
        <Card>
          <CardHeader
            title="Approved Leaves by Type"
            info="Approved leave days falling in the month, by leave type. A request spanning months is split across them."
            actions={<Select ariaLabel="Month" variant="pill" value={month} onValueChange={(v) => ls.setFilters({ month: v === thisMonth ? [] : [v] })} options={monthOptions} className="w-32" />}
          />
          <CardBody>
            {byType.length ? (
              <BarChart
                data={byType}
                xKey="name"
                series={[{ key: 'days', label: 'Days' }]}
                valueFormatter={(v) => daysLabel(v)}
                ariaLabel={`Approved leave days in ${monthLabel(month)} by type: ${byType.map((t) => `${t.name} ${daysLabel(t.days)}`).join(', ')}`}
              />
            ) : (
              <EmptyState compact title={`No approved leave in ${monthLabel(month)}`} />
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title="Approved Leaves"
            info="Approved leave days per month of the year."
            actions={<Select ariaLabel="Year" variant="pill" value={String(year)} onValueChange={(v) => ls.setFilters({ year: +v === thisYear ? [] : [v] })} options={yearOptions} className="w-24" />}
          />
          <CardBody>
            {yearTotal ? (
              <BarChart
                data={byMonth}
                xKey="label"
                series={[{ key: 'days', label: 'Days' }]}
                valueFormatter={(v) => daysLabel(v)}
                ariaLabel={`Approved leave days per month in ${year}: ${byMonth.filter((m) => m.days).map((m) => `${m.label} ${daysLabel(m.days)}`).join(', ')}`}
              />
            ) : (
              <EmptyState compact title={`No approved leave in ${year}`} />
            )}
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader title={`On Leave Today (${d.onLeaveToday.length})`} />
        <div className="p-2">
          <DataTable
            caption="Employees on approved leave today"
            columns={columns}
            data={d.onLeaveToday}
            getRowId={(r) => r.employee.id}
            pageSize={10}
            emptyTitle="Nobody is on leave today"
          />
        </div>
      </Card>
    </>
  );
}
