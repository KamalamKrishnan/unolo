import { useState } from 'react';
import { Download, Filter, Lock, Mail, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { subDays, startOfMonth } from 'date-fns';
import {
  Avatar,
  Badge,
  Breadcrumbs,
  Button,
  Checkbox,
  DatePicker,
  DateRangePicker,
  IconButton,
  MultiSelect,
  PageHeader,
  Pagination,
  PasswordField,
  PersonCell,
  RadioGroup,
  SearchInput,
  SegmentedControl,
  Select,
  Switch,
  Tabs,
  Tag,
  TextareaField,
  TextField,
  type DateRange,
} from '@/components/ui';
import { List, Map as MapIcon } from 'lucide-react';
import { Demo, Section } from '../Section';

const SWATCHES = [
  ['canvas', '#E8EAED', 'bg-canvas'],
  ['surface', '#FFFFFF', 'bg-white'],
  ['primary', '#2563EB', 'bg-primary'],
  ['nav active', '#1976D2', 'bg-nav-active'],
  ['nav active bg', '#E5E7EB', 'bg-nav-active-bg'],
  ['border', '#DEE2E6', 'bg-line'],
  ['text', '#212529', 'bg-ink'],
  ['text muted', '#6B7280', 'bg-ink-muted'],
  ['success', '#40A636', 'bg-success'],
  ['danger', '#F54747', 'bg-danger'],
  ['warning', '#F59E0B', 'bg-warning'],
  ['violet', '#7C3AED', 'bg-violet'],
] as const;

export function FoundationsSection() {
  return (
    <Section id="foundations" title="Foundations" description="Measured from the reference (see docs/DESIGN_SYSTEM.md). Brand colours come from src/config/brand.ts.">
      <Demo label="Colour tokens" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {SWATCHES.map(([name, hex, cls]) => (
          <div key={name} className="overflow-hidden rounded-lg border border-line">
            <div className={`h-12 ${cls}`} />
            <div className="px-2 py-1.5">
              <p className="text-xs font-medium">{name}</p>
              <p className="text-xs tabular-nums text-ink-muted">{hex}</p>
            </div>
          </div>
        ))}
      </Demo>
      <Demo label="Type scale" className="flex flex-col gap-2">
        <p className="text-2xl font-semibold">24 / 600 — KPI number 1,284</p>
        <p className="text-lg font-medium">18 / 500 — Page title</p>
        <p className="text-base font-medium">16 / 500 — Card title</p>
        <p className="text-sm">14 / 400 — Body and navigation text</p>
        <p className="text-table-head text-ink-table">13.6 / 600 — Table header</p>
        <p className="text-table-cell text-ink-table">12.8 / 500 — Table cell</p>
        <p className="text-xs text-ink-muted">12 / 400 — Helper text and counters</p>
      </Demo>
    </Section>
  );
}

export function ButtonsSection() {
  const [loading, setLoading] = useState(false);
  return (
    <Section id="buttons" title="Buttons" description="36px tall, 8px radius. One component for every button in the app.">
      <Demo label="Variants">
        <Button leftIcon={<Plus />}>Add</Button>
        <Button variant="outline" leftIcon={<Download />}>
          Download
        </Button>
        <Button variant="soft">Soft</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="danger" leftIcon={<Trash2 />}>
          Delete
        </Button>
        <Button variant="link">Link button</Button>
      </Demo>
      <Demo label="Sizes and states">
        <Button size="sm">Small</Button>
        <Button>Medium</Button>
        <Button size="lg">Large</Button>
        <Button disabled>Disabled</Button>
        <Button
          loading={loading}
          onClick={() => {
            setLoading(true);
            setTimeout(() => setLoading(false), 1500);
          }}
        >
          {loading ? 'Saving…' : 'Click to load'}
        </Button>
      </Demo>
      <Demo label="Icon buttons (toolbar)">
        <IconButton label="Upload" icon={<Upload />} />
        <IconButton label="Download" icon={<Download />} />
        <IconButton label="Filter" icon={<Filter />} variant="round" />
        <IconButton label="Refresh" icon={<RefreshCw />} />
        <IconButton label="Filter (2 active)" icon={<Filter />} active badge={2} />
        <IconButton label="Disabled action" icon={<Trash2 />} disabled />
      </Demo>
    </Section>
  );
}

export function FormsSection() {
  const [first, setFirst] = useState('');
  const [email, setEmail] = useState('not-an-email');
  const [team, setTeam] = useState<string>();
  const [period, setPeriod] = useState('week');
  const [teams, setTeams] = useState<string[]>([]);
  const [active, setActive] = useState(true);
  const [radio, setRadio] = useState<'manual' | 'auto'>('manual');
  return (
    <Section id="forms" title="Form controls" description="Label, required marker, helper, error and character counter all come from one Field wrapper.">
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <TextField label="First name" required placeholder="e.g. Anita" maxLength={45} showCount value={first} onChange={(e) => setFirst(e.target.value)} />
        <TextField
          label="Email address"
          required
          type="email"
          leftIcon={<Mail />}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={/^\S+@\S+\.\S+$/.test(email) ? undefined : 'Enter a valid email address'}
        />
        <PasswordField label="Password" leftIcon={<Lock />} placeholder="Enter Password" />
        <TextField label="User ID" disabled value="Auto-generated" hint="Generated when the employee is saved." />
        <Select
          label="Team"
          required
          placeholder="Select team"
          value={team}
          onValueChange={setTeam}
          options={['North Zone', 'South Zone', 'East Zone', 'West Zone', 'Central'].map((t) => ({ value: t, label: t }))}
        />
        <MultiSelect
          label="Visible to teams"
          value={teams}
          onChange={setTeams}
          options={['North Zone', 'South Zone', 'East Zone', 'West Zone', 'Central', 'Head Office', 'Warehouse'].map((t) => ({ value: t, label: t }))}
        />
        <TextareaField label="Description" maxLength={200} showCount placeholder="Optional notes" containerClassName="md:col-span-2" />
      </div>
      <Demo label="Pill select (card filters)">
        <Select
          variant="pill"
          ariaLabel="Period"
          value={period}
          onValueChange={setPeriod}
          options={[
            { value: 'today', label: 'Today' },
            { value: 'week', label: 'This Week' },
            { value: 'month', label: 'This Month' },
          ]}
          className="w-36"
        />
      </Demo>
      <Demo label="Choices">
        <Checkbox label="Show Clients" defaultChecked />
        <Checkbox label="Show Sites" />
        <Switch checked={active} onCheckedChange={setActive} label="Active" />
        <RadioGroup
          name="punch-mode"
          value={radio}
          onChange={setRadio}
          options={[
            { value: 'manual', label: 'Manual' },
            { value: 'auto', label: 'Automatic' },
          ]}
        />
      </Demo>
    </Section>
  );
}

export function PickersSection() {
  const [date, setDate] = useState<Date | undefined>(new Date());
  const [range, setRange] = useState<DateRange | undefined>({ from: subDays(new Date(), 6), to: new Date() });
  const [q, setQ] = useState('');
  const [q2, setQ2] = useState('');
  return (
    <Section id="pickers" title="Date pickers and search" description="Dates display as DD-MM-YYYY, as on the reference. Search is debounced and clears with Esc.">
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <DatePicker label="Joining date" value={date} onChange={setDate} maxDate={new Date()} />
        <Demo label="Day stepper (Timeline)">
          <DatePicker value={date} onChange={setDate} stepper ariaLabel="Timeline date" maxDate={new Date()} />
        </Demo>
        <DateRangePicker
          label="Date range"
          value={range}
          onChange={setRange}
          presets={[
            { label: 'Last 7 days', range: () => ({ from: subDays(new Date(), 6), to: new Date() }) },
            { label: 'This month', range: () => ({ from: startOfMonth(new Date()), to: new Date() }) },
            { label: 'Last 30 days', range: () => ({ from: subDays(new Date(), 29), to: new Date() }) },
          ]}
        />
        <div />
        <Demo label="Search — outline (list toolbar)">
          <SearchInput value={q} onChange={setQ} className="w-64" />
          <span className="text-xs text-ink-muted">Value: “{q}”</span>
        </Demo>
        <Demo label="Search — filled (inside cards)">
          <SearchInput value={q2} onChange={setQ2} variant="filled" placeholder="Search Here" className="w-64" />
        </Demo>
      </div>
    </Section>
  );
}

export function DisplaySection() {
  return (
    <Section id="badges" title="Badges, tags and avatars" description="Status always pairs colour with a text label.">
      <Demo label="Status badges">
        <Badge tone="success" dot>
          Punched In
        </Badge>
        <Badge tone="danger" dot>
          Punched Out
        </Badge>
        <Badge tone="warning">Pending</Badge>
        <Badge tone="info">Approved</Badge>
        <Badge tone="neutral">Weekly Off</Badge>
        <Badge tone="violet">New</Badge>
        <Badge tone="success" variant="outline">
          Good
        </Badge>
        <Badge tone="danger" variant="outline">
          Bad
        </Badge>
        <Tag>Manual</Tag>
      </Demo>
      <Demo label="Avatars and person cell">
        <Avatar name="Diya Menon" size="sm" />
        <Avatar name="Diya Menon" />
        <Avatar name="Diya Menon" size="lg" />
        <div className="w-64">
          <PersonCell name="Kabir Kapoor" subtitle="EMP1003 · kabir.kapoor@example.com" status="success" />
        </div>
        <div className="w-64">
          <PersonCell name="Isha Das" subtitle="Never marked attendance" status="danger" />
        </div>
      </Demo>
    </Section>
  );
}

export function NavigationSection() {
  const [tab, setTab] = useState('employees');
  const [view, setView] = useState('list');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(20);
  return (
    <Section id="navigation" title="Page headers and navigation" description="Route tabs are used in the module bar above. These are the in-page variants.">
      <Demo label="Page header — card" className="flex flex-col gap-3">
        <PageHeader title="Realtime Dashboard" actions={<Button leftIcon={<Download />}>Attendance Status</Button>} />
        <PageHeader title="Employees" count={37} breadcrumbs={[{ label: 'Organization', to: '/organization/employees' }, { label: 'Employees' }]} actions={<Button leftIcon={<Plus />}>Add</Button>} />
        <PageHeader variant="bar" backTo="/design-system" title="New employee" subtitle="Add a new member to the roster" />
      </Demo>
      <Demo label="Breadcrumbs">
        <Breadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'Tasks', to: '/settings/tasks' }, { label: 'Edit template' }]} />
      </Demo>
      <Demo label="In-page tabs (arrow keys move between tabs)" className="block">
        <Tabs
          ariaLabel="Organization views"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'employees', label: 'Employees' },
            { value: 'admins', label: 'Admins' },
            { value: 'teams', label: 'Teams' },
            { value: 'disabled', label: 'Disabled', disabled: true },
          ]}
        />
      </Demo>
      <Demo label="Segmented controls">
        <SegmentedControl ariaLabel="View" value={view} onChange={setView} options={[{ value: 'list', label: 'List', icon: List }, { value: 'map', label: 'Map', icon: MapIcon }]} />
        <SegmentedControl
          ariaLabel="Attendance status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: 'All Employees', count: 37, tone: 'info' },
            { value: 'in', label: 'Punched In', count: 21, tone: 'success' },
            { value: 'out', label: 'Punched Out', count: 9, tone: 'danger' },
          ]}
        />
      </Demo>
      <Demo label="Pagination" className="block rounded-card border border-line">
        <Pagination page={page} pageSize={size} total={137} onPageChange={setPage} onPageSizeChange={(n) => { setSize(n); setPage(0); }} />
      </Demo>
    </Section>
  );
}
