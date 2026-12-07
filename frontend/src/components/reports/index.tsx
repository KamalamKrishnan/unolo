import { useEffect, useState, type ReactNode } from 'react';
import { CalendarCheck, ClipboardList, Download, MapPin, Receipt, ShoppingCart, Plane } from 'lucide-react';
import {
  RANGE_PRESET_DAYS,
  RANGE_PRESET_LABELS,
  RANGE_PRESETS,
  REPORT_FORMAT_LABELS,
  REPORT_FORMATS,
  presetRange,
  WEEKDAYS,
  type RangePreset,
  type ReportDef,
  type ReportFilters,
  type ReportFormat,
  type ReportGroup,
  type ReportOptionsDTO,
  type ReportRunStatus,
  type ReportScheduleDTO,
} from '@fieldops/shared';
import { Badge, Button, DatePicker, Modal, MultiSelect, RadioGroup, Select, useToast } from '@/components/ui';
import { dateToKey, keyLabel, keyToDate, RangeControl } from '@/components/attendance';
import { ApiError } from '@/services/api';

export const REPORT_GROUP_ICONS: Record<ReportGroup, ReactNode> = {
  attendance: <CalendarCheck aria-hidden />,
  location: <MapPin aria-hidden />,
  productivity: <ClipboardList aria-hidden />,
  sales: <ShoppingCart aria-hidden />,
  expenses: <Receipt aria-hidden />,
  leaves: <Plane aria-hidden />,
};

export const EMPTY_FILTERS: ReportFilters = { teamId: [], employeeId: [], status: [] };

/** Field errors from the API, or a general message under "form". */
export function errorsOf(e: unknown): Record<string, string> {
  if (e instanceof ApiError) return e.fields && Object.keys(e.fields).length ? e.fields : { form: e.message };
  return { form: 'Something went wrong. Please try again.' };
}

export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-ink">
      {message}
    </p>
  );
}

/** Team, employee and (when the report has one) status filters. Empty = all. */
export function ReportFilterFields({ def, value, onChange, options, errors = {} }: { def: ReportDef | undefined; value: ReportFilters; onChange: (v: ReportFilters) => void; options: ReportOptionsDTO | undefined; errors?: Record<string, string> }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <MultiSelect label="Teams" placeholder="All teams" value={value.teamId} onChange={(teamId) => onChange({ ...value, teamId })} options={(options?.teams ?? []).map((t) => ({ value: t.id, label: t.name }))} />
        {errors.teamId && <p className="mt-1 text-xs text-danger-ink">{errors.teamId}</p>}
      </div>
      <div>
        <MultiSelect
          label="Employees"
          placeholder="All employees"
          value={value.employeeId}
          onChange={(employeeId) => onChange({ ...value, employeeId })}
          options={(options?.employees ?? []).map((e) => ({ value: e.id, label: e.active ? `${e.name} (${e.code})` : `${e.name} (${e.code}, inactive)` }))}
        />
        {errors.employeeId && <p className="mt-1 text-xs text-danger-ink">{errors.employeeId}</p>}
      </div>
      {def?.statusOptions && (
        <div>
          <MultiSelect label="Status" placeholder="All statuses" searchable={false} value={value.status} onChange={(status) => onChange({ ...value, status })} options={def.statusOptions} />
          {errors.status && <p className="mt-1 text-xs text-danger-ink">{errors.status}</p>}
        </div>
      )}
    </div>
  );
}

export function FormatField({ value, onChange }: { value: ReportFormat; onChange: (v: ReportFormat) => void }) {
  return <RadioGroup name="report-format" label="File format" value={value} onChange={onChange} options={REPORT_FORMATS.map((f) => ({ value: f, label: REPORT_FORMAT_LABELS[f] }))} />;
}

/** Period presets the report can cover. */
export const presetOptions = (def: ReportDef | undefined) =>
  RANGE_PRESETS.filter((p) => !def || def.dateMode === 'asOf' || RANGE_PRESET_DAYS[p] <= def.maxDays).map((p) => ({ value: p, label: RANGE_PRESET_LABELS[p] }));

export function PresetSelect({ def, value, onChange, error, label = 'Period' }: { def: ReportDef | undefined; value: RangePreset; onChange: (v: RangePreset) => void; error?: string; label?: string }) {
  return (
    <Select<RangePreset>
      label={label}
      value={value}
      onValueChange={onChange}
      options={presetOptions(def)}
      error={error}
      hint={def?.dateMode === 'asOf' ? 'As of the last day of the period.' : def ? `This report covers at most ${def.maxDays} day${def.maxDays === 1 ? '' : 's'}.` : undefined}
    />
  );
}

/** A preset the report can cover: the given one if it fits, otherwise the longest one that does. */
export function fittingPreset(def: ReportDef | undefined, preferred: RangePreset): RangePreset {
  const options = presetOptions(def).map((o) => o.value);
  return options.includes(preferred) ? preferred : (options.filter((p) => p !== 'today').pop() ?? 'today');
}

export const frequencyLabel = (s: Pick<ReportScheduleDTO, 'frequency' | 'weekday' | 'monthDay' | 'time'>) =>
  s.frequency === 'daily' ? `Daily at ${s.time}` : s.frequency === 'weekly' ? `Every ${WEEKDAYS[s.weekday ?? 1]} at ${s.time}` : `Monthly on day ${s.monthDay} at ${s.time}`;

const RUN_TONES: Record<ReportRunStatus, 'success' | 'danger' | 'info'> = { succeeded: 'success', failed: 'danger', running: 'info' };
const RUN_LABELS: Record<ReportRunStatus, string> = { succeeded: 'Succeeded', failed: 'Failed', running: 'Running' };
export const RunStatusBadge = ({ status }: { status: ReportRunStatus }) => (
  <Badge tone={RUN_TONES[status]} dot>
    {RUN_LABELS[status]}
  </Badge>
);

export const fileSize = (n: number | null) => (n === null ? '—' : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
export const periodLabel = (from: string, to: string) => (from === to ? keyLabel(from) : `${keyLabel(from)} – ${keyLabel(to)}`);

/* ------------------------------------------------------------------ */
/* Download dialog (catalogue and custom reports)                      */
/* ------------------------------------------------------------------ */

export interface DownloadRequest {
  from: string;
  to: string;
  format: ReportFormat;
  filters: ReportFilters;
}

/**
 * Period, filters and format, then the file. `fixedFilters` (custom reports) hides the filter fields:
 * the saved filters apply.
 */
export function DownloadReportModal({
  def,
  title,
  open,
  onClose,
  options,
  initial,
  fixedFilters,
  onDownload,
}: {
  def: ReportDef | undefined;
  title: string;
  open: boolean;
  onClose: () => void;
  options: ReportOptionsDTO | undefined;
  initial: { preset: RangePreset; format: ReportFormat; filters?: ReportFilters };
  fixedFilters?: boolean;
  onDownload: (r: DownloadRequest) => Promise<void>;
}) {
  const toast = useToast();
  const today = options?.today ?? dateToKey(new Date());
  const [range, setRange] = useState(() => presetRange(fittingPreset(def, initial.preset), today));
  const [format, setFormat] = useState<ReportFormat>(initial.format);
  const [filters, setFilters] = useState<ReportFilters>(initial.filters ?? EMPTY_FILTERS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRange(presetRange(fittingPreset(def, initial.preset), today));
    setFormat(initial.format);
    setFilters(initial.filters ?? EMPTY_FILTERS);
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, def?.key, today]);

  const submit = async () => {
    setErrors({});
    setBusy(true);
    try {
      await onDownload({ from: def?.dateMode === 'asOf' ? range.to : range.from, to: range.to, format, filters });
      toast.success('Report downloaded', title);
      onClose();
    } catch (e) {
      setErrors(errorsOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={title}
      description={def?.description}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button leftIcon={<Download />} onClick={() => void submit()} loading={busy}>
            Download
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={errors.form ?? errors.report} />
        {def?.dateMode === 'asOf' ? (
          <DatePicker label="As of" required value={keyToDate(range.to)} maxDate={keyToDate(today)} onChange={(d) => d && setRange({ from: dateToKey(d), to: dateToKey(d) })} error={errors.to} />
        ) : (
          <div>
            <p className="mb-1 text-sm font-medium text-ink">
              Period <span className="font-normal text-ink-muted">(at most {def?.maxDays ?? 31} days)</span>
            </p>
            <RangeControl label="Report period" from={range.from} to={range.to} today={today} maxDays={def?.maxDays ?? 31} allowFuture={def?.key === 'tasks'} onChange={setRange} />
            {(errors.to || errors.from) && <p className="mt-1 text-xs text-danger-ink">{errors.to ?? errors.from}</p>}
          </div>
        )}
        {fixedFilters ? (
          <p className="text-sm text-ink-muted">The report’s saved columns and filters apply. Rows are limited to the people you can see.</p>
        ) : (
          <ReportFilterFields def={def} value={filters} onChange={setFilters} options={options} errors={errors} />
        )}
        <FormatField value={format} onChange={setFormat} />
      </div>
    </Modal>
  );
}
