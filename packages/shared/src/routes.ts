import { z } from 'zod';
import { listQuery, type EmployeeRef } from './attendance.js';
import type { Option } from './organization.js';
import type { ClientPickDTO } from './tasks.js';

/**
 * Tasks → Routes and PJP Requests.
 * A route is an ordered list of client stops. A PJP (permanent journey plan) request assigns an
 * employee a route per day over up to 31 days; approving it creates a visit task per stop and day.
 */

/** Inferred: stops per route are capped so a day's visits fit in the default visit window. */
export const MAX_ROUTE_STOPS = 25;
export const MAX_PJP_DAYS = 31;
/** Inferred: approved plans become tasks from 09:00, one slot per stop. */
export const PJP_DAY_START = '09:00';
export const PJP_VISIT_MINUTES = 30;

const date = z.iso.date('Use a valid date');
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/* ---------- Routes ---------- */

export const routeInputSchema = z.object({
  name: z.string().trim().min(1, 'Route name is required').max(60, 'At most 60 characters'),
  description: z.string().trim().max(255, 'At most 255 characters').nullish().transform((v) => v || null),
  active: z.boolean().default(true),
  clientIds: z
    .array(z.uuid('Invalid client'))
    .min(1, 'Add at least one client')
    .max(MAX_ROUTE_STOPS, `At most ${MAX_ROUTE_STOPS} stops`)
    .refine((ids) => new Set(ids).size === ids.length, 'A client can appear only once in a route'),
});
export type RouteInput = z.input<typeof routeInputSchema>;
export type RouteInputParsed = z.output<typeof routeInputSchema>;

export const ROUTE_STATUSES = ['active', 'inactive', 'all'] as const;
export const routeQuerySchema = listQuery.omit({ teamId: true }).extend({ status: z.enum(ROUTE_STATUSES).default('all') });
export type RouteQuery = z.output<typeof routeQuerySchema>;

export interface RouteDTO {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  /** In visiting order. */
  stops: ClientPickDTO[];
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ---------- PJP requests ---------- */

export const PJP_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type PjpStatus = (typeof PJP_STATUSES)[number];
export const PJP_STATUS_LABELS: Record<PjpStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

export const pjpInputSchema = z
  .object({
    employeeId: z.uuid('Choose an employee'),
    fromDate: date,
    toDate: date,
    notes: z.string().trim().max(500, 'At most 500 characters').nullish().transform((v) => v || null),
    entries: z
      .array(z.object({ date, routeId: z.uuid('Choose a route') }))
      .min(1, 'Plan a route for at least one day')
      .max(MAX_PJP_DAYS),
  })
  .superRefine((p, ctx) => {
    if (p.toDate < p.fromDate) ctx.addIssue({ code: 'custom', path: ['toDate'], message: 'End date must be on or after the start date' });
    else if (days(p.fromDate, p.toDate) >= MAX_PJP_DAYS) ctx.addIssue({ code: 'custom', path: ['toDate'], message: `Plan at most ${MAX_PJP_DAYS} days` });
    const seen = new Set<string>();
    p.entries.forEach((e, i) => {
      if (e.date < p.fromDate || e.date > p.toDate) ctx.addIssue({ code: 'custom', path: ['entries', i, 'date'], message: 'Outside the plan dates' });
      if (seen.has(e.date)) ctx.addIssue({ code: 'custom', path: ['entries', i, 'date'], message: 'Only one route per day' });
      seen.add(e.date);
    });
  });
export type PjpInput = z.input<typeof pjpInputSchema>;
export type PjpInputParsed = z.output<typeof pjpInputSchema>;

export const pjpDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  remarks: z.string().trim().max(500, 'At most 500 characters').nullish().transform((v) => v || null),
});
export type PjpDecisionInput = z.input<typeof pjpDecisionSchema>;

export const pjpQuerySchema = listQuery.extend({ status: z.enum([...PJP_STATUSES, 'all']).default('all') });
export type PjpQuery = z.output<typeof pjpQuerySchema>;

export interface PjpDTO {
  id: string;
  employee: EmployeeRef;
  team: string | null;
  fromDate: string;
  toDate: string;
  status: PjpStatus;
  notes: string | null;
  /** Planned days, by date. */
  entries: { date: string; route: Option; stopCount: number }[];
  submittedBy: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionRemarks: string | null;
  /** Visit tasks created on approval (not counting deleted ones). */
  taskCount: number;
  createdAt: string;
  /** The caller may approve or reject it. */
  canDecide: boolean;
  /** The caller may cancel it. */
  canCancel: boolean;
}

export interface PjpDecisionResult {
  pjp: PjpDTO;
  /** Visit tasks created by an approval. */
  tasksCreated: number;
}

export interface PjpOptionsDTO {
  routes: (Option & { stopCount: number })[];
}
