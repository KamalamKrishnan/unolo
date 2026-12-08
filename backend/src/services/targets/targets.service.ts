/**
 * Targets (Inferred: the reference tenant had none). A target is stored with its goal; what has been
 * achieved is computed on every read from orders, payments and tasks, in the company's time zone.
 *
 * Scope: all-scope users see every target; others see targets of employees in their scope (themselves
 * and their reportees) and of those employees' teams. Writing needs targets:create / edit / delete, and
 * the assignee must be in the writer's scope. Nobody but an all-scope user changes a target set for themself.
 */
import { Prisma } from '../../generated/prisma/client.js';
import {
  elapsedPct,
  fromMinor,
  hasPermission,
  isMoneyMetric,
  monthPeriod,
  progressPct,
  TARGET_METRICS,
  TARGET_SORTS,
  TARGET_STATUSES,
  targetStatus,
  toMinor,
  type Paginated,
  type Permission,
  type TargetDetailDTO,
  type TargetDTO,
  type TargetInputParsed,
  type TargetMetric,
  type TargetOptionsDTO,
  type TargetOverviewDTO,
  type TargetPeriodType,
  type TargetQuery,
  type TargetStatus,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, forbidden, notFound } from '../../utils/errors.js';
import { dbDate, keyOfDbDate, localDateKey, localDayBounds } from '../../utils/dates.js';
import { companyTz, employeeRef, employeeScope } from '../attendance/engine.js';
import { iso, searchWords, sortOf, userNames } from '../clients/common.js';

/** Upper bound of targets read for one list or overview (filtering by computed status happens in memory). */
const MAX_TARGETS = 5000;

const can = (auth: AuthContext, p: Permission) => !auth.apiKeyId && hasPermission(auth.session.user.permissions, p);
const isAll = (auth: AuthContext) => auth.session.user.scope === 'all';

/* ------------------------------------------------------------------ */
/* Scope                                                               */
/* ------------------------------------------------------------------ */

async function scopeIds(auth: AuthContext) {
  if (isAll(auth)) return null;
  const emps = await prisma.employee.findMany({ where: employeeScope(auth), select: { id: true, teamId: true } });
  return { employees: emps.map((e) => e.id), teams: [...new Set(emps.map((e) => e.teamId).filter((x): x is string => !!x))] };
}

async function scopeWhere(auth: AuthContext): Promise<Prisma.TargetWhereInput> {
  const base: Prisma.TargetWhereInput = { companyId: auth.companyId, deletedAt: null };
  const s = await scopeIds(auth);
  if (!s) return base;
  return { ...base, OR: [{ employeeId: { in: s.employees } }, { teamId: { in: s.teams } }] };
}

/* ------------------------------------------------------------------ */
/* Achievement                                                         */
/* ------------------------------------------------------------------ */

const include = {
  employee: { select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, userId: true } },
  team: { select: { id: true, name: true } },
} satisfies Prisma.TargetInclude;
type Row = Prisma.TargetGetPayload<{ include: typeof include }>;

/** Per employee, per local day: [day, minor units or count]. */
type Daily = Map<string, [string, bigint][]>;

interface Achievement {
  total: string;
  byEmployee: Map<string, string>;
}

const fmt = (metric: TargetMetric, v: bigint) => (isMoneyMetric(metric) ? fromMinor(v) : String(v));

async function dailyFor(metric: TargetMetric, companyId: string, ids: string[], start: Date, end: Date, tz: string): Promise<Daily> {
  let rows: { e: string; d: string; v: string }[];
  if (metric === 'order_value' || metric === 'order_count')
    rows = await prisma.$queryRaw`
      SELECT o."employeeId"::text AS e, ((o."orderedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::date::text AS d,
             ${metric === 'order_value' ? Prisma.sql`SUM(o."total")::text` : Prisma.sql`COUNT(*)::text`} AS v
      FROM "Order" o
      WHERE o."companyId" = ${companyId}::uuid AND o."employeeId" = ANY(${ids}::uuid[]) AND o."status" IN ('pending', 'approved')
        AND o."orderedAt" >= ${start} AND o."orderedAt" < ${end}
      GROUP BY 1, 2`;
  else if (metric === 'collections')
    rows = await prisma.$queryRaw`
      SELECT o."employeeId"::text AS e, ((p."paidAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::date::text AS d, SUM(p."amount")::text AS v
      FROM "OrderPayment" p JOIN "Order" o ON o."id" = p."orderId"
      WHERE o."companyId" = ${companyId}::uuid AND o."employeeId" = ANY(${ids}::uuid[]) AND o."status" NOT IN ('rejected', 'cancelled')
        AND p."paidAt" >= ${start} AND p."paidAt" < ${end}
      GROUP BY 1, 2`;
  else
    rows = await prisma.$queryRaw`
      SELECT t."employeeId"::text AS e, ((t."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::date::text AS d, COUNT(*)::text AS v
      FROM "Task" t
      WHERE t."companyId" = ${companyId}::uuid AND t."employeeId" = ANY(${ids}::uuid[]) AND t."status" = 'completed' AND t."deletedAt" IS NULL
        AND t."completedAt" >= ${start} AND t."completedAt" < ${end}
      GROUP BY 1, 2`;
  const out: Daily = new Map();
  for (const r of rows) {
    const v = isMoneyMetric(metric) ? toMinor(r.v) : BigInt(r.v);
    const list = out.get(r.e) ?? [];
    list.push([r.d, v]);
    out.set(r.e, list);
  }
  return out;
}

/** Who counts towards each target: the employee, or the team's current members. */
async function membersOf(rows: Row[]) {
  const teamIds = [...new Set(rows.map((r) => r.teamId).filter((x): x is string => !!x))];
  const members = teamIds.length
    ? await prisma.employee.findMany({ where: { teamId: { in: teamIds }, deletedAt: null }, select: { id: true, teamId: true, firstName: true, lastName: true, internalId: true, userCode: true } })
    : [];
  const byTeam = new Map<string, typeof members>();
  for (const m of members) byTeam.set(m.teamId!, [...(byTeam.get(m.teamId!) ?? []), m]);
  return (r: Row) => (r.employee ? [r.employee] : (byTeam.get(r.teamId!) ?? []));
}

async function achievements(companyId: string, tz: string, rows: Row[]) {
  const out = new Map<string, Achievement>();
  if (!rows.length) return { out, members: await membersOf(rows) };
  const members = await membersOf(rows);
  for (const metric of TARGET_METRICS) {
    const list = rows.filter((r) => r.metric === metric);
    if (!list.length) continue;
    const ids = [...new Set(list.flatMap((r) => members(r).map((m) => m.id)))];
    const lo = list.reduce((a, r) => (keyOfDbDate(r.startDate) < a ? keyOfDbDate(r.startDate) : a), keyOfDbDate(list[0]!.startDate));
    const hi = list.reduce((a, r) => (keyOfDbDate(r.endDate) > a ? keyOfDbDate(r.endDate) : a), keyOfDbDate(list[0]!.endDate));
    const daily = ids.length ? await dailyFor(metric, companyId, ids, localDayBounds(lo, tz).start, localDayBounds(hi, tz).end, tz) : new Map();
    for (const r of list) {
      const from = keyOfDbDate(r.startDate);
      const to = keyOfDbDate(r.endDate);
      const byEmployee = new Map<string, string>();
      let total = 0n;
      for (const m of members(r)) {
        const sum = (daily.get(m.id) ?? []).reduce((a: bigint, [d, v]: [string, bigint]) => (d >= from && d <= to ? a + v : a), 0n);
        byEmployee.set(m.id, fmt(metric, sum));
        total += sum;
      }
      out.set(r.id, { total: fmt(metric, total), byEmployee });
    }
  }
  return { out, members };
}

function toDTO(auth: AuthContext, r: Row, a: Achievement | undefined, today: string, names: Map<string, string>): TargetDTO {
  const metric = r.metric as TargetMetric;
  const startDate = keyOfDbDate(r.startDate);
  const endDate = keyOfDbDate(r.endDate);
  const targetValue = isMoneyMetric(metric) ? r.targetValue.toFixed(2) : r.targetValue.toFixed(0);
  const achieved = a?.total ?? fmt(metric, 0n);
  const status = targetStatus(metric, achieved, targetValue, startDate, endDate, today);
  const progress = progressPct(metric, achieved, targetValue);
  const elapsed = elapsedPct(startDate, endDate, today);
  const ownTarget = !isAll(auth) && !!r.employee?.userId && r.employee.userId === auth.userId;
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    metric,
    assigneeType: r.assigneeType as TargetDTO['assigneeType'],
    employee: r.employee ? employeeRef(r.employee) : null,
    team: r.team,
    periodType: r.periodType as TargetPeriodType,
    startDate,
    endDate,
    targetValue,
    achieved,
    progressPct: progress,
    elapsedPct: elapsed,
    status,
    onTrack: status === 'in_progress' ? progress >= elapsed : null,
    createdBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
    canEdit: can(auth, 'targets:edit') && !ownTarget,
    canDelete: can(auth, 'targets:delete') && !ownTarget,
  };
}

async function build(auth: AuthContext, rows: Row[]) {
  const tz = await companyTz(auth.companyId);
  const today = localDateKey(new Date(), tz);
  const [{ out, members }, names] = await Promise.all([achievements(auth.companyId, tz, rows), userNames(rows.map((r) => r.createdById))]);
  return { dtos: rows.map((r) => toDTO(auth, r, out.get(r.id), today, names)), out, members, today };
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

function filterWhere(q: Omit<TargetQuery, 'page' | 'pageSize' | 'sort' | 'status'>): Prisma.TargetWhereInput[] {
  const and: Prisma.TargetWhereInput[] = [];
  for (const t of searchWords(q.search))
    and.push({
      OR: [
        { name: { contains: t, mode: 'insensitive' } },
        { team: { name: { contains: t, mode: 'insensitive' } } },
        { employee: { OR: [{ firstName: { contains: t, mode: 'insensitive' } }, { lastName: { contains: t, mode: 'insensitive' } }, { internalId: { contains: t, mode: 'insensitive' } }] } },
      ],
    });
  if (q.metric.length) and.push({ metric: { in: q.metric } });
  if (q.assigneeType !== 'all') and.push({ assigneeType: q.assigneeType });
  if (q.teamId.length) and.push({ OR: [{ teamId: { in: q.teamId } }, { employee: { teamId: { in: q.teamId } } }] });
  if (q.employeeId.length) and.push({ employeeId: { in: q.employeeId } });
  if (q.from) and.push({ endDate: { gte: dbDate(q.from) } });
  if (q.to) and.push({ startDate: { lte: dbDate(q.to) } });
  return and;
}

/** Every target matching the filters (status included), unpaged; used by the list and the Targets report. */
export async function loadTargets(auth: AuthContext, q: Omit<TargetQuery, 'page' | 'pageSize' | 'sort'>) {
  const rows = await prisma.target.findMany({ where: { AND: [await scopeWhere(auth), ...filterWhere(q)] }, include, orderBy: [{ startDate: 'desc' }, { id: 'asc' }], take: MAX_TARGETS });
  const { dtos } = await build(auth, rows);
  return q.status.length ? dtos.filter((d) => q.status.includes(d.status)) : dtos;
}

export async function listTargets(auth: AuthContext, q: TargetQuery): Promise<Paginated<TargetDTO>> {
  if (q.from && q.to && q.to < q.from) throw badRequest('End date must be on or after the start date.', { to: 'End date must be on or after the start date' });
  const list = await loadTargets(auth, q);
  const [field, dir] = sortOf(q.sort ?? 'startDate:desc', TARGET_SORTS);
  const key = (d: TargetDTO): string | number => (field === 'progress' ? d.progressPct : field === 'createdAt' ? d.createdAt : d[field]);
  const sign = dir === 'asc' ? 1 : -1;
  list.sort((a, b) => {
    const x = key(a);
    const y = key(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return c !== 0 ? c * sign : a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  });
  return { data: list.slice(q.page * q.pageSize, (q.page + 1) * q.pageSize), total: list.length, page: q.page, pageSize: q.pageSize };
}

async function rowInScope(auth: AuthContext, id: string) {
  const r = await prisma.target.findFirst({ where: { AND: [await scopeWhere(auth), { id }] }, include });
  if (!r) throw notFound('Target not found.');
  return r;
}

export async function getTarget(auth: AuthContext, id: string): Promise<TargetDetailDTO> {
  const r = await rowInScope(auth, id);
  const { dtos, out, members } = await build(auth, [r]);
  const a = out.get(r.id);
  const contributions = members(r)
    .map((m) => ({ employee: employeeRef(m), achieved: a?.byEmployee.get(m.id) ?? fmt(r.metric as TargetMetric, 0n) }))
    .sort((x, y) => (isMoneyMetric(r.metric as TargetMetric) ? Number(toMinor(y.achieved) - toMinor(x.achieved)) : Number(y.achieved) - Number(x.achieved)) || x.employee.name.localeCompare(y.employee.name));
  return { ...dtos[0]!, contributions };
}

export async function targetOverview(auth: AuthContext, month?: string): Promise<TargetOverviewDTO> {
  const tz = await companyTz(auth.companyId);
  const today = localDateKey(new Date(), tz);
  const m = month ?? today.slice(0, 7);
  const { startDate, endDate } = monthPeriod(`${m}-01`);
  const rows = await prisma.target.findMany({
    where: { AND: [await scopeWhere(auth), { startDate: { lte: dbDate(endDate) }, endDate: { gte: dbDate(startDate) } }] },
    include,
    take: MAX_TARGETS,
  });
  const { dtos } = await build(auth, rows);
  const counts = Object.fromEntries(TARGET_STATUSES.map((s) => [s, dtos.filter((d) => d.status === s).length])) as Record<TargetStatus, number>;
  const active = dtos.filter((d) => d.status === 'in_progress');
  const avg = (list: TargetDTO[]) => (list.length ? Math.round((list.reduce((a, d) => a + Math.min(100, d.progressPct), 0) / list.length) * 10) / 10 : null);
  return {
    month: m,
    today,
    counts: { ...counts, total: dtos.length },
    averageProgress: avg(active),
    onTrack: active.filter((d) => d.onTrack).length,
    behind: active.filter((d) => !d.onTrack).length,
    byMetric: TARGET_METRICS.map((metric) => {
      const list = dtos.filter((d) => d.metric === metric);
      return { metric, total: list.length, achieved: list.filter((d) => d.status === 'achieved').length, averageProgress: avg(list.filter((d) => d.status !== 'upcoming')) };
    }),
    needsAttention: active
      .filter((d) => !d.onTrack)
      .sort((a, b) => a.progressPct - a.elapsedPct - (b.progressPct - b.elapsedPct))
      .slice(0, 8),
    leading: dtos
      .filter((d) => d.status !== 'upcoming')
      .sort((a, b) => b.progressPct - a.progressPct)
      .slice(0, 8),
  };
}

export async function targetOptions(auth: AuthContext): Promise<TargetOptionsDTO> {
  const tz = await companyTz(auth.companyId);
  const [emps, s] = await Promise.all([
    prisma.employee.findMany({
      where: { ...employeeScope(auth), active: true },
      select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, teamId: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: 2000,
    }),
    scopeIds(auth),
  ]);
  const teams = await prisma.team.findMany({ where: { companyId: auth.companyId, ...(s ? { id: { in: s.teams } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  return { employees: emps.map((e) => ({ ...employeeRef(e), teamId: e.teamId })), teams, today: localDateKey(new Date(), tz) };
}

/* ------------------------------------------------------------------ */
/* Write                                                               */
/* ------------------------------------------------------------------ */

async function checkAssignee(auth: AuthContext, input: TargetInputParsed) {
  if (input.employeeId) {
    const e = await prisma.employee.findFirst({ where: { ...employeeScope(auth), id: input.employeeId }, select: { id: true, userId: true } });
    if (!e) throw badRequest('Employee not found.', { employeeId: 'Choose an employee from the list' });
    if (!isAll(auth) && e.userId === auth.userId) throw forbidden('You cannot set a target for yourself.');
  } else {
    const s = await scopeIds(auth);
    const t = await prisma.team.findFirst({ where: { companyId: auth.companyId, id: input.teamId! }, select: { id: true } });
    if (!t || (s && !s.teams.includes(t.id))) throw badRequest('Team not found.', { teamId: 'Choose a team from the list' });
  }
}

const data = (input: TargetInputParsed) => ({
  name: input.name,
  description: input.description,
  metric: input.metric,
  assigneeType: input.assigneeType,
  employeeId: input.employeeId,
  teamId: input.teamId,
  periodType: input.periodType,
  startDate: dbDate(input.startDate),
  endDate: dbDate(input.endDate),
  targetValue: input.targetValue,
});

export async function createTarget(auth: AuthContext, input: TargetInputParsed) {
  if (auth.apiKeyId) throw forbidden();
  await checkAssignee(auth, input);
  const r = await prisma.target.create({ data: { companyId: auth.companyId, ...data(input), createdById: auth.userId, updatedById: auth.userId }, select: { id: true } });
  return getTarget(auth, r.id);
}

export async function updateTarget(auth: AuthContext, id: string, input: TargetInputParsed) {
  const current = (await build(auth, [await rowInScope(auth, id)])).dtos[0]!;
  if (!current.canEdit) throw forbidden('You cannot change this target.');
  await checkAssignee(auth, input);
  await prisma.target.update({ where: { id }, data: { ...data(input), updatedById: auth.userId } });
  return getTarget(auth, id);
}

export async function deleteTargets(auth: AuthContext, ids: string[]) {
  if (auth.apiKeyId) throw forbidden();
  const rows = await prisma.target.findMany({ where: { AND: [await scopeWhere(auth), { id: { in: ids } }] }, include });
  const { dtos } = await build(auth, rows);
  const allowed = dtos.filter((d) => d.canDelete).map((d) => d.id);
  const { count } = await prisma.target.updateMany({ where: { id: { in: allowed }, deletedAt: null }, data: { deletedAt: new Date(), updatedById: auth.userId } });
  return { deleted: count, skipped: ids.length - count };
}
