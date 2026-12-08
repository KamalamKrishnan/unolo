import { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  isMoneyMetric,
  monthPeriod,
  periodLabel,
  quarterPeriod,
  TARGET_METRIC_LABELS,
  TARGET_METRICS,
  TARGET_PERIOD_LABELS,
  TARGET_PERIOD_TYPES,
  TARGET_STATUS_LABELS,
  type TargetAssigneeType,
  type TargetDTO,
  type TargetMetric,
  type TargetPeriodType,
  type TargetStatus,
} from '@fieldops/shared';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { Badge, Button, Combobox, DatePicker, Drawer, ErrorState, Modal, RadioGroup, Select, SkeletonText, TextareaField, TextField, useToast, type BadgeTone } from '@/components/ui';
import { useMoney } from '@/components/orders';
import { ApiError } from '@/services/api';
import { useSaveTarget, useTarget, useTargetOptions } from '@/services/targets';

/* ---------------- Display ---------------- */

export const STATUS_TONE: Record<TargetStatus, BadgeTone> = { upcoming: 'neutral', in_progress: 'info', achieved: 'success', missed: 'danger' };

export function TargetStatusBadge({ t }: { t: Pick<TargetDTO, 'status' | 'onTrack'> }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone={STATUS_TONE[t.status]}>{TARGET_STATUS_LABELS[t.status]}</Badge>
      {t.onTrack !== null && <Badge tone={t.onTrack ? 'success' : 'warning'} variant="outline">{t.onTrack ? 'On track' : 'Behind'}</Badge>}
    </span>
  );
}

/** Formats a target value or achievement for its metric. */
export function useTargetValue() {
  const money = useMoney();
  return (metric: TargetMetric, v: string) => (isMoneyMetric(metric) ? money(v) : formatNumber(Number(v)));
}

/** Progress against the target, with a marker for the share of the period that has passed. */
export function TargetProgress({ t, compact }: { t: Pick<TargetDTO, 'progressPct' | 'elapsedPct' | 'status' | 'name'>; compact?: boolean }) {
  const width = Math.min(100, t.progressPct);
  const bar = t.status === 'achieved' ? 'bg-success' : t.status === 'missed' ? 'bg-danger' : 'bg-primary';
  return (
    <div className={cn('flex items-center gap-2', compact ? 'min-w-[140px]' : 'w-full')}>
      <div
        role="progressbar"
        aria-label={`Progress of ${t.name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(width)}
        aria-valuetext={`${t.progressPct}% achieved, ${t.elapsedPct}% of the period passed`}
        className="relative h-2 flex-1 overflow-hidden rounded-full bg-gray-100"
      >
        <div className={cn('h-full rounded-full', bar)} style={{ width: `${width}%` }} />
        {t.status === 'in_progress' && <div aria-hidden className="absolute inset-y-0 w-0.5 bg-ink/50" style={{ left: `calc(${t.elapsedPct}% - 1px)` }} title="Time elapsed" />}
      </div>
      <span className="w-12 shrink-0 text-right text-xs font-medium tabular-nums text-ink">{t.progressPct}%</span>
    </div>
  );
}

export const assigneeName = (t: Pick<TargetDTO, 'employee' | 'team'>) => t.employee?.name ?? t.team?.name ?? '—';

/* ---------------- Form ---------------- */

const toKey = (d: Date) => format(d, 'yyyy-MM-dd');
const fromKey = (k: string) => new Date(`${k}T00:00:00`);

/** Months and quarters from a year back to a year ahead of today. */
function periodChoices(today: string, type: 'month' | 'quarter') {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const out: { value: string; label: string }[] = [];
  const seen = new Set<string>();
  for (let i = -12; i <= 12; i++) {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    const key = d.toISOString().slice(0, 10);
    const p = type === 'month' ? monthPeriod(key) : quarterPeriod(key);
    if (seen.has(p.startDate)) continue;
    seen.add(p.startDate);
    out.push({ value: p.startDate, label: periodLabel({ periodType: type, ...p }) });
  }
  return out;
}

interface FormState {
  name: string;
  description: string;
  metric: TargetMetric;
  assigneeType: TargetAssigneeType;
  employeeId: string;
  teamId: string;
  periodType: TargetPeriodType;
  startDate: string;
  endDate: string;
  targetValue: string;
}

function initial(t: TargetDTO | null, today: string): FormState {
  if (t)
    return {
      name: t.name,
      description: t.description ?? '',
      metric: t.metric,
      assigneeType: t.assigneeType,
      employeeId: t.employee?.id ?? '',
      teamId: t.team?.id ?? '',
      periodType: t.periodType,
      startDate: t.startDate,
      endDate: t.endDate,
      targetValue: t.targetValue,
    };
  return { name: '', description: '', metric: 'order_value', assigneeType: 'employee', employeeId: '', teamId: '', periodType: 'month', ...monthPeriod(today), targetValue: '' };
}

export function TargetFormModal({ open, target, onClose }: { open: boolean; target: TargetDTO | null; onClose: () => void }) {
  const options = useTargetOptions();
  const save = useSaveTarget();
  const toast = useToast();
  const today = options.data?.today ?? format(new Date(), 'yyyy-MM-dd');
  const [f, setF] = useState<FormState>(() => initial(target, today));
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (open) {
      setF(initial(target, today));
      setErrors({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target?.id]);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setF((s) => ({ ...s, [k]: v }));
    setErrors((e) => ({ ...e, [k]: '' }));
  };
  const setPeriodType = (p: TargetPeriodType) => {
    const base = p === 'month' ? monthPeriod(f.startDate) : p === 'quarter' ? quarterPeriod(f.startDate) : { startDate: f.startDate, endDate: f.endDate };
    setF((s) => ({ ...s, periodType: p, ...base }));
  };
  const choices = useMemo(() => (f.periodType === 'custom' ? [] : periodChoices(today, f.periodType)), [today, f.periodType]);
  const periodOptions = choices.some((c) => c.value === f.startDate) || f.periodType === 'custom' ? choices : [{ value: f.startDate, label: periodLabel(f) }, ...choices];

  const submit = () => {
    const errs: Record<string, string> = {};
    if (f.name.trim().length < 2) errs.name = 'Name must be at least 2 characters';
    if (f.assigneeType === 'employee' && !f.employeeId) errs.employeeId = 'Choose an employee';
    if (f.assigneeType === 'team' && !f.teamId) errs.teamId = 'Choose a team';
    if (!f.targetValue.trim()) errs.targetValue = 'Enter a target';
    if (Object.keys(errs).length) return setErrors(errs);
    save.mutate(
      {
        id: target?.id,
        input: {
          name: f.name,
          description: f.description,
          metric: f.metric,
          assigneeType: f.assigneeType,
          employeeId: f.assigneeType === 'employee' ? f.employeeId : null,
          teamId: f.assigneeType === 'team' ? f.teamId : null,
          periodType: f.periodType,
          startDate: f.startDate,
          endDate: f.endDate,
          targetValue: f.targetValue.trim(),
        },
      },
      {
        onSuccess: () => {
          toast.success(target ? 'Target saved' : 'Target created');
          onClose();
        },
        onError: (e) => {
          if (e.fields) setErrors(e.fields);
          else toast.error('Could not save the target', e instanceof ApiError ? e.message : undefined);
        },
      },
    );
  };

  const money = isMoneyMetric(f.metric);
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      dismissible={!save.isPending}
      size="lg"
      title={target ? 'Edit Target' : 'Create Target'}
      description="Progress is calculated automatically from orders, payments and tasks recorded in the app."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={submit} loading={save.isPending}>
            {target ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      {options.isError ? (
        <ErrorState compact title="Could not load employees and teams" onRetry={() => void options.refetch()} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Name" required maxLength={100} value={f.name} onChange={(e) => set('name', e.target.value)} error={errors.name} containerClassName="sm:col-span-2" placeholder="e.g. December sales" />
          <Select
            label="Metric"
            required
            value={f.metric}
            onValueChange={(v) => set('metric', v)}
            options={TARGET_METRICS.map((m) => ({ value: m, label: TARGET_METRIC_LABELS[m] }))}
            error={errors.metric}
          />
          <TextField
            label={money ? 'Target amount' : 'Target count'}
            required
            inputMode={money ? 'decimal' : 'numeric'}
            value={f.targetValue}
            onChange={(e) => set('targetValue', e.target.value)}
            error={errors.targetValue}
            hint={money ? 'Amount in the company currency' : 'A whole number'}
          />
          <div className="sm:col-span-2">
            <RadioGroup
              name="assigneeType"
              label="Assign to"
              value={f.assigneeType}
              onChange={(v) => set('assigneeType', v)}
              options={[
                { value: 'employee', label: 'Employee' },
                { value: 'team', label: 'Team' },
              ]}
            />
          </div>
          {f.assigneeType === 'employee' ? (
            <Combobox
              label="Employee"
              required
              value={f.employeeId || undefined}
              onChange={(v) => set('employeeId', v)}
              options={(options.data?.employees ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})`, keywords: e.code }))}
              placeholder={options.isPending ? 'Loading…' : 'Choose an employee'}
              error={errors.employeeId}
              className="sm:col-span-2"
            />
          ) : (
            <Select
              label="Team"
              required
              value={f.teamId || undefined}
              onValueChange={(v) => set('teamId', v)}
              options={(options.data?.teams ?? []).map((t) => ({ value: t.id, label: t.name }))}
              placeholder={options.isPending ? 'Loading…' : 'Choose a team'}
              error={errors.teamId}
              hint="Counts the team's current members"
              containerClassName="sm:col-span-2"
            />
          )}
          <Select label="Period" required value={f.periodType} onValueChange={setPeriodType} options={TARGET_PERIOD_TYPES.map((p) => ({ value: p, label: TARGET_PERIOD_LABELS[p] }))} />
          {f.periodType === 'custom' ? (
            <div className="grid grid-cols-2 gap-3 sm:col-span-2">
              <DatePicker label="Start date" required value={fromKey(f.startDate)} onChange={(d) => d && set('startDate', toKey(d))} error={errors.startDate} />
              <DatePicker label="End date" required value={fromKey(f.endDate)} onChange={(d) => d && set('endDate', toKey(d))} minDate={fromKey(f.startDate)} error={errors.endDate} />
            </div>
          ) : (
            <Select
              label={f.periodType === 'month' ? 'Month' : 'Quarter'}
              required
              value={f.startDate}
              onValueChange={(v) => setF((s) => ({ ...s, ...(s.periodType === 'month' ? monthPeriod(v) : quarterPeriod(v)) }))}
              options={periodOptions}
              error={errors.startDate}
            />
          )}
          <TextareaField label="Description" maxLength={500} showCount value={f.description} onChange={(e) => set('description', e.target.value)} error={errors.description} containerClassName="sm:col-span-2" rows={2} />
        </div>
      )}
    </Modal>
  );
}

/* ---------------- Detail ---------------- */

export function TargetDrawer({ id, onClose, onEdit }: { id: string | null; onClose: () => void; onEdit?: (t: TargetDTO) => void }) {
  const q = useTarget(id);
  const value = useTargetValue();
  const t = q.data;
  return (
    <Drawer
      open={!!id}
      onOpenChange={(o) => !o && onClose()}
      title={t?.name ?? 'Target'}
      description={t ? `${TARGET_METRIC_LABELS[t.metric]} · ${periodLabel(t)}` : undefined}
      width={520}
      footer={
        t?.canEdit && onEdit ? (
          <Button variant="outline" onClick={() => onEdit(t)}>
            Edit
          </Button>
        ) : undefined
      }
    >
      {q.isPending ? (
        <SkeletonText lines={6} />
      ) : q.isError ? (
        <ErrorState compact title="Could not load the target" onRetry={() => void q.refetch()} />
      ) : (
        t && (
          <div className="space-y-5">
            <section aria-label="Progress" className="space-y-3 rounded-lg border border-line p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-2xl font-semibold tabular-nums">{value(t.metric, t.achieved)}</p>
                <p className="text-sm text-ink-muted">of {value(t.metric, t.targetValue)}</p>
              </div>
              <TargetProgress t={t} />
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-muted">
                <TargetStatusBadge t={t} />
                <span>{t.elapsedPct}% of the period passed</span>
              </div>
            </section>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-ink-muted">Assigned to</dt>
              <dd>
                {assigneeName(t)} {t.employee && <span className="text-ink-muted">({t.employee.code})</span>} {t.team && <span className="text-ink-muted">(team)</span>}
              </dd>
              <dt className="text-ink-muted">Period</dt>
              <dd>
                {TARGET_PERIOD_LABELS[t.periodType]} · {periodLabel({ ...t, periodType: 'custom' })}
              </dd>
              {t.description && (
                <>
                  <dt className="text-ink-muted">Description</dt>
                  <dd className="whitespace-pre-line break-words">{t.description}</dd>
                </>
              )}
              <dt className="text-ink-muted">Created</dt>
              <dd>
                {format(new Date(t.createdAt), 'dd-MM-yyyy')}
                {t.createdBy && ` by ${t.createdBy}`}
              </dd>
            </dl>
            <section aria-label="Contributions">
              <h3 className="mb-2 text-sm font-semibold">{t.team ? 'By team member' : 'Contribution'}</h3>
              {t.contributions.length ? (
                <ul className="divide-y divide-line-subtle rounded-lg border border-line">
                  {t.contributions.map((c) => (
                    <li key={c.employee.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                      <span className="min-w-0 truncate">
                        {c.employee.name} <span className="text-ink-muted">({c.employee.code})</span>
                      </span>
                      <span className="shrink-0 tabular-nums">{value(t.metric, c.achieved)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-muted">This team has no members.</p>
              )}
            </section>
            <p className="text-xs text-ink-muted">
              Counted: {t.metric === 'tasks_completed' ? 'tasks completed in the period' : t.metric === 'collections' ? 'payments recorded in the period on orders that are not rejected or cancelled' : 'orders placed in the period that are pending or approved'}.
            </p>
          </div>
        )
      )}
    </Drawer>
  );
}
