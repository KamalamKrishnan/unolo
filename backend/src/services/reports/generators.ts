import type { Prisma } from '../../generated/prisma/client.js';
import {
  DAY_STATUS_LABELS,
  EXPENSE_LIVE_STATUSES,
  EXPENSE_STATUS_LABELS,
  fromMinor,
  GEOFENCE_PURPOSE_LABELS,
  LEAVE_REQUEST_STATUS_LABELS,
  LEAVE_SESSION_LABELS,
  ORDER_STATUS_LABELS,
  periodLabel,
  TARGET_METRIC_LABELS,
  TARGET_STATUS_LABELS,
  type TargetStatus,
  REPORT_ROW_LIMIT,
  TASK_SOURCE_LABELS,
  TASK_STATUS_LABELS,
  toMinor,
  TRACKING_GAP_MINUTES,
  type ExpenseStatus,
  type GeofencePurpose,
  type OrderStatus,
  type ReportKey,
  type RequestStatus,
  type TaskStatus,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { AppError } from '../../utils/errors.js';
import { dateRange, dbDate, keyOfDbDate, localDateKey, localDayBounds, localTime } from '../../utils/dates.js';
import { computeDay, employeeFilter, loadCalendar, scheduleFor } from '../attendance/engine.js';
import { haversineM, segment } from '../dashboard/geo.js';
import { balancesFor } from '../leaves/balance.js';
import * as tasks from '../tasks/tasks.service.js';
import * as orders from '../orders/orders.service.js';
import * as expenses from '../expenses/expenses.service.js';
import { loadTargets } from '../targets/targets.service.js';

/**
 * One generator per catalogue report (packages/shared/src/reports.ts). Each returns rows keyed by
 * column key, built from the application's own data and limited to the caller's scope: module
 * reports reuse the module's own filters (tasks, orders, expenses), the rest go through
 * employeeScope (own + reportees for "own" scope roles).
 */

export type Value = string | number | null;
export type Row = Record<string, Value>;

export interface GenContext {
  auth: AuthContext;
  tz: string;
  from: string;
  to: string;
  teamId: string[];
  employeeId: string[];
  status: string[];
}

export const tooLarge = () =>
  new AppError(400, 'REPORT_TOO_LARGE', `This report would have more than ${REPORT_ROW_LIMIT.toLocaleString('en-IN')} rows. Choose a shorter period or fewer teams or employees.`);

/** Throws when a query returned more than the row limit (queries ask for one extra row). */
function capped<T>(rows: T[]): T[] {
  if (rows.length > REPORT_ROW_LIMIT) throw tooLarge();
  return rows;
}
const TAKE = REPORT_ROW_LIMIT + 1;

const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
const stamp = (d: Date, tz: string) => `${localDateKey(d, tz)} ${localTime(d, tz)}`;
const stampIso = (iso: string | null | undefined, tz: string) => (iso ? stamp(new Date(iso), tz) : null);
const name = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim();

/** Employees in scope, narrowed by the report's team and employee filters. */
function employeesWhere(c: GenContext, opts: { includeInactive: boolean }): Prisma.EmployeeWhereInput {
  const where = employeeFilter(c.auth, { teamId: c.teamId }, opts);
  return c.employeeId.length ? { AND: [where, { id: { in: c.employeeId } }] } : where;
}

const empSelect = { id: true, firstName: true, lastName: true, internalId: true, userCode: true, team: { select: { name: true } } } as const;
const empCols = (e: { firstName: string; lastName: string; internalId: string | null; userCode: string; team: { name: string } | null }) => ({
  employee: name(e),
  employeeCode: e.internalId ?? e.userCode,
  team: e.team?.name ?? null,
});

/* ------------------------------------------------------------------ */
/* Attendance                                                          */
/* ------------------------------------------------------------------ */

/** Calendar of active employees (as the muster), refusing ranges that would exceed the row limit. */
async function calendar(c: GenContext) {
  const where = employeesWhere(c, { includeInactive: false });
  const count = await prisma.employee.count({ where });
  if (count * dateRange(c.from, c.to).length > REPORT_ROW_LIMIT) throw tooLarge();
  return loadCalendar(c.auth.companyId, where, c.from, c.to);
}

async function attendanceSummary(c: GenContext): Promise<Row[]> {
  const cal = await calendar(c);
  const designations = new Map(
    (await prisma.employee.findMany({ where: { id: { in: cal.employees.map((e) => e.id) } }, select: { id: true, designation: { select: { name: true } } } })).map((e) => [e.id, e.designation?.name ?? null]),
  );
  return cal.employees.map((e) => {
    const cells = cal.days.map((d) => computeDay(cal, e, d)).filter((d) => d.status !== '-');
    const n = (s: string) => cells.filter((d) => d.status === s).length;
    return {
      ...empCols(e),
      designation: designations.get(e.id) ?? null,
      days: cells.length,
      present: n('P'),
      halfDay: n('HD'),
      absent: n('A'),
      onLeave: n('L'),
      weeklyOff: n('WO'),
      holiday: n('PH'),
      workedHours: hours(cells.reduce((t, d) => t + d.workedMinutes, 0)),
    };
  });
}

async function attendanceDetails(c: GenContext): Promise<Row[]> {
  const cal = await calendar(c);
  const rows: Row[] = [];
  for (const d of cal.days)
    for (const e of cal.employees) {
      const day = computeDay(cal, e, d);
      if (day.status === '-') continue;
      const sched = scheduleFor(cal, e, d);
      rows.push({
        date: d,
        ...empCols(e),
        shift: sched.shift?.name ?? (sched.working ? null : 'Weekly off'),
        status: DAY_STATUS_LABELS[day.status],
        firstIn: day.firstIn,
        lastOut: day.lastOut,
        workedHours: hours(day.workedMinutes),
        markedBy: day.override === 'admin' ? 'Admin' : day.override === 'regularisation' ? 'Regularisation' : 'Computed',
        pendingRegularisation: day.pendingRequest ? 'Yes' : 'No',
      });
    }
  return rows;
}

const PUNCH_SOURCES: Record<string, string> = { mobile: 'Mobile app', manual: 'Manual', simulator: 'Simulator' };

async function punchDetails(c: GenContext): Promise<Row[]> {
  const rows = capped(
    await prisma.punchEvent.findMany({
      where: { companyId: c.auth.companyId, employee: employeesWhere(c, { includeInactive: true }), occurredAt: { gte: localDayBounds(c.from, c.tz).start, lt: localDayBounds(c.to, c.tz).end } },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      select: { type: true, occurredAt: true, source: true, siteName: true, address: true, lat: true, lng: true, employee: { select: empSelect } },
      take: TAKE,
    }),
  );
  return rows.map((p) => ({
    date: localDateKey(p.occurredAt, c.tz),
    time: localTime(p.occurredAt, c.tz),
    ...empCols(p.employee),
    type: p.type === 'IN' ? 'Punch In' : 'Punch Out',
    source: PUNCH_SOURCES[p.source] ?? p.source,
    site: p.siteName,
    address: p.address,
    latitude: p.lat,
    longitude: p.lng,
  }));
}

/* ------------------------------------------------------------------ */
/* Location & travel                                                   */
/* ------------------------------------------------------------------ */

async function locationDetails(c: GenContext): Promise<Row[]> {
  const rows = capped(
    await prisma.locationPing.findMany({
      where: { companyId: c.auth.companyId, employee: employeesWhere(c, { includeInactive: true }), recordedAt: { gte: localDayBounds(c.from, c.tz).start, lt: localDayBounds(c.to, c.tz).end } },
      orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
      select: { recordedAt: true, lat: true, lng: true, accuracyM: true, battery: true, gpsOn: true, address: true, employee: { select: empSelect } },
      take: TAKE,
    }),
  );
  return rows.map((p) => ({
    date: localDateKey(p.recordedAt, c.tz),
    time: localTime(p.recordedAt, c.tz),
    ...empCols(p.employee),
    latitude: p.lat,
    longitude: p.lng,
    accuracy: p.accuracyM,
    battery: p.battery,
    gps: p.gpsOn ? 'On' : 'Off',
    address: p.address,
  }));
}

type Ping = { recordedAt: Date; lat: number; lng: number; battery: number | null; gpsOn: boolean; address: string | null };

/** One employee's samples in the period, grouped by company-local day. Read per employee to bound memory. */
async function pingsByDay(c: GenContext, employeeId: string) {
  const pings: Ping[] = await prisma.locationPing.findMany({
    where: { employeeId, recordedAt: { gte: localDayBounds(c.from, c.tz).start, lt: localDayBounds(c.to, c.tz).end } },
    orderBy: { recordedAt: 'asc' },
    select: { recordedAt: true, lat: true, lng: true, battery: true, gpsOn: true, address: true },
  });
  const days = new Map<string, Ping[]>();
  for (const p of pings) {
    const k = localDateKey(p.recordedAt, c.tz);
    (days.get(k) ?? days.set(k, []).get(k)!).push(p);
  }
  return days;
}

async function timelineDetails(c: GenContext): Promise<Row[]> {
  const where = employeesWhere(c, { includeInactive: true });
  if ((await prisma.employee.count({ where })) * dateRange(c.from, c.to).length > REPORT_ROW_LIMIT) throw tooLarge();
  const cal = await loadCalendar(c.auth.companyId, where, c.from, c.to);
  const byEmployee = new Map<string, Row[]>();
  for (const e of cal.employees) {
    const days = await pingsByDay(c, e.id);
    const rows: Row[] = [];
    for (const d of cal.days) {
      const day = computeDay(cal, e, d);
      const pings = days.get(d) ?? [];
      // Days outside employment are left out unless the phone still reported locations.
      if (day.status === '-' && !pings.length) continue;
      const seg = segment(pings.map((p) => ({ at: p.recordedAt, lat: p.lat, lng: p.lng, battery: p.battery, gpsOn: p.gpsOn, address: p.address })));
      const gapMinutes = seg.segments.filter((s) => s.kind === 'gap').reduce((t, s) => t + (s.end.getTime() - s.start.getTime()) / 60_000, 0);
      rows.push({
        date: d,
        ...empCols(e),
        status: DAY_STATUS_LABELS[day.status],
        firstIn: day.firstIn,
        lastOut: day.lastOut,
        attendanceHours: hours(day.workedMinutes),
        trackedHours: hours(seg.trackedMinutes),
        distanceKm: Math.round(seg.distanceM / 100) / 10,
        halts: seg.segments.filter((s) => s.kind === 'halt').length,
        untrackedHours: hours(Math.round(gapMinutes)),
        samples: pings.length,
      });
    }
    byEmployee.set(e.id, rows);
  }
  // Date first, then employee (as the attendance details).
  return cal.days.flatMap((d) => cal.employees.flatMap((e) => (byEmployee.get(e.id) ?? []).filter((r) => r.date === d)));
}

/**
 * Visits to geofences, from GPS samples: a visit starts at the first sample inside the circle and ends at
 * the last sample inside before a sample outside it, a tracking gap (TRACKING_GAP_MINUTES) or the end of
 * the day's data. Samples with GPS off carry a stale position and are ignored.
 */
async function geofenceInOut(c: GenContext): Promise<Row[]> {
  const fences = await prisma.geofence.findMany({ where: { companyId: c.auth.companyId, deletedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, purpose: true, lat: true, lng: true, radius: true } });
  if (!fences.length) return [];
  const employees = await prisma.employee.findMany({ where: employeesWhere(c, { includeInactive: true }), select: empSelect, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }] });
  const rows: (Row & { sort: number })[] = [];
  for (const e of employees) {
    for (const [, pings] of await pingsByDay(c, e.id)) {
      const open = new Map<string, { start: Date; last: Date }>();
      const close = (f: (typeof fences)[number]) => {
        const v = open.get(f.id);
        if (!v) return;
        open.delete(f.id);
        rows.push({
          sort: v.start.getTime(),
          date: localDateKey(v.start, c.tz),
          ...empCols(e),
          geofence: f.name,
          purpose: GEOFENCE_PURPOSE_LABELS[f.purpose as GeofencePurpose] ?? f.purpose,
          enteredAt: localTime(v.start, c.tz),
          exitedAt: localTime(v.last, c.tz),
          minutes: Math.round((v.last.getTime() - v.start.getTime()) / 60_000),
        });
        if (rows.length > REPORT_ROW_LIMIT) throw tooLarge();
      };
      for (const p of pings.filter((x) => x.gpsOn))
        for (const f of fences) {
          const v = open.get(f.id);
          if (v && (p.recordedAt.getTime() - v.last.getTime()) / 60_000 > TRACKING_GAP_MINUTES) close(f);
          if (haversineM(p, f) <= f.radius) {
            const cur = open.get(f.id);
            if (cur) cur.last = p.recordedAt;
            else open.set(f.id, { start: p.recordedAt, last: p.recordedAt });
          } else close(f);
        }
      for (const f of fences) close(f);
    }
  }
  rows.sort((a, b) => a.sort - b.sort);
  return rows.map(({ sort: _s, ...r }) => r);
}

/* ------------------------------------------------------------------ */
/* Tasks, orders, expenses, leaves                                     */
/* ------------------------------------------------------------------ */

async function taskReport(c: GenContext): Promise<Row[]> {
  const now = new Date();
  const base = await tasks.listWhere(c.auth, { from: c.from, to: c.to, status: 'all', templateId: [], search: '', teamId: c.teamId }, now, c.tz);
  const and: Prisma.TaskWhereInput[] = [base];
  if (c.employeeId.length) and.push({ employeeId: { in: c.employeeId } });
  if (c.status.length) and.push({ OR: (c.status as TaskStatus[]).map((s) => tasks.statusWhere(s, now)) });
  const rows = capped(await prisma.task.findMany({ where: { AND: and }, include: tasks.taskInclude, orderBy: [{ scheduledStart: 'asc' }, { id: 'asc' }], take: TAKE }));
  const dtos = await tasks.toDTOs(rows, c.tz);
  return dtos.map((t, i) => ({
    date: t.date,
    startTime: t.startTime,
    endTime: t.endTime,
    taskType: t.template?.name ?? 'Default task',
    status: TASK_STATUS_LABELS[t.status],
    employee: t.employee?.name ?? null,
    employeeCode: t.employee?.code ?? null,
    team: t.team?.name ?? null,
    startedAt: t.startedAt ? `${t.startedAt.date} ${t.startedAt.time}` : null,
    completedAt: t.completedAt ? `${t.completedAt.date} ${t.completedAt.time}` : null,
    delayMinutes: t.startDelayMinutes,
    durationMinutes: t.durationMinutes,
    address: t.address,
    internalId: t.internalId,
    source: TASK_SOURCE_LABELS[t.source],
    createdBy: t.createdBy,
    createdAt: stampIso(t.createdAt, c.tz),
    formValues: tasks.formValuesText(rows[i]!) || null,
  }));
}

const orderFilters = (c: GenContext) => ({ from: c.from, to: c.to, search: '', status: c.status as OrderStatus[], teamId: c.teamId, employeeId: c.employeeId, taskId: undefined });

async function orderReport(c: GenContext): Promise<Row[]> {
  const where = await orders.listWhere(c.auth, orderFilters(c), c.tz);
  const rows = capped(await prisma.order.findMany({ where, include: orders.orderInclude, orderBy: [{ orderedAt: 'asc' }, { id: 'asc' }], take: TAKE }));
  return rows.map((r) => {
    const o = orders.toDTO(r, c.tz);
    return {
      orderedAt: stampIso(o.orderedAt, c.tz),
      invoice: o.invoiceNumber,
      employee: o.employee.name,
      employeeCode: o.employee.code,
      team: o.team?.name ?? null,
      client: o.client.name,
      skuCount: o.skuCount,
      quantity: o.quantity,
      subtotal: o.subtotal,
      discount: o.discount,
      tax: o.tax,
      total: o.total,
      collected: o.collected,
      balance: o.balance,
      status: ORDER_STATUS_LABELS[o.status],
    };
  });
}

async function salesReport(c: GenContext): Promise<Row[]> {
  const where = await orders.skuWhere(c.auth, orderFilters(c), c.tz);
  const rows = capped(await prisma.orderItem.findMany({ where, include: orders.skuInclude, orderBy: [{ order: { orderedAt: 'asc' } }, { orderId: 'asc' }, { id: 'asc' }], take: TAKE }));
  return rows.map((i) => {
    const s = orders.skuDTO(i, c.tz);
    return {
      orderedAt: stampIso(s.orderedAt, c.tz),
      invoice: s.invoiceNumber,
      employee: s.employee.name,
      employeeCode: s.employee.code,
      team: s.team?.name ?? null,
      client: s.client.name,
      sku: s.name,
      skuCode: s.code,
      quantity: s.quantity,
      listPrice: s.listPrice,
      sellingPrice: s.sellingPrice,
      discount: s.discount,
      tax: s.tax,
      amount: s.amount,
      status: ORDER_STATUS_LABELS[s.status],
    };
  });
}

const expenseFilters = (c: GenContext, status: ExpenseStatus[]) => ({ from: c.from, to: c.to, search: '', status, categoryId: [], teamId: c.teamId, employeeId: c.employeeId, actionable: 'all' as const });

async function expenseClaims(c: GenContext): Promise<Row[]> {
  const ctx = await expenses.ctxFor(c.auth.companyId);
  const where = await expenses.listWhere(c.auth, expenseFilters(c, c.status as ExpenseStatus[]));
  const rows = capped(await prisma.expenseClaim.findMany({ where, include: expenses.claimInclude, orderBy: [{ expenseDate: 'asc' }, { submittedAt: 'asc' }, { id: 'asc' }], take: TAKE }));
  return rows.map((r) => {
    const e = expenses.toDTO(r, ctx);
    return {
      expenseDate: e.expenseDate,
      employee: e.employee.name,
      employeeCode: e.employee.code,
      team: e.team?.name ?? null,
      designation: e.designation,
      category: e.category.name,
      description: e.description,
      distanceKm: e.distanceKm === null ? null : Number(e.distanceKm),
      claimed: e.claimed,
      lastApproved: e.lastApproved,
      approved: e.approved,
      status: EXPENSE_STATUS_LABELS[e.status],
      pendingWith: e.pendingWith,
      comment: e.comment,
      submittedAt: stamp(r.submittedAt, c.tz),
      paidOn: r.paidOn ? keyOfDbDate(r.paidOn) : null,
      paidReference: r.paidReference,
    };
  });
}

async function expenseSummary(c: GenContext): Promise<Row[]> {
  const where = await expenses.listWhere(c.auth, expenseFilters(c, [...EXPENSE_LIVE_STATUSES]));
  const claims = capped(
    await prisma.expenseClaim.findMany({
      where,
      select: { status: true, claimed: true, approved: true, category: { select: { id: true, name: true } }, employee: { select: empSelect } },
      take: TAKE,
    }),
  );
  const groups = new Map<string, { row: Row; claims: number; claimed: bigint; approved: bigint; paid: bigint }>();
  for (const cl of claims) {
    const k = `${cl.employee.id}|${cl.category.id}`;
    const g = groups.get(k) ?? groups.set(k, { row: { ...empCols(cl.employee), category: cl.category.name }, claims: 0, claimed: 0n, approved: 0n, paid: 0n }).get(k)!;
    g.claims++;
    g.claimed += toMinor(cl.claimed.toFixed(2));
    if (cl.approved !== null && (cl.status === 'approved' || cl.status === 'paid')) g.approved += toMinor(cl.approved.toFixed(2));
    if (cl.approved !== null && cl.status === 'paid') g.paid += toMinor(cl.approved.toFixed(2));
  }
  return [...groups.values()]
    .map((g): Row => ({ ...g.row, claims: g.claims, claimed: fromMinor(g.claimed), approved: fromMinor(g.approved), paid: fromMinor(g.paid) }))
    .sort((a, b) => String(a.employee).localeCompare(String(b.employee)) || String(a.category).localeCompare(String(b.category)));
}

async function leaveRequests(c: GenContext): Promise<Row[]> {
  const rows = capped(
    await prisma.leaveRequest.findMany({
      where: {
        companyId: c.auth.companyId,
        employee: employeesWhere(c, { includeInactive: true }),
        fromDate: { lte: dbDate(c.to) },
        toDate: { gte: dbDate(c.from) },
        ...(c.status.length ? { status: { in: c.status } } : {}),
      },
      orderBy: [{ fromDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { fromDate: true, toDate: true, session: true, days: true, status: true, reason: true, remarks: true, createdAt: true, decidedAt: true, decidedById: true, leaveType: { select: { name: true } }, employee: { select: empSelect } },
      take: TAKE,
    }),
  );
  const ids = [...new Set(rows.map((r) => r.decidedById).filter((x): x is string => !!x))];
  const names = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    ...empCols(r.employee),
    leaveType: r.leaveType.name,
    fromDate: keyOfDbDate(r.fromDate),
    toDate: keyOfDbDate(r.toDate),
    session: LEAVE_SESSION_LABELS[r.session as keyof typeof LEAVE_SESSION_LABELS] ?? r.session,
    days: Number(r.days),
    status: LEAVE_REQUEST_STATUS_LABELS[r.status as RequestStatus] ?? r.status,
    reason: r.reason,
    remarks: r.remarks,
    submittedAt: stamp(r.createdAt, c.tz),
    decidedBy: r.decidedById ? (names.get(r.decidedById) ?? null) : null,
    decidedAt: r.decidedAt ? stamp(r.decidedAt, c.tz) : null,
  }));
}

/** Balances as of the `to` date, for active employees (as Leaves → Leave Balance). */
async function leaveBalances(c: GenContext): Promise<Row[]> {
  const where = employeesWhere(c, { includeInactive: false });
  const count = await prisma.employee.count({ where });
  if (count > REPORT_ROW_LIMIT) throw tooLarge();
  const list = await balancesFor(where, c.to, { skip: 0, take: count || 1 }, []);
  const rows = list.flatMap((r): Row[] => {
    const base = { employee: r.employee.name, employeeCode: r.employee.code, designation: r.employee.designation, policy: r.policy?.name ?? 'No leave policy', leaveYear: r.cycle ? `${r.cycle.start} to ${r.cycle.end}` : null };
    if (!r.items.length) return [{ ...base, leaveType: null }];
    return r.items.map((i) => ({
      ...base,
      leaveType: i.leaveType.name,
      granted: i.granted,
      carriedForward: i.carriedForward,
      credited: i.credited,
      adjusted: i.adjusted,
      entitlement: i.entitlement,
      expired: i.expired,
      consumed: i.consumed,
      pending: i.pending,
      balance: i.balance,
    }));
  });
  return capped(rows);
}

/** Targets overlapping the period, with achievement to date (team targets count current members). */
async function targetReport(c: GenContext): Promise<Row[]> {
  const list = await loadTargets(c.auth, {
    search: '',
    status: c.status as TargetStatus[],
    metric: [],
    assigneeType: 'all',
    teamId: c.teamId,
    employeeId: c.employeeId,
    from: c.from,
    to: c.to,
  });
  return capped(list)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name))
    .map((t) => ({
      name: t.name,
      metric: TARGET_METRIC_LABELS[t.metric],
      assignedTo: t.employee?.name ?? t.team?.name ?? null,
      assigneeType: t.assigneeType === 'team' ? 'Team' : 'Employee',
      employeeCode: t.employee?.code ?? null,
      team: t.team?.name ?? null,
      period: periodLabel(t),
      startDate: t.startDate,
      endDate: t.endDate,
      target: Number(t.targetValue),
      achieved: Number(t.achieved),
      progress: t.progressPct,
      status: TARGET_STATUS_LABELS[t.status],
      pace: t.onTrack === null ? null : t.onTrack ? 'On track' : 'Behind',
    }));
}

export const GENERATORS: Partial<Record<ReportKey, (c: GenContext) => Promise<Row[]>>> = {
  'attendance-summary': attendanceSummary,
  'attendance-details': attendanceDetails,
  'punch-details': punchDetails,
  'location-details': locationDetails,
  'timeline-details': timelineDetails,
  'geofence-in-out': geofenceInOut,
  tasks: taskReport,
  orders: orderReport,
  sales: salesReport,
  'expense-claims': expenseClaims,
  'expense-summary': expenseSummary,
  'leave-requests': leaveRequests,
  'leave-balances': leaveBalances,
  targets: targetReport,
};

