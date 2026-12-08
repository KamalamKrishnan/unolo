/**
 * Tasks → Routes and PJP Requests.
 * Routes are company-wide ordered client lists (tasks:view to read, tasks:edit to manage).
 * PJP requests plan a route per day for an employee in the caller's scope (tasks:create to submit);
 * approving one (tasks:edit, not for your own plan) creates a visit task per stop and day.
 */
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
import {
  PJP_DAY_START,
  PJP_VISIT_MINUTES,
  hasPermission,
  type Paginated,
  type PjpDecisionInput,
  type PjpDecisionResult,
  type PjpDTO,
  type PjpInputParsed,
  type PjpOptionsDTO,
  type PjpQuery,
  type PjpStatus,
  type RouteDTO,
  type RouteInputParsed,
  type RouteQuery,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../../utils/errors.js';
import { dbDate, keyOfDbDate, localDateKey, zonedTimeToUtc } from '../../utils/dates.js';
import { companyTz, employeeFilter, employeeRef, employeeScope } from '../attendance/engine.js';
import { clientScope } from '../clients/clients.service.js';
import { tasksAssigned } from '../notifications/events.js';

async function userNames(ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map<string, string>();
  return new Map((await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

const clientSelect = { id: true, name: true, code: true, address: true, lat: true, lng: true } as const;
const routeInclude = {
  stops: { orderBy: { position: 'asc' }, include: { client: { select: { ...clientSelect, deletedAt: true } } } },
} satisfies Prisma.RouteInclude;
type RouteRow = Prisma.RouteGetPayload<{ include: typeof routeInclude }>;

function routeDTO(r: RouteRow, names: Map<string, string>): RouteDTO {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    active: r.active,
    // Deleted clients drop out of the route.
    stops: r.stops.filter((s) => !s.client.deletedAt).map(({ client: { deletedAt: _d, ...c } }) => c),
    createdBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

async function routeDTOs(rows: RouteRow[]) {
  const names = await userNames(rows.map((r) => r.createdById));
  return rows.map((r) => routeDTO(r, names));
}

export async function listRoutes(auth: AuthContext, q: RouteQuery): Promise<Paginated<RouteDTO>> {
  const and: Prisma.RouteWhereInput[] = [{ companyId: auth.companyId, deletedAt: null }];
  if (q.status !== 'all') and.push({ active: q.status === 'active' });
  for (const t of q.search.trim().split(/\s+/).filter(Boolean).slice(0, 4))
    and.push({ OR: [{ name: { contains: t, mode: 'insensitive' } }, { stops: { some: { client: { name: { contains: t, mode: 'insensitive' } } } } }] });
  const where = { AND: and };
  const [total, rows] = await prisma.$transaction([
    prisma.route.count({ where }),
    prisma.route.findMany({ where, include: routeInclude, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: await routeDTOs(rows), total, page: q.page, pageSize: q.pageSize };
}

async function findRoute(auth: AuthContext, id: string) {
  const row = await prisma.route.findFirst({ where: { id, companyId: auth.companyId, deletedAt: null }, include: routeInclude });
  if (!row) throw notFound('Route not found.');
  return row;
}

export async function getRoute(auth: AuthContext, id: string) {
  return (await routeDTOs([await findRoute(auth, id)]))[0]!;
}

/** Stops must be clients the caller can see. */
async function checkClients(auth: AuthContext, ids: string[]) {
  const scope = await clientScope(auth);
  const found = await prisma.client.count({ where: { AND: [scope.where, { id: { in: ids } }] } });
  if (found !== ids.length) throw badRequest('Some clients were not found.', { clientIds: 'Some clients were not found or were deleted' });
}

async function withNameGuard<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw badRequest('A route with this name already exists.', { name: 'Already used by another route' });
    throw e;
  }
}

async function checkName(auth: AuthContext, name: string, exceptId?: string) {
  const dup = await prisma.route.findFirst({ where: { companyId: auth.companyId, deletedAt: null, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  if (dup) throw badRequest('A route with this name already exists.', { name: 'Already used by another route' });
}

export async function createRoute(auth: AuthContext, input: RouteInputParsed) {
  if (auth.apiKeyId) throw forbidden();
  await checkName(auth, input.name);
  await checkClients(auth, input.clientIds);
  const row = await withNameGuard(() =>
    prisma.route.create({
      data: {
        companyId: auth.companyId,
        name: input.name,
        description: input.description,
        active: input.active,
        createdById: auth.userId,
        updatedById: auth.userId,
        stops: { create: input.clientIds.map((clientId, position) => ({ clientId, position })) },
      },
      include: routeInclude,
    }),
  );
  return (await routeDTOs([row]))[0]!;
}

export async function updateRoute(auth: AuthContext, id: string, input: RouteInputParsed) {
  if (auth.apiKeyId) throw forbidden();
  await findRoute(auth, id);
  await checkName(auth, input.name, id);
  await checkClients(auth, input.clientIds);
  const row = await withNameGuard(() =>
    prisma.$transaction(async (tx) => {
      await tx.routeStop.deleteMany({ where: { routeId: id } });
      return tx.route.update({
        where: { id },
        data: {
          name: input.name,
          description: input.description,
          active: input.active,
          updatedById: auth.userId,
          stops: { create: input.clientIds.map((clientId, position) => ({ clientId, position })) },
        },
        include: routeInclude,
      });
    }),
  );
  return (await routeDTOs([row]))[0]!;
}

/** Soft delete. Plans that already use the route keep showing it. */
export async function deleteRoute(auth: AuthContext, id: string) {
  if (auth.apiKeyId) throw forbidden();
  const route = await findRoute(auth, id);
  const pending = await prisma.pjpEntry.count({ where: { routeId: id, pjp: { status: 'pending' } } });
  if (pending) throw conflict(`This route is used by ${pending === 1 ? 'a pending PJP request' : `${pending} pending PJP request days`}. Decide or cancel those first.`);
  await prisma.route.update({ where: { id }, data: { deletedAt: new Date(), updatedById: auth.userId } });
  return { id, name: route.name };
}

/* ------------------------------------------------------------------ */
/* PJP requests                                                        */
/* ------------------------------------------------------------------ */

const pjpInclude = {
  employee: { select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, userId: true, team: { select: { name: true } } } },
  entries: { orderBy: { date: 'asc' }, include: { route: { select: { id: true, name: true, _count: { select: { stops: true } } } } } },
  _count: { select: { tasks: { where: { deletedAt: null } } } },
} satisfies Prisma.PjpRequestInclude;
type PjpRow = Prisma.PjpRequestGetPayload<{ include: typeof pjpInclude }>;

/** Approvers need tasks:edit and the employee in their scope; nobody decides their own plan. */
const canDecide = (auth: AuthContext, r: PjpRow) => r.status === 'pending' && !auth.apiKeyId && hasPermission(auth.session.user.permissions, 'tasks:edit') && r.employee.userId !== auth.userId;
/** Pending plans can be cancelled by whoever submitted them, the employee, or an approver. */
const canCancel = (auth: AuthContext, r: PjpRow) =>
  r.status === 'pending' && !auth.apiKeyId && (r.submittedById === auth.userId || r.employee.userId === auth.userId || hasPermission(auth.session.user.permissions, 'tasks:edit'));

async function pjpDTOs(auth: AuthContext, rows: PjpRow[]): Promise<PjpDTO[]> {
  const names = await userNames(rows.flatMap((r) => [r.submittedById, r.decidedById]));
  return rows.map((r) => ({
    id: r.id,
    employee: employeeRef(r.employee),
    team: r.employee.team?.name ?? null,
    fromDate: keyOfDbDate(r.fromDate),
    toDate: keyOfDbDate(r.toDate),
    status: r.status as PjpStatus,
    notes: r.notes,
    entries: r.entries.map((e) => ({ date: keyOfDbDate(e.date), route: { id: e.route.id, name: e.route.name }, stopCount: e.route._count.stops })),
    submittedBy: r.submittedById ? (names.get(r.submittedById) ?? null) : null,
    decidedBy: r.decidedById ? (names.get(r.decidedById) ?? null) : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionRemarks: r.decisionRemarks,
    taskCount: r._count.tasks,
    createdAt: r.createdAt.toISOString(),
    canDecide: canDecide(auth, r),
    canCancel: canCancel(auth, r),
  }));
}

export async function listPjps(auth: AuthContext, q: PjpQuery): Promise<Paginated<PjpDTO>> {
  const where: Prisma.PjpRequestWhereInput = {
    companyId: auth.companyId,
    employee: employeeFilter(auth, q, { includeInactive: true }),
    ...(q.status !== 'all' ? { status: q.status } : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.pjpRequest.count({ where }),
    prisma.pjpRequest.findMany({ where, include: pjpInclude, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: await pjpDTOs(auth, rows), total, page: q.page, pageSize: q.pageSize };
}

async function findPjp(auth: AuthContext, id: string) {
  const row = await prisma.pjpRequest.findFirst({ where: { id, companyId: auth.companyId, employee: employeeScope(auth) }, include: pjpInclude });
  if (!row) throw notFound('PJP request not found.');
  return row;
}

export async function getPjp(auth: AuthContext, id: string) {
  return (await pjpDTOs(auth, [await findPjp(auth, id)]))[0]!;
}

export async function pjpOptions(auth: AuthContext): Promise<PjpOptionsDTO> {
  const routes = await prisma.route.findMany({
    where: { companyId: auth.companyId, deletedAt: null, active: true },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, _count: { select: { stops: true } } },
  });
  return { routes: routes.map((r) => ({ id: r.id, name: r.name, stopCount: r._count.stops })) };
}

export async function createPjp(auth: AuthContext, input: PjpInputParsed) {
  if (auth.apiKeyId) throw forbidden();
  const emp = await prisma.employee.findFirst({ where: { ...employeeScope(auth), id: input.employeeId, active: true }, select: { id: true } });
  if (!emp) throw badRequest('Employee not found.', { employeeId: 'Choose an active employee you manage' });
  const tz = await companyTz(auth.companyId);
  if (input.fromDate < localDateKey(new Date(), tz)) throw badRequest('A plan can’t start in the past.', { fromDate: 'Can’t be in the past' });
  const routeIds = [...new Set(input.entries.map((e) => e.routeId))];
  const routes = await prisma.route.count({ where: { id: { in: routeIds }, companyId: auth.companyId, deletedAt: null, active: true } });
  if (routes !== routeIds.length) throw badRequest('Some routes are inactive or were deleted.', { entries: 'Choose active routes' });
  const overlap = await prisma.pjpRequest.findFirst({
    where: { companyId: auth.companyId, employeeId: emp.id, status: { in: ['pending', 'approved'] }, fromDate: { lte: dbDate(input.toDate) }, toDate: { gte: dbDate(input.fromDate) } },
    select: { id: true },
  });
  if (overlap) throw conflict('This employee already has a pending or approved plan for some of these dates.');
  const row = await prisma.pjpRequest.create({
    data: {
      companyId: auth.companyId,
      employeeId: emp.id,
      fromDate: dbDate(input.fromDate),
      toDate: dbDate(input.toDate),
      notes: input.notes,
      submittedById: auth.userId,
      entries: { create: input.entries.map((e) => ({ date: dbDate(e.date), routeId: e.routeId })) },
    },
    include: pjpInclude,
  });
  return (await pjpDTOs(auth, [row]))[0]!;
}

const hhmm = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

/**
 * Approve or reject. Approval creates, for each planned day from today on, a task per route stop at
 * consecutive visit slots from PJP_DAY_START (Inferred), linked to the client and the plan.
 */
export async function decidePjp(auth: AuthContext, id: string, input: PjpDecisionInput): Promise<PjpDecisionResult> {
  const row = await findPjp(auth, id);
  if (row.status !== 'pending') throw conflict('This request has already been decided or cancelled.');
  if (!canDecide(auth, row)) throw forbidden('You can’t decide this request.');
  const tz = await companyTz(auth.companyId);
  const today = localDateKey(new Date(), tz);
  const status = input.decision === 'approve' ? 'approved' : 'rejected';
  const [startH, startM] = PJP_DAY_START.split(':').map(Number) as [number, number];

  const created = await prisma.$transaction(async (tx) => {
    const { count } = await tx.pjpRequest.updateMany({
      where: { id, status: 'pending' },
      data: { status, decidedById: auth.userId, decidedAt: new Date(), decisionRemarks: input.remarks ?? null },
    });
    if (!count) throw conflict('This request has already been decided or cancelled.');
    if (status !== 'approved') return [] as string[];
    const routes = await tx.route.findMany({
      where: { id: { in: [...new Set(row.entries.map((e) => e.route.id))] } },
      include: { stops: { orderBy: { position: 'asc' }, include: { client: { select: { id: true, address: true, lat: true, lng: true, deletedAt: true } } } } },
    });
    const byId = new Map(routes.map((r) => [r.id, r]));
    const data: Prisma.TaskCreateManyInput[] = [];
    for (const e of row.entries) {
      const date = keyOfDbDate(e.date);
      if (date < today) continue;
      const stops = (byId.get(e.route.id)?.stops ?? []).filter((s) => !s.client.deletedAt);
      stops.forEach((s, i) => {
        const start = startH * 60 + startM + i * PJP_VISIT_MINUTES;
        data.push({
          id: randomUUID(),
          companyId: auth.companyId,
          assigneeType: 'employee',
          employeeId: row.employeeId,
          clientId: s.client.id,
          pjpRequestId: row.id,
          scheduledStart: zonedTimeToUtc(date, hhmm(start), tz),
          scheduledEnd: zonedTimeToUtc(date, hhmm(start + PJP_VISIT_MINUTES), tz),
          address: s.client.address,
          lat: s.client.lat,
          lng: s.client.lng,
          source: 'pjp',
          createdById: auth.userId,
          updatedById: auth.userId,
        });
      });
    }
    if (data.length) await tx.task.createMany({ data });
    return data.map((d) => d.id!);
  });
  if (created.length) await tasksAssigned(created, auth.userId);
  return { pjp: await getPjp(auth, id), tasksCreated: created.length };
}

export async function cancelPjp(auth: AuthContext, id: string) {
  const row = await findPjp(auth, id);
  if (!canCancel(auth, row)) throw row.status === 'pending' ? forbidden('You can’t cancel this request.') : conflict('Only pending requests can be cancelled.');
  const { count } = await prisma.pjpRequest.updateMany({ where: { id, status: 'pending' }, data: { status: 'cancelled', decidedById: auth.userId, decidedAt: new Date() } });
  if (!count) throw conflict('Only pending requests can be cancelled.');
  return getPjp(auth, id);
}

