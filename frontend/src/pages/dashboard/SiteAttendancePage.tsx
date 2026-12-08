import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, RefreshCw } from 'lucide-react';
import type { SiteVisitRow } from '@fieldops/shared';
import { Button, DataTable, DatePicker, IconButton, SearchInput, useToast, type ColumnDef } from '@/components/ui';
import { dateToKey, EmployeeCell, keyToDate, TeamFilter, Toolbar, useCompanyToday } from '@/components/attendance';
import { minutesLabel, time12 } from '@/components/tasks';
import { MapView } from '@/components/map';
import { Can } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import { downloadSiteAttendance, useSiteAttendance } from '@/services/dashboard';

/**
 * Dashboard → Site Attendance (Inferred): who was at which client site on a day, from location
 * samples and punch locations inside each site's radius (Clients & Sites).
 */
export default function SiteAttendancePage() {
  const toast = useToast();
  const today = useCompanyToday();
  const [sp, setSp] = useSearchParams();
  const date = sp.get('date') ?? today;
  const teamId = sp.getAll('teamId');
  const [search, setSearch] = useState('');
  const params = { date, teamId, search };
  const q = useSiteAttendance(params);
  const [selected, setSelected] = useState<string | undefined>();
  const [downloading, setDownloading] = useState(false);
  const d = q.data;

  const set = (patch: { date?: string | null; teamId?: string[] }) =>
    setSp((prev) => {
      const next = new URLSearchParams(prev);
      if (patch.date !== undefined) patch.date ? next.set('date', patch.date) : next.delete('date');
      if (patch.teamId) {
        next.delete('teamId');
        patch.teamId.forEach((t) => next.append('teamId', t));
      }
      return next;
    });

  const markers = useMemo(() => {
    const seen = new Map<string, { row: SiteVisitRow; people: number }>();
    for (const r of d?.rows ?? []) {
      const m = seen.get(r.client.id);
      if (m) m.people++;
      else seen.set(r.client.id, { row: r, people: 1 });
    }
    return [...seen.values()].map(({ row, people }) => ({
      id: row.client.id,
      position: [row.client.lat, row.client.lng] as [number, number],
      title: `${row.client.name}: ${people} employee${people === 1 ? '' : 's'}`,
      tone: 'success' as const,
      number: people,
    }));
  }, [d]);

  const columns = useMemo<ColumnDef<SiteVisitRow>[]>(
    () => [
      {
        id: 'client',
        header: 'Client / Site',
        enableSorting: false,
        minSize: 200,
        cell: ({ row }) => (
          <span>
            <span className="font-medium">{row.original.client.name}</span>
            {row.original.client.address && <span className="block max-w-[260px] truncate text-xs text-ink-muted">{row.original.client.address}</span>}
          </span>
        ),
      },
      { id: 'employee', header: 'Employee Name', enableSorting: false, minSize: 190, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} sub={row.original.team} /> },
      { id: 'first', header: 'First Seen', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{time12(row.original.firstSeen)}</span> },
      { id: 'last', header: 'Last Seen', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{time12(row.original.lastSeen)}</span> },
      { id: 'minutes', header: 'Time at Site', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{minutesLabel(row.original.minutes)}</span> },
      { id: 'samples', header: 'Location Samples', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.samples}</span> },
    ],
    [],
  );

  const download = async () => {
    setDownloading(true);
    try {
      await downloadSiteAttendance(params);
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <Toolbar title="Site Attendance" count={d?.rows.length}>
        <SearchInput value={search} onChange={setSearch} placeholder="Search Here.." label="Search by client or employee" className="w-full sm:w-56" />
        <DatePicker ariaLabel="Date" stepper value={keyToDate(date)} onChange={(v) => v && set({ date: dateToKey(v) === today ? null : dateToKey(v) })} maxDate={keyToDate(today)} className="w-40" />
        <TeamFilter value={teamId} onChange={(v) => set({ teamId: v })} />
        <IconButton label="Refresh site attendance" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="dashboard:export">
          <Button variant="outline" leftIcon={<Download />} onClick={() => void download()} loading={downloading} disabled={!d?.rows.length}>
            Download
          </Button>
        </Can>
      </Toolbar>
      {d && (
        <p className="px-1 text-sm text-ink-muted">
          {d.sitesVisited} of {d.siteCount} sites with a location visited · {d.employeesSeen} employee{d.employeesSeen === 1 ? '' : 's'} seen at a site
          {d.truncated && ' · Showing the first part of the day only (too many location samples).'}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <DataTable
            caption="Site attendance"
            columns={columns}
            data={d?.rows ?? []}
            getRowId={(r) => `${r.client.id}|${r.employee.id}`}
            loading={q.isPending}
            refreshing={q.isPlaceholderData}
            error={q.error}
            onRetry={() => void q.refetch()}
            onRowClick={(r) => setSelected(r.client.id)}
            emptyTitle={d && d.siteCount === 0 ? 'No sites with a location' : 'Nobody was seen at a site'}
            emptyDescription={
              d && d.siteCount === 0
                ? 'Add a location to clients in Clients & Sites to see who visits them.'
                : 'Presence comes from location samples and punches inside a site’s radius. Try another date or team.'
            }
          />
        </div>
        <div className="xl:col-span-2">
          <MapView ariaLabel="Client sites visited on this day" markers={markers} selectedId={selected} onMarkerClick={setSelected} height={480} className="border border-line" />
        </div>
      </div>
    </>
  );
}
