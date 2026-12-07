import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_ROLE_SCOPE,
  ROLE_LABELS,
  type ExpenseByCategoryDTO,
  type ExpenseDetailDTO,
  type ExpenseKpisDTO,
  type ExpenseListDTO,
  type ExpenseTopTeamDTO,
  type ExpenseTrendDTO,
} from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { addDays, localDateKey } from '../src/utils/dates.js';
import { sampleReceiptPdf } from '../src/services/expenses/sample-receipt.js';
import { app, createUser, loginAs, ORIGIN, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

type Agent = Awaited<ReturnType<typeof loginAs>>;
const fields = (res: { body: { error?: { fields?: Record<string, string> } } }) => res.body.error?.fields ?? {};
const today = () => localDateKey(new Date(), 'Asia/Kolkata');
const range = (from = today(), to = today()) => `from=${from}&to=${to}`;
/** The simulator dates claims up to two days back. */
const recent = () => range(addDays(today(), -3));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const dataUrl = (mime: string, b: Buffer) => `data:${mime};base64,${b.toString('base64')}`;

async function setup() {
  const { company, email, user: admin } = await createUser({ role: 'ADMIN' });
  const role = (data: { key?: string; name: string; permissions: string[]; scope: string }) => prisma.role.create({ data: { companyId: company.id, ...data } });
  const mpRole = await role({ key: 'MARKETING_PERSON', name: ROLE_LABELS.MARKETING_PERSON, permissions: DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON, scope: DEFAULT_ROLE_SCOPE.MARKETING_PERSON });
  const managerRole = await role({ name: 'Area Manager', permissions: ['expenses:view', 'expenses:approve'], scope: 'own' });
  const user = async (name: string, roleId: string) => {
    const mail = `${name.split(' ')[0]!.toLowerCase()}${Date.now()}@example.com`;
    return { mail, user: await prisma.user.create({ data: { companyId: company.id, roleId, email: mail, emailNormalized: mail, name, passwordHash: await hashPassword(PASSWORD) } }) };
  };
  const mp = await user('Rep User', mpRole.id);
  const manager = await user('Mona Manager', managerRole.id);
  const north = await prisma.team.create({ data: { companyId: company.id, name: 'North' } });
  const south = await prisma.team.create({ data: { companyId: company.id, name: 'South' } });
  let n = 0;
  const emp = (first: string, extra: object = {}) =>
    prisma.employee.create({
      data: { companyId: company.id, firstName: first, lastName: 'Test', email: `${first.toLowerCase()}@example.com`, emailNormalized: `${first.toLowerCase()}@example.com`, countryCode: '+91', phone: '9000000000', userCode: `e${++n}${first.toLowerCase()}`.slice(0, 12), ...extra },
    });
  const rep = await emp('Rep', { userId: mp.user.id, teamId: north.id, reportingManagerId: manager.user.id });
  const other = await emp('Other', { teamId: south.id, reportingManagerId: admin.id });
  const category = (data: object) => prisma.expenseCategory.create({ data: { companyId: company.id, ...(data as { name: string }) } });
  const travel = await category({ name: 'Travel', perClaimLimit: '2000', monthlyLimit: '3000' });
  const lodging = await category({ name: 'Lodging', receiptRequired: true });
  const conveyance = await category({ name: 'Conveyance', ratePerKm: '9.50', perClaimLimit: '500' });
  const inactive = await category({ name: 'Old', active: false });
  return { company, admin, rep, other, north, south, travel, lodging, conveyance, inactive, email, adminAgent: await loginAs(email), mpAgent: await loginAs(mp.mail), managerAgent: await loginAs(manager.mail) };
}

const submit = (a: Agent, body: object) => a.post('/api/v1/tracking/expenses', { expenseDate: today(), description: 'Client visit', ...body });
const decide = (a: Agent, id: string, body: object) => a.post(`/api/v1/expenses/${id}/decision`, body);
const upload = (a: Agent, name: string, url: string) => a.post('/api/v1/tracking/expense-attachments', { name, dataUrl: url });
const binary = (a: Agent, url: string) =>
  a.agent
    .get(url)
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });

describe('submitting claims', () => {
  it('validates dates, categories, receipts, per-claim limits and computes per-km amounts', async () => {
    const { mpAgent, travel, lodging, conveyance, inactive } = await setup();
    let res = await submit(mpAgent, { categoryId: travel.id });
    expect(res.status).toBe(400);
    expect(fields(res).amount).toBe('Enter an amount');
    res = await submit(mpAgent, { categoryId: travel.id, amount: 10, expenseDate: addDays(today(), 1) });
    expect(fields(res).expenseDate).toBe('The expense date can’t be in the future');
    res = await submit(mpAgent, { categoryId: travel.id, amount: 10, expenseDate: addDays(today(), -31) });
    expect(fields(res).expenseDate).toBe('Claims can go back at most 30 days');
    res = await submit(mpAgent, { categoryId: inactive.id, amount: 10 });
    expect(fields(res).categoryId).toBe('This category isn’t available');
    res = await submit(mpAgent, { categoryId: travel.id, amount: '2000.01' });
    expect(fields(res).amount).toBe('Travel claims are limited to 2000.00 each');
    res = await submit(mpAgent, { categoryId: lodging.id, amount: 900 });
    expect(fields(res).attachmentIds).toBe('Lodging claims need a receipt');
    res = await submit(mpAgent, { categoryId: travel.id, amount: '1.234', description: 'x' });
    expect(Object.keys(fields(res))).toEqual(expect.arrayContaining(['amount', 'description']));

    // Per-km: the amount comes from the distance (any amount sent is ignored), and the limit applies to it.
    res = await submit(mpAgent, { categoryId: conveyance.id, distanceKm: '12.5', amount: 1 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ claimed: '118.75', distanceKm: '12.50', ratePerKm: '9.50', status: 'pending', pendingWith: 'Mona Manager' });
    res = await submit(mpAgent, { categoryId: conveyance.id, distanceKm: 60 });
    expect(fields(res).distanceKm).toBe('Conveyance claims are limited to 500.00 each (this distance comes to 570.00)');
    res = await submit(mpAgent, { categoryId: conveyance.id });
    expect(fields(res).distanceKm).toBe('Enter the distance travelled');
  });

  it('enforces the monthly limit, also under concurrent submissions, and ignores withdrawn claims', async () => {
    const { mpAgent, travel, company } = await setup();
    const first = await submit(mpAgent, { categoryId: travel.id, amount: 2000 });
    expect(first.status).toBe(201);
    let res = await submit(mpAgent, { categoryId: travel.id, amount: 1500 });
    expect(fields(res).amount).toBe('This goes over the monthly Travel limit of 3000.00 (1000.00 left this month)');
    await mpAgent.post(`/api/v1/tracking/expenses/${first.body.id}/withdraw`, {});
    expect((await submit(mpAgent, { categoryId: travel.id, amount: 1500 })).status).toBe(201);

    const fuel = await prisma.expenseCategory.create({ data: { companyId: company.id, name: 'Fuel', monthlyLimit: '3000' } });
    const both = await Promise.all([submit(mpAgent, { categoryId: fuel.id, amount: 1600 }), submit(mpAgent, { categoryId: fuel.id, amount: 1600 })]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await prisma.expenseClaim.count({ where: { categoryId: fuel.id } })).toBe(1);
  });
});

describe('receipts', () => {
  it('accepts only real PNG, JPEG or PDF files, attaches them once, serves them safely in scope', async () => {
    const { mpAgent, adminAgent, lodging } = await setup();
    const png = await upload(mpAgent, 'bill.png', dataUrl('image/png', PNG));
    expect(png.status).toBe(201);
    expect(png.body).toMatchObject({ name: 'bill.png', mime: 'image/png', size: PNG.length });
    const pdfBytes = sampleReceiptPdf(['Sample']);
    // The declared type is ignored: the bytes decide.
    const pdf = await upload(mpAgent, 'scan.pdf', dataUrl('image/png', pdfBytes));
    expect(pdf.body.mime).toBe('application/pdf');
    let res = await upload(mpAgent, 'fake.png', dataUrl('image/png', Buffer.from('<script>alert(1)</script>')));
    expect(res.status).toBe(400);
    expect(fields(res).file).toBe('Attach a PNG, JPEG or PDF file');
    const big = Buffer.concat([PNG, Buffer.alloc(700 * 1024)]);
    res = await upload(mpAgent, 'big.png', dataUrl('image/png', big));
    expect(fields(res).file).toBe('Each file must be 700 KB or smaller');

    const claim = (await submit(mpAgent, { categoryId: lodging.id, amount: 900, attachmentIds: [png.body.id, pdf.body.id] })).body as ExpenseDetailDTO;
    expect(claim.attachments.map((a) => a.mime)).toEqual(['image/png', 'application/pdf']);
    // A file belongs to one claim.
    res = await submit(mpAgent, { categoryId: lodging.id, amount: 100, attachmentIds: [png.body.id] });
    expect(fields(res).attachmentIds).toBe('Some files are no longer available. Upload them again.');

    const img = await binary(adminAgent, claim.attachments[0]!.url);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['x-content-type-options']).toBe('nosniff');
    expect(img.headers['content-security-policy']).toContain('sandbox');
    expect((img.body as Buffer).equals(PNG)).toBe(true);
    const doc = await binary(mpAgent, claim.attachments[1]!.url);
    expect(doc.headers['content-type']).toBe('application/pdf');
    expect((doc.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    // Another company can't read it.
    const { email } = await createUser({ role: 'ADMIN' });
    expect((await (await loginAs(email)).get(claim.attachments[0]!.url)).status).toBe(404);

    // Editing replaces the set: the PNG left out is deleted.
    res = await mpAgent.put(`/api/v1/tracking/expenses/${claim.id}`, { categoryId: lodging.id, expenseDate: today(), description: 'Hotel', amount: 950, attachmentIds: [pdf.body.id] });
    expect(res.status).toBe(200);
    expect(res.body.attachments).toHaveLength(1);
    expect(await prisma.expenseAttachment.count({ where: { id: png.body.id } })).toBe(0);
  });
});

describe('approval', () => {
  it('goes to the reporting manager first, then an admin; partial approvals need a comment; then paid', async () => {
    const { mpAgent, managerAgent, adminAgent, travel } = await setup();
    const claim = (await submit(mpAgent, { categoryId: travel.id, amount: 1200 })).body as ExpenseDetailDTO;
    expect(claim).toMatchObject({ pendingWith: 'Mona Manager', canDecide: false, history: [{ action: 'submit', amount: '1200.00' }] });
    expect((await decide(mpAgent, claim.id, { decision: 'approve' })).status).toBe(403);

    const seen = (await managerAgent.get(`/api/v1/expenses/${claim.id}`)).body as ExpenseDetailDTO;
    expect(seen).toMatchObject({ canDecide: true, canPay: false, maxApprovable: '1200.00' });
    let res = await decide(managerAgent, claim.id, { decision: 'approve', amount: 1000 });
    expect(fields(res).comment).toBe('Explain why less than the requested amount is approved');
    res = await decide(managerAgent, claim.id, { decision: 'approve', amount: 1000, comment: 'Taxi part is personal' });
    expect(res.body).toMatchObject({ status: 'pending', lastApproved: '1000.00', approved: null, pendingWith: 'Admin', comment: 'Taxi part is personal', canDecide: false });
    expect((await decide(managerAgent, claim.id, { decision: 'approve' })).status).toBe(403);
    // Once a manager has approved, the employee can no longer edit it.
    res = await mpAgent.put(`/api/v1/tracking/expenses/${claim.id}`, { categoryId: travel.id, expenseDate: today(), description: 'Bus', amount: 900 });
    expect(res.status).toBe(409);

    res = await decide(adminAgent, claim.id, { decision: 'approve', amount: 1100 });
    expect(fields(res).amount).toBe('At most 1000.00');
    res = await decide(adminAgent, claim.id, { decision: 'approve' });
    expect(res.body).toMatchObject({ status: 'approved', approved: '1000.00', pendingWith: null, canPay: true });
    expect((await decide(adminAgent, claim.id, { decision: 'reject', comment: 'Late' })).status).toBe(409);

    expect((await managerAgent.post(`/api/v1/expenses/${claim.id}/pay`, { paidOn: today() })).status).toBe(403);
    res = await adminAgent.post(`/api/v1/expenses/${claim.id}/pay`, { paidOn: addDays(today(), 1) });
    expect(fields(res).paidOn).toBe('The payment date can’t be in the future');
    res = await adminAgent.post(`/api/v1/expenses/${claim.id}/pay`, { paidOn: today(), reference: 'NEFT-001' });
    expect(res.body).toMatchObject({ status: 'paid', paidOn: today(), paidReference: 'NEFT-001', paidBy: 'Test User', canPay: false });
    expect((await adminAgent.post(`/api/v1/expenses/${claim.id}/pay`, { paidOn: today() })).status).toBe(409);
    expect((res.body as ExpenseDetailDTO).history.map((h) => [h.action, h.actor, h.amount])).toEqual([
      ['submit', 'Rep User', '1200.00'],
      ['approve', 'Mona Manager', '1000.00'],
      ['approve', 'Test User', '1000.00'],
      ['pay', 'Test User', '1000.00'],
    ]);
  });

  it('lets an admin decide at any stage, rejects with a reason, and respects the routing setting', async () => {
    const { mpAgent, adminAgent, travel } = await setup();
    const a = (await submit(mpAgent, { categoryId: travel.id, amount: 300 })).body as ExpenseDetailDTO;
    expect((await decide(adminAgent, a.id, { decision: 'approve' })).body).toMatchObject({ status: 'approved', approved: '300.00' });

    const b = (await submit(mpAgent, { categoryId: travel.id, amount: 200 })).body as ExpenseDetailDTO;
    let res = await decide(adminAgent, b.id, { decision: 'reject' });
    expect(fields(res).comment).toBe('Give a reason for rejecting');
    res = await decide(adminAgent, b.id, { decision: 'reject', comment: 'Duplicate claim' });
    expect(res.body).toMatchObject({ status: 'rejected', pendingWith: null, comment: 'Duplicate claim' });
    expect((await mpAgent.post(`/api/v1/tracking/expenses/${b.id}/withdraw`, {})).status).toBe(409);

    const c = (await submit(mpAgent, { categoryId: travel.id, amount: 100 })).body as ExpenseDetailDTO;
    res = await mpAgent.put(`/api/v1/tracking/expenses/${c.id}`, { categoryId: travel.id, expenseDate: today(), description: 'Metro', amount: 120 });
    expect(res.body).toMatchObject({ claimed: '120.00', description: 'Metro' });
    res = await mpAgent.post(`/api/v1/tracking/expenses/${c.id}/withdraw`, { comment: 'Filed twice' });
    expect(res.body).toMatchObject({ status: 'withdrawn', comment: 'Filed twice' });
    expect((res.body as ExpenseDetailDTO).history.map((h) => h.action)).toEqual(['submit', 'edit', 'withdraw']);
    expect((await decide(adminAgent, c.id, { decision: 'approve' })).status).toBe(409);

    expect((await adminAgent.put('/api/v1/settings/expense-settings', { managerApproval: false, pendingOverdueDays: 7, approvedOverdueDays: 15, submissionWindowDays: 30 })).status).toBe(200);
    expect((await submit(mpAgent, { categoryId: travel.id, amount: 50 })).body.pendingWith).toBe('Admin');
  });
});

describe('lists, scope and export', () => {
  it('limits own-scope users to their claims and filters, sorts, totals and exports', async () => {
    const { mpAgent, managerAgent, adminAgent, travel, conveyance, south, other, rep } = await setup();
    const mine = (await submit(mpAgent, { categoryId: travel.id, amount: 400, description: 'Bus to depot' })).body as ExpenseDetailDTO;
    const rejected = (await submit(mpAgent, { categoryId: conveyance.id, distanceKm: 10 })).body as ExpenseDetailDTO;
    await decide(adminAgent, rejected.id, { decision: 'reject', comment: 'No route' });
    const theirs = (await adminAgent.post('/api/v1/expenses/simulate', { employeeId: other.id, categoryId: travel.id })).body as ExpenseDetailDTO;
    expect(theirs).toMatchObject({ employee: { name: 'Other Test' }, pendingWith: 'Test User' });

    const list = async (a: Agent, extra = '') => (await a.get(`/api/v1/expenses?${recent()}${extra}`)).body as ExpenseListDTO;
    expect((await list(mpAgent)).data.map((e) => e.id).sort()).toEqual([mine.id, rejected.id].sort());
    expect((await mpAgent.get(`/api/v1/expenses/${theirs.id}`)).status).toBe(404);
    expect((await list(managerAgent)).total).toBe(2);

    const all = await list(adminAgent);
    expect(all.total).toBe(3);
    expect(all.totals.claimed).toBe((400 + Number(theirs.claimed)).toFixed(2)); // rejected left out
    expect((await list(adminAgent, '&status=rejected')).data.map((e) => e.id)).toEqual([rejected.id]);
    expect((await list(adminAgent, `&teamId=${south.id}`)).data.map((e) => e.id)).toEqual([theirs.id]);
    expect((await list(adminAgent, `&employeeId=${rep.id}&categoryId=${travel.id}`)).data.map((e) => e.id)).toEqual([mine.id]);
    expect((await list(adminAgent, '&search=depot')).data.map((e) => e.id)).toEqual([mine.id]);
    const sorted = (await list(adminAgent, '&sort=claimed:asc')).data.map((e) => Number(e.claimed));
    expect(sorted).toEqual([...sorted].sort((x, y) => x - y));
    expect((await list(adminAgent, '&actionable=mine')).data.map((e) => e.id)).toEqual([theirs.id]);
    expect((await list(managerAgent, '&actionable=mine')).data.map((e) => e.id)).toEqual([mine.id]);
    expect((await list(mpAgent, '&actionable=mine')).total).toBe(0);
    expect((await adminAgent.get(`/api/v1/expenses?from=2026-01-01&to=2026-06-30`)).status).toBe(400);

    const row = all.data.find((e) => e.id === mine.id)!;
    expect(row).toMatchObject({ designation: null, team: { name: 'North' }, category: { name: 'Travel' }, claimed: '400.00', lastApproved: null, pendingWith: 'Mona Manager', overdue: false });

    const csv = await adminAgent.get(`/api/v1/expenses.csv?${recent()}&sort=claimed:desc`);
    expect(csv.status).toBe(200);
    expect(csv.text.split('\n')[0]).toContain('Expense Date,Employee Name,Employee ID,Designation,Description,Category,Distance Travelled (km),Claimed Amount,Last Approved Amount');
    expect(csv.text).toContain('Bus to depot');
    expect((await mpAgent.get(`/api/v1/expenses.csv?${range()}`)).status).toBe(403);
  });
});

describe('overview', () => {
  it('builds KPI snapshots for now and yesterday, the daily trend, categories and teams', async () => {
    const { mpAgent, adminAgent, travel, conveyance } = await setup();
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
    const a = (await submit(mpAgent, { categoryId: travel.id, amount: 100 })).body as ExpenseDetailDTO; // pending, new today
    const b = (await submit(mpAgent, { categoryId: travel.id, amount: 200 })).body as ExpenseDetailDTO; // pending for 10 days: overdue
    await prisma.expenseClaim.update({ where: { id: b.id }, data: { submittedAt: hoursAgo(240) } });
    const c = (await submit(mpAgent, { categoryId: travel.id, amount: 300 })).body as ExpenseDetailDTO; // approved 20 days ago, unpaid: overdue
    await decide(adminAgent, c.id, { decision: 'approve', amount: 250, comment: 'Policy' });
    await prisma.expenseClaim.update({ where: { id: c.id }, data: { submittedAt: hoursAgo(500), approvedAt: hoursAgo(480), leftPendingAt: hoursAgo(480) } });
    const d = (await submit(mpAgent, { categoryId: conveyance.id, distanceKm: 20 })).body as ExpenseDetailDTO; // 190.00, approved and paid now
    await decide(adminAgent, d.id, { decision: 'approve' });
    await adminAgent.post(`/api/v1/expenses/${d.id}/pay`, { paidOn: today() });

    const k = (await adminAgent.get('/api/v1/expenses/overview/kpis')).body as ExpenseKpisDTO;
    expect(k.now).toEqual({
      pending: { count: 2, amount: '300.00' },
      approved: { count: 1, amount: '250.00' },
      overduePending: { count: 1, amount: '200.00' },
      overdueApproved: { count: 1, amount: '250.00' },
    });
    // a and d did not exist yet at the end of yesterday.
    expect(k.yesterday).toEqual({
      pending: { count: 1, amount: '200.00' },
      approved: { count: 1, amount: '250.00' },
      overduePending: { count: 1, amount: '200.00' },
      overdueApproved: { count: 1, amount: '250.00' },
    });
    expect(k).toMatchObject({ pendingOverdueDays: 7, approvedOverdueDays: 15 });
    expect(a.status).toBe('pending');

    const trend = (await adminAgent.get('/api/v1/expenses/overview/trend?period=month&metric=claimed')).body as ExpenseTrendDTO;
    expect(trend.points.find((p) => p.date === today())!.value).toBe('790.00');
    const approved = (await adminAgent.get('/api/v1/expenses/overview/trend?period=week&metric=approved')).body as ExpenseTrendDTO;
    expect(approved.points.find((p) => p.date === today())!.value).toBe('440.00');
    expect(approved.points).toHaveLength(7);
    const cats = (await adminAgent.get('/api/v1/expenses/overview/by-category?period=month&metric=count')).body as ExpenseByCategoryDTO;
    expect(cats.data.map((x) => [x.name, x.value])).toEqual([
      ['Travel', '3'],
      ['Conveyance', '1'],
    ]);
    const teams = (await adminAgent.get('/api/v1/expenses/overview/top-teams?period=month&search=nor')).body as ExpenseTopTeamDTO[];
    expect(teams).toEqual([{ teamId: expect.any(String), name: 'North', count: 4, claimed: '790.00', approved: '440.00' }]);
    expect((await adminAgent.get('/api/v1/expenses/overview/top-teams?period=month&search=zzz')).body).toEqual([]);
  });
});

describe('settings, simulator and API keys', () => {
  it('validates Additional Settings, protects categories in use and supports per-km rates', async () => {
    const { adminAgent, mpAgent, travel } = await setup();
    expect((await adminAgent.get('/api/v1/settings/expense-settings')).body).toEqual({ managerApproval: true, pendingOverdueDays: 7, approvedOverdueDays: 15, submissionWindowDays: 30 });
    let res = await adminAgent.put('/api/v1/settings/expense-settings', { managerApproval: true, pendingOverdueDays: 0, approvedOverdueDays: 91, submissionWindowDays: 1.5 });
    expect(Object.keys(fields(res)).sort()).toEqual(['approvedOverdueDays', 'pendingOverdueDays', 'submissionWindowDays']);
    res = await adminAgent.put('/api/v1/settings/expense-settings', { managerApproval: false, pendingOverdueDays: 3, approvedOverdueDays: 10, submissionWindowDays: 60 });
    expect(res.body).toEqual({ managerApproval: false, pendingOverdueDays: 3, approvedOverdueDays: 10, submissionWindowDays: 60 });
    expect((await mpAgent.get('/api/v1/settings/expense-settings')).status).toBe(403);
    // The wider window now applies.
    expect((await submit(mpAgent, { categoryId: travel.id, amount: 10, expenseDate: addDays(today(), -45) })).status).toBe(201);

    const bike = await adminAgent.post('/api/v1/settings/expense-categories', { name: 'Bike', ratePerKm: 4.5 });
    expect(bike.body).toMatchObject({ name: 'Bike', ratePerKm: 4.5 });
    expect(fields(await adminAgent.post('/api/v1/settings/expense-categories', { name: 'Car', ratePerKm: 0 })).ratePerKm).toBe('Enter a rate above 0');
    const del = (id: string) => adminAgent.agent.delete(`/api/v1/settings/expense-categories/${id}`).set('Origin', ORIGIN);
    res = await del(travel.id);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('1 expense claim uses this category. Turn it off instead to stop new claims.');
    expect((await del(bike.body.id)).status).toBe(204);
  });

  it('simulates claims for development, with a sample receipt when required, and gives API keys read-only access', async () => {
    const { adminAgent, mpAgent, other, lodging } = await setup();
    const sim = await adminAgent.post('/api/v1/expenses/simulate', { employeeId: other.id, categoryId: lodging.id });
    expect(sim.status).toBe(201);
    expect(sim.body).toMatchObject({ employee: { name: 'Other Test' }, category: { name: 'Lodging' }, attachmentCount: 1, attachments: [{ mime: 'application/pdf' }] });
    // Inactive employees stay in the options (for filtering history), flagged, and can't claim.
    await prisma.employee.update({ where: { id: other.id }, data: { active: false } });
    const opts = (await adminAgent.get('/api/v1/expenses/options')).body as { employees: { id: string; active: boolean }[] };
    expect(opts.employees.find((e) => e.id === other.id)?.active).toBe(false);
    expect(fields(await adminAgent.post('/api/v1/expenses/simulate', { employeeId: other.id })).employeeId).toBe('Choose an active employee');
    await prisma.employee.update({ where: { id: other.id }, data: { active: true } });
    // Own-scope callers always act for themselves.
    expect(((await mpAgent.post('/api/v1/expenses/simulate', { employeeId: other.id })).body as ExpenseDetailDTO).employee.name).toBe('Rep Test');

    const key = (await adminAgent.post('/api/v1/settings/api-keys', { name: 'Payroll', modules: ['expenses'] })).body.key as string;
    const auth = { Authorization: `Bearer ${key}` };
    expect((await request(app).get(`/api/v1/expenses?${recent()}`).set(auth)).body.total).toBe(2);
    expect((await request(app).get(`/api/v1/expenses.csv?${range()}`).set(auth)).status).toBe(200);
    expect((await request(app).post(`/api/v1/expenses/${sim.body.id}/decision`).set(auth).send({ decision: 'approve' })).status).toBe(403);
    expect((await request(app).get('/api/v1/expenses/overview/kpis').set(auth)).status).toBe(200);
  });
});
