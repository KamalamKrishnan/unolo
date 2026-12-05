import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, ROLE_LABELS, type ClientDTO, type ClientOptionsDTO, type GeofenceDTO, type MapPointsDTO, type Paginated, type PlaceBulkResult, type SiteDTO } from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { dbDate } from '../src/utils/dates.js';
import request from 'supertest';
import { app, createUser, loginAs, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function setup() {
  const { company, email, user: admin } = await createUser({ role: 'ADMIN' });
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
        userCode: `c${++n}${first.toLowerCase()}`.slice(0, 12),
        joiningDate: dbDate('2024-01-01'),
        ...extra,
      },
    });
  const rep = await emp('Rep', { userId: mpUser.id, teamId: north.id });
  const other = await emp('Other', { teamId: south.id });
  const warehouse = await prisma.siteType.create({ data: { companyId: company.id, name: 'Warehouse' } });
  return { company, admin, rep, other, north, south, warehouse, adminAgent: await loginAs(email), mpAgent: await loginAs(mpEmail) };
}

type Agent = Awaited<ReturnType<typeof loginAs>>;
const base = { name: 'Acme Stores', contactName: 'A. Person', countryCode: '+91', contactNumber: '90000 01234', city: 'Pune', category: 'Retailer', lat: 18.5, lng: 73.8 };
const newClient = (a: Agent, body: object = {}) => a.post('/api/v1/clients', { ...base, ...body });
const fields = (res: { body: { error?: { fields?: Record<string, string> } } }) => res.body.error?.fields ?? {};

describe('clients', () => {
  it('validates input: required fields, pairs, visibility lists, unique Client ID', async () => {
    const { adminAgent } = await setup();
    let r = await adminAgent.post('/api/v1/clients', {});
    expect(r.status).toBe(400);
    expect(Object.keys(fields(r))).toEqual(expect.arrayContaining(['name', 'contactName']));
    r = await newClient(adminAgent, { lat: 18.5, lng: null });
    expect(fields(r).lng).toMatch(/both/);
    r = await newClient(adminAgent, { countryCode: null });
    expect(fields(r).countryCode).toBeTruthy();
    r = await newClient(adminAgent, { visibility: 'teams', visibleTeamIds: [] });
    expect(fields(r).visibleTeamIds).toBe('Choose at least one team');
    r = await newClient(adminAgent, { visibility: 'teams', visibleTeamIds: ['00000000-0000-4000-8000-000000000000'] });
    expect(fields(r).visibleTeamIds).toBe('Choose teams from the list');
    r = await newClient(adminAgent, { radius: 5 });
    expect(fields(r).radius).toMatch(/At least/);

    r = await newClient(adminAgent, { code: 'CL-1' });
    expect(r.status).toBe(201);
    const c = r.body as ClientDTO;
    expect(c).toMatchObject({ name: 'Acme Stores', code: 'CL-1', contactNumber: '9000001234', visibility: 'everyone', radius: 100, editable: true, createdBy: 'Test User' });
    r = await newClient(adminAgent, { name: 'Other', code: 'cl-1' });
    expect(fields(r).code).toMatch(/Already used/);
    // A deleted client frees its ID.
    expect((await adminAgent.post('/api/v1/clients/bulk/delete', { ids: [c.id] })).status).toBe(200);
    expect((await newClient(adminAgent, { code: 'CL-1' })).status).toBe(201);
  });

  it('lists with search, filters, sorting and paging; exports CSV; maps located clients', async () => {
    const { adminAgent, north } = await setup();
    await newClient(adminAgent, { name: 'Bravo Mart', city: 'Pune', category: 'Retailer' });
    await newClient(adminAgent, { name: 'Alpha Traders', city: 'Wakad', category: 'Wholesaler', lat: null, lng: null });
    await newClient(adminAgent, { name: 'Charlie Medicals', city: 'Pune', category: 'Pharmacy', visibility: 'teams', visibleTeamIds: [north.id] });

    const list = async (qs: string) => (await adminAgent.get(`/api/v1/clients?${qs}`)).body as Paginated<ClientDTO>;
    expect((await list('')).data.map((c) => c.name)).toEqual(['Alpha Traders', 'Bravo Mart', 'Charlie Medicals']);
    expect((await list('sort=name:desc')).data[0]!.name).toBe('Charlie Medicals');
    expect((await list('search=mart')).data.map((c) => c.name)).toEqual(['Bravo Mart']);
    expect((await list('city=Pune&category=Pharmacy')).data.map((c) => c.name)).toEqual(['Charlie Medicals']);
    expect((await list('location=none')).data.map((c) => c.name)).toEqual(['Alpha Traders']);
    const page = await list('pageSize=10&page=0');
    expect(page.total).toBe(3);
    expect((await list('sort=bogus:asc')).data[0]!.name).toBe('Alpha Traders'); // unknown sort falls back to name
    expect((await adminAgent.get('/api/v1/clients?sort=drop table')).status).toBe(400);
    const charlie = (await list('search=charlie')).data[0]!;
    expect(charlie.visibleTeams).toEqual([{ id: north.id, name: 'North' }]);

    const map = (await adminAgent.get('/api/v1/clients/map')).body as MapPointsDTO;
    expect(map.total).toBe(2);
    expect(map.withoutLocation).toBe(1);
    expect(map.points.map((p) => p.kind).sort()).toEqual(['Pharmacy', 'Retailer']);

    const opts = (await adminAgent.get('/api/v1/clients/options')).body as ClientOptionsDTO;
    expect(opts.categories).toEqual(['Pharmacy', 'Retailer', 'Wholesaler']);
    expect(opts.cities).toEqual(['Pune', 'Wakad']);
    expect(opts.teams.map((t) => t.name)).toEqual(['North', 'South']);

    const csv = await adminAgent.get('/api/v1/clients.csv?city=Pune');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const lines = csv.text.trim().split('\r\n');
    expect(lines[0]).toContain('Name,Client ID,Visible To');
    expect(lines).toHaveLength(3);
    expect(csv.text).toContain('Charlie Medicals,,North');
    expect(await prisma.auditLog.count({ where: { action: 'clients.export' } })).toBe(1);
  });

  it('limits the Marketing Person to visible clients and the ones they created', async () => {
    const { adminAgent, mpAgent, north, south, rep, other } = await setup();
    const everyone = (await newClient(adminAgent, { name: 'Everyone Co' })).body as ClientDTO;
    await newClient(adminAgent, { name: 'North Co', visibility: 'teams', visibleTeamIds: [north.id] });
    await newClient(adminAgent, { name: 'South Co', visibility: 'teams', visibleTeamIds: [south.id] });
    await newClient(adminAgent, { name: 'Rep Only', visibility: 'employees', visibleEmployeeIds: [rep.id] });
    await newClient(adminAgent, { name: 'Other Only', visibility: 'employees', visibleEmployeeIds: [other.id] });

    const names = async () => ((await mpAgent.get('/api/v1/clients')).body as Paginated<ClientDTO>).data.map((c) => c.name);
    expect(await names()).toEqual(['Everyone Co', 'North Co', 'Rep Only']);
    const southId = (await prisma.client.findFirst({ where: { name: 'South Co' } }))!.id;
    expect((await mpAgent.get(`/api/v1/clients/${southId}`)).status).toBe(404);

    // Visible but created by the admin: read-only to the Marketing Person.
    const seen = ((await mpAgent.get(`/api/v1/clients/${everyone.id}`)).body as ClientDTO);
    expect(seen.editable).toBe(false);
    expect((await mpAgent.put(`/api/v1/clients/${everyone.id}`, { ...base, name: 'Renamed' })).status).toBe(403);

    // Their own: they can only offer it to their own team, and it stays visible to them.
    let r = await newClient(mpAgent, { name: 'Rep Created', visibility: 'teams', visibleTeamIds: [south.id] });
    expect(fields(r).visibleTeamIds).toMatch(/own teams/);
    r = await newClient(mpAgent, { name: 'Rep Created', visibility: 'employees', visibleEmployeeIds: [other.id] });
    expect(fields(r).visibleEmployeeIds).toBe('Choose employees from the list');
    r = await newClient(mpAgent, { name: 'Rep Created', visibility: 'teams', visibleTeamIds: [north.id] });
    expect(r.status).toBe(201);
    expect((r.body as ClientDTO).editable).toBe(true);
    expect((await mpAgent.put(`/api/v1/clients/${(r.body as ClientDTO).id}`, { ...base, name: 'Rep Renamed' })).status).toBe(200);
    expect(await names()).toContain('Rep Renamed');

    const opts = (await mpAgent.get('/api/v1/clients/options')).body as ClientOptionsDTO;
    expect(opts.teams.map((t) => t.name)).toEqual(['North']);
    expect(opts.employees.map((e) => e.name)).toEqual(['Rep Test']);

    // No delete or export permission.
    expect((await mpAgent.post('/api/v1/clients/bulk/delete', { ids: [everyone.id] })).status).toBe(403);
    expect((await mpAgent.get('/api/v1/clients.csv')).status).toBe(403);
  });

  it('moves clients to sites, skipping those without a position or with a taken Site ID', async () => {
    const { adminAgent, warehouse } = await setup();
    const a = ((await newClient(adminAgent, { name: 'Located', code: 'X-1', radius: 150 })).body as ClientDTO).id;
    const b = ((await newClient(adminAgent, { name: 'Unlocated', lat: null, lng: null })).body as ClientDTO).id;
    const c = ((await newClient(adminAgent, { name: 'Clash', code: 'S-9' })).body as ClientDTO).id;
    await adminAgent.post('/api/v1/sites', { name: 'Existing', code: 'S-9', lat: 18.4, lng: 73.7 });

    const r = await adminAgent.post('/api/v1/clients/bulk/move-to-site', { ids: [a, b, c], siteTypeId: warehouse.id });
    expect(r.status).toBe(200);
    const res = r.body as PlaceBulkResult;
    expect(res.done).toBe(1);
    expect(res.skipped).toEqual(expect.arrayContaining([{ name: 'Unlocated', reason: 'No map position' }, { name: 'Clash', reason: 'Site ID S-9 is already used' }]));
    const sites = ((await adminAgent.get('/api/v1/sites')).body as Paginated<SiteDTO>).data;
    expect(sites.find((s) => s.name === 'Located')).toMatchObject({ code: 'X-1', radius: 150, siteType: { name: 'Warehouse' }, contactNumber: '9000001234', countryCode: '+91' });
    const left = ((await adminAgent.get('/api/v1/clients')).body as Paginated<ClientDTO>).data.map((x) => x.name);
    expect(left).toEqual(['Clash', 'Unlocated']);
  });
});

describe('sites and geofences', () => {
  it('creates, edits, filters, converts both ways and guards site types in use', async () => {
    const { adminAgent, mpAgent, warehouse, company } = await setup();
    let r = await adminAgent.post('/api/v1/sites', { name: 'Depot' });
    expect(Object.keys(fields(r))).toEqual(expect.arrayContaining(['lat', 'lng']));
    r = await adminAgent.post('/api/v1/sites', { name: 'Depot', code: 'D-1', siteTypeId: warehouse.id, lat: 18.5, lng: 73.8, radius: 250 });
    expect(r.status).toBe(201);
    const depot = r.body as SiteDTO;
    expect(depot.siteType).toEqual({ id: warehouse.id, name: 'Warehouse' });
    expect(fields(await adminAgent.post('/api/v1/sites', { name: 'Dup', code: 'D-1', lat: 1, lng: 1 })).code).toMatch(/Already used/);
    await adminAgent.post('/api/v1/sites', { name: 'Shop', lat: 18.6, lng: 73.9 });
    r = await adminAgent.put(`/api/v1/sites/${depot.id}`, { name: 'Main Depot', code: 'D-1', siteTypeId: warehouse.id, lat: 18.5, lng: 73.8 });
    expect(r.body).toMatchObject({ name: 'Main Depot', radius: 100 });

    expect(((await adminAgent.get(`/api/v1/sites?siteTypeId=${warehouse.id}`)).body as Paginated<SiteDTO>).data.map((s) => s.name)).toEqual(['Main Depot']);
    expect(((await adminAgent.get('/api/v1/sites?sort=siteType:asc')).body as Paginated<SiteDTO>).total).toBe(2);
    expect(((await adminAgent.get('/api/v1/sites/map')).body as MapPointsDTO).points).toHaveLength(2);
    expect(((await mpAgent.get('/api/v1/sites/options')).body as { siteTypes: unknown[] }).siteTypes).toHaveLength(1);

    // Site type in use can't be deleted.
    r = await adminAgent.agent.delete(`/api/v1/settings/site-types/${warehouse.id}`).set('Origin', 'http://localhost:5173');
    expect(r.status).toBe(409);
    expect(r.body.error.message).toMatch(/1 site uses this site type/);

    // Site → geofence, then back.
    r = await adminAgent.post('/api/v1/sites/bulk/convert', { ids: [depot.id], purpose: 'restriction' });
    expect(r.body).toEqual({ done: 1, skipped: [] });
    const fences = ((await adminAgent.get('/api/v1/geofences')).body as Paginated<GeofenceDTO>).data;
    expect(fences).toEqual([expect.objectContaining({ name: 'Main Depot', purpose: 'restriction', radius: 100 })]);
    r = await adminAgent.post('/api/v1/geofences/bulk/convert', { ids: [fences[0]!.id], siteTypeId: null });
    expect(r.body.done).toBe(1);
    expect(((await adminAgent.get('/api/v1/geofences')).body as Paginated<GeofenceDTO>).total).toBe(0);
    expect(((await adminAgent.get('/api/v1/sites?search=main')).body as Paginated<SiteDTO>).data[0]).toMatchObject({ name: 'Main Depot', siteType: null, code: null });

    // Now unused (the deleted site was detached), the type can go.
    r = await adminAgent.agent.delete(`/api/v1/settings/site-types/${warehouse.id}`).set('Origin', 'http://localhost:5173');
    expect(r.status).toBe(204);
    expect(await prisma.siteType.count({ where: { companyId: company.id } })).toBe(0);
  });

  it('geofences: purpose validation, filter chips, CSV, delete; Marketing Person reads only what the role allows', async () => {
    const { adminAgent, mpAgent } = await setup();
    let r = await adminAgent.post('/api/v1/geofences', { name: 'Zone', lat: 18.5, lng: 73.8 });
    expect(fields(r).purpose).toBe('Choose a purpose');
    const zone = (await adminAgent.post('/api/v1/geofences', { name: 'Zone A', purpose: 'territory', lat: 18.5, lng: 73.8 })).body as GeofenceDTO;
    expect(zone.radius).toBe(300);
    await adminAgent.post('/api/v1/geofences', { name: 'Gate', purpose: 'notification', lat: 18.51, lng: 73.81, radius: 80 });
    expect((await adminAgent.get('/api/v1/geofences/counts')).body).toEqual({ all: 2, notification: 1, restriction: 0, territory: 1 });
    expect(((await adminAgent.get('/api/v1/geofences?purpose=notification')).body as Paginated<GeofenceDTO>).data.map((g) => g.name)).toEqual(['Gate']);
    expect(((await adminAgent.get('/api/v1/geofences?sort=radius:asc')).body as Paginated<GeofenceDTO>).data.map((g) => g.name)).toEqual(['Gate', 'Zone A']);
    const csv = await adminAgent.get('/api/v1/geofences.csv');
    expect(csv.text).toContain('Zone A,Territory');
    r = await adminAgent.put(`/api/v1/geofences/${zone.id}`, { name: 'Zone B', purpose: 'territory', lat: 18.5, lng: 73.8, radius: 900 });
    expect(r.body).toMatchObject({ name: 'Zone B', radius: 900 });

    // The Marketing Person can read geofences, but has no delete or export permission.
    expect(((await mpAgent.get('/api/v1/geofences')).body as Paginated<GeofenceDTO>).total).toBe(2);
    expect((await mpAgent.post('/api/v1/geofences/bulk/delete', { ids: [zone.id] })).status).toBe(403);
    expect((await mpAgent.get('/api/v1/sites.csv')).status).toBe(403);

    r = await adminAgent.post('/api/v1/geofences/bulk/delete', { ids: [zone.id] });
    expect(r.body).toEqual({ done: 1, skipped: [] });
    expect((await adminAgent.get(`/api/v1/geofences/${zone.id}`)).status).toBe(404);
  });

  it('requires the Clients & Sites module and refuses writes from API tokens', async () => {
    const { email } = await createUser({ role: 'ADMIN', modules: ['dashboard'] });
    const agent = await loginAs(email);
    expect((await agent.get('/api/v1/clients')).status).toBe(403);
    expect((await agent.get('/api/v1/sites')).status).toBe(403);

    const { adminAgent } = await setup();
    const key = (await adminAgent.post('/api/v1/settings/api-keys', { name: 'CRM sync', modules: ['clients'] })).body.key as string;
    const auth = { Authorization: `Bearer ${key}` };
    expect((await request(app).get('/api/v1/clients').set(auth)).status).toBe(200);
    expect((await request(app).get('/api/v1/geofences.csv').set(auth)).status).toBe(200);
    expect((await request(app).post('/api/v1/clients').set(auth).send(base)).status).toBe(403);
  });
});
