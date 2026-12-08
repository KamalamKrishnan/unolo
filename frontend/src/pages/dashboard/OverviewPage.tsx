import { useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { TASK_STATUS_LABELS, type DashboardOverviewDTO, type LiveEmployeeRow, type OffDutyReason } from '@fieldops/shared';
import { Badge, Button, ButtonLink, Card, CardBody, CardHeader, CardSkeleton, DataTable, DotStat, ErrorState, PageHeader, PersonCell, SearchInput, Select, Tag, useToast, type ColumnDef } from '@/components/ui';
import { BarChart, GaugeChart } from '@/components/charts';
import { EmployeeCell } from '@/components/attendance';
import { liveTone, placeText, punchText, SOURCE_LABEL, timeAgo, UpdatedAt, useNow } from '@/components/dashboard';
import { usePermissions } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import { downloadAttendanceStatus, useDashboardOverview, useWorkingHours } from '@/services/dashboard';
import { useTaskOverview } from '@/services/tasks';
import { useExpenseKpis } from '@/services/expenses';
import { useMoney } from '@/components/orders';

type StatusFilter = 'all' | 'in' | 'out' | 'inactive' | 'none';
type Off = DashboardOverviewDTO['offDuty'][number];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthLabel = (ym: string) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
const prevMonth = (ym: string) => (ym.slice(5, 7) === '01' ? `${+ym.slice(0, 4) - 1}-12` : `${ym.slice(0, 4)}-${String(+ym.slice(5, 7) - 1).padStart(2, '0')}`);

const NO_TEAMS = [] as string[];

export default function DashboardOverviewPage() {
  const q = useDashboardOverview({ teamId: NO_TEAMS });
  const { can } = usePermissions();
  const toast = useToast();
  const now = useNow();
  const d = q.data;
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const tableRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    setDownloading(true);
    try {
      await downloadAttendanceStatus({ teamId: NO_TEAMS });
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setDownloading(false);
    }
  };

  const header = (
    <PageHeader
      title="Realtime Dashboard"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <UpdatedAt generatedAt={d?.generatedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} now={now} />
          {can('dashboard:export') && (
            <Button leftIcon={<Download />} onClick={() => void download()} loading={downloading}>
              Attendance Status
            </Button>
          )}
        </div>
      }
    />
  );

  if (q.error && !d)
    return (
      <>
        {header}
        <Card>
          <ErrorState onRetry={() => void q.refetch()} description={q.error.message} />
        </Card>
      </>
    );
  if (!d)
    return (
      <>
        {header}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <CardSkeleton key={i} height={200} />
          ))}
        </div>
        <CardSkeleton height={360} />
      </>
    );

  const t = d.totals;
  const showInactive = () => {
    setStatus('inactive');
    tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <>
      {header}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader title="Real Time Status" info="Who is punched in or out right now, today in the company time zone. Refreshes every minute." />
          <CardBody className="flex flex-col items-center gap-2">
            <GaugeChart value={t.punchedIn} total={t.punchedIn + t.punchedOut} centerLabel="Punched today" goodLabel="Punched in" badLabel="Punched out" size={190} />
            <div className="grid w-full grid-cols-2 gap-2">
              <DotStat value={t.punchedIn} label="Punched In" tone="success" />
              <DotStat value={t.punchedOut} label="Punched Out" tone="danger" />
            </div>
            <p className="text-xs text-ink-muted">
              <span className="font-semibold tabular-nums text-ink">{t.employees}</span> All Employees
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Punched In (Inactive)" info={`Employees who punched in, but no location has come from their phone for ${d.inactiveAfterMinutes} minutes. The app may be closed, the phone off, or GPS unavailable.`} />
          <CardBody className="flex flex-col items-center justify-center gap-2 py-8">
            <span className="text-4xl font-semibold tabular-nums text-ink">{t.inactive}</span>
            <span className="text-xs text-ink-muted">of {t.punchedIn} punched in</span>
            {t.inactive > 0 && (
              <Button variant="link" size="sm" onClick={showInactive}>
                Show who
              </Button>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Staffing Strength" info="Employees who punched in today, out of those scheduled to work today (weekly offs, holidays and approved leave excluded)." />
          <CardBody className="flex flex-col items-center justify-center gap-2 py-8">
            <span className="text-4xl font-semibold tabular-nums text-ink">
              {d.staffing.present} <span className="text-2xl font-normal text-ink-muted">/ {d.staffing.expected}</span>
            </span>
            <span className="text-xs text-ink-muted">{d.staffing.expected ? `${Math.round((d.staffing.present / d.staffing.expected) * 100)}% present` : 'Nobody is scheduled today'}</span>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Teamwise Attendance" info="Punched in and punched out today, per team." />
          {d.teams.length === 0 ? (
            <CardBody className="text-sm text-ink-muted">No employees.</CardBody>
          ) : (
            <ul className="max-h-[220px] divide-y divide-line overflow-y-auto px-4" aria-label="Teamwise attendance">
              {d.teams.map((tm) => (
                <li key={tm.teamId ?? 'none'} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 truncate text-ink">
                    {tm.team} <span className="text-xs text-ink-muted">({tm.total})</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3 tabular-nums">
                    <span className="flex items-center gap-1 text-success-ink" title="Punched in">
                      <span aria-hidden className="h-2 w-2 rounded-full bg-success" />
                      <span className="sr-only">Punched in </span>
                      {tm.punchedIn}
                    </span>
                    <span className="flex items-center gap-1 text-danger-ink" title="Punched out">
                      <span aria-hidden className="h-2 w-2 rounded-full bg-danger" />
                      <span className="sr-only">Punched out </span>
                      {tm.punchedOut}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3" ref={tableRef}>
        <EmployeesCard rows={d.rows} today={d.today} now={now} status={status} setStatus={setStatus} search={search} setSearch={setSearch} refreshing={q.isPlaceholderData} />
        <OffDutyCard rows={d.offDuty} />
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <div className={can('tasks:view') ? 'xl:col-span-2' : 'xl:col-span-3'}>
          <WorkingHoursCard today={d.today} />
        </div>
        {can('tasks:view') && <TaskStatusCard today={d.today} />}
      </div>
      {can('expenses:view') && <ExpenseOverviewCard />}
    </>
  );
}

/* ---------------- Employees ---------------- */

function EmployeesCard(props: { rows: LiveEmployeeRow[]; today: string; now: number; status: StatusFilter; setStatus: (s: StatusFilter) => void; search: string; setSearch: (s: string) => void; refreshing: boolean }) {
  const { rows, today, now, status, setStatus, search, setSearch } = props;
  const filtered = useMemo(() => {
    const t = search.trim().toLowerCase();
    return rows.filter((r) => {
      const okStatus = status === 'all' || (status === 'inactive' ? r.inactive : status === 'none' ? r.state === 'none' : r.state === status);
      return okStatus && (!t || r.employee.name.toLowerCase().includes(t) || r.employee.code.toLowerCase().includes(t));
    });
  }, [rows, status, search]);
  const columns = useMemo<ColumnDef<LiveEmployeeRow>[]>(
    () => [
      {
        id: 'employee',
        accessorFn: (r) => r.employee.name,
        header: 'Employee',
        cell: ({ row }) => <PersonCell name={row.original.employee.name} subtitle={`(${row.original.employee.code})`} status={liveTone(row.original)} />,
      },
      {
        id: 'attendance',
        accessorFn: (r) => r.punchedIn?.at ?? '',
        header: 'Attendance',
        cell: ({ row }) => {
          const r = row.original;
          const src = r.punchSource ? SOURCE_LABEL[r.punchSource] : undefined;
          return (
            <div className="flex flex-col items-start gap-1">
              <span className="text-sm">{punchText(r, today)}</span>
              {src && <Tag>{src}</Tag>}
            </div>
          );
        },
      },
      {
        id: 'location',
        accessorFn: (r) => r.lastLocation?.at ?? '',
        header: 'Last Location',
        cell: ({ row }) => {
          const l = row.original.lastLocation;
          if (!l) return <span className="text-ink-muted">No location yet</span>;
          return (
            <div className="min-w-0 max-w-[280px]">
              <p className="line-clamp-2 text-sm">{placeText(l)}</p>
              <p className="text-xs text-ink-muted">{timeAgo(l.at, now)}</p>
            </div>
          );
        },
      },
    ],
    [today, now],
  );
  return (
    <Card className="xl:col-span-2">
      <CardHeader
        title={`Employees (${filtered.length})`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select<StatusFilter>
              variant="pill"
              ariaLabel="Status"
              value={status}
              onValueChange={setStatus}
              options={[
                { value: 'all', label: 'All' },
                { value: 'in', label: 'Punched In' },
                { value: 'out', label: 'Punched Out' },
                { value: 'inactive', label: 'Inactive' },
                { value: 'none', label: 'Not punched' },
              ]}
              className="w-36"
            />
            <SearchInput variant="filled" value={search} onChange={setSearch} placeholder="Search Here" label="Search employees" className="w-full sm:w-52" />
          </div>
        }
      />
      <div className="p-2">
        <DataTable caption="Employees and their punch status today" columns={columns} data={filtered} getRowId={(r) => r.employee.id} pageSize={10} refreshing={props.refreshing} emptyTitle="No employees match" />
      </div>
    </Card>
  );
}

/* ---------------- Off duty ---------------- */

const REASON_TONE: Record<OffDutyReason, 'neutral' | 'info' | 'violet'> = { 'Weekly Off': 'neutral', 'Public Holiday': 'info', 'On Leave': 'violet' };

function OffDutyCard({ rows }: { rows: Off[] }) {
  const [team, setTeam] = useState('all');
  const [reason, setReason] = useState<'all' | OffDutyReason>('all');
  const [search, setSearch] = useState('');
  const teams = useMemo(() => [...new Set(rows.map((r) => r.team ?? 'No team'))].sort(), [rows]);
  const filtered = useMemo(() => {
    const t = search.trim().toLowerCase();
    return rows.filter((r) => (team === 'all' || (r.team ?? 'No team') === team) && (reason === 'all' || r.reason === reason) && (!t || r.employee.name.toLowerCase().includes(t)));
  }, [rows, team, reason, search]);
  const columns = useMemo<ColumnDef<Off>[]>(
    () => [
      { id: 'employee', accessorFn: (r) => r.employee.name, header: 'Employee', cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      { id: 'team', accessorFn: (r) => r.team ?? '', header: 'Team Name', cell: ({ row }) => row.original.team ?? '—' },
      { id: 'reason', accessorFn: (r) => r.reason, header: 'Status', cell: ({ row }) => <Badge tone={REASON_TONE[row.original.reason]}>{row.original.reason}</Badge> },
    ],
    [],
  );
  return (
    <Card>
      <CardHeader title={`Off Duty Employees (${filtered.length})`} info="Not punched in and not scheduled to work today: weekly off, public holiday or approved leave." />
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <Select variant="pill" ariaLabel="Team" value={team} onValueChange={setTeam} options={[{ value: 'all', label: 'All teams' }, ...teams.map((x) => ({ value: x, label: x }))]} className="w-32" />
        <Select<'all' | OffDutyReason>
          variant="pill"
          ariaLabel="Reason"
          value={reason}
          onValueChange={setReason}
          options={[{ value: 'all', label: 'All reasons' }, { value: 'Weekly Off', label: 'Weekly Off' }, { value: 'Public Holiday', label: 'Public Holiday' }, { value: 'On Leave', label: 'On Leave' }]}
          className="w-36"
        />
        <SearchInput variant="filled" value={search} onChange={setSearch} placeholder="Search Here" label="Search off duty employees" className="w-full" />
      </div>
      <div className="p-2">
        <DataTable caption="Off duty employees today" columns={columns} data={filtered} getRowId={(r) => r.employee.id} pageSize={6} emptyTitle="Everyone is scheduled to work today" />
      </div>
    </Card>
  );
}

/* ---------------- Working hours ---------------- */

function WorkingHoursCard({ today }: { today: string }) {
  const current = today.slice(0, 7);
  const [month, setMonth] = useState(current);
  const q = useWorkingHours(month === current ? undefined : month);
  const months = useMemo(() => {
    const out = [current];
    while (out.length < 6) out.push(prevMonth(out[out.length - 1]!));
    return out;
  }, [current]);
  const data = useMemo(() => (q.data?.days ?? []).map((x) => ({ ...x, label: String(+x.date.slice(8)) })), [q.data]);
  const worked = data.filter((x) => x.employees > 0);
  const peak = worked.reduce<(typeof data)[number] | null>((m, x) => (!m || x.avgHours > m.avgHours ? x : m), null);
  const mean = worked.length ? Math.round((worked.reduce((s, x) => s + x.avgHours, 0) / worked.length) * 10) / 10 : 0;
  const summary = worked.length
    ? `Average working hours per day in ${monthLabel(month)}: ${mean} hours on average over ${worked.length} days, highest ${peak!.avgHours} hours on day ${peak!.label}.`
    : `No working hours recorded in ${monthLabel(month)}.`;
  return (
    <Card>
      <CardHeader
        title="Daily Average Working Hours"
        info="For each day, the average time between punch-in and punch-out of the employees who worked that day."
        actions={<Select variant="pill" ariaLabel="Month" value={month} onValueChange={setMonth} options={months.map((m) => ({ value: m, label: m === current ? 'This Month' : monthLabel(m) }))} className="w-40" />}
      />
      <CardBody>
        {q.error ? (
          <ErrorState onRetry={() => void q.refetch()} description={q.error.message} />
        ) : !q.data ? (
          <CardSkeleton height={240} />
        ) : (
          <>
            {worked.length > 0 && (
              <p className="mb-2 text-sm text-ink-muted">
                <span className="font-semibold tabular-nums text-ink">{mean} h</span> average across {worked.length} working day{worked.length === 1 ? '' : 's'}
              </p>
            )}
            <BarChart data={worked.length ? data : []} xKey="label" series={[{ key: 'avgHours', label: 'Average hours' }]} valueFormatter={(v) => `${v} h`} ariaLabel={summary} emptyText="No punches in this month" />
          </>
        )}
      </CardBody>
    </Card>
  );
}

const TASK_DOT = { not_started: 'neutral', delayed: 'warning', in_progress: 'info', completed: 'success' } as const;

/** Today's tasks by status (shown with Tasks access). */
function TaskStatusCard({ today }: { today: string }) {
  const q = useTaskOverview({ from: today, to: today, teamId: [], templateId: [] });
  const c = q.data?.counts;
  return (
    <Card>
      <CardHeader
        title="Task Status Overview"
        info="Tasks scheduled for today. Delayed means not started after the scheduled start time."
        actions={
          <ButtonLink to="/tasks/management" variant="ghost" size="sm">
            View tasks
          </ButtonLink>
        }
      />
      <CardBody>
        {q.error && !c ? (
          <ErrorState compact onRetry={() => void q.refetch()} description={q.error.message} />
        ) : !c ? (
          <CardSkeleton height={120} />
        ) : (
          <div className="flex flex-col gap-4">
            <p>
              <span className="text-3xl font-semibold tabular-nums">{c.total}</span> <span className="text-sm text-ink-muted">tasks today</span>
            </p>
            <div className="grid grid-cols-2 gap-3">
              {(['not_started', 'delayed', 'in_progress', 'completed'] as const).map((s) => (
                <DotStat key={s} value={c[s]} label={TASK_STATUS_LABELS[s]} tone={TASK_DOT[s]} />
              ))}
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** Expense claims waiting on a decision or payment (shown with Expenses access). */
function ExpenseOverviewCard() {
  const q = useExpenseKpis();
  const money = useMoney();
  const k = q.data;
  const figures = k
    ? [
        { label: 'Pending approval', f: k.now.pending, tone: 'warning' as const },
        { label: 'Approved, not paid', f: k.now.approved, tone: 'info' as const },
        { label: `Pending over ${k.pendingOverdueDays} days`, f: k.now.overduePending, tone: 'danger' as const },
        { label: `Unpaid over ${k.approvedOverdueDays} days`, f: k.now.overdueApproved, tone: 'danger' as const },
      ]
    : [];
  return (
    <Card>
      <CardHeader
        title="Expense Overview"
        info="Expense claims now. Overdue limits come from Settings → Expenses."
        actions={
          <ButtonLink to="/expenses" variant="ghost" size="sm">
            View expenses
          </ButtonLink>
        }
      />
      <CardBody>
        {q.error && !k ? (
          <ErrorState compact onRetry={() => void q.refetch()} description={q.error.message} />
        ) : !k ? (
          <CardSkeleton height={96} />
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {figures.map(({ label, f, tone }) => (
              <li key={label} className="rounded-md border border-line px-4 py-3 text-center">
                <DotStat value={f.count} label={label} tone={tone} />
                <p className="mt-1 text-sm tabular-nums text-ink-muted">{money(f.amount)}</p>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
