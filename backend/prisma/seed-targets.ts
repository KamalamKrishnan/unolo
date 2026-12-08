/**
 * Targets development data (synthetic). Re-runnable: targets whose description is DEMO_NOTE are
 * replaced on every run. This month: an order-value and a tasks target for some employees, a
 * collections target for two teams; last month: order-count targets (so achieved and missed show).
 * Achievement is never seeded: it is computed from the seeded orders, payments and tasks.
 */
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { monthPeriod } from '@fieldops/shared';
import { addDays, dbDate, localDateKey } from '../src/utils/dates.js';

const DEMO_NOTE = 'Synthetic target from the development seed.';

export async function seedTargets(prisma: PrismaClient, companyId: string, tz: string, createdById: string) {
  await prisma.target.deleteMany({ where: { companyId, description: DEMO_NOTE } });
  const today = localDateKey(new Date(), tz);
  const now = monthPeriod(today);
  const last = monthPeriod(addDays(now.startDate, -1));
  const emps = await prisma.employee.findMany({ where: { companyId, deletedAt: null, active: true }, select: { id: true, firstName: true }, orderBy: { userCode: 'asc' }, take: 8 });
  const teams = await prisma.team.findMany({ where: { companyId, employees: { some: {} } }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 2 });
  const base = { companyId, description: DEMO_NOTE, createdById, updatedById: createdById };
  const month = (p: { startDate: string; endDate: string }) => ({ periodType: 'month', startDate: dbDate(p.startDate), endDate: dbDate(p.endDate) });
  const data = [
    ...emps.slice(0, 6).map((e, i) => ({ ...base, ...month(now), name: `${e.firstName} – monthly sales`, metric: 'order_value', assigneeType: 'employee', employeeId: e.id, targetValue: String(40_000 + i * 15_000) })),
    ...emps.slice(0, 4).map((e, i) => ({ ...base, ...month(now), name: `${e.firstName} – visits completed`, metric: 'tasks_completed', assigneeType: 'employee', employeeId: e.id, targetValue: String(10 + i * 5) })),
    ...emps.slice(2, 8).map((e, i) => ({ ...base, ...month(last), name: `${e.firstName} – orders placed`, metric: 'order_count', assigneeType: 'employee', employeeId: e.id, targetValue: String(4 + i * 6) })),
    ...teams.map((t, i) => ({ ...base, ...month(now), name: `${t.name} – collections`, metric: 'collections', assigneeType: 'team', teamId: t.id, targetValue: String(100_000 + i * 50_000) })),
  ];
  await prisma.target.createMany({ data });
  return { targets: data.length };
}
