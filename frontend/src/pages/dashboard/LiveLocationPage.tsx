import { useEffect, useMemo, useRef, useState } from 'react';
import { Phone, Route } from 'lucide-react';
import type { LiveEmployeeRow } from '@fieldops/shared';
import { Avatar, ButtonLink, Card, CardSkeleton, EmptyState, ErrorState } from '@/components/ui';
import { MapView, type MapMarker } from '@/components/map';
import { BatteryIndicator, GpsIndicator, liveTone, placeText, PunchLine, punchText, timeAgo, useNow } from '@/components/dashboard';
import { LiveToolbar, useLiveFilters } from '@/components/dashboard/LiveToolbar';
import { cn } from '@/lib/cn';
import { useLiveLocations } from '@/services/dashboard';

const NO_TEAMS = [] as string[];

export const timelineHref = (employeeId: string, date: string) => `/dashboard/timeline?employeeId=${employeeId}&date=${date}`;

export default function LiveLocationPage() {
  const q = useLiveLocations({ teamId: NO_TEAMS });
  const now = useNow();
  const filters = useLiveFilters(q.data);
  const [selected, setSelected] = useState<string>();
  const listRef = useRef<HTMLUListElement>(null);
  const d = q.data;
  const rows = filters.filtered;

  const markers = useMemo<MapMarker[]>(
    () =>
      rows
        .filter((r) => r.lastLocation)
        .map((r) => ({
          id: r.employee.id,
          position: [r.lastLocation!.lat, r.lastLocation!.lng],
          label: r.employee.name,
          tone: liveTone(r) === 'neutral' ? 'neutral' : liveTone(r),
          popup: (
            <div className="space-y-1 text-xs">
              <p className="text-sm font-medium">{r.employee.name}</p>
              <p>{punchText(r, d!.today)}</p>
              <p className="text-ink-muted">
                {placeText(r.lastLocation!)} · {timeAgo(r.lastLocation!.at, now)}
              </p>
            </div>
          ),
        })),
    [rows, d, now],
  );

  // Clicking a marker brings its card into view.
  useEffect(() => {
    if (!selected) return;
    listRef.current?.querySelector<HTMLElement>(`[data-id="${selected}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  const toolbar = <LiveToolbar title="Employees" filters={filters} data={d} fetching={q.isFetching} onRefresh={() => void q.refetch()} now={now} />;
  if (q.error && !d)
    return (
      <>
        {toolbar}
        <Card>
          <ErrorState onRetry={() => void q.refetch()} description={q.error.message} />
        </Card>
      </>
    );

  const withoutPosition = rows.length - markers.length;
  return (
    <>
      {toolbar}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[390px_minmax(0,1fr)]">
        <Card className="flex min-h-0 flex-col overflow-hidden lg:h-[calc(100vh-250px)] lg:min-h-[480px]">
          {!d ? (
            <div className="space-y-2 p-3">
              {[0, 1, 2].map((i) => (
                <CardSkeleton key={i} height={130} />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <EmptyState title="No employees match" description="Change or clear the filters." className="my-auto" />
          ) : (
            <ul ref={listRef} aria-label="Employees" className="max-h-[60vh] flex-1 divide-y divide-line overflow-y-auto lg:max-h-none">
              {rows.map((r) => (
                <EmployeeLocationCard key={r.employee.id} row={r} today={d.today} now={now} selected={selected === r.employee.id} onSelect={() => setSelected(r.employee.id)} />
              ))}
            </ul>
          )}
        </Card>
        <div className="relative">
          <MapView
            ariaLabel={`Map of last known locations: ${markers.length} employee${markers.length === 1 ? '' : 's'}`}
            markers={markers}
            selectedId={selected}
            onMarkerClick={setSelected}
            height="max(360px, calc(100vh - 250px))"
            className="border border-line"
          />
          {d && withoutPosition > 0 && (
            <p className="pointer-events-none absolute bottom-3 left-3 z-[400] rounded bg-white/95 px-2 py-1 text-xs text-ink shadow">
              {withoutPosition} employee{withoutPosition === 1 ? ' has' : 's have'} no location yet
            </p>
          )}
        </div>
      </div>
    </>
  );
}

function EmployeeLocationCard({ row: r, today, now, selected, onSelect }: { row: LiveEmployeeRow; today: string; now: number; selected: boolean; onSelect: () => void }) {
  const l = r.lastLocation;
  return (
    <li data-id={r.employee.id} className={cn('space-y-2 p-3 transition-colors', selected && 'bg-primary/5 ring-2 ring-inset ring-primary/40')}>
      <div className="flex items-start gap-3">
        <Avatar name={r.employee.name} />
        <div className="min-w-0 flex-1">
          <button type="button" onClick={onSelect} disabled={!l} className="max-w-full truncate text-left text-sm font-medium text-ink hover:text-primary disabled:hover:text-ink" aria-label={l ? `Show ${r.employee.name} on the map` : undefined}>
            {r.employee.name} <span className="font-normal text-ink-muted">({r.employee.code})</span>
          </button>
          <p className="flex items-center gap-1 text-xs text-ink-muted">
            <Phone aria-hidden className="h-3 w-3" />
            {r.phone}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <BatteryIndicator level={l?.battery} />
          <GpsIndicator on={l?.gpsOn} />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <PunchLine row={r} today={today} className="min-w-0 flex-1 truncate" />
        <ButtonLink to={timelineHref(r.employee.id, today)} size="sm" variant="soft" leftIcon={<Route />} aria-label={`Timeline of ${r.employee.name}`}>
          Timeline
        </ButtonLink>
      </div>
      <p className="text-xs text-ink">
        {l ? (
          <>
            <span className="line-clamp-2">{placeText(l)}</span>
            <span className="text-ink-muted">
              {timeAgo(l.at, now)}
              {l.source === 'punch' ? ' · from punch' : ''}
            </span>
          </>
        ) : (
          <span className="text-ink-muted">No location yet</span>
        )}
      </p>
    </li>
  );
}
