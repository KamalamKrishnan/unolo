/**
 * Attendance development data. Entirely synthetic: punch times come from a fixed
 * pseudo-random sequence and coordinates are jittered around a made-up point.
 *
 * Re-runnable: shifts/patterns are upserted, and the last SEED_DAYS of seeded
 * ("mobile") punches for seeded employees are regenerated relative to today.
 */
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { addDays, dateRange, dbDate, localDateKey, weekday, zonedTimeToUtc } from '../src/utils/dates.js';

const SEED_DAYS = 30;

/** Small deterministic hash → [0, 1). */
function rand(...parts: (string | number)[]) {
  let h = 2166136261;
  for (const c of parts.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

export async function seedAttendance(prisma: PrismaClient, companyId: string, tz: string, adminId: string) {
  const shiftDefs = [
    { name: 'General', startTime: '09:00', endTime: '18:00', graceMinutes: 15, isDefault: true },
    { name: 'Early', startTime: '07:00', endTime: '16:00', graceMinutes: 10, isDefault: false },
    { name: 'Late', startTime: '12:00', endTime: '21:00', graceMinutes: 10, isDefault: false },
  ];
  const shifts: Record<string, { id: string; startTime: string; endTime: string }> = {};
  for (const s of shiftDefs) shifts[s.name] = await prisma.shift.upsert({ where: { companyId_name: { companyId, name: s.name } }, update: {}, create: { companyId, ...s } });

  const employees = await prisma.employee.findMany({
    where: { companyId, userCode: { startsWith: 'seed' }, deletedAt: null },
    orderBy: { userCode: 'asc' },
    select: { id: true, userCode: true, active: true, joiningDate: true, weeklyShifts: { select: { weekday: true } } },
  });

  // Weekly patterns (only for employees without one, so admin edits survive re-seeding).
  // Every third employee works Early Mon–Fri with Saturday off; every third works Late Tue–Sun.
  for (const [i, e] of employees.entries()) {
    if (e.weeklyShifts.length || i % 3 === 0) continue;
    const pattern = i % 3 === 1 ? [null, 'Early', 'Early', 'Early', 'Early', 'Early', null] : ['Late', null, 'Late', 'Late', 'Late', 'Late', 'Late'];
    await prisma.employeeWeeklyShift.createMany({ data: pattern.map((s, weekday) => ({ employeeId: e.id, weekday, shiftId: s ? shifts[s]!.id : null })) });
  }

  const holidays = new Set(
    (await prisma.holiday.findMany({ where: { companyId, optional: false }, select: { date: true } })).map((h) => h.date.toISOString().slice(0, 10)),
  );
  const weekly = new Map(
    (await prisma.employeeWeeklyShift.findMany({ where: { employeeId: { in: employees.map((e) => e.id) } }, include: { shift: true } })).map((w) => [`${w.employeeId}|${w.weekday}`, w.shift]),
  );

  const now = new Date();
  const today = localDateKey(now, tz);
  const from = addDays(today, -(SEED_DAYS - 1));
  await prisma.punchEvent.deleteMany({ where: { employeeId: { in: employees.map((e) => e.id) }, source: 'mobile', occurredAt: { gte: zonedTimeToUtc(from, '00:00', tz) } } });

  const punches: { companyId: string; employeeId: string; type: string; occurredAt: Date; source: string; lat: number; lng: number; address: string; siteName: string }[] = [];
  for (const [i, e] of employees.entries()) {
    if (!e.active) continue;
    const joined = e.joiningDate?.toISOString().slice(0, 10);
    for (const date of dateRange(from, today)) {
      if ((joined && date < joined) || holidays.has(date)) continue;
      const wd = weekday(date);
      const k = `${e.id}|${wd}`;
      // Weekly pattern if the employee has one (all 7 days), else the default: General Mon–Sat.
      const shift = weekly.has(k) ? weekly.get(k) : wd === 0 ? null : shifts.General;
      if (!shift) continue;
      const r = rand(e.userCode, date);
      // The first seeded login (field.rep) misses a few days, so regularisation has something to fix.
      if (r < 0.07 || (i === 0 && date !== today && rand('miss', date) < 0.2)) continue;
      const start = +shift.startTime.slice(0, 2) * 60 + +shift.startTime.slice(3, 5);
      const end = +shift.endTime.slice(0, 2) * 60 + +shift.endTime.slice(3, 5);
      const inMin = start - 15 + Math.floor(rand('in', e.userCode, date) * 40);
      const half = r > 0.95;
      const outMin = half ? start + 180 + Math.floor(rand('out', e.userCode, date) * 60) : end - 10 + Math.floor(rand('out', e.userCode, date) * 50);
      const site = 1 + Math.floor(rand('site', e.userCode, date) * 9);
      const place = (jitter: string) => ({
        lat: 18.5 + (i % 5) * 0.03 + rand('lat', jitter) * 0.02,
        lng: 73.8 + (i % 5) * 0.03 + rand('lng', jitter) * 0.02,
        address: `Demo Site ${site}, Sector ${10 + (i % 5)}`,
        siteName: `Demo Site ${site}`,
      });
      const at = (m: number) => zonedTimeToUtc(date, hhmm(m), tz);
      if (at(inMin) <= now) punches.push({ companyId, employeeId: e.id, type: 'IN', occurredAt: at(inMin), source: 'mobile', ...place(`${e.userCode}${date}in`) });
      if (at(outMin) <= now) punches.push({ companyId, employeeId: e.id, type: 'OUT', occurredAt: at(outMin), source: 'mobile', ...place(`${e.userCode}${date}out`) });
    }
  }
  await prisma.punchEvent.createMany({ data: punches });

  // A few regularisation requests for the first seeded login, once.
  const rep = employees[0];
  if (rep && !(await prisma.regularisationRequest.count({ where: { employeeId: rep.id } }))) {
    const missed = dateRange(from, addDays(today, -1)).filter((d) => !punches.some((p) => p.employeeId === rep.id && localDateKey(p.occurredAt, tz) === d) && weekday(d) !== 0 && !holidays.has(d));
    const repUser = await prisma.employee.findUnique({ where: { id: rep.id }, select: { userId: true } });
    const base = { companyId, employeeId: rep.id, inTime: '09:05', outTime: '18:10', submittedById: repUser?.userId ?? null };
    const [a, b, c] = missed.slice(-3);
    if (a) await prisma.regularisationRequest.create({ data: { ...base, date: dbDate(a), reason: 'Phone battery died at the client site', status: 'pending' } });
    if (b) await prisma.regularisationRequest.create({ data: { ...base, date: dbDate(b), session: 'first_half', inTime: '09:00', outTime: '13:00', reason: 'GPS unavailable in the basement office', status: 'pending' } });
    if (c) {
      await prisma.regularisationRequest.create({ data: { ...base, date: dbDate(c), reason: 'Forgot to punch out', status: 'approved', decidedById: adminId, decidedAt: new Date() } });
      await prisma.attendanceOverride.upsert({
        where: { employeeId_date: { employeeId: rep.id, date: dbDate(c) } },
        update: {},
        create: { employeeId: rep.id, date: dbDate(c), status: 'P', source: 'regularisation', inTime: '09:05', outTime: '18:10', note: 'Forgot to punch out', setById: adminId },
      });
    }
  }
  return { shifts: shiftDefs.length, punches: punches.length };
}
