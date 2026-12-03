import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Lock, MoreVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import { ACTIONS, MODULE_LABELS, MODULES, roleInputSchema, type Action, type ModuleKey, type Permission, type RoleDTO } from '@fieldops/shared';
import { Badge, Button, Checkbox, ConfirmDialog, DataTable, DropdownMenu, IconButton, Modal, RadioGroup, TextareaField, TextField, useToast, type ColumnDef } from '@/components/ui';
import { Can, usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { useDeleteRole, useRoles, useSaveRole } from '@/services/organization';

type FormIn = z.input<typeof roleInputSchema>;
type FormOut = z.output<typeof roleInputSchema>;

const ACTION_LABEL: Record<Action, string> = { view: 'View', create: 'Create', edit: 'Edit', delete: 'Delete', approve: 'Approve', export: 'Export' };

export function PermissionMatrix({ value, onChange, disabled }: { value: Permission[]; onChange: (v: Permission[]) => void; disabled?: boolean }) {
  const set = new Set(value);
  const toggle = (p: Permission, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(p);
    else next.delete(p);
    // Any action implies view; removing view removes the module entirely.
    const [m, a] = p.split(':') as [ModuleKey, Action];
    if (on && a !== 'view') next.add(`${m}:view`);
    if (!on && a === 'view') ACTIONS.forEach((x) => next.delete(`${m}:${x}`));
    onChange([...next]);
  };
  const toggleRow = (m: ModuleKey, on: boolean) => {
    const next = new Set(set);
    ACTIONS.forEach((a) => (on ? next.add(`${m}:${a}`) : next.delete(`${m}:${a}`)));
    onChange([...next]);
  };
  const toggleCol = (a: Action, on: boolean) => {
    const next = new Set(set);
    MODULES.forEach((m) => {
      if (on) {
        next.add(`${m}:${a}`);
        next.add(`${m}:view`);
      } else if (a === 'view') ACTIONS.forEach((x) => next.delete(`${m}:${x}`));
      else next.delete(`${m}:${a}`);
    });
    onChange([...next]);
  };
  return (
    <div role="region" aria-label="Permissions" tabIndex={0} className="scrollbar-thin relative overflow-x-auto rounded-lg border border-line">
      <table className="w-full min-w-[560px] text-sm">
        <caption className="sr-only">Permissions by module and action</caption>
        <thead>
          <tr className="border-b border-line bg-gray-50">
            <th scope="col" className="px-3 py-2 text-left text-table-head text-ink-table">
              Module
            </th>
            {ACTIONS.map((a) => {
              const all = MODULES.every((m) => set.has(`${m}:${a}`));
              return (
                <th key={a} scope="col" className="px-2 py-2 text-center text-table-head text-ink-table">
                  <label className="inline-flex flex-col items-center gap-1">
                    {ACTION_LABEL[a]}
                    <Checkbox aria-label={`${ACTION_LABEL[a]} for all modules`} checked={all} onChange={(e) => toggleCol(a, e.target.checked)} disabled={disabled} />
                  </label>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {MODULES.map((m) => {
            const all = ACTIONS.every((a) => set.has(`${m}:${a}`));
            const some = ACTIONS.some((a) => set.has(`${m}:${a}`));
            return (
              <tr key={m} className="border-b border-line-subtle last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <label className="inline-flex items-center gap-2">
                    <Checkbox aria-label={`All actions for ${MODULE_LABELS[m]}`} checked={all} indeterminate={some && !all} onChange={(e) => toggleRow(m, e.target.checked)} disabled={disabled} />
                    {MODULE_LABELS[m]}
                  </label>
                </th>
                {ACTIONS.map((a) => (
                  <td key={a} className="px-2 py-2 text-center">
                    <Checkbox aria-label={`${ACTION_LABEL[a]} ${MODULE_LABELS[m]}`} checked={set.has(`${m}:${a}`)} onChange={(e) => toggle(`${m}:${a}`, e.target.checked)} disabled={disabled} />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RoleModal({ role, open, onClose }: { role: RoleDTO | null; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const save = useSaveRole();
  const [formError, setFormError] = useState<string | null>(null);
  const locked = !!role?.locked;
  const { register, control, handleSubmit, reset, setError, formState } = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(roleInputSchema) });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset(role ? { name: role.name, description: role.description ?? '', permissions: role.permissions, scope: role.scope } : { name: '', description: '', permissions: ['dashboard:view'], scope: 'own' });
  }, [open, role, reset]);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: role?.id, input: values });
      toast.success(role ? 'Role updated' : 'Role created', values.name);
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name', 'description', 'permissions', 'scope']));
    }
  });

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      title={role ? (locked ? `${role.name} (built-in)` : `Edit ${role.name}`) : 'New role'}
      description={locked ? 'The built-in Admin role always has full access, so it cannot be changed.' : 'Permission changes apply to everyone with this role on their next action.'}
      dismissible={!formState.isSubmitting}
      footer={
        locked ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="role-form" loading={formState.isSubmitting}>
              Save
            </Button>
          </>
        )
      }
    >
      <form id="role-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {formError && (
          <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <TextField
          label="Role name"
          required
          maxLength={60}
          disabled={locked || !!role?.builtIn}
          hint={role?.builtIn && !locked ? 'Built-in role names cannot be changed.' : undefined}
          error={formState.errors.name?.message}
          {...register('name')}
        />
        <TextareaField label="Description" maxLength={255} showCount rows={2} disabled={locked} error={formState.errors.description?.message} {...register('description')} />
        <Controller
          control={control}
          name="scope"
          render={({ field }) => (
            <RadioGroup
              name="scope"
              label="Data access"
              value={field.value ?? 'own'}
              onChange={field.onChange}
              options={[
                { value: 'all', label: 'Whole company', disabled: locked },
                { value: 'own', label: 'Own records and reportees only', disabled: locked },
              ]}
            />
          )}
        />
        <div>
          <p className="mb-2 text-sm font-medium">Permissions</p>
          <Controller control={control} name="permissions" render={({ field }) => <PermissionMatrix value={(field.value ?? []) as Permission[]} onChange={field.onChange} disabled={locked} />} />
          {formState.errors.permissions?.message && <p className="mt-1 text-xs text-danger-ink">{formState.errors.permissions.message}</p>}
        </div>
      </form>
    </Modal>
  );
}

export default function RolesPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const q = useRoles();
  const del = useDeleteRole();
  const [editing, setEditing] = useState<RoleDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<RoleDTO | null>(null);

  const columns = useMemo<ColumnDef<RoleDTO>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Role Name',
        cell: ({ row }) => (
          <span className="flex items-center gap-2 font-medium text-ink">
            {row.original.name}
            {row.original.builtIn && <Badge tone="neutral">Built-in</Badge>}
            {row.original.locked && <Lock className="h-3.5 w-3.5 text-ink-muted" aria-label="Locked" />}
          </span>
        ),
      },
      { accessorKey: 'description', header: 'Description', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2">{row.original.description ?? '—'}</span> },
      { id: 'scope', header: 'Data Access', enableSorting: false, cell: ({ row }) => (row.original.scope === 'all' ? 'Whole company' : 'Own records') },
      { accessorKey: 'userCount', header: 'Users', cell: ({ row }) => <span className="tabular-nums">{row.original.userCount}</span> },
      {
        id: 'actions',
        header: 'Action',
        size: 64,
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${r.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  { label: r.locked || !can('organization:edit') ? 'View' : 'Edit', icon: <Pencil />, onSelect: () => setEditing(r) },
                  ...(can('organization:delete') && !r.builtIn ? [{ type: 'separator' as const }, { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(r) }] : []),
                ]}
              />
            </div>
          );
        },
      },
    ],
    [can],
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-white px-4 py-2">
        <h1 className="text-lg font-medium">
          Roles <span className="tabular-nums">({q.data?.length ?? '…'})</span>
        </h1>
        <Can permission="organization:create">
          <Button leftIcon={<Plus />} onClick={() => setEditing(null)}>
            Add
          </Button>
        </Can>
      </div>
      <DataTable caption="Roles" columns={columns} data={q.data ?? []} getRowId={(r) => r.id} pageSize={50} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} onRowClick={setEditing} />
      <RoleModal role={editing ?? null} open={editing !== undefined} onClose={() => setEditing(undefined)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete the ${deleting?.name ?? ''} role?`}
        message="Roles that are still assigned to someone cannot be deleted."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Role deleted');
        }}
      />
    </>
  );
}
