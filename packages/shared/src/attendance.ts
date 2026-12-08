import { z } from 'zod';
import type { Option } from './organization.js';

/* ------------------------------------------------------------------ */
/* Day statuses (muster legend)                                        */
/* ------------------------------------------------------------------ */

/** P present · A absent · WO weekly off · PH public holiday · HD half day · L on leave · NR no record yet (today) · '-' not applicable (future / before joining) */
export const DAY_STATUSES = ['P', 'A', 'WO', 'PH', 'HD', 'L', 'NR', '-'] as const;
export type DayStatus = (typeof DAY_STATUSES)[number];
export const DAY_STATUS_LABELS: Record<DayStatus, string> = {
  P: 'Present',
  A: 'Absent',
  WO: 'Weekly Off',
  PH: 'Public Holiday',
  HD: 'Half Day',
  L: 'On Leave',
  NR: 'No record',
  '-': 'Not applicable',
};
/** Statuses an admin can set from the muster. */
export const MARKABLE_STATUSES = ['P', 'A', 'WO', 'PH', 'HD'] as const;
export type MarkableStatus = (typeof MARKABLE_STATUSES)[number];

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
const date = z.iso.date('Use a valid date');
const uuids = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean)))
  .pipe(z.array(z.uuid()).max(200));

/** Inclusive date range of at most `maxDays`. */
const rangeQuery = (maxDays: number) =>
  z
    .object({ from: date, to: date })
    .refine((r) => r.from <= r.to, { path: ['to'], message: 'End date must be on or after the start date' })
    .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 < maxDays, { path: ['to'], message: `Choose at most ${maxDays} days` });

export interface EmployeeRef extends Option {
  /** Internal employee ID if set, otherwise the user code. */
  code: string;
}

/** Employee picker entry (GET /attendance/employees). */
export interface AttendanceEmployeeOption extends EmployeeRef {
  /** The signed-in user's own employee record. */
  self: boolean;
}

/* ------------------------------------------------------------------ */
/* Shifts                                                              */
/* ------------------------------------------------------------------ */

export const shiftInputSchema = z
  .object({
    name: z.string({ error: 'Shift name is required' }).trim().min(1, 'Shift name is required').max(40, 'Shift name must be 40 characters or fewer'),
    startTime: time,
    endTime: time,
    graceMinutes: z.number().int().min(0, 'Cannot be negative').max(240, 'At most 240 minutes').default(0),
    isDefault: z.boolean().default(false),
  })
  .refine((s) => s.startTime !== s.endTime, { path: ['endTime'], message: 'End time must differ from start time' });
export type ShiftInput = z.input<typeof shiftInputSchema>;

export interface ShiftDTO {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  graceMinutes: number;
  isDefault: boolean;
  /** Employees with this shift on at least one weekday. */
  employeeCount: number;
}

/** Sunday-first weekday names (0 = Sunday), matching Date#getUTCDay. */
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** Assign one weekly pattern to many employees. pattern[weekday] = shiftId, or null for a weekly off. */
export const weeklyPatternSchema = z.object({
  employeeIds: z.array(z.uuid()).min(1, 'Select at least one employee').max(500),
  pattern: z.array(z.uuid().nullable()).length(7),
});
export type WeeklyPatternInput = z.infer<typeof weeklyPatternSchema>;

export const listQuery = z.object({
  page: z.coerce.number().int().min(0).default(0),
  pageSize: z.coerce.number().int().refine((n) => [10, 20, 50, 100].includes(n), 'Unsupported page size').default(20),
  search: z.string().trim().max(100).optional().default(''),
  teamId: uuids,
});

export interface WeeklyShiftRow {
  employee: EmployeeRef;
  /** Index = weekday (0 Sunday). null = weekly off. */
  days: (Option | null)[];
}

/* ------------------------------------------------------------------ */
/* Roster                                                              */
/* ------------------------------------------------------------------ */

export const rosterQuerySchema = listQuery.and(rangeQuery(31));
export interface RosterCell {
  date: string;
  shift: Option | null;
  /** roster = date-specific entry, weekly = from the weekly pattern */
  source: 'roster' | 'weekly';
}
export interface RosterRow {
  employee: EmployeeRef;
  days: RosterCell[];
}

export const rosterSetSchema = z.object({
  entries: z
    .array(
      z.object({
        employeeId: z.uuid(),
        date,
        /** a shift id, null for a weekly off, or "pattern" to remove the date-specific entry */
        shiftId: z.union([z.uuid(), z.null(), z.literal('pattern')]),
      }),
    )
    .min(1)
    .max(2000),
});
export type RosterSetInput = z.infer<typeof rosterSetSchema>;

/* ------------------------------------------------------------------ */
/* Muster                                                              */
/* ------------------------------------------------------------------ */

export const musterQuerySchema = listQuery.and(rangeQuery(31));
export interface MusterCell {
  date: string;
  status: DayStatus;
  /** Who set the status, when not computed from punches. */
  override: 'admin' | 'regularisation' | null;
  pendingRequest: boolean;
  firstIn: string | null;
  lastOut: string | null;
  /** Minutes the first punch-in came after shift start + grace; null when on time or not applicable. */
  lateMinutes?: number | null;
}
export interface MusterRow {
  employee: EmployeeRef & { team: string | null };
  days: MusterCell[];
  totals: Record<'P' | 'A' | 'WO' | 'PH' | 'HD' | 'L', number>;
}

export const markAttendanceSchema = z.object({
  entries: z.array(z.object({ employeeId: z.uuid(), date })).min(1, 'Select at least one day').max(2000),
  /** "clear" removes the admin override so the day is computed again. */
  status: z.enum([...MARKABLE_STATUSES, 'clear']),
  note: z.string().trim().max(255).optional(),
});
export type MarkAttendanceInput = z.infer<typeof markAttendanceSchema>;

/* ------------------------------------------------------------------ */
/* Punches                                                             */
/* ------------------------------------------------------------------ */

export const punchQuerySchema = listQuery.and(rangeQuery(93)).and(z.object({ type: z.enum(['IN', 'OUT', 'all']).default('all') }));
export interface PunchDTO {
  id: string;
  employee: EmployeeRef;
  type: 'IN' | 'OUT';
  occurredAt: string;
  /** Local date (company timezone) the punch belongs to. */
  localDate: string;
  localTime: string;
  source: string;
  address: string | null;
  siteName: string | null;
  lat: number | null;
  lng: number | null;
  photoUrl: string | null;
}

/** Development device simulator (stands in for the mobile app). */
export const devicePunchSchema = z.object({
  employeeId: z.uuid(),
  type: z.enum(['IN', 'OUT']),
  occurredAt: z.iso.datetime({ offset: true }).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  address: z.string().trim().max(255).optional(),
  siteName: z.string().trim().max(80).optional(),
});
export type DevicePunchInput = z.infer<typeof devicePunchSchema>;

/* ------------------------------------------------------------------ */
/* Regularisation                                                      */
/* ------------------------------------------------------------------ */

export const REG_SESSIONS = ['full', 'first_half', 'second_half'] as const;
export const REG_SESSION_LABELS: Record<(typeof REG_SESSIONS)[number], string> = { full: 'Full day', first_half: 'First half', second_half: 'Second half' };
export const REG_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;

export const regularisationInputSchema = z
  .object({
    /** Admins pick the employee; a Marketing Person always requests for themselves. */
    employeeId: z.uuid().optional(),
    date,
    session: z.enum(REG_SESSIONS).default('full'),
    inTime: time,
    outTime: time,
    reason: z.string({ error: 'Give a reason' }).trim().min(3, 'Give a reason (at least 3 characters)').max(255),
  })
  .refine((r) => r.inTime < r.outTime, { path: ['outTime'], message: 'Out time must be after in time' });
export type RegularisationInput = z.input<typeof regularisationInputSchema>;

export const regularisationQuerySchema = listQuery.and(z.object({ status: z.enum([...REG_STATUSES, 'all']).default('pending') }));

export const regularisationDecisionSchema = z
  .object({ decision: z.enum(['approve', 'reject']), rejectReason: z.string().trim().max(255).optional() })
  .refine((d) => d.decision === 'approve' || (d.rejectReason && d.rejectReason.length >= 3), { path: ['rejectReason'], message: 'Give a reason for rejecting' });
export type RegularisationDecision = z.infer<typeof regularisationDecisionSchema>;

export interface RegularisationDTO {
  id: string;
  employee: EmployeeRef;
  team: string | null;
  date: string;
  session: (typeof REG_SESSIONS)[number];
  inTime: string;
  outTime: string;
  reason: string;
  rejectReason: string | null;
  status: (typeof REG_STATUSES)[number];
  submittedAt: string;
  submittedBy: string | null;
  /** Who is expected to act (the employee's reporting manager). */
  pendingWith: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  /** True when the current user may approve or reject it. */
  canDecide: boolean;
  /** True when the current user may withdraw it (pending, and they raised it or it is theirs). */
  canCancel: boolean;
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

export const overviewQuerySchema = z.object({ days: z.coerce.number().int().min(7).max(31).default(7), teamId: uuids });
export interface AttendanceOverviewDTO {
  today: string;
  totals: { employees: number; punchedIn: number; punchedOut: number; notMarked: number; offDuty: number };
  offDuty: { employee: EmployeeRef; team: string | null; reason: 'Weekly Off' | 'Public Holiday' | 'On Leave' }[];
  liveStatus: { employee: EmployeeRef; team: string | null; state: 'in' | 'out' | 'none'; firstIn: string | null; lastOut: string | null; lastAddress: string | null }[];
  /** One point per day, oldest first. */
  series: { date: string; present: number; absent: number; weeklyOff: number; holiday: number; avgHours: number }[];
}
