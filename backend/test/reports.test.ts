import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, ROLE_LABELS, type CustomReportsDTO, type ReportDef, type ReportRunDTO, type ReportScheduleDTO } from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { addDays, localDateKey, zonedTimeToUtc } from '../src/utils/dates.js';
import { columnLetter, toXlsx } from '../src/utils/xlsx.js';
import { cleanUpRuns, executeSchedule, nextRunAfter, runDueSchedules } from '../src/services/reports/schedules.service.js';
import { createUser, loginAs, PASSWORD, resetDb } from './helpers.js';
import { fromSerial, readSheet } from './xlsx-reader.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

type Agent = Awaited<ReturnType<typeof loginAs>>;
const TZ = 'Asia/Kolkata';
const at = (day: string, hhmm: string) => zonedTimeToUtc(day, hhmm, TZ);
const today = () => localDateKey(new Date(), TZ);
const fields = (res: { body: { error?: { fields?: Record<string, string> } } }) => res.body.error?.fields ?? {};

/** A fixed past week, Monday 2026-11-02 to Sunday 2026-11-08. */
const MON = '2026-11-02';
const SUN = '2026-11-08';

/** Minimal CSV parser (quotes, doubled quotes, CRLF, BOM). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') continue;
    else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

const binary = (a: Agent, url: string) =>
  a.agent
    .get(url)
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });

async function csv(a: Agent, query: string) {
  const res = await a.get(`/api/v1/reports/download?format=csv&${query}`);
  return { res, rows: res.status === 200 ? parseCsv(res.text) : [] };
}

async function setup() {
  const { company, email, user: admin } = await createUser({ role: 'ADMIN' });
  const role = (data: { key?: string; name: string; permissions: string[]; scope: string }) => prisma.role.create({ data: { companyId: company.id, ...data } });
  const mpRole = await role({ key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON });
  const viewerRole = await role({ name: 'Attendance Viewer', permissions: ['reports:view', 'reports:export', 'attendance:view'], scope: 'all' });
  const noReportsRole = await role({ name: 'No Reports', permissions: ['attendance:view'], scope: 'all' });
  const user = async (name: string, roleId: string) => {
    const mail = `${name.split(' ')[0]!.toLowerCase()}${Math.random().toString(36).slice(2, 7)}@example.com`;
    return { mail, user: await prisma.user.create({ data: { companyId: company.id, roleId, email: mail, emailNormalized: mail, name, passwordHash: await hashPassword(PASSWORD) } }) };
  };
  const mp = await user('Rep User', mpRole.id);
  const viewer = await user('Vera Viewer', viewerRole.id);
  const noReports = await user('Nora None', noReportsRole.id);
  const north = await prisma.team.create({ data: { companyId: company.id, name: 'North' } });
  const south = await prisma.team.create({ data: { companyId: company.id, name: 'South' } });
  let n = 0;
  const emp = (first: string, extra: object = {}) =>
    prisma.employee.create({
      data: { companyId: company.id, firstName: first, lastName: 'Test', email: `${first.toLowerCase()}@example.com`, emailNormalized: `${first.toLowerCase()}@example.com`, countryCode: '+91', phone: '9000000000', userCode: `e${++n}${first.toLowerCase()}`.slice(0, 12), ...extra },
    });
  const rep = await emp('Rep', { userId: mp.user.id, teamId: north.id, internalId: 'EMP-REP' });
  const junior = await emp('Junior', { teamId: north.id, reportingManagerId: mp.user.id });
  const other = await emp('Other', { teamId: south.id });
  const travel = await prisma.expenseCategory.create({ data: { companyId: company.id, name: 'Travel' } });
  return { company, admin, mp, rep, junior, other, north, south, travel, adminAgent: await loginAs(email), mpAgent: await loginAs(mp.mail), viewerAgent: await loginAs(viewer.mail), noReportsAgent: await loginAs(noReports.mail) };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const punch = (s: Setup, employeeId: string, type: 'IN' | 'OUT', day: string, hhmm: string) =>
  prisma.punchEvent.create({ data: { companyId: s.company.id, employeeId, type, occurredAt: at(day, hhmm), source: 'mobile', address: 'Depot, Sample Road', lat: 12.97, lng: 77.59 } });

const claim = (s: Setup, employeeId: string, teamId: string, data: { date: string; claimed: string; status: string; approved?: string; description?: string; paidOn?: string }) =>
  prisma.expenseClaim.create({
    data: {
      companyId: s.company.id,
      employeeId,
      teamId,
      categoryId: s.travel.id,
      expenseDate: new Date(`${data.date}T00:00:00Z`),
      description: data.description ?? 'Bus to depot',
      claimed: data.claimed,
      approved: data.approved ?? null,
      lastApproved: data.approved ?? null,
      status: data.status,
      submittedAt: at(data.date, '19:00'),
      paidOn: data.paidOn ? new Date(`${data.paidOn}T00:00:00Z`) : null,
      paidReference: data.paidOn ? 'NEFT-1' : null,
    },
  });

/* ------------------------------------------------------------------ */

describe('xlsx writer', () => {
  it('writes typed cells that read back exactly, with escaped text and a bold header', () => {
    const buf = toXlsx('Claims: Nov/Dec', [
      { header: 'Name', type: 'text' },
      { header: 'Count', type: 'integer' },
      { header: 'Amount', type: 'money' },
      { header: 'Date', type: 'date' },
      { header: 'At', type: 'datetime' },
      { header: 'Hours', type: 'hours' },
    ], [
      ['A & B <x> "q"', 3, '1234.50', '2026-12-01', '2026-12-01 09:05', 7.25],
      ['=SUM(A1)', null, '0.10', '2026-02-28', '2026-12-31 23:59', 0],
    ]);
    const rows = readSheet(buf);
    expect(rows[0]!.A).toEqual({ value: 'Name', style: 1 });
    expect(rows[1]!.A!.value).toBe('A & B <x> "q"');
    expect(rows[1]!.B).toEqual({ value: 3, style: 6 });
    expect(rows[1]!.C).toEqual({ value: 1234.5, style: 4 });
    expect(fromSerial(rows[1]!.D!.value as number)).toBe('2026-12-01');
    expect(fromSerial(rows[1]!.E!.value as number)).toBe('2026-12-01 09:05');
    expect(rows[1]!.F).toEqual({ value: 7.25, style: 5 });
    // Formula-looking text stays text (inline string), and empty cells are left out.
    expect(rows[2]!.A!.value).toBe('=SUM(A1)');
    expect(rows[2]!.B).toBeUndefined();
    expect(fromSerial(rows[2]!.D!.value as number)).toBe('2026-02-28');
    expect([columnLetter(0), columnLetter(25), columnLetter(26), columnLetter(701), columnLetter(702)]).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA']);
  });
});

describe('catalogue and access', () => {
  it('lists the reports each caller may use and refuses the rest on the server', async () => {
    const s = await setup();
    const all = (await s.adminAgent.get('/api/v1/reports/catalogue')).body as ReportDef[];
    expect(all).toHaveLength(15);
    expect(all.find((r) => r.key === 'photos-archive')!.unavailable).toMatch(/not stored yet/);
    expect(all.find((r) => r.key === 'targets')!.unavailable).toMatch(/Targets module/);

    // A role with Attendance only sees the attendance reports and can't download others.
    const viewer = (await s.viewerAgent.get('/api/v1/reports/catalogue')).body as ReportDef[];
    expect(viewer.map((r) => r.key)).toEqual(['attendance-summary', 'attendance-details', 'punch-details']);
    expect((await s.viewerAgent.get(`/api/v1/reports/download?report=expense-claims&from=${MON}&to=${SUN}`)).status).toBe(403);
    expect((await s.noReportsAgent.get('/api/v1/reports/catalogue')).status).toBe(403);

    // The Marketing Person has reports on their modules.
    const mp = (await s.mpAgent.get('/api/v1/reports/catalogue')).body as ReportDef[];
    expect(mp.map((r) => r.key)).toContain('expense-claims');

    // A module switched off hides its reports.
    const { email } = await createUser({ role: 'ADMIN', modules: ['attendance', 'reports', 'organization', 'settings'] });
    const narrow = await loginAs(email);
    expect(((await narrow.get('/api/v1/reports/catalogue')).body as ReportDef[]).map((r) => r.module)).toEqual(['attendance', 'attendance', 'attendance']);
    expect((await narrow.get(`/api/v1/reports/download?report=orders&from=${MON}&to=${SUN}`)).status).toBe(403);
  });

  it('validates the report, period, statuses and format', async () => {
    const s = await setup();
    const get = (q: string) => s.adminAgent.get(`/api/v1/reports/download?${q}`);
    expect(fields(await get(`report=nope&from=${MON}&to=${SUN}`))).toEqual({ report: 'Choose a report' });
    expect(fields(await get(`report=photos-archive&from=${MON}&to=${SUN}`)).report).toMatch(/not stored yet/);
    expect(fields(await get(`report=location-details&from=2026-11-01&to=${SUN}`))).toEqual({ to: 'Choose at most 7 days for this report' });
    expect(fields(await get(`report=orders&from=${SUN}&to=${MON}`))).toEqual({ to: 'End date must be on or after the start date' });
    expect(fields(await get(`report=expense-claims&from=${MON}&to=${SUN}&status=lost`))).toEqual({ status: 'Choose statuses from the list' });
    expect(fields(await get(`report=attendance-summary&from=${MON}&to=${SUN}&status=pending`))).toEqual({ status: 'This report has no status filter' });
    expect(fields(await get(`report=orders&from=${MON}&to=${SUN}&format=pdf`)).format).toBeDefined();
    expect(fields(await get(`report=orders&from=x&to=${SUN}`)).from).toBe('Use a valid date');
    // An empty report still has its header row.
    const empty = await csv(s.adminAgent, `report=orders&from=${MON}&to=${SUN}`);
    expect(empty.res.headers['content-disposition']).toBe(`attachment; filename="order-reports-${MON}-to-${SUN}.csv"`);
    expect(empty.rows).toEqual([['Date', 'Order Invoice Number', 'Employee Name', 'Employee ID', 'Team', 'Client Name', 'Number of SKUs', 'Quantity', 'Sub Total', 'Discount', 'Tax', 'Total Order Amount', 'Collection Amount', 'Balance Due', 'Order Status']]);
  });
});

describe('attendance reports', () => {
  async function week(s: Setup) {
    await punch(s, s.rep.id, 'IN', '2026-11-03', '09:00');
    await punch(s, s.rep.id, 'OUT', '2026-11-03', '18:00');
    // Two hours of an eight-hour default day: a half day.
    await punch(s, s.rep.id, 'IN', '2026-11-04', '09:00');
    await punch(s, s.rep.id, 'OUT', '2026-11-04', '11:00');
    await punch(s, s.other.id, 'IN', '2026-11-03', '10:00');
  }

  it('summarises days and hours per employee, within the caller’s scope and filters', async () => {
    const s = await setup();
    await week(s);
    const admin = await csv(s.adminAgent, `report=attendance-summary&from=${MON}&to=${SUN}`);
    expect(admin.rows[0]).toEqual(['Employee Name', 'Employee ID', 'Team', 'Designation', 'Days', 'Present', 'Half Day', 'Absent', 'On Leave', 'Weekly Off', 'Public Holiday', 'Worked Hours']);
    expect(admin.rows.slice(1).map((r) => r[0])).toEqual(['Junior Test', 'Other Test', 'Rep Test']);
    // Mon–Sat working (6), Sunday off; 1 present, 1 half day, 4 absent; 9 h + 2 h.
    expect(admin.rows[3]).toEqual(['Rep Test', 'EMP-REP', 'North', '', '7', '1', '1', '4', '0', '1', '0', '11.00']);
    // The Marketing Person sees themself and their reportee only.
    const mp = await csv(s.mpAgent, `report=attendance-summary&from=${MON}&to=${SUN}`);
    expect(mp.rows.slice(1).map((r) => r[0])).toEqual(['Junior Test', 'Rep Test']);
    const south = await csv(s.adminAgent, `report=attendance-summary&from=${MON}&to=${SUN}&teamId=${s.south.id}`);
    expect(south.rows.slice(1).map((r) => r[0])).toEqual(['Other Test']);
  });

  it('gives one row per employee-day and every punch, as XLSX and CSV', async () => {
    const s = await setup();
    await week(s);
    const res = await binary(s.adminAgent, `/api/v1/reports/download?report=attendance-details&from=${MON}&to=${SUN}&employeeId=${s.rep.id}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const rows = readSheet(res.body as Buffer);
    expect(rows).toHaveLength(8);
    expect(Object.values(rows[0]!).map((c) => c.value)).toEqual(['Date', 'Employee Name', 'Employee ID', 'Team', 'Shift', 'Status', 'First In', 'Last Out', 'Worked Hours', 'Marked By', 'Regularisation Pending']);
    const tue = rows[2]!;
    expect(fromSerial(tue.A!.value as number)).toBe('2026-11-03');
    expect([tue.F!.value, tue.G!.value, tue.H!.value, tue.I!.value, tue.J!.value]).toEqual(['Present', '09:00', '18:00', 9, 'Computed']);
    expect(rows[3]!.F!.value).toBe('Half Day');
    expect(rows[7]!.F!.value).toBe('Weekly Off');
    expect(rows[7]!.E!.value).toBe('Weekly off');

    const punches = await csv(s.mpAgent, `report=punch-details&from=${MON}&to=${SUN}`);
    expect(punches.rows.slice(1).map((r) => [r[0], r[1], r[2], r[5], r[6]])).toEqual([
      ['2026-11-03', '09:00', 'Rep Test', 'Punch In', 'Mobile app'],
      ['2026-11-03', '18:00', 'Rep Test', 'Punch Out', 'Mobile app'],
      ['2026-11-04', '09:00', 'Rep Test', 'Punch In', 'Mobile app'],
      ['2026-11-04', '11:00', 'Rep Test', 'Punch Out', 'Mobile app'],
    ]);
  });
});

describe('location reports', () => {
  it('lists samples, builds daily timelines and geofence visits from GPS samples', async () => {
    const s = await setup();
    const fence = { lat: 12.9716, lng: 77.5946 };
    await prisma.geofence.create({ data: { companyId: s.company.id, name: 'Main Depot', purpose: 'notification', lat: fence.lat, lng: fence.lng, radius: 200 } });
    const day = '2026-11-03';
    const ping = (employeeId: string, hhmm: string, p: { lat: number; lng: number }, gpsOn = true) =>
      prisma.locationPing.create({ data: { companyId: s.company.id, employeeId, recordedAt: at(day, hhmm), lat: p.lat, lng: p.lng, accuracyM: 10, battery: 80, gpsOn } });
    const away = { lat: 12.99, lng: 77.5946 }; // about 2 km north
    for (const t of ['09:00', '09:05', '09:10', '09:15', '09:20', '09:25', '09:30']) await ping(s.rep.id, t, fence);
    for (const t of ['09:35', '09:40', '09:45', '09:50', '09:55', '10:00']) await ping(s.rep.id, t, away);
    await ping(s.rep.id, '10:05', fence, false); // GPS off: stale position, ignored
    await ping(s.rep.id, '10:10', fence);
    await ping(s.rep.id, '10:15', fence);
    await ping(s.other.id, '09:00', fence);
    await punch(s, s.rep.id, 'IN', day, '09:00');

    const loc = await csv(s.mpAgent, `report=location-details&from=${day}&to=${day}`);
    expect(loc.rows[0]).toEqual(['Date', 'Time', 'Employee Name', 'Employee ID', 'Team', 'Latitude', 'Longitude', 'Accuracy (m)', 'Battery (%)', 'GPS', 'Address']);
    expect(loc.rows).toHaveLength(17); // header + 16 samples
    expect(loc.rows.filter((r) => r[9] === 'Off')).toHaveLength(1);
    expect(loc.rows.slice(1).every((r) => r[2] === 'Rep Test')).toBe(true);

    const visits = await csv(s.adminAgent, `report=geofence-in-out&from=${day}&to=${day}`);
    expect(visits.rows.slice(1)).toEqual([
      [day, 'Other Test', expect.any(String), 'South', 'Main Depot', 'In-Out Notification', '09:00', '09:00', '0'],
      [day, 'Rep Test', 'EMP-REP', 'North', 'Main Depot', 'In-Out Notification', '09:00', '09:30', '30'],
      [day, 'Rep Test', 'EMP-REP', 'North', 'Main Depot', 'In-Out Notification', '10:10', '10:15', '5'],
    ]);

    const tl = await csv(s.adminAgent, `report=timeline-details&from=${day}&to=${day}&employeeId=${s.rep.id}`);
    expect(tl.rows).toHaveLength(2);
    const [, , , , status, firstIn, , , , distance, halts, , samples] = tl.rows[1]!;
    expect([status, firstIn, samples]).toEqual(['Present', '09:00', '16']);
    expect(Number(distance)).toBeGreaterThan(1.5);
    expect(Number(halts)).toBeGreaterThanOrEqual(1);
  });
});

describe('module reports', () => {
  it('reports expense claims and a per-category summary with exact amounts', async () => {
    const s = await setup();
    await claim(s, s.rep.id, s.north.id, { date: '2026-11-03', claimed: '1200.50', status: 'pending', description: 'Taxi, airport' });
    await claim(s, s.rep.id, s.north.id, { date: '2026-11-04', claimed: '900.00', approved: '850.25', status: 'paid', paidOn: '2026-11-06' });
    await claim(s, s.other.id, s.south.id, { date: '2026-11-05', claimed: '300.00', status: 'rejected' });

    const admin = await csv(s.adminAgent, `report=expense-claims&from=${MON}&to=${SUN}`);
    expect(admin.rows.slice(1).map((r) => [r[0], r[1], r[5], r[6], r[8], r[10], r[11]])).toEqual([
      ['2026-11-03', 'Rep Test', 'Travel', 'Taxi, airport', '1200.50', '', 'Pending'],
      ['2026-11-04', 'Rep Test', 'Travel', 'Bus to depot', '900.00', '850.25', 'Paid'],
      ['2026-11-05', 'Other Test', 'Travel', 'Bus to depot', '300.00', '', 'Rejected'],
    ]);
    expect((await csv(s.adminAgent, `report=expense-claims&from=${MON}&to=${SUN}&status=paid`)).rows).toHaveLength(2);
    expect((await csv(s.mpAgent, `report=expense-claims&from=${MON}&to=${SUN}`)).rows.slice(1).map((r) => r[1])).toEqual(['Rep Test', 'Rep Test']);

    const sum = await csv(s.adminAgent, `report=expense-summary&from=${MON}&to=${SUN}`);
    expect(sum.rows).toEqual([
      ['Employee Name', 'Employee ID', 'Team', 'Category', 'Claims', 'Claimed Amount', 'Approved Amount', 'Paid Amount'],
      ['Rep Test', 'EMP-REP', 'North', 'Travel', '2', '2100.50', '850.25', '850.25'],
    ]);

    const xlsx = await binary(s.adminAgent, `/api/v1/reports/download?report=expense-claims&from=${MON}&to=${SUN}&format=xlsx`);
    const rows = readSheet(xlsx.body as Buffer);
    expect(rows[1]!.I).toEqual({ value: 1200.5, style: 4 });
    expect(fromSerial(rows[2]!.P!.value as number)).toBe('2026-11-06');
  });

  it('reports leave requests overlapping the period and tasks with their timings', async () => {
    const s = await setup();
    const type = await prisma.leaveType.create({ data: { companyId: s.company.id, name: 'Casual Leave', category: 'casual' } });
    const leave = (employeeId: string, from: string, to: string, status: string) =>
      prisma.leaveRequest.create({ data: { companyId: s.company.id, employeeId, leaveTypeId: type.id, fromDate: new Date(`${from}T00:00:00Z`), toDate: new Date(`${to}T00:00:00Z`), days: '2', reason: 'Family function', status, decidedById: status === 'pending' ? null : s.admin.id, decidedAt: status === 'pending' ? null : at(from, '10:00') } });
    await leave(s.rep.id, '2026-11-01', '2026-11-02', 'approved'); // overlaps the start
    await leave(s.rep.id, '2026-11-10', '2026-11-11', 'pending'); // after the period
    await leave(s.other.id, '2026-11-05', '2026-11-06', 'rejected');
    const lr = await csv(s.adminAgent, `report=leave-requests&from=${MON}&to=${SUN}`);
    expect(lr.rows[0]).toEqual(['Employee Name', 'Employee ID', 'Team', 'Leave Type', 'From', 'To', 'Session', 'Days', 'Status', 'Reason', 'Remarks', 'Submitted At', 'Decided By', 'Decided At']);
    expect(lr.rows.slice(1).map((r) => [r[0], r[3], r[4], r[5], r[6], r[7], r[8], r[12], r[13]])).toEqual([
      ['Rep Test', 'Casual Leave', '2026-11-01', '2026-11-02', 'Full day', '2', 'Approved', 'Test User', '2026-11-01 10:00'],
      ['Other Test', 'Casual Leave', '2026-11-05', '2026-11-06', 'Full day', '2', 'Rejected', 'Test User', '2026-11-05 10:00'],
    ]);
    expect((await csv(s.mpAgent, `report=leave-requests&from=${MON}&to=${SUN}&status=rejected`)).rows).toHaveLength(1);

    await prisma.task.create({ data: { companyId: s.company.id, employeeId: s.rep.id, teamId: s.north.id, scheduledStart: at('2026-11-03', '10:00'), scheduledEnd: at('2026-11-03', '11:00'), status: 'completed', startedAt: at('2026-11-03', '10:15'), completedAt: at('2026-11-03', '10:55'), address: 'Client office', internalId: 'T-1' } });
    await prisma.task.create({ data: { companyId: s.company.id, employeeId: s.other.id, teamId: s.south.id, scheduledStart: at('2026-11-04', '10:00'), scheduledEnd: at('2026-11-04', '11:00') } });
    const tasks = await csv(s.mpAgent, `report=tasks&from=${MON}&to=${SUN}`);
    expect(tasks.rows.slice(1).map((r) => [r[0], r[1], r[2], r[3], r[4], r[5], r[8], r[9], r[10], r[11], r[13]])).toEqual([
      ['2026-11-03', '10:00', '11:00', 'Default task', 'Completed', 'Rep Test', '2026-11-03 10:15', '2026-11-03 10:55', '15', '40', 'T-1'],
    ]);
    expect((await csv(s.adminAgent, `report=tasks&from=${MON}&to=${SUN}&status=delayed`)).rows.slice(1).map((r) => r[5])).toEqual(['Other Test']);
  });
});

/* ------------------------------------------------------------------ */

describe('custom reports and folders', () => {
  const body = (over: object = {}) => ({ name: 'Paid claims', report: 'expense-claims', columns: ['employee', 'claimed', 'status'], status: ['paid'], range: 'last30', format: 'csv', ...over });

  it('saves validated configurations in folders and downloads them in the caller’s scope', async () => {
    const s = await setup();
    await claim(s, s.rep.id, s.north.id, { date: '2026-11-04', claimed: '900.00', approved: '900.00', status: 'paid', paidOn: '2026-11-06' });
    await claim(s, s.other.id, s.south.id, { date: '2026-11-05', claimed: '400.00', approved: '400.00', status: 'paid', paidOn: '2026-11-06' });
    await claim(s, s.rep.id, s.north.id, { date: '2026-11-05', claimed: '50.00', status: 'pending' });

    expect((await s.mpAgent.post('/api/v1/reports/folders', { name: 'Mine' })).status).toBe(403);
    const finance = (await s.adminAgent.post('/api/v1/reports/folders', { name: 'Finance' })).body as { id: string };

    const created = await s.adminAgent.post('/api/v1/reports/custom', body({ folderId: finance.id }));
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Paid claims', reportTitle: 'Expense Claims', moduleLabel: 'Expenses', folderId: finance.id, canEdit: true, canRun: true });
    expect(fields(await s.adminAgent.post('/api/v1/reports/custom', body()))).toEqual({ name: 'A custom report with this name already exists' });
    expect(fields(await s.adminAgent.post('/api/v1/reports/custom', body({ name: 'X', columns: ['employee', 'nope'] })))).toEqual({ columns: 'Choose columns from the list' });
    expect(fields(await s.adminAgent.post('/api/v1/reports/custom', body({ name: 'X', columns: ['employee', 'employee'] })))).toEqual({ columns: 'Each column can be chosen once' });
    expect(fields(await s.adminAgent.post('/api/v1/reports/custom', body({ name: 'X', report: 'location-details', columns: ['employee'], status: [] })))).toEqual({ range: 'This report covers at most 7 days; choose a shorter period' });
    expect(fields(await s.adminAgent.post('/api/v1/reports/custom', body({ name: 'X', folderId: s.rep.id })))).toEqual({ folderId: 'Choose a folder from the list' });

    // Others see it (read-only); a role without Expenses doesn't.
    const mpList = (await s.mpAgent.get('/api/v1/reports/custom')).body as CustomReportsDTO;
    expect(mpList.reports.map((r) => [r.name, r.canEdit, r.canDelete, r.canRun])).toEqual([['Paid claims', false, false, true]]);
    expect(mpList.folders).toEqual([{ id: finance.id, name: 'Finance', sortOrder: 0, reportCount: 1 }]);
    expect(((await s.viewerAgent.get('/api/v1/reports/custom')).body as CustomReportsDTO).reports).toEqual([]);
    expect((await s.viewerAgent.get(`/api/v1/reports/custom/${created.body.id}/download?from=${MON}&to=${SUN}`)).status).toBe(404);

    // Saved columns and filters; each caller's own scope.
    const adminFile = parseCsv((await s.adminAgent.get(`/api/v1/reports/custom/${created.body.id}/download?from=${MON}&to=${SUN}`)).text);
    expect(adminFile).toEqual([['Employee Name', 'Claimed Amount', 'Status'], ['Rep Test', '900.00', 'Paid'], ['Other Test', '400.00', 'Paid']]);
    const mpRes = await s.mpAgent.get(`/api/v1/reports/custom/${created.body.id}/download?from=${MON}&to=${SUN}`);
    expect(mpRes.headers['content-disposition']).toBe(`attachment; filename="paid-claims-${MON}-to-${SUN}.csv"`);
    expect(parseCsv(mpRes.text)).toEqual([['Employee Name', 'Claimed Amount', 'Status'], ['Rep Test', '900.00', 'Paid']]);
    const xlsx = await binary(s.mpAgent, `/api/v1/reports/custom/${created.body.id}/download?from=${MON}&to=${SUN}&format=xlsx`);
    expect(readSheet(xlsx.body as Buffer)[1]).toEqual({ A: { value: 'Rep Test', style: 0 }, B: { value: 900, style: 4 }, C: { value: 'Paid', style: 0 } });

    // Only its creator (or reports:edit / delete) may change it.
    expect((await s.mpAgent.put(`/api/v1/reports/custom/${created.body.id}`, body({ name: 'Mine now' }))).status).toBe(403);
    expect((await s.mpAgent.del(`/api/v1/reports/custom/${created.body.id}`)).status).toBe(403);
    const own = await s.mpAgent.post('/api/v1/reports/custom', body({ name: 'My claims', status: [] }));
    expect(own.body).toMatchObject({ canEdit: true, canDelete: true, createdBy: 'Rep User', folderId: null });
    expect((await s.mpAgent.put(`/api/v1/reports/custom/${own.body.id}`, body({ name: 'My claims', columns: ['claimed'], status: [] }))).body.columns).toEqual(['claimed']);
    expect((await s.mpAgent.del(`/api/v1/reports/custom/${own.body.id}`)).status).toBe(204);
  });

  it('renames, reorders and deletes folders; reports move to Uncategorised', async () => {
    const s = await setup();
    const a = (await s.adminAgent.post('/api/v1/reports/folders', { name: 'A' })).body as { id: string };
    const b = (await s.adminAgent.post('/api/v1/reports/folders', { name: 'B' })).body as { id: string };
    expect(fields(await s.adminAgent.post('/api/v1/reports/folders', { name: 'A' }))).toEqual({ name: 'A folder with this name already exists' });
    expect((await s.adminAgent.put(`/api/v1/reports/folders/${a.id}`, { name: 'Attendance' })).body.name).toBe('Attendance');
    expect((await s.adminAgent.post('/api/v1/reports/folders/reorder', { ids: [b.id] })).status).toBe(400);
    expect((await s.adminAgent.post('/api/v1/reports/folders/reorder', { ids: [b.id, a.id] })).status).toBe(200);
    const r = (await s.adminAgent.post('/api/v1/reports/custom', body({ folderId: a.id }))).body as { id: string };
    expect((await s.adminAgent.patch(`/api/v1/reports/custom/${r.id}/folder`, { folderId: b.id })).body.folderId).toBe(b.id);
    let list = (await s.adminAgent.get('/api/v1/reports/custom')).body as CustomReportsDTO;
    expect(list.folders.map((f) => [f.name, f.reportCount])).toEqual([['B', 1], ['Attendance', 0]]);
    expect((await s.mpAgent.del(`/api/v1/reports/folders/${b.id}`)).status).toBe(403);
    expect((await s.adminAgent.del(`/api/v1/reports/folders/${b.id}`)).status).toBe(204);
    list = (await s.adminAgent.get('/api/v1/reports/custom')).body as CustomReportsDTO;
    expect(list.folders.map((f) => f.name)).toEqual(['Attendance']);
    expect(list.reports[0]!.folderId).toBeNull();
  });
});

/* ------------------------------------------------------------------ */

describe('scheduled reports', () => {
  it('computes the next run in company time', () => {
    // 08:30 IST = 03:00 UTC. 2026-12-07 is a Monday.
    const daily = { frequency: 'daily', weekday: null, monthDay: null, time: '08:30' };
    expect(nextRunAfter(daily, TZ, new Date('2026-12-07T02:59:00Z')).toISOString()).toBe('2026-12-07T03:00:00.000Z');
    expect(nextRunAfter(daily, TZ, new Date('2026-12-07T03:00:00Z')).toISOString()).toBe('2026-12-08T03:00:00.000Z');
    expect(nextRunAfter({ ...daily, frequency: 'weekly', weekday: 1 }, TZ, new Date('2026-12-07T04:00:00Z')).toISOString()).toBe('2026-12-14T03:00:00.000Z');
    expect(nextRunAfter({ ...daily, frequency: 'weekly', weekday: 3 }, TZ, new Date('2026-12-07T04:00:00Z')).toISOString()).toBe('2026-12-09T03:00:00.000Z');
    // Day 31 runs on the last day of shorter months.
    expect(nextRunAfter({ ...daily, frequency: 'monthly', monthDay: 31 }, TZ, new Date('2027-02-01T00:00:00Z')).toISOString()).toBe('2027-02-28T03:00:00.000Z');
    expect(nextRunAfter({ ...daily, frequency: 'monthly', monthDay: 15, time: '23:45' }, TZ, new Date('2026-12-15T18:00:00Z')).toISOString()).toBe('2026-12-15T18:15:00.000Z');
    expect(nextRunAfter({ ...daily, frequency: 'monthly', monthDay: 15, time: '23:45' }, TZ, new Date('2026-12-15T18:20:00Z')).toISOString()).toBe('2027-01-15T18:15:00.000Z');
  });

  const schedule = (over: object = {}) => ({ name: 'Daily claims', report: 'expense-claims', range: 'last7', format: 'csv', frequency: 'daily', time: '23:55', ...over });

  it('creates, lists, pauses and runs schedules for their owners, keeping the files', async () => {
    const s = await setup();
    const yesterday = addDays(today(), -1);
    await claim(s, s.rep.id, s.north.id, { date: yesterday, claimed: '120.00', status: 'pending', description: 'Metro card' });
    await claim(s, s.other.id, s.south.id, { date: yesterday, claimed: '75.00', status: 'pending', description: 'Parking' });

    expect(fields(await s.mpAgent.post('/api/v1/reports/schedules', schedule({ frequency: 'weekly' })))).toEqual({ weekday: 'Choose a day of the week' });
    expect(fields(await s.mpAgent.post('/api/v1/reports/schedules', schedule({ frequency: 'monthly', monthDay: 0 })))).toHaveProperty('monthDay');
    expect(fields(await s.mpAgent.post('/api/v1/reports/schedules', schedule({ report: null })))).toEqual({ report: 'Choose a report' });
    expect(fields(await s.mpAgent.post('/api/v1/reports/schedules', schedule({ status: ['lost'] })))).toEqual({ status: 'Choose statuses from the list' });
    expect(fields(await s.mpAgent.post('/api/v1/reports/schedules', schedule({ time: '25:00' })))).toEqual({ time: 'Use a time like 08:30' });
    expect((await s.viewerAgent.post('/api/v1/reports/schedules', schedule())).status).toBe(403);

    const mine = (await s.mpAgent.post('/api/v1/reports/schedules', schedule())).body as ReportScheduleDTO;
    expect(mine).toMatchObject({ name: 'Daily claims', reportTitle: 'Expense Claims', owner: 'Rep User', active: true, canManage: true, lastRun: null });
    expect(new Date(mine.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
    const theirs = (await s.adminAgent.post('/api/v1/reports/schedules', schedule({ name: 'Weekly claims', frequency: 'weekly', weekday: 1, range: 'lastWeek', format: 'xlsx' }))).body as ReportScheduleDTO;
    expect(((await s.mpAgent.get('/api/v1/reports/schedules')).body as ReportScheduleDTO[]).map((x) => x.name)).toEqual(['Daily claims']);
    expect(((await s.adminAgent.get('/api/v1/reports/schedules')).body as ReportScheduleDTO[]).map((x) => [x.name, x.canManage])).toEqual([['Daily claims', true], ['Weekly claims', true]]);
    expect((await s.mpAgent.patch(`/api/v1/reports/schedules/${theirs.id}`, { active: false })).status).toBe(404);

    // Run now: the owner's scope applies (the Marketing Person's file has their claim only).
    const run = (await s.mpAgent.post(`/api/v1/reports/schedules/${mine.id}/run`, {})).body as ReportRunDTO;
    expect(run).toMatchObject({ trigger: 'manual', status: 'succeeded', rowCount: 1, from: addDays(today(), -6), to: today(), downloadable: true });
    expect(run.fileName).toBe(`daily-claims-${addDays(today(), -6)}-to-${today()}.csv`);
    const runs = (await s.mpAgent.get(`/api/v1/reports/schedules/${mine.id}/runs`)).body as ReportRunDTO[];
    expect(runs.map((r) => r.id)).toEqual([run.id]);
    const file = await s.mpAgent.get(`/api/v1/reports/schedules/${mine.id}/runs/${run.id}/file`);
    expect(file.headers['content-disposition']).toBe(`attachment; filename="${run.fileName}"`);
    expect(file.text).toContain('Metro card');
    expect(file.text).not.toContain('Parking');
    expect((await s.adminAgent.get(`/api/v1/reports/schedules/${mine.id}/runs/${run.id}/file`)).status).toBe(200);
    expect((await s.mpAgent.get(`/api/v1/reports/schedules/${theirs.id}/runs`)).status).toBe(404);

    // Pause and resume.
    const paused = (await s.mpAgent.patch(`/api/v1/reports/schedules/${mine.id}`, { active: false })).body as ReportScheduleDTO;
    expect([paused.active, paused.nextRunAt]).toEqual([false, null]);
    const resumed = (await s.mpAgent.patch(`/api/v1/reports/schedules/${mine.id}`, { active: true })).body as ReportScheduleDTO;
    expect(resumed.nextRunAt).not.toBeNull();
    expect(((await s.mpAgent.get('/api/v1/reports/schedules')).body as ReportScheduleDTO[])[0]!.lastRun).toMatchObject({ id: run.id, status: 'succeeded' });

    const edited = (await s.mpAgent.put(`/api/v1/reports/schedules/${mine.id}`, schedule({ name: 'Monthly claims', frequency: 'monthly', monthDay: 1, range: 'lastMonth' }))).body as ReportScheduleDTO;
    expect(edited).toMatchObject({ name: 'Monthly claims', frequency: 'monthly', monthDay: 1, weekday: null });
    expect((await s.mpAgent.del(`/api/v1/reports/schedules/${mine.id}`)).status).toBe(204);
  });

  it('runs due schedules once, records failures, and drops files after the retention period', async () => {
    const s = await setup();
    const created = (await s.mpAgent.post('/api/v1/reports/schedules', schedule())).body as ReportScheduleDTO;
    const now = new Date();
    await prisma.reportSchedule.update({ where: { id: created.id }, data: { nextRunAt: new Date(now.getTime() - 60_000) } });
    // Two scheduler ticks at once (e.g. two API processes) run the occurrence once.
    const ran = await Promise.all([runDueSchedules(now), runDueSchedules(now)]);
    expect(ran[0] + ran[1]).toBe(1);
    const runs = await prisma.reportRun.findMany({ where: { scheduleId: created.id } });
    expect(runs.map((r) => [r.trigger, r.status])).toEqual([['schedule', 'succeeded']]);
    const after = await prisma.reportSchedule.findUniqueOrThrow({ where: { id: created.id } });
    expect(after.nextRunAt!.getTime()).toBeGreaterThan(now.getTime());
    expect(await runDueSchedules(now)).toBe(0);

    // A deactivated owner's schedule fails with a reason instead of running with stale access.
    await prisma.user.update({ where: { id: s.mp.user.id }, data: { active: false } });
    const failed = await executeSchedule(await prisma.reportSchedule.findUniqueOrThrow({ where: { id: created.id }, include: { customReport: true } }), 'schedule');
    expect(failed).toMatchObject({ status: 'failed', error: 'The owner of this schedule can no longer sign in.', downloadable: false });

    // Files are dropped after the retention period; interrupted runs are marked failed.
    await prisma.reportRun.updateMany({ where: { scheduleId: created.id, status: 'succeeded' }, data: { expiresAt: new Date(now.getTime() - 1000) } });
    const stale = await prisma.reportRun.create({ data: { companyId: s.company.id, scheduleId: created.id, trigger: 'schedule', status: 'running', fromDate: new Date('2026-11-01'), toDate: new Date('2026-11-07'), startedAt: new Date(now.getTime() - 2 * 3600_000) } });
    expect(await cleanUpRuns(now)).toEqual({ expired: 1, stale: 1 });
    expect((await prisma.reportRun.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe('failed');
    const done = runs[0]!;
    expect((await s.adminAgent.get(`/api/v1/reports/schedules/${created.id}/runs/${done.id}/file`)).status).toBe(410);
  });

  it('schedules a custom report with its columns and deletes the schedule with the report', async () => {
    const s = await setup();
    await claim(s, s.rep.id, s.north.id, { date: addDays(today(), -1), claimed: '60.00', status: 'pending' });
    const cr = (await s.adminAgent.post('/api/v1/reports/custom', { name: 'Claim amounts', report: 'expense-claims', columns: ['claimed', 'employee'], range: 'last7', format: 'csv' })).body as { id: string };
    expect(fields(await s.adminAgent.post('/api/v1/reports/schedules', schedule({ report: 'expense-claims', customReportId: cr.id })))).toEqual({ report: 'Choose a report' });
    const sch = (await s.adminAgent.post('/api/v1/reports/schedules', schedule({ name: 'Amounts', report: null, customReportId: cr.id }))).body as ReportScheduleDTO;
    expect(sch).toMatchObject({ report: 'expense-claims', customReport: { id: cr.id, name: 'Claim amounts' } });
    expect(((await s.adminAgent.get('/api/v1/reports/custom')).body as CustomReportsDTO).reports[0]!.scheduledByMe).toBe(true);
    const run = (await s.adminAgent.post(`/api/v1/reports/schedules/${sch.id}/run`, {})).body as ReportRunDTO;
    const file = await s.adminAgent.get(`/api/v1/reports/schedules/${sch.id}/runs/${run.id}/file`);
    expect(parseCsv(file.text)).toEqual([['Claimed Amount', 'Employee Name'], ['60.00', 'Rep Test']]);
    expect((await s.adminAgent.del(`/api/v1/reports/custom/${cr.id}`)).status).toBe(204);
    expect(await prisma.reportSchedule.count({ where: { id: sch.id } })).toBe(0);
  });
});
