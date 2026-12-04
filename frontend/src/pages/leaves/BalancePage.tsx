import { useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { LEAVE_TRANSACTION_LABELS, leaveAdjustmentSchema, type LeaveBalanceItem, type LeaveBalanceRow } from '@fieldops/shared';
import { Badge, Button, Combobox, DataTable, Drawer, EmptyState, ErrorState, IconButton, Modal, SearchInput, Select, SkeletonText, TextareaField, TextField, Tooltip, useToast, type ColumnDef } from '@/components/ui';
import { EmployeeCell, keyLabel, TeamFilter, Toolbar } from '@/components/attendance';
import { daysLabel } from '@/components/leaves';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { ApiError } from '@/services/api';
import { downloadBalancesCsv, useAdjustBalance, useLeaveBalances, useLeaveEmployees, useLeaveOptions, useLeaveTransactions } from '@/services/leaves';

/** One table row: an employee's balance for one leave type (or an employee without a policy). */
interface Line {
  id: string;
  row: LeaveBalanceRow;
  item: LeaveBalanceItem | null;
}
type Target = { employee: { id: string; name: string }; leaveType?: { id: string; name: string } };

const num = (n: number) => <span className="tabular-nums">{n}</span>;

function AdjustModal({ target, onClose }: { target: Target | 'pick' | null; onClose: () => void }) {
  const toast = useToast();
  const open = target !== null;
  const fixed = target && target !== 'pick' ? target : null;
  const employees = useLeaveEmployees(open && !fixed);
  const [employeeId, setEmployeeId] = useState<string | undefined>();
  const [leaveTypeId, setLeaveTypeId] = useState<string | undefined>();
  const [direction, setDirection] = useState<'add' | 'deduct'>('add');
  const [days, setDays] = useState('1');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const adjust = useAdjustBalance();

  useEffect(() => {
    if (!open) return;
    setEmployeeId(fixed?.employee.id);
    setLeaveTypeId(fixed?.leaveType?.id);
    setDirection('add');
    setDays('1');
    setReason('');
    setErrors({});
    setFormError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const options = useLeaveOptions(employeeId, open && !!employeeId);
  const type = options.data?.types.find((t) => t.leaveType.id === leaveTypeId);

  const submit = async () => {
    setFormError(null);
    const parsed = leaveAdjustmentSchema.safeParse({ employeeId, leaveTypeId, days: (direction === 'deduct' ? -1 : 1) * Number(days), reason });
    if (!parsed.success) {
      const e: Record<string, string> = {};
      for (const i of parsed.error.issues) e[String(i.path[0])] ??= i.message;
      if (!employeeId) e.employeeId = 'Choose an employee';
      setErrors(e);
      return;
    }
    setErrors({});
    try {
      const row = await adjust.mutateAsync(parsed.data);
      const item = row.items[0];
      toast.success('Balance adjusted', item ? `${row.employee.name} · ${item.leaveType.name}: ${item.balance} left` : undefined);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Adjust Leave Balance"
      description="Adds or deducts days for the current leave year. Every adjustment is recorded with its reason."
      dismissible={!adjust.isPending}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={adjust.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {formError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        {fixed ? (
          <p className="text-sm">
            <span className="text-ink-muted">Employee: </span>
            <span className="font-medium">{fixed.employee.name}</span>
          </p>
        ) : (
          <Combobox
            label="Employee"
            required
            value={employeeId}
            onChange={(v) => {
              setEmployeeId(v || undefined);
              setLeaveTypeId(undefined);
            }}
            placeholder={employees.isPending ? 'Loading…' : 'Select employee'}
            options={(employees.data ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})`, keywords: e.code }))}
            error={errors.employeeId}
          />
        )}
        {options.error && (
          <p role="alert" className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning-ink">
            {options.error.message}
          </p>
        )}
        <Select
          label="Leave type"
          required
          value={leaveTypeId}
          onValueChange={setLeaveTypeId}
          disabled={!options.data}
          placeholder={!employeeId ? 'Choose an employee first' : options.isPending ? 'Loading…' : 'Select leave type'}
          options={(options.data?.types ?? []).map((t) => ({ value: t.leaveType.id, label: `${t.leaveType.name} · ${t.available} available` }))}
          error={errors.leaveTypeId}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label="Action"
            value={direction}
            onValueChange={(v) => setDirection(v as 'add' | 'deduct')}
            options={[
              { value: 'add', label: 'Add days' },
              { value: 'deduct', label: 'Deduct days' },
            ]}
          />
          <TextField label="Days" type="number" inputMode="decimal" min={0.5} step={0.5} required value={days} onChange={(e) => setDays(e.target.value)} error={errors.days} hint="Whole or half days" />
        </div>
        {type && (
          <p className="rounded-md bg-canvas px-3 py-2 text-sm" aria-live="polite">
            {type.leaveType.name}: {type.available} available
            {Number(days) > 0 && ` → ${type.available + (direction === 'deduct' ? -1 : 1) * Number(days)} after this change`}
          </p>
        )}
        <TextareaField label="Reason" required rows={3} maxLength={255} showCount value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} />
      </form>
    </Modal>
  );
}

function TransactionsDrawer({ line, onClose }: { line: Line | null; onClose: () => void }) {
  const t = useLeaveTransactions(line?.row.employee.id, line?.item?.leaveType.id);
  const item = line?.item;
  return (
    <Drawer
      open={!!line}
      onOpenChange={(o) => !o && onClose()}
      title="Transactions"
      description={line && item ? `${line.row.employee.name} · ${item.leaveType.name}${line.row.cycle ? ` · ${keyLabel(line.row.cycle.start)} – ${keyLabel(line.row.cycle.end)}` : ''}` : undefined}
      width={520}
    >
      <div className="px-5 py-4">
      {item && (
        <dl className="mb-4 grid grid-cols-3 gap-2 text-sm">
          {(
            [
              ['Entitlement', item.entitlement],
              ['Consumed', item.consumed],
              ['Pending', item.pending],
              ['Balance', item.balance],
              ['Available', item.available],
              ['Expired', item.expired],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="rounded-md border border-line px-3 py-2">
              <dt className="text-xs text-ink-muted">{k}</dt>
              <dd className="text-base font-medium tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {t.isPending ? (
        <SkeletonText lines={5} />
      ) : t.error ? (
        <ErrorState onRetry={() => void t.refetch()} description={t.error.message} />
      ) : !t.data?.length ? (
        <EmptyState compact title="No transactions this leave year" />
      ) : (
        <ol className="flex flex-col divide-y divide-line" aria-label="Balance transactions">
          {t.data.map((x, i) => (
            <li key={i} className="flex items-start justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="font-medium">{LEAVE_TRANSACTION_LABELS[x.kind]}</p>
                <p className="text-xs text-ink-muted">
                  {keyLabel(x.date)}
                  {x.by ? ` · by ${x.by}` : ''}
                </p>
                {x.note && <p className="mt-0.5 text-sm text-ink-muted">{x.note}</p>}
              </div>
              <span className={`shrink-0 font-medium tabular-nums ${x.days < 0 ? 'text-danger-ink' : 'text-success-ink'}`}>
                {x.days > 0 ? '+' : '−'}
                {daysLabel(Math.abs(x.days))}
              </span>
            </li>
          ))}
        </ol>
      )}
      </div>
    </Drawer>
  );
}

export default function LeaveBalancePage() {
  const toast = useToast();
  const { can } = usePermissions();
  const ls = useListState({ filterKeys: ['teamId'] as const });
  const q = useLeaveBalances({ page: ls.page, pageSize: ls.pageSize, search: ls.search, teamId: ls.filters.teamId });
  const [adjusting, setAdjusting] = useState<Target | 'pick' | null>(null);
  const [viewing, setViewing] = useState<Line | null>(null);
  const [downloading, setDownloading] = useState(false);
  const canEdit = can('leaves:edit');

  const lines = useMemo<Line[]>(
    () => (q.data?.data ?? []).flatMap((row): Line[] => (row.items.length ? row.items.map((item) => ({ id: `${row.employee.id}|${item.leaveType.id}`, row, item })) : [{ id: row.employee.id, row, item: null }])),
    [q.data],
  );

  const columns = useMemo<ColumnDef<Line>[]>(
    () => [
      { id: 'employee', header: 'Employees', enableSorting: false, minSize: 200, cell: ({ row }) => <EmployeeCell name={row.original.row.employee.name} code={row.original.row.employee.code} /> },
      { id: 'designation', header: 'Designation', enableSorting: false, cell: ({ row }) => row.original.row.employee.designation ?? '—' },
      {
        id: 'policy',
        header: 'Leave Policy',
        enableSorting: false,
        cell: ({ row }) => (row.original.row.policy ? <span className="whitespace-nowrap">{row.original.row.policy.name}</span> : <Badge tone="neutral">No leave policy</Badge>),
      },
      { id: 'type', header: 'Leave Type', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{row.original.item?.leaveType.name ?? '—'}</span> },
      { id: 'granted', header: 'Granted', enableSorting: false, cell: ({ row }) => (row.original.item ? num(row.original.item.granted) : '—') },
      { id: 'carried', header: 'Carried Forward', enableSorting: false, cell: ({ row }) => (row.original.item ? num(row.original.item.carriedForward) : '—') },
      {
        id: 'entitlement',
        header: 'Entitlement',
        enableSorting: false,
        cell: ({ row }) => {
          const i = row.original.item;
          if (!i) return '—';
          const extra = [i.credited ? `${i.credited} comp off` : '', i.adjusted ? `${i.adjusted > 0 ? '+' : ''}${i.adjusted} adjusted` : ''].filter(Boolean).join(', ');
          return (
            <span className="tabular-nums">
              {i.entitlement}
              {extra && <span className="block text-xs text-ink-muted">incl. {extra}</span>}
            </span>
          );
        },
      },
      { id: 'expired', header: 'Expired', enableSorting: false, cell: ({ row }) => (row.original.item ? num(row.original.item.expired) : '—') },
      { id: 'consumed', header: 'Consumed', enableSorting: false, cell: ({ row }) => (row.original.item ? num(row.original.item.consumed) : '—') },
      { id: 'pending', header: 'Pending', enableSorting: false, cell: ({ row }) => (row.original.item ? num(row.original.item.pending) : '—') },
      { id: 'balance', header: 'Balance', enableSorting: false, cell: ({ row }) => (row.original.item ? <span className="font-medium tabular-nums">{row.original.item.balance}</span> : '—') },
      ...(canEdit
        ? [
            {
              id: 'manage',
              header: 'Manage Leaves',
              enableSorting: false,
              cell: ({ row }: { row: { original: Line } }) => {
                const { row: r, item } = row.original;
                if (!item) return null;
                return (
                  <Tooltip content="Adjust balance">
                    <IconButton
                      label={`Adjust ${item.leaveType.name} balance of ${r.employee.name}`}
                      icon={<SlidersHorizontal />}
                      size="sm"
                      onClick={() => setAdjusting({ employee: r.employee, leaveType: item.leaveType })}
                    />
                  </Tooltip>
                );
              },
            } satisfies ColumnDef<Line>,
          ]
        : []),
      {
        id: 'transactions',
        header: 'Transactions',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.item ? (
            <Button variant="link" size="sm" onClick={() => setViewing(row.original)} aria-label={`View ${row.original.item.leaveType.name} transactions of ${row.original.row.employee.name}`}>
              View
            </Button>
          ) : null,
      },
    ],
    [canEdit],
  );

  const download = async () => {
    setDownloading(true);
    try {
      await downloadBalancesCsv({ search: ls.search, teamId: ls.filters.teamId });
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <Toolbar title="Leave Balance" count={q.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search employees" className="w-full sm:w-56" />
        <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        <IconButton label="Refresh balances" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="leaves:export">
          <Button variant="outline" leftIcon={<Download />} onClick={() => void download()} loading={downloading}>
            Download
          </Button>
        </Can>
        <Can permission="leaves:edit">
          <Button leftIcon={<SlidersHorizontal />} onClick={() => setAdjusting('pick')}>
            Adjust leave balance
          </Button>
        </Can>
      </Toolbar>
      <DataTable
        caption="Leave balances, one row per employee and leave type"
        columns={columns}
        data={lines}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        emptyTitle="No employees"
        emptyDescription="Balances appear for employees with a leave policy."
      />
      <AdjustModal target={adjusting} onClose={() => setAdjusting(null)} />
      <TransactionsDrawer line={viewing} onClose={() => setViewing(null)} />
    </>
  );
}
