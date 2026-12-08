import type { Prisma } from '../../generated/prisma/client.js';
import type { DayStatus, EmployeeRef, MusterCell } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { addDays, dateRange, dbDate, keyOfDbDate, localDateKey, localDayBounds, localTime, minutesBetween, weekday, zonedTimeToUtc } from '../../utils/dates.js';

/**
 * Which employees the caller may see. Roles with "all" scope see the company;
 * "own" scope sees the caller's own employee record plus anyone reporting to them.
 */
export function employeeScope(auth: AuthContext): Prisma.EmployeeWhereInput {
  const base: Prisma.EmployeeWhereInput = { companyId: auth.companyId, deletedAt: null };
  if (auth.session.user.scope === 'all') return base;
  return { ...base, OR: [{ userId: auth.userId }, { reportingManagerId: auth.userId }] };
}

/**
 * Scope + list filters. Calendar views (muster, roster, overview, patterns) cover active employees only;
 * history (punches, regularisations) passes includeInactive so past records stay visible.
 */
export function employeeFilter(auth: AuthContext, q: { search?: string; teamId?: string[] }, opts: { includeInactive?: boolean } = {}): Prisma.EmployeeWhereInput {
  const where: Prisma.EmployeeWhereInput = { ...employeeScope(auth), ...(opts.includeInactive ? {} : { active: true }) };
  const and: Prisma.EmployeeWhereInput[] = [];
  if (q.teamId?.length) and.push({ teamId: { in: q.teamId } });
  for (const t of (q.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 4))
    and.push({ OR: [{ firstName: { contains: t, mode: 'insensitive' } }, { lastName: { contains: t, mode: 'insensitive' } }, { internalId: { contains: t, mode: 'insensitive' } }] });
  if (and.length) where.AND = and;
  return where;
}

export const employeeRef = (e: { id: string; firstName: string; lastName: string; internalId: string | null; userCode: string }): EmployeeRef => ({
  id: e.id,
  name: `${e.firstName} ${e.lastName}`.trim(),
  code: e.internalId ?? e.userCode,
});

export async function companyTz(companyId: string) {
  const c = await prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } });
  return c?.timezone ?? 'UTC';
}

/* ------------------------------------------------------------------ */

interface ShiftLite {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  graceMinutes: number;
}

export interface Schedule {
  /** null = weekly off */
  shift: ShiftLite | null;
  /** true when no shift is configured at all but it is a working day */
  working: boolean;
  source: 'roster' | 'weekly' | 'default';
}

export interface DayResult extends MusterCell {
  workedMinutes: number;
  /** IN without a later OUT on that day */
  openIn: boolean;
  lastPunchType: 'IN' | 'OUT' | null;
  lastAddress: string | null;
}

const empSelect = {
  id: true,
  firstName: true,
  lastName: true,
  internalId: true,
  userCode: true,
  joiningDate: true,
  teamId: true,
  team: { select: { name: true } },
  weeklyShifts: { include: { shift: { select: { id: true, name: true, startTime: true, endTime: true, graceMinutes: true } } } },
  holidayPlan: { select: { holidays: { select: { holiday: { select: { date: true, optional: true } } } } } },
} satisfies Prisma.EmployeeSelect;
export type CalendarEmployee = Prisma.EmployeeGetPayload<{ select: typeof empSelect }>;

export interface Calendar {
  tz: string;
  today: string;
  employees: CalendarEmployee[];
  days: string[];
  defaultShift: ShiftLite | null;
  roster: Map<string, { shift: ShiftLite | null }>;
  overrides: Map<string, { status: string; source: string; inTime: string | null; outTime: string | null }>;
  punches: Map<string, { type: string; at: Date; address: string | null }[]>;
  pending: Set<string>;
  /** Approved leave per employee-day (session + leave type name). */
  leaves: Map<string, { session: string; type: string }>;
  /** Settings → Attendance Rules: half day if late by more than this many minutes, per team. */
  halfDayIfLate: Map<string, number>;
}

const key = (employeeId: string, date: string) => `${employeeId}|${date}`;

/** Loads everything needed to compute a block of employee-days in a handful of queries. */
export async function loadCalendar(companyId: string, where: Prisma.EmployeeWhereInput, from: string, to: string, page?: { skip: number; take: number }): Promise<Calendar> {
  const tz = await companyTz(companyId);
  const today = localDateKey(new Date(), tz);
  const employees = await prisma.employee.findMany({ where, select: empSelect, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }], ...(page ?? {}) });
  const ids = employees.map((e) => e.id);
  const { start } = localDayBounds(from, tz);
  const { end } = localDayBounds(to, tz);
  const teamIds = [...new Set(employees.map((e) => e.teamId).filter((t): t is string => !!t))];
  const [defaultShift, rosterRows, overrideRows, punchRows, pendingRows, leaveRows, lateRules] = await Promise.all([
    prisma.shift.findFirst({ where: { companyId, isDefault: true }, select: { id: true, name: true, startTime: true, endTime: true, graceMinutes: true } }),
    prisma.rosterEntry.findMany({ where: { employeeId: { in: ids }, date: { gte: dbDate(from), lte: dbDate(to) } }, include: { shift: { select: { id: true, name: true, startTime: true, endTime: true, graceMinutes: true } } } }),
    prisma.attendanceOverride.findMany({ where: { employeeId: { in: ids }, date: { gte: dbDate(from), lte: dbDate(to) } } }),
    prisma.punchEvent.findMany({ where: { employeeId: { in: ids }, occurredAt: { gte: start, lt: end } }, orderBy: { occurredAt: 'asc' }, select: { employeeId: true, type: true, occurredAt: true, address: true } }),
    prisma.regularisationRequest.findMany({ where: { employeeId: { in: ids }, status: 'pending', date: { gte: dbDate(from), lte: dbDate(to) } }, select: { employeeId: true, date: true } }),
    prisma.leaveRequest.findMany({
      where: { employeeId: { in: ids }, status: 'approved', fromDate: { lte: dbDate(to) }, toDate: { gte: dbDate(from) } },
      select: { employeeId: true, fromDate: true, toDate: true, session: true, leaveType: { select: { name: true } } },
    }),
    teamIds.length
      ? prisma.teamAttendanceSettings.findMany({ where: { teamId: { in: teamIds }, halfDayIfLateByMinutes: { not: null } }, select: { teamId: true, halfDayIfLateByMinutes: true } })
      : Promise.resolve([]),
  ]);
  const leaves = new Map<string, { session: string; type: string }>();
  for (const l of leaveRows)
    for (const d of dateRange(keyOfDbDate(l.fromDate) < from ? from : keyOfDbDate(l.fromDate), keyOfDbDate(l.toDate) > to ? to : keyOfDbDate(l.toDate)))
      leaves.set(key(l.employeeId, d), { session: l.session, type: l.leaveType.name });
  const punches = new Map<string, { type: string; at: Date; address: string | null }[]>();
  for (const p of punchRows) {
    const k = key(p.employeeId, localDateKey(p.occurredAt, tz));
    (punches.get(k) ?? punches.set(k, []).get(k)!).push({ type: p.type, at: p.occurredAt, address: p.address });
  }
  return {
    tz,
    today,
    employees,
    days: dateRange(from, to),
    defaultShift,
    roster: new Map(rosterRows.map((r) => [key(r.employeeId, keyOfDbDate(r.date)), { shift: r.shift }])),
    overrides: new Map(overrideRows.map((o) => [key(o.employeeId, keyOfDbDate(o.date)), o])),
    punches,
    pending: new Set(pendingRows.map((r) => key(r.employeeId, keyOfDbDate(r.date)))),
    leaves,
    halfDayIfLate: new Map(lateRules.map((r) => [r.teamId, r.halfDayIfLateByMinutes!])),
  };
}

/** Scheduled shift for a day: roster entry > weekly pattern > company default (Sunday off). */
export function scheduleFor(cal: Calendar, e: CalendarEmployee, date: string): Schedule {
  const r = cal.roster.get(key(e.id, date));
  if (r) return { shift: r.shift, working: !!r.shift, source: 'roster' };
  const wd = weekday(date);
  if (e.weeklyShifts.length) {
    const row = e.weeklyShifts.find((w) => w.weekday === wd);
    return { shift: row?.shift ?? null, working: !!row?.shift, source: 'weekly' };
  }
  return wd === 0 ? { shift: null, working: false, source: 'default' } : { shift: cal.defaultShift, working: true, source: 'default' };
}

function shiftMinutes(s: ShiftLite | null) {
  if (!s) return 8 * 60;
  const toMin = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const d = toMin(s.endTime) - toMin(s.startTime);
  return d > 0 ? d : d + 24 * 60;
}

/** Minutes after shift start + grace of a punch-in; null when on time or there is no shift. */
export function lateBy(shift: ShiftLite | null, firstIn: Date, date: string, tz: string) {
  if (!shift) return null;
  const due = zonedTimeToUtc(date, shift.startTime, tz).getTime() + shift.graceMinutes * 60_000;
  const late = Math.floor((firstIn.getTime() - due) / 60_000);
  return late > 0 ? late : null;
}

/** Computes one employee-day. Rules: docs/API_DOCUMENTATION.md ("How a day's status is computed"); workflow: docs/USER_WORKFLOWS.md (W4). */
export function computeDay(cal: Calendar, e: CalendarEmployee, date: string): DayResult {
  const k = key(e.id, date);
  const ps = cal.punches.get(k) ?? [];
  const ins = ps.filter((p) => p.type === 'IN');
  const outs = ps.filter((p) => p.type === 'OUT');
  // Worked time = sum of IN→OUT pairs in order.
  let worked = 0;
  let open: Date | null = null;
  for (const p of ps) {
    if (p.type === 'IN' && !open) open = p.at;
    else if (p.type === 'OUT' && open) {
      worked += minutesBetween(open, p.at);
      open = null;
    }
  }
  const last = ps[ps.length - 1];
  const base = {
    date,
    pendingRequest: cal.pending.has(k),
    firstIn: ins[0] ? localTime(ins[0].at, cal.tz) : null,
    lastOut: outs.length ? localTime(outs[outs.length - 1]!.at, cal.tz) : null,
    workedMinutes: worked,
    openIn: !!open,
    lastPunchType: (last?.type as 'IN' | 'OUT' | undefined) ?? null,
    lastAddress: last?.address ?? null,
  };

  const joined = e.joiningDate ? keyOfDbDate(e.joiningDate) : null;
  if (date > cal.today || (joined && date < joined)) return { ...base, status: '-', override: null };

  const ov = cal.overrides.get(k);
  if (ov) return { ...base, status: ov.status as DayStatus, override: ov.source === 'regularisation' ? 'regularisation' : 'admin', firstIn: base.firstIn ?? ov.inTime, lastOut: base.lastOut ?? ov.outTime };

  const holiday = e.holidayPlan?.holidays.some((h) => !h.holiday.optional && keyOfDbDate(h.holiday.date) === date);
  if (holiday) return { ...base, status: 'PH', override: null };

  const sched = scheduleFor(cal, e, date);
  if (!sched.working) return { ...base, status: ps.length ? 'P' : 'WO', override: null };
  // Approved leave: a full day is L; a half-day leave is HD.
  const leave = cal.leaves.get(k);
  if (leave) return { ...base, status: leave.session === 'full' ? 'L' : 'HD', override: null };
  if (ins.length) {
    const lateMinutes = lateBy(sched.shift, ins[0]!.at, date, cal.tz);
    // A finished day shorter than half the shift is a half day; so is a punch-in later than the team's limit.
    const finished = !open && outs.length > 0;
    const lateLimit = e.teamId ? cal.halfDayIfLate.get(e.teamId) : undefined;
    const half = (finished && worked < shiftMinutes(sched.shift) / 2) || (lateLimit !== undefined && lateMinutes !== null && lateMinutes > lateLimit);
    return { ...base, lateMinutes, status: half ? 'HD' : 'P', override: null };
  }
  return { ...base, status: date === cal.today ? 'NR' : 'A', override: null };
}

export const totalsOf = (cells: { status: DayStatus }[]) => {
  const t = { P: 0, A: 0, WO: 0, PH: 0, HD: 0, L: 0 };
  for (const c of cells) if (c.status in t) t[c.status as keyof typeof t]++;
  return t;
};

export { addDays };
