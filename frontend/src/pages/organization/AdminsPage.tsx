import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { KeyRound, MoreVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import { adminInputSchema, type AdminDTO } from '@fieldops/shared';
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Drawer,
  DropdownMenu,
  IconButton,
  PersonCell,
  SearchInput,
  Select,
  Switch,
  TextField,
  useToast,
  type ColumnDef,
} from '@/components/ui';
import { InviteLinkDialog, type InviteLink } from '@/components/org/InviteLinkDialog';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { applyApiErrors } from '@/lib/forms';
import { useAdmins, useDeleteAdmin, useOrgOptions, useResendAdminInvite, useSaveAdmin } from '@/services/organization';

type FormIn = z.input<typeof adminInputSchema>;
type FormOut = z.output<typeof adminInputSchema>;
const NONE = '__none__';
const FIELDS = ['name', 'email', 'roleId', 'internalId', 'designationId', 'reportsToId'] as const;

function AdminDrawer({ admin, open, onClose, onInvite }: { admin: AdminDTO | null; open: boolean; onClose: () => void; onInvite: (l: InviteLink) => void }) {
  const toast = useToast();
  const options = useOrgOptions();
  const save = useSaveAdmin();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, setValue, getValues, formState } = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(adminInputSchema) });
  const { errors, isSubmitting } = formState;

  // Reset only when the drawer opens; reacting to options loading would wipe what the user typed.
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset(
      admin
        ? { name: admin.name, email: admin.email, roleId: admin.role.id, internalId: admin.internalId ?? '', designationId: admin.designation?.id ?? null, reportsToId: admin.reportsTo?.id ?? null, active: admin.active }
        : { name: '', email: '', roleId: '', internalId: '', designationId: null, reportsToId: null, active: true },
    );
  }, [open, admin, reset]);

  // Default a new admin's role to Admin once roles are known, without touching other fields.
  useEffect(() => {
    if (!open || admin || getValues('roleId')) return;
    const adminRole = options.data?.roles.find((r) => r.key === 'ADMIN')?.id;
    if (adminRole) setValue('roleId', adminRole, { shouldDirty: false, shouldValidate: formState.isSubmitted });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, admin, options.data, getValues, setValue]);

  const roleOptions = (options.data?.roles ?? []).filter((r) => r.key !== 'MARKETING_PERSON').map((r) => ({ value: r.id, label: r.name }));
  const managerOptions = [{ value: NONE, label: 'Nobody' }, ...(options.data?.managers ?? []).filter((m) => m.id !== admin?.id).map((m) => ({ value: m.id, label: m.name }))];
  const designationOptions = [{ value: NONE, label: 'No designation' }, ...(options.data?.designations ?? []).map((d) => ({ value: d.id, label: d.name }))];

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const res = await save.mutateAsync({ id: admin?.id, input: values });
      toast.success(admin ? 'Admin updated' : 'Admin added', res.admin.name);
      onClose();
      if (res.inviteUrl) onInvite({ name: res.admin.name, url: res.inviteUrl });
    } catch (e) {
      setFormError(applyApiErrors(e, setError, FIELDS));
    }
  });

  return (
    <Drawer
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={admin ? 'Edit admin' : 'New admin'}
      description={admin ? undefined : 'They get a one-time link to set their password.'}
      width={480}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="admin-form" loading={isSubmitting} disabled={options.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="admin-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4 px-5 py-4">
        {formError && (
          <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <TextField label="Name" required maxLength={120} error={errors.name?.message} {...register('name')} />
        <TextField label="Email" required type="email" autoComplete="off" maxLength={60} error={errors.email?.message} {...register('email')} />
        <Controller
          control={control}
          name="roleId"
          render={({ field }) => (
            <Select
              label="Role"
              required
              value={field.value || undefined}
              onValueChange={field.onChange}
              options={roleOptions}
              error={errors.roleId?.message}
              disabled={admin?.isSelf}
              hint={admin?.isSelf ? 'You cannot change your own role.' : undefined}
            />
          )}
        />
        <TextField label="Admin ID" maxLength={45} placeholder="e.g. ADM004" error={errors.internalId?.message} {...register('internalId')} />
        <Controller
          control={control}
          name="designationId"
          render={({ field }) => <Select label="Designation" value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? null : v)} options={designationOptions} error={errors.designationId?.message} />}
        />
        <Controller
          control={control}
          name="reportsToId"
          render={({ field }) => <Select label="Reports to" value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? null : v)} options={managerOptions} error={errors.reportsToId?.message} />}
        />
        <Controller
          control={control}
          name="active"
          render={({ field }) => (
            <div className="flex items-center justify-between rounded-lg border border-line px-4 py-3">
              <div>
                <p className="text-sm font-medium">Active</p>
                <p className="text-xs text-ink-muted">Inactive admins cannot sign in.</p>
              </div>
              <Switch ariaLabel="Active" checked={!!field.value} onCheckedChange={field.onChange} disabled={admin?.isSelf} />
            </div>
          )}
        />
      </form>
    </Drawer>
  );
}

export default function AdminsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const ls = useListState({ defaultSort: 'name:asc' });
  const q = useAdmins({ page: ls.page, pageSize: ls.pageSize, search: ls.search, sort: ls.sort });
  const del = useDeleteAdmin();
  const resend = useResendAdminInvite();
  const [editing, setEditing] = useState<AdminDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<AdminDTO | null>(null);
  const [invites, setInvites] = useState<InviteLink[]>([]);

  const columns = useMemo<ColumnDef<AdminDTO>[]>(
    () => [
      {
        id: 'name',
        accessorFn: (r) => r.name,
        header: 'Admin Name',
        minSize: 220,
        cell: ({ row }) => (
          <PersonCell name={row.original.name} subtitle={row.original.isSelf ? `${row.original.email} · You` : row.original.email} status={row.original.active ? 'success' : 'neutral'} />
        ),
      },
      { id: 'internalId', accessorFn: (r) => r.internalId, header: 'Admin ID', cell: ({ row }) => row.original.internalId ?? '—' },
      { id: 'role', accessorFn: (r) => r.role.name, header: 'Role', cell: ({ row }) => row.original.role.name },
      { id: 'designation', header: 'Designation', enableSorting: false, cell: ({ row }) => row.original.designation?.name ?? '—' },
      { id: 'visibility', header: 'Data Access', enableSorting: false, cell: ({ row }) => (row.original.role.scope === 'all' ? 'Whole company' : 'Own team') },
      { id: 'reportsTo', header: 'Reports To', enableSorting: false, cell: ({ row }) => row.original.reportsTo?.name ?? '—' },
      { id: 'direct', header: 'Direct Reportees', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.directReportees}</span> },
      { id: 'total', header: 'Total Reportees', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.totalReportees}</span> },
      {
        id: 'login',
        header: 'Login',
        enableSorting: false,
        cell: ({ row }) => (!row.original.active ? <Badge tone="neutral">Inactive</Badge> : row.original.lastLoginAt ? <Badge tone="success">Active</Badge> : <Badge tone="warning">Invite pending</Badge>),
      },
      {
        id: 'actions',
        header: '',
        size: 52,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const a = row.original;
          const items = [
            ...(can('organization:edit') ? [{ label: 'Edit', icon: <Pencil />, onSelect: () => setEditing(a) }] : []),
            ...(can('organization:edit') && a.active && !a.lastLoginAt
              ? [
                  {
                    label: 'Create sign-in link',
                    icon: <KeyRound />,
                    onSelect: async () => {
                      try {
                        const r = await resend.mutateAsync(a.id);
                        setInvites([{ name: a.name, url: r.inviteUrl }]);
                      } catch (e) {
                        toast.error('Could not create a link', (e as Error).message);
                      }
                    },
                  },
                ]
              : []),
            ...(can('organization:delete') && !a.isSelf ? [{ type: 'separator' as const }, { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(a) }] : []),
          ];
          if (!items.length) return null;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu trigger={<IconButton label={`Actions for ${a.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />} items={items} />
            </div>
          );
        },
      },
    ],
    [can, resend, toast],
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-white px-4 py-2">
        <h1 className="text-lg font-medium">
          Admins <span className="tabular-nums">({q.data?.total ?? '…'})</span>
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search admins" label="Search admins" className="w-full sm:w-64" />
          <Can permission="organization:create">
            <Button leftIcon={<Plus />} onClick={() => setEditing(null)}>
              Add
            </Button>
          </Can>
        </div>
      </div>
      <DataTable
        caption="Admins"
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
        onRowClick={can('organization:edit') ? (a) => setEditing(a) : undefined}
        columnToggle
        emptyTitle={ls.search ? 'No admins match' : 'No admins'}
      />
      <AdminDrawer admin={editing ?? null} open={editing !== undefined} onClose={() => setEditing(undefined)} onInvite={(l) => setInvites([l])} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'admin'}?`}
        message="They can no longer sign in. Anyone reporting to them must be reassigned first."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Admin deleted');
        }}
      />
      <InviteLinkDialog links={invites} onClose={() => setInvites([])} />
    </>
  );
}
