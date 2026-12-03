import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Check, Plus, RefreshCw, Undo2, X } from 'lucide-react';
import { REG_SESSION_LABELS, REG_SESSIONS, regularisationInputSchema, type RegularisationDTO } from '@fieldops/shared';
import {
  Badge,
  Button,
  Combobox,
  ConfirmDialog,
  DataTable,
  DatePicker,
  IconButton,
  Modal,
  SearchInput,
  SegmentedControl,
  Select,
  TextareaField,
  TextField,
  Tooltip,
  useToast,
  type BadgeTone,
  type ColumnDef,
} from '@/components/ui';
import { addDaysKey, dateToKey, EmployeeCell, keyLabel, keyToDate, TeamFilter, Toolbar, useCompanyToday } from '@/components/attendance';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { applyApiErrors } from '@/lib/forms';
import { formatDate } from '@/lib/format';
import { ApiError } from '@/services/api';
import { useAttendanceEmployees, useCancelRegularisation, useCreateRegularisation, useDecideRegularisation, useRegularisations } from '@/services/attendance';

type Status = RegularisationDTO['status'] | 'all';
const STATUS_TONE: Record<RegularisationDTO['status'], BadgeTone> = { pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'neutral' };
const STATUS_LABEL: Record<RegularisationDTO['status'], string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
/** Matches REGULARISATION_WINDOW_DAYS on the server. */
const WINDOW_DAYS = 60;

type RegIn = z.input<typeof regularisationInputSchema>;
type RegOut = z.output<typeof regularisationInputSchema>;

function RequestModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const { scope } = usePermissions();
  const today = useCompanyToday();
  const pickEmployee = scope === 'all';
  const employees = useAttendanceEmployees('', open);
  const self = employees.data?.find((e) => e.self);
  const create = useCreateRegularisation();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<RegIn, unknown, RegOut>({ resolver: zodResolver(regularisationInputSchema) });
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset({ employeeId: undefined, date: addDaysKey(today, -1), session: 'full', inTime: '09:00', outTime: '18:00', reason: '' });
  }, [open, reset, today]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    if (pickEmployee && !v.employeeId) {
      setError('employeeId', { message: 'Choose an employee' });
      return;
    }
    try {
      const r = await create.mutateAsync(pickEmployee ? v : { ...v, employeeId: undefined });
      toast.success('Request submitted', `${r.employee.name} · ${keyLabel(r.date)}`);
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['employeeId', 'date', 'session', 'inTime', 'outTime', 'reason']));
    }
  });

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Request Regularisation"
      description="Correct a day with a missed or wrong punch. The reporting manager approves it."
      dismissible={!formState.isSubmitting}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="reg-form" loading={formState.isSubmitting} disabled={employees.isPending}>
            Submit
          </Button>
        </>
      }
    >
      <form id="reg-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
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
            name="date"
            render={({ field }) => (
              <DatePicker
                label="Date"
                required
                value={field.value ? keyToDate(field.value) : undefined}
                onChange={(d) => field.onChange(d ? dateToKey(d) : '')}
                minDate={keyToDate(addDaysKey(today, -WINDOW_DAYS))}
                maxDate={keyToDate(today)}
                error={formState.errors.date?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="session"
            render={({ field }) => (
              <Select label="Session" value={field.value} onValueChange={field.onChange} options={REG_SESSIONS.map((s) => ({ value: s, label: REG_SESSION_LABELS[s] }))} error={formState.errors.session?.message} />
            )}
          />
          <TextField label="In time" type="time" required error={formState.errors.inTime?.message} {...register('inTime')} />
          <TextField label="Out time" type="time" required error={formState.errors.outTime?.message} {...register('outTime')} />
        </div>
        <TextareaField label="Reason" required rows={3} maxLength={255} showCount error={formState.errors.reason?.message} {...register('reason')} />
      </form>
    </Modal>
  );
}

function RejectModal({ request, onClose }: { request: RegularisationDTO | null; onClose: () => void }) {
  const toast = useToast();
  const decide = useDecideRegularisation();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setReason('');
    setError(null);
  }, [request]);
  const submit = async () => {
    if (reason.trim().length < 3) {
      setError('Give a reason for rejecting (at least 3 characters)');
      return;
    }
    try {
      await decide.mutateAsync({ id: request!.id, decision: { decision: 'reject', rejectReason: reason.trim() } });
      toast.success('Request rejected');
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };
  return (
    <Modal
      open={!!request}
      onOpenChange={(o) => !o && onClose()}
      title="Reject request?"
      description={request ? `${request.employee.name} · ${keyLabel(request.date)}` : undefined}
      dismissible={!decide.isPending}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void submit()} loading={decide.isPending}>
            Reject
          </Button>
        </>
      }
    >
      <TextareaField label="Reject reason" required rows={3} maxLength={255} showCount value={reason} onChange={(e) => setReason(e.target.value)} error={error ?? undefined} autoFocus />
    </Modal>
  );
}

export default function RegularisationPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const ls = useListState({ filterKeys: ['teamId', 'status'] as const });
  const status = (ls.filters.status[0] as Status | undefined) ?? 'pending';
  const q = useRegularisations({ page: ls.page, pageSize: ls.pageSize, search: ls.search, teamId: ls.filters.teamId, status });
  const decide = useDecideRegularisation();
  const cancel = useCancelRegularisation();
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState<RegularisationDTO | null>(null);
  const [cancelling, setCancelling] = useState<RegularisationDTO | null>(null);

  const approve = async (r: RegularisationDTO) => {
    try {
      await decide.mutateAsync({ id: r.id, decision: { decision: 'approve' } });
      toast.success('Request approved', `${r.employee.name}’s attendance for ${keyLabel(r.date)} is updated.`);
    } catch (e) {
      toast.error('Could not approve', e instanceof ApiError ? e.message : undefined);
    }
  };

  const columns = useMemo<ColumnDef<RegularisationDTO>[]>(
    () => [
      { id: 'employee', header: 'Employee Name', enableSorting: false, minSize: 200, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      { id: 'date', header: 'Date', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{keyLabel(row.original.date)}</span> },
      { id: 'session', header: 'Session', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{REG_SESSION_LABELS[row.original.session]}</span> },
      { id: 'from', header: 'From', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.inTime}</span> },
      { id: 'to', header: 'To', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.outTime}</span> },
      { id: 'team', header: 'Team', enableSorting: false, cell: ({ row }) => row.original.team ?? '—' },
      { id: 'reason', header: 'Reason', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 max-w-[220px]">{row.original.reason}</span> },
      { id: 'rejectReason', header: 'Reject Reason', enableSorting: false, cell: ({ row }) => row.original.rejectReason ?? '—' },
      { id: 'submitted', header: 'Submission Date', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.submittedAt, 'dd-MM-yyyy HH:mm')}</span> },
      { id: 'pendingWith', header: 'Pending With', enableSorting: false, cell: ({ row }) => row.original.pendingWith ?? (row.original.decidedBy ? `Decided by ${row.original.decidedBy}` : '—') },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <Badge tone={STATUS_TONE[row.original.status]} dot>{STATUS_LABEL[row.original.status]}</Badge> },
      {
        id: 'actions',
        header: 'Action',
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          const mine = r.canCancel;
          if (!r.canDecide && !mine) return null;
          return (
            <div className="flex items-center gap-1">
              {r.canDecide && (
                <>
                  <Tooltip content="Approve">
                    <IconButton label={`Approve request from ${r.employee.name} for ${keyLabel(r.date)}`} icon={<Check className="text-success-ink" />} size="sm" onClick={() => void approve(r)} disabled={decide.isPending} />
                  </Tooltip>
                  <Tooltip content="Reject">
                    <IconButton label={`Reject request from ${r.employee.name} for ${keyLabel(r.date)}`} icon={<X className="text-danger-ink" />} size="sm" onClick={() => setRejecting(r)} />
                  </Tooltip>
                </>
              )}
              {mine && (
                <Tooltip content="Cancel request">
                  <IconButton label={`Cancel request for ${keyLabel(r.date)}`} icon={<Undo2 />} size="sm" onClick={() => setCancelling(r)} />
                </Tooltip>
              )}
            </div>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [decide.isPending],
  );

  return (
    <>
      <Toolbar title="Regularisation Request" count={q.data?.total}>
        <SegmentedControl<Status>
          ariaLabel="Request status"
          size="sm"
          value={status}
          onChange={(v) => ls.setFilters({ status: v === 'pending' ? [] : [v] })}
          options={[
            { value: 'pending', label: 'Pending' },
            { value: 'approved', label: 'Approved' },
            { value: 'rejected', label: 'Rejected' },
            { value: 'cancelled', label: 'Cancelled' },
            { value: 'all', label: 'All' },
          ]}
        />
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search employees" className="w-full sm:w-56" />
        <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        <IconButton label="Refresh requests" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="attendance:create">
          <Button leftIcon={<Plus />} onClick={() => setCreating(true)}>
            Request
          </Button>
        </Can>
      </Toolbar>
      <DataTable
        caption="Regularisation requests"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        emptyTitle={status === 'pending' ? 'No pending requests' : 'No requests'}
        emptyDescription={can('attendance:create') ? 'Use Request to correct a day with a missed or wrong punch.' : undefined}
      />
      <RequestModal open={creating} onClose={() => setCreating(false)} />
      <RejectModal request={rejecting} onClose={() => setRejecting(null)} />
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title="Cancel this request?"
        message={cancelling ? `Your request for ${keyLabel(cancelling.date)} will be withdrawn.` : ''}
        confirmLabel="Cancel request"
        cancelLabel="Keep"
        tone="warning"
        onConfirm={async () => {
          try {
            await cancel.mutateAsync(cancelling!.id);
            toast.success('Request cancelled');
          } catch (e) {
            toast.error('Could not cancel', e instanceof ApiError ? e.message : undefined);
          }
        }}
      />
    </>
  );
}
