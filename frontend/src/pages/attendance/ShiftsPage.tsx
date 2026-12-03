import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { CalendarCog, Clock, MoreVertical, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { WEEKDAYS, shiftInputSchema, type ShiftDTO, type WeeklyShiftRow } from '@fieldops/shared';
import { Badge, Button, Checkbox, ConfirmDialog, DataTable, DropdownMenu, IconButton, Modal, SearchInput, Select, TextField, useToast, type ColumnDef } from '@/components/ui';
import { EmployeeCell, TeamFilter, Toolbar } from '@/components/attendance';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { applyApiErrors } from '@/lib/forms';
import { ApiError } from '@/services/api';
import { useDeleteShift, useSaveShift, useSetWeeklyPattern, useShifts, useWeeklyShifts } from '@/services/attendance';

type ShiftIn = z.input<typeof shiftInputSchema>;
type ShiftOut = z.output<typeof shiftInputSchema>;
/** Monday-first display order (reference grid), mapped to Sunday-first weekday indexes. */
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const OFF = 'off';

function to12h(t: string) {
  const [h, m] = t.split(':').map(Number) as [number, number];
  return `${String(((h + 11) % 12) + 1).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
const shiftRange = (s: Pick<ShiftDTO, 'startTime' | 'endTime'>) => `${to12h(s.startTime)} - ${to12h(s.endTime)}`;

function ShiftModal({ shift, open, onClose }: { shift: ShiftDTO | null; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const save = useSaveShift();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<ShiftIn, unknown, ShiftOut>({ resolver: zodResolver(shiftInputSchema) });
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset(shift ? { name: shift.name, startTime: shift.startTime, endTime: shift.endTime, graceMinutes: shift.graceMinutes, isDefault: shift.isDefault } : { name: '', startTime: '09:00', endTime: '18:00', graceMinutes: 0, isDefault: false });
  }, [open, shift, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: shift?.id, input: v });
      toast.success(shift ? 'Shift updated' : 'Shift added', v.name);
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name', 'startTime', 'endTime', 'graceMinutes']));
    }
  });

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={shift ? 'Edit Shift' : 'Add Shift'}
      dismissible={!formState.isSubmitting}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="shift-form" loading={formState.isSubmitting}>
            Save
          </Button>
        </>
      }
    >
      <form id="shift-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {formError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <TextField label="Shift name" required autoFocus maxLength={40} showCount error={formState.errors.name?.message} {...register('name')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="Start time" type="time" required error={formState.errors.startTime?.message} {...register('startTime')} />
          <TextField label="End time" type="time" required hint="Earlier than the start time means the shift ends the next day." error={formState.errors.endTime?.message} {...register('endTime')} />
        </div>
        <TextField
          label="Grace period (minutes)"
          type="number"
          min={0}
          max={240}
          hint="Punch-ins within this many minutes of the start time are not late."
          error={formState.errors.graceMinutes?.message}
          {...register('graceMinutes', { valueAsNumber: true })}
        />
        <Controller
          control={control}
          name="isDefault"
          render={({ field }) => <Checkbox label="Default shift (used Monday–Saturday for employees without a weekly pattern)" checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} />}
        />
      </form>
    </Modal>
  );
}

function PatternModal({ open, onClose, employees, initial, shifts }: { open: boolean; onClose: () => void; employees: { id: string; name: string }[]; initial: (string | null)[] | null; shifts: ShiftDTO[] }) {
  const toast = useToast();
  const save = useSetWeeklyPattern();
  const [pattern, setPattern] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    const def = shifts.find((s) => s.isDefault)?.id ?? shifts[0]?.id ?? OFF;
    setPattern((initial ?? [null, def, def, def, def, def, def]).map((x) => x ?? OFF));
  }, [open, initial, shifts]);

  const submit = async () => {
    setFormError(null);
    try {
      const r = await save.mutateAsync({ employeeIds: employees.map((e) => e.id), pattern: pattern.map((x) => (x === OFF ? null : x)) });
      toast.success('Weekly shifts saved', `${r.updated} employee${r.updated === 1 ? '' : 's'} updated.`);
      onClose();
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  const options = [...shifts.map((s) => ({ value: s.id, label: `${s.name} (${shiftRange(s)})` })), { value: OFF, label: 'Weekly Off' }];
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Assign Weekly Shifts"
      description={employees.length === 1 ? employees[0]!.name : `${employees.length} employees selected`}
      size="lg"
      dismissible={!save.isPending}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending} disabled={!shifts.length}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {formError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {DISPLAY_ORDER.map((wd) => (
            <Select key={wd} label={WEEKDAYS[wd]} value={pattern[wd]} onValueChange={(v) => setPattern((p) => p.map((x, i) => (i === wd ? v : x)))} options={options} />
          ))}
        </div>
      </div>
    </Modal>
  );
}

export default function ShiftsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can('attendance:edit');
  const ls = useListState({ filterKeys: ['teamId'] as const });
  const shifts = useShifts();
  const weekly = useWeeklyShifts({ page: ls.page, pageSize: ls.pageSize, search: ls.search, teamId: ls.filters.teamId });
  const del = useDeleteShift();
  const [editing, setEditing] = useState<ShiftDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<ShiftDTO | null>(null);
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [assign, setAssign] = useState<{ employees: { id: string; name: string }[]; initial: (string | null)[] | null } | null>(null);

  const columns = useMemo<ColumnDef<WeeklyShiftRow>[]>(
    () => [
      { id: 'employee', header: 'Employee', enableSorting: false, minSize: 200, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      ...DISPLAY_ORDER.map<ColumnDef<WeeklyShiftRow>>((wd) => ({
        id: `d${wd}`,
        header: WEEKDAYS[wd],
        enableSorting: false,
        cell: ({ row }) => {
          const s = row.original.days[wd];
          return s ? <span className="whitespace-nowrap">{s.name}</span> : <span className="whitespace-nowrap text-ink-muted">Weekly Off</span>;
        },
      })),
      ...(canEdit
        ? [
            {
              id: 'actions',
              header: '',
              size: 52,
              enableSorting: false,
              cell: ({ row }) => (
                <IconButton
                  label={`Edit weekly shifts for ${row.original.employee.name}`}
                  icon={<Pencil />}
                  variant="ghost"
                  size="sm"
                  onClick={() => setAssign({ employees: [row.original.employee], initial: row.original.days.map((d) => d?.id ?? null) })}
                />
              ),
            } satisfies ColumnDef<WeeklyShiftRow>,
          ]
        : []),
    ],
    [canEdit],
  );

  const rows = weekly.data?.data ?? [];
  return (
    <>
      <Toolbar title="Shifts">
        <IconButton label="Refresh shifts" icon={<RefreshCw className={weekly.isFetching || shifts.isFetching ? 'animate-spin' : undefined} />} onClick={() => void Promise.all([weekly.refetch(), shifts.refetch()])} />
        <Can permission="attendance:edit">
          <Button leftIcon={<Plus />} onClick={() => setEditing(null)}>
            Add Shift
          </Button>
        </Can>
      </Toolbar>

      <section aria-label="Shift definitions" className="rounded-card border border-line bg-white p-3">
        {shifts.isPending ? (
          <p className="text-sm text-ink-muted">Loading shifts…</p>
        ) : shifts.error ? (
          <p role="alert" className="text-sm text-danger-ink">
            Could not load shifts. <button type="button" className="underline" onClick={() => void shifts.refetch()}>Retry</button>
          </p>
        ) : shifts.data?.length ? (
          <ul className="flex flex-wrap gap-2">
            {shifts.data.map((s) => (
              <li key={s.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm">
                <Clock aria-hidden className="h-4 w-4 text-ink-muted" />
                <span className="font-medium">{s.name}</span>
                <span className="tabular-nums text-ink-muted">{shiftRange(s)}</span>
                {s.isDefault && <Badge tone="info">Default</Badge>}
                <span className="text-xs text-ink-muted">
                  {s.employeeCount} employee{s.employeeCount === 1 ? '' : 's'}
                </span>
                {canEdit && (
                  <DropdownMenu
                    trigger={<IconButton label={`Actions for shift ${s.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                    items={[
                      { label: 'Edit', icon: <Pencil />, onSelect: () => setEditing(s) },
                      ...(can('attendance:delete') ? [{ label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(s) }] : []),
                    ]}
                  />
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted">No shifts yet. Add a shift, then assign it to employees below.</p>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-white px-4 py-2">
        <h2 className="text-base font-medium">
          Weekly shifts <span className="tabular-nums">({weekly.data?.total ?? '…'})</span>
        </h2>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search employees" className="w-full sm:w-56" />
          <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        </div>
      </div>
      <DataTable
        caption="Weekly shifts"
        columns={columns}
        data={rows}
        getRowId={(r) => r.employee.id}
        loading={weekly.isPending}
        refreshing={weekly.isPlaceholderData}
        error={weekly.error}
        onRetry={() => void weekly.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: weekly.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        selectable={canEdit}
        selection={selection}
        onSelectionChange={setSelection}
        bulkActions={(ids) => (
          <Button
            size="sm"
            leftIcon={<CalendarCog />}
            onClick={() => setAssign({ employees: rows.filter((r) => ids.includes(r.employee.id)).map((r) => r.employee), initial: null })}
          >
            Assign weekly shifts
          </Button>
        )}
        emptyTitle={ls.search || ls.filters.teamId.length ? 'No employees match' : 'No active employees'}
      />

      <ShiftModal shift={editing ?? null} open={editing !== undefined} onClose={() => setEditing(undefined)} />
      <PatternModal
        open={!!assign}
        onClose={() => {
          setAssign(null);
          setSelection({});
        }}
        employees={assign?.employees ?? []}
        initial={assign?.initial ?? null}
        shifts={shifts.data ?? []}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete shift “${deleting?.name ?? ''}”?`}
        message="Only shifts that are not assigned to anyone can be deleted."
        confirmLabel="Delete"
        onConfirm={async () => {
          try {
            await del.mutateAsync(deleting!.id);
            toast.success('Shift deleted');
          } catch (e) {
            toast.error('Could not delete shift', e instanceof ApiError ? e.message : undefined);
          }
        }}
      />
    </>
  );
}
