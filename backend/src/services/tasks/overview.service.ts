import { Prisma } from '../../generated/prisma/client.js';
import { type TaskOverviewDTO, type TaskOverviewQuery, type TaskStatus, type TaskStatusCounts } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { dateRange, localDayBounds } from '../../utils/dates.js';
import { companyTz, employeeRef } from '../attendance/engine.js';
import { taskScope } from './tasks.service.js';

/** Template slices beyond this fold into "Other" so the distribution stays readable. */
const MAX_TEMPLATE_SLICES = 6;

const zero = (): Record<TaskStatus, number> => ({ not_started: 0, delayed: 0, in_progress: 0, completed: 0 });
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Task analytics for tasks scheduled in [from, to] (company-local days), within the caller's scope.
 * "Delayed" is evaluated now. Durations are start → completion of completed tasks.
 */
export async function taskOverview(auth: AuthContext, q: TaskOverviewQuery): Promise<TaskOverviewDTO> {
  const tz = await companyTz(auth.companyId);
  const scope = await taskScope(auth);
  const now = new Date();

  const conds: Prisma.Sql[] = [
    Prisma.sql`t."companyId" = ${auth.companyId}::uuid`,
    Prisma.sql`t."deletedAt" IS NULL`,
    Prisma.sql`t."scheduledStart" >= ${localDayBounds(q.from, tz).start}`,
    Prisma.sql`t."scheduledStart" < ${localDayBounds(q.to, tz).end}`,
  ];
  if (!scope.all) {
    const own = scope.ownTeamId ? Prisma.sql` OR (t."employeeId" IS NULL AND t."teamId" = ${scope.ownTeamId}::uuid)` : Prisma.empty;
    conds.push(Prisma.sql`(t."employeeId" = ANY(${scope.employeeIds}::uuid[])${own})`);
  }
  if (q.teamId.length) conds.push(Prisma.sql`(t."teamId" = ANY(${q.teamId}::uuid[]) OR e."teamId" = ANY(${q.teamId}::uuid[]))`);
  if (q.templateId.length) conds.push(Prisma.sql`t."templateId" = ANY(${q.templateId}::uuid[])`);
  const where = Prisma.join(conds, ' AND ');
  const from = Prisma.sql`FROM "Task" t LEFT JOIN "Employee" e ON e.id = t."employeeId"`;
  const status = Prisma.sql`CASE WHEN t.status = 'not_started' AND t."scheduledStart" < ${now} THEN 'delayed' ELSE t.status END`;
  const localDay = Prisma.sql`to_char((t."scheduledStart" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD')`;
  const minutes = Prisma.sql`EXTRACT(EPOCH FROM (t."completedAt" - t."startedAt")) / 60`;

  const [daily, templates, people, totals] = await Promise.all([
    prisma.$queryRaw<{ d: string; s: TaskStatus; n: number }[]>`SELECT ${localDay} AS d, ${status} AS s, count(*)::int AS n ${from} WHERE ${where} GROUP BY 1, 2`,
    prisma.$queryRaw<{ name: string; n: number }[]>`
      SELECT COALESCE(tt.name, 'Default task') AS name, count(*)::int AS n
      ${from} LEFT JOIN "TaskTemplate" tt ON tt.id = t."templateId"
      WHERE ${where} GROUP BY 1 ORDER BY 2 DESC, 1 ASC`,
    prisma.$queryRaw<{ id: string; total: number; completed: number; days: number; mins: number | null; forms: number }[]>`
      SELECT t."employeeId" AS id,
             count(*)::int AS total,
             count(*) FILTER (WHERE t.status = 'completed')::int AS completed,
             count(DISTINCT ${localDay})::int AS days,
             sum(${minutes}) FILTER (WHERE t.status = 'completed')::float AS mins,
             count(*) FILTER (WHERE t.status = 'completed' AND t."values" <> '{}'::jsonb)::int AS forms
      ${from} WHERE ${where} AND t."employeeId" IS NOT NULL GROUP BY 1`,
    prisma.$queryRaw<{ started: number; on_time: number; avg_mins: number | null }[]>`
      SELECT count(*) FILTER (WHERE t."startedAt" IS NOT NULL)::int AS started,
             count(*) FILTER (WHERE t."startedAt" <= t."scheduledStart")::int AS on_time,
             avg(${minutes}) FILTER (WHERE t.status = 'completed')::float AS avg_mins
      ${from} WHERE ${where}`,
  ]);

  const byDay = new Map(dateRange(q.from, q.to).map((d) => [d, zero()]));
  const counts: TaskStatusCounts = { ...zero(), total: 0 };
  for (const r of daily) {
    const day = byDay.get(r.d);
    if (day) day[r.s] += r.n;
    counts[r.s] += r.n;
    counts.total += r.n;
  }

  const byTemplate = templates.slice(0, MAX_TEMPLATE_SLICES).map((t) => ({ name: t.name, count: t.n }));
  const rest = templates.slice(MAX_TEMPLATE_SLICES).reduce((s, t) => s + t.n, 0);
  if (rest) byTemplate.push({ name: 'Other', count: rest });

  const emps = await prisma.employee.findMany({
    where: { id: { in: people.map((p) => p.id) } },
    select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, team: { select: { name: true } } },
  });
  const empById = new Map(emps.map((e) => [e.id, e]));
  const employees = people
    .flatMap((p) => {
      const e = empById.get(p.id);
      if (!e) return [];
      const mins = Math.round(p.mins ?? 0);
      return [
        {
          employee: employeeRef(e),
          team: e.team?.name ?? null,
          total: p.total,
          completed: p.completed,
          avgPerDay: p.days ? round1(p.completed / p.days) : 0,
          avgDurationMinutes: p.completed ? Math.round(mins / p.completed) : null,
          totalDurationMinutes: mins,
          formsSubmitted: p.forms,
        },
      ];
    })
    .sort((a, b) => b.completed - a.completed || b.total - a.total || a.employee.name.localeCompare(b.employee.name));

  const t = totals[0];
  return {
    from: q.from,
    to: q.to,
    counts,
    completionRate: counts.total ? Math.round((counts.completed / counts.total) * 100) : 0,
    onTimeRate: t && t.started ? Math.round((t.on_time / t.started) * 100) : null,
    avgDurationMinutes: t?.avg_mins != null ? Math.round(t.avg_mins) : null,
    daily: [...byDay].map(([date, c]) => ({ date, ...c })),
    byTemplate,
    employees,
  };
}
