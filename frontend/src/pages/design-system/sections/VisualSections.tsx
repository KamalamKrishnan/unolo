import { useMemo, useState } from 'react';
import { BarChart, DonutChart, GaugeChart, LineChart, STATUS_COLORS } from '@/components/charts';
import { MapView, type MapMarker } from '@/components/map';
import { useSession } from '@/contexts/SessionContext';
import { usePermissions } from '@/hooks/usePermission';
import { MODULE_NAV } from '@/config/navigation';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardSkeleton,
  Checkbox,
  EmptyState,
  ErrorState,
  NotConfiguredState,
  SearchInput,
  SegmentedControl,
  Select,
  Skeleton,
  SkeletonText,
  useToast,
} from '@/components/ui';
import { EXPENSE_SPLIT, SAMPLE_ROUTE, TASKS_BY_DAY, WEEK_HOURS, makeEmployees } from '../sampleData';
import { Demo, Section } from '../Section';

export function FeedbackSection() {
  const toast = useToast();
  return (
    <Section id="feedback" title="Toasts, loading, empty and error states">
      <Demo label="Toasts">
        <Button variant="outline" onClick={() => toast.success('Employee saved', 'Anita Rao was added to North Zone.')}>
          Success
        </Button>
        <Button variant="outline" onClick={() => toast.error('Could not save', 'Phone number is already in use.')}>
          Error
        </Button>
        <Button variant="outline" onClick={() => toast.info('Export started', 'You will be notified when the file is ready.')}>
          Info
        </Button>
      </Demo>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
        <Card className="p-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Skeletons</p>
          <Skeleton className="mb-3 h-5 w-32" />
          <SkeletonText lines={4} />
        </Card>
        <CardSkeleton height={120} />
        <Card>
          <EmptyState compact title="Nothing To Show" description="No expenses were submitted in this period." />
        </Card>
        <Card>
          <ErrorState compact onRetry={() => toast.info('Retrying…')} />
        </Card>
        <Card className="md:col-span-2">
          <NotConfiguredState name="SMS" description="No SMS gateway is connected, so SMS alerts are not sent. Nothing is queued or charged." />
        </Card>
      </div>
    </Section>
  );
}

export function ChartsSection() {
  const [period, setPeriod] = useState('week');
  return (
    <Section id="charts" title="Charts" description="Recharts wrappers with a validated categorical palette. Status colours are reserved for state. Hover any mark for exact values.">
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Daily Average Working Hours"
            actions={
              <Select
                variant="pill"
                ariaLabel="Period"
                value={period}
                onValueChange={setPeriod}
                options={[
                  { value: 'week', label: 'This Week' },
                  { value: 'month', label: 'This Month' },
                ]}
                className="w-32"
              />
            }
          />
          <CardBody>
            <LineChart ariaLabel="Average working hours per day this week, between 5 and 8.4 hours" data={WEEK_HOURS} xKey="day" series={[{ key: 'hours', label: 'Working Hours' }]} valueFormatter={(v) => `${v} h`} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Tasks Overview" />
          <CardBody>
            <BarChart
              ariaLabel="Completed and delayed tasks per day this week"
              data={TASKS_BY_DAY}
              xKey="day"
              series={[
                { key: 'completed', label: 'Completed' },
                { key: 'delayed', label: 'Delayed' },
              ]}
            />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Expense split" />
          <CardBody>
            <DonutChart ariaLabel="Expense amounts by category" data={EXPENSE_SPLIT} valueFormatter={(v) => `₹${v.toLocaleString('en-IN')}`} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Real Time Status" info="Share of employees currently punched in." />
          <CardBody className="flex flex-col items-center gap-2">
            <div className="flex w-full justify-around text-xs">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: STATUS_COLORS.success }} />21 Punched In</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: STATUS_COLORS.danger }} />16 Punched Out</span>
            </div>
            <GaugeChart value={21} total={37} centerLabel="All Employees" goodLabel="Punched in" badLabel="Punched out" />
          </CardBody>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Expenses Overview" />
          <CardBody>
            <BarChart ariaLabel="No expense data" data={[]} xKey={'day' as never} series={[]} emptyText="Nothing To Show" />
          </CardBody>
        </Card>
      </div>
    </Section>
  );
}

export function MapSection() {
  const employees = useMemo(() => makeEmployees(12), []);
  const [mode, setMode] = useState<'live' | 'timeline'>('live');
  const [selected, setSelected] = useState<string>();
  const [query, setQuery] = useState('');
  const [showIn, setShowIn] = useState(true);
  const [showOut, setShowOut] = useState(true);

  const visible = employees.filter(
    (e) => e.name.toLowerCase().includes(query.toLowerCase()) && ((e.status === 'Punched In' && showIn) || (e.status !== 'Punched In' && showOut)),
  );
  const liveMarkers: MapMarker[] = visible.map((e) => ({
    id: e.id,
    position: e.position,
    label: e.name,
    tone: e.status === 'Punched In' ? 'success' : 'danger',
    popup: (
      <div className="text-xs">
        <p className="font-semibold">{e.name}</p>
        <p>{e.status} · Battery {e.battery}%</p>
      </div>
    ),
  }));
  const stopMarkers: MapMarker[] = SAMPLE_ROUTE.filter((_, i) => i % 2 === 0).map((p, i) => ({ id: `stop-${i}`, position: p, number: i + 1, tone: 'info', popup: <span className="text-xs">Halt {i + 1}</span> }));

  return (
    <Section id="map" title="Map" description="Pages use <MapView>; the provider (OpenStreetMap + Leaflet today) is chosen in src/config/maps.ts and can be swapped for Google Maps without touching pages.">
      <SegmentedControl
        ariaLabel="Map example"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'live', label: 'Live location' },
          { value: 'timeline', label: 'Location history' },
        ]}
      />
      {mode === 'live' ? (
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-[340px_1fr]">
          <Card className="flex max-h-[420px] flex-col">
            <div className="flex flex-col gap-2 border-b border-line-subtle p-3">
              <SearchInput value={query} onChange={setQuery} debounceMs={0} placeholder="Search Employee…" />
              <div className="flex gap-4">
                <Checkbox label="Punched in" checked={showIn} onChange={(e) => setShowIn(e.target.checked)} />
                <Checkbox label="Punched out" checked={showOut} onChange={(e) => setShowOut(e.target.checked)} />
              </div>
            </div>
            <ul className="scrollbar-thin flex-1 overflow-y-auto p-2">
              {visible.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(e.id)}
                    aria-pressed={selected === e.id}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-gray-50 ${selected === e.id ? 'bg-primary/5 ring-1 ring-primary/40' : ''}`}
                  >
                    <span className="truncate">{e.name}</span>
                    <Badge tone={e.status === 'Punched In' ? 'success' : 'danger'} dot>
                      {e.status === 'Punched In' ? 'In' : 'Out'}
                    </Badge>
                  </button>
                </li>
              ))}
              {visible.length === 0 && <EmptyState compact title="No employees match" />}
            </ul>
          </Card>
          <MapView ariaLabel="Live employee locations (synthetic)" markers={liveMarkers} selectedId={selected} onMarkerClick={setSelected} height={420} />
        </div>
      ) : (
        <MapView
          ariaLabel="One employee's route for the day with numbered stops (synthetic)"
          markers={stopMarkers}
          polylines={[{ id: 'route', positions: SAMPLE_ROUTE, color: STATUS_COLORS.success }]}
          height={420}
        />
      )}
    </Section>
  );
}

export function PermissionsSection() {
  const { session } = useSession();
  const { can } = usePermissions();
  return (
    <Section
      id="permissions"
      title="Roles and permissions"
      description="Navigation, tabs, routes and actions are gated by permission keys from packages/shared/src/permissions.ts. The matrix below is for the account you are signed in with; sign in as a Marketing Person to see the reduced navigation."
    >
      <Demo label="Signed in as">
        <Badge tone="info">{session.user.roleLabel}</Badge>
        <span className="text-sm text-ink-muted">Data access: {session.user.scope === 'all' ? 'whole company' : 'own records only'}</span>
      </Demo>
      <div role="region" aria-label="Permission matrix" tabIndex={0} className="relative overflow-x-auto rounded-card border border-line">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Module access for the current preview role</caption>
          <thead>
            <tr className="border-b border-line bg-gray-50">
              <th scope="col" className="px-3 py-2 text-table-head text-ink-table">Module</th>
              {(['view', 'create', 'edit', 'delete', 'approve', 'export'] as const).map((a) => (
                <th key={a} scope="col" className="px-3 py-2 text-center text-table-head capitalize text-ink-table">{a}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MODULE_NAV.map((m) => (
              <tr key={m.key} className="border-b border-line-subtle last:border-0">
                <th scope="row" className="px-3 py-2 font-medium">{m.label}</th>
                {(['view', 'create', 'edit', 'delete', 'approve', 'export'] as const).map((a) => {
                  const ok = can(`${m.key}:${a}`);
                  return (
                    <td key={a} className="px-3 py-2 text-center">
                      <span className={ok ? 'text-success-ink' : 'text-ink-faint'}>{ok ? 'Yes' : '—'}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
