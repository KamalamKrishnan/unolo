import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Plus, RefreshCw } from 'lucide-react';
import { COMP_OFF_WINDOW_DAYS, compOffInputSchema, type CompOffDTO } from '@fieldops/shared';
import { Button, Combobox, DataTable, DatePicker, IconButton, Modal, SearchInput, Select, TextareaField, type ColumnDef, useToast } from '@/components/ui';
import { addDaysKey, dateToKey, EmployeeCell, keyLabel, keyToDate, TeamFilter, Toolbar, useCompanyToday } from '@/components/attendance';
import { CancelRequestDialog, DecisionActions, daysLabel, pendingWithLabel, RejectModal, RequestStatusBadge, StatusTabs, useApprove, type StatusFilter } from '@/components/leaves';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { applyApiErrors } from '@/lib/forms';
import { formatDate } from '@/lib/format';
import { useCancelCompOff, useCompOffRequests, useDecideCompOff, useLeaveEmployees, useRequestCompOff } from '@/services/leaves';

type In = z.input<typeof compOffInputSchema>;
type Out = z.output<typeof compOffInputSchema>;

const describe = (r: CompOffDTO) => `${r.employee.name} · worked on ${keyLabel(r.workedDate)}`;

function RequestModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const { scope } = usePermissions();
  const today = useCompanyToday();
  const pickEmployee = scope === 'all';
  const employees = useLeaveEmployees(open);
  const self = employees.data?.find((e) => e.self);
  const create = useRequestCompOff();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<In, unknown, Out>({ resolver: zodResolver(compOffInputSchema) });
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset({ employeeId: undefined, workedDate: addDaysKey(today, -1), duration: 'full', reason: '' });
  }, [open, reset, today]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    if (pickEmployee && !v.employeeId) {
      setError('employeeId', { message: 'Choose an employee' });
      return;
    }
    try {
      const r = await create.mutateAsync(pickEmployee ? v : { ...v, employeeId: undefined });
      toast.success('Comp off requested', `${r.employee.name} · ${daysLabel(r.days)} for ${keyLabel(r.workedDate)}`);
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['employeeId', 'workedDate', 'duration', 'reason']));
    }
  });

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Request Comp Off Credit"
      description="Claim leave for working on a weekly off or a holiday. The day needs a punch-in."
      dismissible={!formState.isSubmitting}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="compoff-form" loading={formState.isSubmitting} disabled={employees.isPending}>
            Submit
          </Button>
        </>
      }
    >
      <form id="compoff-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {formError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        {pickEmployee ? (
          <Controller
            control={control}
            name="employeeId"
            render={({ field }) => (
              <Combobox
                label="Employee"
                required
                value={field.value}
                onChange={field.onChange}
                placeholder={employees.isPending ? 'Loading…' : 'Select employee'}
                options={(employees.data ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})`, keywords: e.code }))}
                error={formState.errors.employeeId?.message}
              />
            )}
          />
        ) : (
          <p className="text-sm">
            <span className="text-ink-muted">Employee: </span>
            <span className="font-medium">{self ? `${self.name} (${self.code})` : employees.isPending ? 'Loading…' : 'Your login is not linked to an employee record.'}</span>
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Controller
            control={control}
            name="workedDate"
            render={({ field }) => (
              <DatePicker
                label="Worked on"
                required
                value={field.value ? keyToDate(field.value) : undefined}
                onChange={(d) => field.onChange(d ? dateToKey(d) : '')}
                minDate={keyToDate(addDaysKey(today, -COMP_OFF_WINDOW_DAYS))}
                maxDate={keyToDate(addDaysKey(today, -1))}
                error={formState.errors.workedDate?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="duration"
            render={({ field }) => (
              <Select
                label="Credit"
                value={field.value}
                onValueChange={field.onChange}
                options={[
                  { value: 'full', label: 'Full day (1)' },
                  { value: 'half', label: 'Half day (0.5)' },
                ]}
                error={formState.errors.duration?.message}
              />
            )}
          />
        </div>
        <TextareaField label="Reason" required rows={3} maxLength={255} showCount error={formState.errors.reason?.message} {...register('reason')} />
      </form>
    </Modal>
  );
}

export default function CompOffPage() {
  const { can } = usePermissions();
  const ls = useListState({ filterKeys: ['teamId', 'status'] as const });
  const status = (ls.filters.status[0] as StatusFilter | undefined) ?? 'pending';
  const q = useCompOffRequests({ page: ls.page, pageSize: ls.pageSize, search: ls.search, teamId: ls.filters.teamId, status });
  const decide = useDecideCompOff();
  const cancel = useCancelCompOff();
  const approve = useApprove(decide);
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState<CompOffDTO | null>(null);
  const [cancelling, setCancelling] = useState<CompOffDTO | null>(null);

  const columns = useMemo<ColumnDef<CompOffDTO>[]>(
    () => [
      { id: 'employee', header: 'Employees', enableSorting: false, minSize: 200, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      { id: 'team', header: 'Team Name', enableSorting: false, cell: ({ row }) => row.original.team ?? '—' },
      { id: 'worked', header: 'Working Day', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{keyLabel(row.original.workedDate)}</span> },
      { id: 'duration', header: 'Duration', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{daysLabel(row.original.days)}</span> },
      { id: 'policy', header: 'Leave Policy', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{row.original.leavePolicy ?? '—'}</span> },
      { id: 'reason', header: 'Reason', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 max-w-[220px]">{row.original.reason}</span> },
      { id: 'remarks', header: 'Remarks', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 max-w-[220px]">{row.original.remarks ?? '—'}</span> },
      { id: 'submitted', header: 'Submission Date', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.submittedAt, 'dd-MM-yyyy HH:mm')}</span> },
      { id: 'pendingWith', header: 'Pending With', enableSorting: false, cell: ({ row }) => pendingWithLabel(row.original) },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <RequestStatusBadge status={row.original.status} /> },
      {
        id: 'actions',
        header: 'Action',
        enableSorting: false,
        cell: ({ row }) => (
          <DecisionActions
            row={row.original}
            what={`comp off of ${row.original.employee.name} for ${keyLabel(row.original.workedDate)}`}
            busy={decide.isPending}
            onApprove={(r) => void approve(r, `${r.employee.name} is credited ${daysLabel(r.days)} of ${r.leaveType.name}.`)}
            onReject={setRejecting}
            onCancel={setCancelling}
          />
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [decide.isPending],
  );

  return (
    <>
      <Toolbar title="Comp Off Credit Request" count={q.data?.total}>
        <StatusTabs value={status} onChange={(v) => ls.setFilters({ status: v === 'pending' ? [] : [v] })} />
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search employees" className="w-full sm:w-56" />
        <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        <IconButton label="Refresh requests" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="leaves:create">
          <Button leftIcon={<Plus />} onClick={() => setCreating(true)}>
            Request
          </Button>
        </Can>
      </Toolbar>
      <DataTable
        caption="Comp off credit requests"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        emptyTitle={status === 'pending' ? 'No pending comp off requests' : 'No comp off requests'}
        emptyDescription={can('leaves:create') ? 'Worked on a weekly off or holiday? Use Request to claim a comp off credit.' : undefined}
      />
      <RequestModal open={creating} onClose={() => setCreating(false)} />
      <RejectModal request={rejecting} describe={describe} decide={decide} onClose={() => setRejecting(null)} />
      <CancelRequestDialog request={cancelling} describe={(r) => `The comp off request for ${keyLabel(r.workedDate)}`} cancel={cancel} onClose={() => setCancelling(null)} />
    </>
  );
}
