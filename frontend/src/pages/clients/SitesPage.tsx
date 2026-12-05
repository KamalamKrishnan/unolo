import { useCallback, useMemo, useState } from 'react';
import { Download, List, Map as MapIcon, MoreVertical, Pencil, Plus, RefreshCw, Shapes, Trash2 } from 'lucide-react';
import type { SiteDTO } from '@fieldops/shared';
import { Badge, Button, ConfirmDialog, DataTable, DropdownMenu, IconButton, MultiSelect, SearchInput, SegmentedControl, useToast, type ColumnDef } from '@/components/ui';
import { Toolbar } from '@/components/attendance';
import { bulkMessage, PlacesMap, PurposeDialog } from '@/components/clients';
import { SiteFormDrawer } from '@/components/clients/Forms';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { ApiError } from '@/services/api';
import { downloadSitesCsv, useConvertSites, useDeleteSites, useSite, useSiteMap, useSiteOptions, useSites } from '@/services/clients';

type View = 'list' | 'map';
const coord = (n: number) => n.toFixed(6);

export default function SitesPage() {
  const { can } = usePermissions();
  const toast = useToast();
  const ls = useListState({ defaultSort: 'name:asc', filterKeys: ['siteTypeId', 'view'] as const });
  const view: View = ls.filters.view[0] === 'map' ? 'map' : 'list';
  const filters = { search: ls.search, siteTypeId: ls.filters.siteTypeId };
  const q = useSites({ ...filters, page: ls.page, pageSize: ls.pageSize, sort: ls.sort }, view === 'list');
  const map = useSiteMap(filters, view === 'map');
  const options = useSiteOptions();
  const remove = useDeleteSites();
  const convert = useConvertSites();

  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState<{ id: string | null } | null>(null);
  const [pending, setPending] = useState<{ action: 'delete' | 'convert'; ids: string[] } | null>(null);
  const [exporting, setExporting] = useState(false);
  const listed = q.data?.data.find((s) => s.id === form?.id);
  const fetched = useSite(form?.id && !listed ? form.id : undefined);
  const editing = form?.id ? (listed ?? fetched.data ?? null) : null;
  const clearSelection = () => setSelection({});
  const open = useCallback((id: string) => setForm({ id }), []);

  const runDelete = async () => {
    if (!pending) return;
    const r = await remove.mutateAsync(pending.ids);
    toast.success(bulkMessage(r, 'site', 'sites', 'deleted').title);
    clearSelection();
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadSitesCsv({ ...filters, sort: ls.sort });
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };

  const columns = useMemo<ColumnDef<SiteDTO>[]>(
    () => [
      { id: 'name', accessorFn: (r) => r.name, header: 'Site', minSize: 200, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
      { id: 'code', accessorFn: (r) => r.code, header: 'Site ID', cell: ({ row }) => <span className="whitespace-nowrap">{row.original.code ?? '—'}</span> },
      { id: 'siteType', accessorFn: (r) => r.siteType?.name, header: 'Site Type', cell: ({ row }) => (row.original.siteType ? <Badge tone="neutral">{row.original.siteType.name}</Badge> : '—') },
      { id: 'address', header: 'Address', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 block min-w-[180px] max-w-[260px]">{[row.original.address, row.original.city].filter(Boolean).join(', ') || '—'}</span> },
      { id: 'email', header: 'Email', enableSorting: false, cell: ({ row }) => row.original.email ?? '—' },
      { id: 'description', header: 'Description', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 block min-w-[180px] max-w-[260px]">{row.original.description ?? '—'}</span> },
      { id: 'contactName', header: 'Contact Person', enableSorting: false, cell: ({ row }) => row.original.contactName ?? '—' },
      {
        id: 'contactNumber',
        header: 'Contact Number',
        enableSorting: false,
        cell: ({ row }) => <span className="whitespace-nowrap">{row.original.contactNumber ? `${row.original.countryCode ?? ''} ${row.original.contactNumber}` : '—'}</span>,
      },
      { id: 'lat', header: 'Latitude', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{coord(row.original.lat)}</span> },
      { id: 'lng', header: 'Longitude', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{coord(row.original.lng)}</span> },
      { id: 'radius', header: 'Radius', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.radius} m</span> },
      {
        id: 'actions',
        header: '',
        size: 52,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const s = row.original;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${s.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  { label: can('clients:edit') ? 'Edit' : 'View', icon: <Pencil />, onSelect: () => setForm({ id: s.id }) },
                  ...(can('clients:edit') ? [{ label: 'Convert to geofence', icon: <Shapes />, onSelect: () => setPending({ action: 'convert', ids: [s.id] }) }] : []),
                  ...(can('clients:delete') ? [{ type: 'separator' as const }, { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setPending({ action: 'delete', ids: [s.id] }) }] : []),
                ]}
              />
            </div>
          );
        },
      },
    ],
    [can],
  );

  const filtered = !!ls.search || ls.filters.siteTypeId.length > 0;

  return (
    <>
      <Toolbar title="Sites" count={view === 'list' ? q.data?.total : map.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search sites by name, ID, type, address or contact" className="w-full sm:w-56" />
        <MultiSelect value={ls.filters.siteTypeId} onChange={(v) => ls.setFilters({ siteTypeId: v })} options={(options.data?.siteTypes ?? []).map((t) => ({ value: t.id, label: t.name }))} placeholder="All site types" className="w-44" />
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
          <IconButton label="Download sites as CSV" icon={<Download />} onClick={() => void exportCsv()} disabled={exporting} />
        </Can>
        <IconButton
          label="Refresh sites"
          icon={<RefreshCw className={(view === 'list' ? q.isFetching : map.isFetching) ? 'animate-spin' : undefined} />}
          onClick={() => void (view === 'list' ? q.refetch() : map.refetch())}
        />
        <Can permission="clients:create">
          <Button leftIcon={<Plus />} onClick={() => setForm({ id: null })}>
            Add Site
          </Button>
        </Can>
      </Toolbar>

      {view === 'map' ? (
        <PlacesMap data={map.data} loading={map.isPending} error={map.error} onRetry={() => void map.refetch()} noun="sites" onOpen={open} tone="success" />
      ) : (
        <DataTable
          caption="Sites"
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
          emptyTitle={filtered ? 'No sites match' : 'No sites yet'}
          emptyDescription={filtered ? 'Try another search or clear the filters.' : 'Add your warehouses, stores and offices.'}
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
                <Button variant="outline" size="sm" leftIcon={<Shapes />} onClick={() => setPending({ action: 'convert', ids })}>
                  Convert to Geofence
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

      <SiteFormDrawer open={!!form && (!form.id || !!editing)} site={editing} onClose={() => setForm(null)} />
      {pending?.action === 'delete' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          title={pending.ids.length === 1 ? 'Delete this site?' : `Delete ${pending.ids.length} sites?`}
          message="Deleted sites disappear from the list and the map."
          confirmLabel="Delete"
          tone="danger"
          onConfirm={runDelete}
        />
      )}
      <PurposeDialog
        open={pending?.action === 'convert'}
        count={pending?.ids.length ?? 0}
        onClose={() => setPending(null)}
        onConfirm={async (purpose) => {
          const r = await convert.mutateAsync({ ids: pending!.ids, purpose });
          toast.success(bulkMessage(r, 'site', 'sites', 'converted to geofences').title);
          clearSelection();
        }}
      />
    </>
  );
}
