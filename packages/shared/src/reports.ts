import { z } from 'zod';
import type { ModuleKey } from './permissions.js';
import type { Option } from './organization.js';
import { DAY_STATUS_LABELS } from './attendance.js';
import { REQUEST_STATUSES } from './leaves.js';
import { TASK_STATUSES, TASK_STATUS_LABELS } from './tasks.js';
import { ORDER_STATUSES, ORDER_STATUS_LABELS } from './orders.js';
import { EXPENSE_STATUSES, EXPENSE_STATUS_LABELS } from './expenses.js';
import { TARGET_STATUSES, TARGET_STATUS_LABELS } from './targets.js';

/**
 * Reports: a catalogue of downloadable reports built from the application's own data (CSV or XLSX),
 * custom reports (a saved column selection and filters over a catalogue report, kept in folders)
 * and scheduled reports (run on a timetable; files are kept in the run history).
 *
 * The reference showed the card titles of four groups (Attendance, Location & Travel, Productivity,
 * Sales); their columns, the Expenses and Leaves groups, custom report options and schedule options
 * are inferred.
 */

/* ------------------------------------------------------------------ */
/* Catalogue                                                           */
/* ------------------------------------------------------------------ */

export const REPORT_FORMATS = ['xlsx', 'csv'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export const REPORT_FORMAT_LABELS: Record<ReportFormat, string> = { xlsx: 'Excel (XLSX)', csv: 'CSV' };

export const REPORT_GROUPS = ['attendance', 'location', 'productivity', 'sales', 'expenses', 'leaves'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];
export const REPORT_GROUP_LABELS: Record<ReportGroup, string> = {
  attendance: 'Attendance',
  location: 'Location & Travel',
  productivity: 'Productivity',
  sales: 'Sales',
  expenses: 'Expenses',
  leaves: 'Leaves',
};

/**
 * How a value is written. CSV: dates as YYYY-MM-DD, times as HH:MM, date-times as "YYYY-MM-DD HH:MM"
 * (company time), money with two decimals, hours as decimal hours. XLSX: real dates and numbers with
 * matching formats.
 */
export const REPORT_COLUMN_TYPES = ['text', 'integer', 'number', 'money', 'hours', 'date', 'time', 'datetime'] as const;
export type ReportColumnType = (typeof REPORT_COLUMN_TYPES)[number];

export interface ReportColumnDef {
  key: string;
  header: string;
  type: ReportColumnType;
}

export const REPORT_KEYS = [
  'attendance-summary',
  'attendance-details',
  'punch-details',
  'location-details',
  'timeline-details',
  'geofence-in-out',
  'tasks',
  'photos-archive',
  'orders',
  'sales',
  'targets',
  'expense-claims',
  'expense-summary',
  'leave-requests',
  'leave-balances',
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

export interface ReportDef {
  key: ReportKey;
  group: ReportGroup;
  title: string;
  description: string;
  /** The caller also needs `${module}:view`; rows follow that role's data scope. */
  module: ModuleKey;
  /** range = from–to; asOf = a single date (the `to` value). */
  dateMode: 'range' | 'asOf';
  maxDays: number;
  /** Values for the status filter, when the report has one. */
  statusOptions?: { value: string; label: string }[];
  columns: ReportColumnDef[];
  /** Set when the report can't be produced yet, with the reason shown on its card. */
  unavailable?: string;
}

const col = (key: string, header: string, type: ReportColumnType = 'text'): ReportColumnDef => ({ key, header, type });
const employeeCols = [col('employee', 'Employee Name'), col('employeeCode', 'Employee ID'), col('team', 'Team')];
const options = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((v) => ({ value: v, label: labels[v] }));

export const LEAVE_REQUEST_STATUS_LABELS: Record<(typeof REQUEST_STATUSES)[number], string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

/** Most rows in one report file. Larger reports must be narrowed (shorter range, fewer employees). */
export const REPORT_ROW_LIMIT = 50_000;

export const REPORTS: readonly ReportDef[] = [
  {
    key: 'attendance-summary',
    group: 'attendance',
    title: 'Summary',
    description: 'Days present, absent, on leave and off, and hours worked, per employee.',
    module: 'attendance',
    dateMode: 'range',
    maxDays: 93,
    columns: [
      ...employeeCols,
      col('designation', 'Designation'),
      col('days', 'Days', 'integer'),
      col('present', DAY_STATUS_LABELS.P, 'integer'),
      col('halfDay', DAY_STATUS_LABELS.HD, 'integer'),
      col('absent', DAY_STATUS_LABELS.A, 'integer'),
      col('onLeave', DAY_STATUS_LABELS.L, 'integer'),
      col('weeklyOff', DAY_STATUS_LABELS.WO, 'integer'),
      col('holiday', DAY_STATUS_LABELS.PH, 'integer'),
      col('workedHours', 'Worked Hours', 'hours'),
    ],
  },
  {
    key: 'attendance-details',
    group: 'attendance',
    title: 'Attendance Details',
    description: 'One row per employee per day: shift, status, first punch-in, last punch-out and hours worked.',
    module: 'attendance',
    dateMode: 'range',
    maxDays: 31,
    columns: [
      col('date', 'Date', 'date'),
      ...employeeCols,
      col('shift', 'Shift'),
      col('status', 'Status'),
      col('firstIn', 'First In', 'time'),
      col('lastOut', 'Last Out', 'time'),
      col('workedHours', 'Worked Hours', 'hours'),
      col('markedBy', 'Marked By'),
      col('pendingRegularisation', 'Regularisation Pending'),
    ],
  },
  {
    key: 'punch-details',
    group: 'attendance',
    title: 'Punch Details',
    description: 'Every punch-in and punch-out with its time, source and location.',
    module: 'attendance',
    dateMode: 'range',
    maxDays: 31,
    columns: [
      col('date', 'Date', 'date'),
      col('time', 'Time', 'time'),
      ...employeeCols,
      col('type', 'Punch Type'),
      col('source', 'Source'),
      col('site', 'Site'),
      col('address', 'Address'),
      col('latitude', 'Latitude', 'number'),
      col('longitude', 'Longitude', 'number'),
    ],
  },
  {
    key: 'location-details',
    group: 'location',
    title: 'Location Details',
    description: 'Every location sample from the mobile app: position, accuracy, battery and GPS state.',
    module: 'dashboard',
    dateMode: 'range',
    maxDays: 7,
    columns: [
      col('date', 'Date', 'date'),
      col('time', 'Time', 'time'),
      ...employeeCols,
      col('latitude', 'Latitude', 'number'),
      col('longitude', 'Longitude', 'number'),
      col('accuracy', 'Accuracy (m)', 'number'),
      col('battery', 'Battery (%)', 'integer'),
      col('gps', 'GPS'),
      col('address', 'Address'),
    ],
  },
  {
    key: 'timeline-details',
    group: 'location',
    title: 'Timeline Details',
    description: 'Per employee per day: attendance, tracked time, distance travelled, halts and untracked time.',
    module: 'dashboard',
    dateMode: 'range',
    maxDays: 31,
    columns: [
      col('date', 'Date', 'date'),
      ...employeeCols,
      col('status', 'Status'),
      col('firstIn', 'First In', 'time'),
      col('lastOut', 'Last Out', 'time'),
      col('attendanceHours', 'Attendance Hours', 'hours'),
      col('trackedHours', 'Tracked Hours', 'hours'),
      col('distanceKm', 'Distance (km)', 'number'),
      col('halts', 'Halts', 'integer'),
      col('untrackedHours', 'Untracked Hours', 'hours'),
      col('samples', 'Location Samples', 'integer'),
    ],
  },
  {
    key: 'geofence-in-out',
    group: 'location',
    title: 'Geofence In/Out Report',
    description: 'Each time an employee was inside a geofence, from the first to the last location sample inside it.',
    module: 'dashboard',
    dateMode: 'range',
    maxDays: 31,
    columns: [
      col('date', 'Date', 'date'),
      ...employeeCols,
      col('geofence', 'Geofence'),
      col('purpose', 'Purpose'),
      col('enteredAt', 'In Time', 'time'),
      col('exitedAt', 'Out Time', 'time'),
      col('minutes', 'Time Inside (min)', 'integer'),
    ],
  },
  {
    key: 'tasks',
    group: 'productivity',
    title: 'Tasks/Photos/Forms',
    description: 'Tasks with their schedule, status, timings and form answers.',
    module: 'tasks',
    dateMode: 'range',
    maxDays: 93,
    statusOptions: options(TASK_STATUSES, TASK_STATUS_LABELS),
    columns: [
      col('date', 'Scheduled Date', 'date'),
      col('startTime', 'Scheduled Start', 'time'),
      col('endTime', 'Scheduled End', 'time'),
      col('taskType', 'Task Type'),
      col('status', 'Completion Status'),
      ...employeeCols,
      col('startedAt', 'Start Time', 'datetime'),
      col('completedAt', 'End Time', 'datetime'),
      col('delayMinutes', 'Start Delayed (min)', 'integer'),
      col('durationMinutes', 'Task Duration (min)', 'integer'),
      col('address', 'Address'),
      col('internalId', 'Internal Task ID'),
      col('source', 'Assignment Source'),
      col('createdBy', 'Created By'),
      col('createdAt', 'Created At', 'datetime'),
      col('formValues', 'Form Values'),
    ],
  },
  {
    key: 'photos-archive',
    group: 'productivity',
    title: 'Photos Archive',
    description: 'Photos captured in task forms and punches.',
    module: 'tasks',
    dateMode: 'range',
    maxDays: 31,
    columns: [],
    unavailable: 'Photos are not stored yet. This report becomes available with file storage (photo fields in task forms).',
  },
  {
    key: 'orders',
    group: 'sales',
    title: 'Order Reports',
    description: 'Orders with their amounts, collections and status.',
    module: 'orders',
    dateMode: 'range',
    maxDays: 93,
    statusOptions: options(ORDER_STATUSES, ORDER_STATUS_LABELS),
    columns: [
      col('orderedAt', 'Date', 'datetime'),
      col('invoice', 'Order Invoice Number'),
      ...employeeCols,
      col('client', 'Client Name'),
      col('skuCount', 'Number of SKUs', 'integer'),
      col('quantity', 'Quantity', 'number'),
      col('subtotal', 'Sub Total', 'money'),
      col('discount', 'Discount', 'money'),
      col('tax', 'Tax', 'money'),
      col('total', 'Total Order Amount', 'money'),
      col('collected', 'Collection Amount', 'money'),
      col('balance', 'Balance Due', 'money'),
      col('status', 'Order Status'),
    ],
  },
  {
    key: 'sales',
    group: 'sales',
    title: 'Sales Report',
    description: 'Every product line sold: quantity, prices, discount, tax and amount.',
    module: 'orders',
    dateMode: 'range',
    maxDays: 93,
    statusOptions: options(ORDER_STATUSES, ORDER_STATUS_LABELS),
    columns: [
      col('orderedAt', 'Date', 'datetime'),
      col('invoice', 'Order Invoice Number'),
      ...employeeCols,
      col('client', 'Client Name'),
      col('sku', 'SKU Name'),
      col('skuCode', 'SKU ID'),
      col('quantity', 'Quantity', 'number'),
      col('listPrice', 'List Price', 'money'),
      col('sellingPrice', 'Selling Price', 'money'),
      col('discount', 'Discount', 'money'),
      col('tax', 'Tax', 'money'),
      col('amount', 'Amount', 'money'),
      col('status', 'Order Status'),
    ],
  },
  {
    key: 'targets',
    group: 'sales',
    title: 'Targets Report',
    description: 'Targets whose period overlaps the dates, with the goal, achievement to date and status.',
    module: 'targets',
    dateMode: 'range',
    maxDays: 366,
    statusOptions: options(TARGET_STATUSES, TARGET_STATUS_LABELS),
    columns: [
      col('name', 'Target Name'),
      col('metric', 'Metric'),
      col('assignedTo', 'Assigned To'),
      col('assigneeType', 'Assignee Type'),
      col('employeeCode', 'Employee ID'),
      col('team', 'Team'),
      col('period', 'Period'),
      col('startDate', 'Start Date', 'date'),
      col('endDate', 'End Date', 'date'),
      col('target', 'Target', 'number'),
      col('achieved', 'Achieved', 'number'),
      col('progress', 'Progress %', 'number'),
      col('status', 'Status'),
      col('pace', 'Pace'),
    ],
  },
  {
    key: 'expense-claims',
    group: 'expenses',
    title: 'Expense Claims',
    description: 'Every claim with its amounts, approval status, approver and payment.',
    module: 'expenses',
    dateMode: 'range',
    maxDays: 93,
    statusOptions: options(EXPENSE_STATUSES, EXPENSE_STATUS_LABELS),
    columns: [
      col('expenseDate', 'Expense Date', 'date'),
      ...employeeCols,
      col('designation', 'Designation'),
      col('category', 'Category'),
      col('description', 'Description'),
      col('distanceKm', 'Distance Travelled (km)', 'number'),
      col('claimed', 'Claimed Amount', 'money'),
      col('lastApproved', 'Last Approved Amount', 'money'),
      col('approved', 'Approved Amount', 'money'),
      col('status', 'Status'),
      col('pendingWith', 'Pending With'),
      col('comment', 'Comment'),
      col('submittedAt', 'Submitted At', 'datetime'),
      col('paidOn', 'Paid On', 'date'),
      col('paidReference', 'Payment Reference'),
    ],
  },
  {
    key: 'expense-summary',
    group: 'expenses',
    title: 'Expense Summary',
    description: 'Claims per employee and category: number, claimed, approved and paid amounts (rejected and withdrawn claims left out).',
    module: 'expenses',
    dateMode: 'range',
    maxDays: 93,
    columns: [
      ...employeeCols,
      col('category', 'Category'),
      col('claims', 'Claims', 'integer'),
      col('claimed', 'Claimed Amount', 'money'),
      col('approved', 'Approved Amount', 'money'),
      col('paid', 'Paid Amount', 'money'),
    ],
  },
  {
    key: 'leave-requests',
    group: 'leaves',
    title: 'Leave Requests',
    description: 'Leave requests overlapping the period, with days, status and who decided.',
    module: 'leaves',
    dateMode: 'range',
    maxDays: 93,
    statusOptions: options(REQUEST_STATUSES, LEAVE_REQUEST_STATUS_LABELS),
    columns: [
      ...employeeCols,
      col('leaveType', 'Leave Type'),
      col('fromDate', 'From', 'date'),
      col('toDate', 'To', 'date'),
      col('session', 'Session'),
      col('days', 'Days', 'number'),
      col('status', 'Status'),
      col('reason', 'Reason'),
      col('remarks', 'Remarks'),
      col('submittedAt', 'Submitted At', 'datetime'),
      col('decidedBy', 'Decided By'),
      col('decidedAt', 'Decided At', 'datetime'),
    ],
  },
  {
    key: 'leave-balances',
    group: 'leaves',
    title: 'Leave Balances',
    description: 'Entitlement, consumed, pending and balance per leave type, as of a date.',
    module: 'leaves',
    dateMode: 'asOf',
    maxDays: 1,
    columns: [
      col('employee', 'Employee Name'),
      col('employeeCode', 'Employee ID'),
      col('designation', 'Designation'),
      col('policy', 'Leave Policy'),
      col('leaveYear', 'Leave Year'),
      col('leaveType', 'Leave Type'),
      col('granted', 'Granted', 'number'),
      col('carriedForward', 'Carried Forward', 'number'),
      col('credited', 'Comp Off Credited', 'number'),
      col('adjusted', 'Adjusted', 'number'),
      col('entitlement', 'Entitlement', 'number'),
      col('expired', 'Expired', 'number'),
      col('consumed', 'Consumed', 'number'),
      col('pending', 'Pending', 'number'),
      col('balance', 'Balance', 'number'),
    ],
  },
];

export const reportDef = (key: string): ReportDef | undefined => REPORTS.find((r) => r.key === key);

/* ------------------------------------------------------------------ */
/* Date ranges                                                         */
/* ------------------------------------------------------------------ */

export const RANGE_PRESETS = ['today', 'yesterday', 'last7', 'thisWeek', 'lastWeek', 'last30', 'thisMonth', 'lastMonth'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];
export const RANGE_PRESET_LABELS: Record<RangePreset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  last7: 'Last 7 days',
  thisWeek: 'This week (to date)',
  lastWeek: 'Last week',
  last30: 'Last 30 days',
  thisMonth: 'This month (to date)',
  lastMonth: 'Last month',
};
/** Longest period each preset can cover, to check it against a report's limit. */
export const RANGE_PRESET_DAYS: Record<RangePreset, number> = { today: 1, yesterday: 1, last7: 7, thisWeek: 7, lastWeek: 7, last30: 30, thisMonth: 31, lastMonth: 31 };

const shiftKey = (key: string, days: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The dates a preset covers, relative to `today` (a company-local YYYY-MM-DD). Weeks start on Monday. */
export function presetRange(preset: RangePreset, today: string): { from: string; to: string } {
  const monday = shiftKey(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const firstOfMonth = `${today.slice(0, 8)}01`;
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: shiftKey(today, -1), to: shiftKey(today, -1) };
    case 'last7':
      return { from: shiftKey(today, -6), to: today };
    case 'thisWeek':
      return { from: monday, to: today };
    case 'lastWeek':
      return { from: shiftKey(monday, -7), to: shiftKey(monday, -1) };
    case 'last30':
      return { from: shiftKey(today, -29), to: today };
    case 'thisMonth':
      return { from: firstOfMonth, to: today };
    case 'lastMonth': {
      const end = shiftKey(firstOfMonth, -1);
      return { from: `${end.slice(0, 8)}01`, to: end };
    }
  }
}

/** Inclusive number of days from `from` to `to`. */
export const rangeDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/* ------------------------------------------------------------------ */
/* Download                                                            */
/* ------------------------------------------------------------------ */

const date = z.iso.date('Use a valid date');
const list = (max: number) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean)))
    .pipe(z.array(z.string().max(100)).max(max));
const uuidList = list(200).pipe(z.array(z.uuid('Invalid id')));

/** Filters shared by downloads, custom reports and schedules. */
export interface ReportFilters {
  teamId: string[];
  employeeId: string[];
  status: string[];
}

type Issue = { path: string; message: string };

/** Report-specific checks: the report exists and can run, the status values and (for downloads) the range. */
export function reportIssues(key: string, f: { status: string[]; columns?: string[]; from?: string; to?: string; preset?: RangePreset }): Issue[] {
  const def = reportDef(key);
  if (!def) return [{ path: 'report', message: 'Choose a report' }];
  if (def.unavailable) return [{ path: 'report', message: def.unavailable }];
  const issues: Issue[] = [];
  const allowed = new Set((def.statusOptions ?? []).map((o) => o.value));
  if (f.status.some((s) => !allowed.has(s))) issues.push({ path: 'status', message: def.statusOptions ? 'Choose statuses from the list' : 'This report has no status filter' });
  if (f.columns) {
    const keys = new Set(def.columns.map((c) => c.key));
    if (f.columns.some((c) => !keys.has(c))) issues.push({ path: 'columns', message: 'Choose columns from the list' });
    else if (new Set(f.columns).size !== f.columns.length) issues.push({ path: 'columns', message: 'Each column can be chosen once' });
  }
  if (f.from && f.to && def.dateMode === 'range') {
    if (f.from > f.to) issues.push({ path: 'to', message: 'End date must be on or after the start date' });
    else if (rangeDays(f.from, f.to) > def.maxDays) issues.push({ path: 'to', message: `Choose at most ${def.maxDays} days for this report` });
  }
  if (f.preset && def.dateMode === 'range' && RANGE_PRESET_DAYS[f.preset] > def.maxDays) issues.push({ path: 'range', message: `This report covers at most ${def.maxDays} days; choose a shorter period` });
  return issues;
}

const addIssues = (ctx: z.RefinementCtx, issues: Issue[]) => issues.forEach((i) => ctx.addIssue({ code: 'custom', path: [i.path], message: i.message }));

export const reportDownloadSchema = z
  .object({
    report: z.string().max(40),
    format: z.enum(REPORT_FORMATS).default('xlsx'),
    from: date,
    to: date,
    teamId: uuidList,
    employeeId: uuidList,
    status: list(20),
  })
  .superRefine((v, ctx) => addIssues(ctx, reportIssues(v.report, v)));
export type ReportDownloadQuery = z.output<typeof reportDownloadSchema>;

/** Downloading a saved custom report: only the period and format are chosen. */
export const customReportDownloadSchema = z
  .object({ format: z.enum(REPORT_FORMATS).optional(), from: date, to: date })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'End date must be on or after the start date' });
export type CustomReportDownloadQuery = z.output<typeof customReportDownloadSchema>;

/* ------------------------------------------------------------------ */
/* Custom reports and folders                                          */
/* ------------------------------------------------------------------ */

const name = (label: string, max: number) =>
  z
    .string({ error: `Enter a ${label}` })
    .trim()
    .min(1, `Enter a ${label}`)
    .max(max, `Use at most ${max} characters`);
const idArray = z.array(z.uuid('Invalid id')).max(200).default([]);

export const reportFolderInputSchema = z.object({ name: name('folder name', 60) });
export type ReportFolderInput = z.infer<typeof reportFolderInputSchema>;
export const reportFolderOrderSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

export const customReportInputSchema = z
  .object({
    name: name('report name', 80),
    description: z
      .string()
      .trim()
      .max(255, 'Use at most 255 characters')
      .nullish()
      .transform((v) => v || null),
    folderId: z.uuid().nullable().default(null),
    report: z.string({ error: 'Choose a report' }).max(40),
    columns: z.array(z.string().max(40)).min(1, 'Choose at least one column').max(60),
    teamId: idArray,
    employeeId: idArray,
    status: z.array(z.string().max(40)).max(20).default([]),
    range: z.enum(RANGE_PRESETS).default('last7'),
    format: z.enum(REPORT_FORMATS).default('xlsx'),
  })
  .superRefine((v, ctx) => addIssues(ctx, reportIssues(v.report, { status: v.status, columns: v.columns, preset: v.range })));
export type CustomReportInput = z.output<typeof customReportInputSchema>;

/** Moving a custom report to another folder (null = Uncategorised). */
export const customReportMoveSchema = z.object({ folderId: z.uuid().nullable() });

/* ------------------------------------------------------------------ */
/* Schedules                                                           */
/* ------------------------------------------------------------------ */

export const SCHEDULE_FREQUENCIES = ['daily', 'weekly', 'monthly'] as const;
export type ScheduleFrequency = (typeof SCHEDULE_FREQUENCIES)[number];
export const SCHEDULE_FREQUENCY_LABELS: Record<ScheduleFrequency, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
/** The period a new schedule covers by default. */
export const SCHEDULE_DEFAULT_RANGE: Record<ScheduleFrequency, RangePreset> = { daily: 'yesterday', weekly: 'lastWeek', monthly: 'lastMonth' };
/** Files from scheduled runs are kept this long. */
export const REPORT_RUN_RETENTION_DAYS = 30;
export const REPORT_RUN_STATUSES = ['running', 'succeeded', 'failed'] as const;
export type ReportRunStatus = (typeof REPORT_RUN_STATUSES)[number];

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const reportScheduleInputSchema = z
  .object({
    name: name('schedule name', 80),
    /** Either a catalogue report (with its own filters) or a custom report (which brings its filters and columns). */
    report: z.string().max(40).nullable().default(null),
    customReportId: z.uuid().nullable().default(null),
    teamId: idArray,
    employeeId: idArray,
    status: z.array(z.string().max(40)).max(20).default([]),
    range: z.enum(RANGE_PRESETS),
    format: z.enum(REPORT_FORMATS).default('xlsx'),
    frequency: z.enum(SCHEDULE_FREQUENCIES),
    /** Weekly: 0 = Sunday … 6 = Saturday. */
    weekday: z.number().int().min(0).max(6).nullable().default(null),
    /** Monthly: day 1–31; months without that day run on their last day. */
    monthDay: z.number().int().min(1).max(31).nullable().default(null),
    time: z.string().regex(TIME_RE, 'Use a time like 08:30'),
    active: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (!!v.report === !!v.customReportId) ctx.addIssue({ code: 'custom', path: ['report'], message: 'Choose a report' });
    if (v.report) addIssues(ctx, reportIssues(v.report, { status: v.status, preset: v.range }));
    if (v.frequency === 'weekly' && v.weekday === null) ctx.addIssue({ code: 'custom', path: ['weekday'], message: 'Choose a day of the week' });
    if (v.frequency === 'monthly' && v.monthDay === null) ctx.addIssue({ code: 'custom', path: ['monthDay'], message: 'Choose a day of the month' });
  });
export type ReportScheduleInput = z.output<typeof reportScheduleInputSchema>;
export const reportScheduleActiveSchema = z.object({ active: z.boolean() });

/* ------------------------------------------------------------------ */
/* DTOs                                                                */
/* ------------------------------------------------------------------ */

export interface ReportOptionsDTO {
  teams: Option[];
  employees: (Option & { code: string; active: boolean })[];
  /** Company-local today, for default ranges. */
  today: string;
  /** Whether finished schedules can be emailed (no mail provider is configured otherwise). */
  emailDelivery: boolean;
}

export interface ReportFolderDTO {
  id: string;
  name: string;
  sortOrder: number;
  reportCount: number;
}

export interface CustomReportDTO {
  id: string;
  name: string;
  description: string | null;
  folderId: string | null;
  report: ReportKey;
  reportTitle: string;
  moduleLabel: string;
  columns: string[];
  teamId: string[];
  employeeId: string[];
  status: string[];
  range: RangePreset;
  format: ReportFormat;
  createdBy: string | null;
  updatedAt: string;
  /** The caller has a schedule for this report. */
  scheduledByMe: boolean;
  /** The caller may change or delete it (its creator, or reports:edit / reports:delete). */
  canEdit: boolean;
  canDelete: boolean;
  /** The caller can run it (has the source module's permission). */
  canRun: boolean;
}

export interface CustomReportsDTO {
  folders: ReportFolderDTO[];
  reports: CustomReportDTO[];
}

export interface ReportRunDTO {
  id: string;
  trigger: 'schedule' | 'manual';
  status: ReportRunStatus;
  from: string;
  to: string;
  startedAt: string;
  finishedAt: string | null;
  rowCount: number | null;
  fileName: string | null;
  size: number | null;
  error: string | null;
  /** The file can still be downloaded (kept for REPORT_RUN_RETENTION_DAYS). */
  downloadable: boolean;
}

export interface ReportScheduleDTO {
  id: string;
  name: string;
  report: ReportKey;
  reportTitle: string;
  customReport: Option | null;
  teamId: string[];
  employeeId: string[];
  status: string[];
  range: RangePreset;
  format: ReportFormat;
  frequency: ScheduleFrequency;
  weekday: number | null;
  monthDay: number | null;
  time: string;
  active: boolean;
  nextRunAt: string | null;
  lastRun: Pick<ReportRunDTO, 'id' | 'status' | 'startedAt' | 'error'> | null;
  owner: string;
  /** The caller may change, pause, run or delete it (its owner, or an all-scope reports:edit user). */
  canManage: boolean;
}
