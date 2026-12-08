import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Filter, MoreVertical, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { periodLabel, TARGET_METRIC_LABELS, TARGET_METRICS, TARGET_STATUS_LABELS, TARGET_STATUSES, type TargetDTO, type TargetMetric, type TargetStatus } from '@fieldops/shared';
import { activeFilterCount, Button, ConfirmDialog, DataTable, DropdownMenu, FilterDrawer, IconButton, SearchInput, useToast, type ColumnDef, type FilterValues } from '@/components/ui';
import { EmployeeCell, Toolbar } from '@/components/attendance';
import { assigneeName, TargetDrawer, TargetFormModal, TargetProgress, TargetStatusBadge, useTargetValue } from '@/components/targets';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { useOpenParam } from '@/hooks/useOpenParam';
import { useDeleteTargets, useTargetOptions, useTargets } from '@/services/targets';

const FILTER_KEYS = ['status', 'metric', 'assigneeType', 'teamId', 'employeeId', 'period'] as const;

export default function TargetsPage() {
  const { can } = usePermissions();
  const toast = useToast();
  const value = useTargetValue();
  const ls = useListState({ defaultSort: 'startDate:desc', filterKeys: FILTER_KEYS });
  const [from, to] = ls.filters.period;
  const assigneeType = ls.filters.assigneeType.length === 1 ? (ls.filters.assigneeType[0] as 'employee' | 'team') : 'all';
  const q = useTargets({
    search: ls.search,
    status: ls.filters.status as TargetStatus[],
    metric: ls.filters.metric as TargetMetric[],
    assigneeType,
    teamId: ls.filters.teamId,
    employeeId: ls.filters.employeeId,
    from,
    to,
    page: ls.page,
    pageSize: ls.pageSize,
    sort: ls.sort,
  });
  const options = useTargetOptions();
  const remove = useDeleteTargets();
  const [openId, setOpenId] = useOpenParam();
  const [form, setForm] = useState<{ target: TargetDTO | null } | null>(null);
  const [deleting, setDeleting] = useState<string[] | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selection, setSelection] = useState<Record<string, boolean>>({});

  const filterValue: FilterValues = {
    status: ls.filters.status,
    metric: ls.filters.metric,
    assigneeType: ls.filters.assigneeType,
    teamId: ls.filters.teamId,
    employeeId: ls.filters.employeeId,
    ...(from && to ? { period: { from: new Date(`${from}T00:00:00`), to: new Date(`${to}T00:00:00`) } } : {}),
  };
  const nFilters = activeFilterCount(filterValue);
  const filtered = !!ls.search || nFilters > 0;

  const columns = useMemo<ColumnDef<TargetDTO>[]>(
    () => [
      {
        id: 'name',
        header: 'Target',
        minSize: 200,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="font-medium">{row.original.name}</p>
            <p className="text-xs text-ink-muted">{TARGET_METRIC_LABELS[row.original.metric]}</p>
          </div>
        ),
      },
      {
        id: 'assignee',
        header: 'Assigned To',
        enableSorting: false,
        cell: ({ row }) => (row.original.employee ? <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> : <span>{assigneeName(row.original)} <span className="text-xs text-ink-muted">(team)</span></span>),
      },
      { id: 'startDate', header: 'Period', cell: ({ row }) => <span className="whitespace-nowrap">{periodLabel(row.original)}</span> },
      { id: 'target', header: 'Target', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{value(row.original.metric, row.original.targetValue)}</span> },
      { id: 'achieved', header: 'Achieved', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{value(row.original.metric, row.original.achieved)}</span> },
      { id: 'progress', header: 'Progress', cell: ({ row }) => <TargetProgress t={row.original} compact /> },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <TargetStatusBadge t={row.original} /> },
      {
        id: 'actions',
        header: '',
        size: 52,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const t = row.original;
          if (!t.canEdit && !t.canDelete) return null;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${t.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  ...(t.canEdit ? [{ label: 'Edit', icon: <Pencil />, onSelect: () => setForm({ target: t }) }] : []),
                  ...(t.canDelete ? [{ label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting([t.id]) }] : []),
                ]}
              />
            </div>
          );
        },
      },
    ],
    [value],
  );

  const runDelete = async () => {
    if (!deleting) return;
    const r = await remove.mutateAsync(deleting);
    toast.success(r.deleted === 1 ? 'Target deleted' : `${r.deleted} targets deleted`, r.skipped ? `${r.skipped} could not be deleted.` : undefined);
    setSelection({});
    if (openId && deleting.includes(openId)) setOpenId(null);
  };

  return (
    <>
      <Toolbar title="Targets" count={q.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search targets by name, employee or team" className="w-full sm:w-56" />
        <IconButton label={nFilters ? `Filter targets (${nFilters} active)` : 'Filter targets'} icon={<Filter />} active={nFilters > 0} badge={nFilters || undefined} onClick={() => setFiltersOpen(true)} />
        <IconButton label="Refresh targets" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="targets:create">
          <Button leftIcon={<Plus />} onClick={() => setForm({ target: null })}>
            Create Target
          </Button>
        </Can>
      </Toolbar>
      <DataTable
        caption="Targets"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        sorting={ls.sorting}
        onSortingChange={ls.setSorting}
        selectable={can('targets:delete')}
        selection={selection}
        onSelectionChange={setSelection}
        onRowClick={(r) => setOpenId(r.id)}
        columnToggle
        emptyTitle={filtered ? 'No targets match' : 'No targets yet'}
        emptyDescription={filtered ? 'Try another search or clear the filters.' : 'Create a target for an employee or a team; progress is tracked automatically.'}
        emptyAction={
          filtered ? (
            <Button variant="outline" size="sm" onClick={ls.clearAll}>
              Clear search and filters
            </Button>
          ) : undefined
        }
        bulkActions={(ids) => (
          <Can permission="targets:delete">
            <Button variant="outline" size="sm" leftIcon={<Trash2 />} onClick={() => setDeleting(ids)} className="text-danger-ink">
              Delete
            </Button>
          </Can>
        )}
      />
      <FilterDrawer
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filter targets"
        value={filterValue}
        onApply={(v) => {
          const period = v.period as { from?: Date; to?: Date } | undefined;
          ls.setFilters({
            status: (v.status as string[]) ?? [],
            metric: (v.metric as string[]) ?? [],
            assigneeType: (v.assigneeType as string[]) ?? [],
            teamId: (v.teamId as string[]) ?? [],
            employeeId: (v.employeeId as string[]) ?? [],
            period: period?.from && period?.to ? [format(period.from, 'yyyy-MM-dd'), format(period.to, 'yyyy-MM-dd')] : [],
          });
        }}
        fields={[
          { key: 'status', label: 'Status', type: 'multi', options: TARGET_STATUSES.map((s) => ({ value: s, label: TARGET_STATUS_LABELS[s] })) },
          { key: 'metric', label: 'Metric', type: 'multi', options: TARGET_METRICS.map((m) => ({ value: m, label: TARGET_METRIC_LABELS[m] })) },
          {
            key: 'assigneeType',
            label: 'Assigned to',
            type: 'multi',
            options: [
              { value: 'employee', label: 'Employee' },
              { value: 'team', label: 'Team' },
            ],
          },
          { key: 'teamId', label: 'Team', type: 'multi', options: (options.data?.teams ?? []).map((t) => ({ value: t.id, label: t.name })) },
          { key: 'employeeId', label: 'Employee', type: 'multi', options: (options.data?.employees ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})` })) },
          { key: 'period', label: 'Period overlaps', type: 'dateRange' },
        ]}
      />
      <TargetDrawer id={openId} onClose={() => setOpenId(null)} onEdit={(t) => setForm({ target: t })} />
      <TargetFormModal open={!!form} target={form?.target ?? null} onClose={() => setForm(null)} />
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDeleting(null)}
          title={deleting.length === 1 ? 'Delete this target?' : `Delete ${deleting.length} targets?`}
          message="The target and its progress tracking are removed. Orders, payments and tasks are not affected."
          confirmLabel="Delete"
          tone="danger"
          onConfirm={runDelete}
        />
      )}
    </>
  );
}
