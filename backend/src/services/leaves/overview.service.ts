import type { LeaveBalanceRow, LeaveOverviewDTO, LeaveTransactionDTO, Paginated } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { notFound } from '../../utils/errors.js';
import { toCsv } from '../../utils/csv.js';
import { addDays, dbDate, keyOfDbDate, localDateKey } from '../../utils/dates.js';
import { companyTz, employeeFilter, employeeRef, employeeScope } from '../attendance/engine.js';
import { balancesFor, transactionsFor } from './balance.js';

type ListQ = { page: number; pageSize: number; search: string; teamId: string[]; leaveTypeId: string[] };

/** Most employees in one balance export. */
export const BALANCE_EXPORT_LIMIT = 2000;

const today = async (companyId: string) => localDateKey(new Date(), await companyTz(companyId));

export async function listBalances(auth: AuthContext, q: ListQ): Promise<Paginated<LeaveBalanceRow>> {
  const where = employeeFilter(auth, q);
  const [total, data] = await Promise.all([prisma.employee.count({ where }), balancesFor(where, await today(auth.companyId), { skip: q.page * q.pageSize, take: q.pageSize }, q.leaveTypeId)]);
  return { data, total, page: q.page, pageSize: q.pageSize };
}

export async function balancesCsv(auth: AuthContext, q: Omit<ListQ, 'page' | 'pageSize'>) {
  const rows = await balancesFor(employeeFilter(auth, q), await today(auth.companyId), { skip: 0, take: BALANCE_EXPORT_LIMIT }, q.leaveTypeId);
  const header = ['Employee', 'Employee ID', 'Designation', 'Leave Policy', 'Leave Year', 'Leave Type', 'Granted', 'Carried Forward', 'Comp Off Credited', 'Adjusted', 'Entitlement', 'Expired', 'Consumed', 'Pending', 'Balance'];
  const body = rows.flatMap((r) =>
    r.items.length
      ? r.items.map((i) => [r.employee.name, r.employee.code, r.employee.designation, r.policy?.name, r.cycle ? `${r.cycle.start} to ${r.cycle.end}` : '', i.leaveType.name, i.granted, i.carriedForward, i.credited, i.adjusted, i.entitlement, i.expired, i.consumed, i.pending, i.balance])
      : [[r.employee.name, r.employee.code, r.employee.designation, r.policy?.name ?? 'No leave policy']],
  );
  return toCsv(header, body);
}

export async function balanceTransactions(auth: AuthContext, employeeId: string, leaveTypeId: string): Promise<LeaveTransactionDTO[]> {
  if (!(await prisma.employee.findFirst({ where: { ...employeeScope(auth), id: employeeId }, select: { id: true } }))) throw notFound('Employee not found.');
  const t = await transactionsFor(employeeId, leaveTypeId, await today(auth.companyId));
  if (!t) throw notFound('This leave type is not in the employee’s leave policy.');
  return t;
}

/** Approved leave days per type for a month and per month for a year, plus who is on leave today. */
export async function leaveOverview(auth: AuthContext, q: { month?: string; year?: number; teamId: string[] }): Promise<LeaveOverviewDTO> {
  const t = await today(auth.companyId);
  const month = q.month ?? t.slice(0, 7);
  const year = q.year ?? +t.slice(0, 4);
  const employee = employeeFilter(auth, { teamId: q.teamId }, { includeInactive: true });
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const [approved, pendingRequests, pendingCompOff, todays] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: { companyId: auth.companyId, employee, status: 'approved', fromDate: { lte: dbDate(yearEnd) }, toDate: { gte: dbDate(yearStart) } },
      select: { fromDate: true, toDate: true, days: true, session: true, leaveType: { select: { id: true, name: true } } },
    }),
    prisma.leaveRequest.count({ where: { companyId: auth.companyId, employee, status: 'pending' } }),
    prisma.compOffRequest.count({ where: { companyId: auth.companyId, employee, status: 'pending' } }),
    prisma.leaveRequest.findMany({
      where: { companyId: auth.companyId, employee: { ...employee, active: true }, status: 'approved', fromDate: { lte: dbDate(t) }, toDate: { gte: dbDate(t) } },
      select: { session: true, leaveType: { select: { name: true } }, employee: { select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, team: { select: { name: true } } } } },
      orderBy: { employee: { firstName: 'asc' } },
    }),
  ]);

  // Spread each request's charged days evenly over its calendar days, then bucket by month.
  const byMonth = new Map<string, number>(Array.from({ length: 12 }, (_, i) => [`${year}-${String(i + 1).padStart(2, '0')}`, 0]));
  const byType = new Map<string, { leaveType: { id: string; name: string }; days: number }>();
  for (const r of approved) {
    const from = keyOfDbDate(r.fromDate);
    const to = keyOfDbDate(r.toDate);
    const span: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) span.push(d);
    const per = Number(r.days) / span.length;
    for (const d of span) {
      if (byMonth.has(d.slice(0, 7))) byMonth.set(d.slice(0, 7), byMonth.get(d.slice(0, 7))! + per);
      if (d.slice(0, 7) === month) {
        const cur = byType.get(r.leaveType.id) ?? { leaveType: r.leaveType, days: 0 };
        cur.days += per;
        byType.set(r.leaveType.id, cur);
      }
    }
  }
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    month,
    year,
    byType: [...byType.values()].map((x) => ({ ...x, days: round(x.days) })).sort((a, b) => b.days - a.days),
    byMonth: [...byMonth.entries()].map(([m, days]) => ({ month: m, days: round(days) })),
    pendingRequests,
    pendingCompOff,
    onLeaveToday: todays.map((r) => ({ employee: employeeRef(r.employee), team: r.employee.team?.name ?? null, leaveType: r.leaveType.name, session: r.session as LeaveOverviewDTO['onLeaveToday'][number]['session'] })),
  };
}
