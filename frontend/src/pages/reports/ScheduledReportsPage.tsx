import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Download, History, MoreVertical, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import {
  RANGE_PRESET_LABELS,
  REPORT_FORMAT_LABELS,
  REPORT_RUN_RETENTION_DAYS,
  SCHEDULE_DEFAULT_RANGE,
  SCHEDULE_FREQUENCIES,
  SCHEDULE_FREQUENCY_LABELS,
  WEEKDAYS,
  type RangePreset,
  type ReportFilters,
  type ReportFormat,
  type ReportScheduleDTO,
  type ScheduleFrequency,
} from '@fieldops/shared';
import { Button, ConfirmDialog, DataTable, Drawer, DropdownMenu, EmptyState, IconButton, Modal, RadioGroup, Select, SkeletonText, Switch, TextField, useToast, type ColumnDef } from '@/components/ui';
import { Toolbar } from '@/components/attendance';
import { stamp } from '@/components/orders';
import { EMPTY_FILTERS, errorsOf, fileSize, fittingPreset, FormatField, FormError, frequencyLabel, periodLabel, PresetSelect, ReportFilterFields, RunStatusBadge } from '@/components/reports';
import { usePermissions } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import { downloadRunFile, useCustomReports, useDeleteSchedule, useReportCatalogue, useReportOptions, useReportSchedules, useRunSchedule, useSaveSchedule, useScheduleRuns, useSetScheduleActive } from '@/services/reports';

/* ------------------------------------------------------------------ */
/* Add / edit                                                          */
/* ------------------------------------------------------------------ */

type Source = 'catalogue' | 'custom';
interface FormState {
  name: string;
  source: Source;
  report: string;
  customReportId: string;
  filters: ReportFilters;
  range: RangePreset;
  format: ReportFormat;
  frequency: ScheduleFrequency;
  weekday: string;
  monthDay: string;
  time: string;
  active: boolean;
}

const blank: FormState = { name: '', source: 'catalogue', report: '', customReportId: '', filters: EMPTY_FILTERS, range: 'yesterday', format: 'xlsx', frequency: 'daily', weekday: '1', monthDay: '1', time: '08:00', active: true };

const fromSchedule = (s: ReportScheduleDTO): FormState => ({
  name: s.name,
  source: s.customReport ? 'custom' : 'catalogue',
  report: s.customReport ? '' : s.report,
  customReportId: s.customReport?.id ?? '',
  filters: { teamId: s.teamId, employeeId: s.employeeId, status: s.status },
  range: s.range,
  format: s.format,
  frequency: s.frequency,
  weekday: String(s.weekday ?? 1),
  monthDay: String(s.monthDay ?? 1),
  time: s.time,
  active: s.active,
});

function ScheduleModal({ open, editing, onClose }: { open: boolean; editing: ReportScheduleDTO | null; onClose: () => void }) {
  const toast = useToast();
  const catalogue = useReportCatalogue();
  const custom = useCustomReports();
  const options = useReportOptions();
  const save = useSaveSchedule();
  const [f, setF] = useState<FormState>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    setF(editing ? fromSchedule(editing) : blank);
    setErrors({});
  }, [open, editing]);

  const runnable = (catalogue.data ?? []).filter((d) => !d.unavailable);
  const customReports = (custom.data?.reports ?? []).filter((r) => r.canRun);
  const def = f.source === 'catalogue' ? runnable.find((d) => d.key === f.report) : runnable.find((d) => d.key === customReports.find((c) => c.id === f.customReportId)?.report);
  const set = (patch: Partial<FormState>) => setF((cur) => ({ ...cur, ...patch }));

  const submit = async () => {
    setErrors({});
    try {
      const input = {
        name: f.name,
        report: f.source === 'catalogue' ? f.report || null : null,
        customReportId: f.source === 'custom' ? f.customReportId || null : null,
        ...(f.source === 'catalogue' ? f.filters : EMPTY_FILTERS),
        range: f.range,
        format: f.format,
        frequency: f.frequency,
        weekday: f.frequency === 'weekly' ? Number(f.weekday) : null,
        monthDay: f.frequency === 'monthly' ? Number(f.monthDay) : null,
        time: f.time,
        active: f.active,
      };
      const s = await save.mutateAsync({ id: editing?.id, input });
      toast.success(editing ? 'Schedule saved' : 'Schedule added', s.nextRunAt ? `Next run ${stamp(s.nextRunAt)}` : 'Paused');
      onClose();
    } catch (e) {
      setErrors(errorsOf(e));
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      title={editing ? 'Edit schedule' : 'Add schedule'}
      description={`Runs as you, with your access at run time. Files are kept in the run history for ${REPORT_RUN_RETENTION_DAYS} days.`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending}>
            {editing ? 'Save' : 'Add Schedule'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={errors.form} />
        <TextField label="Schedule name" required maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} error={errors.name} />
        <RadioGroup<Source>
          name="schedule-source"
          label="Report"
          value={f.source}
          onChange={(source) => set({ source })}
          options={[
            { value: 'catalogue', label: 'From the report list' },
            { value: 'custom', label: 'A custom report', disabled: !customReports.length },
          ]}
        />
        {f.source === 'catalogue' ? (
          <Select
            label="Report"
            required
            placeholder="Choose a report"
            value={f.report || undefined}
            onValueChange={(report) => {
              const d = runnable.find((x) => x.key === report);
              set({ report, filters: EMPTY_FILTERS, range: fittingPreset(d, f.range) });
            }}
            options={runnable.map((d) => ({ value: d.key, label: d.title }))}
            error={errors.report}
          />
        ) : (
          <Select
            label="Custom report"
            required
            placeholder="Choose a custom report"
            value={f.customReportId || undefined}
            onValueChange={(customReportId) => {
              const c = customReports.find((x) => x.id === customReportId);
              set({ customReportId, range: fittingPreset(runnable.find((d) => d.key === c?.report), f.range) });
            }}
            options={customReports.map((c) => ({ value: c.id, label: `${c.name} (${c.reportTitle})` }))}
            error={errors.report}
            hint="Its saved columns and filters apply."
          />
        )}
        {f.source === 'catalogue' && def && <ReportFilterFields def={def} value={f.filters} onChange={(filters) => set({ filters })} options={options.data} errors={errors} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <Select<ScheduleFrequency>
            label="Frequency"
            required
            value={f.frequency}
            onValueChange={(frequency) => set({ frequency, range: editing ? f.range : fittingPreset(def, SCHEDULE_DEFAULT_RANGE[frequency]) })}
            options={SCHEDULE_FREQUENCIES.map((x) => ({ value: x, label: SCHEDULE_FREQUENCY_LABELS[x] }))}
          />
          {f.frequency === 'weekly' && <Select label="Day of the week" required value={f.weekday} onValueChange={(weekday) => set({ weekday })} options={WEEKDAYS.map((d, i) => ({ value: String(i), label: d }))} error={errors.weekday} />}
          {f.frequency === 'monthly' && (
            <Select
              label="Day of the month"
              required
              value={f.monthDay}
              onValueChange={(monthDay) => set({ monthDay })}
              options={Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
              hint={Number(f.monthDay) > 28 ? 'Shorter months run on their last day.' : undefined}
              error={errors.monthDay}
            />
          )}
          <TextField label="Time" type="time" required value={f.time} onChange={(e) => set({ time: e.target.value })} error={errors.time} hint="Company time zone." />
          <PresetSelect def={def} value={f.range} onChange={(range) => set({ range })} error={errors.range} label="Period covered" />
        </div>
        <FormatField value={f.format} onChange={(format) => set({ format })} />
        <Switch checked={f.active} onCheckedChange={(active) => set({ active })} label="Active" />
        <p className="rounded-md border border-line px-3 py-2 text-sm text-ink-muted">Email delivery is not configured for this workspace. Download each run’s file from the schedule’s run history.</p>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Run history                                                         */
/* ------------------------------------------------------------------ */

function RunsDrawer({ schedule, onClose }: { schedule: ReportScheduleDTO | null; onClose: () => void }) {
  const toast = useToast();
  const runs = useScheduleRuns(schedule?.id);
  const run = useRunSchedule();
  const runNow = async () => {
    if (!schedule) return;
    try {
      const r = await run.mutateAsync(schedule.id);
      if (r.status === 'succeeded') toast.success('Report generated', `${r.rowCount} row${r.rowCount === 1 ? '' : 's'}`);
      else toast.error('The run failed', r.error ?? undefined);
    } catch (e) {
      toast.error('Could not run the schedule', e instanceof ApiError ? e.message : undefined);
    }
  };
  return (
    <Drawer
      open={!!schedule}
      onOpenChange={(o) => !o && onClose()}
      title={schedule ? `Run history: ${schedule.name}` : 'Run history'}
      description={`Files are kept for ${REPORT_RUN_RETENTION_DAYS} days.`}
      width={520}
      footer={
        schedule?.canManage ? (
          <Button leftIcon={<Play />} onClick={() => void runNow()} loading={run.isPending}>
            Run Now
          </Button>
        ) : undefined
      }
    >
      {runs.isPending ? (
        <SkeletonText lines={6} />
      ) : !runs.data?.length ? (
        <EmptyState compact title="No runs yet" description={schedule?.nextRunAt ? `The first run is due ${stamp(schedule.nextRunAt)}.` : 'This schedule is paused.'} />
      ) : (
        <ul className="flex flex-col divide-y divide-line" aria-label="Runs">
          {runs.data.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
              <div className="min-w-0 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <RunStatusBadge status={r.status} />
                  <span className="text-ink-muted">{r.trigger === 'manual' ? 'Run now' : 'Scheduled'}</span>
                </p>
                <p className="mt-1">
                  {stamp(r.startedAt)} · Period {periodLabel(r.from, r.to)}
                </p>
                {r.status === 'succeeded' && (
                  <p className="text-ink-muted">
                    {r.rowCount} row{r.rowCount === 1 ? '' : 's'} · {fileSize(r.size)}
                    {!r.downloadable && ' · File no longer kept'}
                  </p>
                )}
                {r.error && <p className="text-danger-ink">{r.error}</p>}
              </div>
              {r.downloadable && (
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<Download />}
                  onClick={() => void downloadRunFile(schedule!.id, r).catch((e) => toast.error('Download failed', e instanceof ApiError ? e.message : undefined))}
                  aria-label={`Download the file from ${stamp(r.startedAt)}`}
                >
                  Download
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Drawer>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function ScheduledReportsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const q = useReportSchedules();
  const setActive = useSetScheduleActive();
  const remove = useDeleteSchedule();
  const run = useRunSchedule();
  const [form, setForm] = useState<{ editing: ReportScheduleDTO | null } | null>(null);
  const [history, setHistory] = useState<ReportScheduleDTO | null>(null);
  const [deleting, setDeleting] = useState<ReportScheduleDTO | null>(null);
  const canCreate = can('reports:create');
  const showOwner = (q.data ?? []).some((s) => s.owner !== q.data?.[0]?.owner);

  const runNow = async (s: ReportScheduleDTO) => {
    try {
      const r = await run.mutateAsync(s.id);
      if (r.status === 'succeeded') toast.success('Report generated', `${s.name}: ${r.rowCount} row${r.rowCount === 1 ? '' : 's'}. Download it from the run history.`);
      else toast.error('The run failed', r.error ?? undefined);
    } catch (e) {
      toast.error('Could not run the schedule', e instanceof ApiError ? e.message : undefined);
    }
  };

  const columns = useMemo<ColumnDef<ReportScheduleDTO>[]>(
    () => [
      { id: 'name', accessorFn: (r) => r.name, header: 'Report Name', minSize: 180, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
      { id: 'report', header: 'Report', enableSorting: false, cell: ({ row }) => (row.original.customReport ? `${row.original.customReport.name} (custom)` : row.original.reportTitle) },
      { id: 'frequency', header: 'Frequency', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{frequencyLabel(row.original)}</span> },
      { id: 'period', header: 'Period Covered', enableSorting: false, cell: ({ row }) => RANGE_PRESET_LABELS[row.original.range] },
      { id: 'format', header: 'Format', enableSorting: false, cell: ({ row }) => REPORT_FORMAT_LABELS[row.original.format] },
      { id: 'next', header: 'Next Run', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{row.original.nextRunAt ? stamp(row.original.nextRunAt) : 'Paused'}</span> },
      {
        id: 'last',
        header: 'Last Run',
        enableSorting: false,
        cell: ({ row }) => {
          const l = row.original.lastRun;
          return l ? (
            <span className="flex flex-wrap items-center gap-1.5" title={l.error ?? undefined}>
              <RunStatusBadge status={l.status} />
              <span className="whitespace-nowrap text-xs text-ink-muted">{stamp(l.startedAt)}</span>
            </span>
          ) : (
            '—'
          );
        },
      },
      ...(showOwner ? [{ id: 'owner', header: 'Created By', enableSorting: false, cell: ({ row }: { row: { original: ReportScheduleDTO } }) => row.original.owner } as ColumnDef<ReportScheduleDTO>] : []),
      {
        id: 'active',
        header: 'Active',
        enableSorting: false,
        cell: ({ row }) => (
          <div onClick={(e) => e.stopPropagation()}>
            <Switch
              ariaLabel={`${row.original.active ? 'Pause' : 'Resume'} ${row.original.name}`}
              checked={row.original.active}
              disabled={!row.original.canManage || setActive.isPending}
              onCheckedChange={(active) =>
                void setActive
                  .mutateAsync({ id: row.original.id, active })
                  .then(() => toast.success(active ? 'Schedule resumed' : 'Schedule paused', row.original.name))
                  .catch((e) => toast.error('Could not change the schedule', e instanceof ApiError ? e.message : undefined))
              }
            />
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        size: 52,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const s = row.original;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${s.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  { label: 'Run history', icon: <History />, onSelect: () => setHistory(s) },
                  ...(s.canManage
                    ? [
                        { label: 'Run now', icon: <Play />, onSelect: () => void runNow(s) },
                        { label: 'Edit', icon: <Pencil />, onSelect: () => setForm({ editing: s }) },
                        { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(s) },
                      ]
                    : []),
                ]}
              />
            </div>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showOwner, setActive.isPending],
  );

  return (
    <>
      <Toolbar title="Scheduled Reports" count={q.data?.length}>
        {canCreate && (
          <Button leftIcon={<Plus />} onClick={() => setForm({ editing: null })}>
            Add
          </Button>
        )}
      </Toolbar>
      <p className="rounded-card border border-line bg-white px-4 py-2 text-sm text-ink-muted">
        Schedules run in the company time zone. Email delivery is not configured, so each run’s file is kept in its run history for {REPORT_RUN_RETENTION_DAYS} days.
      </p>
      <DataTable
        caption="Scheduled reports"
        columns={columns}
        data={q.data ?? []}
        getRowId={(r) => r.id}
        onRowClick={(r) => setHistory(r)}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        pageSize={20}
        emptyTitle="No scheduled reports"
        emptyDescription={canCreate ? 'Add a schedule to generate a report daily, weekly or monthly.' : 'Schedules you create appear here.'}
        emptyAction={
          canCreate ? (
            <Button size="sm" variant="outline" leftIcon={<CalendarClock />} onClick={() => setForm({ editing: null })}>
              Add Schedule
            </Button>
          ) : undefined
        }
      />
      <ScheduleModal open={!!form} editing={form?.editing ?? null} onClose={() => setForm(null)} />
      <RunsDrawer schedule={history ? (q.data?.find((s) => s.id === history.id) ?? history) : null} onClose={() => setHistory(null)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete schedule?"
        message={`“${deleting?.name}” and its run history will be deleted.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          await remove.mutateAsync(deleting!.id);
          toast.success('Schedule deleted', deleting!.name);
          setDeleting(null);
        }}
      />
    </>
  );
}
