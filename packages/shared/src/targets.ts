import { z } from 'zod';
import { listQuerySchema, type Option } from './organization.js';
import type { EmployeeRef } from './attendance.js';
import { compareMoney, fromMinor, toMinor, type Money } from './orders.js';

/**
 * Targets (Inferred: the reference tenant had no targets). A target is a goal for one employee or one
 * team over a period, on a metric the app already records. Achievement is computed from live data,
 * never typed in:
 *  - Order value / Orders placed: orders placed in the period that are pending or approved
 *  - Collections: payments recorded in the period on orders that are not rejected or cancelled
 *  - Tasks completed: tasks completed in the period
 * A team target counts the team's current members.
 */
export const TARGET_METRICS = ['order_value', 'order_count', 'collections', 'tasks_completed'] as const;
export type TargetMetric = (typeof TARGET_METRICS)[number];

export const TARGET_METRIC_LABELS: Record<TargetMetric, string> = {
  order_value: 'Order value',
  order_count: 'Orders placed',
  collections: 'Collections',
  tasks_completed: 'Tasks completed',
};

/** Money metrics are compared as decimal strings; the others are whole numbers. */
export const MONEY_METRICS: readonly TargetMetric[] = ['order_value', 'collections'];
export const isMoneyMetric = (m: TargetMetric) => MONEY_METRICS.includes(m);

export const TARGET_PERIOD_TYPES = ['month', 'quarter', 'custom'] as const;
export type TargetPeriodType = (typeof TARGET_PERIOD_TYPES)[number];
export const TARGET_PERIOD_LABELS: Record<TargetPeriodType, string> = { month: 'Monthly', quarter: 'Quarterly', custom: 'Custom' };

/** Computed, never stored. */
export const TARGET_STATUSES = ['upcoming', 'in_progress', 'achieved', 'missed'] as const;
export type TargetStatus = (typeof TARGET_STATUSES)[number];
export const TARGET_STATUS_LABELS: Record<TargetStatus, string> = { upcoming: 'Upcoming', in_progress: 'In progress', achieved: 'Achieved', missed: 'Missed' };

export const TARGET_ASSIGNEE_TYPES = ['employee', 'team'] as const;
export type TargetAssigneeType = (typeof TARGET_ASSIGNEE_TYPES)[number];

export const MAX_TARGET_DAYS = 366;
export const MAX_TARGET_COUNT = 1_000_000;

/* ------------------------------------------------------------------ */
/* Periods                                                             */
/* ------------------------------------------------------------------ */

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The month containing a date ("2026-12-07" → 1st to 31st December). */
export function monthPeriod(dateKey: string) {
  const [y, m] = dateKey.split('-').map(Number) as [number, number];
  return { startDate: `${y}-${pad(m)}-01`, endDate: `${y}-${pad(m)}-${pad(lastDay(y, m))}` };
}

/** The calendar quarter containing a date. */
export function quarterPeriod(dateKey: string) {
  const [y, m] = dateKey.split('-').map(Number) as [number, number];
  const first = Math.floor((m - 1) / 3) * 3 + 1;
  return { startDate: `${y}-${pad(first)}-01`, endDate: `${y}-${pad(first + 2)}-${pad(lastDay(y, first + 2))}` };
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** "Dec 2026", "Q4 2026" or "01 Dec 2026 – 15 Dec 2026" style label (dates as given). */
export function periodLabel(t: { periodType: TargetPeriodType; startDate: string; endDate: string }) {
  const [y, m] = t.startDate.split('-').map(Number) as [number, number];
  if (t.periodType === 'month') return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
  if (t.periodType === 'quarter') return `Q${Math.floor((m - 1) / 3) + 1} ${y}`;
  const f = (k: string) => `${k.slice(8, 10)}-${k.slice(5, 7)}-${k.slice(0, 4)}`;
  return `${f(t.startDate)} – ${f(t.endDate)}`;
}

/* ------------------------------------------------------------------ */
/* Progress                                                            */
/* ------------------------------------------------------------------ */

/** Achieved as a percentage of the target, one decimal (can exceed 100). */
export function progressPct(metric: TargetMetric, achieved: string, target: string) {
  if (isMoneyMetric(metric)) {
    const t = toMinor(target);
    return t === 0n ? 0 : Number((toMinor(achieved) * 1000n) / t) / 10;
  }
  const t = Number(target);
  return t === 0 ? 0 : Math.floor((Number(achieved) * 1000) / t) / 10;
}

export const isAchieved = (metric: TargetMetric, achieved: string, target: string) =>
  isMoneyMetric(metric) ? compareMoney(achieved, target) >= 0 : Number(achieved) >= Number(target);

/** Share of the period elapsed by `today` (inclusive), 0–100. */
export function elapsedPct(startDate: string, endDate: string, today: string) {
  if (today < startDate) return 0;
  if (today >= endDate) return 100;
  return Math.round((daysBetween(startDate, today) / daysBetween(startDate, endDate)) * 1000) / 10;
}

export function targetStatus(metric: TargetMetric, achieved: string, target: string, startDate: string, endDate: string, today: string): TargetStatus {
  if (isAchieved(metric, achieved, target)) return 'achieved';
  if (today < startDate) return 'upcoming';
  if (today > endDate) return 'missed';
  return 'in_progress';
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

const date = z.iso.date('Use a valid date');
const MONEY_RE = /^\d{1,10}(\.\d{1,2})?$/;

export const targetInputSchema = z
  .object({
    name: z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').min(2, 'Name must be at least 2 characters').max(100, 'Name must be 100 characters or fewer'),
    description: z
      .string()
      .trim()
      .max(500, 'Description must be 500 characters or fewer')
      .nullish()
      .transform((v) => v || null),
    metric: z.enum(TARGET_METRICS, 'Choose a metric'),
    assigneeType: z.enum(TARGET_ASSIGNEE_TYPES, 'Choose employee or team'),
    employeeId: z.uuid('Choose an employee').nullish(),
    teamId: z.uuid('Choose a team').nullish(),
    periodType: z.enum(TARGET_PERIOD_TYPES, 'Choose a period'),
    startDate: date,
    endDate: date,
    targetValue: z.union([z.number(), z.string().trim()], { error: 'Enter a target' }).transform((v) => String(v)),
  })
  .superRefine((t, ctx) => {
    if (t.assigneeType === 'employee' && !t.employeeId) ctx.addIssue({ code: 'custom', path: ['employeeId'], message: 'Choose an employee' });
    if (t.assigneeType === 'team' && !t.teamId) ctx.addIssue({ code: 'custom', path: ['teamId'], message: 'Choose a team' });
    if (t.endDate < t.startDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'End date must be on or after the start date' });
    else if (t.periodType === 'month' && (t.startDate !== monthPeriod(t.startDate).startDate || t.endDate !== monthPeriod(t.startDate).endDate))
      ctx.addIssue({ code: 'custom', path: ['startDate'], message: 'A monthly target covers one whole calendar month' });
    else if (t.periodType === 'quarter' && (t.startDate !== quarterPeriod(t.startDate).startDate || t.endDate !== quarterPeriod(t.startDate).endDate))
      ctx.addIssue({ code: 'custom', path: ['startDate'], message: 'A quarterly target covers one whole calendar quarter' });
    else if (daysBetween(t.startDate, t.endDate) > MAX_TARGET_DAYS) ctx.addIssue({ code: 'custom', path: ['endDate'], message: `Choose at most ${MAX_TARGET_DAYS} days` });

    const v = t.targetValue;
    if (v === '') ctx.addIssue({ code: 'custom', path: ['targetValue'], message: 'Enter a target' });
    else if (isMoneyMetric(t.metric)) {
      if (!MONEY_RE.test(v) || toMinor(v) === 0n) ctx.addIssue({ code: 'custom', path: ['targetValue'], message: 'Enter an amount above 0 with at most 2 decimals' });
      else if (toMinor(v) > toMinor('9999999999.99')) ctx.addIssue({ code: 'custom', path: ['targetValue'], message: 'The amount is too large' });
    } else if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > MAX_TARGET_COUNT)
      ctx.addIssue({ code: 'custom', path: ['targetValue'], message: `Enter a whole number from 1 to ${MAX_TARGET_COUNT.toLocaleString('en-IN')}` });
  })
  .transform((t) => ({
    ...t,
    employeeId: t.assigneeType === 'employee' ? t.employeeId! : null,
    teamId: t.assigneeType === 'team' ? t.teamId! : null,
    targetValue: isMoneyMetric(t.metric) ? fromMinor(toMinor(t.targetValue)) : String(Number(t.targetValue)),
  }));
export type TargetInput = z.input<typeof targetInputSchema>;
export type TargetInputParsed = z.output<typeof targetInputSchema>;

const csvList = (max: number) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean)))
    .pipe(z.array(z.string().max(100)).max(max));
const uuidQuery = csvList(200).pipe(z.array(z.uuid()));

export const TARGET_SORTS = ['name', 'metric', 'startDate', 'endDate', 'progress', 'createdAt'] as const;

export const targetQuerySchema = listQuerySchema.extend({
  status: csvList(4).pipe(z.array(z.enum(TARGET_STATUSES, 'Choose statuses from the list'))),
  metric: csvList(4).pipe(z.array(z.enum(TARGET_METRICS, 'Choose metrics from the list'))),
  assigneeType: z.enum([...TARGET_ASSIGNEE_TYPES, 'all']).default('all'),
  teamId: uuidQuery,
  employeeId: uuidQuery,
  /** Targets whose period overlaps this range. */
  from: date.optional(),
  to: date.optional(),
});
export type TargetQuery = z.output<typeof targetQuerySchema>;

export const targetOverviewQuerySchema = z.object({
  /** YYYY-MM: targets whose period overlaps this month (default: this month). */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-12')
    .optional(),
});

/* ------------------------------------------------------------------ */
/* Output                                                              */
/* ------------------------------------------------------------------ */

export interface TargetDTO {
  id: string;
  name: string;
  description: string | null;
  metric: TargetMetric;
  assigneeType: TargetAssigneeType;
  employee: EmployeeRef | null;
  team: Option | null;
  periodType: TargetPeriodType;
  startDate: string;
  endDate: string;
  /** Decimal string for money metrics, a whole number otherwise. */
  targetValue: Money;
  achieved: Money;
  progressPct: number;
  /** How much of the period has passed (for "on track"). */
  elapsedPct: number;
  status: TargetStatus;
  /** In progress and at least as far along as the time elapsed; null when not in progress. */
  onTrack: boolean | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
}

export interface TargetDetailDTO extends TargetDTO {
  /** Per employee: the employee themself, or each current team member. */
  contributions: { employee: EmployeeRef; achieved: Money }[];
}

export interface TargetOverviewDTO {
  month: string;
  today: string;
  counts: Record<TargetStatus, number> & { total: number };
  /** Average progress of targets in progress (capped at 100 each). */
  averageProgress: number | null;
  onTrack: number;
  behind: number;
  byMetric: { metric: TargetMetric; total: number; achieved: number; averageProgress: number | null }[];
  /** In-progress targets furthest behind their schedule first. */
  needsAttention: TargetDTO[];
  /** Highest progress first. */
  leading: TargetDTO[];
}

export interface TargetOptionsDTO {
  employees: (EmployeeRef & { teamId: string | null })[];
  teams: Option[];
  today: string;
}
