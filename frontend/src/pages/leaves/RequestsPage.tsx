import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Plus, RefreshCw } from 'lucide-react';
import { LEAVE_SESSION_LABELS, LEAVE_SESSIONS, leaveRequestInputSchema, MAX_LEAVE_SPAN_DAYS, type LeaveRequestDTO } from '@fieldops/shared';
import { Button, Combobox, DataTable, DatePicker, IconButton, Modal, SearchInput, Select, TextareaField, type ColumnDef, useToast } from '@/components/ui';
import { addDaysKey, dateToKey, EmployeeCell, keyLabel, keyToDate, TeamFilter, Toolbar, useCompanyToday } from '@/components/attendance';
import { CancelRequestDialog, dateSpanLabel, DecisionActions, daysLabel, pendingWithLabel, RejectModal, RequestStatusBadge, StatusTabs, useApprove, type StatusFilter } from '@/components/leaves';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { applyApiErrors } from '@/lib/forms';
import { formatDate } from '@/lib/format';
import { FileList, FileUploadField } from '@/components/files';
import type { StoredFileDTO } from '@fieldops/shared';
import { useApplyLeave, useCancelLeave, useDecideLeave, useLeaveEmployees, useLeaveOptions, useLeavePreview, useLeaveRequests } from '@/services/leaves';

type In = z.input<typeof leaveRequestInputSchema>;
type Out = z.output<typeof leaveRequestInputSchema>;

const describe = (r: LeaveRequestDTO) => `${r.employee.name} · ${r.leaveType.name} · ${dateSpanLabel(r.fromDate, r.toDate)}`;

function ApplyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const { scope } = usePermissions();
  const today = useCompanyToday();
  const pickEmployee = scope === 'all';
  const employees = useLeaveEmployees(open && pickEmployee);
  const apply = useApplyLeave();
  const [formError, setFormError] = useState<string | null>(null);
  const [files, setFiles] = useState<StoredFileDTO[]>([]);
  const { register, control, handleSubmit, reset, setError, setValue, formState } = useForm<In, unknown, Out>({ resolver: zodResolver(leaveRequestInputSchema) });
  const [employeeId, leaveTypeId, fromDate, toDate, session] = useWatch({ control, name: ['employeeId', 'leaveTypeId', 'fromDate', 'toDate', 'session'] });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setFiles([]);
    const start = addDaysKey(today, 1);
    reset({ employeeId: undefined, leaveTypeId: undefined, fromDate: start, toDate: start, session: 'full', reason: '' });
  }, [open, reset, today]);

  const options = useLeaveOptions(pickEmployee ? employeeId : undefined, open && (!pickEmployee || !!employeeId));
  const types = options.data?.types ?? [];
  const type = types.find((t) => t.leaveType.id === leaveTypeId);
  const singleDay = !!fromDate && fromDate === toDate;
  const halfAllowed = singleDay && (type?.allowHalfDay ?? true);
  // Keep the session valid as dates / type change.
  useEffect(() => {
    if (!halfAllowed && session && session !== 'full') setValue('session', 'full');
  }, [halfAllowed, session, setValue]);
  // A different employee has different types.
  useEffect(() => {
    if (leaveTypeId && options.data && !types.some((t) => t.leaveType.id === leaveTypeId)) setValue('leaveTypeId', undefined as never);
  }, [options.data, types, leaveTypeId, setValue]);

  const datesOk = !!fromDate && !!toDate && fromDate <= toDate;
  const preview = useLeavePreview({ employeeId: pickEmployee ? employeeId : undefined, fromDate: fromDate ?? '', toDate: toDate ?? '', session: session ?? 'full' }, open && datesOk && (!pickEmployee || !!employeeId));
  const charged = preview.data?.days;
  const short = type && charged !== undefined && charged > type.available;

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    if (pickEmployee && !v.employeeId) {
      setError('employeeId', { message: 'Choose an employee' });
      return;
    }
    try {
      const input = { ...v, attachmentIds: files.map((f) => f.id) };
      const r = await apply.mutateAsync(pickEmployee ? input : { ...input, employeeId: undefined });
      toast.success('Leave applied', `${r.employee.name} · ${daysLabel(r.days)} of ${r.leaveType.name}`);
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['employeeId', 'leaveTypeId', 'fromDate', 'toDate', 'session', 'reason', 'attachmentIds']));
    }
  });

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Apply Leave"
      description="Weekly offs and holidays inside the dates are not charged."
      dismissible={!formState.isSubmitting}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="leave-form" loading={formState.isSubmitting} disabled={!options.data}>
            Apply
          </Button>
        </>
      }
    >
      <form id="leave-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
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
            <span className="font-medium">{options.data ? `${options.data.employee.name} (${options.data.employee.code})` : options.isPending ? 'Loading…' : '—'}</span>
          </p>
        )}
        {options.error && (
          <p role="alert" className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning-ink">
            {options.error.message}
          </p>
        )}
        <Controller
          control={control}
          name="leaveTypeId"
          render={({ field }) => (
            <Select
              label="Leave type"
              required
              value={field.value || undefined}
              onValueChange={field.onChange}
              placeholder={!options.data ? (pickEmployee && !employeeId ? 'Choose an employee first' : 'Loading…') : 'Select leave type'}
              disabled={!options.data}
              options={types.map((t) => ({ value: t.leaveType.id, label: `${t.leaveType.name} · ${t.available} available` }))}
              error={formState.errors.leaveTypeId?.message}
            />
          )}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Controller
            control={control}
            name="fromDate"
            render={({ field }) => (
              <DatePicker
                label="From"
                required
                value={field.value ? keyToDate(field.value) : undefined}
                onChange={(d) => {
                  const k = d ? dateToKey(d) : '';
                  field.onChange(k);
                  if (k && (!toDate || toDate < k)) setValue('toDate', k);
                }}
                error={formState.errors.fromDate?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="toDate"
            render={({ field }) => (
              <DatePicker
                label="To"
                required
                value={field.value ? keyToDate(field.value) : undefined}
                onChange={(d) => field.onChange(d ? dateToKey(d) : '')}
                minDate={fromDate ? keyToDate(fromDate) : undefined}
                maxDate={fromDate ? keyToDate(addDaysKey(fromDate, MAX_LEAVE_SPAN_DAYS - 1)) : undefined}
                error={formState.errors.toDate?.message}
              />
            )}
          />
        </div>
        <Controller
          control={control}
          name="session"
          render={({ field }) => (
            <Select
              label="Session"
              value={field.value}
              onValueChange={field.onChange}
              disabled={!halfAllowed}
              hint={!singleDay ? 'Half days are for a single date.' : type && !type.allowHalfDay ? `${type.leaveType.name} cannot be taken as a half day.` : undefined}
              options={LEAVE_SESSIONS.map((s) => ({ value: s, label: LEAVE_SESSION_LABELS[s] }))}
              error={formState.errors.session?.message}
            />
          )}
        />
        {datesOk && (!pickEmployee || employeeId) && (
          <p className={`rounded-md px-3 py-2 text-sm ${short ? 'bg-danger-soft text-danger-ink' : 'bg-canvas text-ink'}`} aria-live="polite">
            {preview.error
              ? preview.error.message
              : charged === undefined
                ? 'Working out the days…'
                : charged === 0
                  ? 'No working days in these dates: nothing to apply for.'
                  : `${daysLabel(charged)} will be charged${type ? `, ${type.available} available` : ''}.`}
          </p>
        )}
        <TextareaField label="Reason" required rows={3} maxLength={255} showCount error={formState.errors.reason?.message} {...register('reason')} />
        <FileUploadField label="Supporting documents" purpose="leave_attachment" value={files} onChange={setFiles} error={formState.errors.attachmentIds?.message} />
      </form>
    </Modal>
  );
}

export default function LeaveRequestsPage() {
  const { can } = usePermissions();
  const ls = useListState({ filterKeys: ['teamId', 'status'] as const });
  const status = (ls.filters.status[0] as StatusFilter | undefined) ?? 'pending';
  const q = useLeaveRequests({ page: ls.page, pageSize: ls.pageSize, search: ls.search, teamId: ls.filters.teamId, status });
  const decide = useDecideLeave();
  const cancel = useCancelLeave();
  const approve = useApprove(decide);
  const [applying, setApplying] = useState(false);
  const [rejecting, setRejecting] = useState<LeaveRequestDTO | null>(null);
  const [cancelling, setCancelling] = useState<LeaveRequestDTO | null>(null);

  const columns = useMemo<ColumnDef<LeaveRequestDTO>[]>(
    () => [
      { id: 'employee', header: 'Employee Name', enableSorting: false, minSize: 200, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      { id: 'team', header: 'Team Name', enableSorting: false, cell: ({ row }) => row.original.team ?? '—' },
      {
        id: 'duration',
        header: 'Duration',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="whitespace-nowrap">
            <p>{dateSpanLabel(row.original.fromDate, row.original.toDate)}</p>
            <p className="text-xs text-ink-muted">{daysLabel(row.original.days)}</p>
          </div>
        ),
      },
      { id: 'session', header: 'Session', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{LEAVE_SESSION_LABELS[row.original.session]}</span> },
      { id: 'type', header: 'Leave Type', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{row.original.leaveType.name}</span> },
      {
        id: 'reason',
        header: 'Reason',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex max-w-[260px] flex-col gap-1">
            <span className="line-clamp-2">{row.original.reason}</span>
            <FileList files={row.original.attachments} />
          </div>
        ),
      },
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
            what={`leave of ${row.original.employee.name} from ${keyLabel(row.original.fromDate)}`}
            busy={decide.isPending}
            onApprove={(r) => void approve(r, `${r.employee.name} · ${r.leaveType.name} · ${dateSpanLabel(r.fromDate, r.toDate)}`)}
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
      <Toolbar title="Leave Requests" count={q.data?.total}>
        <StatusTabs value={status} onChange={(v) => ls.setFilters({ status: v === 'pending' ? [] : [v] })} />
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search employees" className="w-full sm:w-56" />
        <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        <IconButton label="Refresh requests" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="leaves:create">
          <Button leftIcon={<Plus />} onClick={() => setApplying(true)}>
            Apply Leave
          </Button>
        </Can>
      </Toolbar>
      <DataTable
        caption="Leave requests"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        emptyTitle={status === 'pending' ? 'No pending leave requests' : 'No leave requests'}
        emptyDescription={can('leaves:create') ? 'Use Apply Leave to request time off.' : undefined}
      />
      <ApplyModal open={applying} onClose={() => setApplying(false)} />
      <RejectModal request={rejecting} describe={describe} decide={decide} onClose={() => setRejecting(null)} />
      <CancelRequestDialog request={cancelling} describe={(r) => `The ${r.leaveType.name} request for ${dateSpanLabel(r.fromDate, r.toDate)}`} cancel={cancel} onClose={() => setCancelling(null)} />
    </>
  );
}
