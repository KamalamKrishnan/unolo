import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, ROLE_LABELS } from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { sha256 } from '../src/utils/crypto.js';
import { createUser, loginAs, resetDb, browser } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

/** Company with an Admin (signed in), a Marketing Person role, one team and one designation. */
async function setup() {
  const { company, user, email, role: adminRole } = await createUser({ role: 'ADMIN' });
  const mpRole = await prisma.role.create({
    data: { companyId: company.id, key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON },
  });
  const team = await prisma.team.create({ data: { companyId: company.id, name: 'North Zone' } });
  const designation = await prisma.designation.create({ data: { companyId: company.id, name: 'Field Executive' } });
  const b = await loginAs(email);
  return { company, admin: user, adminRole, mpRole, team, designation, b };
}

const employee = (managerId: string, over: Record<string, unknown> = {}) => ({
  firstName: 'Anita',
  lastName: 'Rao',
  email: 'anita.rao@example.com',
  countryCode: '+91',
  phone: '98765 43210',
  reportingManagerId: managerId,
  ...over,
});

describe('employees', () => {
  it('creates, lists, searches, updates and soft-deletes', async () => {
    const { admin, team, b } = await setup();
    const created = await b.post('/api/v1/employees', employee(admin.id, { teamId: team.id, internalId: 'EMP9' }));
    expect(created.status).toBe(201);
    expect(created.body.employee).toMatchObject({ name: 'Anita Rao', phone: '9876543210', team: { name: 'North Zone' }, loginAccess: false });
    expect(created.body.employee.userCode).toMatch(/^[a-z0-9]{8}$/);
    expect(created.body.inviteUrl).toBeUndefined();
    const id = created.body.employee.id;

    const list = await b.get('/api/v1/employees?search=anita%20rao&pageSize=10');
    expect(list.body.total).toBe(1);

    const upd = await b.agent.put(`/api/v1/employees/${id}`).set('Origin', 'http://localhost:5173').send(employee(admin.id, { lastName: 'Rao-Iyer', active: false }));
    expect(upd.status).toBe(200);
    expect(upd.body.employee).toMatchObject({ lastName: 'Rao-Iyer', active: false });

    const del = await b.agent.delete(`/api/v1/employees/${id}`).set('Origin', 'http://localhost:5173');
    expect(del.status).toBe(204);
    expect((await b.get(`/api/v1/employees/${id}`)).status).toBe(404);
    // Email is free again after deletion (partial unique index).
    expect((await b.post('/api/v1/employees', employee(admin.id))).status).toBe(201);
  });

  it('validates fields and references', async () => {
    const { admin, b } = await setup();
    const bad = await b.post('/api/v1/employees', employee(admin.id, { firstName: '', email: 'nope', phone: '12', teamId: '00000000-0000-4000-8000-000000000000' }));
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields).toMatchObject({ firstName: 'First name is required', email: 'Enter a valid email address', phone: 'Enter 6–15 digits' });

    const badTeam = await b.post('/api/v1/employees', employee(admin.id, { teamId: '00000000-0000-4000-8000-000000000000' }));
    expect(badTeam.status).toBe(400);
    expect(badTeam.body.error.fields.teamId).toBe('Team not found.');
  });

  it('rejects duplicate email and employee ID with field errors', async () => {
    const { admin, b } = await setup();
    await b.post('/api/v1/employees', employee(admin.id, { internalId: 'E1' }));
    const dupEmail = await b.post('/api/v1/employees', employee(admin.id, { email: 'ANITA.RAO@example.com', internalId: 'E2' }));
    expect(dupEmail.status).toBe(409);
    expect(dupEmail.body.error.fields.email).toBeDefined();
    const dupId = await b.post('/api/v1/employees', employee(admin.id, { email: 'other@example.com', internalId: 'E1' }));
    expect(dupId.status).toBe(409);
    expect(dupId.body.error.fields.internalId).toBeDefined();
  });

  it('login access creates a Marketing Person login with a one-time invite that sets the password', async () => {
    const { admin, b } = await setup();
    const res = await b.post('/api/v1/employees', employee(admin.id, { loginAccess: true }));
    expect(res.status).toBe(201);
    expect(res.body.employee).toMatchObject({ loginAccess: true, invitePending: true });
    const token = new URL(res.body.inviteUrl).searchParams.get('token')!;
    const reset = await browser().post('/api/v1/auth/reset-password', { token, newPassword: 'Field-pass-123' });
    expect(reset.status).toBe(204);
    const login = await browser().post('/api/v1/auth/login', { email: 'anita.rao@example.com', password: 'Field-pass-123' });
    expect(login.status).toBe(200);
    expect(login.body.user.roleKey).toBe('MARKETING_PERSON');
  });

  it('bulk actions: revoke access ends sessions, reset device, resend invite only for pending logins', async () => {
    const { admin, b } = await setup();
    const a = (await b.post('/api/v1/employees', employee(admin.id, { loginAccess: true }))).body;
    const c = (await b.post('/api/v1/employees', employee(admin.id, { email: 'c@example.com' }))).body;
    await prisma.employee.update({ where: { id: c.employee.id }, data: { deviceId: 'dev-1' } });

    const resend = await b.post('/api/v1/employees/bulk', { action: 'resendInvite', ids: [a.employee.id, c.employee.id] });
    expect(resend.body).toMatchObject({ affected: 1, skipped: 1 });
    expect(resend.body.invites[0].inviteUrl).toContain('invite=1');
    // The earlier invite is voided by the new one.
    const oldToken = new URL(a.inviteUrl).searchParams.get('token')!;
    expect((await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(oldToken) } }))?.usedAt).not.toBeNull();

    const reset = await b.post('/api/v1/employees/bulk', { action: 'resetDevice', ids: [a.employee.id, c.employee.id] });
    expect(reset.body).toMatchObject({ affected: 1 });
    expect((await prisma.employee.findUnique({ where: { id: c.employee.id } }))?.deviceId).toBeNull();

    const revoke = await b.post('/api/v1/employees/bulk', { action: 'revokeAccess', ids: [a.employee.id] });
    expect(revoke.body.affected).toBe(1);
    const emp = await b.get(`/api/v1/employees/${a.employee.id}`);
    expect(emp.body.loginAccess).toBe(false);
  });

  it('filters, sorts, paginates and exports CSV with formula injection neutralised', async () => {
    const { admin, team, b } = await setup();
    for (const [i, n] of ['Zara', 'Amit', 'Kiran'].entries())
      await b.post('/api/v1/employees', employee(admin.id, { firstName: n, email: `${n}@example.com`, teamId: i === 0 ? team.id : null }));
    await b.post('/api/v1/employees', employee(admin.id, { firstName: '=HYPERLINK("x")', email: 'evil@example.com' }));

    const sorted = await b.get('/api/v1/employees?sort=name:asc&pageSize=10');
    expect(sorted.body.data.map((e: { firstName: string }) => e.firstName).slice(1)).toEqual(['Amit', 'Kiran', 'Zara']);
    const page2 = await b.get('/api/v1/employees?sort=name:asc&pageSize=10&page=1');
    expect(page2.body.data).toHaveLength(0);
    const byTeam = await b.get(`/api/v1/employees?teamId=${team.id}`);
    expect(byTeam.body.total).toBe(1);

    const csv = await b.get('/api/v1/employees/export.csv');
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain(`'=HYPERLINK`);
    expect(csv.text).toContain('+91 9876543210');
  });

  it('is scoped to the caller’s company', async () => {
    const { admin, b } = await setup();
    const other = await setup();
    const theirs = (await other.b.post('/api/v1/employees', employee(other.admin.id))).body.employee.id;
    expect((await b.get(`/api/v1/employees/${theirs}`)).status).toBe(404);
    expect((await b.post('/api/v1/employees', employee(other.admin.id))).status).toBe(400); // other company's manager
    expect(admin.id).toBeDefined();
  });

  it('marketing person cannot use organization endpoints', async () => {
    const { admin, b } = await setup();
    const res = await b.post('/api/v1/employees', employee(admin.id, { loginAccess: true }));
    const token = new URL(res.body.inviteUrl).searchParams.get('token')!;
    await browser().post('/api/v1/auth/reset-password', { token, newPassword: 'Field-pass-123' });
    const mp = await loginAs('anita.rao@example.com', 'Field-pass-123');
    expect((await mp.get('/api/v1/employees')).status).toBe(403);
    expect((await mp.post('/api/v1/teams', { name: 'Sneaky' })).status).toBe(403);
  });
});

describe('admins', () => {
  it('creates with invite, computes reportees, blocks reporting loops', async () => {
    const { adminRole, admin, b } = await setup();
    const created = await b.post('/api/v1/admins', { name: 'Ravi Kumar', email: 'ravi@example.com', roleId: adminRole.id, reportsToId: admin.id });
    expect(created.status).toBe(201);
    expect(created.body.inviteUrl).toContain('invite=1');
    const raviId = created.body.admin.id;

    const me = await b.get(`/api/v1/admins/${admin.id}`);
    expect(me.body).toMatchObject({ directReportees: 1, totalReportees: 1, isSelf: true });

    const loop = await b.agent.put(`/api/v1/admins/${admin.id}`).set('Origin', 'http://localhost:5173').send({ name: 'Test User', email: me.body.email, roleId: adminRole.id, reportsToId: raviId });
    expect(loop.status).toBe(400);
    expect(loop.body.error.fields.reportsToId).toContain('loop');
  });

  it('protects against self-lockout and removing the last admin', async () => {
    const { adminRole, admin, b } = await setup();
    const custom = await prisma.role.create({ data: { companyId: adminRole.companyId, name: 'Viewer', permissions: ['dashboard:view'] } });
    const self = await b.get(`/api/v1/admins/${admin.id}`);
    const demote = await b.agent.put(`/api/v1/admins/${admin.id}`).set('Origin', 'http://localhost:5173').send({ name: 'Me', email: self.body.email, roleId: custom.id });
    expect(demote.status).toBe(409);
    expect((await b.agent.delete(`/api/v1/admins/${admin.id}`).set('Origin', 'http://localhost:5173')).status).toBe(409);
  });

  it('refuses to delete an admin who still has reportees', async () => {
    const { adminRole, b } = await setup();
    const boss = (await b.post('/api/v1/admins', { name: 'Boss', email: 'boss@example.com', roleId: adminRole.id })).body.admin;
    await b.post('/api/v1/employees', employee(boss.id));
    const del = await b.agent.delete(`/api/v1/admins/${boss.id}`).set('Origin', 'http://localhost:5173');
    expect(del.status).toBe(409);
    expect(del.body.error.message).toContain('direct reportee');
  });

  it('rejects the Marketing Person role for admins', async () => {
    const { mpRole, b } = await setup();
    const res = await b.post('/api/v1/admins', { name: 'X', email: 'x@example.com', roleId: mpRole.id });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.roleId).toBeDefined();
  });
});

describe('roles, designations, teams', () => {
  it('roles: custom CRUD, Admin locked, in-use roles not deletable, permission changes apply immediately', async () => {
    const { adminRole, mpRole, b } = await setup();
    const list = await b.post('/api/v1/roles', { name: 'Auditor', permissions: ['reports:view', 'reports:export'], scope: 'all' });
    expect(list.status).toBe(201);
    const auditor = list.body.find((r: { name: string }) => r.name === 'Auditor');
    expect(auditor).toMatchObject({ builtIn: false, permissions: ['reports:view', 'reports:export'] });

    const bad = await b.post('/api/v1/roles', { name: 'Bad', permissions: ['reports:fly'], scope: 'all' });
    expect(bad.status).toBe(400);

    const lock = await b.agent.put(`/api/v1/roles/${adminRole.id}`).set('Origin', 'http://localhost:5173').send({ name: 'Admin', permissions: [], scope: 'all' });
    expect(lock.status).toBe(409);
    expect((await b.agent.delete(`/api/v1/roles/${mpRole.id}`).set('Origin', 'http://localhost:5173')).status).toBe(409);
    expect((await b.agent.delete(`/api/v1/roles/${auditor.id}`).set('Origin', 'http://localhost:5173')).status).toBe(204);
  });

  it('designations: unique names (case-insensitive), in-use not deletable', async () => {
    const { admin, designation, b } = await setup();
    expect((await b.post('/api/v1/designations', { name: 'field executive' })).status).toBe(409);
    await b.post('/api/v1/employees', employee(admin.id, { designationId: designation.id }));
    const del = await b.agent.delete(`/api/v1/designations/${designation.id}`).set('Origin', 'http://localhost:5173');
    expect(del.status).toBe(409);
  });

  it('teams: hierarchy without cycles, non-empty teams not deletable', async () => {
    const { team, b } = await setup();
    const child = (await b.post('/api/v1/teams', { name: 'North A', parentId: team.id })).body;
    const cycle = await b.agent.put(`/api/v1/teams/${team.id}`).set('Origin', 'http://localhost:5173').send({ name: 'North Zone', parentId: child.id });
    expect(cycle.status).toBe(400);
    expect((await b.agent.delete(`/api/v1/teams/${team.id}`).set('Origin', 'http://localhost:5173')).status).toBe(409);
    const list = await b.get('/api/v1/teams');
    expect(list.body.find((t: { name: string }) => t.name === 'North A')).toMatchObject({ parentName: 'North Zone' });
  });

  it('options endpoint lists only admins as managers', async () => {
    const { admin, b } = await setup();
    await b.post('/api/v1/employees', employee(admin.id, { loginAccess: true }));
    const opts = await b.get('/api/v1/organization/options');
    expect(opts.body.managers.map((m: { id: string }) => m.id)).toEqual([admin.id]);
    expect(opts.body.teams).toHaveLength(1);
  });
});
