import { useMemo, useState } from 'react';
import { BellRing, Eye, X } from 'lucide-react';
import { DEVICE_ISSUES, NOTIFY_COOLDOWN_MINUTES, type ComplianceRow, type ComplianceState } from '@fieldops/shared';
import { Badge, Button, Card, CardSkeleton, DataTable, ErrorState, SearchInput, Select, useToast, type ColumnDef } from '@/components/ui';
import { EmployeeCell, Toolbar } from '@/components/attendance';
import { timeAgo, useNow } from '@/components/dashboard';
import { usePermissions } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import { useCompliance, useNotifyCompliance } from '@/services/dashboard';

type Kind = 'app' | 'location';
type Filter = 'all' | 'bad_app' | 'bad_location';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (key: string) => `${MON[+key.slice(5, 7) - 1]} ${key.slice(8)}`;
const NO_TEAMS = [] as string[];

const STATE: Record<ComplianceState, { tone: 'success' | 'danger' | 'neutral'; label: string }> = {
  good: { tone: 'success', label: 'Good' },
  bad: { tone: 'danger', label: 'Bad' },
  none: { tone: 'neutral', label: 'No Data' },
};
const issueText = (issues: string[]) => issues.map((i) => DEVICE_ISSUES[i as keyof typeof DEVICE_ISSUES]?.label ?? i).join('; ');

function StateBadge({ state, issues }: { state: ComplianceState; issues?: string[] }) {
  const s = STATE[state];
  const detail = issues?.length ? issueText(issues) : undefined;
  return (
    <span title={detail}>
      <Badge tone={s.tone} dot={state !== 'none'}>
        {s.label}
      </Badge>
      {detail && <span className="sr-only">: {detail}</span>}
    </span>
  );
}

export default function CompliancePage() {
  const [days, setDays] = useState(7);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  // Always fetch everyone so the yesterday counts and "Notify All" don't depend on the table filter.
  const q = useCompliance({ days, filter: 'all', teamId: NO_TEAMS });
  const notify = useNotifyCompliance();
  const { can } = usePermissions();
  const toast = useToast();
  const now = useNow(60_000);
  const d = q.data;
  const yIdx = d ? d.days.indexOf(d.yesterday) : -1;
  const badYesterday = (r: ComplianceRow, k: Kind) => yIdx >= 0 && r.days[yIdx]?.[k] === 'bad';
  const lists = useMemo(() => ({ app: (d?.rows ?? []).filter((r) => badYesterday(r, 'app')), location: (d?.rows ?? []).filter((r) => badYesterday(r, 'location')) }), [d]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const t = search.trim().toLowerCase();
    const base = filter === 'all' ? (d?.rows ?? []) : lists[filter === 'bad_app' ? 'app' : 'location'];
    return base.filter((r) => !t || r.employee.name.toLowerCase().includes(t) || r.employee.code.toLowerCase().includes(t));
  }, [d, lists, filter, search]);

  const send = async (employeeIds: string[], kind: Kind, who: string) => {
    try {
      const r = await notify.mutateAsync({ employeeIds, kind });
      if (r.sent) toast.success(`Reminder sent to ${r.sent === 1 ? who : `${r.sent} people`}`, r.skipped ? `${r.skipped} already reminded in the last ${NOTIFY_COOLDOWN_MINUTES} minutes` : 'They will see it the next time their app syncs.');
      else toast.info('Already reminded', `Reminders go at most once every ${NOTIFY_COOLDOWN_MINUTES} minutes.`);
    } catch (e) {
      toast.error('Could not send the reminder', e instanceof ApiError ? e.message : undefined);
    }
  };

  const columns = useMemo<ColumnDef<ComplianceRow>[]>(() => {
    if (!d) return [];
    const cols: ColumnDef<ComplianceRow>[] = [
      { id: 'employee', accessorFn: (r) => r.employee.name, header: 'Employee', cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} sub={row.original.team} /> },
      {
        id: 'app',
        accessorFn: (r) => r.appVersion ?? '',
        header: 'App Version',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="tabular-nums">{row.original.appVersion ?? '—'}</p>
            {row.original.device && <p className="truncate text-xs text-ink-muted">{row.original.device}</p>}
          </div>
        ),
      },
      { id: 'appSetting', accessorFn: (r) => r.appSetting, header: 'App Setting', cell: ({ row }) => <StateBadge state={row.original.appSetting} issues={row.original.issues.filter((i) => DEVICE_ISSUES[i].kind === 'app')} /> },
      { id: 'locationSetting', accessorFn: (r) => r.locationSetting, header: 'Location Setting', cell: ({ row }) => <StateBadge state={row.original.locationSetting} issues={row.original.issues.filter((i) => DEVICE_ISSUES[i].kind === 'location')} /> },
      ...d.days.map(
        (date, i): ColumnDef<ComplianceRow> => ({
          id: `day-${date}`,
          header: short(date),
          enableSorting: false,
          cell: ({ row }) => {
            const x = row.original.days[i]!;
            const state: ComplianceState = x.app === 'none' && x.location === 'none' ? 'none' : x.app === 'bad' || x.location === 'bad' ? 'bad' : 'good';
            return <StateBadge state={state} issues={x.issues} />;
          },
        }),
      ),
      {
        id: 'badDays',
        accessorFn: (r) => r.badDays,
        header: 'Bad Days',
        cell: ({ row }) => (
          <span className="flex items-center gap-1.5 whitespace-nowrap tabular-nums">
            {row.original.badDays}
            {row.original.flagged && <Badge tone="danger">Flagged</Badge>}
          </span>
        ),
      },
      { id: 'notified', accessorFn: (r) => r.lastNotifiedAt ?? '', header: 'Last Reminder', cell: ({ row }) => <span className="whitespace-nowrap text-xs">{row.original.lastNotifiedAt ? timeAgo(row.original.lastNotifiedAt, now) : '—'}</span> },
    ];
    if (can('dashboard:edit'))
      cols.push({
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          const kinds = (['app', 'location'] as const).filter((k) => (k === 'app' ? r.appSetting : r.locationSetting) === 'bad');
          return (
            <Button
              size="sm"
              variant="outline"
              leftIcon={<BellRing />}
              disabled={!kinds.length || notify.isPending}
              title={kinds.length ? undefined : 'Settings are fine in the latest report'}
              aria-label={`Notify ${r.employee.name}`}
              onClick={() => void Promise.all(kinds.map((k) => send([r.employee.id], k, r.employee.name)))}
            >
              Notify
            </Button>
          );
        },
      });
    return cols;
  }, [d, now, notify.isPending]); // eslint-disable-line react-hooks/exhaustive-deps

  const toolbar = (
    <Toolbar title="Compliance Status">
      <Select ariaLabel="Days shown" value={String(days)} onValueChange={(v) => setDays(+v)} options={[{ value: '7', label: 'Last 7 days' }, { value: '14', label: 'Last 14 days' }]} className="w-36" />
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
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <CardSkeleton height={130} />
          <CardSkeleton height={130} />
        </div>
        <CardSkeleton height={360} />
      </>
    );

  const kpi = (kind: Kind, title: string) => {
    const list = lists[kind];
    const f: Filter = kind === 'app' ? 'bad_app' : 'bad_location';
    return (
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-sm text-ink-muted">{title}</h2>
        <p className="text-3xl font-semibold tabular-nums text-ink">{list.length}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" leftIcon={<Eye />} onClick={() => setFilter(f)} disabled={!list.length} aria-pressed={filter === f}>
            View Names
          </Button>
          {can('dashboard:edit') && (
            <Button size="sm" leftIcon={<BellRing />} onClick={() => void send(list.map((r) => r.employee.id), kind, list[0]?.employee.name ?? '')} disabled={!list.length} loading={notify.isPending && notify.variables?.kind === kind && notify.variables.employeeIds.length > 1}>
              Notify All
            </Button>
          )}
        </div>
      </Card>
    );
  };

  return (
    <>
      {toolbar}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {kpi('app', 'No of People having bad app settings yesterday')}
        {kpi('location', 'No of People having bad location settings yesterday')}
      </div>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-base font-medium">
            Compliance Status <span className="tabular-nums">({rows.length})</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {filter !== 'all' && (
              <Button size="sm" variant="ghost" leftIcon={<X />} onClick={() => setFilter('all')}>
                {filter === 'bad_app' ? 'Bad app settings yesterday' : 'Bad location settings yesterday'} · Show everyone
              </Button>
            )}
            <SearchInput value={search} onChange={setSearch} placeholder="Search Here" label="Search employees" className="w-full sm:w-52" />
          </div>
        </div>
        <p className="px-4 pt-2 text-xs text-ink-muted">
          From the phone-health reports sent by the app. A day is Bad if any report that day found a problem; hover a status to see it. People with {d.badDaysLimit} or more bad days in the window are flagged
          ({d.flagged}); change the limit in Settings → Compliance.
        </p>
        <div className="p-2">
          <DataTable caption="Phone compliance per employee and day" columns={columns} data={rows} getRowId={(r) => r.employee.id} pageSize={20} refreshing={q.isPlaceholderData} emptyTitle="No employees match" />
        </div>
      </Card>
    </>
  );
}
