import { z } from 'zod';
import { fileIdsSchema, type StoredFileDTO } from './files.js';
import type { Option } from './organization.js';
import type { EmployeeRef } from './attendance.js';
import { listQuery, REG_SESSIONS, REG_SESSION_LABELS } from './attendance.js';
import type { LEAVE_CATEGORIES } from './settings.js';

const date = z.iso.date('Choose a date');
const reason = z.string({ error: 'Give a reason' }).trim().min(3, 'Give a reason (at least 3 characters)').max(255, 'At most 255 characters');

/** Longest single leave request, in calendar days. */
export const MAX_LEAVE_SPAN_DAYS = 60;
/** How far back a comp-off credit may be requested. */
export const COMP_OFF_WINDOW_DAYS = 60;

export const LEAVE_SESSIONS = REG_SESSIONS;
export type LeaveSession = (typeof LEAVE_SESSIONS)[number];
export const LEAVE_SESSION_LABELS = REG_SESSION_LABELS;
export const REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/* ------------------------------------------------------------------ */
/* Leave requests                                                      */
/* ------------------------------------------------------------------ */

export const leaveRequestInputSchema = z
  .object({
    /** Admins apply on behalf of an employee; a Marketing Person always applies for themselves. */
    employeeId: z.uuid().optional(),
    leaveTypeId: z.uuid('Choose a leave type'),
    fromDate: date,
    toDate: date,
    session: z.enum(LEAVE_SESSIONS).default('full'),
    reason,
    /** Supporting documents (POST /files with purpose leave_attachment). */
    attachmentIds: fileIdsSchema,
  })
  .refine((r) => r.fromDate <= r.toDate, { path: ['toDate'], message: 'End date must be on or after the start date' })
  .refine((r) => r.session === 'full' || r.fromDate === r.toDate, { path: ['session'], message: 'A half day must be a single date' })
  .refine((r) => (Date.parse(r.toDate) - Date.parse(r.fromDate)) / 86_400_000 < MAX_LEAVE_SPAN_DAYS, { path: ['toDate'], message: `At most ${MAX_LEAVE_SPAN_DAYS} days in one request` });
export type LeaveRequestInput = z.input<typeof leaveRequestInputSchema>;

export const leaveRequestQuerySchema = listQuery.and(z.object({ status: z.enum([...REQUEST_STATUSES, 'all']).default('pending') }));

export const leaveDecisionSchema = z
  .object({ decision: z.enum(['approve', 'reject']), remarks: z.string().trim().max(255).optional() })
  .refine((d) => d.decision === 'approve' || (d.remarks && d.remarks.length >= 3), { path: ['remarks'], message: 'Give a reason for rejecting' });
export type LeaveDecision = z.infer<typeof leaveDecisionSchema>;

interface Decidable {
  id: string;
  employee: EmployeeRef;
  team: string | null;
  reason: string;
  /** Approver's remarks. */
  remarks: string | null;
  status: RequestStatus;
  submittedAt: string;
  submittedBy: string | null;
  /** Who must act next, while pending. */
  pendingWith: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  canDecide: boolean;
  canCancel: boolean;
}

export interface LeaveRequestDTO extends Decidable {
  leaveType: Option;
  fromDate: string;
  toDate: string;
  session: LeaveSession;
  /** Working days charged (weekly offs and holidays excluded). */
  days: number;
  attachments: StoredFileDTO[];
}

/** What the apply form needs for one employee: their leave types and what is left. */
export interface LeaveOptionsDTO {
  employee: EmployeeRef;
  policy: Option | null;
  types: { leaveType: Option & { category: (typeof LEAVE_CATEGORIES)[number] }; allowHalfDay: boolean; balance: number; available: number }[];
}

/** Preview of the days a request would be charged. */
export const leavePreviewQuerySchema = z.object({ employeeId: z.uuid().optional(), fromDate: date, toDate: date, session: z.enum(LEAVE_SESSIONS).default('full') });

/* ------------------------------------------------------------------ */
/* Comp off                                                            */
/* ------------------------------------------------------------------ */

export const compOffInputSchema = z.object({
  employeeId: z.uuid().optional(),
  workedDate: date,
  duration: z.enum(['full', 'half']).default('full'),
  reason,
});
export type CompOffInput = z.input<typeof compOffInputSchema>;
export const compOffQuerySchema = leaveRequestQuerySchema;

export interface CompOffDTO extends Decidable {
  workedDate: string;
  days: number;
  leaveType: Option;
  leavePolicy: string | null;
}

/* ------------------------------------------------------------------ */
/* Balances                                                            */
/* ------------------------------------------------------------------ */

export const balanceQuerySchema = listQuery.and(z.object({ leaveTypeId: listQuery.shape.teamId }));

export interface LeaveBalanceItem {
  leaveType: Option & { category: (typeof LEAVE_CATEGORIES)[number] };
  /** Days granted for this leave year (pro-rated from joining; monthly accrual for auto-earned types). */
  granted: number;
  carriedForward: number;
  /** Approved comp-off credits. */
  credited: number;
  /** Manual adjustments (signed). */
  adjusted: number;
  entitlement: number;
  /** Unused days from last year beyond the carry-forward limit. */
  expired: number;
  consumed: number;
  pending: number;
  balance: number;
  /** Balance minus pending requests. */
  available: number;
}
export interface LeaveBalanceRow {
  employee: EmployeeRef & { designation: string | null };
  policy: Option | null;
  cycle: { start: string; end: string } | null;
  items: LeaveBalanceItem[];
}

export const leaveAdjustmentSchema = z.object({
  employeeId: z.uuid(),
  leaveTypeId: z.uuid('Choose a leave type'),
  days: z
    .number({ error: 'Enter days' })
    .min(-366, 'At most 366 days')
    .max(366, 'At most 366 days')
    .refine((n) => n !== 0, 'Enter a non-zero number of days')
    .refine((n) => (n * 2) % 1 === 0, 'Use whole or half days'),
  reason,
});
export type LeaveAdjustmentInput = z.infer<typeof leaveAdjustmentSchema>;

export const LEAVE_TRANSACTION_KINDS = ['granted', 'carried_forward', 'expired', 'credited', 'adjusted', 'consumed'] as const;
export const LEAVE_TRANSACTION_LABELS: Record<(typeof LEAVE_TRANSACTION_KINDS)[number], string> = {
  granted: 'Granted',
  carried_forward: 'Carried forward',
  expired: 'Expired',
  credited: 'Comp off credited',
  adjusted: 'Adjusted',
  consumed: 'Leave taken',
};
export interface LeaveTransactionDTO {
  date: string;
  kind: (typeof LEAVE_TRANSACTION_KINDS)[number];
  /** Signed: + adds to the balance, − takes from it. */
  days: number;
  note: string | null;
  by: string | null;
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

export const leaveOverviewQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM').optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  teamId: listQuery.shape.teamId,
});
export interface LeaveOverviewDTO {
  month: string;
  year: number;
  /** Approved leave days in the month, by leave type. */
  byType: { leaveType: Option; days: number }[];
  /** Approved leave days per month of the year. */
  byMonth: { month: string; days: number }[];
  pendingRequests: number;
  pendingCompOff: number;
  onLeaveToday: { employee: EmployeeRef; team: string | null; leaveType: string; session: LeaveSession }[];
}
