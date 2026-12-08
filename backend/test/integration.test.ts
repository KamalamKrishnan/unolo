/**
 * Stage 6 (second pass and cross-module integration): shared file storage, leave attachments,
 * routes and PJP requests, attendance late rules, site attendance, card-view activity, CSV imports,
 * organization hierarchy and system announcements.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, ROLE_LABELS, type ImportResultDTO, type MusterRow, type OrgChartDTO, type PjpDecisionResult, type PjpDTO, type RouteDTO } from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { addDays, dbDate, localDateKey, zonedTimeToUtc } from '../src/utils/dates.js';
import { runShiftEndPunchOut } from '../src/services/attendance/punchRules.js';
import { cleanupDraftFiles } from '../src/services/files/files.service.js';
import request from 'supertest';
import { app, createUser, loginAs, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const TZ = 'Asia/Kolkata';
const today = () => localDateKey(new Date(), TZ);
const PNG = (extra = 4) => `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(extra)]).toString('base64')}`;
const PDF = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n%%EOF').toString('base64')}`;
const EXE = `data:image/png;base64,${Buffer.from('MZ\x90\x00 not an image').toString('base64')}`;
let seq = 0;

async function setup() {
  const { company, user: admin, email } = await createUser({ role: 'ADMIN' });
  await prisma.company.update({ where: { id: company.id }, data: { timezone: TZ } });
  const mpRole = await prisma.role.create({
    data: { companyId: company.id, key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON },
  });
  const user = async (name: string) => {
    const e = `${name.toLowerCase()}${++seq}${Date.now()}@example.com`;
    return { e, u: await prisma.user.create({ data: { companyId: company.id, roleId: mpRole.id, email: e, emailNormalized: e, name, passwordHash: await hashPassword(PASSWORD) } }) };
  };
  const team = await prisma.team.create({ data: { companyId: company.id, name: 'North' } });
  const emp = (first: string, extra: object = {}) =>
    prisma.employee.create({
      data: {
        companyId: company.id,
        firstName: first,
        lastName: 'Test',
        email: `${first.toLowerCase()}${++seq}@example.com`,
        emailNormalized: `${first.toLowerCase()}${seq}@example.com`,
        countryCode: '+91',
        phone: '9000000000',
        userCode: `i${seq}${first.toLowerCase()}`.slice(0, 12),
        joiningDate: dbDate('2025-01-01'),
        teamId: team.id,
        ...extra,
      },
    });
  const repLogin = await user('Rep');
  const otherLogin = await user('Other');
  const rep = await emp('Rep', { userId: repLogin.u.id, reportingManagerId: admin.id });
  const other = await emp('Other', { userId: otherLogin.u.id, reportingManagerId: admin.id });
  return { company, admin, team, rep, other, A: await loginAs(email), R: await loginAs(repLogin.e), O: await loginAs(otherLogin.e) };
}

describe('shared file storage', () => {
  it('checks type from the bytes, size and purpose permission, and keeps drafts private', async () => {
    const { A, R } = await setup();
    expect((await A.post('/api/v1/files', { purpose: 'product_image', name: 'x.png', dataUrl: EXE })).status).toBe(400);
    expect((await A.post('/api/v1/files', { purpose: 'product_image', name: 'doc.pdf', dataUrl: PDF })).status).toBe(400); // images only
    expect((await A.post('/api/v1/files', { purpose: 'product_image', name: 'big.png', dataUrl: PNG(1024 * 1024 + 1) })).status).toBe(400); // 1 MB limit
    // Marketing persons can't edit products, so can't upload product images.
    expect((await R.post('/api/v1/files', { purpose: 'product_image', name: 'a.png', dataUrl: PNG() })).status).toBe(403);

    const draft = await A.post('/api/v1/files', { purpose: 'product_image', name: '../../evil".png', dataUrl: PNG() });
    expect(draft.status).toBe(201);
    expect(draft.body).toMatchObject({ mime: 'image/png', name: '.._.._evil_.png', url: `/api/v1/files/${draft.body.id}` });
    // A draft is visible only to its uploader; anything else is a 404 (no existence leak).
    expect((await A.get(`/api/v1/files/${draft.body.id}`)).status).toBe(200);
    expect((await R.get(`/api/v1/files/${draft.body.id}`)).status).toBe(404);
    // Unauthenticated: never served.
    expect((await request(app).get(`/api/v1/files/${draft.body.id}`)).status).toBe(401);
  });

  it('cleans up drafts that were never attached after a day', async () => {
    const { A } = await setup();
    const old = (await A.post('/api/v1/files', { purpose: 'product_image', name: 'old.png', dataUrl: PNG() })).body as { id: string };
    const fresh = (await A.post('/api/v1/files', { purpose: 'product_image', name: 'new.png', dataUrl: PNG() })).body as { id: string };
    await prisma.storedFile.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
    expect(await cleanupDraftFiles()).toBe(1);
    expect(await prisma.storedFile.count({ where: { id: { in: [old.id, fresh.id] } } })).toBe(1);
  });

  it('attaches leave documents and serves them only to people who may see the leave', async () => {
    const { company, rep, R, O, A } = await setup();
    const type = await prisma.leaveType.create({ data: { companyId: company.id, name: 'Casual', category: 'regular' } });
    const policy = await prisma.leavePolicy.create({ data: { companyId: company.id, name: 'Default', cycleStartMonth: +today().slice(5, 7), rules: { create: { leaveTypeId: type.id, daysPerYear: 12, carryForwardMax: 0, allowHalfDay: true } } } });
    await prisma.employee.update({ where: { id: rep.id }, data: { leavePolicyId: policy.id } });
    const doc = await R.post('/api/v1/files', { purpose: 'leave_attachment', name: 'note.pdf', dataUrl: PDF });
    expect(doc.status).toBe(201);
    const from = addDays(today(), 3);
    const leave = await R.post('/api/v1/leaves/requests', { employeeId: rep.id, leaveTypeId: type.id, fromDate: from, toDate: from, session: 'full', reason: 'Clinic visit', attachmentIds: [doc.body.id] });
    expect(leave.status).toBe(201);
    expect(leave.body.attachments).toEqual([expect.objectContaining({ id: doc.body.id, name: 'note.pdf', mime: 'application/pdf' })]);
    expect((await A.get(`/api/v1/files/${doc.body.id}`)).status).toBe(200); // all-scope approver
    expect((await R.get(`/api/v1/files/${doc.body.id}`)).status).toBe(200); // the employee
    expect((await O.get(`/api/v1/files/${doc.body.id}`)).status).toBe(404); // a colleague outside their scope
    // A used draft can't be attached to a second record.
    const again = await R.post('/api/v1/leaves/requests', { employeeId: rep.id, leaveTypeId: type.id, fromDate: addDays(from, 1), toDate: addDays(from, 1), session: 'full', reason: 'Again', attachmentIds: [doc.body.id] });
    expect(again.status).toBe(400);
  });

  it('sets, keeps and removes a product image', async () => {
    const { A } = await setup();
    const img = (await A.post('/api/v1/files', { purpose: 'product_image', name: 'tea.png', dataUrl: PNG() })).body as { id: string };
    const created = await A.post('/api/v1/products', { name: 'Green Tea', code: 'SKU-1', listPrice: '120', imageFileId: img.id });
    expect(created.status).toBe(201);
    expect(created.body.imageUrl).toBe(`/api/v1/files/${img.id}`);
    const kept = await A.put(`/api/v1/products/${created.body.id}`, { name: 'Green Tea 250g', code: 'SKU-1', listPrice: '120' });
    expect(kept.body.imageUrl).toBe(`/api/v1/files/${img.id}`);
    const removed = await A.put(`/api/v1/products/${created.body.id}`, { name: 'Green Tea 250g', code: 'SKU-1', listPrice: '120', imageFileId: null });
    expect(removed.body.imageUrl).toBeNull();
    expect(await prisma.storedFile.count({ where: { id: img.id } })).toBe(0);
  });
});

describe('routes and PJP requests', () => {
  it('manages routes, plans an employee and creates visit tasks on approval', async () => {
    const { rep, A, R } = await setup();
    const c1 = (await A.post('/api/v1/clients', { name: 'Alpha Stores', contactName: 'Ann', address: '1 First St', lat: 18.5, lng: 73.8 })).body as { id: string };
    const c2 = (await A.post('/api/v1/clients', { name: 'Beta Mart', contactName: 'Ben' })).body as { id: string };
    expect((await A.post('/api/v1/routes', { name: 'East', clientIds: [] })).status).toBe(400);
    expect((await A.post('/api/v1/routes', { name: 'East', clientIds: [c1.id, c1.id] })).status).toBe(400);
    expect((await R.post('/api/v1/routes', { name: 'East', clientIds: [c1.id] })).status).toBe(403); // needs tasks:edit
    const route = await A.post('/api/v1/routes', { name: 'East', clientIds: [c2.id, c1.id] });
    expect(route.status).toBe(201);
    expect((route.body as RouteDTO).stops.map((s) => s.name)).toEqual(['Beta Mart', 'Alpha Stores']);
    expect((await A.post('/api/v1/routes', { name: 'east', clientIds: [c1.id] })).status).toBe(400); // name taken (any case)

    const t = today();
    const plan = await R.post('/api/v1/pjp-requests', { employeeId: rep.id, fromDate: t, toDate: addDays(t, 2), entries: [{ date: t, routeId: route.body.id }, { date: addDays(t, 2), routeId: route.body.id }] });
    expect(plan.status).toBe(201);
    expect(plan.body as PjpDTO).toMatchObject({ status: 'pending', canDecide: false, canCancel: true });
    // Overlapping plan for the same employee is refused; a plan can't start in the past.
    expect((await R.post('/api/v1/pjp-requests', { employeeId: rep.id, fromDate: addDays(t, 1), toDate: addDays(t, 1), entries: [{ date: addDays(t, 1), routeId: route.body.id }] })).status).toBe(409);
    expect((await R.post('/api/v1/pjp-requests', { employeeId: rep.id, fromDate: addDays(t, -1), toDate: t, entries: [{ date: t, routeId: route.body.id }] })).status).toBe(400);
    // A route in a pending plan can't be deleted.
    expect((await A.del(`/api/v1/routes/${route.body.id}`)).status).toBe(409);

    const decided = await A.post(`/api/v1/pjp-requests/${plan.body.id}/decision`, { decision: 'approve', remarks: 'OK' });
    expect(decided.status).toBe(200);
    const r = decided.body as PjpDecisionResult;
    expect(r.tasksCreated).toBe(4);
    expect(r.pjp).toMatchObject({ status: 'approved', taskCount: 4, decisionRemarks: 'OK' });
    const tasks = await prisma.task.findMany({ where: { pjpRequestId: plan.body.id }, orderBy: { scheduledStart: 'asc' } });
    expect(tasks.map((x) => x.clientId)).toEqual([c2.id, c1.id, c2.id, c1.id]);
    expect(tasks.every((x) => x.source === 'pjp' && x.employeeId === rep.id)).toBe(true);
    expect(tasks[1]).toMatchObject({ address: '1 First St', lat: 18.5, lng: 73.8 });
    expect((await A.post(`/api/v1/pjp-requests/${plan.body.id}/decision`, { decision: 'reject' })).status).toBe(409);
    expect((await A.del(`/api/v1/routes/${route.body.id}`)).status).toBe(204);
  });
});

describe('attendance late rules', () => {
  it('marks a late punch-in as a half day and closes punches after the shift end', async () => {
    const { company, team, rep, A } = await setup();
    const shift = await prisma.shift.create({ data: { companyId: company.id, name: 'General', startTime: '09:00', endTime: '18:00', graceMinutes: 15, isDefault: true } });
    await prisma.employeeWeeklyShift.createMany({ data: Array.from({ length: 7 }, (_, weekday) => ({ employeeId: rep.id, weekday, shiftId: shift.id })) });
    const d = addDays(today(), -2);
    const punch = (date: string, type: 'IN' | 'OUT', time: string) => prisma.punchEvent.create({ data: { companyId: company.id, employeeId: rep.id, type, occurredAt: zonedTimeToUtc(date, time, TZ), source: 'mobile' } });
    await punch(d, 'IN', '10:30');
    await punch(d, 'OUT', '18:30');
    const before = (await A.get(`/api/v1/attendance/muster?from=${d}&to=${d}&search=Rep`)).body.data as MusterRow[];
    expect(before[0]!.days[0]).toMatchObject({ status: 'P', lateMinutes: 75 });

    const saved = await A.put(`/api/v1/settings/attendance/${team.id}`, { punchInsideGeofence: false, blockEarlyPunchOut: false, autoPunchOutHours: null, requireLocation: false, halfDayIfLateByMinutes: 60, autoPunchOutAfterShiftMinutes: 30 });
    expect(saved.status).toBe(200);
    const after = (await A.get(`/api/v1/attendance/muster?from=${d}&to=${d}&search=Rep`)).body.data as MusterRow[];
    expect(after[0]!.days[0]!.status).toBe('HD');

    // Yesterday's punch-in left open: closed at 18:00 + 30 min.
    const y = addDays(today(), -1);
    await punch(y, 'IN', '09:00');
    expect(await runShiftEndPunchOut()).toBe(1);
    const out = await prisma.punchEvent.findFirst({ where: { employeeId: rep.id, type: 'OUT', source: 'auto' } });
    expect(out?.occurredAt.toISOString()).toBe(zonedTimeToUtc(y, '18:30', TZ).toISOString());
  });
});

describe('dashboard additions', () => {
  it('shows who was at which site, and today’s activity per employee', async () => {
    const { company, rep, A } = await setup();
    const client = (await A.post('/api/v1/clients', { name: 'Alpha Stores', contactName: 'Ann', lat: 18.5, lng: 73.8, radius: 100 })).body as { id: string };
    const t = today();
    await prisma.locationPing.createMany({
      data: [
        { companyId: company.id, employeeId: rep.id, recordedAt: zonedTimeToUtc(t, '00:10', TZ), lat: 18.5001, lng: 73.8001 },
        { companyId: company.id, employeeId: rep.id, recordedAt: zonedTimeToUtc(t, '00:40', TZ), lat: 18.5002, lng: 73.8 },
        { companyId: company.id, employeeId: rep.id, recordedAt: zonedTimeToUtc(t, '00:50', TZ), lat: 18.6, lng: 73.9 }, // elsewhere
      ],
    });
    const site = await A.get(`/api/v1/dashboard/site-attendance?date=${t}`);
    expect(site.status).toBe(200);
    expect(site.body).toMatchObject({ siteCount: 1, sitesVisited: 1, employeesSeen: 1 });
    expect(site.body.rows[0]).toMatchObject({ client: { id: client.id }, employee: { id: rep.id }, firstSeen: '00:10', lastSeen: '00:40', minutes: 30, samples: 2 });
    const csv = await A.get(`/api/v1/dashboard/site-attendance.csv?date=${t}`);
    expect(csv.text).toContain('Alpha Stores');

    await A.post('/api/v1/tasks', { date: t, startTime: '10:00', endTime: '11:00', employeeId: rep.id });
    const activity = await A.get('/api/v1/dashboard/activity');
    expect(activity.body.employees[rep.id]).toMatchObject({ tasks: { total: 1, completed: 0 } });
  });
});

describe('CSV imports', () => {
  it('checks every row first and saves nothing unless all rows are valid', async () => {
    const { A, R } = await setup();
    const header = 'SKU Name,SKU ID,List Price,Tax %\r\n';
    const bad = await A.post('/api/v1/imports/products', { csv: `${header}Tea,SKU-1,120,5\r\nCoffee,SKU-1,abc,\r\n`, dryRun: false });
    expect(bad.status).toBe(200);
    const r = bad.body as ImportResultDTO;
    expect(r).toMatchObject({ total: 2, valid: 1, created: 0 });
    expect(r.errors.map((e) => [e.row, e.column])).toEqual(expect.arrayContaining([[2, 'SKU ID'], [2, 'List Price']]));
    expect(await prisma.product.count()).toBe(0);

    const ok = await A.post('/api/v1/imports/products', { csv: `${header}Tea,SKU-1,120,5\r\n"Coffee, dark",SKU-2,99.5,\r\n`, dryRun: false });
    expect(ok.body).toMatchObject({ total: 2, valid: 2, created: 2, errors: [] });
    expect((await prisma.product.findFirst({ where: { code: 'SKU-2' } }))?.name).toBe('Coffee, dark');
    expect((await A.post('/api/v1/imports/products', { csv: 'Name\r\nTea\r\n' })).body.errors[0]).toMatchObject({ row: 0 }); // missing columns
    expect((await R.post('/api/v1/imports/products', { csv: header })).status).toBe(403);
    expect((await A.get('/api/v1/imports/clients/template')).text).toContain('Client Name');
  });

  it('imports employees with references looked up by name and email', async () => {
    const { admin, A } = await setup();
    const csv = `First Name,Last Name,Email,Country Code,Phone,Reporting Manager Email,Team\r\nAsha,Verma,asha@example.com,+91,9000000001,${admin.email},North\r\nRavi,Kumar,ravi@example.com,+91,9000000002,nobody@example.com,Nowhere\r\n`;
    const check = (await A.post('/api/v1/imports/employees', { csv, dryRun: true })).body as ImportResultDTO;
    expect(check).toMatchObject({ total: 2, valid: 1, created: 0 });
    expect(check.errors.map((e) => e.column).sort()).toEqual(['Reporting Manager Email', 'Team']);
    const fixed = csv.replace('nobody@example.com,Nowhere', `${admin.email},`);
    expect((await A.post('/api/v1/imports/employees', { csv: fixed, dryRun: false })).body).toMatchObject({ created: 2 });
    expect(await prisma.employee.count({ where: { emailNormalized: { in: ['asha@example.com', 'ravi@example.com'] }, userId: null } })).toBe(2);
  });
});

describe('organization hierarchy', () => {
  it('nests employees under their manager and admins under who they report to', async () => {
    const { admin, rep, A } = await setup();
    const chart = (await A.get('/api/v1/organization/hierarchy')).body as OrgChartDTO;
    expect(chart.nodes.find((n) => n.id === `u:${admin.id}`)).toMatchObject({ kind: 'admin', parentId: null });
    expect(chart.nodes.find((n) => n.id === `e:${rep.id}`)).toMatchObject({ kind: 'employee', parentId: `u:${admin.id}`, team: 'North' });
    // A user with an employee record appears once, as the employee.
    expect(chart.nodes.some((n) => n.id === `u:${rep.userId}`)).toBe(false);
  });
});

describe('system announcements', () => {
  it('shows live announcements until dismissed, and only admins manage them', async () => {
    const { A, R } = await setup();
    const now = Date.now();
    expect((await R.post('/api/v1/settings/announcements', { title: 'Hi', body: 'x', startsAt: new Date(now).toISOString() })).status).toBe(403);
    expect((await A.post('/api/v1/settings/announcements', { title: 'Bad', body: 'x', startsAt: new Date(now).toISOString(), endsAt: new Date(now - 1000).toISOString() })).status).toBe(400);
    const live = await A.post('/api/v1/settings/announcements', { title: 'Holiday', body: 'Office closed Friday.', startsAt: new Date(now - 60_000).toISOString() });
    await A.post('/api/v1/settings/announcements', { title: 'Later', body: 'Soon', startsAt: new Date(now + 86_400_000).toISOString() });
    await A.post('/api/v1/settings/announcements', { title: 'Off', body: 'Hidden', startsAt: new Date(now - 60_000).toISOString(), active: false });
    expect(((await R.get('/api/v1/announcements/live')).body as { title: string }[]).map((a) => a.title)).toEqual(['Holiday']);
    expect((await R.post(`/api/v1/announcements/${live.body.id}/dismiss`)).status).toBe(204);
    expect((await R.get('/api/v1/announcements/live')).body).toEqual([]);
    expect(((await A.get('/api/v1/announcements/live')).body as unknown[]).length).toBe(1);
    const list = (await A.get('/api/v1/settings/announcements')).body as { title: string; state: string; dismissedCount: number }[];
    expect(list.find((a) => a.title === 'Holiday')).toMatchObject({ state: 'live', dismissedCount: 1 });
    expect(list.find((a) => a.title === 'Later')?.state).toBe('scheduled');
  });
});
