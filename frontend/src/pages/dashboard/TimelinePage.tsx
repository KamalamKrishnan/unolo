import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Footprints, LogIn, LogOut, PanelLeftClose, PanelLeftOpen, Pause, Play, SignalZero, Smartphone } from 'lucide-react';
import { DAY_STATUS_LABELS, DEVICE_ISSUES, type TimelineDTO, type TimelineEvent } from '@fieldops/shared';
import { Badge, Button, Card, CardSkeleton, Combobox, DatePicker, EmptyState, ErrorState, IconButton, Tag } from '@/components/ui';
import { MapView, type MapMarker, type MapPolyline } from '@/components/map';
import { dateToKey, keyLabel, keyToDate, StatusChip, useCompanyToday } from '@/components/attendance';
import { BatteryIndicator, clock, coords, duration, SOURCE_LABEL } from '@/components/dashboard';
import { ApiError } from '@/services/api';
import { useDashboardEmployees, useLiveLocations, useTimeline } from '@/services/dashboard';
import { cn } from '@/lib/cn';

type Stop = { id: string; n: number; lat: number; lng: number; title: string; tone: MapMarker['tone'] };
const PLAY_STEP_MS = 250;
const NO_TEAMS = [] as string[];

/** Numbered map stops in time order: punches with a position, and halts. */
function stopsOf(d: TimelineDTO | undefined): Stop[] {
  const out: Stop[] = [];
  for (const e of d?.events ?? []) {
    if (e.kind === 'punch' && e.lat !== null && e.lng !== null) out.push({ id: e.id, n: out.length + 1, lat: e.lat, lng: e.lng, title: `Punch ${e.type === 'IN' ? 'In' : 'Out'} at ${clock(e.at.time)}`, tone: e.type === 'IN' ? 'success' : 'danger' });
    else if (e.kind === 'halt') out.push({ id: e.id, n: out.length + 1, lat: e.lat, lng: e.lng, title: `Halt ${clock(e.start.time)} – ${clock(e.end.time)} (${duration(e.minutes)})`, tone: 'info' });
  }
  return out;
}

export default function TimelinePage() {
  const [sp, setSp] = useSearchParams();
  const today = useCompanyToday();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.get('date') ?? '') && sp.get('date')! <= today ? sp.get('date')! : today;
  const employees = useDashboardEmployees();
  const employeeId = sp.get('employeeId') ?? undefined;
  const set = (patch: Record<string, string | null>) =>
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) v === null ? next.delete(k) : next.set(k, v);
        return next;
      },
      { replace: true },
    );

  // Default: the signed-in employee (Marketing Person), else the first person punched in today, else the first in the list.
  const live = useLiveLocations({ teamId: NO_TEAMS }, !employeeId);
  useEffect(() => {
    if (employeeId || !employees.data?.length) return;
    const self = employees.data.find((e) => e.self);
    if (!self && !live.data && !live.error) return;
    const active = live.data?.rows.find((r) => r.state !== 'none' && r.lastLocation?.source === 'ping') ?? live.data?.rows.find((r) => r.state !== 'none');
    set({ employeeId: (self ?? employees.data.find((e) => e.id === active?.employee.id) ?? employees.data[0]!).id });
  }, [employeeId, employees.data, live.data, live.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const q = useTimeline(employeeId, date, date === today);
  const d = q.data;
  const [details, setDetails] = useState(true);
  const [selected, setSelected] = useState<string>();
  const [playIdx, setPlayIdx] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const stops = useMemo(() => stopsOf(d), [d]);
  const path = d?.path ?? [];

  // New person or day: reset selection and playback.
  useEffect(() => {
    setSelected(undefined);
    setPlayIdx(null);
    setPlaying(false);
  }, [employeeId, date]);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setPlayIdx((i) => {
        const next = (i ?? -1) + 1;
        if (next >= path.length - 1) {
          setPlaying(false);
          return path.length - 1;
        }
        return next;
      });
    }, PLAY_STEP_MS);
    return () => window.clearInterval(id);
  }, [playing, path.length]);

  const markers = useMemo<MapMarker[]>(() => {
    const m: MapMarker[] = stops.map((s) => ({ id: s.id, position: [s.lat, s.lng], number: s.n, tone: s.tone, popup: <p className="text-xs">{`${s.n}. ${s.title}`}</p> }));
    const p = playIdx !== null ? path[playIdx] : undefined;
    if (p) m.push({ id: 'playhead', position: [p.lat, p.lng], tone: 'warning', label: clock(p.time) });
    return m;
  }, [stops, playIdx, path]);
  const polylines = useMemo<MapPolyline[]>(() => (path.length > 1 ? [{ id: 'route', positions: path.map((p) => [p.lat, p.lng] as [number, number]) }] : []), [path]);

  const selIndex = stops.findIndex((s) => s.id === selected);
  const stepStop = (dir: 1 | -1) => {
    if (!stops.length) return;
    const next = selIndex < 0 ? (dir === 1 ? 0 : stops.length - 1) : selIndex + dir;
    setSelected(next < 0 || next >= stops.length ? undefined : stops[next]!.id);
  };
  const togglePlay = () => {
    if (playing) return setPlaying(false);
    if (playIdx === null || playIdx >= path.length - 1) setPlayIdx(0);
    setPlaying(true);
  };

  const options = (employees.data ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})`, keywords: e.code }));

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-white px-4 py-2">
        <h1 className="sr-only">Timeline</h1>
        <IconButton label={details ? 'Hide details' : 'Show details'} icon={details ? <PanelLeftClose /> : <PanelLeftOpen />} onClick={() => setDetails((v) => !v)} aria-pressed={details} className="hidden lg:inline-flex" />
        <Combobox ariaLabel="Employee" value={employeeId} onChange={(v) => set({ employeeId: v })} options={options} placeholder={employees.isLoading ? 'Loading…' : 'Choose an employee'} className="w-full sm:w-64" />
        <DatePicker ariaLabel="Date" stepper value={keyToDate(date)} onChange={(v) => v && set({ date: dateToKey(v) === today ? null : dateToKey(v) })} maxDate={keyToDate(today)} className="w-40" />
        <div className="flex items-center gap-1" role="group" aria-label="Stops">
          <IconButton label="Previous stop" icon={<ChevronLeft />} onClick={() => stepStop(-1)} disabled={!stops.length} />
          <span className="min-w-[96px] text-center text-sm tabular-nums" aria-live="polite">
            {selIndex >= 0 ? `Stop ${selIndex + 1} of ${stops.length}` : `All stops (${stops.length})`}
          </span>
          <IconButton label="Next stop" icon={<ChevronRight />} onClick={() => stepStop(1)} disabled={!stops.length} />
        </div>
        <Button variant="outline" leftIcon={playing ? <Pause /> : <Play />} onClick={togglePlay} disabled={path.length < 2}>
          {playing ? 'Pause' : 'Play'}
        </Button>
        {playIdx !== null && path.length > 1 && (
          <div className="flex min-w-[200px] flex-1 items-center gap-2">
            <input
              type="range"
              min={0}
              max={path.length - 1}
              value={playIdx}
              onChange={(e) => {
                setPlaying(false);
                setPlayIdx(+e.target.value);
              }}
              aria-label="Playback position"
              aria-valuetext={clock(path[playIdx]!.time)}
              className="flex-1 accent-primary"
            />
            <span className="text-sm tabular-nums">{clock(path[playIdx]!.time)}</span>
            <Button variant="ghost" size="sm" onClick={() => { setPlaying(false); setPlayIdx(null); }}>
              Stop playback
            </Button>
          </div>
        )}
      </div>

      {employees.data && employees.data.length === 0 ? (
        <Card>
          <EmptyState title="No employees to show" description="There is nobody in your scope yet." />
        </Card>
      ) : q.error ? (
        <Card>
          <ErrorState onRetry={() => void q.refetch()} description={q.error instanceof ApiError ? q.error.message : undefined} />
        </Card>
      ) : (
        <div className={cn('grid grid-cols-1 gap-3', details && 'lg:grid-cols-[380px_minmax(0,1fr)]')}>
          {details && (
            <Card className="flex min-h-0 flex-col lg:h-[calc(100vh-190px)] lg:min-h-[520px]">
              {!d ? <div className="space-y-2 p-3"><CardSkeleton height={160} /><CardSkeleton height={240} /></div> : <Details d={d} stops={stops} selected={selected} onSelect={setSelected} />}
            </Card>
          )}
          <div className="relative">
            <MapView
              ariaLabel={d ? `Route of ${d.employee.name} on ${keyLabel(d.date)}: ${stops.length} stops, ${d.metrics.distanceKm} km` : 'Route map'}
              markers={markers}
              polylines={polylines}
              selectedId={selected}
              onMarkerClick={(id) => id !== 'playhead' && setSelected(id)}
              fitToData={playIdx === null}
              height="max(380px, calc(100vh - 190px))"
              className="border border-line"
            />
            {d && path.length === 0 && (
              <p className="pointer-events-none absolute left-1/2 top-4 z-[400] -translate-x-1/2 rounded bg-white/95 px-3 py-1.5 text-sm text-ink shadow">No location data for this day</p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/* ---------------- Left panel ---------------- */

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line p-2">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-base font-semibold tabular-nums text-ink">{children}</dd>
    </div>
  );
}

function Details({ d, stops, selected, onSelect }: { d: TimelineDTO; stops: Stop[]; selected?: string; onSelect: (id: string) => void }) {
  const number = new Map(stops.map((s) => [s.id, s.n]));
  const dev = d.device;
  const issues = (dev?.issues ?? []).map((i) => DEVICE_ISSUES[i]?.label).filter(Boolean);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-3 border-b border-line p-3">
        <div>
          <h2 className="text-base font-medium text-ink">{d.employee.name}</h2>
          <p className="text-xs text-ink-muted">
            {d.employee.code}
            {d.employee.team ? ` · ${d.employee.team}` : ''} · {keyLabel(d.date)}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-2">
          <Metric label="Attendance Status">
            <span className="flex items-center gap-2 text-sm font-medium">
              <StatusChip status={d.status} className="h-6" />
              {DAY_STATUS_LABELS[d.status]}
            </span>
          </Metric>
          <Metric label="Attendance Hours">{duration(d.metrics.attendanceMinutes)}</Metric>
          <Metric label="Time Tracked">{duration(d.metrics.trackedMinutes)}</Metric>
          <Metric label="GPS Distance">{d.metrics.distanceKm} km</Metric>
        </dl>
        {dev ? (
          <div className="space-y-1.5 text-xs">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={dev.locationSettingsOk ? 'success' : 'danger'} dot>
                Location Setting: {dev.locationSettingsOk ? 'Good' : 'Bad'}
              </Badge>
              <Badge tone={dev.appSettingsOk ? 'success' : 'danger'} dot>
                App Setup: {dev.appSettingsOk ? 'Good' : 'Bad'}
              </Badge>
            </div>
            <p className="flex items-center gap-1 text-ink-muted">
              <Smartphone aria-hidden className="h-3.5 w-3.5" />
              {[dev.manufacturer, dev.model].filter(Boolean).join(' ') || 'Unknown device'}
              {dev.osVersion ? ` · Android ${dev.osVersion}` : ''}
              {dev.appVersion ? ` · App ${dev.appVersion}` : ''}
              {dev.date !== d.date ? ` (reported ${keyLabel(dev.date)})` : ''}
            </p>
            {issues.length > 0 && (
              <ul className="list-disc pl-5 text-danger-ink">
                {issues.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <p className="text-xs text-ink-muted">No phone report for this period.</p>
        )}
      </div>
      {d.events.length === 0 ? (
        <EmptyState compact title="Nothing recorded" description="No punches or locations on this day." className="my-auto" />
      ) : (
        <ol aria-label="Day timeline" className="flex-1 space-y-1 overflow-y-auto p-3">
          {d.events.map((e) => (
            <EventRow key={e.id} e={e} n={number.get(e.id)} selected={selected === e.id} onSelect={() => onSelect(e.id)} />
          ))}
        </ol>
      )}
    </div>
  );
}

const span = (e: { start: { time: string }; end: { time: string } }) => `${clock(e.start.time)} – ${clock(e.end.time)}`;

function EventRow({ e, n, selected, onSelect }: { e: TimelineEvent; n?: number; selected: boolean; onSelect: () => void }) {
  const badge = (tone: string, content: React.ReactNode) => <span aria-hidden className={cn('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white [&>svg]:h-3.5 [&>svg]:w-3.5', tone)}>{content}</span>;
  let icon: React.ReactNode;
  let title: string;
  let lines: React.ReactNode[] = [];
  if (e.kind === 'punch') {
    icon = badge(e.type === 'IN' ? 'bg-success' : 'bg-danger', n ?? (e.type === 'IN' ? <LogIn /> : <LogOut />));
    title = `Punch ${e.type === 'IN' ? 'In' : 'Out'} · ${clock(e.at.time)}`;
    lines = [e.address ?? (e.lat !== null && e.lng !== null ? coords(e.lat, e.lng) : 'No location'), SOURCE_LABEL[e.source] ? <Tag key="src">{SOURCE_LABEL[e.source]}</Tag> : null];
  } else if (e.kind === 'halt') {
    icon = badge('bg-primary', n);
    title = `Halt · ${duration(e.minutes)}`;
    lines = [span(e), e.address ?? coords(e.lat, e.lng), e.battery !== null ? <BatteryIndicator key="b" level={e.battery} /> : null];
  } else if (e.kind === 'travel') {
    icon = badge('bg-gray-400', <Footprints />);
    title = `Travel · ${e.distanceKm} km · ${duration(e.minutes)}`;
    lines = [span(e)];
  } else {
    icon = badge('bg-warning', <SignalZero />);
    title = `${e.gpsOff ? 'GPS off' : 'No location'} · ${duration(e.minutes)}`;
    lines = [span(e)];
  }
  const selectable = n !== undefined;
  const content = (
    <>
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-ink">
          {n !== undefined && <span className="sr-only">Stop {n}: </span>}
          {title}
        </span>
        {lines.filter(Boolean).map((l, i) => (
          <span key={i} className="mt-0.5 block text-xs text-ink-muted">
            {l}
          </span>
        ))}
      </span>
    </>
  );
  return (
    <li>
      {selectable ? (
        <button type="button" onClick={onSelect} aria-pressed={selected} className={cn('flex w-full items-start gap-2 rounded-lg p-2 text-left hover:bg-gray-50', selected && 'bg-primary/5 ring-2 ring-inset ring-primary/40')}>
          {content}
        </button>
      ) : (
        <div className="flex items-start gap-2 p-2">{content}</div>
      )}
    </li>
  );
}
