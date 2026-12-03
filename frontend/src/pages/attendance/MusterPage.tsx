import { useState } from 'react';
import { CheckSquare, Download, RefreshCw, X } from 'lucide-react';
import { DAY_STATUS_LABELS, MARKABLE_STATUSES, type MarkableStatus, type MusterCell, type MusterRow } from '@fieldops/shared';
import { Button, DropdownMenu, IconButton, SearchInput, Tooltip, useToast } from '@/components/ui';
import {
  addDaysKey,
  CalendarGrid,
  EmployeeCell,
  keyLabel,
  RangeControl,
  rangeKeys,
  StatusChip,
  statusDescription,
  StatusLegend,
  TeamFilter,
  Toolbar,
  useRangeParam,
} from '@/components/attendance';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { cn } from '@/lib/cn';
import { ApiError } from '@/services/api';
import { downloadMusterCsv, useMarkAttendance, useMuster } from '@/services/attendance';

type MarkChoice = MarkableStatus | 'clear';
const MARK_LABEL: Record<MarkChoice, string> = { P: 'Mark Present', A: 'Mark Absent', WO: 'Mark Weekly Off', PH: 'Mark Public Holiday', HD: 'Mark Half Day', clear: 'Clear override' };
const cellKey = (employeeId: string, date: string) => `${employeeId}|${date}`;

export default function MusterPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can('attendance:edit');
  const ls = useListState({ filterKeys: ['teamId'] as const });
  const range = useRangeParam((t) => ({ from: addDaysKey(t, -6), to: t }), 31);
  const q = useMuster({ page: ls.page, pageSize: ls.pageSize, search: ls.search, teamId: ls.filters.teamId, from: range.from, to: range.to });
  const mark = useMarkAttendance();
  const [mass, setMass] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);

  const rows = q.data?.data ?? [];
  const days = rows[0]?.days.map((d) => d.date) ?? rangeKeys(range.from, range.to);
  const markable = (c: MusterCell) => c.status !== '-';

  const toggle = (k: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const selectAllVisible = () => setSelected(new Set(rows.flatMap((r) => r.days.filter(markable).map((c) => cellKey(r.employee.id, c.date)))));

  const apply = async (status: MarkChoice, entries: { employeeId: string; date: string }[]) => {
    try {
      const r = await mark.mutateAsync({ status, entries });
      toast.success(status === 'clear' ? 'Override cleared' : `${DAY_STATUS_LABELS[status]} marked`, `${r.updated} day${r.updated === 1 ? '' : 's'} updated.`);
      setSelected(new Set());
    } catch (e) {
      toast.error('Could not update attendance', e instanceof ApiError ? e.message : undefined);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadMusterCsv({ search: ls.search, teamId: ls.filters.teamId, from: range.from, to: range.to });
      toast.success('Export ready', 'The CSV file has been downloaded.');
    } catch (e) {
      toast.error('Export failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };

  const renderCell = (r: MusterRow, i: number) => {
    const c = r.days[i]!;
    // Starts with the visible code so the accessible name contains the visible text (WCAG 2.5.3).
    const label = `${c.status} · ${r.employee.name}, ${keyLabel(c.date)}: ${statusDescription(c)}`;
    const chip = <StatusChip status={c.status} override={c.override} pending={c.pendingRequest} />;
    if (mass && canEdit) {
      if (!markable(c)) return <span title={label}>{chip}</span>;
      const k = cellKey(r.employee.id, c.date);
      const on = selected.has(k);
      return (
        <button type="button" aria-pressed={on} aria-label={label} onClick={() => toggle(k)} className={cn('rounded-md p-0.5 outline-offset-1', on ? 'ring-2 ring-primary' : 'hover:ring-1 hover:ring-line-input')}>
          {chip}
        </button>
      );
    }
    if (!canEdit || !markable(c)) {
      return (
        <Tooltip content={statusDescription(c)}>
          <span tabIndex={0} aria-label={label} className="inline-flex rounded-md">
            {chip}
          </span>
        </Tooltip>
      );
    }
    return (
      <DropdownMenu
        align="center"
        trigger={
          <button type="button" aria-label={`${label}. Change`} title={statusDescription(c)} className="rounded-md p-0.5 hover:ring-1 hover:ring-line-input">
            {chip}
          </button>
        }
        items={[
          ...MARKABLE_STATUSES.map((s) => ({ label: MARK_LABEL[s], onSelect: () => void apply(s, [{ employeeId: r.employee.id, date: c.date }]) })),
          ...(c.override ? [{ type: 'separator' as const }, { label: MARK_LABEL.clear, onSelect: () => void apply('clear', [{ employeeId: r.employee.id, date: c.date }]) }] : []),
        ]}
      />
    );
  };

  const entriesOfSelection = () => [...selected].map((k) => ({ employeeId: k.split('|')[0]!, date: k.split('|')[1]! }));

  return (
    <>
      <Toolbar title="Attendance Muster" count={q.data?.total}>
        <Can permission="attendance:edit">
          <Button
            variant={mass ? 'soft' : 'outline'}
            leftIcon={<CheckSquare />}
            aria-pressed={mass}
            onClick={() => {
              setMass((m) => !m);
              setSelected(new Set());
            }}
          >
            Mass Action
          </Button>
        </Can>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search employees" className="w-full sm:w-56" />
        <RangeControl from={range.from} to={range.to} today={range.today} maxDays={31} onChange={range.setRange} />
        <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        <StatusLegend />
        <Can permission="attendance:export">
          <IconButton label="Download attendance as CSV" icon={<Download />} onClick={exportCsv} disabled={exporting} />
        </Can>
        <IconButton label="Refresh attendance" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
      </Toolbar>

      {mass && canEdit && (
        <div role="region" aria-label="Mass action" className="flex flex-wrap items-center gap-2 rounded-card border border-primary/30 bg-info-soft px-4 py-2 text-sm">
          <span className="font-medium tabular-nums" aria-live="polite">
            {selected.size} day{selected.size === 1 ? '' : 's'} selected
          </span>
          <Button size="sm" variant="ghost" onClick={selectAllVisible}>
            Select All
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} disabled={!selected.size}>
            Deselect All
          </Button>
          <span className="mx-1 h-5 w-px bg-line" aria-hidden />
          {MARKABLE_STATUSES.map((s) => (
            <Button key={s} size="sm" variant="outline" disabled={!selected.size || mark.isPending} onClick={() => void apply(s, entriesOfSelection())}>
              {MARK_LABEL[s]}
            </Button>
          ))}
          <Button size="sm" variant="outline" disabled={!selected.size || mark.isPending} onClick={() => void apply('clear', entriesOfSelection())}>
            {MARK_LABEL.clear}
          </Button>
          <IconButton className="ml-auto" size="sm" variant="ghost" label="Close mass action" icon={<X />} onClick={() => { setMass(false); setSelected(new Set()); }} />
        </div>
      )}

      <CalendarGrid
        caption="Attendance muster"
        rows={rows}
        rowKey={(r) => r.employee.id}
        days={days}
        today={range.today}
        renderEmployee={(r) => <EmployeeCell name={r.employee.name} code={r.employee.code} sub={r.employee.team} />}
        renderCell={renderCell}
        extra={[
          { header: 'Present', render: (r) => r.totals.P },
          { header: 'Absent', render: (r) => r.totals.A },
          { header: 'Half Day', render: (r) => r.totals.HD },
          { header: 'Weekly Off', render: (r) => r.totals.WO },
          { header: 'Public Holidays', render: (r) => r.totals.PH },
          { header: 'On Leave', render: (r) => r.totals.L },
        ]}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        emptyTitle={ls.search || ls.filters.teamId.length ? 'No employees match' : 'No active employees'}
        emptyDescription={ls.search || ls.filters.teamId.length ? 'Try another search or clear the team filter.' : 'Add employees in Organization to start tracking attendance.'}
      />
    </>
  );
}
