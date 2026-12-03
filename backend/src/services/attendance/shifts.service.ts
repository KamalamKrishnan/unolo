import type { Paginated, RosterRow, RosterSetInput, ShiftDTO, WeeklyPatternInput, WeeklyShiftRow } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';
import { dbDate } from '../../utils/dates.js';
import { employeeFilter, employeeRef, employeeScope, loadCalendar, scheduleFor } from './engine.js';

/* ---------------- Shifts ---------------- */

export async function listShifts(companyId: string): Promise<ShiftDTO[]> {
  const rows = await prisma.shift.findMany({ where: { companyId }, orderBy: [{ isDefault: 'desc' }, { startTime: 'asc' }, { name: 'asc' }] });
  // Distinct employees per shift (an employee has up to 7 weekday rows).
  const pairs = await prisma.employeeWeeklyShift.findMany({
    where: { shiftId: { in: rows.map((r) => r.id) }, employee: { deletedAt: null } },
    distinct: ['shiftId', 'employeeId'],
    select: { shiftId: true },
  });
  const n = new Map<string, number>();
  for (const p of pairs) if (p.shiftId) n.set(p.shiftId, (n.get(p.shiftId) ?? 0) + 1);
  // Employees without a weekly pattern work the default shift (Mon–Sat).
  const def = rows.find((r) => r.isDefault);
  if (def) {
    const implicit = await prisma.employee.count({ where: { companyId, deletedAt: null, active: true, weeklyShifts: { none: {} } } });
    n.set(def.id, (n.get(def.id) ?? 0) + implicit);
  }
  return rows.map((r) => ({ id: r.id, name: r.name, startTime: r.startTime, endTime: r.endTime, graceMinutes: r.graceMinutes, isDefault: r.isDefault, employeeCount: n.get(r.id) ?? 0 }));
}

interface ShiftParsed {
  name: string;
  startTime: string;
  endTime: string;
  graceMinutes: number;
  isDefault: boolean;
}

export async function saveShift(companyId: string, input: ShiftParsed, id?: string) {
  const clash = await prisma.shift.findFirst({ where: { companyId, name: { equals: input.name, mode: 'insensitive' }, NOT: id ? { id } : undefined } });
  if (clash) throw new AppError(409, 'CONFLICT', 'A shift with this name already exists.', { name: 'A shift with this name already exists.' });
  if (id && !(await prisma.shift.findFirst({ where: { id, companyId } }))) throw notFound('Shift not found.');
  return prisma.$transaction(async (tx) => {
    // Exactly one default shift at a time.
    if (input.isDefault) await tx.shift.updateMany({ where: { companyId, isDefault: true, NOT: id ? { id } : undefined }, data: { isDefault: false } });
    return id ? tx.shift.update({ where: { id }, data: input }) : tx.shift.create({ data: { companyId, ...input } });
  });
}

export async function deleteShift(companyId: string, id: string) {
  const s = (await listShifts(companyId)).find((x) => x.id === id);
  if (!s) throw notFound('Shift not found.');
  if (s.isDefault) throw conflict('This is the default shift. Make another shift the default first.');
  const rostered = await prisma.rosterEntry.count({ where: { shiftId: id } });
  if (s.employeeCount > 0 || rostered > 0) throw conflict(`This shift is assigned to ${s.employeeCount} employee${s.employeeCount === 1 ? '' : 's'}${rostered ? ` and ${rostered} roster day${rostered === 1 ? '' : 's'}` : ''}. Reassign them first.`);
  await prisma.shift.delete({ where: { id } });
}

/* ---------------- Weekly patterns ---------------- */

export async function listWeekly(auth: AuthContext, q: { page: number; pageSize: number; search: string; teamId: string[] }): Promise<Paginated<WeeklyShiftRow>> {
  const where = employeeFilter(auth, q);
  const [total, employees, defaultShift] = await Promise.all([
    prisma.employee.count({ where }),
    prisma.employee.findMany({
      where,
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
      skip: q.page * q.pageSize,
      take: q.pageSize,
      select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, weeklyShifts: { include: { shift: { select: { id: true, name: true } } } } },
    }),
    prisma.shift.findFirst({ where: { companyId: auth.companyId, isDefault: true }, select: { id: true, name: true } }),
  ]);
  const data = employees.map((e) => ({
    employee: employeeRef(e),
    days: Array.from({ length: 7 }, (_, wd) => {
      if (!e.weeklyShifts.length) return wd === 0 ? null : defaultShift;
      return e.weeklyShifts.find((w) => w.weekday === wd)?.shift ?? null;
    }),
  }));
  return { data, total, page: q.page, pageSize: q.pageSize };
}

export async function setWeeklyPattern(auth: AuthContext, input: WeeklyPatternInput) {
  const ids = [...new Set(input.employeeIds)];
  const allowed = await prisma.employee.findMany({ where: { ...employeeScope(auth), id: { in: ids } }, select: { id: true } });
  if (allowed.length !== ids.length) throw new AppError(400, 'BAD_REQUEST', 'Some employees were not found.');
  const shiftIds = [...new Set(input.pattern.filter((x): x is string => !!x))];
  if ((await prisma.shift.count({ where: { companyId: auth.companyId, id: { in: shiftIds } } })) !== shiftIds.length) throw new AppError(400, 'BAD_REQUEST', 'A shift was not found.', { pattern: 'A shift was not found.' });
  await prisma.$transaction([
    prisma.employeeWeeklyShift.deleteMany({ where: { employeeId: { in: ids } } }),
    prisma.employeeWeeklyShift.createMany({ data: ids.flatMap((employeeId) => input.pattern.map((shiftId, weekday) => ({ employeeId, weekday, shiftId }))) }),
  ]);
  return { updated: ids.length };
}

/* ---------------- Roster ---------------- */

export async function rosterGrid(auth: AuthContext, q: { page: number; pageSize: number; search: string; teamId: string[]; from: string; to: string }): Promise<Paginated<RosterRow>> {
  const where = employeeFilter(auth, q);
  const total = await prisma.employee.count({ where });
  const cal = await loadCalendar(auth.companyId, where, q.from, q.to, { skip: q.page * q.pageSize, take: q.pageSize });
  const data = cal.employees.map((e) => ({
    employee: employeeRef(e),
    days: cal.days.map((date) => {
      const s = scheduleFor(cal, e, date);
      return { date, shift: s.shift ? { id: s.shift.id, name: s.shift.name } : null, source: s.source === 'roster' ? ('roster' as const) : ('weekly' as const) };
    }),
  }));
  return { data, total, page: q.page, pageSize: q.pageSize };
}

export async function setRoster(auth: AuthContext, input: RosterSetInput) {
  const empIds = [...new Set(input.entries.map((e) => e.employeeId))];
  const allowed = await prisma.employee.findMany({ where: { ...employeeScope(auth), id: { in: empIds } }, select: { id: true } });
  if (allowed.length !== empIds.length) throw new AppError(400, 'BAD_REQUEST', 'Some employees were not found.');
  const shiftIds = [...new Set(input.entries.map((e) => e.shiftId).filter((x): x is string => !!x && x !== 'pattern'))];
  if ((await prisma.shift.count({ where: { companyId: auth.companyId, id: { in: shiftIds } } })) !== shiftIds.length) throw new AppError(400, 'BAD_REQUEST', 'A shift was not found.');

  await prisma.$transaction(
    input.entries.map((e) =>
      e.shiftId === 'pattern'
        ? prisma.rosterEntry.deleteMany({ where: { employeeId: e.employeeId, date: dbDate(e.date) } })
        : prisma.rosterEntry.upsert({
            where: { employeeId_date: { employeeId: e.employeeId, date: dbDate(e.date) } },
            update: { shiftId: e.shiftId },
            create: { employeeId: e.employeeId, date: dbDate(e.date), shiftId: e.shiftId },
          }),
    ),
  );
  return { updated: input.entries.length };
}

/* ---------------- Employee lookup (pickers) ---------------- */

export const EMPLOYEE_OPTIONS_LIMIT = 500;

/** Active employees the caller may act on, for pickers. A Marketing Person gets their own record (and reports). */
export async function employeeOptions(auth: AuthContext, search: string) {
  const rows = await prisma.employee.findMany({
    where: employeeFilter(auth, { search }),
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
    take: EMPLOYEE_OPTIONS_LIMIT,
    select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, userId: true },
  });
  return rows.map((e) => ({ ...employeeRef(e), self: e.userId === auth.userId }));
}
