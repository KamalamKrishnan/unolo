import type { Prisma } from '../../generated/prisma/client.js';
import { hasPermission, type Paginated, type RegularisationDecision, type RegularisationDTO } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../../utils/errors.js';
import { dbDate, keyOfDbDate, localDateKey } from '../../utils/dates.js';
import { companyTz, employeeFilter, employeeRef, employeeScope } from './engine.js';
import { regularisationDecided, regularisationSubmitted } from '../notifications/events.js';

/** How far back a regularisation may be requested. */
export const REGULARISATION_WINDOW_DAYS = 60;

const include = {
  employee: {
    select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, userId: true, reportingManagerId: true, team: { select: { name: true } }, reportingManager: { select: { name: true } } },
  },
} satisfies Prisma.RegularisationRequestInclude;
type Row = Prisma.RegularisationRequestGetPayload<{ include: typeof include }>;

/**
 * Approvers: anyone with attendance:approve over the employee — "all" scope for the company,
 * otherwise only the employee's reporting manager. Nobody approves their own request.
 */
function canDecide(auth: AuthContext, r: Row) {
  if (r.status !== 'pending' || auth.apiKeyId) return false;
  if (!hasPermission(auth.session.user.permissions, 'attendance:approve')) return false;
  if (r.employee.userId === auth.userId) return false;
  return auth.session.user.scope === 'all' || r.employee.reportingManagerId === auth.userId;
}

const canCancel = (auth: AuthContext, r: Row) => r.status === 'pending' && !auth.apiKeyId && (r.submittedById === auth.userId || r.employee.userId === auth.userId);

async function toDTOs(auth: AuthContext, rows: Row[]): Promise<RegularisationDTO[]> {
  const userIds = [...new Set(rows.flatMap((r) => [r.submittedById, r.decidedById]).filter((x): x is string => !!x))];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    id: r.id,
    employee: employeeRef(r.employee),
    team: r.employee.team?.name ?? null,
    date: keyOfDbDate(r.date),
    session: r.session as RegularisationDTO['session'],
    inTime: r.inTime,
    outTime: r.outTime,
    reason: r.reason,
    rejectReason: r.rejectReason,
    status: r.status as RegularisationDTO['status'],
    submittedAt: r.createdAt.toISOString(),
    submittedBy: r.submittedById ? (users.get(r.submittedById) ?? null) : null,
    pendingWith: r.status === 'pending' ? (r.employee.reportingManager?.name ?? 'Any admin') : null,
    decidedBy: r.decidedById ? (users.get(r.decidedById) ?? null) : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    canDecide: canDecide(auth, r),
    canCancel: canCancel(auth, r),
  }));
}

export async function listRequests(
  auth: AuthContext,
  q: { page: number; pageSize: number; search: string; teamId: string[]; status: RegularisationDTO['status'] | 'all' },
): Promise<Paginated<RegularisationDTO>> {
  const where: Prisma.RegularisationRequestWhereInput = {
    companyId: auth.companyId,
    employee: employeeFilter(auth, q, { includeInactive: true }),
    ...(q.status === 'all' ? {} : { status: q.status }),
  };
  const [total, rows] = await Promise.all([
    prisma.regularisationRequest.count({ where }),
    prisma.regularisationRequest.findMany({ where, include, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: await toDTOs(auth, rows), total, page: q.page, pageSize: q.pageSize };
}

async function getRow(auth: AuthContext, id: string) {
  const r = await prisma.regularisationRequest.findFirst({ where: { id, companyId: auth.companyId, employee: employeeScope(auth) }, include });
  if (!r) throw notFound('Request not found.');
  return r;
}

interface CreateParsed {
  employeeId?: string;
  date: string;
  session: 'full' | 'first_half' | 'second_half';
  inTime: string;
  outTime: string;
  reason: string;
}

export async function createRequest(auth: AuthContext, input: CreateParsed) {
  if (auth.apiKeyId) throw forbidden();
  // A Marketing Person always requests for their own employee record.
  const own = await prisma.employee.findFirst({ where: { companyId: auth.companyId, userId: auth.userId, deletedAt: null }, select: { id: true } });
  let employeeId = input.employeeId ?? own?.id;
  if (auth.session.user.scope !== 'all') {
    if (!own) throw badRequest('Your login is not linked to an employee record.');
    if (input.employeeId && input.employeeId !== own.id) throw forbidden('You can only request regularisation for yourself.');
    employeeId = own.id;
  }
  if (!employeeId) throw badRequest('Choose an employee.', { employeeId: 'Choose an employee.' });
  const emp = await prisma.employee.findFirst({ where: { ...employeeScope(auth), id: employeeId }, select: { id: true, joiningDate: true } });
  if (!emp) throw badRequest('Employee not found.', { employeeId: 'Employee not found.' });

  const today = localDateKey(new Date(), await companyTz(auth.companyId));
  const earliest = new Date(Date.parse(today) - REGULARISATION_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (input.date > today) throw badRequest('You cannot regularise a future date.', { date: 'You cannot regularise a future date.' });
  if (input.date < earliest) throw badRequest(`Requests can go back at most ${REGULARISATION_WINDOW_DAYS} days.`, { date: `Choose a date within the last ${REGULARISATION_WINDOW_DAYS} days.` });
  if (emp.joiningDate && input.date < keyOfDbDate(emp.joiningDate)) throw badRequest('The date is before the joining date.', { date: 'The date is before the joining date.' });
  if (await prisma.regularisationRequest.findFirst({ where: { employeeId, date: dbDate(input.date), status: 'pending' }, select: { id: true } }))
    throw conflict('A pending request already exists for this date.');

  const r = await prisma.regularisationRequest.create({
    data: { companyId: auth.companyId, employeeId, date: dbDate(input.date), session: input.session, inTime: input.inTime, outTime: input.outTime, reason: input.reason, submittedById: auth.userId },
    include,
  });
  await regularisationSubmitted(r.id, auth.userId);
  return (await toDTOs(auth, [r]))[0]!;
}

/** Approving writes the corrected day into the muster (full day → P, a half session → HD). */
export async function decideRequest(auth: AuthContext, id: string, d: RegularisationDecision) {
  const r = await getRow(auth, id);
  if (r.status !== 'pending') throw conflict(`This request is already ${r.status}.`);
  if (!canDecide(auth, r)) throw forbidden('You cannot approve or reject this request.');
  await prisma.$transaction(async (tx) => {
    // Guards against two approvers acting at once.
    const n = await tx.regularisationRequest.updateMany({
      where: { id, status: 'pending' },
      data: d.decision === 'approve' ? { status: 'approved', decidedById: auth.userId, decidedAt: new Date() } : { status: 'rejected', rejectReason: d.rejectReason ?? null, decidedById: auth.userId, decidedAt: new Date() },
    });
    if (n.count !== 1) throw conflict('This request was already decided.');
    if (d.decision === 'approve') {
      const data = { status: r.session === 'full' ? 'P' : 'HD', source: 'regularisation', inTime: r.inTime, outTime: r.outTime, note: r.reason, setById: auth.userId };
      await tx.attendanceOverride.upsert({ where: { employeeId_date: { employeeId: r.employeeId, date: r.date } }, update: data, create: { employeeId: r.employeeId, date: r.date, ...data } });
    }
  });
  await regularisationDecided(id, auth.userId);
  return (await toDTOs(auth, [await getRow(auth, id)]))[0]!;
}

/** The submitter (or the employee) may withdraw a pending request. */
export async function cancelRequest(auth: AuthContext, id: string) {
  const r = await getRow(auth, id);
  if (r.status === 'pending' && !canCancel(auth, r)) throw forbidden('Only the person who raised this request can cancel it.');
  const n = await prisma.regularisationRequest.updateMany({ where: { id, status: 'pending' }, data: { status: 'cancelled' } });
  if (n.count !== 1) throw conflict(`This request is already ${r.status}.`);
  return (await toDTOs(auth, [await getRow(auth, id)]))[0]!;
}
