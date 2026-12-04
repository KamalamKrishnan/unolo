import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, ROLE_LABELS, type LeaveBalanceRow, type MusterRow } from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { addDays, dbDate, localDateKey, weekday, zonedTimeToUtc } from '../src/utils/dates.js';
import { cycleFor, grantedDays } from '../src/services/leaves/balance.js';
import { createUser, loginAs, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const O = 'http://localhost:5173';
const TZ = 'Asia/Kolkata';
const today = () => localDateKey(new Date(), TZ);
/** First date on or after `from` that falls on `wd` (0 = Sunday). */
const nextWeekday = (from: string, wd: number) => {
  let d = from;
  while (weekday(d) !== wd) d = addDays(d, 1);
  return d;
};
let seq = 0;

async function setup(flow: 'manager' | 'manager_then_admin' | 'admin' = 'manager') {
  const { company, user: admin, email } = await createUser({ role: 'ADMIN' });
  await prisma.company.update({ where: { id: company.id }, data: { timezone: TZ } });
  const hash = await hashPassword(PASSWORD);
  const mkUser = async (roleId: string, name: string) => {
    const e = `u${++seq}${Date.now()}@example.com`;
    const u = await prisma.user.create({ data: { companyId: company.id, roleId, email: e, emailNormalized: e, name, passwordHash: hash } });
    return { u, email: e };
  };
  const mpRole = await prisma.role.create({
    data: { companyId: company.id, key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON },
  });
  // A team lead: own scope, may approve leaves of people reporting to them.
  const leadRole = await prisma.role.create({ data: { companyId: company.id, name: 'Team Lead', permissions: ['leaves:view', 'leaves:approve', 'attendance:view'], scope: 'own' } });
  const mp = await mkUser(mpRole.id, 'Rep One');
  const lead = await mkUser(leadRole.id, 'Lead One');

  const t = today();
  const types = {
    casual: await prisma.leaveType.create({ data: { companyId: company.id, name: 'Casual', category: 'regular' } }),
    earned: await prisma.leaveType.create({ data: { companyId: company.id, name: 'Earned', category: 'auto_earned' } }),
    comp: await prisma.leaveType.create({ data: { companyId: company.id, name: 'Comp Off', category: 'comp_off' } }),
  };
  // The leave year starts this month, so the next ~11 months are the same year.
  const policy = await prisma.leavePolicy.create({
    data: {
      companyId: company.id,
      name: 'Standard',
      cycleStartMonth: +t.slice(5, 7),
      approvalFlow: flow,
      rules: {
        create: [
          { leaveTypeId: types.casual.id, daysPerYear: 12, carryForwardMax: 5, allowHalfDay: true },
          { leaveTypeId: types.earned.id, daysPerYear: 12, carryForwardMax: 0, allowHalfDay: false },
          { leaveTypeId: types.comp.id, daysPerYear: 0, carryForwardMax: 0, allowHalfDay: true },
        ],
      },
    },
  });
  const emp = (first: string, extra: object) =>
    prisma.employee.create({
      data: {
        companyId: company.id,
        firstName: first,
        lastName: 'Test',
        email: `${first.toLowerCase()}${seq}@example.com`,
        emailNormalized: `${first.toLowerCase()}${seq}@example.com`,
        countryCode: '+91',
        phone: '9000000000',
        userCode: `l${seq}${first.toLowerCase()}`.slice(0, 12),
        joiningDate: dbDate('2024-01-01'),
        leavePolicyId: policy.id,
        ...extra,
      },
    });
  const rep = await emp('Rep', { userId: mp.u.id, reportingManagerId: lead.u.id });
  const other = await emp('Other', { reportingManagerId: lead.u.id });
  await prisma.shift.create({ data: { companyId: company.id, name: 'General', startTime: '09:00', endTime: '18:00', isDefault: true } });

  const api = async (mail: string) => {
    const b = await loginAs(mail);
    return {
      get: (url: string) => b.agent.get(`/api/v1${url}`),
      post: (url: string, data?: object) => {
        const r = b.agent.post(`/api/v1${url}`).set('Origin', O);
        return data === undefined ? r : r.send(data);
      },
    };
  };
  return { company, admin, policy, types, rep, other, A: await api(email), M: await api(mp.email), L: await api(lead.email) };
}

const casualOf = (row: LeaveBalanceRow) => row.items.find((i) => i.leaveType.name === 'Casual')!;

describe('leave year and grants', () => {
  it('computes the leave year and pro-rated / accrued grants', () => {
    expect(cycleFor('2026-12-03', 1)).toEqual({ start: '2026-01-01', end: '2026-12-31' });
    expect(cycleFor('2026-03-15', 4)).toEqual({ start: '2025-04-01', end: '2026-03-31' });
    expect(cycleFor('2026-04-01', 4)).toEqual({ start: '2026-04-01', end: '2027-03-31' });
    const c = { start: '2026-01-01', end: '2026-12-31' };
    expect(grantedDays('regular', 12, c, '2020-01-01', '2026-06-10')).toBe(12);
    expect(grantedDays('regular', 12, c, '2026-07-15', '2026-08-01')).toBe(6); // Jul–Dec
    expect(grantedDays('auto_earned', 12, c, '2020-01-01', '2026-03-10')).toBe(3); // Jan, Feb, Mar
    expect(grantedDays('auto_earned', 15, c, '2020-01-01', '2026-01-20')).toBe(1); // 1.25 → 1
    expect(grantedDays('comp_off', 12, c, null, '2026-06-01')).toBe(0);
  });
});

describe('leave requests', () => {
  it('apply → balance held → approve → cancel before it starts', async () => {
    const { M, A, rep, types } = await setup();
    const sat = nextWeekday(addDays(today(), 7), 6);
    const mon = addDays(sat, 2);
    // Saturday is a working day by default; Sunday is not, so Sat–Mon charges 2 days.
    const preview = await M.get(`/leaves/preview?fromDate=${sat}&toDate=${mon}`);
    expect(preview.body).toEqual({ days: 2 });

    const created = await M.post('/leaves/requests', { leaveTypeId: types.casual.id, fromDate: sat, toDate: mon, reason: 'Family function' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ days: 2, status: 'pending', pendingWith: 'Lead One', canCancel: true, canDecide: false, employee: { id: rep.id } });

    // Joined in 2024: last year's 12 unused days carry forward up to the limit of 5, so 17.
    let opts = await M.get('/leaves/options');
    expect(opts.body.types.find((t: { leaveType: { name: string } }) => t.leaveType.name === 'Casual')).toMatchObject({ balance: 17, available: 15 });
    expect((await M.post('/leaves/requests', { leaveTypeId: types.casual.id, fromDate: mon, toDate: mon, reason: 'Overlap' })).status).toBe(409);
    expect((await M.post('/leaves/requests', { leaveTypeId: types.casual.id, fromDate: addDays(mon, 7), toDate: addDays(mon, 40), reason: 'Too long' })).status).toBe(400); // > balance
    expect((await M.post('/leaves/requests', { leaveTypeId: types.earned.id, fromDate: addDays(mon, 7), toDate: addDays(mon, 7), session: 'first_half', reason: 'Half' })).status).toBe(400); // no half days
    expect((await M.post('/leaves/requests', { leaveTypeId: types.casual.id, fromDate: addDays(mon, 7), toDate: addDays(mon, 8), session: 'first_half', reason: 'Half' })).status).toBe(400); // half over 2 days
    expect((await M.post(`/leaves/requests/${created.body.id}/decision`, { decision: 'approve' })).status).toBe(403);

    const ok = await A.post(`/leaves/requests/${created.body.id}/decision`, { decision: 'approve' });
    expect(ok.body).toMatchObject({ status: 'approved', decidedBy: 'Test User' });
    const muster = await A.get(`/attendance/muster?from=${sat}&to=${mon}&search=Rep`);
    expect((muster.body.data[0] as MusterRow).days.map((d) => d.status)).toEqual(['-', '-', '-']); // future days are not marked yet
    const bal = await A.get('/leaves/balances?search=Rep');
    expect(casualOf(bal.body.data[0])).toMatchObject({ granted: 12, carriedForward: 5, consumed: 2, pending: 0, balance: 15 });

    const cancelled = await M.post(`/leaves/requests/${created.body.id}/cancel`);
    expect(cancelled.body.status).toBe('cancelled');
    opts = await M.get('/leaves/options');
    expect(opts.body.types.find((t: { leaveType: { name: string } }) => t.leaveType.name === 'Casual')).toMatchObject({ balance: 17, available: 17 });
  });

  it('the muster shows past approved leave as L around a weekly off', async () => {
    const { A, rep, company, types, admin } = await setup();
    const sat = nextWeekday(addDays(today(), -13), 6); // a Saturday 7–13 days ago
    const mon = addDays(sat, 2);
    await prisma.leaveRequest.create({
      data: { companyId: company.id, employeeId: rep.id, leaveTypeId: types.casual.id, fromDate: dbDate(sat), toDate: dbDate(mon), days: 2, reason: 'Past', status: 'approved', decidedById: admin.id },
    });
    const m = await A.get(`/attendance/muster?from=${sat}&to=${addDays(mon, 1)}&search=Rep`);
    expect((m.body.data[0] as MusterRow).days.map((d) => d.status)).toEqual(['L', 'WO', 'L', 'A']);
  });

  it('reject needs remarks; holidays are not charged; a half day shows HD', async () => {
    const { M, A, company, types } = await setup();
    const tue = nextWeekday(addDays(today(), 7), 2);
    const h = await prisma.holiday.create({ data: { companyId: company.id, name: 'Founders Day', date: dbDate(tue) } });
    const plan = await prisma.holidayPlan.create({ data: { companyId: company.id, name: 'Plan', holidays: { create: { holidayId: h.id } } } });
    await prisma.employee.updateMany({ where: { companyId: company.id }, data: { holidayPlanId: plan.id } });
    const r = await M.post('/leaves/requests', { leaveTypeId: types.casual.id, fromDate: addDays(tue, -1), toDate: addDays(tue, 1), reason: 'Trip' });
    expect(r.body.days).toBe(2); // Mon + Wed
    expect((await A.post(`/leaves/requests/${r.body.id}/decision`, { decision: 'reject' })).status).toBe(400);
    const rej = await A.post(`/leaves/requests/${r.body.id}/decision`, { decision: 'reject', remarks: 'Busy week' });
    expect(rej.body).toMatchObject({ status: 'rejected', remarks: 'Busy week' });
    expect((await M.post(`/leaves/requests/${r.body.id}/cancel`)).status).toBe(409);

    const thu = addDays(tue, 2);
    const half = await M.post('/leaves/requests', { leaveTypeId: types.casual.id, fromDate: thu, toDate: thu, session: 'second_half', reason: 'Appointment' });
    expect(half.body.days).toBe(0.5);
    await A.post(`/leaves/requests/${half.body.id}/decision`, { decision: 'approve' });
    const m = await A.get(`/attendance/muster?from=${thu}&to=${thu}&search=Rep`);
    expect(m.body.data[0].days[0].status).toBe('-'); // future days stay "-" in the muster
    // ...but the day is charged and today/past leave shows up: approve a past half day.
    const past = addDays(today(), -1);
    if (weekday(past) !== 0) {
      const p = await A.post('/leaves/requests', { employeeId: (await M.get('/leaves/options')).body.employee.id, leaveTypeId: types.casual.id, fromDate: past, toDate: past, session: 'first_half', reason: 'Doctor' });
      await A.post(`/leaves/requests/${p.body.id}/decision`, { decision: 'approve' });
      expect((await A.get(`/attendance/muster?from=${past}&to=${past}&search=Rep`)).body.data[0].days[0].status).toBe('HD');
    }
  });

  it('manager then admin: the lead approves step 1, an admin step 2; scope limits the lead', async () => {
    const { A, L, other, types } = await setup('manager_then_admin');
    const day = nextWeekday(addDays(today(), 7), 3);
    const r = await A.post('/leaves/requests', { employeeId: other.id, leaveTypeId: types.casual.id, fromDate: day, toDate: day, reason: 'Applied by admin' });
    expect(r.body).toMatchObject({ status: 'pending', pendingWith: 'Lead One' });
    const lead = await L.get('/leaves/requests');
    expect(lead.body.data.map((x: { id: string; canDecide: boolean }) => [x.id, x.canDecide])).toEqual([[r.body.id, true]]);
    const step1 = await L.post(`/leaves/requests/${r.body.id}/decision`, { decision: 'approve' });
    expect(step1.body).toMatchObject({ status: 'pending', pendingWith: 'Any admin', canDecide: false });
    expect((await L.post(`/leaves/requests/${r.body.id}/decision`, { decision: 'approve' })).status).toBe(403);
    const step2 = await A.post(`/leaves/requests/${r.body.id}/decision`, { decision: 'approve' });
    expect(step2.body.status).toBe('approved');
  });

  it('admin-only flow: the reporting manager cannot decide', async () => {
    const { A, L, other, types } = await setup('admin');
    const day = nextWeekday(addDays(today(), 7), 4);
    const r = await A.post('/leaves/requests', { employeeId: other.id, leaveTypeId: types.casual.id, fromDate: day, toDate: day, reason: 'x y z' });
    expect(r.body.pendingWith).toBe('Any admin');
    expect((await L.post(`/leaves/requests/${r.body.id}/decision`, { decision: 'approve' })).status).toBe(403);
  });
});

describe('balances', () => {
  it('carry-forward, expiry, adjustments and transactions', async () => {
    const { A, M, rep, types, company, admin } = await setup();
    const cycle = cycleFor(today(), +today().slice(5, 7));
    const prevDay = addDays(cycle.start, -20);
    // Last year: 12 granted, 4 taken → 8 left; 5 carry forward, 3 expire.
    await prisma.leaveRequest.create({
      data: { companyId: company.id, employeeId: rep.id, leaveTypeId: types.casual.id, fromDate: dbDate(prevDay), toDate: dbDate(addDays(prevDay, 3)), days: 4, reason: 'Last year', status: 'approved', decidedById: admin.id },
    });
    let row = (await A.get('/leaves/balances?search=Rep')).body.data[0] as LeaveBalanceRow;
    expect(casualOf(row)).toMatchObject({ granted: 12, carriedForward: 5, expired: 3, entitlement: 17, balance: 17 });

    expect((await A.post('/leaves/balances/adjust', { employeeId: rep.id, leaveTypeId: types.casual.id, days: -100, reason: 'Too much' })).status).toBe(400);
    expect((await M.post('/leaves/balances/adjust', { employeeId: rep.id, leaveTypeId: types.casual.id, days: 1, reason: 'Self' })).status).toBe(403);
    const adj = await A.post('/leaves/balances/adjust', { employeeId: rep.id, leaveTypeId: types.casual.id, days: 1.5, reason: 'Award' });
    expect(adj.status).toBe(200);
    row = (await A.get('/leaves/balances?search=Rep')).body.data[0];
    expect(casualOf(row)).toMatchObject({ adjusted: 1.5, entitlement: 18.5, balance: 18.5 });

    const tx = await A.get(`/leaves/balances/${rep.id}/transactions?leaveTypeId=${types.casual.id}`);
    expect(tx.body.map((t: { kind: string; days: number }) => [t.kind, t.days])).toEqual([
      ['expired', -3],
      ['carried_forward', 5],
      ['granted', 12],
      ['adjusted', 1.5],
    ]);

    const csv = await A.get('/leaves/balances/export.csv');
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Rep Test');
    expect((await M.get('/leaves/balances/export.csv')).status).toBe(403);
    // A Marketing Person sees only their own balance.
    expect((await M.get('/leaves/balances')).body.data.map((r: LeaveBalanceRow) => r.employee.id)).toEqual([rep.id]);
    expect((await M.get('/leaves/employees')).body.map((e: { id: string; self: boolean }) => [e.id, e.self])).toEqual([[rep.id, true]]);
  });
});

describe('comp off', () => {
  it('credits a worked weekly off after approval', async () => {
    const { M, A, L, rep, company, types } = await setup();
    let sunday = addDays(today(), -1);
    while (weekday(sunday) !== 0) sunday = addDays(sunday, -1);
    const monday = addDays(sunday, 1);
    expect((await M.post('/leaves/comp-off', { workedDate: sunday, reason: 'Stock audit' })).status).toBe(400); // no punch yet
    await prisma.punchEvent.create({ data: { companyId: company.id, employeeId: rep.id, type: 'IN', occurredAt: zonedTimeToUtc(sunday, '10:00', TZ), source: 'mobile' } });
    if (monday < today()) {
      await prisma.punchEvent.create({ data: { companyId: company.id, employeeId: rep.id, type: 'IN', occurredAt: zonedTimeToUtc(monday, '10:00', TZ), source: 'mobile' } });
      expect((await M.post('/leaves/comp-off', { workedDate: monday, reason: 'Normal day' })).status).toBe(400); // working day
    }
    const r = await M.post('/leaves/comp-off', { workedDate: sunday, reason: 'Stock audit' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ days: 1, status: 'pending', leaveType: { name: 'Comp Off' }, pendingWith: 'Lead One' });
    expect((await M.post('/leaves/comp-off', { workedDate: sunday, reason: 'Again' })).status).toBe(409);
    expect((await L.post(`/leaves/comp-off/${r.body.id}/decision`, { decision: 'approve' })).body.status).toBe('approved');
    const row = (await A.get('/leaves/balances?search=Rep')).body.data[0] as LeaveBalanceRow;
    expect(row.items.find((i) => i.leaveType.name === 'Comp Off')).toMatchObject({ credited: 1, balance: 1 });
    const tx = await A.get(`/leaves/balances/${rep.id}/transactions?leaveTypeId=${types.comp.id}`);
    expect(tx.body).toEqual([expect.objectContaining({ kind: 'credited', days: 1, by: 'Lead One' })]);
  });
});

describe('overview', () => {
  it('counts approved days by type and month and lists who is on leave today', async () => {
    const { A, rep, company, types, admin } = await setup();
    const t = today();
    await prisma.leaveRequest.create({ data: { companyId: company.id, employeeId: rep.id, leaveTypeId: types.casual.id, fromDate: dbDate(t), toDate: dbDate(t), days: 1, reason: 'Today', status: 'approved', decidedById: admin.id } });
    await prisma.leaveRequest.create({ data: { companyId: company.id, employeeId: rep.id, leaveTypeId: types.earned.id, fromDate: dbDate(addDays(t, 1)), toDate: dbDate(addDays(t, 1)), days: 1, reason: 'Pending', status: 'pending' } });
    const o = await A.get(`/leaves/overview?month=${t.slice(0, 7)}&year=${t.slice(0, 4)}`);
    expect(o.status).toBe(200);
    expect(o.body.byType).toEqual([{ leaveType: { id: types.casual.id, name: 'Casual' }, days: 1 }]);
    expect(o.body.byMonth).toHaveLength(12);
    expect(o.body.byMonth.find((m: { month: string }) => m.month === t.slice(0, 7)).days).toBe(1);
    expect(o.body).toMatchObject({ pendingRequests: 1, pendingCompOff: 0 });
    expect(o.body.onLeaveToday).toEqual([expect.objectContaining({ employee: expect.objectContaining({ id: rep.id }), leaveType: 'Casual' })]);
  });
});
