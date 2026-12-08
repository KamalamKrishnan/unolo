import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Filter, KeyRound, MoreVertical, Pencil, Plus, RefreshCw, Smartphone, Trash2, Upload, UserX } from 'lucide-react';
import type { EmployeeDTO } from '@fieldops/shared';
import {
  activeFilterCount,
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  DropdownMenu,
  FilterDrawer,
  IconButton,
  PersonCell,
  SearchInput,
  useToast,
  type ColumnDef,
  type FilterValues,
} from '@/components/ui';
import { InviteLinkDialog, type InviteLink } from '@/components/org/InviteLinkDialog';
import { ImportCsvModal } from '@/components/imports';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { formatDate } from '@/lib/format';
import { ApiError } from '@/services/api';
import { downloadEmployeesCsv, useBulkEmployees, useDeleteEmployee, useEmployees, useOrgOptions } from '@/services/organization';

const FILTER_KEYS = ['teamId', 'designationId', 'reportingManagerId', 'status'] as const;
type BulkAction = 'delete' | 'revokeAccess' | 'resetDevice' | 'resendInvite';

const BULK_COPY: Record<BulkAction, { title: (n: number) => string; message: string; confirm: string; tone: 'danger' | 'warning' | 'primary' }> = {
  delete: {
    title: (n) => (n === 1 ? 'Delete employee?' : `Delete ${n} employees?`),
    message: 'They are removed from lists and lose any panel login. Their past records stay in reports.',
    confirm: 'Delete',
    tone: 'danger',
  },
  revokeAccess: {
    title: (n) => (n === 1 ? 'Revoke login access?' : `Revoke login access for ${n} employees?`),
    message: 'Their panel sessions end immediately. You can turn access back on from the employee form.',
    confirm: 'Revoke access',
    tone: 'warning',
  },
  resetDevice: {
    title: (n) => (n === 1 ? 'Reset device?' : `Reset devices for ${n} employees?`),
    message: 'The phone currently linked to the mobile app is released, so the employee can sign in on a new device.',
    confirm: 'Reset',
    tone: 'primary',
  },
  resendInvite: {
    title: (n) => (n === 1 ? 'Create a new sign-in link?' : `Create new sign-in links for ${n} employees?`),
    message: 'Only employees with login access who have never signed in get a link. Earlier links stop working.',
    confirm: 'Create links',
    tone: 'primary',
  },
};

function loginBadge(e: EmployeeDTO) {
  if (e.invitePending) return <Badge tone="warning">Invite pending</Badge>;
  if (e.loginAccess) return <Badge tone="success">Enabled</Badge>;
  return <span className="text-ink-muted">—</span>;
}

export default function EmployeesPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = usePermissions();
  const ls = useListState({ defaultSort: 'name:asc', filterKeys: FILTER_KEYS });
  const status: 'all' | 'active' | 'inactive' = ls.filters.status.length === 1 ? (ls.filters.status[0] as 'active' | 'inactive') : 'all';
  const params = { page: ls.page, pageSize: ls.pageSize, search: ls.search, sort: ls.sort, status, teamId: ls.filters.teamId, designationId: ls.filters.designationId, reportingManagerId: ls.filters.reportingManagerId };
  const q = useEmployees(params);
  const options = useOrgOptions();
  const bulk = useBulkEmployees();
  const del = useDeleteEmployee();

  const [importing, setImporting] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<{ action: BulkAction; ids: string[] } | null>(null);
  const [invites, setInvites] = useState<InviteLink[]>([]);
  const [exporting, setExporting] = useState(false);

  const filterValue: FilterValues = { teamId: ls.filters.teamId, designationId: ls.filters.designationId, reportingManagerId: ls.filters.reportingManagerId, status: ls.filters.status };
  const nFilters = activeFilterCount(filterValue);

  const columns = useMemo<ColumnDef<EmployeeDTO>[]>(
    () => [
      {
        id: 'name',
        accessorFn: (r) => r.name,
        header: 'Employee',
        minSize: 240,
        cell: ({ row }) => <PersonCell name={row.original.name} subtitle={row.original.email} status={row.original.active ? 'success' : 'neutral'} />,
      },
      { id: 'userCode', header: 'User ID', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.userCode}</span> },
      { id: 'employeeId', accessorFn: (r) => r.internalId, header: 'Employee ID', cell: ({ row }) => row.original.internalId ?? '—' },
      { id: 'phone', header: 'Phone Number', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{`${row.original.countryCode} ${row.original.phone}`}</span> },
      { id: 'joiningDate', accessorFn: (r) => r.joiningDate, header: 'Joining Date', cell: ({ row }) => formatDate(row.original.joiningDate) || '—' },
      { id: 'manager', header: 'Reporting Manager', enableSorting: false, cell: ({ row }) => row.original.reportingManager?.name ?? '—' },
      { id: 'team', accessorFn: (r) => r.team?.name, header: 'Team', cell: ({ row }) => row.original.team?.name ?? '—' },
      { id: 'designation', accessorFn: (r) => r.designation?.name, header: 'Designation', cell: ({ row }) => row.original.designation?.name ?? '—' },
      { id: 'login', header: 'Login', enableSorting: false, cell: ({ row }) => loginBadge(row.original) },
      {
        id: 'status',
        header: 'Status',
        enableSorting: false,
        cell: ({ row }) => (row.original.active ? <Badge tone="success" dot>Active</Badge> : <Badge tone="neutral" dot>Inactive</Badge>),
      },
      {
        id: 'actions',
        header: '',
        size: 52,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <div onClick={(e) => e.stopPropagation()}>
            <DropdownMenu
              trigger={<IconButton label={`Actions for ${row.original.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
              items={[
                { label: can('organization:edit') ? 'Edit' : 'View', icon: <Pencil />, onSelect: () => navigate(`/organization/employees/${row.original.id}`) },
                ...(can('organization:edit')
                  ? [
                      { label: 'Reset device', icon: <Smartphone />, disabled: !row.original.deviceBound, onSelect: () => setPending({ action: 'resetDevice', ids: [row.original.id] }) },
                      { label: 'Create sign-in link', icon: <KeyRound />, disabled: !row.original.invitePending, onSelect: () => setPending({ action: 'resendInvite', ids: [row.original.id] }) },
                    ]
                  : []),
                ...(can('organization:delete')
                  ? [{ type: 'separator' as const }, { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setPending({ action: 'delete', ids: [row.original.id] }) }]
                  : []),
              ]}
            />
          </div>
        ),
      },
    ],
    [can, navigate],
  );

  const runPending = async () => {
    if (!pending) return;
    const { action, ids } = pending;
    if (action === 'delete' && ids.length === 1) {
      await del.mutateAsync(ids[0]!);
      toast.success('Employee deleted');
    } else {
      const r = await bulk.mutateAsync({ action, ids });
      const verb = { delete: 'deleted', revokeAccess: 'had access revoked', resetDevice: 'had their device reset', resendInvite: 'got a new sign-in link' }[action];
      if (r.affected === 0) toast.info('Nothing to do', 'None of the selected employees needed this.');
      else toast.success(`${r.affected} employee${r.affected === 1 ? '' : 's'} ${verb}`, r.skipped ? `${r.skipped} skipped because it didn't apply to them.` : undefined);
      if (r.invites?.length) setInvites(r.invites.map((i) => ({ name: i.name, url: i.inviteUrl })));
    }
    setSelection({});
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadEmployeesCsv({ search: ls.search, sort: ls.sort, status, teamId: ls.filters.teamId, designationId: ls.filters.designationId, reportingManagerId: ls.filters.reportingManagerId });
      toast.success('Export ready', 'The CSV file has been downloaded.');
    } catch (e) {
      toast.error('Export failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };

  const toOpts = (xs: { id: string; name: string }[] | undefined) => (xs ?? []).map((x) => ({ value: x.id, label: x.name }));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-white px-4 py-2">
        <h1 className="text-lg font-medium">
          Employees <span className="tabular-nums">({q.data?.total ?? '…'})</span>
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search employees" className="w-full sm:w-64" />
          <Can permission="organization:create">
            <IconButton label="Import employees from CSV" icon={<Upload />} onClick={() => setImporting(true)} />
          </Can>
          <Can permission="organization:export">
            <IconButton label="Download employees as CSV" icon={<Download />} onClick={exportCsv} disabled={exporting} />
          </Can>
          <IconButton
            label={nFilters ? `Filter employees (${nFilters} active)` : 'Filter employees'}
            icon={<Filter />}
            active={nFilters > 0}
            badge={nFilters || undefined}
            onClick={() => setFiltersOpen(true)}
          />
          <IconButton label="Refresh employees" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
          <Can permission="organization:create">
            <Button leftIcon={<Plus />} onClick={() => navigate('/organization/employees/new')}>
              Add
            </Button>
          </Can>
        </div>
      </div>

      <DataTable
        caption="Employees"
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
        selectable={can('organization:edit') || can('organization:delete')}
        selection={selection}
        onSelectionChange={setSelection}
        onRowClick={(r) => navigate(`/organization/employees/${r.id}`)}
        columnToggle
        emptyTitle={ls.search || nFilters ? 'No employees match' : 'No employees yet'}
        emptyDescription={ls.search || nFilters ? 'Try another search or clear the filters.' : 'Add your field team to start tracking attendance and visits.'}
        emptyAction={
          ls.search || nFilters ? (
            <Button variant="outline" size="sm" onClick={ls.clearAll}>
              Clear search and filters
            </Button>
          ) : undefined
        }
        bulkActions={(ids) => (
          <>
            <Can permission="organization:edit">
              <Button variant="outline" size="sm" leftIcon={<UserX />} onClick={() => setPending({ action: 'revokeAccess', ids })}>
                Revoke Access
              </Button>
              <Button variant="outline" size="sm" leftIcon={<Smartphone />} onClick={() => setPending({ action: 'resetDevice', ids })}>
                Reset Device(s)
              </Button>
              <Button variant="outline" size="sm" leftIcon={<KeyRound />} onClick={() => setPending({ action: 'resendInvite', ids })}>
                Resend Invite(s)
              </Button>
            </Can>
            <Can permission="organization:delete">
              <Button variant="outline" size="sm" leftIcon={<Trash2 />} onClick={() => setPending({ action: 'delete', ids })} className="text-danger-ink">
                Delete
              </Button>
            </Can>
          </>
        )}
      />

      <FilterDrawer
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filter employees"
        value={filterValue}
        onApply={(v) => ls.setFilters({ teamId: (v.teamId as string[]) ?? [], designationId: (v.designationId as string[]) ?? [], reportingManagerId: (v.reportingManagerId as string[]) ?? [], status: (v.status as string[]) ?? [] })}
        fields={[
          { key: 'status', label: 'Status', type: 'multi', options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }] },
          { key: 'teamId', label: 'Team', type: 'multi', options: toOpts(options.data?.teams) },
          { key: 'designationId', label: 'Designation', type: 'multi', options: toOpts(options.data?.designations) },
          { key: 'reportingManagerId', label: 'Reporting Manager', type: 'multi', options: toOpts(options.data?.managers) },
        ]}
      />

      {pending && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          title={BULK_COPY[pending.action].title(pending.ids.length)}
          message={BULK_COPY[pending.action].message}
          confirmLabel={BULK_COPY[pending.action].confirm}
          tone={BULK_COPY[pending.action].tone}
          onConfirm={runPending}
        />
      )}
      <InviteLinkDialog links={invites} onClose={() => setInvites([])} />
      <ImportCsvModal kind="employees" open={importing} onClose={() => setImporting(false)} invalidate={[['org']]} />
    </>
  );
}
