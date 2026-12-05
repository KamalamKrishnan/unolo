import { useMemo, useState } from 'react';
import { Crosshair, MapPin } from 'lucide-react';
import { GEOFENCE_PURPOSE_HINTS, GEOFENCE_PURPOSE_LABELS, GEOFENCE_PURPOSES, RADIUS_MAX, RADIUS_MIN, type GeofencePurpose, type MapPointsDTO, type PlaceBulkResult } from '@fieldops/shared';
import { Button, Card, EmptyState, ErrorState, Modal, RadioGroup, SearchInput, Select, Skeleton, TextField } from '@/components/ui';
import { MapView, type MapMarker } from '@/components/map';
import { cn } from '@/lib/cn';

/* ------------------------------------------------------------------ */
/* Form pieces                                                         */
/* ------------------------------------------------------------------ */

export const FormError = ({ message }: { message: string | null }) =>
  message ? (
    <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
      {message}
    </p>
  ) : null;

export const FormSection = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <fieldset className="flex flex-col gap-4">
    <legend className="mb-1 text-sm font-semibold text-ink">{title}</legend>
    {children}
  </fieldset>
);

/** Number input value → number | null (empty and invalid become null). */
export const numOrNull = (v: unknown) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Map pin, latitude, longitude and radius. Click the map to place the pin; the circle shows the radius.
 * Coordinates can also be typed. There is no address search: that needs a geocoding service.
 */
export function LocationFields({
  lat,
  lng,
  radius,
  onPick,
  register,
  errors,
  required,
  radiusHint,
  mapKey,
  readOnly,
}: {
  lat: number | null | undefined;
  lng: number | null | undefined;
  radius: number | null | undefined;
  onPick: (lat: number, lng: number) => void;
  register: { lat: object; lng: object; radius: object };
  errors: { lat?: string; lng?: string; radius?: string };
  required?: boolean;
  radiusHint: string;
  /** Changes when the form is reset, so the map starts on the new values instead of the previous record's. */
  mapKey?: string | number;
  readOnly?: boolean;
}) {
  const has = typeof lat === 'number' && typeof lng === 'number' && !Number.isNaN(lat) && !Number.isNaN(lng);
  const r = typeof radius === 'number' && radius >= RADIUS_MIN ? radius : 0;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <MapView
          key={mapKey}
          ariaLabel={has ? `Map: pin at ${lat}, ${lng}${readOnly ? '' : '. Click elsewhere to move it.'}` : readOnly ? 'Map: no position set' : 'Map: click to place the pin'}
          height={220}
          markers={has ? [{ id: 'pin', position: [lat, lng], title: 'Selected position', tone: 'info' }] : []}
          circles={has && r ? [{ id: 'radius', center: [lat, lng], radiusMeters: r }] : []}
          onMapClick={readOnly ? undefined : ([a, b]) => onPick(round6(a), round6(b))}
        />
        {!readOnly && (
          <p className="mt-1 flex items-center gap-1 text-xs text-ink-muted">
            <Crosshair aria-hidden className="h-3.5 w-3.5" />
            Click the map to place the pin, or type the coordinates.
          </p>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <TextField label="Latitude" type="number" step="any" required={required} error={errors.lat} {...register.lat} />
        <TextField label="Longitude" type="number" step="any" required={required} error={errors.lng} {...register.lng} />
        <TextField label="Radius (metres)" type="number" min={RADIUS_MIN} max={RADIUS_MAX} step={1} required hint={radiusHint} error={errors.radius} {...register.radius} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Map view (list beside a map)                                        */
/* ------------------------------------------------------------------ */

export function PlacesMap({
  data,
  loading,
  error,
  onRetry,
  noun,
  onOpen,
  tone = 'info',
}: {
  data: MapPointsDTO | undefined;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  /** Plural, lower case: "clients". */
  noun: string;
  onOpen: (id: string) => void;
  tone?: MapMarker['tone'];
}) {
  const [selected, setSelected] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const points = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (data?.points ?? []).filter((p) => !s || p.name.toLowerCase().includes(s) || p.address?.toLowerCase().includes(s));
  }, [data, search]);
  const markers = useMemo<MapMarker[]>(
    () =>
      (data?.points ?? []).map((p) => ({
        id: p.id,
        position: [p.lat, p.lng],
        title: p.name,
        tone,
        popup: (
          <div className="flex flex-col gap-1 text-sm">
            <strong>{p.name}</strong>
            {p.kind && <span>{p.kind}</span>}
            {p.address && <span className="text-ink-muted">{p.address}</span>}
            <button type="button" className="mt-1 self-start font-medium text-primary hover:underline" onClick={() => onOpen(p.id)}>
              Open details
            </button>
          </div>
        ),
      })),
    [data, tone, onOpen],
  );
  const circles = useMemo(() => (data?.points ?? []).filter((p) => p.id === selected).map((p) => ({ id: p.id, center: [p.lat, p.lng] as [number, number], radiusMeters: p.radius })), [data, selected]);

  if (error && !data)
    return (
      <Card>
        <ErrorState onRetry={onRetry} description={error.message} />
      </Card>
    );
  if (loading && !data) return <Skeleton className="h-[620px] w-full rounded-card" />;
  const notes = [
    data && data.total > data.points.length ? `Showing the first ${data.points.length} of ${data.total} ${noun}. Narrow the search or filters to see the rest.` : null,
    data?.withoutLocation ? `${data.withoutLocation} ${data.withoutLocation === 1 ? noun.replace(/s$/, '') : noun} without a map position ${data.withoutLocation === 1 ? 'is' : 'are'} not shown.` : null,
  ].filter(Boolean);

  return (
    <Card className="flex flex-col overflow-hidden lg:h-[620px] lg:flex-row">
      <div className="flex max-h-[320px] min-h-0 flex-col border-b border-line lg:max-h-none lg:w-[320px] lg:shrink-0 lg:border-b-0 lg:border-r">
        <div className="border-b border-line-subtle p-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Find on map…" label={`Find ${noun} on the map`} />
          <p className="mt-2 text-xs text-ink-muted" aria-live="polite">
            {points.length} of {data?.points.length ?? 0} {noun} on the map
          </p>
        </div>
        {points.length === 0 ? (
          <EmptyState compact title={data?.points.length ? 'No one matches' : `No ${noun} to show`} icon={<MapPin />} />
        ) : (
          <ul className="scrollbar-thin flex-1 overflow-auto" aria-label={`${noun} on the map`}>
            {points.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => setSelected(p.id)}
                  onDoubleClick={() => onOpen(p.id)}
                  aria-pressed={p.id === selected}
                  className={cn('flex w-full flex-col items-start gap-0.5 border-b border-line-subtle px-3 py-2 text-left text-sm hover:bg-gray-50', p.id === selected && 'bg-primary/10')}
                >
                  <span className="font-medium">{p.name}</span>
                  <span className="text-xs text-ink-muted">{[p.kind, p.address].filter(Boolean).join(' · ') || '—'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-3">
        {notes.map((n) => (
          <p key={n} className="rounded-md bg-info-soft px-3 py-2 text-sm text-info-ink">
            {n}
          </p>
        ))}
        <div className="h-[400px] lg:h-auto lg:min-h-0 lg:flex-1">
          <MapView ariaLabel={`Map of ${points.length} ${noun}`} height="100%" markers={markers} circles={circles} selectedId={selected} onMarkerClick={setSelected} />
        </div>
        {selected && (
          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={() => onOpen(selected)}>
              Open selected
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Bulk results and dialogs                                            */
/* ------------------------------------------------------------------ */

/** Toast text for a bulk result: "3 clients moved to sites", plus the skipped ones. */
export function bulkMessage(r: PlaceBulkResult, singular: string, plural: string, verb: string) {
  const title = r.done === 0 ? `No ${plural} ${verb}` : `${r.done} ${r.done === 1 ? singular : plural} ${verb}`;
  const skipped = r.skipped.length ? `Skipped ${r.skipped.length}: ${r.skipped.slice(0, 3).map((s) => `${s.name} (${s.reason.toLowerCase()})`).join(', ')}${r.skipped.length > 3 ? '…' : ''}` : undefined;
  return { title, description: skipped };
}

const NO_TYPE = '__none__';

/** Choose a site type, then run the move/convert. */
export function SiteTypeDialog({
  open,
  title,
  message,
  confirmLabel,
  siteTypes,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  siteTypes: { id: string; name: string }[];
  onClose: () => void;
  onConfirm: (siteTypeId: string | null) => Promise<void>;
}) {
  const [type, setType] = useState(NO_TYPE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(type === NO_TYPE ? null : type);
      setType(NO_TYPE);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={title}
      dismissible={!busy}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void run()} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={error} />
        <p className="text-sm text-ink-muted">{message}</p>
        <Select label="Site type" value={type} onValueChange={setType} options={[{ value: NO_TYPE, label: 'No site type' }, ...siteTypes.map((t) => ({ value: t.id, label: t.name }))]} hint="Site types are managed in Settings → Site Types." />
      </div>
    </Modal>
  );
}

/** Choose a geofence purpose, then convert. */
export function PurposeDialog({ open, count, onClose, onConfirm }: { open: boolean; count: number; onClose: () => void; onConfirm: (purpose: GeofencePurpose) => Promise<void> }) {
  const [purpose, setPurpose] = useState<GeofencePurpose>('notification');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(purpose);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={count === 1 ? 'Convert this site to a geofence?' : `Convert ${count} sites to geofences?`}
      dismissible={!busy}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void run()} loading={busy}>
            Convert
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={error} />
        <p className="text-sm text-ink-muted">Each site becomes a geofence with the same name, position and radius, and is removed from Sites.</p>
        <PurposeField value={purpose} onChange={setPurpose} />
      </div>
    </Modal>
  );
}

export function PurposeField({ value, onChange, error }: { value: GeofencePurpose | undefined; onChange: (p: GeofencePurpose) => void; error?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <RadioGroup<GeofencePurpose>
        name="geofence-purpose"
        label="Purpose"
        direction="column"
        value={value as GeofencePurpose}
        onChange={onChange}
        options={GEOFENCE_PURPOSES.map((p) => ({
          value: p,
          label: (
            <span>
              {GEOFENCE_PURPOSE_LABELS[p]}
              <span className="block text-xs text-ink-muted">{GEOFENCE_PURPOSE_HINTS[p]}</span>
            </span>
          ),
        }))}
      />
      {error && (
        <p role="alert" className="text-xs text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}
