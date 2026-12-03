import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, ROLE_LABELS, type MusterRow } from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { addDays, dbDate, localDateKey, weekday, zonedTimeToUtc } from '../src/utils/dates.js';
import { createUser, loginAs, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const O = 'http://localhost:5173';
const TZ = 'Asia/Kolkata';
const today = () => localDateKey(new Date(), TZ);
let seq = 0;

async function setup() {
  const { company, user: admin, email } = await createUser({ role: 'ADMIN' });
  await prisma.company.update({ where: { id: company.id }, data: { timezone: TZ } });
  const mpRole = await prisma.role.create({
    data: { companyId: company.id, key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON },
  });
  const mpEmail = `rep${++seq}${Date.now()}@example.com`;
  const mpUser = await prisma.user.create({
    data: { companyId: company.id, roleId: mpRole.id, email: mpEmail, emailNormalized: mpEmail, name: 'Rep One', passwordHash: await hashPassword(PASSWORD) },
  });
  const emp = (first: string, extra: object = {}) =>
    prisma.employee.create({
      data: {
        companyId: company.id,
        firstName: first,
        lastName: 'Test',
        email: `${first.toLowerCase()}${seq}@example.com`,
        emailNormalized: `${first.toLowerCase()}${seq}@example.com`,
        countryCode: '+91',
        phone: '9000000000',
        userCode: `t${seq}${first.toLowerCase()}`.slice(0, 12),
        joiningDate: dbDate('2025-01-01'),
        ...extra,
      },
    });
  const rep = await emp('Rep', { userId: mpUser.id, reportingManagerId: admin.id });
  const other = await emp('Other', { reportingManagerId: admin.id });
  const shift = await prisma.shift.create({ data: { companyId: company.id, name: 'General', startTime: '09:00', endTime: '18:00', isDefault: true } });

  const a = await loginAs(email);
  const m = await loginAs(mpEmail);
  const send = (b: typeof a, method: 'post' | 'put' | 'delete') => (url: string, data?: object) => {
    const r = b.agent[method](`/api/v1${url}`).set('Origin', O);
    return data === undefined ? r : r.send(data);
  };
  const api = (b: typeof a) => ({ get: (url: string) => b.agent.get(`/api/v1${url}`), post: send(b, 'post'), put: send(b, 'put'), del: send(b, 'delete') });
  return { company, admin, mpUser, rep, other, shift, A: api(a), M: api(m) };
}

const punch = (companyId: string, employeeId: string, date: string, type: 'IN' | 'OUT', time: string) =>
  prisma.punchEvent.create({ data: { companyId, employeeId, type, occurredAt: zonedTimeToUtc(date, time, TZ), source: 'mobile' } });

describe('attendance engine (muster)', () => {
  it('computes P, HD, A, WO, PH, NR, overrides and future days', async () => {
    const { company, rep, shift, A } = await setup();
    const t = today();
    const d = (n: number) => addDays(t, -n);
    // Every day is a working day for Rep, so weekdays don't affect the result.
    await prisma.employeeWeeklyShift.createMany({ data: Array.from({ length: 7 }, (_, weekday) => ({ employeeId: rep.id, weekday, shiftId: shift.id })) });
    await punch(company.id, rep.id, d(1), 'IN', '09:00');
    await punch(company.id, rep.id, d(1), 'OUT', '18:00');
    await punch(company.id, rep.id, d(2), 'IN', '09:00');
    await punch(company.id, rep.id, d(2), 'OUT', '11:00'); // 2h of a 9h shift → half day
    // d(3): nothing → absent
    await prisma.rosterEntry.create({ data: { employeeId: rep.id, date: dbDate(d(4)), shiftId: null } }); // rostered off
    const h = await prisma.holiday.create({ data: { companyId: company.id, name: 'Founders Day', date: dbDate(d(5)) } });
    const plan = await prisma.holidayPlan.create({ data: { companyId: company.id, name: 'Plan', holidays: { create: { holidayId: h.id } } } });
    await prisma.employee.update({ where: { id: rep.id }, data: { holidayPlanId: plan.id } });

    const res = await A.get(`/attendance/muster?from=${d(5)}&to=${addDays(t, 1)}&search=Rep`);
    expect(res.status).toBe(200);
    const row = (res.body.data as MusterRow[])[0]!;
    expect(row.days.map((c) => c.status)).toEqual(['PH', 'WO', 'A', 'HD', 'P', 'NR', '-']);
    expect(row.days[4]).toMatchObject({ firstIn: '09:00', lastOut: '18:00' });
    expect(row.totals).toMatchObject({ P: 1, A: 1, HD: 1, WO: 1, PH: 1 });

    // Admin marks the absent day present, then clears it again.
    const mark = await A.post('/attendance/muster/mark', { entries: [{ employeeId: rep.id, date: d(3) }], status: 'P' });
    expect(mark.status).toBe(200);
    let cell = (await A.get(`/attendance/muster?from=${d(3)}&to=${d(3)}&search=Rep`)).body.data[0].days[0];
    expect(cell).toMatchObject({ status: 'P', override: 'admin' });
    await A.post('/attendance/muster/mark', { entries: [{ employeeId: rep.id, date: d(3) }], status: 'clear' });
    cell = (await A.get(`/attendance/muster?from=${d(3)}&to=${d(3)}&search=Rep`)).body.data[0].days[0];
    expect(cell).toMatchObject({ status: 'A', override: null });

    expect((await A.post('/attendance/muster/mark', { entries: [{ employeeId: rep.id, date: addDays(t, 1) }], status: 'P' })).status).toBe(400);
    expect((await A.get(`/attendance/muster?from=${d(40)}&to=${t}`)).status).toBe(400); // more than 31 days
  });

  it('default schedule: Sunday is a weekly off; inactive employees are left out', async () => {
    const { other, A } = await setup();
    let sunday = today();
    while (weekday(sunday) !== 0) sunday = addDays(sunday, -1);
    if (sunday === today()) sunday = addDays(sunday, -7);
    const res = await A.get(`/attendance/muster?from=${sunday}&to=${sunday}`);
    expect(res.body.data.map((r: MusterRow) => r.days[0]!.status)).toEqual(['WO', 'WO']);
    await prisma.employee.update({ where: { id: other.id }, data: { active: false } });
    expect((await A.get(`/attendance/muster?from=${sunday}&to=${sunday}`)).body.total).toBe(1);
  });

  it('exports CSV with a legend and neutralised formulas', async () => {
    const { other, A } = await setup();
    await prisma.employee.update({ where: { id: other.id }, data: { firstName: '=HYPERLINK("x")' } });
    const res = await A.get(`/attendance/muster/export.csv?from=${addDays(today(), -2)}&to=${today()}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('Employee,Employee ID,Team');
    expect(res.text).toContain(`"'=HYPERLINK(""x"") Test"`);
    expect(res.text).toContain('Legend: P = Present');
  });
});

describe('shifts, weekly patterns and roster', () => {
  it('shift CRUD keeps one default and blocks deleting shifts in use', async () => {
    const { A, rep, shift } = await setup();
    const bad = await A.post('/attendance/shifts', { name: 'Night', startTime: '22:00', endTime: '22:00' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields.endTime).toBeDefined();
    const night = await A.post('/attendance/shifts', { name: 'Night', startTime: '22:00', endTime: '06:00', isDefault: true });
    expect(night.status).toBe(201);
    expect((await A.post('/attendance/shifts', { name: 'night', startTime: '21:00', endTime: '05:00' })).status).toBe(409);
    const list = (await A.get('/attendance/shifts')).body as { id: string; isDefault: boolean }[];
    expect(list.filter((s) => s.isDefault).map((s) => s.id)).toEqual([night.body.id]);
    // Both employees have no weekly pattern, so they work the default shift.
    expect(list.find((s) => s.isDefault)).toMatchObject({ employeeCount: 2 });

    // Assign General Mon–Sat to Rep, then General cannot be deleted.
    const pattern = [null, shift.id, shift.id, shift.id, shift.id, shift.id, shift.id];
    expect((await A.put('/attendance/weekly-shifts', { employeeIds: [rep.id], pattern })).status).toBe(200);
    const blocked = await A.del(`/attendance/shifts/${shift.id}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.message).toContain('1 employee');
    const delDefault = await A.del(`/attendance/shifts/${night.body.id}`);
    expect(delDefault.status).toBe(409);
    expect(delDefault.body.error.message).toContain('default shift');
    const weekly = await A.get('/attendance/weekly-shifts?search=Rep');
    expect(weekly.body.data[0].days.map((d: { name: string } | null) => d?.name ?? null)).toEqual([null, 'General', 'General', 'General', 'General', 'General', 'General']);
  });

  it('roster entries override the pattern and can be reset', async () => {
    const { A, rep } = await setup();
    const late = (await A.post('/attendance/shifts', { name: 'Late', startTime: '12:00', endTime: '21:00' })).body;
    const day = addDays(today(), 3);
    expect((await A.put('/attendance/roster', { entries: [{ employeeId: rep.id, date: day, shiftId: late.id }] })).status).toBe(200);
    let cell = (await A.get(`/attendance/roster?from=${day}&to=${day}&search=Rep`)).body.data[0].days[0];
    expect(cell).toMatchObject({ shift: { name: 'Late' }, source: 'roster' });
    await A.put('/attendance/roster', { entries: [{ employeeId: rep.id, date: day, shiftId: 'pattern' }] });
    cell = (await A.get(`/attendance/roster?from=${day}&to=${day}&search=Rep`)).body.data[0].days[0];
    expect(cell.source).toBe('weekly');
  });
});

describe('scope and permissions', () => {
  it('a Marketing Person sees only their own record and cannot change schedules', async () => {
    const { M, rep, shift } = await setup();
    const res = await M.get(`/attendance/muster?from=${today()}&to=${today()}`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((r: MusterRow) => r.employee.id)).toEqual([rep.id]);
    expect((await M.post('/attendance/muster/mark', { entries: [{ employeeId: rep.id, date: today() }], status: 'P' })).status).toBe(403);
    expect((await M.put('/attendance/roster', { entries: [{ employeeId: rep.id, date: today(), shiftId: shift.id }] })).status).toBe(403);
    expect((await M.post('/attendance/shifts', { name: 'X', startTime: '09:00', endTime: '10:00' })).status).toBe(403);
    expect((await M.get(`/attendance/muster/export.csv?from=${today()}&to=${today()}`)).status).toBe(403);
  });

  it('device simulator: own record only, alternating IN/OUT, shows in punches and overview', async () => {
    const { M, A, rep, other } = await setup();
    expect((await M.post('/attendance/device/punch', { employeeId: other.id, type: 'IN' })).status).toBe(400);
    expect((await M.post('/attendance/device/punch', { employeeId: rep.id, type: 'OUT' })).status).toBe(409);
    const at = new Date(Date.now() - 60 * 60_000).toISOString();
    expect((await M.post('/attendance/device/punch', { employeeId: rep.id, type: 'IN', occurredAt: at, address: '12 Demo Road' })).status).toBe(201);
    expect((await M.post('/attendance/device/punch', { employeeId: rep.id, type: 'IN' })).status).toBe(409);
    expect((await M.post('/attendance/device/punch', { employeeId: rep.id, type: 'IN', occurredAt: new Date(Date.now() + 3_600_000).toISOString() })).status).toBe(400);

    const punches = await A.get(`/attendance/punches?from=${addDays(today(), -1)}&to=${today()}&type=IN`);
    expect(punches.body.total).toBe(1);
    expect(punches.body.data[0]).toMatchObject({ type: 'IN', source: 'simulator', address: '12 Demo Road', employee: { id: rep.id } });

    const ov = (await A.get('/attendance/overview?days=7')).body;
    expect(ov.series).toHaveLength(7);
    expect(ov.totals).toMatchObject({ employees: 2, punchedIn: 1 });
    expect(ov.liveStatus.find((l: { employee: { id: string } }) => l.employee.id === rep.id)).toMatchObject({ state: 'in', lastAddress: '12 Demo Road' });
  });
});

describe('regularisation', () => {
  it('request → approve writes the day into the muster', async () => {
    const { M, A, rep, other } = await setup();
    const day = addDays(today(), -1);
    const body = { date: day, inTime: '09:00', outTime: '18:00', reason: 'Phone was off' };
    expect((await M.post('/attendance/regularisations', { ...body, employeeId: other.id })).status).toBe(403);
    expect((await M.post('/attendance/regularisations', { ...body, date: addDays(today(), 1) })).status).toBe(400);
    expect((await M.post('/attendance/regularisations', { ...body, outTime: '08:00' })).status).toBe(400);
    const created = await M.post('/attendance/regularisations', body);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'pending', employee: { id: rep.id }, pendingWith: 'Test User', canDecide: false });
    expect((await M.post('/attendance/regularisations', body)).status).toBe(409);
    // The requester cannot approve (no permission); the muster shows a pending marker.
    expect((await M.post(`/attendance/regularisations/${created.body.id}/decision`, { decision: 'approve' })).status).toBe(403);
    let cell = (await A.get(`/attendance/muster?from=${day}&to=${day}&search=Rep`)).body.data[0].days[0];
    expect(cell.pendingRequest).toBe(true);

    const list = await A.get('/attendance/regularisations');
    expect(list.body.data[0]).toMatchObject({ id: created.body.id, canDecide: true });
    const ok = await A.post(`/attendance/regularisations/${created.body.id}/decision`, { decision: 'approve' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'approved', decidedBy: 'Test User', canDecide: false });
    cell = (await A.get(`/attendance/muster?from=${day}&to=${day}&search=Rep`)).body.data[0].days[0];
    expect(cell).toMatchObject({ status: 'P', override: 'regularisation', firstIn: '09:00', lastOut: '18:00', pendingRequest: false });
    expect((await A.post(`/attendance/regularisations/${created.body.id}/decision`, { decision: 'reject', rejectReason: 'Too late' })).status).toBe(409);
    expect((await M.post(`/attendance/regularisations/${created.body.id}/cancel`)).status).toBe(409);
  });

  it('reject needs a reason; the requester can cancel a pending request; half days become HD', async () => {
    const { M, A } = await setup();
    const r1 = (await M.post('/attendance/regularisations', { date: addDays(today(), -2), session: 'first_half', inTime: '09:00', outTime: '13:00', reason: 'Client meeting' })).body;
    expect((await A.post(`/attendance/regularisations/${r1.id}/decision`, { decision: 'reject' })).status).toBe(400);
    const rej = await A.post(`/attendance/regularisations/${r1.id}/decision`, { decision: 'reject', rejectReason: 'No evidence' });
    expect(rej.body).toMatchObject({ status: 'rejected', rejectReason: 'No evidence' });

    const r2 = (await M.post('/attendance/regularisations', { date: addDays(today(), -2), session: 'second_half', inTime: '14:00', outTime: '18:00', reason: 'Resubmitting' })).body;
    expect((await A.post(`/attendance/regularisations/${r2.id}/cancel`)).status).toBe(403);
    expect((await M.post(`/attendance/regularisations/${r2.id}/cancel`)).body.status).toBe('cancelled');

    const r3 = (await M.post('/attendance/regularisations', { date: addDays(today(), -2), session: 'second_half', inTime: '14:00', outTime: '18:00', reason: 'Third try' })).body;
    await A.post(`/attendance/regularisations/${r3.id}/decision`, { decision: 'approve' });
    const cell = (await A.get(`/attendance/muster?from=${addDays(today(), -2)}&to=${addDays(today(), -2)}&search=Rep`)).body.data[0].days[0];
    expect(cell.status).toBe('HD');

    const all = await M.get('/attendance/regularisations?status=all');
    expect(all.body.total).toBe(3);
  });
});
