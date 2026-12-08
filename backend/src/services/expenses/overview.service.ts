import { Prisma } from '../../generated/prisma/client.js';
import {
  fromMinor,
  toMinor,
  type ExpenseByCategoryDTO,
  type ExpenseFigure,
  type ExpenseKpisDTO,
  type ExpenseMetric,
  type ExpensePeriodQuery,
  type ExpenseTopTeamDTO,
  type ExpenseTopTeamsQuery,
  type ExpenseTrendDTO,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { localDateKey, localDayBounds } from '../../utils/dates.js';
import { companyTz } from '../attendance/engine.js';
import { searchWords } from '../clients/common.js';
import { periodDays } from '../orders/overview.service.js';
import { getExpenseSettings } from './config.service.js';
import { expenseScope } from './expenses.service.js';

/**
 * Expense overview figures, as SQL aggregates in exact numeric arithmetic. The definitions are inferred
 * (the reference tenant had no claims):
 * - Pending: claims not yet decided (claimed amount).
 * - Approved: claims approved and awaiting payment (approved amount).
 * - Overdue: pending longer than the pending threshold, or approved and unpaid longer than the
 *   approved threshold (Settings → Expense → Additional Settings).
 * Each figure is a snapshot, now and at the end of yesterday, rebuilt from the claim timestamps.
 * The charts group claims by expense date and leave out rejected and withdrawn ones.
 */

const DAY_MS = 86_400_000;

async function scopeSql(auth: AuthContext) {
  const scope = await expenseScope(auth);
  if (scope.all) return Prisma.sql`o."companyId" = ${auth.companyId}::uuid`;
  if (!scope.employeeIds.length) return Prisma.sql`FALSE`;
  return Prisma.sql`o."companyId" = ${auth.companyId}::uuid AND o."employeeId" = ANY(${scope.employeeIds}::uuid[])`;
}

const LIVE = Prisma.sql`o."status" IN ('pending', 'approved', 'paid')`;
const APPROVED = Prisma.sql`o."status" IN ('approved', 'paid')`;

/* ---------------- KPI cards ---------------- */

const pendingAt = (t: Date) => Prisma.sql`(o."submittedAt" <= ${t} AND (o."leftPendingAt" IS NULL OR o."leftPendingAt" > ${t}))`;
const unpaidAt = (t: Date) => Prisma.sql`(o."approvedAt" <= ${t} AND (o."paidAt" IS NULL OR o."paidAt" > ${t}))`;

function figureSql(name: string, cond: Prisma.Sql, amount: Prisma.Sql) {
  return Prisma.sql`COUNT(*) FILTER (WHERE ${cond})::int AS ${Prisma.raw(`"${name}_n"`)}, COALESCE(SUM(${amount}) FILTER (WHERE ${cond}), 0)::text AS ${Prisma.raw(`"${name}_a"`)}`;
}

export async function expenseKpis(auth: AuthContext): Promise<ExpenseKpisDTO> {
  const [tz, settings] = await Promise.all([companyTz(auth.companyId), getExpenseSettings(auth.companyId)]);
  const now = new Date();
  const endOfYesterday = localDayBounds(localDateKey(now, tz), tz).start;
  const pd = settings.pendingOverdueDays * DAY_MS;
  const ad = settings.approvedOverdueDays * DAY_MS;
  const sets = (t: Date, p: string) => [
    figureSql(`${p}_pending`, pendingAt(t), Prisma.sql`o."claimed"`),
    figureSql(`${p}_approved`, unpaidAt(t), Prisma.sql`o."approved"`),
    figureSql(`${p}_overdue_pending`, Prisma.sql`${pendingAt(t)} AND o."submittedAt" <= ${new Date(t.getTime() - pd)}`, Prisma.sql`o."claimed"`),
    figureSql(`${p}_overdue_approved`, Prisma.sql`${unpaidAt(t)} AND o."approvedAt" <= ${new Date(t.getTime() - ad)}`, Prisma.sql`o."approved"`),
  ];
  const [row] = await prisma.$queryRaw<Record<string, number | string>[]>`
    SELECT ${Prisma.join([...sets(now, 'now'), ...sets(endOfYesterday, 'yday')])}
    FROM "ExpenseClaim" o WHERE ${await scopeSql(auth)} AND o."submittedAt" <= ${now}`;
  const fig = (k: string): ExpenseFigure => ({ count: Number(row?.[`${k}_n`] ?? 0), amount: fromMinor(toMinor(String(row?.[`${k}_a`] ?? '0'))) });
  const set = (p: string) => ({ pending: fig(`${p}_pending`), approved: fig(`${p}_approved`), overduePending: fig(`${p}_overdue_pending`), overdueApproved: fig(`${p}_overdue_approved`) });
  return { now: set('now'), yesterday: set('yday'), pendingOverdueDays: settings.pendingOverdueDays, approvedOverdueDays: settings.approvedOverdueDays };
}

/* ---------------- Charts ---------------- */

function metricSql(metric: ExpenseMetric) {
  if (metric === 'count') return Prisma.sql`(COUNT(*) FILTER (WHERE ${LIVE}))::text`;
  if (metric === 'approved') return Prisma.sql`ROUND(COALESCE(SUM(o."approved") FILTER (WHERE ${APPROVED}), 0), 2)::text`;
  return Prisma.sql`ROUND(COALESCE(SUM(o."claimed") FILTER (WHERE ${LIVE}), 0), 2)::text`;
}
const zeroOf = (metric: ExpenseMetric) => (metric === 'count' ? '0' : '0.00');

async function period(auth: AuthContext, p: ExpensePeriodQuery['period']) {
  const tz = await companyTz(auth.companyId);
  const today = localDateKey(new Date(), tz);
  const days = periodDays(p, today);
  return { today, days, range: Prisma.sql`o."expenseDate" >= ${days[0]!}::date AND o."expenseDate" <= ${days.at(-1)!}::date` };
}

export async function expenseTrend(auth: AuthContext, q: ExpensePeriodQuery): Promise<ExpenseTrendDTO> {
  const { today, days, range } = await period(auth, q.period);
  const rows = await prisma.$queryRaw<{ day: string; value: string }[]>`
    SELECT to_char(o."expenseDate", 'YYYY-MM-DD') AS day, ${metricSql(q.metric)} AS value
    FROM "ExpenseClaim" o WHERE ${await scopeSql(auth)} AND ${range} GROUP BY 1`;
  const by = new Map(rows.map((r) => [r.day, r.value]));
  return { metric: q.metric, points: days.map((date) => ({ date, value: date > today ? null : (by.get(date) ?? zeroOf(q.metric)) })) };
}

export async function expenseByCategory(auth: AuthContext, q: ExpensePeriodQuery): Promise<ExpenseByCategoryDTO> {
  const { range } = await period(auth, q.period);
  const rows = await prisma.$queryRaw<{ category_id: string; name: string; value: string }[]>`
    SELECT c."id" AS category_id, c."name" AS name, ${metricSql(q.metric)} AS value
    FROM "ExpenseClaim" o JOIN "ExpenseCategory" c ON c."id" = o."categoryId"
    WHERE ${await scopeSql(auth)} AND ${range} GROUP BY c."id", c."name" ORDER BY 3 DESC, 2`;
  return { metric: q.metric, data: rows.filter((r) => Number(r.value) > 0).map((r) => ({ categoryId: r.category_id, name: r.name, value: r.value })) };
}

export async function topTeams(auth: AuthContext, q: ExpenseTopTeamsQuery): Promise<ExpenseTopTeamDTO[]> {
  const { range } = await period(auth, q.period);
  const words = searchWords(q.search);
  const search = words.length ? Prisma.join(words.map((w) => Prisma.sql`COALESCE(t."name", 'No team') ILIKE ${'%' + w + '%'}`), ' AND ') : Prisma.sql`TRUE`;
  const rows = await prisma.$queryRaw<{ team_id: string | null; name: string; n: number; claimed: string; approved: string }[]>`
    SELECT o."teamId" AS team_id, COALESCE(MAX(t."name"), 'No team') AS name, COUNT(*)::int AS n,
      ROUND(SUM(o."claimed"), 2)::text AS claimed, ROUND(COALESCE(SUM(o."approved") FILTER (WHERE ${APPROVED}), 0), 2)::text AS approved
    FROM "ExpenseClaim" o LEFT JOIN "Team" t ON t."id" = o."teamId"
    WHERE ${await scopeSql(auth)} AND ${LIVE} AND ${range} AND ${search}
    GROUP BY o."teamId" ORDER BY SUM(o."claimed") DESC, 2 LIMIT 10`;
  return rows.map((r) => ({ teamId: r.team_id, name: r.name, count: r.n, claimed: r.claimed, approved: r.approved }));
}
