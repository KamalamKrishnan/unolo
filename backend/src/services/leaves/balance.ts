import type { Prisma } from '../../generated/prisma/client.js';
import type { LeaveBalanceItem, LeaveBalanceRow, LeaveTransactionDTO } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { addDays, dbDate, keyOfDbDate } from '../../utils/dates.js';
import { employeeRef, loadCalendar, scheduleFor } from '../attendance/engine.js';

/* ------------------------------------------------------------------ */
/* Leave year                                                          */
/* ------------------------------------------------------------------ */

/** Leave year containing `date`, for a policy whose year starts in `startMonth` (1–12). */
export function cycleFor(date: string, startMonth: number) {
  const y = +date.slice(0, 4);
  const m = +date.slice(5, 7);
  const startYear = m >= startMonth ? y : y - 1;
  const start = `${startYear}-${String(startMonth).padStart(2, '0')}-01`;
  const next = `${startYear + 1}-${String(startMonth).padStart(2, '0')}-01`;
  return { start, end: addDays(next, -1) };
}

/** Whole months from the first of `fromKey`'s month up to and including `toKey`'s month. */
const monthsStarted = (fromKey: string, toKey: string) => (+toKey.slice(0, 4) - +fromKey.slice(0, 4)) * 12 + (+toKey.slice(5, 7) - +fromKey.slice(5, 7)) + 1;
const floorHalf = (n: number) => Math.floor(n * 2) / 2;
const num = (d: Prisma.Decimal | number) => Number(d);

/**
 * Days granted in a leave year as of `asOf`.
 * - regular: the yearly days, pro-rated by months remaining when the employee joined mid-year
 * - auto_earned: accrues monthly (credited at the start of each month)
 * - comp_off: nothing up front; credits come from approved comp-off requests, in the leave year they were approved
 */
export function grantedDays(category: string, daysPerYear: number, cycle: { start: string; end: string }, joining: string | null, asOf: string) {
  if (category === 'comp_off') return 0;
  const from = joining && joining > cycle.start ? joining : cycle.start;
  if (from > cycle.end) return 0;
  if (category === 'auto_earned') {
    const upTo = asOf < cycle.end ? asOf : cycle.end;
    if (upTo < from) return 0;
    return floorHalf((daysPerYear * Math.min(12, monthsStarted(from, upTo))) / 12);
  }
  return from === cycle.start ? daysPerYear : floorHalf((daysPerYear * monthsStarted(from, cycle.end)) / 12);
}

/* ------------------------------------------------------------------ */
/* Chargeable days                                                     */
/* ------------------------------------------------------------------ */

/**
 * Working days in [from, to] for an employee: scheduled working days that are not
 * public holidays in their plan. A half session counts 0.5.
 */
export async function chargeableDays(companyId: string, employeeId: string, from: string, to: string, session: string) {
  const cal = await loadCalendar(companyId, { id: employeeId }, from, to);
  const e = cal.employees[0];
  if (!e) return { days: 0, dates: [] as string[] };
  const holidays = new Set(e.holidayPlan?.holidays.filter((h) => !h.holiday.optional).map((h) => keyOfDbDate(h.holiday.date)) ?? []);
  const dates = cal.days.filter((d) => !holidays.has(d) && scheduleFor(cal, e, d).working);
  return { days: session === 'full' ? dates.length : dates.length ? 0.5 : 0, dates };
}

/* ------------------------------------------------------------------ */
/* Balances                                                            */
/* ------------------------------------------------------------------ */

const balanceEmployeeSelect = {
  id: true,
  firstName: true,
  lastName: true,
  internalId: true,
  userCode: true,
  joiningDate: true,
  designation: { select: { name: true } },
  leavePolicy: { select: { id: true, name: true, cycleStartMonth: true, rules: { include: { leaveType: { select: { id: true, name: true, category: true } } }, orderBy: { leaveType: { name: 'asc' } } } } },
} satisfies Prisma.EmployeeSelect;
type BalanceEmployee = Prisma.EmployeeGetPayload<{ select: typeof balanceEmployeeSelect }>;

interface Ledger {
  consumed: Map<string, number>;
  pending: Map<string, number>;
  credited: Map<string, number>;
  adjusted: Map<string, number>;
}
/** Key: employee|leaveType|cycleStart */
const lk = (employeeId: string, leaveTypeId: string, cycleStart: string) => `${employeeId}|${leaveTypeId}|${cycleStart}`;
const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);

/** Loads every leave movement for the employees over the current and previous leave year. */
async function loadLedger(employees: BalanceEmployee[], asOf: string): Promise<Ledger> {
  const ids = employees.map((e) => e.id);
  const policyOf = new Map(employees.map((e) => [e.id, e.leavePolicy]));
  // Wide enough to cover the previous leave year of any policy.
  const since = dbDate(`${+asOf.slice(0, 4) - 2}-01-01`);
  const [requests, compOffs, adjustments] = await Promise.all([
    prisma.leaveRequest.findMany({ where: { employeeId: { in: ids }, status: { in: ['approved', 'pending'] }, fromDate: { gte: since } }, select: { employeeId: true, leaveTypeId: true, fromDate: true, days: true, status: true } }),
    prisma.compOffRequest.findMany({ where: { employeeId: { in: ids }, status: 'approved', creditedOn: { gte: since } }, select: { employeeId: true, leaveTypeId: true, creditedOn: true, days: true } }),
    prisma.leaveAdjustment.findMany({ where: { employeeId: { in: ids }, cycleStart: { gte: since } }, select: { employeeId: true, leaveTypeId: true, cycleStart: true, days: true } }),
  ]);
  const l: Ledger = { consumed: new Map(), pending: new Map(), credited: new Map(), adjusted: new Map() };
  for (const r of requests) {
    const p = policyOf.get(r.employeeId);
    if (!p) continue;
    const c = cycleFor(keyOfDbDate(r.fromDate), p.cycleStartMonth).start;
    add(r.status === 'approved' ? l.consumed : l.pending, lk(r.employeeId, r.leaveTypeId, c), num(r.days));
  }
  for (const r of compOffs) {
    const p = policyOf.get(r.employeeId);
    if (p && r.creditedOn) add(l.credited, lk(r.employeeId, r.leaveTypeId, cycleFor(keyOfDbDate(r.creditedOn), p.cycleStartMonth).start), num(r.days));
  }
  for (const a of adjustments) add(l.adjusted, lk(a.employeeId, a.leaveTypeId, keyOfDbDate(a.cycleStart)), num(a.days));
  return l;
}

/**
 * Balance of one leave type for one employee as of a date.
 * Carry-forward looks one year back: last year's closing balance (its own grant, credits,
 * adjustments and leave taken), capped at the rule's carry-forward limit; the rest expires.
 */
function itemFor(e: BalanceEmployee, rule: NonNullable<BalanceEmployee['leavePolicy']>['rules'][number], ledger: Ledger, asOf: string): LeaveBalanceItem {
  const startMonth = e.leavePolicy!.cycleStartMonth;
  const cycle = cycleFor(asOf, startMonth);
  const prev = cycleFor(addDays(cycle.start, -1), startMonth);
  const joining = e.joiningDate ? keyOfDbDate(e.joiningDate) : null;
  const cat = rule.leaveType.category;
  const get = (m: Map<string, number>, c: string) => m.get(lk(e.id, rule.leaveTypeId, c)) ?? 0;

  let carriedForward = 0;
  let expired = 0;
  if (!joining || joining <= prev.end) {
    const prevClosing = grantedDays(cat, num(rule.daysPerYear), prev, joining, prev.end) + get(ledger.credited, prev.start) + get(ledger.adjusted, prev.start) - get(ledger.consumed, prev.start);
    if (prevClosing > 0) {
      carriedForward = Math.min(prevClosing, num(rule.carryForwardMax));
      expired = prevClosing - carriedForward;
    }
  }
  const granted = grantedDays(cat, num(rule.daysPerYear), cycle, joining, asOf);
  const credited = get(ledger.credited, cycle.start);
  const adjusted = get(ledger.adjusted, cycle.start);
  const consumed = get(ledger.consumed, cycle.start);
  const pending = get(ledger.pending, cycle.start);
  const entitlement = granted + carriedForward + credited + adjusted;
  const balance = entitlement - consumed;
  return {
    leaveType: { id: rule.leaveType.id, name: rule.leaveType.name, category: cat as LeaveBalanceItem['leaveType']['category'] },
    granted,
    carriedForward,
    credited,
    adjusted,
    entitlement,
    expired,
    consumed,
    pending,
    balance,
    available: balance - pending,
  };
}

export async function balancesFor(where: Prisma.EmployeeWhereInput, asOf: string, page?: { skip: number; take: number }, leaveTypeIds: string[] = []): Promise<LeaveBalanceRow[]> {
  const employees = await prisma.employee.findMany({ where, select: balanceEmployeeSelect, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }], ...(page ?? {}) });
  const ledger = await loadLedger(employees, asOf);
  return employees.map((e) => ({
    employee: { ...employeeRef(e), designation: e.designation?.name ?? null },
    policy: e.leavePolicy ? { id: e.leavePolicy.id, name: e.leavePolicy.name } : null,
    cycle: e.leavePolicy ? cycleFor(asOf, e.leavePolicy.cycleStartMonth) : null,
    items: (e.leavePolicy?.rules ?? []).filter((r) => !leaveTypeIds.length || leaveTypeIds.includes(r.leaveTypeId)).map((r) => itemFor(e, r, ledger, asOf)),
  }));
}

/** Every movement behind one employee's balance for a leave type in the current leave year. */
export async function transactionsFor(employeeId: string, leaveTypeId: string, asOf: string): Promise<LeaveTransactionDTO[] | null> {
  const [row] = await balancesFor({ id: employeeId }, asOf, undefined, [leaveTypeId]);
  const item = row?.items[0];
  if (!row?.cycle || !item) return null;
  const { start, end } = row.cycle;
  const [requests, compOffs, adjustments] = await Promise.all([
    prisma.leaveRequest.findMany({ where: { employeeId, leaveTypeId, status: 'approved', fromDate: { gte: dbDate(start), lte: dbDate(end) } }, orderBy: { fromDate: 'asc' } }),
    prisma.compOffRequest.findMany({ where: { employeeId, leaveTypeId, status: 'approved', creditedOn: { gte: dbDate(start), lte: dbDate(end) } }, orderBy: { creditedOn: 'asc' } }),
    prisma.leaveAdjustment.findMany({ where: { employeeId, leaveTypeId, cycleStart: dbDate(start) }, orderBy: { createdAt: 'asc' } }),
  ]);
  const userIds = [...new Set([...requests.map((r) => r.decidedById), ...compOffs.map((r) => r.decidedById), ...adjustments.map((a) => a.createdById)].filter((x): x is string => !!x))];
  const names = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const by = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  const out: LeaveTransactionDTO[] = [];
  if (item.expired) out.push({ date: start, kind: 'expired', days: -item.expired, note: 'Unused days beyond the carry-forward limit', by: null });
  if (item.carriedForward) out.push({ date: start, kind: 'carried_forward', days: item.carriedForward, note: 'From the previous leave year', by: null });
  if (item.granted) out.push({ date: start, kind: 'granted', days: item.granted, note: item.leaveType.category === 'auto_earned' ? 'Accrued monthly to date' : null, by: null });
  for (const c of compOffs) out.push({ date: keyOfDbDate(c.creditedOn!), kind: 'credited', days: num(c.days), note: `Worked on ${keyOfDbDate(c.workedDate)}: ${c.reason}`, by: by(c.decidedById) });
  for (const a of adjustments) out.push({ date: a.createdAt.toISOString().slice(0, 10), kind: 'adjusted', days: num(a.days), note: a.reason, by: by(a.createdById) });
  for (const r of requests)
    out.push({ date: keyOfDbDate(r.fromDate), kind: 'consumed', days: -num(r.days), note: keyOfDbDate(r.fromDate) === keyOfDbDate(r.toDate) ? r.reason : `${keyOfDbDate(r.fromDate)} to ${keyOfDbDate(r.toDate)}: ${r.reason}`, by: by(r.decidedById) });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
