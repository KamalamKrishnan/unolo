import { useCallback, useMemo, useState } from 'react';
import { Building2, Download, List, Map as MapIcon, MoreVertical, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { GEOFENCE_PURPOSE_LABELS, GEOFENCE_PURPOSES, type GeofenceDTO, type GeofencePurpose } from '@fieldops/shared';
import { Badge, Button, ConfirmDialog, DataTable, DropdownMenu, IconButton, SearchInput, SegmentedControl, useToast, type BadgeTone, type ColumnDef } from '@/components/ui';
import { Toolbar } from '@/components/attendance';
import { bulkMessage, PlacesMap, SiteTypeDialog } from '@/components/clients';
import { GeofenceFormDrawer } from '@/components/clients/Forms';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { ApiError } from '@/services/api';
import { downloadGeofencesCsv, useConvertGeofences, useDeleteGeofences, useGeofence, useGeofenceCounts, useGeofenceMap, useGeofences, useSiteOptions } from '@/services/clients';

type View = 'list' | 'map';
type Purpose = GeofencePurpose | 'all';
const PURPOSE_TONE: Record<GeofencePurpose, BadgeTone> = { notification: 'info', restriction: 'warning', territory: 'violet' };
const coord = (n: number) => n.toFixed(6);

export default function GeofencesPage() {
  const { can } = usePermissions();
  const toast = useToast();
  const ls = useListState({ defaultSort: 'name:asc', filterKeys: ['purpose', 'view'] as const });
  const view: View = ls.filters.view[0] === 'map' ? 'map' : 'list';
  const purpose: Purpose = (GEOFENCE_PURPOSES as readonly string[]).includes(ls.filters.purpose[0] ?? '') ? (ls.filters.purpose[0] as GeofencePurpose) : 'all';
  const filters = { search: ls.search, purpose };
  const q = useGeofences({ ...filters, page: ls.page, pageSize: ls.pageSize, sort: ls.sort }, view === 'list');
  const map = useGeofenceMap(filters, view === 'map');
  const counts = useGeofenceCounts(ls.search);
  const siteOptions = useSiteOptions(can('clients:edit'));
  const remove = useDeleteGeofences();
  const convert = useConvertGeofences();

  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState<{ id: string | null } | null>(null);
  const [pending, setPending] = useState<{ action: 'delete' | 'convert'; ids: string[] } | null>(null);
  const [exporting, setExporting] = useState(false);
  const listed = q.data?.data.find((g) => g.id === form?.id);
  const fetched = useGeofence(form?.id && !listed ? form.id : undefined);
  const editing = form?.id ? (listed ?? fetched.data ?? null) : null;
  const clearSelection = () => setSelection({});
  const open = useCallback((id: string) => setForm({ id }), []);

  const runDelete = async () => {
    if (!pending) return;
    const r = await remove.mutateAsync(pending.ids);
    toast.success(bulkMessage(r, 'geofence', 'geofences', 'deleted').title);
    clearSelection();
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadGeofencesCsv({ ...filters, sort: ls.sort });
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };

  const columns = useMemo<ColumnDef<GeofenceDTO>[]>(
    () => [
      { id: 'name', accessorFn: (r) => r.name, header: 'Geofence', minSize: 200, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
      { id: 'address', header: 'Address', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 block min-w-[180px] max-w-[260px]">{row.original.address ?? '—'}</span> },
      { id: 'purpose', accessorFn: (r) => r.purpose, header: 'Purpose', cell: ({ row }) => <Badge tone={PURPOSE_TONE[row.original.purpose]}>{GEOFENCE_PURPOSE_LABELS[row.original.purpose]}</Badge> },
      { id: 'lat', header: 'Latitude', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{coord(row.original.lat)}</span> },
      { id: 'lng', header: 'Longitude', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{coord(row.original.lng)}</span> },
      { id: 'radius', accessorFn: (r) => r.radius, header: 'Radius', cell: ({ row }) => <span className="tabular-nums">{row.original.radius} m</span> },
      { id: 'description', header: 'Description', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 block min-w-[180px] max-w-[260px]">{row.original.description ?? '—'}</span> },
      {
        id: 'actions',
        header: 'Actions',
        size: 72,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const g = row.original;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${g.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  { label: can('clients:edit') ? 'Edit' : 'View', icon: <Pencil />, onSelect: () => setForm({ id: g.id }) },
                  ...(can('clients:edit') ? [{ label: 'Convert to site', icon: <Building2 />, onSelect: () => setPending({ action: 'convert', ids: [g.id] }) }] : []),
                  ...(can('clients:delete') ? [{ type: 'separator' as const }, { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setPending({ action: 'delete', ids: [g.id] }) }] : []),
                ]}
              />
            </div>
          );
        },
      },
    ],
    [can],
  );

  const filtered = !!ls.search || purpose !== 'all';
  const c = counts.data;

  return (
    <>
      <Toolbar title="Geofences" count={view === 'list' ? q.data?.total : map.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search geofences by name or address" className="w-full sm:w-56" />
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
          <IconButton label="Download geofences as CSV" icon={<Download />} onClick={() => void exportCsv()} disabled={exporting} />
        </Can>
        <IconButton
          label="Refresh geofences"
          icon={<RefreshCw className={(view === 'list' ? q.isFetching : map.isFetching) ? 'animate-spin' : undefined} />}
          onClick={() => void (view === 'list' ? q.refetch() : map.refetch())}
        />
        <Can permission="clients:create">
          <Button leftIcon={<Plus />} onClick={() => setForm({ id: null })}>
            Create Geofence
          </Button>
        </Can>
      </Toolbar>

      <SegmentedControl<Purpose>
        ariaLabel="Purpose"
        value={purpose}
        onChange={(v) => ls.setFilters({ purpose: v === 'all' ? [] : [v] })}
        className="self-start"
        options={[
          { value: 'all', label: 'All', count: c?.all },
          ...GEOFENCE_PURPOSES.map((p) => ({ value: p, label: GEOFENCE_PURPOSE_LABELS[p], count: c?.[p] })),
        ]}
      />

      {view === 'map' ? (
        <PlacesMap data={map.data} loading={map.isPending} error={map.error} onRetry={() => void map.refetch()} noun="geofences" onOpen={open} tone="warning" />
      ) : (
        <DataTable
          caption="Geofences"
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
          emptyTitle={filtered ? 'No geofences match' : 'No geofences yet'}
          emptyDescription={filtered ? 'Try another search or purpose.' : 'Add areas such as sales territories and work zones.'}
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
                <Button variant="outline" size="sm" leftIcon={<Building2 />} onClick={() => setPending({ action: 'convert', ids })}>
                  Convert to Site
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

      <GeofenceFormDrawer open={!!form && (!form.id || !!editing)} geofence={editing} onClose={() => setForm(null)} />
      {pending?.action === 'delete' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          title={pending.ids.length === 1 ? 'Delete this geofence?' : `Delete ${pending.ids.length} geofences?`}
          message="Deleted geofences disappear from the list and the map."
          confirmLabel="Delete"
          tone="danger"
          onConfirm={runDelete}
        />
      )}
      <SiteTypeDialog
        open={pending?.action === 'convert'}
        title={pending?.ids.length === 1 ? 'Convert this geofence to a site?' : `Convert ${pending?.ids.length ?? 0} geofences to sites?`}
        message="Each geofence becomes a site with the same name, position and radius, and is removed from Geofences."
        confirmLabel="Convert"
        siteTypes={siteOptions.data?.siteTypes ?? []}
        onClose={() => setPending(null)}
        onConfirm={async (siteTypeId) => {
          const r = await convert.mutateAsync({ ids: pending!.ids, siteTypeId });
          toast.success(bulkMessage(r, 'geofence', 'geofences', 'converted to sites').title);
          clearSelection();
        }}
      />
    </>
  );
}
