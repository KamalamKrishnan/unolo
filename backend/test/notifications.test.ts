import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, MODULES, ROLE_LABELS, type NotificationDTO, type NotificationListDTO } from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { addDays, dbDate, localDateKey, weekday } from '../src/utils/dates.js';
import { cleanUpNotifications, deliver } from '../src/services/notifications/notifications.service.js';
import { expenseDecided, expensePaid, expenseSubmitted, leaveDecided, orderDecided, orderPlaced, tasksAssigned } from '../src/services/notifications/events.js';
import { createUser, loginAs, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const O = 'http://localhost:5173';
const TZ = 'Asia/Kolkata';
const today = () => localDateKey(new Date(), TZ);
const nextWeekday = (from: string, wd: number) => {
  let d = from;
  while (weekday(d) !== wd) d = addDays(d, 1);
  return d;
};
let seq = 0;

/**
 * Admin (all scope), a team lead (own scope, approves leaves, no other modules) and a Marketing Person
 * reporting to the lead, with a leave policy and an employee record for the rep.
 */
async function setup(flow: 'manager' | 'manager_then_admin' | 'admin' = 'manager') {
  const { company, user: admin, email } = await createUser({ role: 'ADMIN' });
  await prisma.company.update({ where: { id: company.id }, data: { timezone: TZ } });
  const hash = await hashPassword(PASSWORD);
  const mkUser = async (roleId: string, name: string) => {
    const e = `n${++seq}${Date.now()}@example.com`;
    const u = await prisma.user.create({ data: { companyId: company.id, roleId, email: e, emailNormalized: e, name, passwordHash: hash } });
    return { u, email: e };
  };
  const mpRole = await prisma.role.create({
    data: { companyId: company.id, key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON },
  });
  const leadRole = await prisma.role.create({ data: { companyId: company.id, name: 'Team Lead', permissions: ['leaves:view', 'leaves:approve', 'attendance:view'], scope: 'own' } });
  const mp = await mkUser(mpRole.id, 'Rep One');
  const lead = await mkUser(leadRole.id, 'Lead One');
  const casual = await prisma.leaveType.create({ data: { companyId: company.id, name: 'Casual', category: 'regular' } });
  const policy = await prisma.leavePolicy.create({
    data: { companyId: company.id, name: 'Standard', cycleStartMonth: +today().slice(5, 7), approvalFlow: flow, rules: { create: [{ leaveTypeId: casual.id, daysPerYear: 12, carryForwardMax: 0, allowHalfDay: true }] } },
  });
  const rep = await prisma.employee.create({
    data: {
      companyId: company.id,
      firstName: 'Rep',
      lastName: 'Test',
      internalId: `EMP${seq}`,
      email: `rep${seq}@example.com`,
      emailNormalized: `rep${seq}@example.com`,
      countryCode: '+91',
      phone: '9000000000',
      userCode: `n${seq}rep`,
      joiningDate: dbDate('2024-01-01'),
      leavePolicyId: policy.id,
      userId: mp.u.id,
      reportingManagerId: lead.u.id,
    },
  });
  await prisma.shift.create({ data: { companyId: company.id, name: 'General', startTime: '09:00', endTime: '18:00', isDefault: true } });
  const api = async (mail: string) => {
    const b = await loginAs(mail);
    return {
      get: (url: string) => b.agent.get(`/api/v1${url}`),
      post: (url: string, data?: object) => {
        const r = b.agent.post(`/api/v1${url}`).set('Origin', O);
        return data === undefined ? r : r.send(data);
      },
      put: (url: string, data: object) => b.agent.put(`/api/v1${url}`).set('Origin', O).send(data),
    };
  };
  return { company, admin, lead: lead.u, repUser: mp.u, rep, casual, A: await api(email), M: await api(mp.email), L: await api(lead.email) };
}

type Api = Awaited<ReturnType<typeof setup>>['A'];
const inbox = async (who: Api, query = '') => {
  const r = await who.get(`/notifications${query}`);
  expect(r.status).toBe(200);
  return r.body as NotificationListDTO;
};
const types = (l: NotificationListDTO) => l.data.map((n) => n.type);

async function applyLeave(s: Awaited<ReturnType<typeof setup>>) {
  const mon = nextWeekday(addDays(today(), 7), 1);
  const r = await s.M.post('/leaves/requests', { leaveTypeId: s.casual.id, fromDate: mon, toDate: mon, reason: 'Family function' });
  expect(r.status).toBe(201);
  return r.body.id as string;
}

describe('leave notifications', () => {
  it('a new request goes to the reporting manager; the decision goes back to the employee', async () => {
    const s = await setup();
    const id = await applyLeave(s);

    const lead = await inbox(s.L);
    expect(types(lead)).toEqual(['leave.submitted']);
    const n = lead.data[0]!;
    expect(n.category).toBe('leaves');
    expect(n.title).toBe('Leave request from Rep Test');
    expect(n.body).toContain('Casual');
    expect(n.link).toBe(`/leaves/requests?q=${s.rep.internalId}`);
    expect(n.actor).toBe('Rep One');
    expect(n.readAt).toBeNull();
    expect(lead.unread.total).toBe(1);
    // The admin isn't asked (the manager decides) and the rep isn't told about their own action.
    expect((await inbox(s.A)).data).toEqual([]);
    expect((await inbox(s.M)).data).toEqual([]);

    expect((await s.L.post(`/leaves/requests/${id}/decision`, { decision: 'approve' })).status).toBe(200);
    const rep = await inbox(s.M);
    expect(types(rep)).toEqual(['leave.approved']);
    expect(rep.data[0]!.body).toContain('Approved by Lead One');
    expect(rep.data[0]!.link).toBe(`/leaves/requests?status=approved&q=${s.rep.internalId}`);
  });

  it('two-step flow: the manager approval is forwarded to admins, then the employee hears the result', async () => {
    const s = await setup('manager_then_admin');
    const id = await applyLeave(s);
    await s.L.post(`/leaves/requests/${id}/decision`, { decision: 'approve' });
    expect(types(await inbox(s.A))).toEqual(['leave.forwarded']);
    expect((await inbox(s.M)).data).toEqual([]);
    await s.A.post(`/leaves/requests/${id}/decision`, { decision: 'reject', remarks: 'Busy week' });
    const rep = await inbox(s.M);
    expect(types(rep)).toEqual(['leave.rejected']);
    expect(rep.data[0]!.body).toContain('Remarks: Busy week');
  });

  it('admin-only flow and a manager who cannot approve: the request goes to all-scope approvers', async () => {
    const s = await setup('admin');
    await applyLeave(s);
    expect(types(await inbox(s.A))).toEqual(['leave.submitted']);
    expect((await inbox(s.L)).data).toEqual([]);
  });

  it('the same event is delivered once', async () => {
    const s = await setup();
    const id = await applyLeave(s);
    await s.L.post(`/leaves/requests/${id}/decision`, { decision: 'approve' });
    await leaveDecided('leave', id, s.lead.id);
    await leaveDecided('leave', id, s.lead.id);
    expect(await prisma.userNotification.count({ where: { userId: s.repUser.id } })).toBe(1);
  });
});

describe('attendance regularisation', () => {
  it('goes to all-scope approvers when the manager lacks the permission; the decision reaches the employee', async () => {
    const s = await setup();
    const date = addDays(today(), -1);
    const r = await s.M.post('/attendance/regularisations', { date, inTime: '09:00', outTime: '18:00', reason: 'Forgot to punch' });
    expect(r.status).toBe(201);
    const admin = await inbox(s.A);
    expect(types(admin)).toEqual(['regularisation.submitted']);
    expect(admin.data[0]!.category).toBe('attendance');
    expect(admin.data[0]!.link).toBe(`/attendance/regularisation?q=${s.rep.internalId}`);
    expect((await inbox(s.L)).data).toEqual([]);

    await s.A.post(`/attendance/regularisations/${r.body.id}/decision`, { decision: 'reject', rejectReason: 'No proof' });
    const rep = await inbox(s.M);
    expect(types(rep)).toEqual(['regularisation.rejected']);
    expect(rep.data[0]!.body).toContain('Reason: No proof');
  });
});

describe('expenses, orders and tasks', () => {
  it('expense claim: waiting approver, manager forward, decision and payment', async () => {
    const s = await setup();
    const category = await prisma.expenseCategory.create({ data: { companyId: s.company.id, name: 'Travel' } });
    const claim = await prisma.expenseClaim.create({
      data: { companyId: s.company.id, employeeId: s.rep.id, categoryId: category.id, expenseDate: dbDate(today()), description: 'Taxi', claimed: '250.00', pendingWithId: null },
    });
    await expenseSubmitted(claim.id, s.repUser.id);
    const admin = await inbox(s.A);
    expect(types(admin)).toEqual(['expense.submitted']);
    expect(admin.data[0]!.link).toBe(`/expenses/requests?open=${claim.id}`);
    expect(admin.data[0]!.body).toContain('250.00');

    await prisma.expenseClaim.update({ where: { id: claim.id }, data: { status: 'approved', approved: '200.00' } });
    await expenseDecided(claim.id, s.admin.id);
    await prisma.expenseClaim.update({ where: { id: claim.id }, data: { status: 'paid', paidOn: dbDate(today()), paidReference: 'UTR1' } });
    await expensePaid(claim.id, s.admin.id);
    const rep = await inbox(s.M);
    expect(types(rep)).toEqual(['expense.paid', 'expense.approved']);
    expect(rep.data[1]!.body).toContain('200.00');
    expect(rep.data[0]!.body).toContain('reference UTR1');
  });

  it('a claim waiting for a named approver goes only to them', async () => {
    const s = await setup();
    // The lead can't view expenses, so nothing is delivered to them (and nobody else is asked).
    const category = await prisma.expenseCategory.create({ data: { companyId: s.company.id, name: 'Food' } });
    const claim = await prisma.expenseClaim.create({
      data: { companyId: s.company.id, employeeId: s.rep.id, categoryId: category.id, expenseDate: dbDate(today()), description: 'Lunch', claimed: '90.00', pendingWithId: s.lead.id },
    });
    await expenseSubmitted(claim.id, s.repUser.id);
    expect(await prisma.userNotification.count()).toBe(0);
  });

  it('orders: placed goes to approvers, the decision to the employee', async () => {
    const s = await setup();
    const client = await prisma.client.create({ data: { companyId: s.company.id, name: 'Acme Stores' } });
    const order = await prisma.order.create({
      data: { companyId: s.company.id, invoiceSeq: 1, invoiceNumber: 'INV-1', employeeId: s.rep.id, clientId: client.id, orderedAt: new Date(), skuCount: 1, quantity: 2, subtotal: '100', discount: '0', tax: '0', total: '100' },
    });
    await orderPlaced(order.id, s.repUser.id);
    const admin = await inbox(s.A);
    expect(types(admin)).toEqual(['order.placed']);
    expect(admin.data[0]!.category).toBe('orders');
    expect(admin.data[0]!.link).toBe(`/orders/list?open=${order.id}`);
    await prisma.order.update({ where: { id: order.id }, data: { status: 'rejected', remarks: 'Out of stock' } });
    await orderDecided(order.id, s.admin.id);
    expect(types(await inbox(s.M))).toEqual(['order.rejected']);
  });

  it('tasks: the assigned employee hears about it once per assignment', async () => {
    const s = await setup();
    const start = new Date(Date.now() + 86_400_000);
    const task = await prisma.task.create({
      data: { companyId: s.company.id, assigneeType: 'employee', employeeId: s.rep.id, scheduledStart: start, scheduledEnd: new Date(start.getTime() + 3_600_000), address: 'MG Road' },
    });
    await tasksAssigned([task.id], s.admin.id);
    await tasksAssigned([task.id], s.admin.id);
    const rep = await inbox(s.M);
    expect(types(rep)).toEqual(['task.assigned']);
    expect(rep.data[0]!.link).toBe(`/tasks/management?open=${task.id}`);
    // Created by the employee themself: nobody to tell.
    const own = await prisma.task.create({ data: { companyId: s.company.id, assigneeType: 'employee', employeeId: s.rep.id, scheduledStart: start, scheduledEnd: start, address: 'Own' } });
    await tasksAssigned([own.id], s.repUser.id);
    expect((await inbox(s.M)).data).toHaveLength(1);
  });
});

describe('GPS and geofence notifications', () => {
  it('a location problem is reported once per employee-day and issue', async () => {
    const s = await setup();
    expect((await s.M.post('/tracking/device-status', { issues: ['gps_off', 'battery_optimisation'] })).status).toBe(200);
    expect((await s.M.post('/tracking/device-status', { issues: ['gps_off'] })).status).toBe(200);
    const admin = await inbox(s.A);
    expect(types(admin)).toEqual(['gps.gps_off']);
    expect(admin.data[0]!.link).toBe(`/dashboard/timeline?employeeId=${s.rep.id}&date=${today()}`);
    // The lead can't view the dashboard.
    expect((await inbox(s.L)).data).toEqual([]);
  });

  it('arrivals at and departures from notification geofences', async () => {
    const s = await setup();
    await prisma.geofence.create({ data: { companyId: s.company.id, name: 'Warehouse', purpose: 'notification', lat: 12.97, lng: 77.59, radius: 200 } });
    await prisma.geofence.create({ data: { companyId: s.company.id, name: 'Restricted', purpose: 'restriction', lat: 12.97, lng: 77.59, radius: 200 } });
    const t0 = Date.now() - 30 * 60_000;
    const at = (min: number) => new Date(t0 + min * 60_000).toISOString();
    await s.M.post('/tracking/locations', { pings: [{ recordedAt: at(0), lat: 12.99, lng: 77.59 }, { recordedAt: at(5), lat: 12.9701, lng: 77.5901 }] });
    await s.M.post('/tracking/locations', { pings: [{ recordedAt: at(10), lat: 12.9702, lng: 77.59 }, { recordedAt: at(15), lat: 13.01, lng: 77.59 }] });
    // A re-sent batch changes nothing.
    await s.M.post('/tracking/locations', { pings: [{ recordedAt: at(10), lat: 12.9702, lng: 77.59 }, { recordedAt: at(15), lat: 13.01, lng: 77.59 }] });
    const admin = await inbox(s.A);
    expect(types(admin)).toEqual(['geofence.exited', 'geofence.entered']);
    expect(admin.data[1]!.title).toBe('Rep Test entered Warehouse');
    expect(admin.data[0]!.title).toBe('Rep Test left Warehouse');
  });
});

describe('inbox', () => {
  const event = (i: number) => ({ category: 'leaves' as const, type: 'test', title: `N${i}`, body: 'b', link: '/leaves/requests', dedupeKey: `t:${i}` });

  it('pages newest first and marks read, unread and all read', async () => {
    const s = await setup();
    for (let i = 0; i < 25; i++) await deliver(s.company.id, [s.lead.id], event(i));
    const p1 = await inbox(s.L);
    expect(p1.data).toHaveLength(20);
    expect(p1.unread.total).toBe(25);
    expect(p1.unread.byCategory.leaves).toBe(25);
    expect(p1.categories).toEqual(['leaves', 'attendance']);
    const p2 = await inbox(s.L, `?before=${encodeURIComponent(p1.nextCursor!)}`);
    expect(p2.data).toHaveLength(5);
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.data, ...p2.data].map((n) => n.id)).size).toBe(25);

    const one = p1.data[0]!;
    const read = await s.L.post(`/notifications/${one.id}/read`, { read: true });
    expect(read.body.total).toBe(24);
    expect((await s.L.post(`/notifications/${one.id}/read`, { read: false })).body.total).toBe(25);
    expect((await inbox(s.L, '?unread=true&limit=50')).data).toHaveLength(25);
    const all = await s.L.post('/notifications/read-all', {});
    expect(all.body.updated).toBe(25);
    expect((await s.L.get('/notifications/unread-count')).body.total).toBe(0);
    expect((await inbox(s.L, '?unread=true')).data).toEqual([]);
    expect((await s.L.get('/notifications?before=nonsense')).status).toBe(400);
  });

  it('nobody can see or change another user’s notifications', async () => {
    const s = await setup();
    await deliver(s.company.id, [s.admin.id], event(1));
    const theirs = (await inbox(s.A)).data[0] as NotificationDTO;
    expect((await inbox(s.M)).data).toEqual([]);
    expect((await s.M.post(`/notifications/${theirs.id}/read`, { read: true })).status).toBe(404);
    await s.M.post('/notifications/read-all', {});
    expect((await prisma.userNotification.findUniqueOrThrow({ where: { id: theirs.id } })).readAt).toBeNull();
    // Another company's user can't either.
    const other = await createUser({ role: 'ADMIN' });
    const B = await loginAs(other.email);
    expect((await B.agent.post(`/api/v1/notifications/${theirs.id}/read`).set('Origin', O).send({ read: true })).status).toBe(404);
    expect((await B.get('/api/v1/notifications')).body.data).toEqual([]);
    expect((await B.get('/api/v1/notifications')).status).toBe(200);
  });

  it('only categories whose module the user can view are delivered and shown', async () => {
    const s = await setup();
    const delivered = await deliver(s.company.id, [s.lead.id, s.admin.id], { ...event(1), category: 'expense' });
    expect(delivered).toEqual([s.admin.id]);
    // Rows that exist but became invisible (permission removed) are hidden and not counted.
    await deliver(s.company.id, [s.lead.id], event(2));
    await prisma.role.update({ where: { id: (await prisma.user.findUniqueOrThrow({ where: { id: s.lead.id } })).roleId }, data: { permissions: ['attendance:view'] } });
    const L = await loginAs((await prisma.user.findUniqueOrThrow({ where: { id: s.lead.id } })).email);
    const r = await L.get('/api/v1/notifications');
    expect(r.body.data).toEqual([]);
    expect(r.body.unread.total).toBe(0);
    // A module that is off delivers nothing.
    await prisma.company.update({ where: { id: s.company.id }, data: { enabledModules: MODULES.filter((m) => m !== 'leaves') } });
    expect(await deliver(s.company.id, [s.admin.id], event(3))).toEqual([]);
    // Inactive users and the actor get nothing.
    await prisma.company.update({ where: { id: s.company.id }, data: { enabledModules: [...MODULES] } });
    await prisma.user.update({ where: { id: s.repUser.id }, data: { active: false } });
    expect(await deliver(s.company.id, [s.repUser.id, s.admin.id], { ...event(4), actorId: s.admin.id })).toEqual([]);
  });

  it('muted categories are not delivered', async () => {
    const s = await setup();
    expect((await s.M.get('/notifications/preferences')).body).toEqual({ muted: [], categories: ['leaves', 'attendance', 'expense', 'geofence', 'gps', 'orders', 'tasks'] });
    const put = await s.M.put('/notifications/preferences', { muted: ['leaves'] });
    expect(put.status).toBe(200);
    expect(put.body.muted).toEqual(['leaves']);
    expect((await s.M.put('/notifications/preferences', { muted: ['leaves', 'leaves'] })).status).toBe(400);
    expect((await s.M.put('/notifications/preferences', { muted: ['sms'] })).status).toBe(400);
    const id = await applyLeave(s);
    await s.L.post(`/leaves/requests/${id}/decision`, { decision: 'approve' });
    expect((await inbox(s.M)).data).toEqual([]);
  });

  it('old notifications are removed', async () => {
    const s = await setup();
    await deliver(s.company.id, [s.admin.id], event(1));
    await deliver(s.company.id, [s.admin.id], event(2));
    await prisma.userNotification.updateMany({ where: { title: 'N1' }, data: { createdAt: new Date(Date.now() - 91 * 86_400_000) } });
    expect(await cleanUpNotifications()).toBe(1);
    expect((await inbox(s.A)).data.map((n) => n.title)).toEqual(['N2']);
  });

  it('requires a session', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('./helpers.js');
    expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
  });
});
