import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { ChevronRight, List, MoreVertical, Network, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { designationInputSchema, teamInputSchema, type DesignationDTO, type TeamDTO } from '@fieldops/shared';
import { Button, Card, ConfirmDialog, DataTable, DropdownMenu, EmptyState, IconButton, Modal, SegmentedControl, Select, Skeleton, TextField, useToast, type ColumnDef } from '@/components/ui';
import { Can, usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { useDeleteDesignation, useDeleteTeam, useDesignations, useSaveDesignation, useSaveTeam, useTeams } from '@/services/organization';

function TitleBar({ title, count, onAdd }: { title: string; count?: number; onAdd: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-white px-4 py-2">
      <h1 className="text-lg font-medium">
        {title} <span className="tabular-nums">({count ?? '…'})</span>
      </h1>
      <Can permission="organization:create">
        <Button leftIcon={<Plus />} onClick={onAdd}>
          Add
        </Button>
      </Can>
    </div>
  );
}

function RowMenu({ name, onEdit, onDelete }: { name: string; onEdit: () => void; onDelete: () => void }) {
  const { can } = usePermissions();
  const items = [
    ...(can('organization:edit') ? [{ label: 'Edit', icon: <Pencil />, onSelect: onEdit }] : []),
    ...(can('organization:delete') ? [{ label: 'Delete', icon: <Trash2 />, danger: true, onSelect: onDelete }] : []),
  ];
  if (!items.length) return null;
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <DropdownMenu trigger={<IconButton label={`Actions for ${name}`} icon={<MoreVertical />} variant="ghost" size="sm" />} items={items} />
    </div>
  );
}

/* ================= Designations ================= */

type DesIn = z.input<typeof designationInputSchema>;
type DesOut = z.output<typeof designationInputSchema>;

export function DesignationsPage() {
  const toast = useToast();
  const q = useDesignations();
  const save = useSaveDesignation();
  const del = useDeleteDesignation();
  const [editing, setEditing] = useState<DesignationDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<DesignationDTO | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, reset, setError, formState } = useForm<DesIn, unknown, DesOut>({ resolver: zodResolver(designationInputSchema) });

  useEffect(() => {
    if (editing !== undefined) {
      setFormError(null);
      reset({ name: editing?.name ?? '' });
    }
  }, [editing, reset]);

  const columns = useMemo<ColumnDef<DesignationDTO>[]>(
    () => [
      { accessorKey: 'name', header: 'Designation', cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span> },
      { id: 'people', header: 'People', accessorFn: (d) => d.employeeCount + d.adminCount, cell: ({ getValue }) => <span className="tabular-nums">{getValue<number>()}</span> },
      { id: 'actions', header: 'Action', size: 64, enableSorting: false, cell: ({ row }) => <RowMenu name={row.original.name} onEdit={() => setEditing(row.original)} onDelete={() => setDeleting(row.original)} /> },
    ],
    [],
  );

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: editing?.id, input: values });
      toast.success(editing ? 'Designation updated' : 'Designation added', values.name);
      setEditing(undefined);
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name']));
    }
  });

  return (
    <>
      <TitleBar title="Designations" count={q.data?.length} onAdd={() => setEditing(null)} />
      <DataTable caption="Designations" columns={columns} data={q.data ?? []} getRowId={(r) => r.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} emptyTitle="No designations yet" />
      <Modal
        open={editing !== undefined}
        onOpenChange={(o) => !o && setEditing(undefined)}
        size="sm"
        title={editing ? 'Edit designation' : 'Add designation'}
        dismissible={!formState.isSubmitting}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(undefined)}>
              Cancel
            </Button>
            <Button type="submit" form="designation-form" loading={formState.isSubmitting}>
              Save
            </Button>
          </>
        }
      >
        <form id="designation-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          {formError && (
            <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
              {formError}
            </p>
          )}
          <TextField label="Designation name" required autoFocus maxLength={80} showCount error={formState.errors.name?.message} {...register('name')} />
        </form>
      </Modal>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="Designations still assigned to someone cannot be deleted."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Designation deleted');
        }}
      />
    </>
  );
}

/* ================= Teams ================= */

type TeamIn = z.input<typeof teamInputSchema>;
type TeamOut = z.output<typeof teamInputSchema>;
const NONE = '__none__';

function TeamTree({ teams, onEdit }: { teams: TeamDTO[]; onEdit: (t: TeamDTO) => void }) {
  const children = useMemo(() => {
    const m = new Map<string | null, TeamDTO[]>();
    for (const t of teams) m.set(t.parentId, [...(m.get(t.parentId) ?? []), t]);
    return m;
  }, [teams]);
  const { can } = usePermissions();
  const render = (parent: string | null, depth: number): React.ReactNode => {
    const list = children.get(parent);
    if (!list?.length) return null;
    return (
      <ul role={depth === 0 ? 'tree' : 'group'} aria-label={depth === 0 ? 'Team hierarchy' : undefined} className={depth ? 'ml-5 border-l border-line pl-3' : ''}>
        {list.map((t) => (
          <li key={t.id} role="treeitem" aria-expanded={t.childCount ? true : undefined} aria-selected={false} className="py-1">
            <button
              type="button"
              onClick={() => can('organization:edit') && onEdit(t)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-gray-50"
            >
              {t.childCount ? <ChevronRight className="h-4 w-4 rotate-90 text-ink-muted" aria-hidden /> : <span className="w-4" />}
              <span className="font-medium">{t.name}</span>
              <span className="ml-auto flex items-center gap-1 text-xs text-ink-muted">
                <Users className="h-3.5 w-3.5" aria-hidden /> {t.employeeCount}
              </span>
            </button>
            {render(t.id, depth + 1)}
          </li>
        ))}
      </ul>
    );
  };
  return <div className="p-3">{render(null, 0)}</div>;
}

export function TeamsPage() {
  const toast = useToast();
  const q = useTeams();
  const save = useSaveTeam();
  const del = useDeleteTeam();
  const [view, setView] = useState<'list' | 'tree'>('list');
  const [editing, setEditing] = useState<TeamDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<TeamDTO | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<TeamIn, unknown, TeamOut>({ resolver: zodResolver(teamInputSchema) });

  useEffect(() => {
    if (editing !== undefined) {
      setFormError(null);
      reset({ name: editing?.name ?? '', parentId: editing?.parentId ?? null });
    }
  }, [editing, reset]);

  const columns = useMemo<ColumnDef<TeamDTO>[]>(
    () => [
      { accessorKey: 'name', header: 'Team Name', cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span> },
      { accessorKey: 'parentName', header: 'Parent Team', cell: ({ row }) => row.original.parentName ?? '—' },
      { accessorKey: 'employeeCount', header: 'Employees', cell: ({ row }) => <span className="tabular-nums">{row.original.employeeCount}</span> },
      { accessorKey: 'childCount', header: 'Sub-teams', cell: ({ row }) => <span className="tabular-nums">{row.original.childCount}</span> },
      { id: 'actions', header: 'Action', size: 64, enableSorting: false, cell: ({ row }) => <RowMenu name={row.original.name} onEdit={() => setEditing(row.original)} onDelete={() => setDeleting(row.original)} /> },
    ],
    [],
  );

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: editing?.id, input: values });
      toast.success(editing ? 'Team updated' : 'Team added', values.name);
      setEditing(undefined);
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name', 'parentId']));
    }
  });

  const parentOptions = [{ value: NONE, label: 'No parent (top level)' }, ...(q.data ?? []).filter((t) => t.id !== editing?.id).map((t) => ({ value: t.id, label: t.name }))];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-white px-4 py-2">
        <h1 className="text-lg font-medium">
          Total Teams <span className="tabular-nums">({q.data?.length ?? '…'})</span>
        </h1>
        <div className="flex items-center gap-2">
          <SegmentedControl
            ariaLabel="Team view"
            value={view}
            onChange={setView}
            options={[
              { value: 'list', label: 'Team List', icon: List },
              { value: 'tree', label: 'Team Hierarchy', icon: Network },
            ]}
          />
          <Can permission="organization:create">
            <Button leftIcon={<Plus />} onClick={() => setEditing(null)}>
              Add
            </Button>
          </Can>
        </div>
      </div>
      {view === 'list' ? (
        <DataTable caption="Teams" columns={columns} data={q.data ?? []} getRowId={(r) => r.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} emptyTitle="No teams yet" />
      ) : (
        <Card>
          {q.isPending ? <Skeleton className="m-4 h-40" /> : q.data?.length ? <TeamTree teams={q.data} onEdit={setEditing} /> : <EmptyState title="No teams yet" />}
        </Card>
      )}
      <Modal
        open={editing !== undefined}
        onOpenChange={(o) => !o && setEditing(undefined)}
        size="sm"
        title={editing ? 'Edit team' : 'Add team'}
        dismissible={!formState.isSubmitting}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(undefined)}>
              Cancel
            </Button>
            <Button type="submit" form="team-form" loading={formState.isSubmitting}>
              Save
            </Button>
          </>
        }
      >
        <form id="team-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          {formError && (
            <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
              {formError}
            </p>
          )}
          <TextField label="Team name" required autoFocus maxLength={80} showCount error={formState.errors.name?.message} {...register('name')} />
          <Controller
            control={control}
            name="parentId"
            render={({ field }) => (
              <Select label="Parent team" value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? null : v)} options={parentOptions} error={formState.errors.parentId?.message} />
            )}
          />
        </form>
      </Modal>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="Teams with employees or sub-teams cannot be deleted."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Team deleted');
        }}
      />
    </>
  );
}
