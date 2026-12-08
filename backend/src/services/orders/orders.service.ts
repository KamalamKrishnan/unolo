import { Prisma } from '../../generated/prisma/client.js';
import {
  ORDER_LIVE_STATUSES,
  ORDER_SKU_SORTS,
  ORDER_SORTS,
  ORDER_STATUS_LABELS,
  compareMoney,
  fromMinor,
  hasPermission,
  invoiceNumber,
  priceLine,
  priceOrder,
  sumMoney,
  toMinor,
  type OrderDecision,
  type OrderDetailDTO,
  type OrderDTO,
  type OrderListDTO,
  type OrderOptionsDTO,
  type OrderPaymentParsed,
  type OrderPlaceParsed,
  type OrderQuery,
  type OrderSkuListDTO,
  type OrderSkuRowDTO,
  type OrderStatus,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, conflict, forbidden, notFound, validationError } from '../../utils/errors.js';
import { localDayBounds, localDateKey, localTime } from '../../utils/dates.js';
import { toCsv } from '../../utils/csv.js';
import { companyTz, employeeRef, employeeScope } from '../attendance/engine.js';
import { iso, phoneOf, searchWords, sortOf, userNames } from '../clients/common.js';
import { settingsForTeam } from './config.service.js';
import { dec } from './products.service.js';
import { orderDecided, orderPlaced } from '../notifications/events.js';

export const ORDER_CSV_LIMIT = 10_000;
/** Field events may be stamped a little ahead of the server clock (phone clock drift). */
const CLOCK_SKEW_MS = 5 * 60_000;

/* ------------------------------------------------------------------ */
/* Scope                                                               */
/* ------------------------------------------------------------------ */

/** All-scope callers see every order; own-scope callers see orders placed by themselves and their reports. */
export async function orderScope(auth: AuthContext): Promise<{ all: boolean; employeeIds: string[]; where: Prisma.OrderWhereInput }> {
  const base: Prisma.OrderWhereInput = { companyId: auth.companyId };
  if (auth.session.user.scope === 'all') return { all: true, employeeIds: [], where: base };
  const employeeIds = (await prisma.employee.findMany({ where: employeeScope(auth), select: { id: true } })).map((e) => e.id);
  return { all: false, employeeIds, where: { ...base, employeeId: { in: employeeIds } } };
}

interface Placer {
  id: string;
  userId: string | null;
  teamId: string | null;
}

/** Clients an employee may use: visible to everyone, to their team, to them, or created by them. */
export function clientsVisibleTo(companyId: string, emp: Placer): Prisma.ClientWhereInput {
  const or: Prisma.ClientWhereInput[] = [{ visibility: 'everyone' }, { visibility: 'employees', visibleEmployeeIds: { has: emp.id } }];
  if (emp.teamId) or.push({ visibility: 'teams', visibleTeamIds: { has: emp.teamId } });
  if (emp.userId) or.push({ createdById: emp.userId });
  return { companyId, deletedAt: null, OR: or };
}

/* ------------------------------------------------------------------ */
/* DTOs                                                                */
/* ------------------------------------------------------------------ */

const employeeSelect = { id: true, firstName: true, lastName: true, internalId: true, userCode: true, userId: true, reportingManagerId: true } as const;
export const orderInclude = {
  employee: { select: employeeSelect },
  client: { select: { id: true, name: true, address: true, city: true, countryCode: true, contactNumber: true } },
  team: { select: { id: true, name: true } },
  task: { select: { id: true, scheduledStart: true, template: { select: { name: true } } } },
} satisfies Prisma.OrderInclude;
type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

const taskLabel = (t: NonNullable<OrderRow['task']>, tz: string) => `${t.template?.name ?? 'Default task'} · ${localDateKey(t.scheduledStart, tz)}`;

export function toDTO(r: OrderRow, tz: string): OrderDTO {
  return {
    id: r.id,
    invoiceNumber: r.invoiceNumber,
    orderedAt: iso(r.orderedAt),
    employee: employeeRef(r.employee),
    client: { id: r.client.id, name: r.client.name },
    team: r.team,
    task: r.task ? { id: r.task.id, name: taskLabel(r.task, tz) } : null,
    status: r.status as OrderStatus,
    skuCount: r.skuCount,
    quantity: r.quantity,
    subtotal: dec(r.subtotal),
    discount: dec(r.discount),
    tax: dec(r.tax),
    total: dec(r.total),
    collected: dec(r.collected),
    balance: fromMinor(toMinor(dec(r.total)) - toMinor(dec(r.collected))),
  };
}

/* ------------------------------------------------------------------ */
/* Status rules (inferred: the reference tenant had no orders)         */
/* ------------------------------------------------------------------ */

const can = (auth: AuthContext, p: 'orders:approve' | 'orders:create') => !auth.apiKeyId && hasPermission(auth.session.user.permissions, p);
const placedBy = (auth: AuthContext, r: { employee: { userId: string | null } }) => r.employee.userId === auth.userId;

/** Approvers decide pending orders they can see, except their own. */
export const canDecide = (auth: AuthContext, r: { status: string; employee: { userId: string | null } }) => r.status === 'pending' && can(auth, 'orders:approve') && !placedBy(auth, r);

/** The person who placed an order may cancel it while pending; approvers may cancel others' pending or approved orders. */
export function canCancel(auth: AuthContext, r: { status: string; employee: { userId: string | null } }) {
  if (placedBy(auth, r)) return r.status === 'pending' && can(auth, 'orders:create');
  return (r.status === 'pending' || r.status === 'approved') && can(auth, 'orders:approve');
}

async function detailDTO(auth: AuthContext, id: string, tz: string): Promise<OrderDetailDTO> {
  const r = await prisma.order.findUniqueOrThrow({
    where: { id },
    include: { ...orderInclude, items: { orderBy: { position: 'asc' } }, payments: { orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }] } },
  });
  const names = await userNames([r.decidedById, ...r.payments.map((p) => p.recordedById)]);
  const address = [r.client.address, r.client.city].filter(Boolean).join(', ') || null;
  return {
    ...toDTO(r, tz),
    items: r.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      name: i.name,
      code: i.code,
      quantity: i.quantity,
      listPrice: dec(i.listPrice),
      discountPct: dec(i.discountPct),
      sellingPrice: dec(i.sellingPrice),
      discount: dec(i.discount),
      taxPct: dec(i.taxPct),
      tax: dec(i.tax),
      amount: dec(i.amount),
    })),
    payments: r.payments.map((p) => ({ id: p.id, amount: dec(p.amount), paidAt: iso(p.paidAt), mode: p.mode, reference: p.reference, recordedBy: p.recordedById ? (names.get(p.recordedById) ?? null) : null })),
    clientDetails: { address, phone: phoneOf(r.client) || null },
    notes: r.notes,
    lat: r.lat,
    lng: r.lng,
    decidedBy: r.decidedById ? (names.get(r.decidedById) ?? null) : null,
    decidedAt: r.decidedAt ? iso(r.decidedAt) : null,
    remarks: r.remarks,
    canDecide: canDecide(auth, r),
    canCancel: canCancel(auth, r),
  };
}

async function findInScope(auth: AuthContext, id: string) {
  const scope = await orderScope(auth);
  const row = await prisma.order.findFirst({ where: { ...scope.where, id }, include: orderInclude });
  if (!row) throw notFound('Order not found.');
  return row;
}

export async function getOrder(auth: AuthContext, id: string) {
  await findInScope(auth, id);
  return detailDTO(auth, id, await companyTz(auth.companyId));
}

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

type Filters = Omit<OrderQuery, 'page' | 'pageSize' | 'sort'>;

function searchOr(t: string): Prisma.OrderWhereInput[] {
  return [
    { invoiceNumber: { contains: t, mode: 'insensitive' } },
    { client: { name: { contains: t, mode: 'insensitive' } } },
    { employee: { firstName: { contains: t, mode: 'insensitive' } } },
    { employee: { lastName: { contains: t, mode: 'insensitive' } } },
    { team: { name: { contains: t, mode: 'insensitive' } } },
  ];
}

export async function listWhere(auth: AuthContext, q: Filters, tz: string, opts: { skipSearch?: boolean } = {}): Promise<Prisma.OrderWhereInput> {
  const scope = await orderScope(auth);
  const and: Prisma.OrderWhereInput[] = [scope.where, { orderedAt: { gte: localDayBounds(q.from, tz).start, lt: localDayBounds(q.to, tz).end } }];
  if (!opts.skipSearch) for (const t of searchWords(q.search)) and.push({ OR: searchOr(t) });
  if (q.status.length) and.push({ status: { in: q.status } });
  if (q.teamId.length) and.push({ teamId: { in: q.teamId } });
  if (q.employeeId.length) and.push({ employeeId: { in: q.employeeId } });
  if (q.taskId) and.push({ taskId: q.taskId });
  return { AND: and };
}

function orderBy(sort: string | undefined): Prisma.OrderOrderByWithRelationInput[] {
  const [field, dir] = sortOf(sort ?? 'orderedAt:desc', ORDER_SORTS);
  const map: Record<(typeof ORDER_SORTS)[number], Prisma.OrderOrderByWithRelationInput> = {
    orderedAt: { orderedAt: dir },
    invoiceNumber: { invoiceSeq: dir },
    employee: { employee: { firstName: dir } },
    client: { client: { name: dir } },
    team: { team: { name: dir } },
    skuCount: { skuCount: dir },
    quantity: { quantity: dir },
    total: { total: dir },
    collected: { collected: dir },
    status: { status: dir },
  };
  return [map[field], { orderedAt: 'desc' }, { id: 'asc' }];
}

async function liveTotals(where: Prisma.OrderWhereInput) {
  const s = await prisma.order.aggregate({ where: { AND: [where, { status: { in: [...ORDER_LIVE_STATUSES] } }] }, _sum: { quantity: true, total: true } });
  return { quantity: s._sum.quantity ?? 0, value: dec(s._sum.total) };
}

export async function listOrders(auth: AuthContext, q: OrderQuery): Promise<OrderListDTO> {
  const tz = await companyTz(auth.companyId);
  const where = await listWhere(auth, q, tz);
  const [total, rows, totals] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({ where, include: orderInclude, orderBy: orderBy(q.sort), skip: q.page * q.pageSize, take: q.pageSize }),
    liveTotals(where),
  ]);
  return { data: rows.map((r) => toDTO(r, tz)), total, page: q.page, pageSize: q.pageSize, totals };
}

export const skuInclude = { order: { include: orderInclude } } satisfies Prisma.OrderItemInclude;

/** SKU Details rows: each line must match every search word itself (its name or SKU ID) or through its order. */
export async function skuWhere(auth: AuthContext, q: Filters, tz: string): Promise<Prisma.OrderItemWhereInput> {
  const and: Prisma.OrderItemWhereInput[] = [{ order: await listWhere(auth, q, tz, { skipSearch: true }) }];
  for (const t of searchWords(q.search))
    and.push({ OR: [{ name: { contains: t, mode: 'insensitive' } }, { code: { contains: t, mode: 'insensitive' } }, { order: { OR: searchOr(t) } }] });
  return { AND: and };
}

function skuOrderBy(sort: string | undefined): Prisma.OrderItemOrderByWithRelationInput[] {
  const [field, dir] = sortOf(sort ?? 'orderedAt:desc', ORDER_SKU_SORTS);
  const map: Record<(typeof ORDER_SKU_SORTS)[number], Prisma.OrderItemOrderByWithRelationInput> = {
    orderedAt: { order: { orderedAt: dir } },
    invoiceNumber: { order: { invoiceSeq: dir } },
    product: { name: dir },
    code: { code: dir },
    quantity: { quantity: dir },
    amount: { amount: dir },
  };
  return [map[field], { order: { orderedAt: 'desc' } }, { position: 'asc' }, { id: 'asc' }];
}

/** "SKU Details": one row per product line of the matching orders. */
export async function listOrderSkus(auth: AuthContext, q: OrderQuery): Promise<OrderSkuListDTO> {
  const tz = await companyTz(auth.companyId);
  const where = await skuWhere(auth, q, tz);
  const [total, rows, sums] = await Promise.all([
    prisma.orderItem.count({ where }),
    prisma.orderItem.findMany({ where, include: skuInclude, orderBy: skuOrderBy(q.sort), skip: q.page * q.pageSize, take: q.pageSize }),
    prisma.orderItem.aggregate({ where: { AND: [where, { order: { status: { in: [...ORDER_LIVE_STATUSES] } } }] }, _sum: { quantity: true, amount: true } }),
  ]);
  return { data: rows.map((i) => skuDTO(i, tz)), total, page: q.page, pageSize: q.pageSize, totals: { quantity: sums._sum.quantity ?? 0, value: dec(sums._sum.amount) } };
}

export function skuDTO(i: Prisma.OrderItemGetPayload<{ include: typeof skuInclude }>, tz: string): OrderSkuRowDTO {
  const o = toDTO(i.order, tz);
  return {
    id: i.id,
    orderId: o.id,
    invoiceNumber: o.invoiceNumber,
    orderedAt: o.orderedAt,
    employee: o.employee,
    client: o.client,
    team: o.team,
    status: o.status,
    name: i.name,
    code: i.code,
    quantity: i.quantity,
    listPrice: dec(i.listPrice),
    sellingPrice: dec(i.sellingPrice),
    discount: dec(i.discount),
    tax: dec(i.tax),
    amount: dec(i.amount),
  };
}

export async function orderOptions(auth: AuthContext): Promise<OrderOptionsDTO> {
  const scope = await orderScope(auth);
  const [teams, employees] = await Promise.all([
    prisma.team.findMany({ where: { companyId: auth.companyId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.employee.findMany({ where: { ...employeeScope(auth), ...(scope.all ? {} : { id: { in: scope.employeeIds } }) }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true } }),
  ]);
  return { teams, employees: employees.map(employeeRef) };
}

/* ------------------------------------------------------------------ */
/* Placing an order (field app, simulator)                             */
/* ------------------------------------------------------------------ */

function eventTime(at: string | undefined, now: Date, field: string) {
  const t = at ? new Date(at) : now;
  if (t.getTime() > now.getTime() + CLOCK_SKEW_MS) throw badRequest('The time is in the future.', { [field]: 'Cannot be in the future' });
  return t;
}

/**
 * Places an order as `emp`, enforcing the team's order settings, client visibility, task rules and
 * product discount limits. Prices are copied from the products and computed here, never taken from
 * the caller. The invoice number comes from a per-company counter incremented atomically in the same
 * transaction, so concurrent orders never share one.
 */
export async function placeOrderAs(auth: AuthContext, emp: Placer, input: OrderPlaceParsed): Promise<string> {
  const now = new Date();
  const settings = await settingsForTeam(emp.teamId);
  const errors: Record<string, string> = {};

  const client = await prisma.client.findFirst({ where: { ...clientsVisibleTo(auth.companyId, emp), id: input.clientId }, select: { id: true } });
  if (!client) errors.clientId = 'This client isn’t available to you';

  if (input.taskId) {
    const task = await prisma.task.findFirst({ where: { id: input.taskId, companyId: auth.companyId, deletedAt: null, employeeId: emp.id }, select: { status: true } });
    if (!task) errors.taskId = 'Task not found';
    else if (task.status === 'not_started') errors.taskId = 'Start the task before placing an order from it';
  } else if (settings.onlyFromTasks) errors.taskId = 'Your team places orders from tasks only';

  const products = await prisma.product.findMany({ where: { companyId: auth.companyId, deletedAt: null, id: { in: input.items.map((i) => i.productId) } } });
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = input.items.flatMap((item, i) => {
    const p = byId.get(item.productId);
    if (!p) {
      errors[`items.${i}.productId`] = 'This product isn’t available';
      return [];
    }
    if (item.discountPct !== '0.00') {
      if (!settings.discountAllowed) errors[`items.${i}.discountPct`] = 'Discounts are turned off for your team';
      else if (!p.discountApplicable) errors[`items.${i}.discountPct`] = 'This product has no discount';
      else if (compareMoney(item.discountPct, dec(p.maxDiscountPct)) > 0) errors[`items.${i}.discountPct`] = `At most ${dec(p.maxDiscountPct)}%`;
    }
    const taxPct = p.taxApplicable ? dec(p.taxPct) : '0.00';
    return [{ p, position: i, quantity: item.quantity, discountPct: item.discountPct, taxPct, ...priceLine({ listPrice: dec(p.listPrice), quantity: item.quantity, discountPct: item.discountPct, taxPct }) }];
  });
  const totals = priceOrder(lines);

  const orderedAt = eventTime(input.at, now, 'at');
  const payments = input.payments.map((pay, i) => ({ ...pay, paidAt: eventTime(pay.paidAt, now, `payments.${i}.paidAt`) }));
  const collected = sumMoney(payments.map((p) => p.amount));
  if (payments.length && !settings.collectionEnabled) errors.payments = 'Collections are turned off for your team';
  else if (compareMoney(collected, totals.total) > 0) errors.payments = `Collections can’t exceed the order total (${totals.total})`;
  if (Object.keys(errors).length) throw validationError(errors);

  const id = await prisma.$transaction(async (tx) => {
    const [{ last }] = await tx.$queryRaw<[{ last: number }]>`
      INSERT INTO "OrderSequence" ("companyId", "last") VALUES (${auth.companyId}::uuid, 1)
      ON CONFLICT ("companyId") DO UPDATE SET "last" = "OrderSequence"."last" + 1
      RETURNING "last"`;
    const order = await tx.order.create({
      data: {
        companyId: auth.companyId,
        invoiceSeq: last,
        invoiceNumber: invoiceNumber(last),
        employeeId: emp.id,
        teamId: emp.teamId,
        clientId: input.clientId,
        taskId: input.taskId,
        orderedAt,
        skuCount: lines.length,
        quantity: totals.quantity,
        subtotal: totals.subtotal,
        discount: totals.discount,
        tax: totals.tax,
        total: totals.total,
        collected,
        notes: input.notes,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        placedById: auth.apiKeyId ? null : auth.userId,
        items: {
          create: lines.map((l) => ({
            productId: l.p.id,
            position: l.position,
            name: l.p.name,
            code: l.p.code,
            quantity: l.quantity,
            listPrice: dec(l.p.listPrice),
            discountPct: l.discountPct,
            sellingPrice: l.sellingPrice,
            discount: l.discount,
            taxPct: l.taxPct,
            tax: l.tax,
            amount: l.amount,
          })),
        },
        payments: { create: payments.map((p) => ({ amount: p.amount, paidAt: p.paidAt, mode: p.mode, reference: p.reference, recordedById: auth.apiKeyId ? null : auth.userId })) },
      },
      select: { id: true },
    });
    return order.id;
  });
  await orderPlaced(id, auth.apiKeyId ? null : auth.userId);
  return id;
}

async function ownEmployee(auth: AuthContext): Promise<Placer> {
  if (auth.apiKeyId) throw forbidden();
  const emp = await prisma.employee.findFirst({ where: { companyId: auth.companyId, userId: auth.userId, deletedAt: null, active: true }, select: { id: true, userId: true, teamId: true } });
  if (!emp) throw badRequest('Your login is not linked to an active employee record.');
  return emp;
}

export async function placeOwnOrder(auth: AuthContext, input: OrderPlaceParsed) {
  const id = await placeOrderAs(auth, await ownEmployee(auth), input);
  return detailDTO(auth, id, await companyTz(auth.companyId));
}

/** Field app: the caller's orders for a local day. */
export async function myOrders(auth: AuthContext, date: string) {
  const emp = await ownEmployee(auth);
  const tz = await companyTz(auth.companyId);
  const b = localDayBounds(date, tz);
  const rows = await prisma.order.findMany({ where: { companyId: auth.companyId, employeeId: emp.id, orderedAt: { gte: b.start, lt: b.end } }, orderBy: { orderedAt: 'asc' }, select: { id: true } });
  return Promise.all(rows.map((r) => detailDTO(auth, r.id, tz)));
}

/**
 * Records a collection on the caller's own pending or approved order. The amount is added with one
 * conditional UPDATE, so concurrent collections can never take the total collected past the order total.
 */
export async function addOwnPayment(auth: AuthContext, id: string, input: OrderPaymentParsed) {
  const emp = await ownEmployee(auth);
  const order = await prisma.order.findFirst({ where: { id, companyId: auth.companyId, employeeId: emp.id }, select: { id: true, status: true, teamId: true, total: true, collected: true } });
  if (!order) throw notFound('Order not found.');
  if (order.status !== 'pending' && order.status !== 'approved') throw conflict(`This order is ${order.status}, so collections can’t be recorded.`);
  if (!(await settingsForTeam(emp.teamId)).collectionEnabled) throw badRequest('Collections are turned off for your team.', { amount: 'Collections are turned off for your team' });
  const paidAt = eventTime(input.paidAt, new Date(), 'paidAt');
  const balance = fromMinor(toMinor(dec(order.total)) - toMinor(dec(order.collected)));
  await prisma.$transaction(async (tx) => {
    const n = await tx.$executeRaw`
      UPDATE "Order" SET "collected" = "collected" + ${input.amount}::numeric, "updatedAt" = now()
      WHERE "id" = ${id}::uuid AND "status" IN ('pending', 'approved') AND "collected" + ${input.amount}::numeric <= "total"`;
    if (n !== 1) throw badRequest(`Collections can’t exceed the balance due (${balance}).`, { amount: `At most ${balance}` });
    await tx.orderPayment.create({ data: { orderId: id, amount: input.amount, paidAt, mode: input.mode, reference: input.reference, recordedById: auth.userId } });
  });
  return detailDTO(auth, id, await companyTz(auth.companyId));
}

/* ------------------------------------------------------------------ */
/* Approval and cancellation                                           */
/* ------------------------------------------------------------------ */

export async function decideOrder(auth: AuthContext, id: string, d: OrderDecision) {
  const r = await findInScope(auth, id);
  if (r.status !== 'pending') throw conflict(`This order is already ${r.status}.`);
  if (!canDecide(auth, r)) throw forbidden('You cannot approve or reject this order.');
  const n = await prisma.order.updateMany({
    where: { id, status: 'pending' },
    data: { status: d.decision === 'approve' ? 'approved' : 'rejected', remarks: d.remarks || null, decidedById: auth.userId, decidedAt: new Date() },
  });
  if (n.count !== 1) throw conflict('This order was already decided.');
  await orderDecided(id, auth.userId);
  return getOrder(auth, id);
}

export async function cancelOrder(auth: AuthContext, id: string, remarks?: string) {
  const r = await findInScope(auth, id);
  if (r.status === 'rejected' || r.status === 'cancelled') throw conflict(`This order is already ${r.status}.`);
  if (!canCancel(auth, r)) throw forbidden(placedBy(auth, r) ? 'Approved orders can only be cancelled by an approver.' : 'You cannot cancel this order.');
  const n = await prisma.order.updateMany({ where: { id, status: r.status }, data: { status: 'cancelled', remarks: remarks || r.remarks, decidedById: auth.userId, decidedAt: new Date() } });
  if (n.count !== 1) throw conflict('This order changed in the meantime. Refresh and try again.');
  if (!placedBy(auth, r)) await orderDecided(id, auth.userId);
  return getOrder(auth, id);
}

/* ------------------------------------------------------------------ */
/* Development simulator                                               */
/* ------------------------------------------------------------------ */

const pickOne = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)]!;

/**
 * Places an order as an employee, as the mobile app would. Parts left out are picked at random from
 * what the employee may use, within their team's settings. All-scope callers may act for any active
 * employee; others only for themselves. Disabled unless ENABLE_DEVICE_SIMULATOR is set (checked by the route).
 */
export async function simulateOrder(auth: AuthContext, input: { employeeId: string | null; clientId: string | null; taskId: string | null; items?: OrderPlaceParsed['items']; payments?: OrderPlaceParsed['payments'] }) {
  let emp: Placer;
  if (auth.session.user.scope === 'all' && input.employeeId) {
    const e = await prisma.employee.findFirst({ where: { id: input.employeeId, companyId: auth.companyId, deletedAt: null, active: true }, select: { id: true, userId: true, teamId: true } });
    if (!e) throw badRequest('Choose an active employee.', { employeeId: 'Choose an active employee' });
    emp = e;
  } else emp = await ownEmployee(auth);

  const settings = await settingsForTeam(emp.teamId);
  let clientId = input.clientId;
  if (!clientId) {
    const clients = await prisma.client.findMany({ where: clientsVisibleTo(auth.companyId, emp), select: { id: true }, take: 200 });
    if (!clients.length) throw badRequest('This employee has no visible clients to order for.');
    clientId = pickOne(clients).id;
  }
  let taskId = input.taskId;
  if (!taskId && settings.onlyFromTasks) {
    const task = await prisma.task.findFirst({ where: { companyId: auth.companyId, deletedAt: null, employeeId: emp.id, status: { in: ['in_progress', 'completed'] } }, orderBy: { startedAt: 'desc' }, select: { id: true } });
    if (!task) throw badRequest('This employee’s team places orders from tasks only, and they have no started task.');
    taskId = task.id;
  }
  let items = input.items;
  if (!items) {
    const products = await prisma.product.findMany({ where: { companyId: auth.companyId, deletedAt: null }, take: 200 });
    if (!products.length) throw badRequest('Add products before simulating orders.');
    const chosen = [...products].sort(() => Math.random() - 0.5).slice(0, 1 + Math.floor(Math.random() * Math.min(4, products.length)));
    items = chosen.map((p) => {
      const max = Math.floor(Number(dec(p.maxDiscountPct)));
      const discount = settings.discountAllowed && p.discountApplicable && max > 0 && Math.random() < 0.5 ? 1 + Math.floor(Math.random() * max) : 0;
      return { productId: p.id, quantity: 1 + Math.floor(Math.random() * 10), discountPct: fromMinor(BigInt(discount) * 100n) };
    });
  }
  let payments = input.payments;
  if (!payments) {
    payments = [];
    if (settings.collectionEnabled && Math.random() < 0.5) {
      const products = await prisma.product.findMany({ where: { id: { in: items.map((i) => i.productId) } } });
      const byId = new Map(products.map((p) => [p.id, p]));
      const total = priceOrder(items.map((i) => {
        const p = byId.get(i.productId)!;
        return { ...priceLine({ listPrice: dec(p.listPrice), quantity: i.quantity, discountPct: i.discountPct, taxPct: p.taxApplicable ? dec(p.taxPct) : '0.00' }), quantity: i.quantity };
      })).total;
      // Half the time in full, otherwise half of it.
      const amount = Math.random() < 0.5 ? total : fromMinor(toMinor(total) / 2n);
      if (amount !== '0.00') payments = [{ amount, mode: null, reference: null }];
    }
  }
  const id = await placeOrderAs(auth, emp, { clientId, taskId, items, payments, notes: null, at: undefined, lat: null, lng: null });
  return detailDTO(auth, id, await companyTz(auth.companyId));
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

const stamp = (d: string, tz: string) => `${localDateKey(new Date(d), tz)} ${localTime(new Date(d), tz)}`;

export async function ordersCsv(auth: AuthContext, q: Omit<OrderQuery, 'page' | 'pageSize'>) {
  const tz = await companyTz(auth.companyId);
  const rows = await prisma.order.findMany({ where: await listWhere(auth, q, tz), include: orderInclude, orderBy: orderBy(q.sort), take: ORDER_CSV_LIMIT });
  const header = ['Date', 'Order Invoice Number', 'Employee Name', 'Employee ID', 'Client Name', 'Team Name', 'Number of SKUs', 'Quantity', 'Sub Total', 'Discount', 'Tax', 'Total Order Amount', 'Collection Amount', 'Balance Due', 'Order Status'];
  const body = rows.map((r) => {
    const o = toDTO(r, tz);
    return [stamp(o.orderedAt, tz), o.invoiceNumber, o.employee.name, o.employee.code, o.client.name, o.team?.name ?? '', o.skuCount, o.quantity, o.subtotal, o.discount, o.tax, o.total, o.collected, o.balance, ORDER_STATUS_LABELS[o.status]];
  });
  return { csv: toCsv(header, body), count: rows.length };
}

export async function orderSkusCsv(auth: AuthContext, q: Omit<OrderQuery, 'page' | 'pageSize'>) {
  const tz = await companyTz(auth.companyId);
  const rows = await prisma.orderItem.findMany({ where: await skuWhere(auth, q, tz), include: skuInclude, orderBy: skuOrderBy(q.sort), take: ORDER_CSV_LIMIT });
  const header = ['Date', 'Order Invoice Number', 'Employee Name', 'Client Name', 'Team Name', 'SKU Name', 'SKU ID', 'Quantity', 'List Price', 'Selling Price', 'Discount', 'Tax', 'Amount', 'Order Status'];
  const body = rows.map((i) => {
    const s = skuDTO(i, tz);
    return [stamp(s.orderedAt, tz), s.invoiceNumber, s.employee.name, s.client.name, s.team?.name ?? '', s.name, s.code, s.quantity, s.listPrice, s.sellingPrice, s.discount, s.tax, s.amount, ORDER_STATUS_LABELS[s.status]];
  });
  return { csv: toCsv(header, body), count: rows.length };
}
