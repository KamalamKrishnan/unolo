import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, monthPeriod, progressPct, quarterPeriod, ROLE_LABELS, targetInputSchema, targetStatus, type TargetDetailDTO, type TargetDTO } from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { addDays, localDateKey, zonedTimeToUtc } from '../src/utils/dates.js';
import { createUser, loginAs, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const O = 'http://localhost:5173';
const TZ = 'Asia/Kolkata';
const today = () => localDateKey(new Date(), TZ);

async function setup() {
  const { company, user: admin, email } = await createUser({ role: 'ADMIN' });
  await prisma.company.update({ where: { id: company.id }, data: { timezone: TZ } });
  const hash = await hashPassword(PASSWORD);
  const mpRole = await prisma.role.create({
    data: { companyId: company.id, key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON },
  });
  const mpEmail = `t${Date.now()}@example.com`;
  const mpUser = await prisma.user.create({ data: { companyId: company.id, roleId: mpRole.id, email: mpEmail, emailNormalized: mpEmail, name: 'Rep', passwordHash: hash } });
  const north = await prisma.team.create({ data: { companyId: company.id, name: 'North' } });
  const south = await prisma.team.create({ data: { companyId: company.id, name: 'South' } });
  let n = 0;
  const emp = (first: string, extra: object) =>
    prisma.employee.create({
      data: { companyId: company.id, firstName: first, lastName: 'Test', email: `${first}${++n}@example.com`, emailNormalized: `${first}${n}@example.com`, countryCode: '+91', phone: '9000000000', userCode: `tg${n}${Date.now() % 1e5}`, ...extra },
    });
  const rep = await emp('Rep', { userId: mpUser.id, teamId: north.id, internalId: 'EMP1' });
  const mate = await emp('Mate', { teamId: north.id, internalId: 'EMP2' });
  const other = await emp('Other', { teamId: south.id, internalId: 'EMP3' });
  const client = await prisma.client.create({ data: { companyId: company.id, name: 'Acme' } });
  let seq = 0;
  const order = async (employeeId: string, total: string, at: Date, status = 'approved', paid?: string) =>
    prisma.order.create({
      data: {
        companyId: company.id, invoiceSeq: ++seq, invoiceNumber: `INV-${seq}`, employeeId, clientId: client.id, orderedAt: at, skuCount: 1, quantity: 1, subtotal: total, discount: '0', tax: '0', total, status,
        ...(paid ? { payments: { create: [{ amount: paid, paidAt: at }] } } : {}),
      },
    });
  const api = async (mail: string) => {
    const b = await loginAs(mail);
    return {
      get: (url: string) => b.agent.get(`/api/v1${url}`),
      post: (url: string, data: object) => b.agent.post(`/api/v1${url}`).set('Origin', O).send(data),
      put: (url: string, data: object) => b.agent.put(`/api/v1${url}`).set('Origin', O).send(data),
    };
  };
  return { company, admin, north, south, rep, mate, other, order, A: await api(email), M: await api(mpEmail) };
}

const thisMonth = () => monthPeriod(today());
const noon = (key: string) => zonedTimeToUtc(key, '12:00', TZ);

describe('target rules', () => {
  it('periods, progress and status', () => {
    expect(monthPeriod('2026-02-10')).toEqual({ startDate: '2026-02-01', endDate: '2026-02-28' });
    expect(quarterPeriod('2026-11-05')).toEqual({ startDate: '2026-10-01', endDate: '2026-12-31' });
    expect(progressPct('order_value', '2500.00', '10000.00')).toBe(25);
    expect(progressPct('tasks_completed', '3', '7')).toBe(42.8);
    expect(targetStatus('order_count', '5', '5', '2026-12-01', '2026-12-31', '2026-12-07')).toBe('achieved');
    expect(targetStatus('order_count', '1', '5', '2026-12-01', '2026-12-31', '2026-11-30')).toBe('upcoming');
    expect(targetStatus('order_count', '1', '5', '2026-11-01', '2026-11-30', '2026-12-07')).toBe('missed');
    expect(targetStatus('order_count', '1', '5', '2026-12-01', '2026-12-31', '2026-12-07')).toBe('in_progress');
  });

  it('validates input', () => {
    const base = { name: 'Dec', metric: 'order_value', assigneeType: 'employee', employeeId: '00000000-0000-4000-8000-000000000000', periodType: 'month', startDate: '2026-12-01', endDate: '2026-12-31', targetValue: '1000' };
    expect(targetInputSchema.parse(base).targetValue).toBe('1000.00');
    const issue = (patch: object) => targetInputSchema.safeParse({ ...base, ...patch }).error?.issues[0]?.message;
    expect(issue({ startDate: '2026-12-02' })).toMatch(/whole calendar month/);
    expect(issue({ metric: 'tasks_completed', targetValue: '2.5' })).toMatch(/whole number/);
    expect(issue({ targetValue: '0' })).toMatch(/above 0/);
    expect(issue({ assigneeType: 'team' })).toBe('Choose a team');
    expect(issue({ periodType: 'custom', startDate: '2026-01-01', endDate: '2027-02-01' })).toMatch(/at most 366/);
  });
});

describe('targets API', () => {
  it('creates employee and team targets and computes achievement from live data', async () => {
    const s = await setup();
    const p = thisMonth();
    const t = today();
    await s.order(s.rep.id, '1500.00', noon(t), 'approved', '500.00');
    await s.order(s.rep.id, '700.00', noon(t), 'pending');
    await s.order(s.rep.id, '9999.00', noon(t), 'rejected');
    await s.order(s.mate.id, '300.00', noon(t), 'approved', '300.00');
    await s.order(s.rep.id, '5000.00', noon(addDays(p.startDate, -1))); // last month
    await prisma.task.create({ data: { companyId: s.company.id, assigneeType: 'employee', employeeId: s.rep.id, scheduledStart: noon(t), scheduledEnd: noon(t), address: 'X', status: 'completed', completedAt: noon(t) } });

    const mk = (body: object) => s.A.post('/targets', { name: 'Dec target', periodType: 'month', ...p, ...body });
    const value = await mk({ metric: 'order_value', assigneeType: 'employee', employeeId: s.rep.id, targetValue: '2200' });
    expect(value.status).toBe(201);
    expect(value.body).toMatchObject({ achieved: '2200.00', targetValue: '2200.00', progressPct: 100, status: 'achieved' });
    const count = await mk({ metric: 'order_count', assigneeType: 'employee', employeeId: s.rep.id, targetValue: 4 });
    expect(count.body).toMatchObject({ achieved: '2', progressPct: 50 });
    const team = await mk({ metric: 'collections', assigneeType: 'team', teamId: s.north.id, targetValue: '1600' });
    expect(team.body).toMatchObject({ achieved: '800.00', progressPct: 50 });
    const detail = (await s.A.get(`/targets/${team.body.id}`)).body as TargetDetailDTO;
    expect(detail.contributions.map((c) => [c.employee.code, c.achieved])).toEqual([
      ['EMP1', '500.00'],
      ['EMP2', '300.00'],
    ]);
    const tasks = await mk({ metric: 'tasks_completed', assigneeType: 'employee', employeeId: s.rep.id, targetValue: 2 });
    expect(tasks.body.achieved).toBe('1');

    const list = await s.A.get('/targets?status=achieved');
    expect(list.body.data.map((d: TargetDTO) => d.id)).toEqual([value.body.id]);
    const overview = await s.A.get('/targets/overview');
    expect(overview.body.counts.total).toBe(4);
    expect(overview.body.counts.achieved).toBe(1);
  });

  it('respects scope: own-scope users see only their targets and their team’s, and cannot write', async () => {
    const s = await setup();
    const p = thisMonth();
    const mk = (body: object) => s.A.post('/targets', { name: 'Goal', metric: 'order_count', periodType: 'month', ...p, targetValue: 5, ...body });
    const mine = (await mk({ assigneeType: 'employee', employeeId: s.rep.id })).body;
    const mateT = (await mk({ assigneeType: 'employee', employeeId: s.mate.id })).body;
    const team = (await mk({ assigneeType: 'team', teamId: s.north.id })).body;
    const southT = (await mk({ assigneeType: 'team', teamId: s.south.id })).body;

    const seen = (await s.M.get('/targets')).body.data.map((d: TargetDTO) => d.id).sort();
    expect(seen).toEqual([mine.id, team.id].sort());
    expect((await s.M.get(`/targets/${mateT.id}`)).status).toBe(404);
    expect((await s.M.get(`/targets/${southT.id}`)).status).toBe(404);
    expect((await s.M.get(`/targets/${mine.id}`)).body.canEdit).toBe(false);
    expect((await s.M.post('/targets', { name: 'x', metric: 'order_count', assigneeType: 'employee', employeeId: s.rep.id, periodType: 'month', ...p, targetValue: 1 })).status).toBe(403);
    expect((await s.M.post('/targets/delete', { ids: [mine.id] })).status).toBe(403);
  });

  it('edits and deletes; refuses assignees from another company', async () => {
    const s = await setup();
    const p = thisMonth();
    const t = (await s.A.post('/targets', { name: 'Goal', metric: 'order_count', assigneeType: 'employee', employeeId: s.rep.id, periodType: 'month', ...p, targetValue: 5 })).body;
    const q = quarterPeriod(today());
    const edited = await s.A.put(`/targets/${t.id}`, { name: 'Quarter goal', metric: 'order_count', assigneeType: 'team', teamId: s.south.id, periodType: 'quarter', ...q, targetValue: 9 });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ name: 'Quarter goal', team: { id: s.south.id }, employee: null, startDate: q.startDate });

    const outsider = await createUser({ role: 'ADMIN' });
    const team = await prisma.team.create({ data: { companyId: outsider.company.id, name: 'Elsewhere' } });
    expect((await s.A.put(`/targets/${t.id}`, { name: 'x', metric: 'order_count', assigneeType: 'team', teamId: team.id, periodType: 'quarter', ...q, targetValue: 1 })).status).toBe(400);

    expect((await s.A.post('/targets/delete', { ids: [t.id] })).body).toEqual({ deleted: 1, skipped: 0 });
    expect((await s.A.get(`/targets/${t.id}`)).status).toBe(404);
  });

  it('the Targets report lists targets overlapping the period', async () => {
    const s = await setup();
    const p = thisMonth();
    await s.A.post('/targets', { name: 'Goal', metric: 'order_count', assigneeType: 'employee', employeeId: s.rep.id, periodType: 'month', ...p, targetValue: 5 });
    const res = await s.A.get(`/reports/download?report=targets&from=${p.startDate}&to=${p.endDate}&format=csv`);
    expect(res.status).toBe(200);
    const lines = res.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Target Name,Metric,Assigned To,Assignee Type,Employee ID,Team,Period,Start Date,End Date,Target,Achieved,Progress %,Status,Pace');
    expect(lines[1]).toContain('Goal,Orders placed,Rep Test,Employee,EMP1,,');
  });
});
