import { useCallback, useMemo, useState } from 'react';
import { Building2, Download, Filter, List, Map as MapIcon, MoreVertical, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { CLIENT_VISIBILITY_LABELS, type ClientDTO } from '@fieldops/shared';
import { activeFilterCount, Badge, Button, ConfirmDialog, DataTable, DropdownMenu, FilterDrawer, IconButton, SearchInput, SegmentedControl, useToast, type ColumnDef, type FilterValues } from '@/components/ui';
import { Toolbar } from '@/components/attendance';
import { bulkMessage, PlacesMap, SiteTypeDialog } from '@/components/clients';
import { ClientFormDrawer } from '@/components/clients/Forms';
import { ImportCsvModal } from '@/components/imports';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { ApiError } from '@/services/api';
import { downloadClientsCsv, useClient, useClientMap, useClientOptions, useClients, useDeleteClients, useMoveClients, useSiteOptions } from '@/services/clients';

const FILTER_KEYS = ['category', 'city', 'teamId', 'location', 'view'] as const;
type View = 'list' | 'map';
type Location = 'all' | 'has' | 'none';
const stamp = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const phone = (c: ClientDTO) => (c.contactNumber ? `${c.countryCode ?? ''} ${c.contactNumber}`.trim() : '—');

function visibleTo(c: ClientDTO) {
  if (c.visibility === 'everyone') return <span className="text-ink-muted">{CLIENT_VISIBILITY_LABELS.everyone}</span>;
  const names = c.visibility === 'teams' ? c.visibleTeams.map((t) => t.name) : c.visibleEmployees.map((x) => x.name);
  return (
    <span className="line-clamp-2 block min-w-[120px] max-w-[200px]" title={names.join(', ')}>
      {names.join(', ') || '—'}
    </span>
  );
}

export default function ClientsPage() {
  const { can } = usePermissions();
  const toast = useToast();
  const ls = useListState({ defaultSort: 'name:asc', filterKeys: FILTER_KEYS });
  const view: View = ls.filters.view[0] === 'map' ? 'map' : 'list';
  const location = (['has', 'none'].includes(ls.filters.location[0] ?? '') ? ls.filters.location[0] : 'all') as Location;
  const filters = { search: ls.search, category: ls.filters.category, city: ls.filters.city, teamId: ls.filters.teamId, location };
  const q = useClients({ ...filters, page: ls.page, pageSize: ls.pageSize, sort: ls.sort }, view === 'list');
  const map = useClientMap(filters, view === 'map');
  const options = useClientOptions();
  const siteOptions = useSiteOptions(can('clients:edit'));
  const remove = useDeleteClients();
  const move = useMoveClients();

  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [form, setForm] = useState<{ id: string | null } | null>(null);
  const [pending, setPending] = useState<{ action: 'delete' | 'move'; ids: string[] } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  // Opened from the map (not on the current list page): load it on its own.
  const listed = q.data?.data.find((c) => c.id === form?.id);
  const fetched = useClient(form?.id && !listed ? form.id : undefined);
  const editing = form?.id ? (listed ?? fetched.data ?? null) : null;

  const filterValue: FilterValues = { category: ls.filters.category, city: ls.filters.city, teamId: ls.filters.teamId, location: location === 'all' ? [] : [location] };
  const nFilters = activeFilterCount(filterValue);
  const clearSelection = () => setSelection({});
  const open = useCallback((id: string) => setForm({ id }), []);

  const runDelete = async () => {
    if (!pending) return;
    const r = await remove.mutateAsync(pending.ids);
    const m = bulkMessage(r, 'client', 'clients', 'deleted');
    (r.skipped.length ? toast.info : toast.success)(m.title, m.description);
    clearSelection();
  };
  const runMove = async (siteTypeId: string | null) => {
    if (!pending) return;
    const r = await move.mutateAsync({ ids: pending.ids, siteTypeId });
    const m = bulkMessage(r, 'client', 'clients', 'moved to Sites');
    (r.skipped.length ? toast.info : toast.success)(m.title, m.description);
    clearSelection();
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadClientsCsv({ ...filters, sort: ls.sort });
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };

  const columns = useMemo<ColumnDef<ClientDTO>[]>(
    () => [
      {
        id: 'name',
        accessorFn: (r) => r.name,
        header: 'Name',
        minSize: 200,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            {row.original.lat === null && <p className="text-xs text-ink-muted">No map position</p>}
          </div>
        ),
      },
      { id: 'visibleTo', header: 'Visible To', enableSorting: false, cell: ({ row }) => visibleTo(row.original) },
      { id: 'code', accessorFn: (r) => r.code, header: 'Client ID', cell: ({ row }) => <span className="whitespace-nowrap">{row.original.code ?? '—'}</span> },
      { id: 'contactName', header: 'Contact Name', enableSorting: false, cell: ({ row }) => row.original.contactName ?? '—' },
      { id: 'contactNumber', header: 'Contact Number', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{phone(row.original)}</span> },
      { id: 'address', header: 'Address', enableSorting: false, minSize: 200, cell: ({ row }) => <span className="line-clamp-2 block min-w-[180px] max-w-[260px]">{row.original.address ?? '—'}</span> },
      { id: 'category', accessorFn: (r) => r.category, header: 'Category', cell: ({ row }) => (row.original.category ? <Badge tone="neutral">{row.original.category}</Badge> : '—') },
      { id: 'description', header: 'Description', enableSorting: false, minSize: 200, cell: ({ row }) => <span className="line-clamp-2 block min-w-[180px] max-w-[260px]">{row.original.description ?? '—'}</span> },
      { id: 'email', header: 'Email', enableSorting: false, cell: ({ row }) => row.original.email ?? '—' },
      { id: 'city', accessorFn: (r) => r.city, header: 'City', cell: ({ row }) => row.original.city ?? '—' },
      { id: 'pincode', header: 'Pincode', enableSorting: false, cell: ({ row }) => row.original.pincode ?? '—' },
      { id: 'createdBy', header: 'Created By', enableSorting: false, cell: ({ row }) => row.original.createdBy ?? '—' },
      { id: 'createdAt', accessorFn: (r) => r.createdAt, header: 'Created Date', cell: ({ row }) => <span className="whitespace-nowrap">{stamp(row.original.createdAt)}</span> },
      { id: 'updatedAt', accessorFn: (r) => r.updatedAt, header: 'Last Modified Date', cell: ({ row }) => <span className="whitespace-nowrap">{stamp(row.original.updatedAt)}</span> },
      { id: 'updatedBy', header: 'Last Modified By', enableSorting: false, cell: ({ row }) => row.original.updatedBy ?? '—' },
      {
        id: 'actions',
        header: '',
        size: 52,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const c = row.original;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${c.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  { label: c.editable ? 'Edit' : 'View', icon: <Pencil />, onSelect: () => setForm({ id: c.id }) },
                  ...(c.editable ? [{ label: 'Move to site', icon: <Building2 />, onSelect: () => setPending({ action: 'move', ids: [c.id] }) }] : []),
                  ...(can('clients:delete') && c.editable ? [{ type: 'separator' as const }, { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setPending({ action: 'delete', ids: [c.id] }) }] : []),
                ]}
              />
            </div>
          );
        },
      },
    ],
    [can],
  );

  const filtered = !!ls.search || nFilters > 0;
  const toOpts = (xs: string[] | undefined) => (xs ?? []).map((x) => ({ value: x, label: x }));

  return (
    <>
      <Toolbar title="Clients" count={view === 'list' ? q.data?.total : map.data ? map.data.total + map.data.withoutLocation : undefined}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search clients by name, ID, contact, address or city" className="w-full sm:w-56" />
        <SegmentedControl<View>
          ariaLabel="View"
          value={view}
          onChange={(v) => ls.setFilters({ view: v === 'map' ? ['map'] : [] })}
          options={[
            { value: 'list', label: 'List', icon: List },
            { value: 'map', label: 'Map', icon: MapIcon },
          ]}
        />
        <Can permission="clients:export">
          <IconButton label="Download clients as CSV" icon={<Download />} onClick={() => void exportCsv()} disabled={exporting} />
        </Can>
        <IconButton label={nFilters ? `Filter clients (${nFilters} active)` : 'Filter clients'} icon={<Filter />} active={nFilters > 0} badge={nFilters || undefined} onClick={() => setFiltersOpen(true)} />
        <IconButton
          label="Refresh clients"
          icon={<RefreshCw className={(view === 'list' ? q.isFetching : map.isFetching) ? 'animate-spin' : undefined} />}
          onClick={() => void (view === 'list' ? q.refetch() : map.refetch())}
        />
        <Can permission="clients:create">
          <IconButton label="Import clients from CSV" icon={<Upload />} onClick={() => setImporting(true)} />
          <Button leftIcon={<Plus />} onClick={() => setForm({ id: null })}>
            Create Client
          </Button>
        </Can>
      </Toolbar>

      {view === 'map' ? (
        <PlacesMap data={map.data} loading={map.isPending} error={map.error} onRetry={() => void map.refetch()} noun="clients" onOpen={open} />
      ) : (
        <DataTable
          caption="Clients"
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
          selectable={can('clients:edit') || can('clients:delete')}
          selection={selection}
          onSelectionChange={setSelection}
          onRowClick={(r) => setForm({ id: r.id })}
          columnToggle
          emptyTitle={filtered ? 'No clients match' : 'No clients yet'}
          emptyDescription={filtered ? 'Try another search or clear the filters.' : 'Add the customers your field team visits.'}
          emptyAction={
            filtered ? (
              <Button variant="outline" size="sm" onClick={ls.clearAll}>
                Clear search and filters
              </Button>
            ) : undefined
          }
          bulkActions={(ids) => (
            <>
              <Can permission="clients:edit">
                <Button variant="outline" size="sm" leftIcon={<Building2 />} onClick={() => setPending({ action: 'move', ids })}>
                  Move to site
                </Button>
              </Can>
              <Can permission="clients:delete">
                <Button variant="outline" size="sm" leftIcon={<Trash2 />} onClick={() => setPending({ action: 'delete', ids })} className="text-danger-ink">
                  Delete
                </Button>
              </Can>
            </>
          )}
        />
      )}

      <FilterDrawer
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filter clients"
        value={filterValue}
        onApply={(v) =>
          ls.setFilters({ category: (v.category as string[]) ?? [], city: (v.city as string[]) ?? [], teamId: (v.teamId as string[]) ?? [], location: ((v.location as string[]) ?? []).length === 1 ? (v.location as string[]) : [] })
        }
        fields={[
          { key: 'category', label: 'Category', type: 'multi', options: toOpts(options.data?.categories) },
          { key: 'city', label: 'City', type: 'multi', options: toOpts(options.data?.cities) },
          { key: 'teamId', label: 'Visible to team', type: 'multi', options: (options.data?.teams ?? []).map((t) => ({ value: t.id, label: t.name })) },
          {
            key: 'location',
            label: 'Map position',
            type: 'multi',
            options: [
              { value: 'has', label: 'Has a map position' },
              { value: 'none', label: 'No map position' },
            ],
          },
        ]}
      />

      <ClientFormDrawer open={!!form && (!form.id || !!editing)} client={editing} onClose={() => setForm(null)} />
      {pending?.action === 'delete' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          title={pending.ids.length === 1 ? 'Delete this client?' : `Delete ${pending.ids.length} clients?`}
          message="Deleted clients disappear from the list, the map and the mobile app."
          confirmLabel="Delete"
          tone="danger"
          onConfirm={runDelete}
        />
      )}
      <SiteTypeDialog
        open={pending?.action === 'move'}
        title={pending?.ids.length === 1 ? 'Move this client to Sites?' : `Move ${pending?.ids.length ?? 0} clients to Sites?`}
        message="Each client becomes a site with the same name, ID, address, position, radius and contact, and is removed from Clients. Clients without a map position are skipped."
        confirmLabel="Move to Sites"
        siteTypes={siteOptions.data?.siteTypes ?? []}
        onClose={() => setPending(null)}
        onConfirm={runMove}
      />
      <ImportCsvModal kind="clients" open={importing} onClose={() => setImporting(false)} invalidate={[['places']]} />
    </>
  );
}
