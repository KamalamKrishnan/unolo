import { useMemo } from 'react';
import { X } from 'lucide-react';
import type { LiveDTO } from '@fieldops/shared';
import { Button, SearchInput, SegmentedControl, Select } from '@/components/ui';
import { useListState } from '@/hooks/useListState';
import { BATTERY_OPTIONS, GPS_OPTIONS, matchesLive, UpdatedAt, type BatteryFilter, type GpsFilter, type StateFilter } from './index';

const pick = <T extends string>(v: string | undefined, allowed: readonly { value: T }[], fallback: T): T => (allowed.some((o) => o.value === v) ? (v as T) : fallback);
const STATES = [{ value: 'all' }, { value: 'in' }, { value: 'out' }] as const;

/** URL-backed filters for Live Location and Card View: punch state, battery, GPS, search. */
export function useLiveFilters(data: LiveDTO | undefined) {
  const ls = useListState({ filterKeys: ['state', 'battery', 'gps'] as const });
  const f = {
    state: pick<StateFilter>(ls.filters.state[0], STATES, 'all'),
    battery: pick<BatteryFilter>(ls.filters.battery[0], BATTERY_OPTIONS, 'all'),
    gps: pick<GpsFilter>(ls.filters.gps[0], GPS_OPTIONS, 'all'),
    search: ls.search,
  };
  const rows = data?.rows ?? [];
  // Counters follow every filter except the punch state itself, so they read as "of what I'm looking at".
  const base = useMemo(() => rows.filter((r) => matchesLive(r, { ...f, state: 'all' })), [rows, f.battery, f.gps, f.search]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = useMemo(() => base.filter((r) => f.state === 'all' || r.state === f.state), [base, f.state]);
  const counts = { all: base.length, in: base.filter((r) => r.state === 'in').length, out: base.filter((r) => r.state === 'out').length };
  const active = f.battery !== 'all' || f.gps !== 'all' || !!f.search || f.state !== 'all';
  return {
    f,
    filtered,
    counts,
    active,
    set: {
      state: (v: StateFilter) => ls.setFilters({ state: v === 'all' ? [] : [v] }),
      battery: (v: BatteryFilter) => ls.setFilters({ battery: v === 'all' ? [] : [v] }),
      gps: (v: GpsFilter) => ls.setFilters({ gps: v === 'all' ? [] : [v] }),
      search: ls.setSearch,
      clear: ls.clearAll,
    },
  };
}

export function LiveToolbar({ title, filters, data, fetching, onRefresh, now }: { title: string; filters: ReturnType<typeof useLiveFilters>; data?: LiveDTO; fetching: boolean; onRefresh: () => void; now: number }) {
  const { f, counts, set, active } = filters;
  return (
    <div className="flex flex-col gap-2 rounded-card border border-line bg-white px-4 py-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-medium">
          {title} <span className="tabular-nums">({counts.all})</span>
        </h1>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <SegmentedControl<StateFilter>
            ariaLabel="Punch status"
            size="sm"
            value={f.state}
            onChange={set.state}
            options={[
              { value: 'all', label: 'All Employees', count: counts.all, tone: 'info' },
              { value: 'in', label: 'Punched In', count: counts.in, tone: 'success' },
              { value: 'out', label: 'Punched Out', count: counts.out, tone: 'danger' },
            ]}
          />
          <UpdatedAt generatedAt={data?.generatedAt} fetching={fetching} onRefresh={onRefresh} now={now} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={f.search} onChange={set.search} placeholder="Search Employee…" label="Search employees by name, ID or phone" className="w-full sm:w-64" />
        <Select<BatteryFilter> ariaLabel="Battery" value={f.battery} onValueChange={set.battery} options={BATTERY_OPTIONS} className="w-36" />
        <Select<GpsFilter> ariaLabel="GPS" value={f.gps} onValueChange={set.gps} options={GPS_OPTIONS} className="w-32" />
        {active && (
          <Button variant="ghost" size="sm" leftIcon={<X />} onClick={set.clear}>
            Clear filters
          </Button>
        )}
      </div>
    </div>
  );
}
