import { useEffect, useMemo, useState } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { MoreVertical, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  APPROVAL_FLOW_LABELS,
  APPROVAL_FLOWS,
  LEAVE_CATEGORIES,
  LEAVE_CATEGORY_LABELS,
  holidayInputSchema,
  holidayPlanInputSchema,
  leavePolicyInputSchema,
  leaveTypeInputSchema,
  type HolidayDTO,
  type HolidayPlanDTO,
  type LeavePolicyDTO,
  type LeaveTypeDTO,
} from '@fieldops/shared';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataTable,
  DatePicker,
  DropdownMenu,
  IconButton,
  Modal,
  MultiSelect,
  Select,
  Tabs,
  TextareaField,
  TextField,
  useToast,
  type ColumnDef,
} from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { formatDate } from '@/lib/format';
import {
  useAllHolidays,
  useDeleteHoliday,
  useDeleteHolidayPlan,
  useDeleteLeavePolicy,
  useDeleteLeaveType,
  useHolidayPlans,
  useHolidays,
  useLeavePolicies,
  useLeaveTypes,
  useSaveHoliday,
  useSaveHolidayPlan,
  useSaveLeavePolicy,
  useSaveLeaveType,
} from '@/services/settings';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function FormError({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
      {message}
    </p>
  ) : null;
}

function RowMenu({ name, onEdit, onDelete }: { name: string; onEdit: () => void; onDelete: () => void }) {
  const { can } = usePermissions();
  if (!can('settings:edit')) return null;
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <DropdownMenu
        trigger={<IconButton label={`Actions for ${name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
        items={[
          { label: 'Edit', icon: <Pencil />, onSelect: onEdit },
          { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: onDelete },
        ]}
      />
    </div>
  );
}

function SectionBar({ title, count, onAdd, addLabel = 'Create New' }: { title: string; count?: number; onAdd: () => void; addLabel?: string }) {
  const { can } = usePermissions();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-3">
      <h2 className="text-base font-medium">
        {title} {count !== undefined && <span className="tabular-nums text-ink-muted">({count})</span>}
      </h2>
      {can('settings:edit') && (
        <Button leftIcon={<Plus />} onClick={onAdd}>
          {addLabel}
        </Button>
      )}
    </div>
  );
}

/* ================= Leave types ================= */

type LtIn = z.input<typeof leaveTypeInputSchema>;
type LtOut = z.output<typeof leaveTypeInputSchema>;

function LeaveTypesStep() {
  const toast = useToast();
  const q = useLeaveTypes();
  const save = useSaveLeaveType();
  const del = useDeleteLeaveType();
  const [editing, setEditing] = useState<LeaveTypeDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<LeaveTypeDTO | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<LtIn, unknown, LtOut>({ resolver: zodResolver(leaveTypeInputSchema) });
  useEffect(() => {
    if (editing === undefined) return;
    setFormError(null);
    reset(editing ? { name: editing.name, category: editing.category, description: editing.description ?? '', paid: editing.paid } : { name: '', category: 'regular', description: '', paid: true });
  }, [editing, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: editing?.id, input: v });
      toast.success(editing ? 'Leave type updated' : 'Leave type created', v.name);
      setEditing(undefined);
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name', 'category', 'description']));
    }
  });

  const columns: ColumnDef<LeaveTypeDTO>[] = [
    { accessorKey: 'name', header: 'Leave Type', cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span> },
    { id: 'category', accessorFn: (r) => LEAVE_CATEGORY_LABELS[r.category], header: 'Leave Category' },
    { id: 'paid', header: 'Paid', enableSorting: false, cell: ({ row }) => (row.original.paid ? 'Paid' : 'Unpaid') },
    { id: 'policies', header: 'Used in policies', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.policyCount}</span> },
    { id: 'created', accessorFn: (r) => r.createdAt, header: 'Created At', cell: ({ row }) => formatDate(row.original.createdAt) },
    { id: 'action', header: 'Action', enableSorting: false, cell: ({ row }) => <RowMenu name={row.original.name} onEdit={() => setEditing(row.original)} onDelete={() => setDeleting(row.original)} /> },
  ];

  return (
    <>
      <SectionBar title="Leave Type" count={q.data?.length} onAdd={() => setEditing(null)} />
      <DataTable pageSize={50} caption="Leave types" columns={columns} data={q.data ?? []} getRowId={(r) => r.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} emptyTitle="No leave types yet" />
      <Modal
        open={editing !== undefined}
        onOpenChange={(o) => !o && setEditing(undefined)}
        title={editing ? 'Edit Leave Type' : 'Create Leave Type'}
        dismissible={!formState.isSubmitting}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(undefined)}>
              Cancel
            </Button>
            <Button type="submit" form="lt-form" loading={formState.isSubmitting}>
              Submit
            </Button>
          </>
        }
      >
        <form id="lt-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <FormError message={formError} />
          <TextField label="Leave type" required autoFocus maxLength={60} placeholder="e.g. Casual Leave" error={formState.errors.name?.message} {...register('name')} />
          <Controller
            control={control}
            name="category"
            render={({ field }) => <Select label="Category" value={field.value} onValueChange={field.onChange} options={LEAVE_CATEGORIES.map((c) => ({ value: c, label: LEAVE_CATEGORY_LABELS[c] }))} />}
          />
          <TextareaField label="Description" rows={2} maxLength={255} showCount error={formState.errors.description?.message} {...register('description')} />
          <Controller control={control} name="paid" render={({ field }) => <Checkbox label="Paid leave" checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} />} />
        </form>
      </Modal>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="Leave types that are part of a leave policy cannot be deleted."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Leave type deleted');
        }}
      />
    </>
  );
}

/* ================= Leave policies ================= */

type LpIn = z.input<typeof leavePolicyInputSchema>;
type LpOut = z.output<typeof leavePolicyInputSchema>;

function PolicyModal({ policy, open, onClose }: { policy: LeavePolicyDTO | null; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const types = useLeaveTypes();
  const save = useSaveLeavePolicy();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<LpIn, unknown, LpOut>({ resolver: zodResolver(leavePolicyInputSchema) });
  const rules = useFieldArray({ control, name: 'rules' });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset(
      policy
        ? { name: policy.name, cycleStartMonth: policy.cycleStartMonth, approvalFlow: policy.approvalFlow, rules: policy.rules.map((r) => ({ leaveTypeId: r.leaveTypeId, daysPerYear: r.daysPerYear, carryForwardMax: r.carryForwardMax, allowHalfDay: r.allowHalfDay })) }
        : { name: '', cycleStartMonth: 1, approvalFlow: 'manager', rules: [] },
    );
  }, [open, policy, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: policy?.id, input: v });
      toast.success(policy ? 'Leave policy updated' : 'Leave policy created', v.name);
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name', 'rules']));
    }
  });

  const typeOptions = (types.data ?? []).map((t) => ({ value: t.id, label: t.name }));
  const num = (v: string) => (v === '' ? (undefined as unknown as number) : Number(v));

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      title={policy ? `Edit ${policy.name}` : 'Create Leave Policy'}
      description="Days per leave type for one leave year. Assign policies to employees on their profile (Leave & Holidays)."
      dismissible={!formState.isSubmitting}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="lp-form" loading={formState.isSubmitting}>
            Save
          </Button>
        </>
      }
    >
      <form id="lp-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <FormError message={formError} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <TextField label="Policy name" required maxLength={60} error={formState.errors.name?.message} {...register('name')} />
          <Controller
            control={control}
            name="cycleStartMonth"
            render={({ field }) => <Select label="Leave year starts in" value={String(field.value ?? 1)} onValueChange={(v) => field.onChange(Number(v))} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />}
          />
          <Controller
            control={control}
            name="approvalFlow"
            render={({ field }) => <Select label="Approval" value={field.value} onValueChange={field.onChange} options={APPROVAL_FLOWS.map((f) => ({ value: f, label: APPROVAL_FLOW_LABELS[f] }))} />}
          />
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium">Leave types in this policy</p>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Plus />}
              disabled={!typeOptions.length}
              onClick={() => rules.append({ leaveTypeId: typeOptions.find((o) => !rules.fields.some((f) => f.leaveTypeId === o.value))?.value ?? '', daysPerYear: 12, carryForwardMax: 0, allowHalfDay: true })}
            >
              Add leave type
            </Button>
          </div>
          {!typeOptions.length && <p className="text-sm text-ink-muted">Create a leave type first (step 1).</p>}
          {formState.errors.rules?.message && <p className="mb-2 text-xs text-danger-ink">{formState.errors.rules.message}</p>}
          <div role="region" aria-label="Leave rules" tabIndex={0} className="scrollbar-thin relative overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[560px] text-sm">
              <caption className="sr-only">Leave rules</caption>
              <thead className="bg-gray-50 text-left">
                <tr>
                  <th className="px-3 py-2 text-table-head text-ink-table">Leave type</th>
                  <th className="px-3 py-2 text-table-head text-ink-table">Days / year</th>
                  <th className="px-3 py-2 text-table-head text-ink-table">Carry forward (max)</th>
                  <th className="px-3 py-2 text-table-head text-ink-table">Half days</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {rules.fields.map((f, i) => {
                  const err = formState.errors.rules?.[i];
                  return (
                    <tr key={f.id} className="border-t border-line-subtle align-top">
                      <td className="px-3 py-2">
                        <Controller control={control} name={`rules.${i}.leaveTypeId`} render={({ field }) => <Select ariaLabel={`Leave type, row ${i + 1}`} value={field.value || undefined} onValueChange={field.onChange} options={typeOptions} error={err?.leaveTypeId?.message} />} />
                      </td>
                      <td className="px-3 py-2">
                        <TextField aria-label={`Days per year, row ${i + 1}`} inputMode="decimal" error={err?.daysPerYear?.message} {...register(`rules.${i}.daysPerYear`, { setValueAs: num })} />
                      </td>
                      <td className="px-3 py-2">
                        <TextField aria-label={`Carry forward, row ${i + 1}`} inputMode="decimal" error={err?.carryForwardMax?.message} {...register(`rules.${i}.carryForwardMax`, { setValueAs: num })} />
                      </td>
                      <td className="px-3 py-3">
                        <Controller control={control} name={`rules.${i}.allowHalfDay`} render={({ field }) => <Checkbox aria-label={`Allow half days, row ${i + 1}`} checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} />} />
                      </td>
                      <td className="px-1 py-2">
                        <IconButton label={`Remove row ${i + 1}`} icon={<X />} variant="ghost" size="sm" onClick={() => rules.remove(i)} />
                      </td>
                    </tr>
                  );
                })}
                {rules.fields.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-sm text-ink-muted">
                      No leave types added yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function LeavePoliciesStep({ approvalOnly }: { approvalOnly?: boolean }) {
  const toast = useToast();
  const { can } = usePermissions();
  const q = useLeavePolicies();
  const save = useSaveLeavePolicy();
  const del = useDeleteLeavePolicy();
  const [editing, setEditing] = useState<LeavePolicyDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<LeavePolicyDTO | null>(null);

  const setApproval = async (p: LeavePolicyDTO, approvalFlow: LeavePolicyDTO['approvalFlow']) => {
    try {
      await save.mutateAsync({ id: p.id, input: { name: p.name, cycleStartMonth: p.cycleStartMonth, approvalFlow, rules: p.rules.map(({ leaveTypeId, daysPerYear, carryForwardMax, allowHalfDay }) => ({ leaveTypeId, daysPerYear, carryForwardMax, allowHalfDay })) } });
      toast.success('Approval updated', `${p.name}: ${APPROVAL_FLOW_LABELS[approvalFlow]}`);
    } catch (e) {
      toast.error('Could not update approval', (e as Error).message);
    }
  };

  const columns = useMemo<ColumnDef<LeavePolicyDTO>[]>(() => {
    const name: ColumnDef<LeavePolicyDTO> = { accessorKey: 'name', header: 'Leave Policy', cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span> };
    if (approvalOnly)
      return [
        name,
        {
          id: 'approval',
          header: 'Who approves leave requests',
          enableSorting: false,
          cell: ({ row }) => (
            <Select
              ariaLabel={`Approval for ${row.original.name}`}
              value={row.original.approvalFlow}
              onValueChange={(v) => void setApproval(row.original, v as LeavePolicyDTO['approvalFlow'])}
              options={APPROVAL_FLOWS.map((f) => ({ value: f, label: APPROVAL_FLOW_LABELS[f] }))}
              disabled={!can('settings:edit')}
              className="max-w-xs"
            />
          ),
        },
        { id: 'employees', header: 'Employees', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.employeeCount}</span> },
      ];
    return [
      name,
      { id: 'types', header: 'Leave types', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2">{row.original.rules.map((r) => `${r.leaveTypeName} (${r.daysPerYear})`).join(', ') || '—'}</span> },
      { id: 'year', header: 'Leave year', enableSorting: false, cell: ({ row }) => `${MONTHS[row.original.cycleStartMonth - 1]} – ${MONTHS[(row.original.cycleStartMonth + 10) % 12]}` },
      { id: 'employees', header: 'Employees', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.employeeCount}</span> },
      { id: 'action', header: 'Action', enableSorting: false, cell: ({ row }) => <RowMenu name={row.original.name} onEdit={() => setEditing(row.original)} onDelete={() => setDeleting(row.original)} /> },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvalOnly, can]);

  return (
    <>
      {approvalOnly ? (
        <p className="px-2 py-3 text-sm text-ink-muted">Choose who approves leave requests for employees on each policy.</p>
      ) : (
        <SectionBar title="Leave Policy" count={q.data?.length} onAdd={() => setEditing(null)} />
      )}
      <DataTable pageSize={50} caption={approvalOnly ? 'Leave approval' : 'Leave policies'} columns={columns} data={q.data ?? []} getRowId={(r) => r.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} emptyTitle="No leave policies yet" />
      {!approvalOnly && (
        <>
          <PolicyModal policy={editing ?? null} open={editing !== undefined} onClose={() => setEditing(undefined)} />
          <ConfirmDialog
            open={!!deleting}
            onOpenChange={(o) => !o && setDeleting(null)}
            title={`Delete “${deleting?.name ?? ''}”?`}
            message="Policies still assigned to employees cannot be deleted."
            confirmLabel="Delete"
            onConfirm={async () => {
              await del.mutateAsync(deleting!.id);
              toast.success('Leave policy deleted');
            }}
          />
        </>
      )}
    </>
  );
}

/* ================= Holidays ================= */

type HIn = z.input<typeof holidayInputSchema>;
type HOut = z.output<typeof holidayInputSchema>;

const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function HolidaysStep() {
  const toast = useToast();
  const canEdit = usePermissions().can('settings:edit');
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const q = useHolidays(year);
  const save = useSaveHoliday();
  const del = useDeleteHoliday();
  const [editing, setEditing] = useState<HolidayDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<HolidayDTO | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<HIn, unknown, HOut>({ resolver: zodResolver(holidayInputSchema) });
  useEffect(() => {
    if (editing === undefined) return;
    setFormError(null);
    reset(editing ? { name: editing.name, date: editing.date, optional: editing.optional } : { name: '', date: '', optional: false });
  }, [editing, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: editing?.id, input: v });
      toast.success(editing ? 'Holiday updated' : 'Holiday added', `${v.name} · ${formatDate(v.date)}`);
      setEditing(undefined);
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name', 'date']));
    }
  });

  const columns: ColumnDef<HolidayDTO>[] = [
    { id: 'date', accessorFn: (r) => r.date, header: 'Date', cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{formatDate(row.original.date)} · {formatDate(row.original.date, 'EEE')}</span> },
    { accessorKey: 'name', header: 'Holiday', cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span> },
    { id: 'type', header: 'Type', enableSorting: false, cell: ({ row }) => (row.original.optional ? <Badge tone="info">Optional</Badge> : <Badge tone="neutral">Fixed</Badge>) },
    { id: 'plans', header: 'In plans', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.planCount}</span> },
    { id: 'action', header: 'Action', enableSorting: false, cell: ({ row }) => <RowMenu name={row.original.name} onEdit={() => setEditing(row.original)} onDelete={() => setDeleting(row.original)} /> },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-3">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-medium">Holiday</h2>
          <Select ariaLabel="Year" variant="pill" value={String(year)} onValueChange={(v) => setYear(Number(v))} options={[thisYear - 1, thisYear, thisYear + 1].map((y) => ({ value: String(y), label: String(y) }))} className="w-24" />
        </div>
        {canEdit && (
          <Button leftIcon={<Plus />} onClick={() => setEditing(null)}>
            Create New
          </Button>
        )}
      </div>
      <DataTable caption={`Holidays in ${year}`} columns={columns} data={q.data ?? []} getRowId={(r) => r.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} pageSize={50} emptyTitle={`No holidays in ${year}`} />
      <Modal
        open={editing !== undefined}
        onOpenChange={(o) => !o && setEditing(undefined)}
        size="sm"
        title={editing ? 'Edit Holiday' : 'Add Holiday'}
        dismissible={!formState.isSubmitting}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(undefined)}>
              Cancel
            </Button>
            <Button type="submit" form="h-form" loading={formState.isSubmitting}>
              Save
            </Button>
          </>
        }
      >
        <form id="h-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <FormError message={formError} />
          <TextField label="Holiday name" required autoFocus maxLength={80} error={formState.errors.name?.message} {...register('name')} />
          <Controller
            control={control}
            name="date"
            render={({ field }) => <DatePicker label="Date" required value={field.value ? new Date(`${field.value}T00:00:00`) : undefined} onChange={(d) => field.onChange(d ? isoDate(d) : '')} error={formState.errors.date?.message} />}
          />
          <Controller control={control} name="optional" render={({ field }) => <Checkbox label="Optional holiday (employees may choose to take it)" checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} />} />
        </form>
      </Modal>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message={deleting?.planCount ? `It is also removed from ${deleting.planCount} holiday plan${deleting.planCount === 1 ? '' : 's'}.` : 'This holiday will be removed.'}
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Holiday deleted');
        }}
      />
    </>
  );
}

type HpIn = z.input<typeof holidayPlanInputSchema>;
type HpOut = z.output<typeof holidayPlanInputSchema>;

function HolidayPlansStep() {
  const toast = useToast();
  const q = useHolidayPlans();
  const holidays = useAllHolidays();
  const save = useSaveHolidayPlan();
  const del = useDeleteHolidayPlan();
  const [editing, setEditing] = useState<HolidayPlanDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<HolidayPlanDTO | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<HpIn, unknown, HpOut>({ resolver: zodResolver(holidayPlanInputSchema) });
  useEffect(() => {
    if (editing === undefined) return;
    setFormError(null);
    reset(editing ? { name: editing.name, holidayIds: editing.holidayIds } : { name: '', holidayIds: [] });
  }, [editing, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: editing?.id, input: v });
      toast.success(editing ? 'Holiday plan updated' : 'Holiday plan created', v.name);
      setEditing(undefined);
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name', 'holidayIds']));
    }
  });

  const columns: ColumnDef<HolidayPlanDTO>[] = [
    { accessorKey: 'name', header: 'Holiday Plan', cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span> },
    { accessorKey: 'holidayCount', header: 'Holidays', cell: ({ row }) => <span className="tabular-nums">{row.original.holidayCount}</span> },
    { accessorKey: 'employeeCount', header: 'Employees', cell: ({ row }) => <span className="tabular-nums">{row.original.employeeCount}</span> },
    { id: 'action', header: 'Action', enableSorting: false, cell: ({ row }) => <RowMenu name={row.original.name} onEdit={() => setEditing(row.original)} onDelete={() => setDeleting(row.original)} /> },
  ];

  return (
    <>
      <SectionBar title="Holiday Plan" count={q.data?.length} onAdd={() => setEditing(null)} />
      <DataTable pageSize={50} caption="Holiday plans" columns={columns} data={q.data ?? []} getRowId={(r) => r.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} emptyTitle="No holiday plans yet" />
      <Modal
        open={editing !== undefined}
        onOpenChange={(o) => !o && setEditing(undefined)}
        title={editing ? 'Edit Holiday Plan' : 'Create Holiday Plan'}
        description="A plan is a set of holidays. Assign it to employees on their profile."
        dismissible={!formState.isSubmitting}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(undefined)}>
              Cancel
            </Button>
            <Button type="submit" form="hp-form" loading={formState.isSubmitting}>
              Save
            </Button>
          </>
        }
      >
        <form id="hp-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <FormError message={formError} />
          <TextField label="Plan name" required autoFocus maxLength={60} error={formState.errors.name?.message} {...register('name')} />
          <Controller
            control={control}
            name="holidayIds"
            render={({ field }) => (
              <MultiSelect
                label="Holidays"
                placeholder="No holidays selected"
                value={field.value ?? []}
                onChange={field.onChange}
                options={(holidays.data ?? []).map((h) => ({ value: h.id, label: `${formatDate(h.date)} · ${h.name}` }))}
              />
            )}
          />
        </form>
      </Modal>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="Plans still assigned to employees cannot be deleted."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Holiday plan deleted');
        }}
      />
    </>
  );
}

/* ================= Page ================= */

type Top = 'leaves' | 'holidays';
type LeaveStep = 'types' | 'policies' | 'approval';
type HolidayStep = 'holidays' | 'plans';

function StepTabs<T extends string>({ steps, value, onChange, label }: { steps: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return <Tabs ariaLabel={label} value={value} onChange={onChange} tabs={steps.map((s, i) => ({ value: s.value, label: <span className="flex items-center gap-2"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-200 text-xs font-semibold text-ink">{i + 1}</span>{s.label}</span> }))} />;
}

export default function LeavesHolidaysSettingsPage() {
  const [top, setTop] = useState<Top>('leaves');
  const [leaveStep, setLeaveStep] = useState<LeaveStep>('types');
  const [holidayStep, setHolidayStep] = useState<HolidayStep>('holidays');
  return (
    <Card>
      <Tabs<Top>
        ariaLabel="Leaves and holidays"
        value={top}
        onChange={setTop}
        tabs={[
          { value: 'leaves', label: 'Leaves' },
          { value: 'holidays', label: 'Holidays' },
        ]}
        className="px-2"
      />
      <div className="p-3">
        {top === 'leaves' ? (
          <>
            <StepTabs<LeaveStep>
              label="Leave setup steps"
              value={leaveStep}
              onChange={setLeaveStep}
              steps={[
                { value: 'types', label: 'Leave Type' },
                { value: 'policies', label: 'Leave Policy' },
                { value: 'approval', label: 'Approval' },
              ]}
            />
            {leaveStep === 'types' && <LeaveTypesStep />}
            {leaveStep === 'policies' && <LeavePoliciesStep />}
            {leaveStep === 'approval' && <LeavePoliciesStep approvalOnly />}
          </>
        ) : (
          <>
            <StepTabs<HolidayStep>
              label="Holiday setup steps"
              value={holidayStep}
              onChange={setHolidayStep}
              steps={[
                { value: 'holidays', label: 'Holiday' },
                { value: 'plans', label: 'Holiday Plan' },
              ]}
            />
            {holidayStep === 'holidays' ? <HolidaysStep /> : <HolidayPlansStep />}
          </>
        )}
      </div>
    </Card>
  );
}
