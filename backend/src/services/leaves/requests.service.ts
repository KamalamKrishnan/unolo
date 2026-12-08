import type { Prisma } from '../../generated/prisma/client.js';
import {
  COMP_OFF_WINDOW_DAYS,
  hasPermission,
  type CompOffDTO,
  type LeaveAdjustmentInput,
  type LeaveDecision,
  type LeaveOptionsDTO,
  type LeaveRequestDTO,
  type Paginated,
  type RequestStatus,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../../utils/errors.js';
import { addDays, dbDate, keyOfDbDate, localDateKey } from '../../utils/dates.js';
import { filesOf, setAttachedFiles } from '../files/files.service.js';
import { companyTz, employeeFilter, employeeRef, employeeScope, loadCalendar, scheduleFor } from '../attendance/engine.js';
import { balancesFor, chargeableDays, cycleFor } from './balance.js';
import { leaveDecided, leaveSubmitted } from '../notifications/events.js';

/* ------------------------------------------------------------------ */
/* Approval flow (shared by leave and comp-off requests)               */
/* ------------------------------------------------------------------ */

const employeeInclude = {
  select: {
    id: true,
    firstName: true,
    lastName: true,
    internalId: true,
    userCode: true,
    userId: true,
    reportingManagerId: true,
    team: { select: { name: true } },
    reportingManager: { select: { name: true } },
    leavePolicy: { select: { name: true, approvalFlow: true } },
  },
} as const;

interface FlowRow {
  status: string;
  stage: number;
  employee: { userId: string | null; reportingManagerId: string | null; reportingManager: { name: string } | null; leavePolicy: { approvalFlow: string } | null };
}

/**
 * Approval follows the employee's leave policy:
 * - manager: the reporting manager (or any all-scope approver)
 * - manager_then_admin: the reporting manager, then an all-scope approver. An all-scope
 *   approver acting at stage 1 completes both stages.
 * - admin: all-scope approvers only
 * Nobody decides their own request.
 */
function canDecide(auth: AuthContext, r: FlowRow) {
  if (r.status !== 'pending' || auth.apiKeyId) return false;
  if (!hasPermission(auth.session.user.permissions, 'leaves:approve')) return false;
  if (r.employee.userId === auth.userId) return false;
  const all = auth.session.user.scope === 'all';
  const flow = r.employee.leavePolicy?.approvalFlow ?? 'manager';
  if (flow === 'admin' || r.stage === 2) return all;
  return all || r.employee.reportingManagerId === auth.userId;
}

function pendingWith(r: FlowRow) {
  if (r.status !== 'pending') return null;
  const flow = r.employee.leavePolicy?.approvalFlow ?? 'manager';
  if (flow === 'admin' || r.stage === 2) return 'Any admin';
  return r.employee.reportingManager?.name ?? 'Any admin';
}

/** The decision to store: approving at stage 1 of a two-step flow by a manager moves it to stage 2. */
function nextState(auth: AuthContext, r: FlowRow, d: LeaveDecision): { status: RequestStatus; stage: number } {
  if (d.decision === 'reject') return { status: 'rejected', stage: r.stage };
  const flow = r.employee.leavePolicy?.approvalFlow ?? 'manager';
  if (flow === 'manager_then_admin' && r.stage === 1 && auth.session.user.scope !== 'all') return { status: 'pending', stage: 2 };
  return { status: 'approved', stage: r.stage };
}

async function userNames(ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  return new Map((await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
}

async function todayFor(companyId: string) {
  return localDateKey(new Date(), await companyTz(companyId));
}

/** Resolves who a request is for: own-scope users always act for their own employee record. */
async function resolveEmployee(auth: AuthContext, employeeId: string | undefined) {
  if (auth.apiKeyId) throw forbidden();
  const own = await prisma.employee.findFirst({ where: { companyId: auth.companyId, userId: auth.userId, deletedAt: null }, select: { id: true } });
  let id = employeeId ?? own?.id;
  if (auth.session.user.scope !== 'all') {
    if (!own) throw badRequest('Your login is not linked to an employee record.');
    if (employeeId && employeeId !== own.id) throw forbidden('You can only apply for yourself.');
    id = own.id;
  }
  if (!id) throw badRequest('Choose an employee.', { employeeId: 'Choose an employee.' });
  const emp = await prisma.employee.findFirst({
    where: { ...employeeScope(auth), id, active: true },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      internalId: true,
      userCode: true,
      joiningDate: true,
      leavePolicy: { select: { id: true, name: true, cycleStartMonth: true, rules: { include: { leaveType: true } } } },
    },
  });
  if (!emp) throw badRequest('Employee not found.', { employeeId: 'Employee not found.' });
  return emp;
}

async function targetEmployee(auth: AuthContext, employeeId: string | undefined) {
  const emp = await resolveEmployee(auth, employeeId);
  if (!emp.leavePolicy) throw badRequest('No leave policy is assigned to this employee. Assign one in Organization → Employees.');
  return { ...emp, leavePolicy: emp.leavePolicy };
}

/* ------------------------------------------------------------------ */
/* Leave requests                                                      */
/* ------------------------------------------------------------------ */

const leaveInclude = { employee: employeeInclude, leaveType: { select: { id: true, name: true } } } satisfies Prisma.LeaveRequestInclude;
type LeaveRow = Prisma.LeaveRequestGetPayload<{ include: typeof leaveInclude }>;

async function leaveDTOs(auth: AuthContext, rows: LeaveRow[]): Promise<LeaveRequestDTO[]> {
  const names = await userNames(rows.flatMap((r) => [r.submittedById, r.decidedById]));
  const today = await todayFor(auth.companyId);
  const files = await filesOf('leave', rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id,
    employee: employeeRef(r.employee),
    team: r.employee.team?.name ?? null,
    leaveType: r.leaveType,
    fromDate: keyOfDbDate(r.fromDate),
    toDate: keyOfDbDate(r.toDate),
    session: r.session as LeaveRequestDTO['session'],
    days: Number(r.days),
    attachments: files.get(r.id) ?? [],
    reason: r.reason,
    remarks: r.remarks,
    status: r.status as RequestStatus,
    submittedAt: r.createdAt.toISOString(),
    submittedBy: r.submittedById ? (names.get(r.submittedById) ?? null) : null,
    pendingWith: pendingWith(r),
    decidedBy: r.decidedById ? (names.get(r.decidedById) ?? null) : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    canDecide: canDecide(auth, r),
    canCancel: canCancelLeave(auth, r, today),
  }));
}

/** The requester (or the employee) may cancel a pending request, or an approved one that has not started. */
function canCancelLeave(auth: AuthContext, r: { status: string; submittedById: string | null; fromDate: Date; employee: { userId: string | null } }, today: string) {
  if (auth.apiKeyId || (r.submittedById !== auth.userId && r.employee.userId !== auth.userId)) return false;
  return r.status === 'pending' || (r.status === 'approved' && keyOfDbDate(r.fromDate) > today);
}

export async function listLeaveRequests(auth: AuthContext, q: { page: number; pageSize: number; search: string; teamId: string[]; status: RequestStatus | 'all' }): Promise<Paginated<LeaveRequestDTO>> {
  const where: Prisma.LeaveRequestWhereInput = { companyId: auth.companyId, employee: employeeFilter(auth, q, { includeInactive: true }), ...(q.status === 'all' ? {} : { status: q.status }) };
  const [total, rows] = await Promise.all([
    prisma.leaveRequest.count({ where }),
    prisma.leaveRequest.findMany({ where, include: leaveInclude, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: await leaveDTOs(auth, rows), total, page: q.page, pageSize: q.pageSize };
}

async function leaveRow(auth: AuthContext, id: string) {
  const r = await prisma.leaveRequest.findFirst({ where: { id, companyId: auth.companyId, employee: employeeScope(auth) }, include: leaveInclude });
  if (!r) throw notFound('Leave request not found.');
  return r;
}

/** Leave types an employee can apply for, with what is left. */
export async function leaveOptions(auth: AuthContext, employeeId: string | undefined): Promise<LeaveOptionsDTO> {
  const emp = await resolveEmployee(auth, employeeId);
  if (!emp.leavePolicy) return { employee: employeeRef(emp), policy: null, types: [] };
  const [row] = await balancesFor({ id: emp.id }, await todayFor(auth.companyId));
  const half = new Map(emp.leavePolicy.rules.map((r) => [r.leaveTypeId, r.allowHalfDay]));
  return {
    employee: employeeRef(emp),
    policy: { id: emp.leavePolicy.id, name: emp.leavePolicy.name },
    types: (row?.items ?? []).map((i) => ({ leaveType: i.leaveType, allowHalfDay: half.get(i.leaveType.id) ?? true, balance: i.balance, available: i.available })),
  };
}

export async function previewLeave(auth: AuthContext, q: { employeeId?: string; fromDate: string; toDate: string; session: string }) {
  const emp = await targetEmployee(auth, q.employeeId);
  const r = await chargeableDays(auth.companyId, emp.id, q.fromDate, q.toDate, q.session);
  return { days: r.days };
}

interface LeaveParsed {
  employeeId?: string;
  leaveTypeId: string;
  fromDate: string;
  toDate: string;
  session: 'full' | 'first_half' | 'second_half';
  reason: string;
  attachmentIds?: string[];
}

export async function createLeaveRequest(auth: AuthContext, input: LeaveParsed) {
  const emp = await targetEmployee(auth, input.employeeId);
  const rule = emp.leavePolicy.rules.find((r) => r.leaveTypeId === input.leaveTypeId);
  if (!rule) throw badRequest('This leave type is not in the employee’s leave policy.', { leaveTypeId: 'Not in the employee’s leave policy' });
  if (input.session !== 'full' && !rule.allowHalfDay) throw badRequest('Half days are not allowed for this leave type.', { session: 'Half days are not allowed for this leave type' });
  const joined = emp.joiningDate ? keyOfDbDate(emp.joiningDate) : null;
  if (joined && input.fromDate < joined) throw badRequest('The leave starts before the joining date.', { fromDate: 'Before the joining date' });
  const cycle = cycleFor(input.fromDate, emp.leavePolicy.cycleStartMonth);
  if (input.toDate > cycle.end) throw badRequest(`A request must stay within one leave year (ends ${cycle.end}). Split it into two requests.`, { toDate: `The leave year ends on ${cycle.end}` });

  const overlap = await prisma.leaveRequest.findFirst({
    where: { employeeId: emp.id, status: { in: ['pending', 'approved'] }, fromDate: { lte: dbDate(input.toDate) }, toDate: { gte: dbDate(input.fromDate) } },
    select: { fromDate: true, toDate: true, status: true },
  });
  if (overlap) throw conflict(`These dates overlap a ${overlap.status} leave (${keyOfDbDate(overlap.fromDate)} to ${keyOfDbDate(overlap.toDate)}).`);

  const { days } = await chargeableDays(auth.companyId, emp.id, input.fromDate, input.toDate, input.session);
  if (days === 0) throw badRequest('The selected dates are all weekly offs or holidays, so no leave is needed.', { fromDate: 'No working days in this range' });
  // Check against the leave's own year: as of today within the current year (accrual to date),
  // or as of the start date for another year.
  const today = await todayFor(auth.companyId);
  const asOf = cycleFor(today, emp.leavePolicy.cycleStartMonth).start === cycle.start && today > input.fromDate ? today : input.fromDate;
  const [bal] = await balancesFor({ id: emp.id }, asOf, undefined, [input.leaveTypeId]);
  const available = bal?.items[0]?.available ?? 0;
  if (days > available) throw badRequest(`Not enough balance: ${days} day${days === 1 ? '' : 's'} requested, ${available} available.`, { leaveTypeId: `Only ${available} day${available === 1 ? '' : 's'} available` });

  const r = await prisma.$transaction(async (tx) => {
    const row = await tx.leaveRequest.create({
      data: { companyId: auth.companyId, employeeId: emp.id, leaveTypeId: input.leaveTypeId, fromDate: dbDate(input.fromDate), toDate: dbDate(input.toDate), session: input.session, days, reason: input.reason, submittedById: auth.userId },
      include: leaveInclude,
    });
    await setAttachedFiles(tx, auth, ['leave_attachment'], { type: 'leave', id: row.id }, input.attachmentIds ?? []);
    return row;
  });
  await leaveSubmitted('leave', r.id, auth.userId);
  return (await leaveDTOs(auth, [r]))[0]!;
}

export async function decideLeaveRequest(auth: AuthContext, id: string, d: LeaveDecision) {
  const r = await leaveRow(auth, id);
  if (r.status !== 'pending') throw conflict(`This request is already ${r.status}.`);
  if (!canDecide(auth, r)) throw forbidden('You cannot approve or reject this request.');
  const next = nextState(auth, r, d);
  const n = await prisma.leaveRequest.updateMany({
    where: { id, status: 'pending', stage: r.stage },
    data: { ...next, remarks: d.remarks || null, decidedById: auth.userId, decidedAt: new Date() },
  });
  if (n.count !== 1) throw conflict('This request was already decided.');
  await leaveDecided('leave', id, auth.userId);
  return (await leaveDTOs(auth, [await leaveRow(auth, id)]))[0]!;
}

export async function cancelLeaveRequest(auth: AuthContext, id: string) {
  const r = await leaveRow(auth, id);
  if (!canCancelLeave(auth, r, await todayFor(auth.companyId))) {
    if (r.status === 'approved') throw conflict('Approved leave can only be cancelled before it starts.');
    if (r.status !== 'pending') throw conflict(`This request is already ${r.status}.`);
    throw forbidden('Only the person who applied can cancel this request.');
  }
  const n = await prisma.leaveRequest.updateMany({ where: { id, status: r.status }, data: { status: 'cancelled' } });
  if (n.count !== 1) throw conflict('This request changed in the meantime. Refresh and try again.');
  return (await leaveDTOs(auth, [await leaveRow(auth, id)]))[0]!;
}

/* ------------------------------------------------------------------ */
/* Comp off                                                            */
/* ------------------------------------------------------------------ */

const compInclude = { employee: employeeInclude, leaveType: { select: { id: true, name: true } } } satisfies Prisma.CompOffRequestInclude;
type CompRow = Prisma.CompOffRequestGetPayload<{ include: typeof compInclude }>;

async function compDTOs(auth: AuthContext, rows: CompRow[]): Promise<CompOffDTO[]> {
  const names = await userNames(rows.flatMap((r) => [r.submittedById, r.decidedById]));
  return rows.map((r) => ({
    id: r.id,
    employee: employeeRef(r.employee),
    team: r.employee.team?.name ?? null,
    workedDate: keyOfDbDate(r.workedDate),
    days: Number(r.days),
    leaveType: r.leaveType,
    leavePolicy: r.employee.leavePolicy?.name ?? null,
    reason: r.reason,
    remarks: r.remarks,
    status: r.status as RequestStatus,
    submittedAt: r.createdAt.toISOString(),
    submittedBy: r.submittedById ? (names.get(r.submittedById) ?? null) : null,
    pendingWith: pendingWith(r),
    decidedBy: r.decidedById ? (names.get(r.decidedById) ?? null) : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    canDecide: canDecide(auth, r),
    canCancel: r.status === 'pending' && !auth.apiKeyId && (r.submittedById === auth.userId || r.employee.userId === auth.userId),
  }));
}

export async function listCompOff(auth: AuthContext, q: { page: number; pageSize: number; search: string; teamId: string[]; status: RequestStatus | 'all' }): Promise<Paginated<CompOffDTO>> {
  const where: Prisma.CompOffRequestWhereInput = { companyId: auth.companyId, employee: employeeFilter(auth, q, { includeInactive: true }), ...(q.status === 'all' ? {} : { status: q.status }) };
  const [total, rows] = await Promise.all([
    prisma.compOffRequest.count({ where }),
    prisma.compOffRequest.findMany({ where, include: compInclude, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: await compDTOs(auth, rows), total, page: q.page, pageSize: q.pageSize };
}

async function compRow(auth: AuthContext, id: string) {
  const r = await prisma.compOffRequest.findFirst({ where: { id, companyId: auth.companyId, employee: employeeScope(auth) }, include: compInclude });
  if (!r) throw notFound('Comp off request not found.');
  return r;
}

/**
 * A comp-off credit is for a day the employee worked (punched in) although it was a weekly off
 * or a public holiday. The credit goes to the comp-off leave type in their policy.
 */
export async function createCompOff(auth: AuthContext, input: { employeeId?: string; workedDate: string; duration: 'full' | 'half'; reason: string }) {
  const emp = await targetEmployee(auth, input.employeeId);
  const rule = emp.leavePolicy.rules.find((r) => r.leaveType.category === 'comp_off');
  if (!rule) throw badRequest('The employee’s leave policy has no Compensatory Off leave type.');
  if (input.duration === 'half' && !rule.allowHalfDay) throw badRequest('Half-day comp off is not allowed by the policy.', { duration: 'Half days are not allowed' });
  const today = await todayFor(auth.companyId);
  if (input.workedDate >= today) throw badRequest('Choose a past date you worked on.', { workedDate: 'Choose a past date' });
  if (input.workedDate < addDays(today, -COMP_OFF_WINDOW_DAYS)) throw badRequest(`Comp off can be claimed for the last ${COMP_OFF_WINDOW_DAYS} days only.`, { workedDate: `Within the last ${COMP_OFF_WINDOW_DAYS} days` });

  const cal = await loadCalendar(auth.companyId, { id: emp.id }, input.workedDate, input.workedDate);
  const e = cal.employees[0]!;
  const holiday = e.holidayPlan?.holidays.some((h) => !h.holiday.optional && keyOfDbDate(h.holiday.date) === input.workedDate);
  if (!holiday && scheduleFor(cal, e, input.workedDate).working)
    throw badRequest('That day was a scheduled working day. Comp off is for working on a weekly off or holiday.', { workedDate: 'Not a weekly off or holiday' });
  if (!(cal.punches.get(`${emp.id}|${input.workedDate}`) ?? []).some((p) => p.type === 'IN'))
    throw badRequest('There is no punch-in on that day. Regularise the attendance first.', { workedDate: 'No punch-in on this day' });
  if (await prisma.compOffRequest.findFirst({ where: { employeeId: emp.id, workedDate: dbDate(input.workedDate), status: { in: ['pending', 'approved'] } }, select: { id: true } }))
    throw conflict('A comp off for this day was already requested.');

  const r = await prisma.compOffRequest.create({
    data: { companyId: auth.companyId, employeeId: emp.id, leaveTypeId: rule.leaveTypeId, workedDate: dbDate(input.workedDate), days: input.duration === 'full' ? 1 : 0.5, reason: input.reason, submittedById: auth.userId },
    include: compInclude,
  });
  await leaveSubmitted('compoff', r.id, auth.userId);
  return (await compDTOs(auth, [r]))[0]!;
}

export async function decideCompOff(auth: AuthContext, id: string, d: LeaveDecision) {
  const r = await compRow(auth, id);
  if (r.status !== 'pending') throw conflict(`This request is already ${r.status}.`);
  if (!canDecide(auth, r)) throw forbidden('You cannot approve or reject this request.');
  const next = nextState(auth, r, d);
  // The credit counts in the leave year it is approved in, not the year of the worked day.
  const creditedOn = next.status === 'approved' ? dbDate(await todayFor(auth.companyId)) : null;
  const n = await prisma.compOffRequest.updateMany({ where: { id, status: 'pending', stage: r.stage }, data: { ...next, creditedOn, remarks: d.remarks || null, decidedById: auth.userId, decidedAt: new Date() } });
  if (n.count !== 1) throw conflict('This request was already decided.');
  await leaveDecided('compoff', id, auth.userId);
  return (await compDTOs(auth, [await compRow(auth, id)]))[0]!;
}

export async function cancelCompOff(auth: AuthContext, id: string) {
  const r = await compRow(auth, id);
  const [dto] = await compDTOs(auth, [r]);
  if (!dto!.canCancel) {
    if (r.status !== 'pending') throw conflict(`This request is already ${r.status}.`);
    throw forbidden('Only the person who raised this request can cancel it.');
  }
  const n = await prisma.compOffRequest.updateMany({ where: { id, status: 'pending' }, data: { status: 'cancelled' } });
  if (n.count !== 1) throw conflict('This request was already decided.');
  return (await compDTOs(auth, [await compRow(auth, id)]))[0]!;
}

/* ------------------------------------------------------------------ */
/* Balance adjustments                                                 */
/* ------------------------------------------------------------------ */

export async function adjustBalance(auth: AuthContext, input: LeaveAdjustmentInput) {
  const emp = await prisma.employee.findFirst({
    where: { ...employeeScope(auth), id: input.employeeId },
    select: { id: true, leavePolicy: { select: { cycleStartMonth: true, rules: { select: { leaveTypeId: true } } } } },
  });
  if (!emp) throw badRequest('Employee not found.', { employeeId: 'Employee not found.' });
  if (!emp.leavePolicy) throw badRequest('No leave policy is assigned to this employee.');
  if (!emp.leavePolicy.rules.some((r) => r.leaveTypeId === input.leaveTypeId)) throw badRequest('This leave type is not in the employee’s leave policy.', { leaveTypeId: 'Not in the policy' });
  const today = await todayFor(auth.companyId);
  const cycle = cycleFor(today, emp.leavePolicy.cycleStartMonth);
  if (input.days < 0) {
    const [bal] = await balancesFor({ id: emp.id }, today, undefined, [input.leaveTypeId]);
    const available = bal?.items[0]?.available ?? 0;
    if (available + input.days < 0) throw badRequest(`This would make the balance negative (${available} available).`, { days: `At most ${available} can be deducted` });
  }
  await prisma.leaveAdjustment.create({ data: { companyId: auth.companyId, employeeId: emp.id, leaveTypeId: input.leaveTypeId, cycleStart: dbDate(cycle.start), days: input.days, reason: input.reason, createdById: auth.userId } });
  const [row] = await balancesFor({ id: emp.id }, today, undefined, [input.leaveTypeId]);
  return row!;
}

