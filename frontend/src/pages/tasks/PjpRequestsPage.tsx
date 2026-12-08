import { useEffect, useMemo, useState } from 'react';
import { Ban, Check, Plus, RefreshCw, X } from 'lucide-react';
import { MAX_PJP_DAYS, PJP_DAY_START, PJP_STATUS_LABELS, PJP_STATUSES, PJP_VISIT_MINUTES, type PjpDTO, type PjpStatus } from '@fieldops/shared';
import { Badge, Button, Combobox, ConfirmDialog, DataTable, DatePicker, Drawer, IconButton, Modal, SearchInput, Select, TextareaField, useToast, type BadgeTone, type ColumnDef } from '@/components/ui';
import { addDaysKey, dateToKey, dayLabel, daysBetween, EmployeeCell, keyLabel, keyToDate, rangeKeys, TeamFilter, Toolbar, useCompanyToday } from '@/components/attendance';
import { Can } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { useOpenParam } from '@/hooks/useOpenParam';
import { ApiError } from '@/services/api';
import { useCancelPjp, useCreatePjp, useDecidePjp, usePjpOptions, usePjps } from '@/services/journeys';
import { useTaskEmployees } from '@/services/tasks';

type StatusFilter = PjpStatus | 'all';
const TONE: Record<PjpStatus, BadgeTone> = { pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'neutral' };
const PjpBadge = ({ status }: { status: PjpStatus }) => <Badge tone={TONE[status]}>{PJP_STATUS_LABELS[status]}</Badge>;
const stamp = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const NO_VISIT = '__none__';

/** Tasks → PJP Requests: an employee's journey plan (a route per day) for approval. */
export default function PjpRequestsPage() {
  const ls = useListState({ filterKeys: ['teamId', 'status'] as const });
  const status: StatusFilter = (PJP_STATUSES as readonly string[]).includes(ls.filters.status[0] ?? '') ? (ls.filters.status[0] as PjpStatus) : 'all';
  const q = usePjps({ page: ls.page, pageSize: ls.pageSize, search: ls.search, teamId: ls.filters.teamId, status });
  const [openId, setOpenId] = useOpenParam();
  const [creating, setCreating] = useState(false);
  const open = q.data?.data.find((p) => p.id === openId) ?? null;

  const columns = useMemo<ColumnDef<PjpDTO>[]>(
    () => [
      { id: 'employee', header: 'Employee Name', enableSorting: false, minSize: 190, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} sub={row.original.team} /> },
      {
        id: 'period',
        header: 'Plan Period',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {keyLabel(row.original.fromDate)} – {keyLabel(row.original.toDate)}
          </span>
        ),
      },
      { id: 'days', header: 'Planned Days', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.entries.length}</span> },
      {
        id: 'routes',
        header: 'Routes',
        enableSorting: false,
        cell: ({ row }) => <span className="line-clamp-2 max-w-[240px]">{[...new Set(row.original.entries.map((e) => e.route.name))].join(', ')}</span>,
      },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <PjpBadge status={row.original.status} /> },
      { id: 'tasks', header: 'Visit Tasks', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.status === 'approved' ? row.original.taskCount : '—'}</span> },
      { id: 'submittedBy', header: 'Submitted By', enableSorting: false, cell: ({ row }) => row.original.submittedBy ?? '—' },
      { id: 'createdAt', header: 'Submitted At', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{stamp(row.original.createdAt)}</span> },
      { id: 'decidedBy', header: 'Decided By', enableSorting: false, cell: ({ row }) => row.original.decidedBy ?? '—' },
    ],
    [],
  );

  const filtered = !!ls.search || status !== 'all' || ls.filters.teamId.length > 0;
  return (
    <>
      <Toolbar title="PJP Requests" count={q.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search PJP requests by employee" className="w-full sm:w-56" />
        <Select<StatusFilter>
          ariaLabel="Request status"
          value={status}
          onValueChange={(v) => ls.setFilters({ status: v === 'all' ? [] : [v] })}
          options={[{ value: 'all', label: 'All statuses' }, ...PJP_STATUSES.map((s) => ({ value: s, label: PJP_STATUS_LABELS[s] }))]}
          className="w-36"
        />
        <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        <IconButton label="Refresh PJP requests" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="tasks:create">
          <Button leftIcon={<Plus />} onClick={() => setCreating(true)}>
            New PJP
          </Button>
        </Can>
      </Toolbar>
      <DataTable
        caption="PJP requests"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        onRowClick={(r) => setOpenId(r.id)}
        columnToggle
        emptyTitle={filtered ? 'No requests match' : 'No PJP requests yet'}
        emptyDescription={filtered ? 'Try another search or clear the filters.' : 'A PJP request plans a route per day for an employee. Approving it creates the visit tasks.'}
        emptyAction={
          filtered ? (
            <Button variant="outline" size="sm" onClick={ls.clearAll}>
              Clear search and filters
            </Button>
          ) : undefined
        }
      />
      <PjpDrawer pjp={open} onClose={() => setOpenId(null)} />
      <PjpFormModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function PjpDrawer({ pjp, onClose }: { pjp: PjpDTO | null; onClose: () => void }) {
  const toast = useToast();
  const decide = useDecidePjp();
  const cancel = useCancelPjp();
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const [remarks, setRemarks] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);

  const runDecision = async () => {
    if (!pjp || !deciding) return;
    try {
      const r = await decide.mutateAsync({ id: pjp.id, input: { decision: deciding, remarks } });
      toast.success(deciding === 'approve' ? 'Plan approved' : 'Plan rejected', deciding === 'approve' ? `${r.tasksCreated} visit task${r.tasksCreated === 1 ? '' : 's'} created` : undefined);
      setDeciding(null);
      setRemarks('');
    } catch (e) {
      toast.error('Couldn’t save the decision', e instanceof ApiError ? e.message : undefined);
    }
  };
  const runCancel = async () => {
    if (!pjp) return;
    try {
      await cancel.mutateAsync(pjp.id);
      toast.success('Request cancelled');
    } catch (e) {
      toast.error('Couldn’t cancel', e instanceof ApiError ? e.message : undefined);
    }
  };

  return (
    <>
      <Drawer
        open={!!pjp}
        onOpenChange={(o) => !o && onClose()}
        title={pjp ? `PJP · ${pjp.employee.name}` : 'PJP request'}
        description={pjp ? `${keyLabel(pjp.fromDate)} – ${keyLabel(pjp.toDate)}` : undefined}
        width={520}
        footer={
          pjp && (pjp.canDecide || pjp.canCancel) ? (
            <>
              {pjp.canCancel && (
                <Button variant="outline" leftIcon={<Ban />} onClick={() => setConfirmCancel(true)}>
                  Cancel request
                </Button>
              )}
              {pjp.canDecide && (
                <>
                  <Button variant="outline" leftIcon={<X />} onClick={() => setDeciding('reject')}>
                    Reject
                  </Button>
                  <Button leftIcon={<Check />} onClick={() => setDeciding('approve')}>
                    Approve
                  </Button>
                </>
              )}
            </>
          ) : undefined
        }
      >
        {pjp && (
          <div className="flex flex-col gap-4 px-5 py-4 text-sm">
            <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-2">
              <dt className="text-ink-muted">Status</dt>
              <dd>
                <PjpBadge status={pjp.status} />
              </dd>
              <dt className="text-ink-muted">Submitted by</dt>
              <dd>
                {pjp.submittedBy ?? '—'} · {stamp(pjp.createdAt)}
              </dd>
              {pjp.notes && (
                <>
                  <dt className="text-ink-muted">Notes</dt>
                  <dd className="whitespace-pre-wrap">{pjp.notes}</dd>
                </>
              )}
              {pjp.decidedAt && (
                <>
                  <dt className="text-ink-muted">{pjp.status === 'cancelled' ? 'Cancelled by' : 'Decided by'}</dt>
                  <dd>
                    {pjp.decidedBy ?? '—'} · {stamp(pjp.decidedAt)}
                  </dd>
                </>
              )}
              {pjp.decisionRemarks && (
                <>
                  <dt className="text-ink-muted">Remarks</dt>
                  <dd className="whitespace-pre-wrap">{pjp.decisionRemarks}</dd>
                </>
              )}
              {pjp.status === 'approved' && (
                <>
                  <dt className="text-ink-muted">Visit tasks</dt>
                  <dd className="tabular-nums">{pjp.taskCount}</dd>
                </>
              )}
            </dl>
            <section aria-label="Planned days">
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-muted">Planned days</h3>
              <ul className="divide-y divide-line-subtle rounded-md border border-line">
                {pjp.entries.map((e) => {
                  const d = dayLabel(e.date);
                  return (
                    <li key={e.date} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="tabular-nums">
                        {d.dow}, {d.date}
                      </span>
                      <span className="text-right">
                        {e.route.name} <span className="text-ink-muted">· {e.stopCount} stops</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
            {pjp.status === 'pending' && (
              <p className="text-xs text-ink-muted">
                Approving creates a visit task per stop for each planned day from today on, starting at {PJP_DAY_START} with {PJP_VISIT_MINUTES}-minute slots in route order.
              </p>
            )}
          </div>
        )}
      </Drawer>
      <Modal
        open={!!deciding}
        onOpenChange={(o) => !o && !decide.isPending && setDeciding(null)}
        title={deciding === 'approve' ? 'Approve this plan?' : 'Reject this plan?'}
        footer={
          <>
            <Button variant="outline" onClick={() => setDeciding(null)} disabled={decide.isPending}>
              Cancel
            </Button>
            <Button variant={deciding === 'reject' ? 'danger' : 'primary'} onClick={() => void runDecision()} loading={decide.isPending}>
              {deciding === 'approve' ? 'Approve' : 'Reject'}
            </Button>
          </>
        }
      >
        <TextareaField label="Remarks" maxLength={500} rows={3} value={remarks} onChange={(e) => setRemarks(e.target.value)} hint="Optional. Shown on the request." />
      </Modal>
      {confirmCancel && pjp && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setConfirmCancel(false)}
          title="Cancel this request?"
          message="The plan won’t be reviewed and no tasks will be created."
          confirmLabel="Cancel request"
          tone="danger"
          onConfirm={runCancel}
        />
      )}
    </>
  );
}

function PjpFormModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const today = useCompanyToday();
  const employees = useTaskEmployees(open);
  const options = usePjpOptions(open);
  const create = useCreatePjp();
  const [employeeId, setEmployeeId] = useState<string | undefined>();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDaysKey(today, 6));
  const [plan, setPlan] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEmployeeId(undefined);
    setFrom(today);
    setTo(addDaysKey(today, 6));
    setPlan({});
    setNotes('');
    setErrors({});
    setFormError(null);
  }, [open, today]);

  const span = from && to && to >= from ? daysBetween(from, to) + 1 : 0;
  const days = span > 0 && span <= MAX_PJP_DAYS ? rangeKeys(from, to) : [];
  const routes = options.data?.routes ?? [];
  const routeOptions = [{ value: NO_VISIT, label: 'No visits' }, ...routes.map((r) => ({ value: r.id, label: `${r.name} (${r.stopCount} stops)` }))];

  const submit = async () => {
    const errs: Record<string, string> = {};
    if (!employeeId) errs.employeeId = 'Choose an employee';
    if (!span) errs.toDate = 'End date must be on or after the start date';
    else if (span > MAX_PJP_DAYS) errs.toDate = `Plan at most ${MAX_PJP_DAYS} days`;
    const entries = days.filter((d) => plan[d] && plan[d] !== NO_VISIT).map((d) => ({ date: d, routeId: plan[d]! }));
    if (!errs.toDate && !entries.length) errs.entries = 'Plan a route for at least one day';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setFormError(null);
    try {
      await create.mutateAsync({ employeeId: employeeId!, fromDate: from, toDate: to, notes, entries });
      toast.success('PJP request submitted');
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !create.isPending && onClose()}
      title="New PJP Request"
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={create.isPending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={create.isPending}>
            Submit for approval
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {formError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <Combobox
          label="Employee"
          required
          value={employeeId}
          onChange={setEmployeeId}
          error={errors.employeeId}
          placeholder={employees.isPending ? 'Loading…' : 'Select employee'}
          options={(employees.data ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})`, keywords: e.code }))}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <DatePicker label="From" required value={keyToDate(from)} onChange={(d) => d && setFrom(dateToKey(d))} error={errors.fromDate} />
          <DatePicker label="To" required value={keyToDate(to)} onChange={(d) => d && setTo(dateToKey(d))} error={errors.toDate} />
        </div>
        {routes.length === 0 && !options.isPending ? (
          <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning-ink">There are no active routes. Add routes under Tasks → Routes first.</p>
        ) : (
          days.length > 0 && (
            <section aria-label="Route per day" className="flex flex-col gap-1">
              <h3 className="text-sm font-medium">Route per day</h3>
              <ul className="max-h-80 divide-y divide-line-subtle overflow-y-auto rounded-md border border-line">
                {days.map((d) => {
                  const l = dayLabel(d);
                  return (
                    <li key={d} className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
                      <span className="w-24 shrink-0 tabular-nums">
                        {l.dow}, {l.date}
                      </span>
                      <Select ariaLabel={`Route on ${keyLabel(d)}`} value={plan[d] ?? NO_VISIT} onValueChange={(v) => setPlan({ ...plan, [d]: v })} options={routeOptions} className="w-64" />
                    </li>
                  );
                })}
              </ul>
              {errors.entries && (
                <p role="alert" className="text-xs text-danger-ink">
                  {errors.entries}
                </p>
              )}
            </section>
          )
        )}
        <TextareaField label="Notes" maxLength={500} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} error={errors.notes} />
      </div>
    </Modal>
  );
}
