import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Smartphone } from 'lucide-react';
import type { PunchDTO } from '@fieldops/shared';
import { Badge, Button, Combobox, DataTable, IconButton, Modal, RadioGroup, SearchInput, Select, Tag, TextField, useToast, type ColumnDef } from '@/components/ui';
import { addDaysKey, EmployeeCell, keyLabel, RangeControl, TeamFilter, Toolbar, useRangeParam } from '@/components/attendance';
import { usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { ApiError } from '@/services/api';
import { useAttendanceConfig, useAttendanceEmployees, useDevicePunch, usePunches } from '@/services/attendance';

type TypeFilter = 'all' | 'IN' | 'OUT';
const SOURCE_LABEL: Record<string, string> = { mobile: 'Mobile', manual: 'Manual', simulator: 'Simulator', auto: 'Auto punch-out' };

/** Development stand-in for the mobile app. Only shown when the server enables it. */
function SimulatorModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const { scope } = usePermissions();
  const employees = useAttendanceEmployees('', open);
  const punch = useDevicePunch();
  const [employeeId, setEmployeeId] = useState<string | undefined>();
  const [type, setType] = useState<'IN' | 'OUT'>('IN');
  const [siteName, setSiteName] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setType('IN');
    setSiteName('');
    setAddress('');
    setError(null);
    setEmployeeId(undefined);
  }, [open]);
  // A Marketing Person can only punch for themselves.
  const self = employees.data?.find((e) => e.self);
  const target = scope === 'all' ? employeeId : self?.id;

  const submit = async () => {
    setError(null);
    if (!target) {
      setError(scope === 'all' ? 'Choose an employee.' : 'Your login is not linked to an employee record.');
      return;
    }
    try {
      await punch.mutateAsync({ employeeId: target, type, siteName: siteName.trim() || undefined, address: address.trim() || undefined });
      toast.success(type === 'IN' ? 'Punched in' : 'Punched out');
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Device simulator"
      description="Records a punch now, as the mobile app would. Available in development only."
      icon={<Smartphone />}
      dismissible={!punch.isPending}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={punch.isPending} disabled={employees.isPending}>
            {type === 'IN' ? 'Punch In' : 'Punch Out'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {error}
          </p>
        )}
        {scope === 'all' ? (
          <Combobox
            label="Employee"
            required
            value={employeeId}
            onChange={setEmployeeId}
            placeholder={employees.isPending ? 'Loading…' : 'Select employee'}
            options={(employees.data ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})`, keywords: e.code }))}
          />
        ) : (
          <p className="text-sm">
            <span className="text-ink-muted">Employee: </span>
            <span className="font-medium">{self ? `${self.name} (${self.code})` : employees.isPending ? 'Loading…' : 'Not linked'}</span>
          </p>
        )}
        <RadioGroup
          name="punch-type"
          label="Punch"
          value={type}
          onChange={setType}
          options={[
            { value: 'IN', label: 'Punch In' },
            { value: 'OUT', label: 'Punch Out' },
          ]}
        />
        <TextField label="Site name" maxLength={80} value={siteName} onChange={(e) => setSiteName(e.target.value)} />
        <TextField label="Address" maxLength={255} value={address} onChange={(e) => setAddress(e.target.value)} />
      </div>
    </Modal>
  );
}

export default function PunchesPage() {
  const { can } = usePermissions();
  const config = useAttendanceConfig();
  const ls = useListState({ filterKeys: ['teamId', 'type'] as const });
  const type = (ls.filters.type[0] as TypeFilter | undefined) ?? 'all';
  const range = useRangeParam((t) => ({ from: addDaysKey(t, -6), to: t }), 93);
  const q = usePunches({ page: ls.page, pageSize: ls.pageSize, search: ls.search, teamId: ls.filters.teamId, from: range.from, to: range.to, type });
  const [simulating, setSimulating] = useState(false);

  const columns = useMemo<ColumnDef<PunchDTO>[]>(
    () => [
      { id: 'employee', header: 'Employee Name', enableSorting: false, minSize: 200, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      {
        id: 'type',
        header: 'Event Type',
        enableSorting: false,
        cell: ({ row }) => (row.original.type === 'IN' ? <Badge tone="success" dot>Punch In</Badge> : <Badge tone="danger" dot>Punch Out</Badge>),
      },
      { id: 'source', header: 'Punch Type', enableSorting: false, cell: ({ row }) => <Tag>{SOURCE_LABEL[row.original.source] ?? row.original.source}</Tag> },
      { id: 'address', header: 'Address', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 max-w-[260px]">{row.original.address ?? '—'}</span> },
      { id: 'site', header: 'Attendance Site Name', enableSorting: false, cell: ({ row }) => row.original.siteName ?? '—' },
      { id: 'time', header: 'Event Occurred At', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.localTime}</span> },
      { id: 'date', header: 'Date', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{keyLabel(row.original.localDate)}</span> },
      {
        id: 'photo',
        header: 'Photo',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.photoUrl ? (
            <a href={row.original.photoUrl} target="_blank" rel="noreferrer noopener" className="text-primary underline">
              View
            </a>
          ) : (
            <span className="text-ink-muted">—</span>
          ),
      },
    ],
    [],
  );

  return (
    <>
      <Toolbar title="Attendance Punches" count={q.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search employees" className="w-full sm:w-56" />
        <RangeControl from={range.from} to={range.to} today={range.today} maxDays={93} onChange={range.setRange} />
        <Select<TypeFilter>
          ariaLabel="Event type"
          value={type}
          onValueChange={(v) => ls.setFilters({ type: v === 'all' ? [] : [v] })}
          options={[
            { value: 'all', label: 'All events' },
            { value: 'IN', label: 'Punch In' },
            { value: 'OUT', label: 'Punch Out' },
          ]}
          className="w-36"
        />
        <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        <IconButton label="Refresh punches" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        {config.data?.deviceSimulator && can('attendance:create') && (
          <Button variant="outline" leftIcon={<Smartphone />} onClick={() => setSimulating(true)}>
            Simulate punch
          </Button>
        )}
      </Toolbar>
      <DataTable
        caption="Attendance punches"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        emptyTitle="No punches in this period"
        emptyDescription="Punches appear here when employees punch in or out from the mobile app."
      />
      <SimulatorModal open={simulating} onClose={() => setSimulating(false)} />
    </>
  );
}
