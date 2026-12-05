import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_ROLE_SCOPE,
  ROLE_LABELS,
  type OrderDetailDTO,
  type OrderKpisDTO,
  type OrderListDTO,
  type OrderSkuListDTO,
  type OrderStatsDTO,
  type OrderSummaryRowDTO,
  type OrderTrendDTO,
  type Paginated,
  type ProductDTO,
  type ReceiptTemplateDTO,
  type TeamOrderSettingsDTO,
  type TopProductDTO,
} from '@fieldops/shared';
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';
import { dbDate, localDateKey } from '../src/utils/dates.js';
import { app, createUser, loginAs, PASSWORD, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

type Agent = Awaited<ReturnType<typeof loginAs>>;
const fields = (res: { body: { error?: { fields?: Record<string, string> } } }) => res.body.error?.fields ?? {};
const today = () => localDateKey(new Date(), 'Asia/Kolkata');
const range = () => `from=${today()}&to=${today()}`;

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
        userCode: `o${++n}${first.toLowerCase()}`.slice(0, 12),
        joiningDate: dbDate('2024-01-01'),
        ...extra,
      },
    });
  const rep = await emp('Rep', { userId: mpUser.id, teamId: north.id });
  const other = await emp('Other', { teamId: south.id });
  const client = await prisma.client.create({ data: { companyId: company.id, name: 'Acme Stores', address: '12 Market Road', city: 'Pune', countryCode: '+91', contactNumber: '9000001234' } });
  const southOnly = await prisma.client.create({ data: { companyId: company.id, name: 'South Traders', visibility: 'teams', visibleTeamIds: [south.id] } });
  const adminAgent = await loginAs(email);
  const product = async (body: object) => (await adminAgent.post('/api/v1/products', body)).body as ProductDTO;
  const tea = await product({ name: 'Tea 250g', code: 'TEA-250', category: 'Beverages', listPrice: '99.99', taxApplicable: true, taxPct: 18, discountApplicable: true, maxDiscountPct: 10 });
  const soap = await product({ name: 'Soap Bar', code: 'SOAP-1', category: 'Personal Care', listPrice: 40, taxApplicable: false, discountApplicable: false });
  return { company, admin, rep, other, north, south, client, southOnly, tea, soap, adminAgent, mpAgent: await loginAs(mpEmail), email };
}

const place = (a: Agent, body: object) => a.post('/api/v1/tracking/orders', body);
const simulate = (a: Agent, body: object) => a.post('/api/v1/orders/simulate', body);

describe('products', () => {
  it('validates, keeps SKU IDs unique per company ignoring case, soft-deletes, filters, sorts and exports', async () => {
    const { adminAgent, mpAgent, tea } = await setup();
    let res = await adminAgent.post('/api/v1/products', { name: 'X', code: 'bad code', listPrice: '1.234', taxApplicable: true, discountApplicable: true, maxDiscountPct: 120 });
    expect(res.status).toBe(400);
    expect(Object.keys(fields(res))).toEqual(expect.arrayContaining(['name', 'code', 'listPrice', 'taxPct', 'maxDiscountPct']));

    expect(tea).toMatchObject({ listPrice: '99.99', taxPct: '18.00', maxDiscountPct: '10.00', category: 'Beverages' });
    res = await adminAgent.post('/api/v1/products', { name: 'Tea copy', code: 'tea-250', listPrice: 1 });
    expect(res.status).toBe(400);
    expect(fields(res).code).toBe('Already used');

    // Another company may use the same SKU ID.
    const { email } = await createUser({ role: 'ADMIN' });
    expect((await (await loginAs(email)).post('/api/v1/products', { name: 'Tea elsewhere', code: 'TEA-250', listPrice: 5 })).status).toBe(201);

    // Turning an option off clears its percentage.
    res = await adminAgent.put(`/api/v1/products/${tea.id}`, { name: 'Tea 250g', code: 'TEA-250', category: 'Beverages', listPrice: '105', taxApplicable: false, taxPct: 18, discountApplicable: true, maxDiscountPct: 10 });
    expect(res.body).toMatchObject({ listPrice: '105.00', taxApplicable: false, taxPct: '0.00' });

    const list = async (qs: string) => (await adminAgent.get(`/api/v1/products?${qs}`)).body as Paginated<ProductDTO>;
    expect((await list('search=soap')).data.map((p) => p.code)).toEqual(['SOAP-1']);
    expect((await list('category=Beverages')).data.map((p) => p.code)).toEqual(['TEA-250']);
    expect((await list('tax=no')).total).toBe(2);
    expect((await list('discount=yes')).data.map((p) => p.code)).toEqual(['TEA-250']);
    expect((await list('sort=listPrice:desc')).data.map((p) => p.code)).toEqual(['TEA-250', 'SOAP-1']);
    expect((await adminAgent.get('/api/v1/products/options')).body.categories).toEqual(['Beverages', 'Personal Care']);

    const csv = await adminAgent.get('/api/v1/products.csv?search=tea');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('SKU Name,SKU ID,SKU Description,Category,List Price');
    expect(csv.text).toContain('Tea 250g,TEA-250,,Beverages,105.00,No,0.00,Yes,10.00');

    // Marketing Person: read-only.
    expect((await mpAgent.get('/api/v1/products')).status).toBe(200);
    expect((await mpAgent.post('/api/v1/products', { name: 'Mine', code: 'M-1', listPrice: 1 })).status).toBe(403);
    expect((await mpAgent.put(`/api/v1/products/${tea.id}`, { name: 'Mine', code: 'M-1', listPrice: 1 })).status).toBe(403);
    expect((await mpAgent.post('/api/v1/products/bulk/delete', { ids: [tea.id] })).status).toBe(403);
    expect((await mpAgent.get('/api/v1/products.csv')).status).toBe(403);

    // Soft delete frees the SKU ID and hides the product.
    expect((await adminAgent.post('/api/v1/products/bulk/delete', { ids: [tea.id] })).body).toEqual({ deleted: 1, skipped: 0 });
    expect((await adminAgent.get(`/api/v1/products/${tea.id}`)).status).toBe(404);
    expect(await prisma.product.count({ where: { id: tea.id, deletedAt: { not: null } } })).toBe(1);
    expect((await adminAgent.post('/api/v1/products', { name: 'Tea again', code: 'TEA-250', listPrice: 1 })).status).toBe(201);
  });
});

describe('placing orders', () => {
  it('prices on the server with exact rounding, numbers invoices, and keeps product snapshots', async () => {
    const { adminAgent, mpAgent, client, tea, soap } = await setup();
    const res = await place(mpAgent, { clientId: client.id, items: [{ productId: tea.id, quantity: 3, discountPct: '7.5' }, { productId: soap.id, quantity: 2 }], lat: 18.5, lng: 73.8 });
    expect(res.status).toBe(201);
    const o = res.body as OrderDetailDTO;
    // Tea: 99.99 − 7.5% = 92.49; ×3 = 277.47; 18% tax = 49.94. Soap: 80.00, no tax.
    expect(o.items.map((i) => [i.code, i.sellingPrice, i.discount, i.tax, i.amount])).toEqual([
      ['TEA-250', '92.49', '22.50', '49.94', '327.41'],
      ['SOAP-1', '40.00', '0.00', '0.00', '80.00'],
    ]);
    expect(o).toMatchObject({ invoiceNumber: 'INV-000001', status: 'pending', skuCount: 2, quantity: 5, subtotal: '357.47', discount: '22.50', tax: '49.94', total: '407.41', collected: '0.00', balance: '407.41', team: { name: 'North' } });
    expect(o.clientDetails).toEqual({ address: '12 Market Road, Pune', phone: '+91 9000001234' });
    expect((await place(mpAgent, { clientId: client.id, items: [{ productId: soap.id, quantity: 1 }] })).body.invoiceNumber).toBe('INV-000002');

    // Changing or deleting the product doesn't change the order.
    await adminAgent.put(`/api/v1/products/${tea.id}`, { name: 'Tea Premium', code: 'TEA-250', listPrice: 500, taxApplicable: true, taxPct: 5 });
    await adminAgent.post('/api/v1/products/bulk/delete', { ids: [tea.id] });
    const again = (await adminAgent.get(`/api/v1/orders/${o.id}`)).body as OrderDetailDTO;
    expect(again.items[0]).toMatchObject({ name: 'Tea 250g', listPrice: '99.99', taxPct: '18.00', amount: '327.41', productId: tea.id });
    expect(again.total).toBe('407.41');
    // A deleted product can't be ordered.
    const gone = await place(mpAgent, { clientId: client.id, items: [{ productId: tea.id, quantity: 1 }] });
    expect(fields(gone)['items.0.productId']).toBe('This product isn’t available');
  });

  it('gives concurrent orders distinct, consecutive invoice numbers', async () => {
    const { mpAgent, client, soap } = await setup();
    const results = await Promise.all(Array.from({ length: 12 }, () => place(mpAgent, { clientId: client.id, items: [{ productId: soap.id, quantity: 1 }] })));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const numbers = results.map((r) => (r.body as OrderDetailDTO).invoiceNumber).sort();
    expect(numbers).toEqual(Array.from({ length: 12 }, (_, i) => `INV-${String(i + 1).padStart(6, '0')}`));
  });

  it('enforces client visibility, discount limits, team settings and tasks', async () => {
    const { adminAgent, mpAgent, client, southOnly, tea, soap, north, rep, company } = await setup();
    const one = { productId: soap.id, quantity: 1 };
    expect(fields(await place(mpAgent, { clientId: southOnly.id, items: [one] })).clientId).toBe('This client isn’t available to you');

    let res = await place(mpAgent, { clientId: client.id, items: [{ productId: tea.id, quantity: 1, discountPct: 10.01 }, { productId: soap.id, quantity: 1, discountPct: 1 }] });
    expect(fields(res)).toMatchObject({ 'items.0.discountPct': 'At most 10.00%', 'items.1.discountPct': 'This product has no discount' });

    // Team settings: discounts off, collections off, orders only from tasks.
    expect((await adminAgent.put(`/api/v1/settings/orders/${north.id}`, { collectionEnabled: false, discountAllowed: false, onlyFromTasks: true })).status).toBe(200);
    res = await place(mpAgent, { clientId: client.id, items: [{ productId: tea.id, quantity: 1, discountPct: 5 }], payments: [{ amount: 10 }] });
    expect(fields(res)).toMatchObject({ 'items.0.discountPct': 'Discounts are turned off for your team', payments: 'Collections are turned off for your team', taskId: 'Your team places orders from tasks only' });

    const task = await prisma.task.create({
      data: { companyId: company.id, employeeId: rep.id, teamId: north.id, scheduledStart: new Date(Date.now() - 3600_000), scheduledEnd: new Date(Date.now() + 3600_000), status: 'not_started' },
    });
    expect(fields(await place(mpAgent, { clientId: client.id, taskId: task.id, items: [one] })).taskId).toBe('Start the task before placing an order from it');
    await prisma.task.update({ where: { id: task.id }, data: { status: 'in_progress', startedAt: new Date() } });
    res = await place(mpAgent, { clientId: client.id, taskId: task.id, items: [one] });
    expect(res.status).toBe(201);
    expect(res.body.task).toMatchObject({ id: task.id });
    expect(((await adminAgent.get(`/api/v1/orders?${range()}&taskId=${task.id}`)).body as OrderListDTO).total).toBe(1);

    // Someone else's task can't be used.
    const theirs = await prisma.task.create({ data: { companyId: company.id, scheduledStart: new Date(), scheduledEnd: new Date(Date.now() + 60_000), status: 'in_progress', startedAt: new Date() } });
    expect(fields(await place(mpAgent, { clientId: client.id, taskId: theirs.id, items: [one] })).taskId).toBe('Task not found');
  });
});

describe('collections', () => {
  it('sums payment records and never lets collections exceed the order total', async () => {
    const { mpAgent, client, soap } = await setup();
    let res = await place(mpAgent, { clientId: client.id, items: [{ productId: soap.id, quantity: 5 }], payments: [{ amount: 250 }] });
    expect(fields(res).payments).toBe('Collections can’t exceed the order total (200.00)');
    res = await place(mpAgent, { clientId: client.id, items: [{ productId: soap.id, quantity: 5 }], payments: [{ amount: 50, mode: 'Cash' }, { amount: '25.5' }] });
    const o = res.body as OrderDetailDTO;
    expect(o).toMatchObject({ total: '200.00', collected: '75.50', balance: '124.50' });
    expect(o.payments.map((p) => [p.amount, p.mode])).toEqual([['50.00', 'Cash'], ['25.50', null]]);

    res = await mpAgent.post(`/api/v1/tracking/orders/${o.id}/payments`, { amount: 124.51 });
    expect(res.status).toBe(400);
    expect(fields(res).amount).toBe('At most 124.50');

    // Two collections racing for the same balance: only one fits.
    const race = await Promise.all([mpAgent.post(`/api/v1/tracking/orders/${o.id}/payments`, { amount: 100 }), mpAgent.post(`/api/v1/tracking/orders/${o.id}/payments`, { amount: 100 })]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 400]);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: o.id }, include: { payments: true } });
    expect(row.collected.toFixed(2)).toBe('175.50');
    expect(row.payments.reduce((s, p) => s + Math.round(Number(p.amount) * 100), 0)).toBe(17550);

    await mpAgent.post(`/api/v1/tracking/orders/${o.id}/cancel`, {});
    expect((await mpAgent.post(`/api/v1/tracking/orders/${o.id}/payments`, { amount: 1 })).status).toBe(409);
  });
});

describe('approval and cancellation', () => {
  it('validates status transitions and who may make them', async () => {
    const { adminAgent, mpAgent, client, soap, company, admin } = await setup();
    const order = async () => (await place(mpAgent, { clientId: client.id, items: [{ productId: soap.id, quantity: 1 }] })).body as OrderDetailDTO;
    const a = await order();
    expect(a).toMatchObject({ canCancel: true, canDecide: false });
    expect((await mpAgent.post(`/api/v1/orders/${a.id}/decision`, { decision: 'approve' })).status).toBe(403);
    expect((await adminAgent.get(`/api/v1/orders/${a.id}`)).body).toMatchObject({ canDecide: true, canCancel: true });

    expect(fields(await adminAgent.post(`/api/v1/orders/${a.id}/decision`, { decision: 'reject' })).remarks).toBe('Give a reason for rejecting');
    let res = await adminAgent.post(`/api/v1/orders/${a.id}/decision`, { decision: 'approve', remarks: 'OK' });
    expect(res.body).toMatchObject({ status: 'approved', decidedBy: 'Test User', remarks: 'OK', canDecide: false });
    expect((await adminAgent.post(`/api/v1/orders/${a.id}/decision`, { decision: 'reject', remarks: 'Too late' })).status).toBe(409);

    // The placer can't cancel once approved; an approver can.
    res = await mpAgent.post(`/api/v1/tracking/orders/${a.id}/cancel`, {});
    expect(res.status).toBe(403);
    expect(res.body.error.message).toBe('Approved orders can only be cancelled by an approver.');
    expect((await adminAgent.post(`/api/v1/orders/${a.id}/cancel`, { remarks: 'Client closed' })).body).toMatchObject({ status: 'cancelled', remarks: 'Client closed' });
    expect((await adminAgent.post(`/api/v1/orders/${a.id}/cancel`, {})).status).toBe(409);

    const b = await order();
    expect((await mpAgent.post(`/api/v1/tracking/orders/${b.id}/cancel`, {})).body.status).toBe('cancelled');
    const c = await order();
    expect((await adminAgent.post(`/api/v1/orders/${c.id}/decision`, { decision: 'reject', remarks: 'Out of stock' })).body.status).toBe('rejected');
    expect((await adminAgent.post(`/api/v1/orders/${c.id}/cancel`, {})).status).toBe(409);

    // Nobody decides their own order.
    await prisma.employee.create({
      data: { companyId: company.id, userId: admin.id, firstName: 'Boss', lastName: 'Test', email: 'boss@example.com', emailNormalized: 'boss@example.com', countryCode: '+91', phone: '9000000009', userCode: 'oboss', joiningDate: dbDate('2024-01-01') },
    });
    const mine = (await place(adminAgent, { clientId: client.id, items: [{ productId: soap.id, quantity: 1 }] })).body as OrderDetailDTO;
    expect(mine.canDecide).toBe(false);
    expect((await adminAgent.post(`/api/v1/orders/${mine.id}/decision`, { decision: 'approve' })).status).toBe(403);
  });
});

describe('order lists', () => {
  it('filters, searches, sorts and totals; SKU Details; Marketing Person scope; CSV', async () => {
    const { adminAgent, mpAgent, client, soap, tea, other, south } = await setup();
    await place(mpAgent, { clientId: client.id, items: [{ productId: soap.id, quantity: 2 }] });
    const big = (await place(mpAgent, { clientId: client.id, items: [{ productId: tea.id, quantity: 1 }, { productId: soap.id, quantity: 3 }] })).body as OrderDetailDTO;
    const theirs = (await simulate(adminAgent, { employeeId: other.id, clientId: client.id, items: [{ productId: soap.id, quantity: 10 }], payments: [] })).body as OrderDetailDTO;
    expect(theirs).toMatchObject({ employee: { id: other.id }, team: { id: south.id }, total: '400.00' });
    const cancelled = (await place(mpAgent, { clientId: client.id, items: [{ productId: soap.id, quantity: 7 }] })).body as OrderDetailDTO;
    await mpAgent.post(`/api/v1/tracking/orders/${cancelled.id}/cancel`, {});

    const list = async (a: Agent, qs = '') => (await a.get(`/api/v1/orders?${range()}${qs}`)).body as OrderListDTO;
    let all = await list(adminAgent);
    expect(all.total).toBe(4);
    // Totals leave out rejected and cancelled orders: 2 + 4 + 10 units; 80 + 237.99 + 400.
    expect(all.totals).toEqual({ quantity: 16, value: '717.99' });
    expect(all.data[0]!.invoiceNumber).toBe('INV-000004'); // newest first
    expect((await list(adminAgent, '&sort=total:desc')).data[0]!.id).toBe(theirs.id);
    expect((await list(adminAgent, '&sort=invoiceNumber:asc')).data.map((o) => o.invoiceNumber)).toEqual(['INV-000001', 'INV-000002', 'INV-000003', 'INV-000004']);
    expect((await list(adminAgent, '&status=cancelled')).data.map((o) => o.id)).toEqual([cancelled.id]);
    expect((await list(adminAgent, `&teamId=${south.id}`)).data.map((o) => o.id)).toEqual([theirs.id]);
    expect((await list(adminAgent, `&employeeId=${other.id}`)).total).toBe(1);
    expect((await list(adminAgent, '&search=INV-000002')).data.map((o) => o.id)).toEqual([big.id]);
    expect((await list(adminAgent, '&search=other')).data.map((o) => o.id)).toEqual([theirs.id]);
    expect((await adminAgent.get(`/api/v1/orders?from=2026-01-01&to=2026-06-01`)).status).toBe(400); // over 93 days

    // SKU Details: one row per line.
    const sku = (await adminAgent.get(`/api/v1/orders/sku?${range()}&search=TEA`)).body as OrderSkuListDTO;
    expect(sku.data.map((s) => [s.invoiceNumber, s.code, s.quantity, s.amount])).toEqual([['INV-000002', 'TEA-250', 1, '117.99']]);
    const skuAll = (await adminAgent.get(`/api/v1/orders/sku?${range()}&sort=quantity:desc`)).body as OrderSkuListDTO;
    expect(skuAll.total).toBe(5);
    expect(skuAll.data[0]!.quantity).toBe(10);
    expect(skuAll.totals).toEqual({ quantity: 16, value: '717.99' });

    // Marketing Person: only their own orders.
    all = await list(mpAgent);
    expect(all.total).toBe(3);
    expect(all.data.every((o) => o.employee.name === 'Rep Test')).toBe(true);
    expect((await mpAgent.get(`/api/v1/orders/${theirs.id}`)).status).toBe(404);
    expect((await mpAgent.get(`/api/v1/orders.csv?${range()}`)).status).toBe(403);
    expect((await mpAgent.get('/api/v1/orders/options')).body.employees.map((e: { name: string }) => e.name)).toEqual(['Rep Test']);

    const csv = await adminAgent.get(`/api/v1/orders.csv?${range()}&sort=invoiceNumber:asc`);
    expect(csv.text.split('\r\n')[0]).toContain('Date,Order Invoice Number,Employee Name,Employee ID,Client Name,Team Name,Number of SKUs,Quantity');
    expect(csv.text).toMatch(/INV-000003,Other Test,\w+,Acme Stores,South,1,10,400\.00,0\.00,0\.00,400\.00,0\.00,400\.00,Pending/);
    const skuCsv = await adminAgent.get(`/api/v1/orders/sku.csv?${range()}&search=TEA`);
    expect(skuCsv.text).toContain('INV-000002,Rep Test,Acme Stores,North,Tea 250g,TEA-250,1,99.99,99.99,0.00,18.00,117.99,Pending');
  });
});

describe('overview', () => {
  it('computes KPIs, trend, stats, top products and the summary in the caller scope', async () => {
    const { adminAgent, mpAgent, client, soap, tea, other } = await setup();
    await place(mpAgent, { clientId: client.id, items: [{ productId: tea.id, quantity: 2, discountPct: 10 }] }); // 2 × 89.99 = 179.98 + 18% 32.40 = 212.38
    await simulate(adminAgent, { employeeId: other.id, clientId: client.id, items: [{ productId: soap.id, quantity: 3 }], payments: [] }); // 120.00
    const gone = (await place(mpAgent, { clientId: client.id, items: [{ productId: soap.id, quantity: 9 }] })).body as OrderDetailDTO;
    await mpAgent.post(`/api/v1/tracking/orders/${gone.id}/cancel`, {});

    const k = (await adminAgent.get('/api/v1/orders/overview/kpis')).body as OrderKpisDTO;
    // 5 units, taxable 179.98 + 120 = 299.98 → 60.00 per unit; discount 20.00 of list 319.98 → 6.25%; 10.00 per order.
    expect(k.today).toEqual({ orders: 2, value: '332.38', avgProductPrice: '60.00', avgDiscountPct: '6.25', avgDiscount: '10.00' });
    expect(k.yesterday.orders).toBe(0);
    expect(((await mpAgent.get('/api/v1/orders/overview/kpis')).body as OrderKpisDTO).today).toMatchObject({ orders: 1, value: '212.38' });

    const trend = (await adminAgent.get('/api/v1/orders/overview/trend?period=week&metric=quantity')).body as OrderTrendDTO;
    expect(trend.points).toHaveLength(7);
    expect(trend.points.find((p) => p.date === today())!.value).toBe('5');
    const month = (await adminAgent.get('/api/v1/orders/overview/trend?period=month&metric=value')).body as OrderTrendDTO;
    expect(month.points[0]!.date.endsWith('-01')).toBe(true);
    expect(month.points.find((p) => p.date === today())!.value).toBe('332.38');

    const stats = (await adminAgent.get('/api/v1/orders/overview/stats?period=week&metric=quantity')).body as OrderStatsDTO;
    expect(stats.byTeam).toEqual([{ name: 'South', value: '3' }, { name: 'North', value: '2' }]);
    expect(stats.byStatus).toEqual([{ status: 'pending', value: '5' }, { status: 'approved', value: '0' }, { status: 'rejected', value: '0' }, { status: 'cancelled', value: '9' }]);

    const top = (await adminAgent.get('/api/v1/orders/overview/top-products?period=week')).body as TopProductDTO[];
    expect(top.map((t) => [t.code, t.quantity, t.value])).toEqual([['TEA-250', 2, '212.38'], ['SOAP-1', 3, '120.00']]);
    expect(((await adminAgent.get('/api/v1/orders/overview/top-products?period=week&search=soap')).body as TopProductDTO[]).map((t) => t.code)).toEqual(['SOAP-1']);

    const summary = (await adminAgent.get(`/api/v1/orders/overview/summary?${range()}`)).body as Paginated<OrderSummaryRowDTO>;
    expect(summary.total).toBe(2);
    expect(summary.data[0]).toMatchObject({ code: 'TEA-250', category: 'Beverages', orders: 1, quantity: 2, value: '212.38' });
    expect((await adminAgent.get(`/api/v1/orders/overview/summary.csv?${range()}`)).text).toContain('Soap Bar,SOAP-1,Personal Care,1,3,120.00');
    expect((await mpAgent.get(`/api/v1/orders/overview/summary.csv?${range()}`)).status).toBe(403);
  });
});

describe('receipt template and team settings', () => {
  it('saves and resets the receipt template', async () => {
    const { adminAgent, mpAgent } = await setup();
    let t = (await adminAgent.get('/api/v1/orders/receipt-template')).body as ReceiptTemplateDTO;
    expect(t).toMatchObject({ title: 'RECEIPT', companyName: 'Test Co', isDefault: true });
    expect(fields(await adminAgent.put('/api/v1/orders/receipt-template', { title: '', companyName: 'X' })).title).toBe('Receipt title is required');
    t = (await adminAgent.put('/api/v1/orders/receipt-template', { title: 'TAX INVOICE', companyName: 'Test Co Pvt Ltd', address: '1 Main St', terms: 'Pay in 15 days.' })).body;
    expect(t).toMatchObject({ title: 'TAX INVOICE', address: '1 Main St', isDefault: false });
    expect((await mpAgent.get('/api/v1/orders/receipt-template')).body.title).toBe('TAX INVOICE');
    expect((await mpAgent.put('/api/v1/orders/receipt-template', { title: 'Mine', companyName: 'Mine' })).status).toBe(403);
    t = (await adminAgent.post('/api/v1/orders/receipt-template/reset')).body;
    expect(t).toMatchObject({ title: 'RECEIPT', companyName: 'Test Co', isDefault: true });
  });

  it('lists team settings with defaults, saves and copies them', async () => {
    const { adminAgent, mpAgent, north, south } = await setup();
    let list = (await adminAgent.get('/api/v1/settings/orders')).body as TeamOrderSettingsDTO[];
    expect(list.map((s) => [s.team.name, s.saved, s.collectionEnabled, s.discountAllowed, s.onlyFromTasks])).toEqual([
      ['North', false, true, true, false],
      ['South', false, true, true, false],
    ]);
    await adminAgent.put(`/api/v1/settings/orders/${north.id}`, { collectionEnabled: false, discountAllowed: true, onlyFromTasks: true });
    expect(fields(await adminAgent.post('/api/v1/settings/orders/copy', { fromTeamId: north.id, toTeamIds: [north.id] })).toTeamIds).toBe('Choose other teams');
    expect((await adminAgent.post('/api/v1/settings/orders/copy', { fromTeamId: north.id, toTeamIds: [south.id] })).body).toEqual({ copied: 1 });
    list = (await adminAgent.get('/api/v1/settings/orders')).body;
    expect(list.find((s) => s.team.id === south.id)).toMatchObject({ saved: true, collectionEnabled: false, discountAllowed: true, onlyFromTasks: true });
    expect((await mpAgent.get('/api/v1/settings/orders')).status).toBe(403);
    expect((await adminAgent.put(`/api/v1/settings/orders/00000000-0000-4000-8000-000000000000`, { collectionEnabled: true, discountAllowed: true, onlyFromTasks: false })).status).toBe(404);
  });
});

describe('access', () => {
  it('requires the Order module, keeps API tokens read-only, and gates the simulator per scope', async () => {
    const { email } = await createUser({ role: 'ADMIN', modules: ['dashboard'] });
    const agent = await loginAs(email);
    expect((await agent.get('/api/v1/products')).status).toBe(403);
    expect((await agent.get(`/api/v1/orders?${range()}`)).status).toBe(403);

    const { adminAgent, mpAgent, client, soap, other, north } = await setup();
    const order = (await place(mpAgent, { clientId: client.id, items: [{ productId: soap.id, quantity: 1 }] })).body as OrderDetailDTO;
    const key = (await adminAgent.post('/api/v1/settings/api-keys', { name: 'ERP sync', modules: ['orders'] })).body.key as string;
    const auth = { Authorization: `Bearer ${key}` };
    expect((await request(app).get(`/api/v1/orders?${range()}`).set(auth)).status).toBe(200);
    expect((await request(app).get(`/api/v1/orders.csv?${range()}`).set(auth)).status).toBe(200);
    expect((await request(app).post('/api/v1/products').set(auth).send({ name: 'X1', code: 'X1', listPrice: 1 })).status).toBe(403);
    expect((await request(app).post('/api/v1/tracking/orders').set(auth).send({ clientId: client.id, items: [{ productId: soap.id, quantity: 1 }] })).status).toBe(403);
    expect((await request(app).post(`/api/v1/orders/${order.id}/decision`).set(auth).send({ decision: 'approve' })).status).toBe(403);
    expect((await request(app).post(`/api/v1/orders/${order.id}/cancel`).set(auth).send({})).status).toBe(403);

    // The simulator acts for anyone only for all-scope users, and follows the team's settings.
    await adminAgent.put(`/api/v1/settings/orders/${north.id}`, { collectionEnabled: false, discountAllowed: false, onlyFromTasks: false });
    const sim = (await simulate(mpAgent, { employeeId: other.id })).body as OrderDetailDTO;
    expect(sim.employee.name).toBe('Rep Test');
    expect(sim.items.every((i) => i.discountPct === '0.00')).toBe(true);
    expect(sim.payments).toEqual([]);
    expect(((await simulate(adminAgent, { employeeId: other.id })).body as OrderDetailDTO).employee.name).toBe('Other Test');
  });
});
