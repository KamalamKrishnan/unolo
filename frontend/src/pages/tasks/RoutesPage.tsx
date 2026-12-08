import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, MoreVertical, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { MAX_ROUTE_STOPS, routeInputSchema, type ClientPickDTO, type RouteDTO } from '@fieldops/shared';
import { Badge, Button, Combobox, ConfirmDialog, DataTable, Drawer, DropdownMenu, IconButton, SearchInput, Select, Switch, TextareaField, TextField, useToast, type ColumnDef } from '@/components/ui';
import { Toolbar } from '@/components/attendance';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { ApiError } from '@/services/api';
import { useDeleteRoute, useRoutes, useSaveRoute, type RouteListParams } from '@/services/journeys';
import { useTaskClients } from '@/services/tasks';

type StatusFilter = RouteListParams['status'];
const stamp = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Tasks → Routes: ordered lists of clients to visit, used by PJP requests. */
export default function RoutesPage() {
  const { can } = usePermissions();
  const toast = useToast();
  const ls = useListState({ filterKeys: ['status'] as const });
  const status: StatusFilter = ls.filters.status[0] === 'active' || ls.filters.status[0] === 'inactive' ? ls.filters.status[0] : 'all';
  const q = useRoutes({ page: ls.page, pageSize: ls.pageSize, search: ls.search, status });
  const remove = useDeleteRoute();
  const [form, setForm] = useState<{ route: RouteDTO | null } | null>(null);
  const [deleting, setDeleting] = useState<RouteDTO | null>(null);
  const manage = can('tasks:edit');

  const columns = useMemo<ColumnDef<RouteDTO>[]>(
    () => [
      { id: 'name', header: 'Route Name', enableSorting: false, minSize: 180, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
      { id: 'stops', header: 'Stops', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.stops.length}</span> },
      {
        id: 'clients',
        header: 'Clients (in order)',
        enableSorting: false,
        minSize: 260,
        cell: ({ row }) => <span className="line-clamp-2 max-w-[360px] text-ink-muted">{row.original.stops.map((s) => s.name).join(' → ') || '—'}</span>,
      },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <Badge tone={row.original.active ? 'success' : 'neutral'}>{row.original.active ? 'Active' : 'Inactive'}</Badge> },
      { id: 'description', header: 'Description', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 max-w-[240px]">{row.original.description ?? '—'}</span> },
      { id: 'createdBy', header: 'Created By', enableSorting: false, cell: ({ row }) => row.original.createdBy ?? '—' },
      { id: 'updatedAt', header: 'Last Modified', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{stamp(row.original.updatedAt)}</span> },
      {
        id: 'actions',
        header: '',
        size: 52,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) =>
          manage ? (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${row.original.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  { label: 'Edit', icon: <Pencil />, onSelect: () => setForm({ route: row.original }) },
                  { type: 'separator' as const },
                  { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(row.original) },
                ]}
              />
            </div>
          ) : null,
      },
    ],
    [manage],
  );

  const runDelete = async () => {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      toast.success('Route deleted', deleting.name);
    } catch (e) {
      toast.error('Delete failed', e instanceof ApiError ? e.message : undefined);
    }
  };

  const filtered = !!ls.search || status !== 'all';
  return (
    <>
      <Toolbar title="Routes" count={q.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search routes by name or client" className="w-full sm:w-56" />
        <Select<StatusFilter>
          ariaLabel="Route status"
          value={status}
          onValueChange={(v) => ls.setFilters({ status: v === 'all' ? [] : [v] })}
          options={[
            { value: 'all', label: 'All routes' },
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Inactive' },
          ]}
          className="w-36"
        />
        <IconButton label="Refresh routes" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="tasks:edit">
          <Button leftIcon={<Plus />} onClick={() => setForm({ route: null })}>
            Add Route
          </Button>
        </Can>
      </Toolbar>
      <DataTable
        caption="Routes"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        onRowClick={(r) => setForm({ route: r })}
        columnToggle
        emptyTitle={filtered ? 'No routes match' : 'No routes yet'}
        emptyDescription={filtered ? 'Try another search or clear the filters.' : 'A route is an ordered list of clients to visit. Employees are planned on routes through PJP requests.'}
        emptyAction={
          filtered ? (
            <Button variant="outline" size="sm" onClick={ls.clearAll}>
              Clear search and filters
            </Button>
          ) : undefined
        }
      />
      <RouteFormDrawer open={!!form} route={form?.route ?? null} readOnly={!manage} onClose={() => setForm(null)} />
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDeleting(null)}
          title={`Delete ${deleting.name}?`}
          message="The route can no longer be planned. Approved plans and the tasks they created are kept."
          confirmLabel="Delete"
          tone="danger"
          onConfirm={runDelete}
        />
      )}
    </>
  );
}

function RouteFormDrawer({ open, route, readOnly, onClose }: { open: boolean; route: RouteDTO | null; readOnly: boolean; onClose: () => void }) {
  const toast = useToast();
  const save = useSaveRoute();
  const clients = useTaskClients(open && !readOnly);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [active, setActive] = useState(true);
  const [stops, setStops] = useState<ClientPickDTO[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const recordId = route?.id ?? null;
  useEffect(() => {
    if (!open) return;
    setName(route?.name ?? '');
    setDescription(route?.description ?? '');
    setActive(route?.active ?? true);
    setStops(route?.stops ?? []);
    setErrors({});
    setFormError(null);
    // Reset only when the drawer opens or shows another route.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, recordId]);

  const move = (i: number, d: -1 | 1) => setStops((s) => {
    const next = [...s];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    return next;
  });

  const submit = async () => {
    const input = { name, description, active, clientIds: stops.map((s) => s.id) };
    const parsed = routeInputSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setFormError(null);
    try {
      await save.mutateAsync({ id: route?.id, input });
      toast.success(route ? 'Route updated' : 'Route added', name);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    }
  };

  const available = (clients.data ?? []).filter((c) => !stops.some((s) => s.id === c.id));
  return (
    <Drawer
      open={open}
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      title={route ? (readOnly ? route.name : 'Edit Route') : 'Add Route'}
      description={readOnly ? 'View only.' : undefined}
      width={560}
      footer={
        readOnly ? (
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button onClick={() => void submit()} loading={save.isPending}>
              {route ? 'Save' : 'Add Route'}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4 px-5 py-4">
        {formError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <TextField label="Route name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} error={errors.name} disabled={readOnly} />
        <TextareaField label="Description" maxLength={255} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} error={errors.description} disabled={readOnly} />
        <Switch checked={active} onCheckedChange={setActive} label="Active (can be planned in PJP requests)" disabled={readOnly} />
        <section aria-label="Stops" className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            Stops <span className="font-normal text-ink-muted">({stops.length}/{MAX_ROUTE_STOPS}, in visiting order)</span>
          </h3>
          {stops.length === 0 ? (
            <p className="rounded-md border border-dashed border-line px-3 py-4 text-center text-sm text-ink-muted">No clients yet.</p>
          ) : (
            <ol className="divide-y divide-line-subtle rounded-md border border-line">
              {stops.map((s, i) => (
                <li key={s.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="w-6 shrink-0 tabular-nums text-ink-muted">{i + 1}.</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{s.name}</span>
                    {s.address && <span className="block truncate text-xs text-ink-muted">{s.address}</span>}
                  </span>
                  {!readOnly && (
                    <>
                      <IconButton label={`Move ${s.name} up`} icon={<ArrowUp />} size="sm" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} />
                      <IconButton label={`Move ${s.name} down`} icon={<ArrowDown />} size="sm" variant="ghost" disabled={i === stops.length - 1} onClick={() => move(i, 1)} />
                      <IconButton label={`Remove ${s.name}`} icon={<X />} size="sm" variant="ghost" onClick={() => setStops(stops.filter((x) => x.id !== s.id))} />
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
          {!readOnly && stops.length < MAX_ROUTE_STOPS && (
            <Combobox
              ariaLabel="Add a client"
              value={undefined}
              placeholder={clients.isPending ? 'Loading clients…' : 'Add a client…'}
              searchPlaceholder="Search clients"
              options={available.map((c) => ({ value: c.id, label: c.code ? `${c.name} (${c.code})` : c.name, keywords: [c.code, c.address].filter(Boolean).join(' ') }))}
              onChange={(id) => {
                const c = available.find((x) => x.id === id);
                if (c) setStops([...stops, c]);
              }}
            />
          )}
          {errors.clientIds && (
            <p role="alert" className="text-xs text-danger-ink">
              {errors.clientIds}
            </p>
          )}
        </section>
      </div>
    </Drawer>
  );
}
