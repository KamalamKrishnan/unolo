import { useMemo, useState } from 'react';
import { Download, Filter, MoreVertical, Pencil, Plus, RefreshCw, Trash2, Upload, UserX } from 'lucide-react';
import {
  activeFilterCount,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  DataTable,
  DotStat,
  Drawer,
  DropdownMenu,
  FilterDrawer,
  IconButton,
  Modal,
  PersonCell,
  Popover,
  SearchInput,
  Select,
  StatCard,
  TextField,
  Tooltip,
  useToast,
  type ColumnDef,
  type FilterValues,
} from '@/components/ui';
import { formatCurrency } from '@/lib/format';
import { makeEmployees, type SampleEmployee } from '../sampleData';
import { Demo, Section } from '../Section';

const statusTone = { 'Punched In': 'success', 'Punched Out': 'danger', 'Not Marked': 'neutral', 'On Leave': 'warning' } as const;
const barTone = { 'Punched In': 'success', 'Punched Out': 'danger', 'Not Marked': 'neutral', 'On Leave': 'warning' } as const;

export function CardsSection() {
  return (
    <Section id="cards" title="Cards and statistics" description="White, 1px #DEE2E6 border, 8px radius, no shadow.">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total Pending Expenses" value={`12 (${formatCurrency(18450)})`} delta={-8} increaseIsGood={false} footnote={`9 (${formatCurrency(12100)}) Yesterday`} />
        <StatCard label="Approved Expenses" value={`31 (${formatCurrency(64200)})`} delta={14} footnote={`27 (${formatCurrency(55300)}) Yesterday`} />
        <StatCard label="Staffing Strength" value="21 / 37" />
        <StatCard label="Punched In (Inactive)" value="2" delta={0} />
      </div>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        <Card>
          <CardHeader
            title="Teamwise Attendance"
            info="Punched-in and punched-out counts per team for today."
            actions={<Select variant="pill" ariaLabel="Period" value="today" onValueChange={() => {}} options={[{ value: 'today', label: 'Today' }]} className="w-28" />}
          />
          <CardBody className="flex flex-col divide-y divide-line-subtle py-1">
            {[
              ['North Zone', 6, 1],
              ['South Zone', 4, 2],
              ['East Zone', 5, 0],
              ['West Zone', 3, 3],
            ].map(([team, a, b]) => (
              <div key={team} className="flex items-center justify-between py-2.5 text-sm">
                <span>{team}</span>
                <span className="flex items-center gap-4 tabular-nums">
                  <span className="flex items-center gap-1.5"><span aria-hidden className="h-2 w-2 rounded-full bg-success" />{a}<span className="sr-only"> in</span></span>
                  <span className="flex items-center gap-1.5"><span aria-hidden className="h-2 w-2 rounded-full bg-danger" />{b}<span className="sr-only"> out</span></span>
                </span>
              </div>
            ))}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Real Time Status" info="Live punch status across all employees." />
          <CardBody className="flex justify-around py-6">
            <DotStat value={21} label="Punched In" tone="success" />
            <DotStat value={9} label="Punched Out" tone="danger" />
            <DotStat value={7} label="Not Marked" tone="neutral" />
          </CardBody>
        </Card>
      </div>
    </Section>
  );
}

export function TableSection() {
  const toast = useToast();
  const [rows, setRows] = useState<SampleEmployee[]>(() => makeEmployees());
  const [query, setQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<FilterValues>({});
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null);
  const [state, setState] = useState<'data' | 'loading' | 'empty' | 'error'>('data');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const teams = (filters.team as string[]) ?? [];
    const statuses = (filters.status as string[]) ?? [];
    return rows.filter(
      (r) =>
        (!q || r.name.toLowerCase().includes(q) || r.employeeId.toLowerCase().includes(q)) &&
        (teams.length === 0 || teams.includes(r.team)) &&
        (statuses.length === 0 || statuses.includes(r.status)),
    );
  }, [rows, query, filters]);

  const columns = useMemo<ColumnDef<SampleEmployee>[]>(
    () => [
      { accessorKey: 'name', header: 'Employee', minSize: 220, cell: ({ row }) => <PersonCell name={row.original.name} subtitle={row.original.email} status={barTone[row.original.status]} /> },
      { accessorKey: 'employeeId', header: 'Employee ID' },
      { accessorKey: 'phone', header: 'Phone Number', cell: (c) => <span className="whitespace-nowrap">{c.getValue<string>()}</span> },
      { accessorKey: 'joiningDate', header: 'Joining Date' },
      { accessorKey: 'manager', header: 'Reporting Manager' },
      { accessorKey: 'team', header: 'Team' },
      { accessorKey: 'designation', header: 'Designation' },
      { accessorKey: 'status', header: 'Status', cell: (c) => <Badge tone={statusTone[c.getValue<SampleEmployee['status']>()]} dot>{c.getValue<string>()}</Badge> },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        size: 56,
        cell: ({ row }) => (
          <DropdownMenu
            trigger={<IconButton label={`Actions for ${row.original.name}`} icon={<MoreVertical />} variant="ghost" size="sm" onClick={(e) => e.stopPropagation()} />}
            items={[
              { label: 'Edit', icon: <Pencil />, onSelect: () => toast.info('Edit opens the employee form', 'The real form is built in Stage 5.') },
              { label: 'Revoke access', icon: <UserX />, onSelect: () => toast.info('Revoke access is demonstrated in Stage 5') },
              { type: 'separator' },
              { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setPendingDelete([row.original.id]) },
            ]}
          />
        ),
      },
    ],
    [toast],
  );

  const data = state === 'empty' ? [] : filtered;
  const nActive = activeFilterCount(filters);

  return (
    <Section
      id="table"
      title="Data table, filter drawer and confirmations"
      description="Composed list page. Search, filter, sort, select, paginate and delete all act on the in-memory synthetic rows here; in modules they call the API."
    >
      <Demo label="Preview state">
        <Select
          ariaLabel="Table state"
          value={state}
          onValueChange={(v) => setState(v)}
          options={[
            { value: 'data', label: 'With data' },
            { value: 'loading', label: 'Loading' },
            { value: 'empty', label: 'Empty' },
            { value: 'error', label: 'Error' },
          ]}
          className="w-40"
        />
      </Demo>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-white px-4 py-2">
          <h3 className="text-lg font-medium">
            Employees <span className="tabular-nums">({filtered.length})</span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={query} onChange={setQuery} className="w-full sm:w-64" />
            <Tooltip content="Bulk upload arrives with the Organization module">
              <span><IconButton label="Upload employees" icon={<Upload />} disabled /></span>
            </Tooltip>
            <IconButton
              label="Download employees as CSV"
              icon={<Download />}
              onClick={() => {
                const csv = ['Name,Employee ID,Team,Status', ...filtered.map((r) => [r.name, r.employeeId, r.team, r.status].join(','))].join('\n');
                const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
                const a = document.createElement('a');
                a.href = url;
                a.download = 'employees-sample.csv';
                a.click();
                URL.revokeObjectURL(url);
                toast.success('CSV downloaded', `${filtered.length} rows exported.`);
              }}
            />
            <IconButton label={nActive ? `Filter employees (${nActive} active)` : 'Filter employees'} icon={<Filter />} active={nActive > 0} badge={nActive || undefined} onClick={() => setFiltersOpen(true)} />
            <IconButton label="Refresh employees" icon={<RefreshCw />} onClick={() => { setRows(makeEmployees()); toast.success('List refreshed'); }} />
            <Button leftIcon={<Plus />} onClick={() => toast.info('Add opens the employee form', 'The real form is built in Stage 5.')}>
              Add
            </Button>
          </div>
        </div>
        <DataTable
          caption="Employees (synthetic sample)"
          columns={columns}
          data={data}
          getRowId={(r) => r.id}
          loading={state === 'loading'}
          error={state === 'error' ? new Error('The server did not respond. Try again in a moment.') : undefined}
          onRetry={() => setState('data')}
          selectable
          columnToggle
          pageSize={10}
          emptyTitle={query || nActive ? 'No employees match these filters' : 'No employees yet'}
          emptyDescription={query || nActive ? 'Try a different search or clear the filters.' : 'Add your first employee to get started.'}
          bulkActions={(ids) => (
            <Button variant="outline" size="sm" leftIcon={<Trash2 />} onClick={() => setPendingDelete(ids)}>
              Delete
            </Button>
          )}
        />
      </div>

      <FilterDrawer
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        value={filters}
        onApply={setFilters}
        fields={[
          { key: 'team', label: 'Team', type: 'multi', options: ['North Zone', 'South Zone', 'East Zone', 'West Zone', 'Central'].map((t) => ({ value: t, label: t })) },
          { key: 'status', label: 'Status', type: 'multi', options: (['Punched In', 'Punched Out', 'Not Marked', 'On Leave'] as const).map((t) => ({ value: t, label: t })) },
          { key: 'manager', label: 'Reporting Manager', type: 'text' },
          { key: 'joined', label: 'Joining date', type: 'dateRange' },
        ]}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(o) => !o && setPendingDelete(null)}
        title={pendingDelete && pendingDelete.length > 1 ? `Delete ${pendingDelete.length} employees?` : 'Delete employee?'}
        message="They will lose access to the mobile app and be removed from this list. This sample only removes rows from the in-memory table."
        confirmLabel="Delete"
        onConfirm={async () => {
          await new Promise((r) => setTimeout(r, 700));
          const ids = new Set(pendingDelete);
          setRows((rs) => rs.filter((r) => !ids.has(r.id)));
          toast.success(ids.size > 1 ? `${ids.size} employees deleted` : 'Employee deleted');
        }}
      />
    </Section>
  );
}

export function OverlaysSection() {
  const toast = useToast();
  const [modal, setModal] = useState(false);
  const [longModal, setLongModal] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failConfirm, setFailConfirm] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const v = name.trim();
    if (v.length < 3 || v.length > 50) {
      setError('This must be between 3 and 50 characters');
      return;
    }
    setSaving(true);
    await new Promise((r) => setTimeout(r, 600));
    setSaving(false);
    setModal(false);
    setName('');
    toast.success('Site type added', `“${v}” was added to the sample.`);
  };

  return (
    <Section id="overlays" title="Modals, drawers, menus and popovers" description="Built on Radix primitives: focus is trapped and restored, Esc closes, and menus reposition instead of clipping.">
      <Demo label="Dialogs">
        <Button onClick={() => setModal(true)}>Form modal</Button>
        <Button variant="outline" onClick={() => setLongModal(true)}>
          Long content modal
        </Button>
        <Button variant="outline" onClick={() => setDrawer(true)}>
          Creation drawer
        </Button>
        <Button variant="danger" onClick={() => setConfirm(true)}>
          Confirm delete
        </Button>
        <Button variant="outline" onClick={() => setFailConfirm(true)}>
          Confirm that fails
        </Button>
      </Demo>
      <Demo label="Menus and popovers">
        <DropdownMenu
          align="start"
          trigger={<Button variant="outline" rightIcon={<MoreVertical />}>Row actions</Button>}
          items={[
            { type: 'label', label: 'Employee' },
            { label: 'Edit', icon: <Pencil />, onSelect: () => toast.info('Edit selected') },
            { label: 'Reset device', onSelect: () => toast.info('Reset device selected') },
            { label: 'Unavailable action', disabled: true, onSelect: () => {} },
            { type: 'separator' },
            { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setConfirm(true) },
          ]}
        />
        <Popover trigger={<Button variant="outline">Popover</Button>} className="w-72 p-4" ariaLabel="Example popover">
          <p className="text-sm font-medium">Popover content</p>
          <p className="mt-1 text-sm text-ink-muted">Used for notifications, column settings and multi-selects.</p>
        </Popover>
        <Tooltip content="Tooltips explain icon-only or disabled controls.">
          <Button variant="ghost">Hover or focus me</Button>
        </Tooltip>
      </Demo>

      <Modal
        open={modal}
        onOpenChange={(o) => {
          setModal(o);
          if (!o) setError(undefined);
        }}
        title="Add Site Type"
        dismissible={!saving}
        footer={
          <>
            <Button variant="outline" onClick={() => setModal(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={save} loading={saving}>
              Save
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <TextField
            label="Site type"
            required
            autoFocus
            maxLength={50}
            showCount
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(undefined);
            }}
            error={error}
            hint="This must be between 3 and 50 characters"
          />
        </form>
      </Modal>

      <Modal open={longModal} onOpenChange={setLongModal} title="Leave policy details" size="lg" footer={<Button onClick={() => setLongModal(false)}>Close</Button>}>
        {Array.from({ length: 30 }, (_, i) => (
          <p key={i} className="py-1 text-sm text-ink-muted">
            Rule {i + 1}: The body scrolls inside the modal; the header and footer stay visible and the dialog never exceeds the viewport.
          </p>
        ))}
      </Modal>

      <Drawer
        open={drawer}
        onOpenChange={setDrawer}
        title="New Client"
        width={520}
        footer={
          <>
            <Button variant="outline" onClick={() => setDrawer(false)}>
              Cancel
            </Button>
            <Button onClick={() => { setDrawer(false); toast.info('Clients are saved once the API exists (Stage 5)'); }}>Save</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4 px-5 py-4">
          <TextField label="Name" required placeholder="Enter Name" />
          <TextField label="Client ID" placeholder="Enter client ID (optional)" />
          <TextField label="Contact Name" placeholder="Enter contact name" />
          <TextField label="Contact Number" placeholder="Enter contact number" inputMode="tel" />
          <TextField label="Email" type="email" />
          <TextField label="City" />
          <TextField label="Pin Code" inputMode="numeric" maxLength={6} />
        </div>
      </Drawer>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete leave type?"
        message="Employees will no longer be able to apply for this leave type."
        confirmLabel="Delete"
        onConfirm={async () => {
          await new Promise((r) => setTimeout(r, 800));
          toast.success('Leave type deleted (sample)');
        }}
      />
      <ConfirmDialog
        open={failConfirm}
        onOpenChange={setFailConfirm}
        title="Revoke access?"
        tone="warning"
        message="This sample always fails so you can see how errors are shown inside the dialog."
        confirmLabel="Revoke"
        onConfirm={async () => {
          await new Promise((r) => setTimeout(r, 700));
          throw new Error('The server rejected the request (sample error).');
        }}
      />
    </Section>
  );
}
