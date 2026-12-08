import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_ROLE_SCOPE,
  ROLE_LABELS,
  validateTaskValues,
  type Paginated,
  type TaskDetailDTO,
  type TaskDTO,
  type TaskOverviewDTO,
  type TaskTemplateSections,
} from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { addDays, dbDate, localDateKey } from '../src/utils/dates.js';
import { createUser, loginAs, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const TZ = 'Asia/Kolkata';
const today = () => localDateKey(new Date(), TZ);

const SECTIONS: TaskTemplateSections = [
  {
    id: 'sec0000001',
    title: 'Visit',
    fields: [
      { id: 'fcond00001', label: 'Condition', type: 'dropdown', required: true, options: ['Good', 'Bad'] },
      { id: 'fqty000001', label: 'Quantity', type: 'number', required: false, options: [] },
      { id: 'fphoto0001', label: 'Photo', type: 'image', required: true, options: [] },
      { id: 'fitems0001', label: 'Items', type: 'checkbox', required: false, options: ['A', 'B'] },
      { id: 'fspot00001', label: 'Spot', type: 'location', required: false, options: [] },
      { id: 'fphone0001', label: 'Phone', type: 'contact', required: false, options: [] },
      { id: 'fdate00001', label: 'Follow-up', type: 'date', required: false, options: [] },
      { id: 'ftime00001', label: 'At', type: 'time', required: false, options: [] },
    ],
  },
];

async function setup() {
  const { company, email } = await createUser({ role: 'ADMIN' });
  await prisma.company.update({ where: { id: company.id }, data: { timezone: TZ } });
  const mpRole = await prisma.role.create({
    data: { companyId: company.id, key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON },
  });
  const mpEmail = `rep${Date.now()}@example.com`;
  const mpUser = await prisma.user.create({ data: { companyId: company.id, roleId: mpRole.id, email: mpEmail, emailNormalized: mpEmail, name: 'Rep', passwordHash: await hashPassword(PASSWORD) } });
  const north = await prisma.team.create({ data: { companyId: company.id, name: 'North' } });
  const south = await prisma.team.create({ data: { companyId: company.id, name: 'South' } });
  let n = 0;
  const emp = (first: string, extra: object = {}) =>
    prisma.employee.create({
      data: {
        companyId: company.id,
        firstName: first,
        lastName: 'Test',
        email: `${first.toLowerCase()}@example.com`,
        emailNormalized: `${first.toLowerCase()}@example.com`,
        countryCode: '+91',
        phone: '9000000000',
        userCode: `t${++n}${first.toLowerCase()}`.slice(0, 12),
        joiningDate: dbDate('2024-01-01'),
        ...extra,
      },
    });
  const rep = await emp('Rep', { userId: mpUser.id, teamId: north.id });
  const other = await emp('Other', { teamId: south.id });
  const visit = await prisma.taskTemplate.create({ data: { companyId: company.id, name: 'Visit', teamIds: [], sections: SECTIONS } });
  const southOnly = await prisma.taskTemplate.create({ data: { companyId: company.id, name: 'South Survey', teamIds: [south.id], sections: SECTIONS } });
  return { company, rep, other, north, south, visit, southOnly, adminAgent: await loginAs(email), mpAgent: await loginAs(mpEmail) };
}

type Agent = Awaited<ReturnType<typeof loginAs>>;
const PHOTO_ID = '11111111-1111-4111-8111-111111111111';
const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64')}`;
const newTask = (agent: Agent, body: object) => agent.post('/api/v1/tasks', { date: today(), startTime: '10:00', endTime: '11:00', ...body });

describe('task form values', () => {
  it('checks each field type, requires required fields and takes file ids for image fields', () => {
    const ok = validateTaskValues(SECTIONS, {
      fcond00001: 'Good',
      fqty000001: '12.5',
      fitems0001: ['A', 'A', 'B'],
      fspot00001: { lat: 12.9, lng: 77.6 },
      fphone0001: '+91 98765-43210',
      fdate00001: '2026-12-31',
      ftime00001: '09:30',
      fphoto0001: [PHOTO_ID, PHOTO_ID],
      unknown: 'dropped',
    });
    expect(ok.errors).toEqual({});
    expect(ok.values).toEqual({ fcond00001: 'Good', fqty000001: 12.5, fitems0001: ['A', 'B'], fspot00001: { lat: 12.9, lng: 77.6 }, fphone0001: '+919876543210', fdate00001: '2026-12-31', ftime00001: '09:30', fphoto0001: [PHOTO_ID] });

    const bad = validateTaskValues(SECTIONS, { fqty000001: 'many', fitems0001: ['C'], fspot00001: { lat: 120, lng: 0 }, fphone0001: '12', fdate00001: '31-12-2026', ftime00001: '25:00' });
    expect(Object.keys(bad.errors).sort()).toEqual(['fcond00001', 'fdate00001', 'fitems0001', 'fphone0001', 'fphoto0001', 'fqty000001', 'fspot00001', 'ftime00001']);
    expect(validateTaskValues(SECTIONS, { fphoto0001: ['not-a-uuid'] }).errors.fphoto0001).toBe('Attach at most 3 files');
    expect(bad.errors.fcond00001).toBe('Condition is required');
    expect(validateTaskValues(SECTIONS, { fcond00001: 'Maybe' }).errors.fcond00001).toBe('Choose one of the options');
  });
});

describe('creating and editing tasks', () => {
  it('validates the schedule, assignee, task type visibility and Internal Task ID', async () => {
    const { adminAgent, rep, other, south, visit, southOnly } = await setup();
    expect((await newTask(adminAgent, { employeeId: rep.id, endTime: '09:00' })).body.error.fields).toMatchObject({ endTime: expect.any(String) });
    expect((await newTask(adminAgent, {})).body.error.fields).toMatchObject({ employeeId: 'Choose an employee' });
    expect((await newTask(adminAgent, { employeeId: rep.id, lat: 12.9 })).body.error.fields).toMatchObject({ lng: expect.any(String) });
    // South-only form: refused for a North employee, fine for a South one and the South team.
    expect((await newTask(adminAgent, { employeeId: rep.id, templateId: southOnly.id })).body.error.fields).toMatchObject({ templateId: expect.any(String) });
    expect((await newTask(adminAgent, { employeeId: other.id, templateId: southOnly.id })).status).toBe(201);
    const team = await newTask(adminAgent, { assigneeType: 'team', teamId: south.id, templateId: southOnly.id, date: addDays(today(), 1) });
    expect(team.status).toBe(201);
    expect(team.body).toMatchObject({ assigneeType: 'team', employee: null, team: { id: south.id }, status: 'not_started' });

    const first = await newTask(adminAgent, { employeeId: rep.id, templateId: visit.id, internalId: 'EXT-1', address: 'Demo Site 1', lat: 12.97, lng: 77.59 });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ date: today(), startTime: '10:00', endTime: '11:00', internalId: 'EXT-1', source: 'panel', editable: true, sections: SECTIONS, createdBy: expect.any(String) });
    expect((await newTask(adminAgent, { employeeId: rep.id, internalId: 'EXT-1' })).body.error.fields).toMatchObject({ internalId: 'Already used by another task' });

    await prisma.taskTemplate.update({ where: { id: visit.id }, data: { active: false } });
    expect((await newTask(adminAgent, { employeeId: rep.id, templateId: visit.id })).body.error.fields).toMatchObject({ templateId: 'This task type is inactive' });
    // Editing keeps the now-inactive form that the task already uses.
    const edit = await adminAgent.put(`/api/v1/tasks/${first.body.id}`, { employeeId: rep.id, templateId: visit.id, date: addDays(today(), 1), startTime: '14:00', endTime: '15:30', internalId: 'EXT-1' });
    expect(edit.status).toBe(200);
    expect(edit.body).toMatchObject({ date: addDays(today(), 1), startTime: '14:00', endTime: '15:30' });
  });

  it('limits a Marketing Person to themselves and their own team, and locks started tasks', async () => {
    const { mpAgent, adminAgent, rep, other, north, south } = await setup();
    expect((await newTask(mpAgent, { employeeId: other.id })).body.error.fields).toMatchObject({ employeeId: expect.any(String) });
    expect((await newTask(mpAgent, { assigneeType: 'team', teamId: south.id })).body.error.fields).toMatchObject({ teamId: expect.any(String) });
    expect((await newTask(mpAgent, { assigneeType: 'team', teamId: north.id })).status).toBe(201);
    const own = await newTask(mpAgent, { employeeId: rep.id });
    expect(own.status).toBe(201);
    expect((await mpAgent.get('/api/v1/tasks/options')).body.teams).toEqual([{ id: north.id, name: 'North' }]);

    expect((await mpAgent.post(`/api/v1/tracking/tasks/${own.body.id}/start`, {})).status).toBe(200);
    const locked = await adminAgent.put(`/api/v1/tasks/${own.body.id}`, { employeeId: rep.id, date: today(), startTime: '12:00', endTime: '13:00' });
    expect(locked.status).toBe(409);
    expect((await mpAgent.post('/api/v1/tasks/bulk/delete', { ids: [own.body.id] })).status).toBe(403); // no tasks:delete
  });
});

describe('listing tasks', () => {
  it('derives Delayed, filters by date, status, team, task type and search, and scopes a Marketing Person', async () => {
    const { adminAgent, mpAgent, company, rep, other, north, south, visit } = await setup();
    const at = (h: number, d = today()) => new Date(Date.parse(`${d}T00:00:00+05:30`) + h * 3_600_000);
    const mk = (data: object) => prisma.task.create({ data: { companyId: company.id, scheduledStart: at(10), scheduledEnd: at(11), ...data } });
    const late = await mk({ employeeId: rep.id, scheduledStart: new Date(Date.now() - 3_600_000), scheduledEnd: new Date(Date.now() + 1_000), templateId: visit.id });
    const later = await mk({ employeeId: rep.id, scheduledStart: new Date(Date.now() + 3_600_000), scheduledEnd: new Date(Date.now() + 7_200_000), internalId: 'FIND-ME' });
    const done = await mk({ employeeId: other.id, status: 'completed', startedAt: at(10), completedAt: at(11) });
    const openNorth = await mk({ assigneeType: 'team', teamId: north.id });
    await mk({ assigneeType: 'team', teamId: south.id });
    await mk({ employeeId: rep.id, scheduledStart: at(10, addDays(today(), -30)), scheduledEnd: at(11, addDays(today(), -30)) }); // outside the range
    await mk({ employeeId: rep.id, deletedAt: new Date() });

    const list = async (agent: Agent, params: Record<string, string>) =>
      (await agent.get('/api/v1/tasks?' + new URLSearchParams({ from: addDays(today(), -1), to: addDays(today(), 1), ...params }))).body as Paginated<TaskDTO>;
    expect((await list(adminAgent, {})).total).toBe(5);
    expect((await list(adminAgent, { status: 'delayed' })).data.map((t) => t.id)).toContain(late.id);
    expect((await list(adminAgent, { status: 'delayed' })).data.map((t) => t.id)).not.toContain(later.id);
    expect((await list(adminAgent, { status: 'not_started' })).data.map((t) => t.id)).toContain(later.id);
    expect((await list(adminAgent, { status: 'completed' })).data.map((t) => t.id)).toEqual([done.id]);
    expect((await list(adminAgent, { search: 'find-me' })).data.map((t) => t.id)).toEqual([later.id]);
    expect((await list(adminAgent, { templateId: visit.id })).data.map((t) => t.id)).toEqual([late.id]);
    // Team filter covers both open team tasks and the team's employees.
    expect((await list(adminAgent, { teamId: north.id })).data.map((t) => t.id).sort()).toEqual([late.id, later.id, openNorth.id].sort());

    const mine = await list(mpAgent, {});
    expect(mine.data.map((t) => t.id).sort()).toEqual([late.id, later.id, openNorth.id].sort());
    expect((await mpAgent.get(`/api/v1/tasks/${done.id}`)).status).toBe(404);
    expect((await adminAgent.get('/api/v1/tasks?' + new URLSearchParams({ from: today(), to: addDays(today(), 100) }))).status).toBe(400);
  });
});

describe('bulk changes', () => {
  it('reschedules and reassigns only tasks that have not started, and deletes any', async () => {
    const { adminAgent, rep, other, south, southOnly } = await setup();
    const a = (await newTask(adminAgent, { employeeId: other.id, templateId: southOnly.id })).body as TaskDetailDTO;
    const b = (await newTask(adminAgent, { employeeId: rep.id })).body as TaskDetailDTO;
    await prisma.task.update({ where: { id: b.id }, data: { status: 'in_progress', startedAt: new Date() } });

    const day = addDays(today(), 2);
    expect((await adminAgent.post('/api/v1/tasks/bulk/reschedule', { ids: [a.id, b.id], date: day, startTime: '09:00', endTime: '09:30' })).body).toEqual({ updated: 1, skipped: 1 });
    expect((await adminAgent.get(`/api/v1/tasks/${a.id}`)).body).toMatchObject({ date: day, startTime: '09:00', endTime: '09:30' });

    // The South-only form can't move to a North employee: skipped.
    expect((await adminAgent.post('/api/v1/tasks/bulk/reassign', { ids: [a.id], assigneeType: 'employee', employeeId: rep.id })).body).toEqual({ updated: 0, skipped: 1 });
    expect((await adminAgent.post('/api/v1/tasks/bulk/reassign', { ids: [a.id], assigneeType: 'team', teamId: south.id })).body).toEqual({ updated: 1, skipped: 0 });
    expect((await adminAgent.get(`/api/v1/tasks/${a.id}`)).body).toMatchObject({ assigneeType: 'team', employee: null, team: { id: south.id } });

    expect((await adminAgent.post('/api/v1/tasks/bulk/delete', { ids: [a.id, b.id] })).body).toEqual({ updated: 2, skipped: 0 });
    expect((await adminAgent.get(`/api/v1/tasks/${a.id}`)).status).toBe(404);
    expect((await adminAgent.post('/api/v1/tasks/bulk/delete', { ids: [] })).status).toBe(400);
  });
});

describe('field app', () => {
  it('starts and completes own tasks, picks up open team tasks, and validates the form', async () => {
    const { adminAgent, mpAgent, rep, other, north, visit } = await setup();
    const own = (await newTask(adminAgent, { employeeId: rep.id, templateId: visit.id })).body as TaskDetailDTO;
    const theirs = (await newTask(adminAgent, { employeeId: other.id })).body as TaskDetailDTO;
    const open = (await newTask(adminAgent, { assigneeType: 'team', teamId: north.id })).body as TaskDetailDTO;

    const day = (await mpAgent.get(`/api/v1/tracking/tasks?date=${today()}`)).body as TaskDetailDTO[];
    expect(day.map((t) => t.id).sort()).toEqual([own.id, open.id].sort());

    expect((await mpAgent.post(`/api/v1/tracking/tasks/${theirs.id}/start`, {})).status).toBe(404);
    expect((await mpAgent.post(`/api/v1/tracking/tasks/${own.id}/complete`, { values: {} })).status).toBe(409); // not started
    expect((await mpAgent.post(`/api/v1/tracking/tasks/${own.id}/start`, { at: new Date(Date.now() + 3_600_000).toISOString() })).status).toBe(400);
    const started = await mpAgent.post(`/api/v1/tracking/tasks/${own.id}/start`, { lat: 12.9, lng: 77.6 });
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({ status: 'in_progress', editable: false, startedAt: { date: today() } });
    expect((await mpAgent.post(`/api/v1/tracking/tasks/${own.id}/start`, {})).status).toBe(409);

    const missing = await mpAgent.post(`/api/v1/tracking/tasks/${own.id}/complete`, { values: { fqty000001: 'x' } });
    expect(missing.status).toBe(400);
    expect(missing.body.error.fields).toMatchObject({ 'values.fcond00001': 'Condition is required', 'values.fqty000001': 'Enter a number' });
    // Photo fields take uploaded drafts; someone else's draft is refused.
    const adminPhoto = (await adminAgent.post('/api/v1/files', { purpose: 'task_photo', name: 'a.png', dataUrl: PNG })).body as { id: string };
    const notMine = await mpAgent.post(`/api/v1/tracking/tasks/${own.id}/complete`, { values: { fcond00001: 'Good', fphoto0001: [adminPhoto.id] } });
    expect(notMine.status).toBe(400);
    const photo = await mpAgent.post('/api/v1/files', { purpose: 'task_photo', name: 'shelf.png', dataUrl: PNG });
    expect(photo.status).toBe(201);
    const done = await mpAgent.post(`/api/v1/tracking/tasks/${own.id}/complete`, { values: { fcond00001: 'Good', fqty000001: 4, fphoto0001: [photo.body.id] } });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'completed', values: { fcond00001: 'Good', fqty000001: 4 }, valueCount: 3, durationMinutes: expect.any(Number) });
    expect(done.body.files.fphoto0001).toEqual([expect.objectContaining({ id: photo.body.id, name: 'shelf.png', mime: 'image/png' })]);
    // The attached photo is served to anyone who can see the task, with safe headers.
    const served = await adminAgent.get(`/api/v1/files/${photo.body.id}`);
    expect(served.status).toBe(200);
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(served.headers['cache-control']).toContain('private');
    expect((await mpAgent.post(`/api/v1/tracking/tasks/${own.id}/complete`, { values: { fcond00001: 'Good' } })).status).toBe(409);

    // Open team task: starting it makes it the starter's.
    const picked = await mpAgent.post(`/api/v1/tracking/tasks/${open.id}/start`, {});
    expect(picked.body).toMatchObject({ status: 'in_progress', employee: { id: rep.id } });

    // The admin has no employee record, so can't use the field endpoints.
    expect((await adminAgent.post(`/api/v1/tracking/tasks/${theirs.id}/start`, {})).status).toBe(400);
    // Device simulator (enabled in tests): an admin acts as the assignee.
    expect((await adminAgent.post(`/api/v1/tasks/${theirs.id}/simulate`, { action: 'start' })).body).toMatchObject({ status: 'in_progress' });
    expect((await adminAgent.post(`/api/v1/tasks/${theirs.id}/simulate`, { action: 'complete', values: {} })).body).toMatchObject({ status: 'completed' });
  });

  it('links a task to a visible client and fills its address and location', async () => {
    const { adminAgent, rep } = await setup();
    const client = (await adminAgent.post('/api/v1/clients', { name: 'Sunrise Traders', contactName: 'Ravi', address: '12 Market Road', lat: 18.52, lng: 73.85 })).body as { id: string };
    const t = await newTask(adminAgent, { employeeId: rep.id, clientId: client.id });
    expect(t.status).toBe(201);
    expect(t.body).toMatchObject({ client: { id: client.id, name: 'Sunrise Traders' }, address: '12 Market Road', lat: 18.52, lng: 73.85 });
    const picks = (await adminAgent.get('/api/v1/tasks/clients?search=sunrise')).body as { id: string }[];
    expect(picks.map((c) => c.id)).toEqual([client.id]);
    expect((await newTask(adminAgent, { employeeId: rep.id, clientId: '22222222-2222-4222-8222-222222222222' })).status).toBe(400);
  });
});

describe('overview and export', () => {
  it('counts statuses, on-time starts, durations, types and per-employee summaries, and exports CSV', async () => {
    const { adminAgent, mpAgent, company, rep, other, visit } = await setup();
    const d = addDays(today(), -1);
    const at = (hhmm: string) => new Date(`${d}T${hhmm}:00+05:30`);
    const mk = (data: object) => prisma.task.create({ data: { companyId: company.id, scheduledStart: at('10:00'), scheduledEnd: at('11:00'), ...data } });
    await mk({ employeeId: rep.id, templateId: visit.id, status: 'completed', startedAt: at('10:00'), completedAt: at('10:30'), values: { fcond00001: 'Good' } }); // on time, 30 min
    await mk({ employeeId: rep.id, status: 'completed', startedAt: at('10:20'), completedAt: at('11:10') }); // late, 50 min
    await mk({ employeeId: rep.id, status: 'not_started' }); // delayed (in the past)
    await mk({ employeeId: other.id, status: 'in_progress', startedAt: at('09:55') }); // early start

    const ov = (await adminAgent.get(`/api/v1/tasks/overview?from=${addDays(d, -2)}&to=${d}`)).body as TaskOverviewDTO;
    expect(ov.counts).toEqual({ not_started: 0, delayed: 1, in_progress: 1, completed: 2, total: 4 });
    expect(ov.completionRate).toBe(50);
    expect(ov.onTimeRate).toBe(67); // 2 of 3 started on time
    expect(ov.avgDurationMinutes).toBe(40);
    expect(ov.daily).toHaveLength(3);
    expect(ov.daily.at(-1)).toMatchObject({ date: d, completed: 2, delayed: 1, in_progress: 1 });
    expect(ov.byTemplate).toEqual([
      { name: 'Default task', count: 3 },
      { name: 'Visit', count: 1 },
    ]);
    expect(ov.employees[0]).toMatchObject({ employee: { id: rep.id }, total: 3, completed: 2, avgPerDay: 2, avgDurationMinutes: 40, totalDurationMinutes: 80, formsSubmitted: 1 });

    const mine = (await mpAgent.get(`/api/v1/tasks/overview?from=${d}&to=${d}`)).body as TaskOverviewDTO;
    expect(mine.counts.total).toBe(3);
    expect(mine.employees.map((e) => e.employee.id)).toEqual([rep.id]);

    const csv = await adminAgent.get(`/api/v1/tasks.csv?from=${d}&to=${d}`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-disposition']).toContain(`tasks-${d}-to-${d}.csv`);
    const lines = csv.text.trim().split('\r\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('Completion Status');
    expect(csv.text).toContain('Condition: Good');
    expect((await mpAgent.get(`/api/v1/tasks.csv?from=${d}&to=${d}`)).status).toBe(403); // no tasks:export
  });
});
