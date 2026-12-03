import { useEffect, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import type { RosterCell, RosterRow, ShiftDTO } from '@fieldops/shared';
import { Button, DateRangePicker, DropdownMenu, IconButton, Modal, MultiSelect, SearchInput, Select, useToast, type DateRange } from '@/components/ui';
import {
  addDaysKey,
  CalendarGrid,
  dateToKey,
  daysBetween,
  EmployeeCell,
  keyLabel,
  keyToDate,
  RangeControl,
  rangeKeys,
  TeamFilter,
  Toolbar,
  useRangeParam,
  weekdayOf,
} from '@/components/attendance';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { cn } from '@/lib/cn';
import { ApiError } from '@/services/api';
import { useAttendanceEmployees, useRoster, useSetRoster, useShifts } from '@/services/attendance';

/** Value for a roster assignment: a shift id, weekly off, or back to the weekly pattern. */
type Choice = string | 'off' | 'pattern';
const toShiftId = (c: Choice) => (c === 'off' ? null : c);
const MAX_ENTRIES = 2000;

function CellLabel({ cell }: { cell: RosterCell }) {
  return (
    <span
      className={cn(
        'inline-flex h-7 max-w-[88px] items-center justify-center truncate rounded-md px-2 text-xs font-medium',
        cell.shift ? 'bg-info-soft text-info-ink' : 'bg-gray-100 text-gray-700',
        cell.source === 'roster' && 'ring-1 ring-inset ring-primary',
      )}
    >
      {cell.shift?.name ?? 'Weekly Off'}
    </span>
  );
}

function AddRosterModal({ open, onClose, shifts, today }: { open: boolean; onClose: () => void; shifts: ShiftDTO[]; today: string }) {
  const toast = useToast();
  const employees = useAttendanceEmployees('', open);
  const save = useSetRoster();
  const [ids, setIds] = useState<string[]>([]);
  const [range, setRange] = useState<DateRange | undefined>();
  const [choice, setChoice] = useState<Choice | ''>('');
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setIds([]);
    setRange({ from: keyToDate(today), to: keyToDate(addDaysKey(today, 6)) });
    setChoice('');
    setSubmitted(false);
    setFormError(null);
  }, [open, today]);

  const from = range?.from ? dateToKey(range.from) : null;
  const to = range?.from ? dateToKey(range.to ?? range.from) : null;
  const count = from && to ? ids.length * (daysBetween(from, to) + 1) : 0;
  const errors = {
    ids: ids.length ? undefined : 'Select at least one employee',
    range: !from ? 'Choose dates' : count > MAX_ENTRIES ? `That is ${count} employee-days; choose at most ${MAX_ENTRIES}.` : undefined,
    choice: choice ? undefined : 'Choose a shift',
  };
  const valid = !errors.ids && !errors.range && !errors.choice;

  const submit = async () => {
    setSubmitted(true);
    if (!valid || !from || !to) return;
    setFormError(null);
    try {
      const shiftId = choice === 'pattern' ? 'pattern' : toShiftId(choice);
      const entries = ids.flatMap((employeeId) => rangeKeys(from, to).map((date) => ({ employeeId, date, shiftId })));
      const r = await save.mutateAsync({ entries });
      toast.success('Roster saved', `${r.updated} day${r.updated === 1 ? '' : 's'} updated.`);
      onClose();
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Add Roster"
      description="Set a shift for specific dates. It takes priority over the weekly shift pattern."
      dismissible={!save.isPending}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending} disabled={employees.isPending}>
            Save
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
        <div className="flex flex-col gap-1">
          <MultiSelect
            label="Employees *"
            value={ids}
            onChange={setIds}
            options={(employees.data ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})` }))}
            placeholder={employees.isPending ? 'Loading…' : 'Select employees'}
          />
          {submitted && errors.ids && <p className="text-xs text-danger-ink">{errors.ids}</p>}
        </div>
        <DateRangePicker label="Dates" required value={range} onChange={setRange} error={submitted ? errors.range : undefined} hint={count ? `${count} employee-day${count === 1 ? '' : 's'}` : undefined} />
        <Select
          label="Shift"
          required
          value={choice || undefined}
          onValueChange={(v) => setChoice(v)}
          placeholder="Select shift"
          error={submitted ? errors.choice : undefined}
          options={[
            ...shifts.map((s) => ({ value: s.id, label: `${s.name} (${s.startTime}–${s.endTime})` })),
            { value: 'off', label: 'Weekly Off' },
            { value: 'pattern', label: 'Use weekly pattern (remove roster)' },
          ]}
        />
      </div>
    </Modal>
  );
}

export default function RosterPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can('attendance:edit');
  const ls = useListState({ filterKeys: ['teamId'] as const });
  const range = useRangeParam((t) => {
    const monday = addDaysKey(t, -((weekdayOf(t) + 6) % 7));
    return { from: monday, to: addDaysKey(monday, 6) };
  }, 31);
  const q = useRoster({ page: ls.page, pageSize: ls.pageSize, search: ls.search, teamId: ls.filters.teamId, from: range.from, to: range.to });
  const shifts = useShifts();
  const save = useSetRoster();
  const [adding, setAdding] = useState(false);
  const rows = q.data?.data ?? [];
  const days = rows[0]?.days.map((d) => d.date) ?? rangeKeys(range.from, range.to);

  const setOne = async (employeeId: string, date: string, choice: Choice) => {
    try {
      await save.mutateAsync({ entries: [{ employeeId, date, shiftId: choice === 'pattern' ? 'pattern' : toShiftId(choice) }] });
      toast.success('Roster updated');
    } catch (e) {
      toast.error('Could not update roster', e instanceof ApiError ? e.message : undefined);
    }
  };

  const renderCell = (r: RosterRow, i: number) => {
    const c = r.days[i]!;
    const label = `${r.employee.name}, ${keyLabel(c.date)}: ${c.shift?.name ?? 'Weekly Off'}${c.source === 'roster' ? ' (rostered)' : ''}`;
    if (!canEdit) return <span aria-label={label}><CellLabel cell={c} /></span>;
    return (
      <DropdownMenu
        align="center"
        trigger={
          <button type="button" aria-label={`${label}. Change`} className="rounded-md p-0.5 hover:ring-1 hover:ring-line-input">
            <CellLabel cell={c} />
          </button>
        }
        items={[
          { type: 'label', label: 'Set shift' },
          ...(shifts.data ?? []).map((s) => ({ label: `${s.name} (${s.startTime}–${s.endTime})`, onSelect: () => void setOne(r.employee.id, c.date, s.id) })),
          { label: 'Weekly Off', onSelect: () => void setOne(r.employee.id, c.date, 'off') },
          ...(c.source === 'roster' ? [{ type: 'separator' as const }, { label: 'Use weekly pattern', onSelect: () => void setOne(r.employee.id, c.date, 'pattern') }] : []),
        ]}
      />
    );
  };

  return (
    <>
      <Toolbar title="Rosters" count={q.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search employees" className="w-full sm:w-56" />
        <RangeControl from={range.from} to={range.to} today={range.today} maxDays={31} allowFuture onChange={range.setRange} />
        <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        <IconButton label="Refresh roster" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="attendance:edit">
          <Button leftIcon={<Plus />} onClick={() => setAdding(true)} disabled={!shifts.data}>
            Add Roster
          </Button>
        </Can>
      </Toolbar>
      <p className="px-1 text-xs text-ink-muted">
        Cells with a blue outline are date-specific roster entries; the rest come from each employee’s weekly shift pattern (Shifts tab).
      </p>
      <CalendarGrid
        caption="Roster"
        rows={rows}
        rowKey={(r) => r.employee.id}
        days={days}
        today={range.today}
        renderEmployee={(r) => <EmployeeCell name={r.employee.name} code={r.employee.code} />}
        renderCell={renderCell}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        emptyTitle={ls.search || ls.filters.teamId.length ? 'No employees match' : 'No active employees'}
      />
      <AddRosterModal open={adding} onClose={() => setAdding(false)} shifts={shifts.data ?? []} today={range.today} />
    </>
  );
}
