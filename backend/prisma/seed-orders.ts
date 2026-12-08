/**
 * Order & Products development data. Entirely synthetic: invented product names and SKU IDs, orders
 * placed by the seeded employees to the seeded demo clients. Nothing comes from a real catalogue.
 *
 * Re-runnable: records the seed owns are replaced on every run:
 * - products with a SKU ID starting "DEMO-"
 * - orders whose notes are DEMO_NOTE (with their lines and payments)
 *
 * Prices go through the same pricing helpers as the API (exact paise arithmetic, tax on top), and
 * each order respects the product's discount limit and the client's visibility to the employee.
 * Mix over the last 30 days: most older orders approved, some rejected or cancelled, recent ones
 * pending; about half carry a full or partial collection; some are linked to the employee's task.
 */
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { fromMinor, invoiceNumber, priceLine, priceOrder, toMinor } from '@fieldops/shared';
import { addDays, localDateKey, zonedTimeToUtc, localDayBounds } from '../src/utils/dates.js';

const MARK = 'DEMO-';
export const DEMO_ORDER_NOTE = 'Synthetic order from the development seed.';
const DAYS = 30;
const PER_DAY = 20;

function rand(...parts: (string | number)[]) {
  let h = 2166136261;
  for (const c of parts.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}
const pick = <T>(list: readonly T[], r: number) => list[Math.floor(r * list.length) % list.length]!;

/** [name, category, list price, tax %, max discount % (0 = no discount)] */
const PRODUCTS: [string, string, string, string, string][] = [
  ['Morning Leaf Tea 250g', 'Beverages', '145.00', '5.00', '10.00'],
  ['Morning Leaf Tea 1kg', 'Beverages', '520.00', '5.00', '12.00'],
  ['Hill Roast Coffee 200g', 'Beverages', '310.00', '5.00', '8.00'],
  ['Citrus Splash 1L', 'Beverages', '95.00', '12.00', '0.00'],
  ['Mango Nectar 1L', 'Beverages', '110.00', '12.00', '5.00'],
  ['Crunchy Oat Biscuits', 'Snacks', '40.00', '18.00', '0.00'],
  ['Masala Peanuts 200g', 'Snacks', '55.00', '12.00', '5.00'],
  ['Salted Crisps 90g', 'Snacks', '30.00', '12.00', '0.00'],
  ['Choco Wafer Pack', 'Snacks', '60.00', '18.00', '10.00'],
  ['Trail Mix 250g', 'Snacks', '180.00', '12.00', '7.50'],
  ['Herbal Soap 100g', 'Personal Care', '38.00', '18.00', '0.00'],
  ['Aloe Face Wash 150ml', 'Personal Care', '165.00', '18.00', '10.00'],
  ['Mint Toothpaste 150g', 'Personal Care', '92.00', '18.00', '5.00'],
  ['Coconut Hair Oil 200ml', 'Personal Care', '120.00', '18.00', '8.00'],
  ['Cotton Buds 100s', 'Personal Care', '45.00', '12.00', '0.00'],
  ['Lemon Dish Gel 500ml', 'Home Care', '99.00', '18.00', '10.00'],
  ['Floor Cleaner 1L', 'Home Care', '175.00', '18.00', '12.00'],
  ['Detergent Powder 1kg', 'Home Care', '135.00', '18.00', '8.00'],
  ['Glass Cleaner 500ml', 'Home Care', '110.00', '18.00', '5.00'],
  ['Scrub Pads 3s', 'Home Care', '35.00', '12.00', '0.00'],
  ['Basmati Rice 5kg', 'Staples', '640.00', '5.00', '6.00'],
  ['Whole Wheat Atta 5kg', 'Staples', '285.00', '0.00', '5.00'],
  ['Toor Dal 1kg', 'Staples', '165.00', '0.00', '4.00'],
  ['Sunflower Oil 1L', 'Staples', '155.00', '5.00', '5.00'],
  ['Rock Salt 1kg', 'Staples', '28.00', '0.00', '0.00'],
  ['Sugar 1kg', 'Staples', '48.00', '5.00', '0.00'],
  ['Turmeric Powder 200g', 'Spices', '62.00', '5.00', '10.00'],
  ['Red Chilli Powder 200g', 'Spices', '70.00', '5.00', '10.00'],
  ['Garam Masala 100g', 'Spices', '85.00', '5.00', '12.50'],
  ['Cumin Seeds 200g', 'Spices', '95.00', '5.00', '7.00'],
];

interface Emp {
  id: string;
  userId: string | null;
  teamId: string | null;
}
interface Cli {
  id: string;
  visibility: string;
  visibleTeamIds: string[];
  visibleEmployeeIds: string[];
  createdById: string | null;
}
const visible = (c: Cli, e: Emp) =>
  c.visibility === 'everyone' || (c.visibility === 'teams' && !!e.teamId && c.visibleTeamIds.includes(e.teamId)) || (c.visibility === 'employees' && c.visibleEmployeeIds.includes(e.id)) || (!!e.userId && c.createdById === e.userId);

/**
 * Runs before the Clients seed, which deletes and recreates the demo clients: orders can't outlive
 * their client, so every order for a demo client goes first (seeded ones, and any placed in
 * development or E2E runs).
 */
export async function clearDemoClientOrders(prisma: PrismaClient, companyId: string) {
  const { count } = await prisma.order.deleteMany({ where: { companyId, client: { code: { startsWith: MARK } } } });
  return count;
}

export async function seedOrders(prisma: PrismaClient, companyId: string, tz: string, adminUserId: string, mpUserId: string | undefined) {
  // Orders first: their lines point at the products being replaced.
  await prisma.order.deleteMany({ where: { companyId, notes: DEMO_ORDER_NOTE } });
  await prisma.product.deleteMany({ where: { companyId, code: { startsWith: MARK }, items: { none: {} } } });
  await prisma.product.updateMany({ where: { companyId, code: { startsWith: MARK }, deletedAt: null }, data: { deletedAt: new Date() } });

  await prisma.product.createMany({
    data: PRODUCTS.map(([name, category, listPrice, taxPct, maxDiscountPct], i) => ({
      companyId,
      name,
      code: `${MARK}SKU-${String(i + 1).padStart(3, '0')}`,
      description: `${category} line, demo catalogue.`,
      category,
      listPrice,
      taxApplicable: taxPct !== '0.00',
      taxPct,
      discountApplicable: maxDiscountPct !== '0.00',
      maxDiscountPct,
      createdById: adminUserId,
      updatedById: adminUserId,
    })),
  });
  const products = await prisma.product.findMany({ where: { companyId, code: { startsWith: MARK }, deletedAt: null }, orderBy: { code: 'asc' } });

  const employees: Emp[] = await prisma.employee.findMany({ where: { companyId, deletedAt: null, active: true, teamId: { not: null } }, select: { id: true, userId: true, teamId: true }, orderBy: { userCode: 'asc' } });
  const clients: Cli[] = await prisma.client.findMany({ where: { companyId, deletedAt: null, code: { startsWith: MARK } }, select: { id: true, visibility: true, visibleTeamIds: true, visibleEmployeeIds: true, createdById: true }, orderBy: { code: 'asc' } });
  if (!employees.length || !clients.length || !products.length) return { products: products.length, orders: 0 };
  const mp = employees.find((e) => e.userId && e.userId === mpUserId);

  const today = localDateKey(new Date(), tz);
  const first = addDays(today, -(DAYS - 1));
  const tasks = await prisma.task.findMany({
    where: { companyId, deletedAt: null, status: 'completed', employeeId: { in: employees.map((e) => e.id) }, scheduledStart: { gte: localDayBounds(first, tz).start } },
    select: { id: true, employeeId: true, scheduledStart: true },
  });
  const taskOf = new Map(tasks.map((t) => [`${t.employeeId}|${localDateKey(t.scheduledStart, tz)}`, t.id]));

  const seq = await prisma.order.aggregate({ where: { companyId }, _max: { invoiceSeq: true } });
  let next = (seq._max.invoiceSeq ?? 0) + 1;
  const now = Date.now();

  type Planned = { day: string; key: string; at: Date; emp: Emp };
  const planned: Planned[] = [];
  for (let d = 0; d < DAYS; d++) {
    const day = addDays(first, d);
    for (let k = 0; k < PER_DAY; k++) {
      const key = `${day}|${k}`;
      // The Marketing Person login places one order every day, so their scope always has data.
      const emp = k === 0 && mp ? mp : pick(employees, rand(key, 'emp'));
      const minutes = 9 * 60 + 30 + Math.floor(rand(key, 'time') * 9 * 60);
      const at = zonedTimeToUtc(day, `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`, tz);
      if (at.getTime() > now - 10 * 60_000) continue;
      planned.push({ day, key, at, emp });
    }
  }
  planned.sort((a, b) => a.at.getTime() - b.at.getTime());

  const orders: object[] = [];
  const items: object[] = [];
  const payments: object[] = [];
  for (const p of planned) {
    const options = clients.filter((c) => visible(c, p.emp));
    if (!options.length) continue;
    const client = pick(options, rand(p.key, 'client'));
    const count = 1 + Math.floor(rand(p.key, 'lines') * 4);
    const chosen = [...products].sort((a, b) => rand(p.key, a.code) - rand(p.key, b.code)).slice(0, count);
    const lines = chosen.map((prod, i) => {
      const max = Number(prod.maxDiscountPct);
      const discountPct = prod.discountApplicable && rand(p.key, 'disc', i) < 0.4 ? fromMinor(BigInt(Math.max(1, Math.floor(rand(p.key, 'pct', i) * max))) * 100n) : '0.00';
      const quantity = 1 + Math.floor(rand(p.key, 'qty', i) * 12);
      const taxPct = prod.taxApplicable ? prod.taxPct.toFixed(2) : '0.00';
      return { prod, position: i, quantity, discountPct, taxPct, ...priceLine({ listPrice: prod.listPrice.toFixed(2), quantity, discountPct, taxPct }) };
    });
    const totals = priceOrder(lines);

    const age = (now - p.at.getTime()) / 86_400_000;
    const r = rand(p.key, 'status');
    const status = age < 1.5 ? (r < 0.85 ? 'pending' : 'cancelled') : r < 0.72 ? 'approved' : r < 0.82 ? 'pending' : r < 0.92 ? 'rejected' : 'cancelled';
    const decided = status === 'approved' || status === 'rejected' || (status === 'cancelled' && age >= 1.5);
    const decidedAt = new Date(Math.min(now, p.at.getTime() + (2 + rand(p.key, 'dec') * 20) * 3600_000));

    const id = randomUUID();
    let collected = 0n;
    if (status === 'pending' || status === 'approved') {
      const c = rand(p.key, 'pay');
      const total = toMinor(totals.total);
      const amount = c < 0.3 ? total : c < 0.5 ? total / 2n : 0n;
      if (amount > 0n) {
        collected = amount;
        payments.push({ id: randomUUID(), orderId: id, amount: fromMinor(amount), paidAt: new Date(p.at.getTime() + 5 * 60_000), mode: pick(['Cash', 'UPI', 'Cheque'], rand(p.key, 'mode')), reference: null, recordedById: p.emp.userId });
      }
    }
    const seqNo = next++;
    orders.push({
      id,
      companyId,
      invoiceSeq: seqNo,
      invoiceNumber: invoiceNumber(seqNo),
      employeeId: p.emp.id,
      teamId: p.emp.teamId,
      clientId: client.id,
      taskId: rand(p.key, 'task') < 0.5 ? (taskOf.get(`${p.emp.id}|${p.day}`) ?? null) : null,
      orderedAt: p.at,
      status,
      skuCount: lines.length,
      quantity: totals.quantity,
      subtotal: totals.subtotal,
      discount: totals.discount,
      tax: totals.tax,
      total: totals.total,
      collected: fromMinor(collected),
      notes: DEMO_ORDER_NOTE,
      placedById: p.emp.userId,
      decidedById: decided ? adminUserId : null,
      decidedAt: decided ? decidedAt : null,
      remarks: status === 'rejected' ? pick(['Out of stock', 'Credit limit reached', 'Duplicate order'], rand(p.key, 'why')) : status === 'cancelled' ? 'Client changed the order' : null,
    });
    for (const l of lines)
      items.push({
        id: randomUUID(),
        orderId: id,
        productId: l.prod.id,
        position: l.position,
        name: l.prod.name,
        code: l.prod.code,
        quantity: l.quantity,
        listPrice: l.prod.listPrice,
        discountPct: l.discountPct,
        sellingPrice: l.sellingPrice,
        discount: l.discount,
        taxPct: l.taxPct,
        tax: l.tax,
        amount: l.amount,
      });
  }

  await prisma.order.createMany({ data: orders as never });
  await prisma.orderItem.createMany({ data: items as never });
  await prisma.orderPayment.createMany({ data: payments as never });
  // The next field order continues after the seeded numbers.
  const last = next - 1;
  await prisma.orderSequence.upsert({ where: { companyId }, create: { companyId, last }, update: { last } });
  return { products: products.length, orders: orders.length };
}
