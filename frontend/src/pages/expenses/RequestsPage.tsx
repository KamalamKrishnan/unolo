import { useMemo, useState } from 'react';
import { Download, Filter, Paperclip, RefreshCw, Smartphone } from 'lucide-react';
import { EXPENSE_STATUS_LABELS, EXPENSE_STATUSES, MAX_EXPENSE_RANGE_DAYS, PENDING_WITH_ADMIN, type ExpenseDTO, type ExpenseStatus } from '@fieldops/shared';
import { activeFilterCount, Button, DataTable, FilterDrawer, IconButton, SearchInput, SegmentedControl, useToast, type ColumnDef, type FilterValues } from '@/components/ui';
import { addDaysKey, EmployeeCell, RangeControl, Toolbar, useRangeParam } from '@/components/attendance';
import { useMoney } from '@/components/orders';
import { dayLabel, ExpenseStatusBadge, km, OverdueBadge } from '@/components/expenses';
import { ExpenseDrawer, SimulateExpenseModal } from '@/components/expenses/ExpenseDrawer';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { useOpenParam } from '@/hooks/useOpenParam';
import { ApiError } from '@/services/api';
import { downloadExpensesCsv, useExpenseConfig, useExpenseOptions, useExpenses } from '@/services/expenses';

const FILTER_KEYS = ['status', 'categoryId', 'teamId', 'employeeId', 'queue'] as const;
type Queue = 'all' | 'mine';

export default function ExpenseRequestsPage() {
  const { can } = usePermissions();
  const toast = useToast();
  const money = useMoney();
  const ls = useListState({ defaultSort: 'expenseDate:desc', filterKeys: FILTER_KEYS });
  const range = useRangeParam((t) => ({ from: addDaysKey(t, -29), to: t }), MAX_EXPENSE_RANGE_DAYS);
  const canApprove = can('expenses:approve');
  const queue: Queue = canApprove && ls.filters.queue[0] === 'mine' ? 'mine' : 'all';
  const status = ls.filters.status.filter((s): s is ExpenseStatus => (EXPENSE_STATUSES as readonly string[]).includes(s));
  const filters = { search: ls.search, from: range.from, to: range.to, status, categoryId: ls.filters.categoryId, teamId: ls.filters.teamId, employeeId: ls.filters.employeeId, actionable: queue };
  const q = useExpenses({ ...filters, page: ls.page, pageSize: ls.pageSize, sort: ls.sort });
  const options = useExpenseOptions();
  const config = useExpenseConfig();

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [openId, setOpenId] = useOpenParam();
  const [simulating, setSimulating] = useState(false);
  const [exporting, setExporting] = useState(false);

  const filterValue: FilterValues = { status, categoryId: ls.filters.categoryId, teamId: ls.filters.teamId, employeeId: ls.filters.employeeId };
  const nFilters = activeFilterCount(filterValue);

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadExpensesCsv({ ...filters, sort: ls.sort });
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };

  const amount = (v: string | null) => <span className="whitespace-nowrap tabular-nums">{money(v)}</span>;
  const columns = useMemo<ColumnDef<ExpenseDTO>[]>(
    () => [
      { id: 'expenseDate', accessorFn: (r) => r.expenseDate, header: 'Expense Date', cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{dayLabel(row.original.expenseDate)}</span> },
      { id: 'employee', accessorFn: (r) => r.employee.name, header: 'Employee Name', minSize: 180, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      { id: 'designation', header: 'Designation', enableSorting: false, cell: ({ row }) => row.original.designation ?? '—' },
      {
        id: 'description',
        header: 'Description',
        enableSorting: false,
        minSize: 200,
        cell: ({ row }) => (
          <span className="flex items-start gap-1.5">
            <span className="line-clamp-2">{row.original.description}</span>
            {row.original.attachmentCount > 0 && (
              <span className="inline-flex shrink-0 items-center text-xs text-ink-muted" title={`${row.original.attachmentCount} receipt(s)`}>
                <Paperclip aria-hidden className="h-3.5 w-3.5" />
                <span className="sr-only">{row.original.attachmentCount} receipts</span>
                <span aria-hidden>{row.original.attachmentCount}</span>
              </span>
            )}
          </span>
        ),
      },
      { id: 'category', accessorFn: (r) => r.category.name, header: 'Category', cell: ({ row }) => row.original.category.name },
      { id: 'distanceKm', accessorFn: (r) => r.distanceKm, header: 'Distance Travelled', cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{km(row.original.distanceKm)}</span> },
      { id: 'claimed', accessorFn: (r) => r.claimed, header: 'Claimed Amount', cell: ({ row }) => amount(row.original.claimed) },
      { id: 'lastApproved', accessorFn: (r) => r.lastApproved, header: 'Last Approved Amount', cell: ({ row }) => amount(row.original.lastApproved) },
      { id: 'comment', header: 'Comment', enableSorting: false, minSize: 160, cell: ({ row }) => <span className="line-clamp-2">{row.original.comment ?? '—'}</span> },
      { id: 'team', accessorFn: (r) => r.team?.name, header: 'Team', cell: ({ row }) => row.original.team?.name ?? '—' },
      { id: 'pendingWith', header: 'Pending With', enableSorting: false, cell: ({ row }) => (row.original.pendingWith === PENDING_WITH_ADMIN ? 'Admin' : (row.original.pendingWith ?? '—')) },
      {
        id: 'status',
        accessorFn: (r) => r.status,
        header: 'Status',
        cell: ({ row }) => (
          <span className="flex flex-wrap items-center gap-1">
            <ExpenseStatusBadge status={row.original.status} />
            {row.original.overdue && <OverdueBadge />}
          </span>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [money],
  );

  const filtered = !!ls.search || nFilters > 0 || queue === 'mine';
  const totals = q.data?.totals;

  return (
    <>
      <Toolbar title="Expense Requests" count={q.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here..." label="Search claims by employee, description, category or team" className="w-full sm:w-56" />
        {canApprove && (
          <SegmentedControl<Queue>
            ariaLabel="Which claims"
            value={queue}
            onChange={(v) => ls.setFilters({ queue: v === 'mine' ? ['mine'] : [] })}
            options={[
              { value: 'all', label: 'All Requests' },
              { value: 'mine', label: 'Awaiting My Approval' },
            ]}
          />
        )}
        <RangeControl from={range.from} to={range.to} today={range.today} maxDays={MAX_EXPENSE_RANGE_DAYS} onChange={range.setRange} />
        <IconButton label={nFilters ? `Filter claims (${nFilters} active)` : 'Filter claims'} icon={<Filter />} active={nFilters > 0} badge={nFilters || undefined} onClick={() => setFiltersOpen(true)} />
        <Can permission="expenses:export">
          <IconButton label="Download claims as CSV" icon={<Download />} onClick={() => void exportCsv()} disabled={exporting} />
        </Can>
        <IconButton label="Refresh claims" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        {config.data?.deviceSimulator && can('expenses:create') && (
          <Button variant="outline" leftIcon={<Smartphone />} onClick={() => setSimulating(true)}>
            Simulate claim
          </Button>
        )}
      </Toolbar>

      <DataTable
        caption="Expense requests"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        onRowClick={(r) => setOpenId(r.id)}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        sorting={ls.sorting}
        onSortingChange={ls.setSorting}
        columnToggle
        emptyTitle={queue === 'mine' && !ls.search && !nFilters ? 'Nothing awaiting your approval' : filtered ? 'No claims match' : 'No claims in this period'}
        emptyDescription={filtered ? 'Try another search, clear the filters or choose All Requests.' : 'Claims submitted from the mobile app appear here. Choose another date range to look further back.'}
        emptyAction={
          filtered ? (
            <Button variant="outline" size="sm" onClick={ls.clearAll}>
              Clear search and filters
            </Button>
          ) : undefined
        }
      />
      <div className="flex flex-wrap items-center justify-end gap-x-10 gap-y-1 rounded-card border border-line bg-white px-4 py-2">
        <p className="mr-auto text-xs text-ink-muted">Totals cover every claim matching the filters, except rejected and withdrawn ones.</p>
        <div className="flex flex-wrap gap-x-10 gap-y-1 text-lg" aria-live="polite">
          <p>
            <span className="text-ink-muted">Total Claimed</span> <span className="font-semibold tabular-nums">{totals ? money(totals.claimed) : '—'}</span>
          </p>
          <p>
            <span className="text-ink-muted">Total Approved</span> <span className="font-semibold tabular-nums">{totals ? money(totals.approved) : '—'}</span>
          </p>
        </div>
      </div>

      <FilterDrawer
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filter claims"
        value={filterValue}
        onApply={(v) => ls.setFilters({ status: (v.status as string[]) ?? [], categoryId: (v.categoryId as string[]) ?? [], teamId: (v.teamId as string[]) ?? [], employeeId: (v.employeeId as string[]) ?? [] })}
        fields={[
          { key: 'status', label: 'Status', type: 'multi', options: EXPENSE_STATUSES.map((s) => ({ value: s, label: EXPENSE_STATUS_LABELS[s] })) },
          { key: 'categoryId', label: 'Category', type: 'multi', options: (options.data?.categories ?? []).map((c) => ({ value: c.id, label: c.active ? c.name : `${c.name} (inactive)` })) },
          { key: 'teamId', label: 'Team', type: 'multi', options: (options.data?.teams ?? []).map((t) => ({ value: t.id, label: t.name })) },
          { key: 'employeeId', label: 'Employee', type: 'multi', options: (options.data?.employees ?? []).map((e) => ({ value: e.id, label: e.active ? `${e.name} (${e.code})` : `${e.name} (${e.code}, inactive)` })) },
        ]}
      />
      <ExpenseDrawer id={openId} onClose={() => setOpenId(null)} />
      <SimulateExpenseModal open={simulating} onClose={() => setSimulating(false)} onSubmitted={(c) => setOpenId(c.id)} />
    </>
  );
}
