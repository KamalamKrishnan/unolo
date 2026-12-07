import { z } from 'zod';
import { listQuerySchema, type Option, type Paginated } from './organization.js';
import type { EmployeeRef } from './attendance.js';
import { compareMoney, fromMinor, MONEY_MAX, roundDiv, toMinor, type Money } from './orders.js';

/**
 * Expenses: claims an employee submits from the mobile app, approved (possibly for less) by their
 * reporting manager and then an admin, and finally marked as paid. Amounts are decimal strings computed
 * exactly in paise (see orders.ts). The reference tenant had no claims, so statuses, stages and the
 * overview definitions are inferred.
 */

/* ------------------------------------------------------------------ */
/* Statuses and constants                                              */
/* ------------------------------------------------------------------ */

export const EXPENSE_STATUSES = ['pending', 'approved', 'rejected', 'paid', 'withdrawn'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];
export const EXPENSE_STATUS_LABELS: Record<ExpenseStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', paid: 'Paid', withdrawn: 'Withdrawn' };
/** Claims that count towards totals and category limits. */
export const EXPENSE_LIVE_STATUSES: readonly ExpenseStatus[] = ['pending', 'approved', 'paid'];

export const EXPENSE_ACTIONS = ['submit', 'edit', 'approve', 'reject', 'pay', 'withdraw'] as const;
export type ExpenseAction = (typeof EXPENSE_ACTIONS)[number];
export const EXPENSE_ACTION_LABELS: Record<ExpenseAction, string> = { submit: 'Submitted', edit: 'Edited', approve: 'Approved', reject: 'Rejected', pay: 'Marked as paid', withdraw: 'Withdrawn' };

/** Shown in "Pending With" when a claim waits for any admin rather than a named manager. */
export const PENDING_WITH_ADMIN = 'Admin';

export const MAX_EXPENSE_RANGE_DAYS = 93;
export const MAX_EXPENSE_ATTACHMENTS = 3;
/** Uploads travel as base64 inside a 1 MB JSON body, so each file stays under 700 KB. */
export const EXPENSE_ATTACHMENT_MAX_BYTES = 700 * 1024;
export const EXPENSE_ATTACHMENT_TYPES = ['image/png', 'image/jpeg', 'application/pdf'] as const;
export type ExpenseAttachmentType = (typeof EXPENSE_ATTACHMENT_TYPES)[number];
export const MAX_DISTANCE_KM = '10000.00';

/** Distance × rate per km, rounded half up to the paisa. */
export const distanceAmount = (distanceKm: string, ratePerKm: Money): Money => fromMinor(roundDiv(toMinor(distanceKm) * toMinor(ratePerKm), 100n));

/* ------------------------------------------------------------------ */
/* Field helpers                                                       */
/* ------------------------------------------------------------------ */

const DECIMAL_RE = /^\d{1,8}(\.\d{1,2})?$/;
const decimal = (label: string, max: Money, maxLabel: string) =>
  z
    .union([z.number(), z.string().trim()], { error: `Enter ${label}` })
    .transform((v) => String(v))
    .refine((v) => v !== '', `Enter ${label}`)
    .refine((v) => DECIMAL_RE.test(v), 'Use a positive number with at most 2 decimals')
    .transform((v) => fromMinor(toMinor(v)))
    .refine((v) => compareMoney(v, '0.00') > 0, `Enter ${label} above 0`)
    .refine((v) => compareMoney(v, max) <= 0, `At most ${maxLabel}`);
const amountField = (label: string) => decimal(label, MONEY_MAX, MONEY_MAX);
const blankToNull = (v: unknown) => (v === '' || v === undefined ? null : v);
const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer`)
    .nullish()
    .transform((v) => v || null);
const date = z.iso.date('Use a valid date');
const csvList = (max: number) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean)))
    .pipe(z.array(z.string().max(100)).max(max));
const uuidQuery = csvList(200).pipe(z.array(z.uuid()));
const rangeOk = (r: { from: string; to: string }) => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 < MAX_EXPENSE_RANGE_DAYS;

/* ------------------------------------------------------------------ */
/* Submitting and editing (field app)                                  */
/* ------------------------------------------------------------------ */

/**
 * A claim. For a category paid per km the amount is computed from the distance (any amount sent is
 * ignored); otherwise the amount is required and the distance is optional information.
 */
export const expenseSubmitSchema = z.object({
  categoryId: z.uuid('Choose a category'),
  expenseDate: date,
  description: z.string({ error: 'Description is required' }).trim().min(3, 'Description must be at least 3 characters').max(500, 'Description must be 500 characters or fewer'),
  amount: z.preprocess(blankToNull, amountField('an amount').nullable()).default(null),
  distanceKm: z.preprocess(blankToNull, decimal('a distance', MAX_DISTANCE_KM, `${Number(MAX_DISTANCE_KM)} km`).nullable()).default(null),
  attachmentIds: z
    .array(z.uuid())
    .max(MAX_EXPENSE_ATTACHMENTS, `Attach at most ${MAX_EXPENSE_ATTACHMENTS} files`)
    .default([])
    .refine((ids) => new Set(ids).size === ids.length, 'The same file is attached twice'),
});
export type ExpenseSubmitInput = z.input<typeof expenseSubmitSchema>;
export type ExpenseSubmitParsed = z.output<typeof expenseSubmitSchema>;

export const expenseAttachmentUploadSchema = z.object({
  name: z.string({ error: 'File name is required' }).trim().min(1, 'File name is required').max(120, 'File name must be 120 characters or fewer'),
  /** data:<mime>;base64,<bytes> */
  dataUrl: z.string().max(1_000_000, 'The file is too large'),
});
export type ExpenseAttachmentUpload = z.input<typeof expenseAttachmentUploadSchema>;

export const expenseWithdrawSchema = z.object({ comment: optionalText('Comment', 500) });

/* ------------------------------------------------------------------ */
/* Approval and payment                                                */
/* ------------------------------------------------------------------ */

/**
 * Approve (for the full amount by default, or less: a partial approval needs a comment) or reject
 * (comment required). The partial-approval rule needs the claim, so the server checks it.
 */
export const expenseDecisionSchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    amount: z.preprocess(blankToNull, amountField('an approved amount').nullable()).default(null),
    comment: optionalText('Comment', 500),
  })
  .refine((d) => d.decision === 'approve' || (d.comment && d.comment.length >= 3), { path: ['comment'], message: 'Give a reason for rejecting' });
export type ExpenseDecisionInput = z.input<typeof expenseDecisionSchema>;
export type ExpenseDecision = z.output<typeof expenseDecisionSchema>;

export const expensePaySchema = z.object({ paidOn: date, reference: optionalText('Payment reference', 100) });
export type ExpensePayInput = z.input<typeof expensePaySchema>;

/** Development simulator: submits a claim as an employee; parts left out are picked at random. */
export const expenseSimulateSchema = z.object({
  employeeId: z.uuid().nullish().transform((v) => v ?? null),
  categoryId: z.uuid().nullish().transform((v) => v ?? null),
});
export type ExpenseSimulateInput = z.input<typeof expenseSimulateSchema>;

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

export const EXPENSE_SORTS = ['expenseDate', 'employee', 'category', 'distanceKm', 'claimed', 'lastApproved', 'team', 'status', 'submittedAt'] as const;

export const expenseQuerySchema = listQuerySchema
  .extend({
    from: date,
    to: date,
    status: csvList(10).pipe(z.array(z.enum(EXPENSE_STATUSES))),
    categoryId: uuidQuery,
    teamId: uuidQuery,
    employeeId: uuidQuery,
    /** Only claims the caller can approve right now. */
    actionable: z.enum(['all', 'mine']).default('all'),
  })
  .refine((r) => r.from <= r.to, { path: ['to'], message: 'End date must be on or after the start date' })
  .refine(rangeOk, { path: ['to'], message: `Choose at most ${MAX_EXPENSE_RANGE_DAYS} days` });
export type ExpenseQuery = z.output<typeof expenseQuerySchema>;

export interface ExpenseDTO {
  id: string;
  expenseDate: string;
  submittedAt: string;
  employee: EmployeeRef;
  designation: string | null;
  team: Option | null;
  category: Option;
  description: string;
  distanceKm: string | null;
  claimed: Money;
  /** The amount the latest approver agreed to. */
  lastApproved: Money | null;
  /** The final approved amount (approved and paid claims). */
  approved: Money | null;
  comment: string | null;
  status: ExpenseStatus;
  /** Manager name, PENDING_WITH_ADMIN, or null once decided. */
  pendingWith: string | null;
  attachmentCount: number;
  overdue: boolean;
}

export interface ExpenseAttachmentDTO {
  id: string;
  name: string;
  mime: ExpenseAttachmentType;
  size: number;
  url: string;
}

export interface ExpenseHistoryDTO {
  id: string;
  action: ExpenseAction;
  actor: string | null;
  amount: Money | null;
  comment: string | null;
  at: string;
}

export interface ExpenseDetailDTO extends ExpenseDTO {
  ratePerKm: Money | null;
  attachments: ExpenseAttachmentDTO[];
  history: ExpenseHistoryDTO[];
  paidOn: string | null;
  paidReference: string | null;
  paidBy: string | null;
  canDecide: boolean;
  canPay: boolean;
  /** Highest amount the caller may approve (the previous approval, or the claim). */
  maxApprovable: Money;
}

export interface ExpenseListDTO extends Paginated<ExpenseDTO> {
  /** Over every claim matching the filters, not counting rejected or withdrawn ones. */
  totals: { claimed: Money; approved: Money };
}

export interface ExpenseOptionsDTO {
  teams: Option[];
  /** Inactive employees stay listed for filtering their past claims. */
  employees: (Option & { code: string; active: boolean })[];
  categories: (Option & { active: boolean })[];
}

/** What the field app shows when choosing a category. */
export interface ExpenseCategoryOptionDTO {
  id: string;
  name: string;
  perClaimLimit: Money | null;
  monthlyLimit: Money | null;
  ratePerKm: Money | null;
  receiptRequired: boolean;
}

export interface ExpenseAttachmentUploadedDTO {
  id: string;
  name: string;
  mime: ExpenseAttachmentType;
  size: number;
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

export const EXPENSE_PERIODS = ['week', 'month'] as const;
export type ExpensePeriod = (typeof EXPENSE_PERIODS)[number];
export const EXPENSE_PERIOD_LABELS: Record<ExpensePeriod, string> = { week: 'This Week', month: 'This Month' };
export const EXPENSE_METRICS = ['claimed', 'approved', 'count'] as const;
export type ExpenseMetric = (typeof EXPENSE_METRICS)[number];
export const EXPENSE_METRIC_LABELS: Record<ExpenseMetric, string> = { claimed: 'Claimed Amount', approved: 'Approved Amount', count: 'Number of Requests' };

export const expensePeriodQuerySchema = z.object({ period: z.enum(EXPENSE_PERIODS).default('month'), metric: z.enum(EXPENSE_METRICS).default('claimed') });
export type ExpensePeriodQuery = z.output<typeof expensePeriodQuerySchema>;
export const expenseTopTeamsQuerySchema = z.object({ period: z.enum(EXPENSE_PERIODS).default('month'), search: z.string().trim().max(100).optional().default('') });
export type ExpenseTopTeamsQuery = z.output<typeof expenseTopTeamsQuerySchema>;

export interface ExpenseFigure {
  count: number;
  amount: Money;
}
interface KpiSet {
  pending: ExpenseFigure;
  approved: ExpenseFigure;
  overduePending: ExpenseFigure;
  overdueApproved: ExpenseFigure;
}
/** Snapshots now and at the end of yesterday. */
export interface ExpenseKpisDTO {
  now: KpiSet;
  yesterday: KpiSet;
  pendingOverdueDays: number;
  approvedOverdueDays: number;
}
export interface ExpenseTrendDTO {
  metric: ExpenseMetric;
  /** Every day of the period; days still to come have no value. */
  points: { date: string; value: string | null }[];
}
export interface ExpenseByCategoryDTO {
  metric: ExpenseMetric;
  data: { categoryId: string; name: string; value: string }[];
}
export interface ExpenseTopTeamDTO {
  teamId: string | null;
  name: string;
  count: number;
  claimed: Money;
  approved: Money;
}

/* ------------------------------------------------------------------ */
/* Settings → Expense → Additional Settings                            */
/* ------------------------------------------------------------------ */

const days = (label: string, max: number) =>
  z
    .number({ error: `Enter ${label}` })
    .int('Use whole days')
    .min(1, 'At least 1 day')
    .max(max, `At most ${max} days`);

export const expenseSettingsSchema = z.object({
  /** Send claims to the employee's reporting manager first (when they can approve expenses). */
  managerApproval: z.boolean(),
  pendingOverdueDays: days('the days', 90),
  approvedOverdueDays: days('the days', 90),
  /** How far back an expense date may be when submitting. */
  submissionWindowDays: days('the days', 365),
});
export type ExpenseSettingsInput = z.input<typeof expenseSettingsSchema>;
export type ExpenseSettingsDTO = z.output<typeof expenseSettingsSchema>;
export const DEFAULT_EXPENSE_SETTINGS: ExpenseSettingsDTO = { managerApproval: true, pendingOverdueDays: 7, approvedOverdueDays: 15, submissionWindowDays: 30 };
