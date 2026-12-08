/**
 * Dashboard → Card View badges: today's tasks, orders and expense claims per employee in scope.
 * Each module is counted only when the caller may view it.
 */
import { hasPermission, type ActivityDTO, type EmployeeActivity } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { dbDate, localDayBounds, localDateKey } from '../../utils/dates.js';
import { companyTz, employeeScope } from '../attendance/engine.js';

export async function todayActivity(auth: AuthContext): Promise<ActivityDTO> {
  const tz = await companyTz(auth.companyId);
  const date = localDateKey(new Date(), tz);
  const { start, end } = localDayBounds(date, tz);
  const perms = auth.session.user.permissions;
  const employee = employeeScope(auth);
  const [tasks, orders, expenses] = await Promise.all([
    hasPermission(perms, 'tasks:view')
      ? prisma.task.groupBy({ by: ['employeeId', 'status'], where: { companyId: auth.companyId, deletedAt: null, employeeId: { not: null }, employee, scheduledStart: { gte: start, lt: end } }, _count: { _all: true } })
      : null,
    hasPermission(perms, 'orders:view')
      ? prisma.order.groupBy({ by: ['employeeId'], where: { companyId: auth.companyId, employee, orderedAt: { gte: start, lt: end } }, _count: { _all: true } })
      : null,
    hasPermission(perms, 'expenses:view')
      ? prisma.expenseClaim.groupBy({ by: ['employeeId'], where: { companyId: auth.companyId, employee, expenseDate: dbDate(date) }, _count: { _all: true } })
      : null,
  ]);
  const employees: Record<string, EmployeeActivity> = {};
  const of = (id: string) => (employees[id] ??= {});
  for (const t of tasks ?? []) {
    const a = of(t.employeeId!);
    a.tasks ??= { total: 0, completed: 0 };
    a.tasks.total += t._count._all;
    if (t.status === 'completed') a.tasks.completed += t._count._all;
  }
  for (const o of orders ?? []) of(o.employeeId).orders = o._count._all;
  for (const x of expenses ?? []) of(x.employeeId).expenses = x._count._all;
  return { date, employees };
}
