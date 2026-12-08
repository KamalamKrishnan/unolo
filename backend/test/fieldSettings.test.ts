import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  checkTemplateValues,
  DEFAULT_ATTENDANCE_SETTINGS,
  DEFAULT_LOCATION_SETTINGS,
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_ROLE_SCOPE,
  mapTemplateValues,
  ROLE_LABELS,
  type TemplateField,
} from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { runAutoPunchOut } from '../src/services/attendance/punchRules.js';
import { dispatchDue, retryDelayMs, sign } from '../src/services/integrations/webhooks.service.js';
import { publish } from '../src/services/integrations/bus.js';
import { createUser, loginAs, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const O = 'http://localhost:5173';

async function setup() {
  const { company, email } = await createUser({ role: 'ADMIN' });
  const hash = await hashPassword(PASSWORD);
  const mpRole = await prisma.role.create({
    data: { companyId: company.id, key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON },
  });
  const mpEmail = `fs${Date.now()}@example.com`;
  const mpUser = await prisma.user.create({ data: { companyId: company.id, roleId: mpRole.id, email: mpEmail, emailNormalized: mpEmail, name: 'Rep', passwordHash: hash } });
  const north = await prisma.team.create({ data: { companyId: company.id, name: 'North' } });
  const south = await prisma.team.create({ data: { companyId: company.id, name: 'South' } });
  const rep = await prisma.employee.create({
    data: { companyId: company.id, userId: mpUser.id, teamId: north.id, firstName: 'Rep', lastName: 'Test', email: 'rep@example.com', emailNormalized: 'rep@example.com', countryCode: '+91', phone: '9000000000', userCode: `fs${Date.now() % 1e6}` },
  });
  const api = async (mail: string) => {
    const b = await loginAs(mail);
    return {
      get: (url: string) => b.agent.get(`/api/v1${url}`),
      post: (url: string, data: object = {}) => b.agent.post(`/api/v1${url}`).set('Origin', O).send(data),
      put: (url: string, data: object) => b.agent.put(`/api/v1${url}`).set('Origin', O).send(data),
      del: (url: string) => b.agent.delete(`/api/v1${url}`).set('Origin', O),
    };
  };
  return { company, north, south, rep, A: await api(email), M: await api(mpEmail) };
}

describe('per-team settings', () => {
  it('lists defaults, saves, copies, validates and needs settings permissions', async () => {
    const { A, M, north, south } = await setup();
    const list = await A.get('/settings/attendance');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(2);
    expect(list.body[0]).toMatchObject({ saved: false, settings: DEFAULT_ATTENDANCE_SETTINGS });

    const rules = { punchInsideGeofence: true, blockEarlyPunchOut: false, autoPunchOutHours: 12, requireLocation: true };
    const saved = await A.put(`/settings/attendance/${north.id}`, rules);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ saved: true, settings: rules });
    expect((await A.put(`/settings/attendance/${north.id}`, { ...rules, autoPunchOutHours: 30 })).status).toBe(400);

    const copy = await A.post('/settings/attendance/copy', { fromTeamId: north.id, toTeamIds: [south.id] });
    expect(copy.body).toEqual({ copied: 1 });
    const after = await A.get('/settings/attendance');
    expect(after.body.every((r: { settings: object }) => JSON.stringify(r.settings) === JSON.stringify(rules))).toBe(true);

    expect((await A.put(`/settings/location-tracking/${north.id}`, { ...DEFAULT_LOCATION_SETTINGS, intervalSec: 45 })).status).toBe(400);
    expect((await A.put(`/settings/odometer/${north.id}`, { enabled: true, readingAtPunchIn: false, readingAtPunchOut: false, photoRequired: false, unit: 'km', maxDailyDistance: 100 })).status).toBe(400);

    expect((await M.get('/settings/attendance')).status).toBe(403);
    expect((await M.put(`/settings/attendance/${north.id}`, rules)).status).toBe(403);
  });

  it('device config reflects the caller team, and tracking off refuses location samples', async () => {
    const { A, M, north } = await setup();
    const cfg = await M.get('/tracking/config');
    expect(cfg.status).toBe(200);
    expect(cfg.body.location).toEqual(DEFAULT_LOCATION_SETTINGS);
    await A.put(`/settings/location-tracking/${north.id}`, { ...DEFAULT_LOCATION_SETTINGS, trackingEnabled: false });
    expect((await M.get('/tracking/config')).body.location.trackingEnabled).toBe(false);
    const pings = [{ recordedAt: new Date().toISOString(), lat: 12.97, lng: 77.59 }];
    expect((await M.post('/tracking/locations', { pings })).status).toBe(400);
  });
});

describe('attendance rules on punches', () => {
  it('requires location and a restriction geofence when configured', async () => {
    const { A, M, company, north, rep } = await setup();
    await A.put(`/settings/attendance/${north.id}`, { punchInsideGeofence: true, blockEarlyPunchOut: false, autoPunchOutHours: null, requireLocation: true });
    await prisma.geofence.create({ data: { companyId: company.id, name: 'Office', purpose: 'restriction', lat: 12.9716, lng: 77.5946, radius: 200 } });
    const at = new Date(Date.now() - 30 * 60_000).toISOString();
    expect((await M.post('/attendance/device/punch', { employeeId: rep.id, type: 'IN', occurredAt: at })).status).toBe(400);
    expect((await M.post('/attendance/device/punch', { employeeId: rep.id, type: 'IN', occurredAt: at, lat: 13.2, lng: 77.9 })).status).toBe(400);
    expect((await M.post('/attendance/device/punch', { employeeId: rep.id, type: 'IN', occurredAt: at, lat: 12.9717, lng: 77.5947 })).status).toBe(201);
  });

  it('auto punch-out closes punches left open past the limit', async () => {
    const { A, company, north, rep } = await setup();
    await A.put(`/settings/attendance/${north.id}`, { ...DEFAULT_ATTENDANCE_SETTINGS, autoPunchOutHours: 2 });
    const inAt = new Date(Date.now() - 3 * 3_600_000);
    await prisma.punchEvent.create({ data: { companyId: company.id, employeeId: rep.id, type: 'IN', occurredAt: inAt, source: 'simulator' } });
    expect(await runAutoPunchOut()).toBe(1);
    const out = await prisma.punchEvent.findFirst({ where: { employeeId: rep.id, type: 'OUT' } });
    expect(out?.source).toBe('auto');
    expect(out?.occurredAt.getTime()).toBe(inAt.getTime() + 2 * 3_600_000);
    expect(await runAutoPunchOut()).toBe(0);
  });
});

describe('compliance limit', () => {
  it('saves the limit within bounds', async () => {
    const { A } = await setup();
    expect((await A.get('/settings/compliance')).body).toEqual({ badDaysLimit: 3 });
    expect((await A.put('/settings/compliance', { badDaysLimit: 0 })).status).toBe(400);
    expect((await A.put('/settings/compliance', { badDaysLimit: 5 })).body).toEqual({ badDaysLimit: 5 });
    expect((await A.get('/dashboard/compliance')).body.badDaysLimit).toBe(5);
  });
});

describe('client templates', () => {
  const fields = [
    { key: 'gst', label: 'GST number', type: 'text', required: true },
    { key: 'size', label: 'Store size', type: 'dropdown', options: ['Small', 'Large'] },
  ];

  it('value checks and mapping helper', () => {
    const f = fields.map((x) => ({ required: false, options: [], ...x })) as TemplateField[];
    expect(checkTemplateValues(f, {}).errors).toEqual({ 'values.gst': 'GST number is required' });
    expect(checkTemplateValues(f, { gst: 'X1', size: 'Huge' }).errors).toHaveProperty('values.size');
    expect(mapTemplateValues({ tax: 'gst' }, { gst: 'X1', size: 'Small' })).toEqual({ tax: 'X1' });
  });

  it('CRUD, client values, convert through a mapping, delete guard', async () => {
    const { A } = await setup();
    const t1 = await A.post('/settings/client-templates', { name: 'Retail', fields });
    expect(t1.status).toBe(201);
    expect((await A.post('/settings/client-templates', { name: 'retail', fields })).status).toBe(400);
    const t2 = await A.post('/settings/client-templates', { name: 'Wholesale', fields: [{ key: 'tax', label: 'Tax ID', type: 'text', required: true }] });

    const base = { name: 'Acme Stores', contactName: 'Pat Doe' };
    expect((await A.post('/clients', { ...base, templateId: t1.body.id, templateValues: {} })).status).toBe(400);
    const client = await A.post('/clients', { ...base, templateId: t1.body.id, templateValues: { gst: 'G-1', size: 'Small' } });
    expect(client.status).toBe(201);
    expect(client.body.template).toEqual({ id: t1.body.id, name: 'Retail' });

    // Edit without templateId keeps the template.
    const kept = await A.put(`/clients/${client.body.id}`, { ...base, description: 'x' });
    expect(kept.body.templateValues).toEqual({ gst: 'G-1', size: 'Small' });

    expect((await A.post(`/clients/${client.body.id}/convert-template`, { targetTemplateId: t2.body.id })).status).toBe(400);
    const m = await A.post('/settings/client-templates/mappings', { sourceTemplateId: t1.body.id, targetTemplateId: t2.body.id, fieldMap: { tax: 'gst' } });
    expect(m.status).toBe(201);
    expect(m.body.unmapped).toEqual([]);
    const conv = await A.post(`/clients/${client.body.id}/convert-template`, { targetTemplateId: t2.body.id });
    expect(conv.status).toBe(200);
    expect(conv.body).toMatchObject({ template: { id: t2.body.id }, templateValues: { tax: 'G-1' } });

    expect((await A.del(`/settings/client-templates/${t2.body.id}`)).status).toBe(409);
    expect((await A.del(`/settings/client-templates/${t1.body.id}`)).status).toBe(200);
    expect(await prisma.clientTemplateMapping.count()).toBe(0);
  });
});

describe('webhooks', () => {
  let server: Server | undefined;
  afterAll(() => server?.close());

  it('signs deliveries, retries failures and replays', async () => {
    const received: { headers: IncomingMessage['headers']; body: string }[] = [];
    let answer = 500;
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.statusCode = answer;
        res.end();
      });
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;

    const { A, M, company, rep } = await setup();
    expect((await A.post('/settings/integrations/webhooks', { name: 'Bad', url: 'ftp://x', events: ['order.placed'] })).status).toBe(400);
    expect((await M.get('/settings/integrations/webhooks')).status).toBe(403);
    const created = await A.post('/settings/integrations/webhooks', { name: 'ERP', url, events: ['leave.submitted'] });
    expect(created.status).toBe(201);
    expect(created.body.secret).toMatch(/^whsec_/);
    expect((await A.get('/settings/integrations/webhooks')).body[0]).not.toHaveProperty('secret');

    const test = await A.post(`/settings/integrations/webhooks/${created.body.id}/test`);
    expect(test.body).toMatchObject({ status: 'failed', responseStatus: 500, attempts: 1 });
    const sig = String(received[0]!.headers['x-fieldops-signature']);
    const t = Number(/t=(\d+)/.exec(sig)![1]);
    expect(sig).toBe(`t=${t},v1=${sign(created.body.secret, t, received[0]!.body)}`);

    await publish({ companyId: company.id, event: 'leave.submitted', entity: { name: 'leave', id: rep.id }, employee: { id: rep.id, firstName: 'Rep', lastName: 'Test', internalId: null }, summary: 'Casual leave' });
    await new Promise((r) => setTimeout(r, 300));
    const log = await prisma.integrationLog.findFirstOrThrow({ where: { event: 'leave.submitted' } });
    expect(log).toMatchObject({ status: 'pending', attempts: 1 });
    expect(log.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + retryDelayMs(1) - 5_000);

    answer = 204;
    await dispatchDue(new Date(Date.now() + retryDelayMs(1) + 1_000));
    expect(await prisma.integrationLog.findUniqueOrThrow({ where: { id: log.id } })).toMatchObject({ status: 'succeeded', attempts: 2 });

    const replay = await A.post(`/settings/integrations/logs/${log.id}/replay`);
    expect(replay.body).toMatchObject({ status: 'succeeded', replayed: true });
    expect(replay.body.eventId).not.toBe(log.eventId);
    const logs = await A.get('/settings/integrations/logs?status=succeeded');
    expect(logs.body.total).toBe(2);

    const catalog = await A.get('/settings/integrations');
    expect(catalog.body.every((i: { status: string }) => i.status === 'not_configured')).toBe(true);
  });
});

describe('communication rules', () => {
  it('rejects unavailable channels and records email to the development mail log', async () => {
    const { A, company, rep } = await setup();
    expect((await A.post('/settings/communication/rules', { recipient: 'employee', event: 'leave.approved', channel: 'sms' })).status).toBe(400);
    expect((await A.post('/settings/communication/rules', { recipient: 'custom', event: 'leave.approved', channel: 'email' })).status).toBe(400);
    const rule = await A.post('/settings/communication/rules', { recipient: 'employee', event: 'leave.approved', channel: 'email' });
    expect(rule.status).toBe(201);
    expect((await A.get('/settings/communication')).body.emailTransport).toBe('log');

    await publish({ companyId: company.id, event: 'leave.approved', entity: { name: 'leave', id: rep.id }, employee: { id: rep.id, firstName: 'Rep', lastName: 'Test', internalId: null }, summary: 'Casual leave' });
    const logs = await A.get('/settings/communication/logs');
    expect(logs.body.data[0]).toMatchObject({ status: 'logged', to: 'rep@example.com', subject: 'Leave approved: Rep Test' });
  });
});
