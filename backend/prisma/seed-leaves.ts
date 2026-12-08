/**
 * Leave development data. Entirely synthetic, relative to today.
 *
 * Requests, comp-off credits and the adjustment are created once (when the company has
 * no leave requests yet). Punch fix-ups run every time, because the attendance seed
 * regenerates recent punches on each run: approved full-day leave has no punches, and
 * worked weekly offs claimed as comp off do.
 */
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { addDays, dbDate, keyOfDbDate, localDateKey, weekday, zonedTimeToUtc } from '../src/utils/dates.js';

export async function seedLeaves(prisma: PrismaClient, companyId: string, tz: string, adminId: string, otherAdminId: string) {
  const today = localDateKey(new Date(), tz);
  const types = new Map((await prisma.leaveType.findMany({ where: { companyId }, select: { id: true, name: true } })).map((t) => [t.name, t.id]));
  const typeId = (name: string) => {
    const id = types.get(name);
    if (!id) throw new Error(`Missing leave type ${name}`);
    return id;
  };

  // Comp-off credits need a comp-off rule in the policy (added to existing databases too).
  const policy = await prisma.leavePolicy.findFirst({ where: { companyId, name: 'Standard Leave Policy' } });
  if (policy)
    await prisma.leavePolicyRule.upsert({
      where: { policyId_leaveTypeId: { policyId: policy.id, leaveTypeId: typeId('Compensatory Off') } },
      update: {},
      create: { policyId: policy.id, leaveTypeId: typeId('Compensatory Off'), daysPerYear: 0, carryForwardMax: 0, allowHalfDay: true },
    });

  const employees = await prisma.employee.findMany({
    where: { companyId, userCode: { startsWith: 'seed' }, deletedAt: null },
    orderBy: { userCode: 'asc' },
    select: { id: true, userId: true, reportingManagerId: true },
  });
  const holidays = new Set((await prisma.holiday.findMany({ where: { companyId, optional: false }, select: { date: true } })).map((h) => keyOfDbDate(h.date)));
  // Seeded employees 0, 3, 6 and 9 have no weekly pattern: General shift Monday–Saturday.
  const isWorkday = (d: string) => weekday(d) !== 0 && !holidays.has(d);
  const isWeekday = (d: string) => weekday(d) >= 1 && weekday(d) <= 5 && !holidays.has(d);
  /** The `n`th Mon–Fri working day counting from `from` in direction `step` (n = 0 is the first match). */
  const nthWeekday = (from: string, step: 1 | -1, n = 0) => {
    let d = from;
    for (;;) {
      if (isWeekday(d) && n-- === 0) return d;
      d = addDays(d, step);
    }
  };
  /** A run of `len` consecutive Mon–Fri working days ending on or before `end`. */
  const pastRun = (end: string, len: number) => {
    let to = end;
    for (;;) {
      to = nthWeekday(to, -1);
      let from = to;
      let ok = true;
      for (let i = 1; i < len; i++) {
        from = addDays(from, -1);
        if (!isWeekday(from)) ok = false;
      }
      if (ok) return { from, to };
      to = addDays(to, -1);
    }
  };
  const chargeable = (from: string, to: string) => {
    let n = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkday(d)) n++;
    return n;
  };
  const lastSunday = (before: string, skip = 0) => {
    let d = addDays(before, -1);
    for (;;) {
      if (weekday(d) === 0 && !holidays.has(d) && skip-- === 0) return d;
      d = addDays(d, -1);
    }
  };

  const [arjun, diya, , isha, , , vikram, , , lakshmi] = employees;
  if (arjun && diya && isha && vikram && lakshmi && !(await prisma.leaveRequest.count({ where: { companyId } }))) {
    const decided = { decidedAt: new Date() };
    const leave = (e: (typeof employees)[number], type: string, from: string, to: string, data: { status: string; reason: string; session?: string; remarks?: string; decidedById?: string }) =>
      prisma.leaveRequest.create({
        data: {
          companyId,
          employeeId: e.id,
          leaveTypeId: typeId(type),
          fromDate: dbDate(from),
          toDate: dbDate(to),
          session: data.session ?? 'full',
          days: data.session && data.session !== 'full' ? 0.5 : chargeable(from, to),
          submittedById: e.userId ?? e.reportingManagerId,
          ...(data.status === 'pending' ? {} : decided),
          ...data,
        },
      });

    const a = pastRun(addDays(today, -9), 2);
    await leave(arjun, 'Casual Leave', a.from, a.to, { status: 'approved', reason: 'Sister’s wedding', decidedById: adminId });
    const sick = nthWeekday(addDays(today, 5), 1);
    await leave(arjun, 'Sick Leave', sick, sick, { status: 'pending', reason: 'Scheduled minor surgery' });
    const rej = nthWeekday(addDays(today, 12), 1);
    await leave(arjun, 'Earned Leave', rej, nthWeekday(rej, 1, 2), { status: 'rejected', reason: 'Short holiday', remarks: 'Quarter-end audits that week, please pick other dates', decidedById: adminId });

    const half = nthWeekday(addDays(today, 3), 1);
    await leave(diya, 'Casual Leave', half, half, { status: 'pending', session: 'first_half', reason: 'Bank appointment' });

    const ishaDay = nthWeekday(today, 1); // today if it is a working weekday
    await leave(isha, 'Casual Leave', ishaDay, ishaDay, { status: 'approved', reason: 'Moving house', decidedById: adminId });

    const v = pastRun(addDays(today, -18), 3);
    await leave(vikram, 'Earned Leave', v.from, v.to, { status: 'approved', reason: 'Family trip', decidedById: otherAdminId });
    const f = nthWeekday(addDays(today, -4), -1);
    await leave(lakshmi, 'Sick Leave', f, f, { status: 'approved', reason: 'Fever', decidedById: otherAdminId });

    const comp = (e: (typeof employees)[number], workedDate: string, data: { status: string; reason: string; days: number; decidedById?: string }) =>
      prisma.compOffRequest.create({
        data: {
          companyId,
          employeeId: e.id,
          leaveTypeId: typeId('Compensatory Off'),
          workedDate: dbDate(workedDate),
          submittedById: e.userId ?? e.reportingManagerId,
          ...(data.status === 'approved' ? { ...decided, creditedOn: dbDate(today) } : {}),
          ...data,
        },
      });
    await comp(arjun, lastSunday(today), { status: 'pending', days: 1, reason: 'Weekend stock audit at a distributor' });
    await comp(isha, lastSunday(today, 1), { status: 'approved', days: 0.5, reason: 'Sunday product demo', decidedById: adminId });

    const cycleStart = `${today.slice(0, 4)}-01-01`; // the seeded policy's leave year starts in January
    await prisma.leaveAdjustment.create({ data: { companyId, employeeId: vikram.id, leaveTypeId: typeId('Earned Leave'), cycleStart: dbDate(cycleStart), days: 1, reason: 'Opening balance correction', createdById: adminId } });
  }

  // Punch fix-ups (every run).
  const ids = employees.map((e) => e.id);
  const fullLeave = await prisma.leaveRequest.findMany({ where: { employeeId: { in: ids }, status: 'approved', session: 'full', toDate: { gte: dbDate(addDays(today, -40)) } }, select: { employeeId: true, fromDate: true, toDate: true } });
  for (const r of fullLeave)
    await prisma.punchEvent.deleteMany({
      where: { employeeId: r.employeeId, occurredAt: { gte: zonedTimeToUtc(keyOfDbDate(r.fromDate), '00:00', tz), lt: zonedTimeToUtc(addDays(keyOfDbDate(r.toDate), 1), '00:00', tz) } },
    });
  const worked = await prisma.compOffRequest.findMany({ where: { employeeId: { in: ids }, status: { in: ['pending', 'approved'] }, workedDate: { gte: dbDate(addDays(today, -40)) } }, select: { employeeId: true, workedDate: true, days: true } });
  for (const c of worked) {
    const d = keyOfDbDate(c.workedDate);
    const dayStart = zonedTimeToUtc(d, '00:00', tz);
    if (await prisma.punchEvent.count({ where: { employeeId: c.employeeId, occurredAt: { gte: dayStart, lt: zonedTimeToUtc(addDays(d, 1), '00:00', tz) } } })) continue;
    const place = { lat: 18.52, lng: 73.86, address: 'Demo Warehouse, Sector 12', siteName: 'Demo Warehouse' };
    await prisma.punchEvent.createMany({
      data: [
        { companyId, employeeId: c.employeeId, type: 'IN', occurredAt: zonedTimeToUtc(d, '10:00', tz), source: 'mobile', ...place },
        { companyId, employeeId: c.employeeId, type: 'OUT', occurredAt: zonedTimeToUtc(d, Number(c.days) < 1 ? '14:00' : '18:30', tz), source: 'mobile', ...place },
      ],
    });
  }
  return { requests: await prisma.leaveRequest.count({ where: { companyId } }), compOff: await prisma.compOffRequest.count({ where: { companyId } }) };
}
