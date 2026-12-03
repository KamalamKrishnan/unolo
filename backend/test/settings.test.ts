import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, MODULES, ROLE_LABELS } from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { app, createUser, loginAs, resetDb } from './helpers.js';

beforeEach(async () => {
  await resetDb();
  await prisma.$executeRawUnsafe('TRUNCATE "CustomField", "SiteType", "ExpenseCategory", "LeavePolicyRule", "LeavePolicy", "LeaveType", "HolidayPlanHoliday", "HolidayPlan", "Holiday", "TaskTemplate", "ApiKey" CASCADE');
});
afterAll(() => prisma.$disconnect());

const O = 'http://localhost:5173';
async function setup() {
  const { company, user, email } = await createUser({ role: 'ADMIN' });
  await prisma.role.create({
    data: { companyId: company.id, key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON },
  });
  const b = await loginAs(email);
  const put = (url: string, data: object) => b.agent.put(url).set('Origin', O).send(data);
  const patch = (url: string, data: object) => b.agent.patch(url).set('Origin', O).send(data);
  const del = (url: string) => b.agent.delete(url).set('Origin', O);
  return { company, admin: user, b, put, patch, del };
}

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/** PNG header claiming 600x600 (only the header is inspected). */
function pngHeader(w: number, h: number) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b.toString('base64');
}

describe('account', () => {
  it('validates timezone and currency against real lists', async () => {
    const { put } = await setup();
    const bad = await put('/api/v1/settings/account', { timezone: 'Mars/Olympus', currency: 'XYZ', displayInCompanyTz: false });
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields.timezone).toBeDefined();
    const ok = await put('/api/v1/settings/account', { timezone: 'Asia/Dubai', currency: 'AED', displayInCompanyTz: true });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ timezone: 'Asia/Dubai', currency: 'AED', displayInCompanyTz: true });
  });

  it('logo: accepts a real PNG, checks bytes and dimensions, serves it, exposes it in the session', async () => {
    const { put, b, del } = await setup();
    const fake = await put('/api/v1/settings/logo', { dataUrl: 'data:image/png;base64,' + Buffer.from('not an image').toString('base64') });
    expect(fake.status).toBe(400);
    const big = await put('/api/v1/settings/logo', { dataUrl: 'data:image/png;base64,' + pngHeader(600, 600) });
    expect(big.status).toBe(400);
    expect(big.body.error.message).toContain('600×600');

    const ok = await put('/api/v1/settings/logo', { dataUrl: 'data:image/png;base64,' + PNG_1x1 });
    expect(ok.status).toBe(200);
    expect(ok.body.logoUrl).toMatch(/^\/api\/v1\/settings\/logo\?v=\d+$/);
    const img = await b.get('/api/v1/settings/logo');
    expect(img.headers['content-type']).toBe('image/png');
    expect((await b.get('/api/v1/auth/me')).body.company.logoUrl).toBe(ok.body.logoUrl);

    expect((await del('/api/v1/settings/logo')).body.logoUrl).toBeNull();
    expect((await b.get('/api/v1/settings/logo')).status).toBe(404);
  });
});

describe('modules', () => {
  it('required modules stay on; disabled modules are blocked in the API', async () => {
    const { put, b } = await setup();
    const bad = await put('/api/v1/settings/modules', { enabledModules: ['dashboard'] });
    expect(bad.status).toBe(400);
    const ok = await put('/api/v1/settings/modules', { enabledModules: ['dashboard', 'organization', 'settings', 'attendance'] });
    expect(ok.status).toBe(200);
    expect((await b.get('/api/v1/auth/me')).body.company.enabledModules).not.toContain('orders');
    // Organization still on → employees reachable
    expect((await b.get('/api/v1/employees')).status).toBe(200);
    await put('/api/v1/settings/modules', { enabledModules: [...MODULES] });
  });
});

describe('custom fields and employee values', () => {
  it('validates definitions, locks type, reorders, and enforces values on employees', async () => {
    const { b, put, admin } = await setup();
    expect((await b.post('/api/v1/settings/custom-fields', { name: 'Blood Group', type: 'dropdown', options: ['A+'] })).status).toBe(400);
    const blood = (await b.post('/api/v1/settings/custom-fields', { name: 'Blood Group', type: 'dropdown', options: ['A+', 'B+'], required: true })).body;
    const vehicle = (await b.post('/api/v1/settings/custom-fields', { name: 'Vehicle', type: 'text' })).body;
    expect(blood.sequence).toBe(1);
    expect(vehicle.sequence).toBe(2);
    expect((await b.post('/api/v1/settings/custom-fields', { name: 'blood group', type: 'text' })).status).toBe(409);

    const typeChange = await put(`/api/v1/settings/custom-fields/${vehicle.id}`, { name: 'Vehicle', type: 'number' });
    expect(typeChange.status).toBe(409);

    const reordered = await b.post('/api/v1/settings/custom-fields/reorder', { ids: [vehicle.id, blood.id] });
    expect(reordered.body.map((f: { name: string }) => f.name)).toEqual(['Vehicle', 'Blood Group']);

    const emp = { firstName: 'Anita', lastName: 'Rao', email: 'a@example.com', countryCode: '+91', phone: '9876543210', reportingManagerId: admin.id };
    const missing = await b.post('/api/v1/employees', emp);
    expect(missing.status).toBe(400);
    expect(missing.body.error.fields[`customFields.${blood.id}`]).toBe('Blood Group is required');
    const wrong = await b.post('/api/v1/employees', { ...emp, customFields: { [blood.id]: 'Z+' } });
    expect(wrong.body.error.fields[`customFields.${blood.id}`]).toContain('Choose one');
    const ok = await b.post('/api/v1/employees', { ...emp, customFields: { [blood.id]: 'B+', [vehicle.id]: ' KA 01 AB 1234 ', '00000000-0000-4000-8000-000000000000': 'junk' } });
    expect(ok.status).toBe(201);
    expect(ok.body.employee.customFields).toEqual({ [blood.id]: 'B+', [vehicle.id]: 'KA 01 AB 1234' });

    // Deactivating a field hides it but keeps the saved value on update.
    await put(`/api/v1/settings/custom-fields/${vehicle.id}`, { name: 'Vehicle', type: 'text', active: false });
    const upd = await put(`/api/v1/employees/${ok.body.employee.id}`, { ...emp, customFields: { [blood.id]: 'A+' } });
    expect(upd.body.employee.customFields[vehicle.id]).toBe('KA 01 AB 1234');
  });
});

describe('site types and expense categories', () => {
  it('site types: 3–50 chars, unique', async () => {
    const { b } = await setup();
    expect((await b.post('/api/v1/settings/site-types', { name: 'ab' })).status).toBe(400);
    expect((await b.post('/api/v1/settings/site-types', { name: 'Warehouse' })).status).toBe(201);
    expect((await b.post('/api/v1/settings/site-types', { name: 'WAREHOUSE' })).status).toBe(409);
  });

  it('expense categories: limits validated, toggles patchable', async () => {
    const { b, patch } = await setup();
    const bad = await b.post('/api/v1/settings/expense-categories', { name: 'Travel', perClaimLimit: 5000, monthlyLimit: 1000 });
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields.monthlyLimit).toBeDefined();
    const cat = (await b.post('/api/v1/settings/expense-categories', { name: 'Travel', perClaimLimit: 2000.5, monthlyLimit: 15000 })).body;
    expect(cat).toMatchObject({ perClaimLimit: 2000.5, monthlyLimit: 15000, active: true, enableForAdvances: false });
    const toggled = await patch(`/api/v1/settings/expense-categories/${cat.id}`, { enableForAdvances: true });
    expect(toggled.body.enableForAdvances).toBe(true);
  });
});

describe('leaves and holidays', () => {
  it('policies use leave types; in-use records cannot be deleted; employees get policy and plan', async () => {
    const { b, del, admin } = await setup();
    const casual = (await b.post('/api/v1/settings/leave-types', { name: 'Casual Leave', category: 'regular' })).body;
    const dupRules = await b.post('/api/v1/settings/leave-policies', {
      name: 'Std',
      cycleStartMonth: 1,
      approvalFlow: 'manager',
      rules: [
        { leaveTypeId: casual.id, daysPerYear: 12 },
        { leaveTypeId: casual.id, daysPerYear: 2 },
      ],
    });
    expect(dupRules.status).toBe(400);
    const tooMuchCarry = await b.post('/api/v1/settings/leave-policies', { name: 'Std', cycleStartMonth: 1, approvalFlow: 'manager', rules: [{ leaveTypeId: casual.id, daysPerYear: 5, carryForwardMax: 6 }] });
    expect(tooMuchCarry.status).toBe(400);
    const policies = (await b.post('/api/v1/settings/leave-policies', { name: 'Std', cycleStartMonth: 4, approvalFlow: 'manager_then_admin', rules: [{ leaveTypeId: casual.id, daysPerYear: 12.5 }] })).body;
    const policy = policies[0];
    expect(policy.rules[0]).toMatchObject({ leaveTypeName: 'Casual Leave', daysPerYear: 12.5 });

    expect((await del(`/api/v1/settings/leave-types/${casual.id}`)).status).toBe(409);

    const h1 = (await b.post('/api/v1/settings/holidays', { name: 'Republic Day', date: '2026-01-26' })).body;
    expect((await b.post('/api/v1/settings/holidays', { name: 'republic day', date: '2026-01-26' })).status).toBe(409);
    const plan = (await b.post('/api/v1/settings/holiday-plans', { name: 'India', holidayIds: [h1.id] })).body[0];
    expect(plan.holidayCount).toBe(1);

    const emp = await b.post('/api/v1/employees', { firstName: 'A', lastName: 'B', email: 'ab@example.com', countryCode: '+91', phone: '9876543210', reportingManagerId: admin.id, leavePolicyId: policy.id, holidayPlanId: plan.id });
    expect(emp.body.employee).toMatchObject({ leavePolicy: { name: 'Std' }, holidayPlan: { name: 'India' } });
    expect((await del(`/api/v1/settings/leave-policies/${policy.id}`)).status).toBe(409);
    expect((await del(`/api/v1/settings/holiday-plans/${plan.id}`)).status).toBe(409);

    // Deleting a holiday removes it from plans.
    expect((await del(`/api/v1/settings/holidays/${h1.id}`)).status).toBe(204);
    expect((await b.get('/api/v1/settings/holiday-plans')).body[0].holidayCount).toBe(0);
    expect((await b.get('/api/v1/settings/holidays?year=2026')).body).toHaveLength(0);
  });
});

describe('task templates', () => {
  const template = (over: object = {}) => ({
    name: 'Store Visit',
    sections: [{ id: 'sec00001', title: 'Visit', fields: [{ id: 'fld00001', label: 'Condition', type: 'dropdown', options: ['Good', 'Bad'], required: true }] }],
    ...over,
  });

  it('validates structure, saves, toggles and lists', async () => {
    const { b, patch } = await setup();
    expect((await b.post('/api/v1/settings/task-templates', template({ sections: [{ id: 'sec00001', title: 'Empty', fields: [] }] }))).status).toBe(400);
    expect((await b.post('/api/v1/settings/task-templates', template({ sections: [{ id: 'sec00001', title: 'V', fields: [{ id: 'fld00001', label: 'Pick', type: 'dropdown', options: [] }] }] }))).status).toBe(400);
    const dupIds = template({ sections: [{ id: 'sec00001', title: 'V', fields: [{ id: 'sec00001', label: 'X', type: 'text' }] }] });
    expect((await b.post('/api/v1/settings/task-templates', dupIds)).status).toBe(400);

    const created = await b.post('/api/v1/settings/task-templates', template());
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Store Visit', fieldCount: 1, active: true });
    expect((await b.post('/api/v1/settings/task-templates', template())).status).toBe(409);

    const off = await patch(`/api/v1/settings/task-templates/${created.body.id}`, { active: false });
    expect(off.body.active).toBe(false);
    expect((await b.get('/api/v1/settings/task-templates?search=store')).body).toHaveLength(1);
  });
});

describe('API access tokens', () => {
  it('key is shown once, grants read-only access to chosen modules, and revocation is immediate', async () => {
    const { b } = await setup();
    const created = await b.post('/api/v1/settings/api-keys', { name: 'Payroll sync', modules: ['organization', 'attendance'] });
    expect(created.status).toBe(201);
    const key: string = created.body.key;
    expect(key).toMatch(/^fo_live_/);
    const list = await b.get('/api/v1/settings/api-keys');
    expect(JSON.stringify(list.body)).not.toContain(key);
    expect(list.body[0].prefix).toBe(key.slice(0, 14));

    const auth = { Authorization: `Bearer ${key}` };
    expect((await request(app).get('/api/v1/employees').set(auth)).status).toBe(200);
    expect((await request(app).get('/api/v1/employees/export.csv').set(auth)).status).toBe(200);
    expect((await request(app).post('/api/v1/teams').set(auth).send({ name: 'Nope' })).status).toBe(403);
    expect((await request(app).get('/api/v1/settings/account').set(auth)).status).toBe(403);
    expect((await b.get('/api/v1/settings/api-keys')).body[0].lastUsedAt).not.toBeNull();

    await b.post(`/api/v1/settings/api-keys/${created.body.apiKey.id}/revoke`);
    expect((await request(app).get('/api/v1/employees').set(auth)).status).toBe(401);
    // The header wins over a valid session cookie, so a revoked key is refused even from a signed-in browser.
    expect((await b.agent.get('/api/v1/employees').set(auth)).status).toBe(401);
    expect((await request(app).get('/api/v1/employees').set({ Authorization: 'Bearer fo_live_made_up' })).status).toBe(401);
  });

  it('settings is not available to Marketing Persons', async () => {
    const { company } = await setup();
    const role = await prisma.role.findFirst({ where: { companyId: company.id, key: 'MARKETING_PERSON' } });
    const { email } = await createUser({ role: 'ADMIN' });
    const u = await prisma.user.findFirst({ where: { emailNormalized: email.toLowerCase() } });
    await prisma.user.update({ where: { id: u!.id }, data: { companyId: company.id, roleId: role!.id } });
    const mp = await loginAs(email);
    expect((await mp.get('/api/v1/settings/account')).status).toBe(403);
    expect((await mp.get('/api/v1/settings/logo')).status).toBe(404); // allowed to ask, but none uploaded
  });
});
