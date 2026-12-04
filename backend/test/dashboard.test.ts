import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, ROLE_LABELS, type ComplianceDTO, type DashboardOverviewDTO, type TimelineDTO, type WorkingHoursDTO } from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { addDays, dbDate, localDateKey, localDayBounds, zonedTimeToUtc } from '../src/utils/dates.js';
import { haversineM, segment, type Sample } from '../src/services/dashboard/geo.js';
import { createUser, loginAs, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const TZ = 'Asia/Kolkata';
const today = () => localDateKey(new Date(), TZ);
const min = (n: number) => n * 60_000;

async function setup() {
  const { company, user: admin, email } = await createUser({ role: 'ADMIN' });
  await prisma.company.update({ where: { id: company.id }, data: { timezone: TZ } });
  const mpRole = await prisma.role.create({
    data: { companyId: company.id, key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON },
  });
  const mpEmail = `rep${Date.now()}@example.com`;
  const mpUser = await prisma.user.create({ data: { companyId: company.id, roleId: mpRole.id, email: mpEmail, emailNormalized: mpEmail, name: 'Rep', passwordHash: await hashPassword(PASSWORD) } });
  const team = await prisma.team.create({ data: { companyId: company.id, name: 'North' } });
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
        userCode: `d${++n}${first.toLowerCase()}`.slice(0, 12),
        joiningDate: dbDate('2024-01-01'),
        ...extra,
      },
    });
  const rep = await emp('Rep', { userId: mpUser.id, teamId: team.id });
  const other = await emp('Other');
  await prisma.shift.create({ data: { companyId: company.id, name: 'General', startTime: '09:00', endTime: '18:00', isDefault: true } });
  return { company, admin, rep, other, team, adminAgent: await loginAs(email), mpAgent: await loginAs(mpEmail) };
}

/* ------------------------------------------------------------------ */

describe('timeline geometry', () => {
  const t0 = new Date('2026-01-05T03:00:00Z');
  const at = (m: number) => new Date(t0.getTime() + min(m));
  const A = { lat: 18.5, lng: 73.8 };
  const B = { lat: 18.518, lng: 73.8 }; // ~2.0 km north
  const s = (m: number, p: { lat: number; lng: number }, extra: Partial<Sample> = {}): Sample => ({ at: at(m), ...p, battery: 80, gpsOn: true, address: null, ...extra });

  it('finds halts, travel between them, gaps and GPS-off time', () => {
    const samples: Sample[] = [
      // halt at A 0–20 (5 samples within a few metres)
      ...[0, 5, 10, 15, 20].map((m) => s(m, { lat: A.lat + (m % 10) * 1e-5, lng: A.lng }, { address: 'Site A' })),
      // travel to B 25–35
      s(25, { lat: 18.506, lng: 73.8 }),
      s(30, { lat: 18.512, lng: 73.8 }),
      // halt at B 35–50
      ...[35, 40, 45, 50].map((m) => s(m, B)),
      // 30 minutes with no samples, then GPS switched off for 10 minutes
      s(80, B),
      s(85, B, { gpsOn: false }),
      s(90, B, { gpsOn: false }),
    ];
    const r = segment(samples);
    expect(r.segments.map((x) => x.kind)).toEqual(['halt', 'travel', 'halt', 'gap']);
    const [h1, tr, h2, gap] = r.segments as [Extract<(typeof r.segments)[number], { kind: 'halt' }>, Extract<(typeof r.segments)[number], { kind: 'travel' }>, Extract<(typeof r.segments)[number], { kind: 'halt' }>, Extract<(typeof r.segments)[number], { kind: 'gap' }>];
    expect(h1.address).toBe('Site A');
    expect(h1.end).toEqual(at(20));
    expect(tr.start).toEqual(at(20));
    expect(tr.end).toEqual(at(35));
    expect(tr.distanceM).toBeGreaterThan(1950);
    expect(tr.distanceM).toBeLessThan(2050);
    expect(h2.start).toEqual(at(35));
    // The 30-minute silence and the GPS-off samples merge into one untracked gap.
    expect(gap.start).toEqual(at(50));
    expect(gap.end).toEqual(at(90));
    expect(gap.gpsOff).toBe(true);
    expect(r.trackedMinutes).toBe(50);
    expect(Math.round(r.distanceM)).toBe(Math.round(tr.distanceM));
  });

  it('ignores impossible jumps and short drift', () => {
    const jump = segment([s(0, A), s(5, { lat: 19.5, lng: 73.8 }), s(10, A)]); // 110 km in 5 minutes
    expect(jump.distanceM).toBe(0);
    const drift = segment([s(0, A), s(2, { lat: A.lat + 0.0003, lng: A.lng })]);
    expect(drift.segments).toEqual([]);
    expect(haversineM(A, B)).toBeCloseTo(2001.5, 0);
  });
});

describe('tracking uploads', () => {
  it('stores own samples once, refuses stale or future ones, and only all-scope callers may upload for others', async () => {
    const { rep, other, adminAgent, mpAgent } = await setup();
    const now = Date.now();
    const pings = [
      { recordedAt: new Date(now - min(10)).toISOString(), lat: 18.5, lng: 73.8, battery: 77 },
      { recordedAt: new Date(now - min(5)).toISOString(), lat: 18.501, lng: 73.8, battery: 76, address: 'Demo Site 3' },
      { recordedAt: new Date(now + min(10)).toISOString(), lat: 18.5, lng: 73.8 },
      { recordedAt: new Date(now - 8 * 86_400_000).toISOString(), lat: 18.5, lng: 73.8 },
    ];
    const first = await mpAgent.post('/api/v1/tracking/locations', { pings });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ accepted: 2, duplicates: 0, rejected: 2 });
    const again = await mpAgent.post('/api/v1/tracking/locations', { pings: pings.slice(0, 2) });
    expect(again.body).toEqual({ accepted: 0, duplicates: 2, rejected: 0 });
    expect(await prisma.locationPing.count({ where: { employeeId: rep.id } })).toBe(2);

    expect((await mpAgent.post('/api/v1/tracking/locations', { employeeId: other.id, pings: pings.slice(0, 1) })).status).toBe(404);
    // The admin login has no employee record of its own.
    expect((await adminAgent.post('/api/v1/tracking/locations', { pings: pings.slice(0, 1) })).status).toBe(400);
    expect((await adminAgent.post('/api/v1/tracking/locations', { employeeId: other.id, pings: pings.slice(0, 1) })).body.accepted).toBe(1);
    const bad = await mpAgent.post('/api/v1/tracking/locations', { pings: [{ recordedAt: 'yesterday', lat: 200, lng: 0 }] });
    expect(bad.status).toBe(400);
  });
});

describe('live status and overview', () => {
  it('shows punch state, last position, inactivity, staffing and teams, scoped to the caller', async () => {
    const { company, rep, other, adminAgent, mpAgent } = await setup();
    const now = Date.now();
    const dayStart = localDayBounds(today(), TZ).start.getTime();
    const inAt = new Date(Math.max(dayStart + min(1), now - min(120)));
    for (const e of [rep, other])
      await prisma.punchEvent.create({ data: { companyId: company.id, employeeId: e.id, type: 'IN', occurredAt: inAt, source: e === rep ? 'mobile' : 'manual', lat: 18.5, lng: 73.8, address: 'Punch site' } });
    const pingAt = new Date(Math.max(inAt.getTime() + 1000, now - min(5)));
    await prisma.locationPing.create({ data: { companyId: company.id, employeeId: rep.id, recordedAt: pingAt, lat: 18.51, lng: 73.81, battery: 64, address: 'Demo Site 9' } });

    const res = await adminAgent.get('/api/v1/dashboard/overview');
    expect(res.status).toBe(200);
    const d = res.body as DashboardOverviewDTO;
    expect(d.totals).toMatchObject({ employees: 2, punchedIn: 2, punchedOut: 0, notPunched: 0 });
    const r = d.rows.find((x) => x.employee.id === rep.id)!;
    expect(r).toMatchObject({ state: 'in', inactive: false, punchSource: 'mobile', team: 'North', phone: '+91 9000000000' });
    expect(r.lastLocation).toMatchObject({ source: 'ping', lat: 18.51, battery: 64, address: 'Demo Site 9', gpsOn: true });
    const o = d.rows.find((x) => x.employee.id === other.id)!;
    expect(o.lastLocation).toMatchObject({ source: 'punch', address: 'Punch site' });
    // Punched in without any location since (unless the day started under 30 minutes ago).
    if (now - inAt.getTime() > min(31)) {
      expect(o.inactive).toBe(true);
      expect(d.totals.inactive).toBe(1);
    }
    expect(d.staffing.present).toBe(2);
    expect(d.teams.map((t) => [t.team, t.total, t.punchedIn])).toEqual([
      ['North', 1, 1],
      ['No team', 1, 1],
    ]);

    const mine = (await mpAgent.get('/api/v1/dashboard/live')).body;
    expect(mine.rows.map((x: { employee: { id: string } }) => x.employee.id)).toEqual([rep.id]);

    const csv = await adminAgent.get('/api/v1/dashboard/attendance-status.csv');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-disposition']).toMatch(/attendance-status-\d{4}-\d{2}-\d{2}\.csv/);
    expect(csv.text).toContain('Rep Test');
    expect(csv.text).toContain('Demo Site 9');
    expect((await mpAgent.get('/api/v1/dashboard/attendance-status.csv')).status).toBe(403);
  });
});

describe('timeline', () => {
  it("builds a day's punches, halts and travel with metrics; refuses future days and other people's timelines", async () => {
    const { company, rep, other, adminAgent, mpAgent } = await setup();
    const day = addDays(today(), -1);
    const t = (hhmm: string) => zonedTimeToUtc(day, hhmm, TZ);
    await prisma.punchEvent.createMany({
      data: [
        { companyId: company.id, employeeId: rep.id, type: 'IN', occurredAt: t('07:58'), source: 'mobile', lat: 18.5, lng: 73.8, address: 'Office' },
        { companyId: company.id, employeeId: rep.id, type: 'OUT', occurredAt: t('09:30'), source: 'mobile', lat: 18.518, lng: 73.8, address: 'Client B' },
      ],
    });
    const pts: [string, number][] = [
      ['08:00', 18.5], ['08:05', 18.5], ['08:10', 18.5], ['08:15', 18.5], ['08:20', 18.5],
      ['08:25', 18.506], ['08:30', 18.512],
      ['08:35', 18.518], ['08:40', 18.518], ['08:45', 18.518], ['08:50', 18.518],
    ];
    await prisma.locationPing.createMany({ data: pts.map(([hm, lat]) => ({ companyId: company.id, employeeId: rep.id, recordedAt: t(hm), lat, lng: 73.8, battery: 70 })) });
    await prisma.deviceReport.create({ data: { companyId: company.id, employeeId: rep.id, date: dbDate(day), appVersion: '3.4.1', manufacturer: 'Acme', model: 'X1', appSettingsOk: true, locationSettingsOk: true, reportedAt: t('08:00') } });

    const res = await adminAgent.get(`/api/v1/dashboard/timeline?employeeId=${rep.id}&date=${day}`);
    expect(res.status).toBe(200);
    const d = res.body as TimelineDTO;
    expect(d.events.map((e) => (e.kind === 'punch' ? `punch-${e.type}` : e.kind))).toEqual(['punch-IN', 'halt', 'travel', 'halt', 'punch-OUT']);
    expect(d.metrics).toMatchObject({ attendanceMinutes: 92, trackedMinutes: 50, distanceKm: 2, samples: 11 });
    expect(d.events[1]).toMatchObject({ start: { time: '08:00' }, end: { time: '08:20' }, minutes: 20 });
    expect(d.path).toHaveLength(11);
    expect(d.device).toMatchObject({ appVersion: '3.4.1', manufacturer: 'Acme', appSettingsOk: true });

    expect((await adminAgent.get(`/api/v1/dashboard/timeline?employeeId=${rep.id}&date=${addDays(today(), 1)}`)).status).toBe(400);
    expect((await mpAgent.get(`/api/v1/dashboard/timeline?employeeId=${other.id}&date=${day}`)).status).toBe(404);
    expect((await mpAgent.get(`/api/v1/dashboard/timeline?employeeId=${rep.id}&date=${day}`)).status).toBe(200);

    const wh = (await adminAgent.get(`/api/v1/dashboard/working-hours?month=${day.slice(0, 7)}`)).body as WorkingHoursDTO;
    expect(wh.days.find((x) => x.date === day)).toEqual({ date: day, avgHours: 1.5, employees: 1 });
    const nextMonth = addDays(`${today().slice(0, 7)}-01`, 32).slice(0, 7);
    expect((await adminAgent.get(`/api/v1/dashboard/working-hours?month=${nextMonth}`)).status).toBe(400);
  });
});

describe('compliance', () => {
  it('merges phone reports per day, counts bad settings yesterday, and sends reminders with a cool-down', async () => {
    const { rep, other, adminAgent, mpAgent } = await setup();
    const yesterdayNoon = zonedTimeToUtc(addDays(today(), -1), '12:00', TZ).toISOString();
    expect((await mpAgent.post('/api/v1/tracking/device-status', { reportedAt: yesterdayNoon, appVersion: '3.4.1', manufacturer: 'Acme', model: 'X1', issues: ['location_permission'] })).status).toBe(200);
    await mpAgent.post('/api/v1/tracking/device-status', { appVersion: '3.4.2', issues: [] });
    const merged = await mpAgent.post('/api/v1/tracking/device-status', { issues: ['battery_optimisation'] });
    // Today: the later report's problem sticks; the version comes from the latest report that sent one.
    expect(merged.body).toMatchObject({ appSettingsOk: false, locationSettingsOk: true, issues: ['battery_optimisation'], appVersion: '3.4.2', manufacturer: null });
    expect((await mpAgent.post('/api/v1/tracking/device-status', { issues: ['not_a_thing'] })).status).toBe(400);

    const c = (await adminAgent.get('/api/v1/dashboard/compliance')).body as ComplianceDTO;
    expect(c).toMatchObject({ badApp: 0, badLocation: 1 });
    expect(c.days).toHaveLength(7);
    const row = c.rows.find((r) => r.employee.id === rep.id)!;
    expect(row).toMatchObject({ appVersion: '3.4.2', appSetting: 'bad', locationSetting: 'good' });
    expect(row.days.at(-2)).toMatchObject({ app: 'good', location: 'bad', issues: ['location_permission'] });
    expect(c.rows.find((r) => r.employee.id === other.id)).toMatchObject({ appSetting: 'none', locationSetting: 'none' });
    const onlyBad = (await adminAgent.get('/api/v1/dashboard/compliance?filter=bad_location')).body as ComplianceDTO;
    expect(onlyBad.rows.map((r) => r.employee.id)).toEqual([rep.id]);

    const sent = await adminAgent.post('/api/v1/dashboard/compliance/notify', { employeeIds: [rep.id, other.id], kind: 'location' });
    expect(sent.body).toEqual({ sent: 2, skipped: 0 });
    expect((await adminAgent.post('/api/v1/dashboard/compliance/notify', { employeeIds: [rep.id], kind: 'location' })).body).toEqual({ sent: 0, skipped: 1 });
    expect((await mpAgent.post('/api/v1/dashboard/compliance/notify', { employeeIds: [rep.id], kind: 'app' })).status).toBe(403);
    expect(((await adminAgent.get('/api/v1/dashboard/compliance')).body as ComplianceDTO).rows.every((r) => r.lastNotifiedAt)).toBe(true);

    const inbox = await mpAgent.get('/api/v1/tracking/notifications');
    expect(inbox.body).toHaveLength(1);
    expect(inbox.body[0]).toMatchObject({ kind: 'compliance_location', title: 'Please check your location settings', readAt: null });
    expect(inbox.body[0].body).toContain('Allow all the time');
    const read = await mpAgent.post(`/api/v1/tracking/notifications/${inbox.body[0].id}/read`);
    expect(read.body.readAt).not.toBeNull();
    expect((await adminAgent.get('/api/v1/tracking/notifications')).status).toBe(400);
  });
});
