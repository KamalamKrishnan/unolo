import type { DevicePunchInput, MarkAttendanceInput, MusterRow, Paginated, PunchDTO } from '@fieldops/shared';
import { DAY_STATUS_LABELS } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, conflict, forbidden } from '../../utils/errors.js';
import { toCsv } from '../../utils/csv.js';
import { dbDate, localDateKey, localDayBounds, localTime } from '../../utils/dates.js';
import { checkPunchRules } from './punchRules.js';
import { companyTz, computeDay, employeeFilter, employeeRef, employeeScope, loadCalendar, totalsOf, type Calendar } from './engine.js';

type ListQ = { page: number; pageSize: number; search: string; teamId: string[] };
type RangeQ = ListQ & { from: string; to: string };

/** Most employees a single muster export covers. */
export const MUSTER_EXPORT_LIMIT = 2000;

function rowsOf(cal: Calendar): MusterRow[] {
  return cal.employees.map((e) => {
    const days = cal.days.map((d) => {
      const r = computeDay(cal, e, d);
      return { date: r.date, status: r.status, override: r.override, pendingRequest: r.pendingRequest, firstIn: r.firstIn, lastOut: r.lastOut };
    });
    return { employee: { ...employeeRef(e), team: e.team?.name ?? null }, days, totals: totalsOf(days) };
  });
}

/* ---------------- Muster ---------------- */

export async function musterGrid(auth: AuthContext, q: RangeQ): Promise<Paginated<MusterRow>> {
  const where = employeeFilter(auth, q);
  const total = await prisma.employee.count({ where });
  const cal = await loadCalendar(auth.companyId, where, q.from, q.to, { skip: q.page * q.pageSize, take: q.pageSize });
  return { data: rowsOf(cal), total, page: q.page, pageSize: q.pageSize };
}

export async function musterCsv(auth: AuthContext, q: Omit<RangeQ, 'page' | 'pageSize'>) {
  const cal = await loadCalendar(auth.companyId, employeeFilter(auth, q), q.from, q.to, { skip: 0, take: MUSTER_EXPORT_LIMIT });
  const rows = rowsOf(cal);
  const header = ['Employee', 'Employee ID', 'Team', ...cal.days, 'Present', 'Absent', 'Half Day', 'Weekly Off', 'Public Holiday', 'On Leave'];
  const legend = Object.entries(DAY_STATUS_LABELS).map(([k, v]) => `${k} = ${v}`).join('; ');
  const body = rows.map((r) => [r.employee.name, r.employee.code, r.employee.team, ...r.days.map((d) => d.status), r.totals.P, r.totals.A, r.totals.HD, r.totals.WO, r.totals.PH, r.totals.L]);
  return toCsv(header, [...body, [], [`Legend: ${legend}`]]);
}

/** Admin marks (or clears) the status of employee-days. Future days cannot be marked. */
export async function markAttendance(auth: AuthContext, input: MarkAttendanceInput) {
  const ids = [...new Set(input.entries.map((e) => e.employeeId))];
  const allowed = await prisma.employee.findMany({ where: { ...employeeScope(auth), id: { in: ids } }, select: { id: true, joiningDate: true } });
  if (allowed.length !== ids.length) throw badRequest('Some employees were not found.');
  const today = localDateKey(new Date(), await companyTz(auth.companyId));
  const joined = new Map(allowed.map((e) => [e.id, e.joiningDate?.toISOString().slice(0, 10) ?? null]));
  // Same employee-day selected twice counts once.
  const entries = [...new Map(input.entries.map((e) => [`${e.employeeId}|${e.date}`, e])).values()];
  for (const e of entries) {
    if (e.date > today) throw badRequest('Attendance cannot be marked for future dates.', { entries: 'Attendance cannot be marked for future dates.' });
    const j = joined.get(e.employeeId);
    if (j && e.date < j) throw badRequest('Attendance cannot be marked before an employee’s joining date.', { entries: 'Attendance cannot be marked before an employee’s joining date.' });
  }

  if (input.status === 'clear') {
    const r = await prisma.$transaction(entries.map((e) => prisma.attendanceOverride.deleteMany({ where: { employeeId: e.employeeId, date: dbDate(e.date) } })));
    return { updated: r.reduce((n, x) => n + x.count, 0) };
  }
  const status = input.status;
  await prisma.$transaction(
    entries.map((e) =>
      prisma.attendanceOverride.upsert({
        where: { employeeId_date: { employeeId: e.employeeId, date: dbDate(e.date) } },
        update: { status, source: 'admin', note: input.note ?? null, setById: auth.userId, inTime: null, outTime: null },
        create: { employeeId: e.employeeId, date: dbDate(e.date), status, source: 'admin', note: input.note ?? null, setById: auth.userId },
      }),
    ),
  );
  return { updated: entries.length };
}

/* ---------------- Punches ---------------- */

export async function listPunches(auth: AuthContext, q: RangeQ & { type: 'IN' | 'OUT' | 'all' }): Promise<Paginated<PunchDTO>> {
  const tz = await companyTz(auth.companyId);
  const where = {
    companyId: auth.companyId,
    employee: employeeFilter(auth, q, { includeInactive: true }),
    occurredAt: { gte: localDayBounds(q.from, tz).start, lt: localDayBounds(q.to, tz).end },
    ...(q.type === 'all' ? {} : { type: q.type }),
  };
  const [total, rows] = await Promise.all([
    prisma.punchEvent.count({ where }),
    prisma.punchEvent.findMany({
      where,
      orderBy: [{ occurredAt: 'desc' }, { id: 'asc' }],
      skip: q.page * q.pageSize,
      take: q.pageSize,
      include: { employee: { select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true } } },
    }),
  ]);
  return {
    data: rows.map((p) => ({
      id: p.id,
      employee: employeeRef(p.employee),
      type: p.type as 'IN' | 'OUT',
      occurredAt: p.occurredAt.toISOString(),
      localDate: localDateKey(p.occurredAt, tz),
      localTime: localTime(p.occurredAt, tz),
      source: p.source,
      address: p.address,
      siteName: p.siteName,
      lat: p.lat,
      lng: p.lng,
      photoUrl: p.photoUrl,
    })),
    total,
    page: q.page,
    pageSize: q.pageSize,
  };
}

/**
 * Development device simulator: records a punch the way the mobile app would.
 * "Own"-scope users may only punch for their own employee record. Punches alternate
 * IN → OUT within a local day, and cannot be in the future.
 */
export async function simulatePunch(auth: AuthContext, input: DevicePunchInput) {
  const emp = await prisma.employee.findFirst({ where: { ...employeeScope(auth), id: input.employeeId }, select: { id: true, userId: true, active: true, teamId: true } });
  if (!emp) throw badRequest('Employee not found.', { employeeId: 'Employee not found.' });
  if (auth.session.user.scope !== 'all' && emp.userId !== auth.userId) throw forbidden('You can only punch for yourself.');
  if (!emp.active) throw badRequest('This employee is inactive.');
  const at = input.occurredAt ? new Date(input.occurredAt) : new Date();
  if (at.getTime() > Date.now() + 60_000) throw badRequest('A punch cannot be in the future.', { occurredAt: 'A punch cannot be in the future.' });

  const tz = await companyTz(auth.companyId);
  const { start } = localDayBounds(localDateKey(at, tz), tz);
  const prev = await prisma.punchEvent.findFirst({ where: { employeeId: emp.id, occurredAt: { gte: start, lte: at } }, orderBy: { occurredAt: 'desc' }, select: { type: true } });
  const expected = prev?.type === 'IN' ? 'OUT' : 'IN';
  if (input.type !== expected) throw conflict(expected === 'IN' ? 'Punch in first.' : 'Already punched in. Punch out first.');
  await checkPunchRules({ companyId: auth.companyId, employee: emp, type: input.type, at, tz, lat: input.lat, lng: input.lng });

  return prisma.punchEvent.create({
    data: {
      companyId: auth.companyId,
      employeeId: emp.id,
      type: input.type,
      occurredAt: at,
      source: 'simulator',
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      address: input.address ?? null,
      siteName: input.siteName ?? null,
    },
    select: { id: true, type: true, occurredAt: true },
  });
}
