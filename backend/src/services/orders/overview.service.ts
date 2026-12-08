import { Prisma } from '../../generated/prisma/client.js';
import {
  ORDER_LIVE_STATUSES,
  ORDER_STATUSES,
  type OrderKpisDTO,
  type OrderPeriod,
  type OrderPeriodQuery,
  type OrderStatsDTO,
  type OrderStatus,
  type OrderSummaryQuery,
  type OrderSummaryRowDTO,
  type OrderTopProductsQuery,
  type OrderTrendDTO,
  type Paginated,
  type TopProductDTO,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { addDays, localDateKey, localDayBounds, weekday } from '../../utils/dates.js';
import { toCsv } from '../../utils/csv.js';
import { companyTz } from '../attendance/engine.js';
import { searchWords, sortOf } from '../clients/common.js';
import { orderScope } from './orders.service.js';

/**
 * Order overview figures, as SQL aggregates in numeric (exact decimal) arithmetic. Sales figures count
 * pending and approved orders; rejected and cancelled ones only appear in the by-status chart.
 * The overview's definitions are inferred: the reference tenant had no orders.
 */

const LIVE = Prisma.sql`o."status" IN (${Prisma.join([...ORDER_LIVE_STATUSES])})`;

async function scopeSql(auth: AuthContext) {
  const scope = await orderScope(auth);
  if (scope.all) return Prisma.sql`o."companyId" = ${auth.companyId}::uuid`;
  if (!scope.employeeIds.length) return Prisma.sql`FALSE`;
  return Prisma.sql`o."companyId" = ${auth.companyId}::uuid AND o."employeeId" = ANY(${scope.employeeIds}::uuid[])`;
}

const between = (from: string, to: string, tz: string) => Prisma.sql`o."orderedAt" >= ${localDayBounds(from, tz).start} AND o."orderedAt" < ${localDayBounds(to, tz).end}`;

/** The days of this week (Monday first) or this month, in company time. */
export function periodDays(period: OrderPeriod, today: string): string[] {
  const start = period === 'week' ? addDays(today, -((weekday(today) + 6) % 7)) : `${today.slice(0, 8)}01`;
  const days: string[] = [];
  for (let d = start; ; d = addDays(d, 1)) {
    if (period === 'week' ? days.length === 7 : d.slice(0, 7) !== today.slice(0, 7)) break;
    days.push(d);
  }
  return days;
}

/* ---------------- KPI cards: today against yesterday ---------------- */

interface DayRow {
  day: string;
  orders: number;
  value: string;
  avg_price: string;
  avg_discount_pct: string;
  avg_discount: string;
}

export async function orderKpis(auth: AuthContext): Promise<OrderKpisDTO> {
  const tz = await companyTz(auth.companyId);
  const today = localDateKey(new Date(), tz);
  const yesterday = addDays(today, -1);
  const scope = await scopeSql(auth);
  const rows = await prisma.$queryRaw<DayRow[]>`
    WITH o AS (
      SELECT o.*, to_char(o."orderedAt" AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day FROM "Order" o
      WHERE ${scope} AND ${LIVE} AND ${between(yesterday, today, tz)}
    ), i AS (
      SELECT o.day, SUM(it."amount" - it."tax") AS taxable, SUM(it."quantity") AS units, SUM(it."listPrice" * it."quantity") AS list_value
      FROM o JOIN "OrderItem" it ON it."orderId" = o."id" GROUP BY o.day
    )
    SELECT o.day, COUNT(*)::int AS orders, ROUND(SUM(o."total"), 2)::text AS value,
      ROUND(COALESCE(MAX(i.taxable) / NULLIF(MAX(i.units), 0), 0), 2)::text AS avg_price,
      ROUND(COALESCE(SUM(o."discount") * 100 / NULLIF(MAX(i.list_value), 0), 0), 2)::text AS avg_discount_pct,
      ROUND(SUM(o."discount") / COUNT(*), 2)::text AS avg_discount
    FROM o LEFT JOIN i ON i.day = o.day GROUP BY o.day`;
  const of = (day: string) => {
    const r = rows.find((x) => x.day === day);
    return r
      ? { orders: r.orders, value: r.value, avgProductPrice: r.avg_price, avgDiscountPct: r.avg_discount_pct, avgDiscount: r.avg_discount }
      : { orders: 0, value: '0.00', avgProductPrice: '0.00', avgDiscountPct: '0.00', avgDiscount: '0.00' };
  };
  return { today: of(today), yesterday: of(yesterday) };
}

/* ---------------- Orders Overview: per day in the period ---------------- */

const metricSql = (metric: OrderPeriodQuery['metric']) => (metric === 'value' ? Prisma.sql`ROUND(COALESCE(SUM(o."total"), 0), 2)::text` : Prisma.sql`COALESCE(SUM(o."quantity"), 0)::text`);

export async function orderTrend(auth: AuthContext, q: OrderPeriodQuery): Promise<OrderTrendDTO> {
  const tz = await companyTz(auth.companyId);
  const today = localDateKey(new Date(), tz);
  const days = periodDays(q.period, today);
  const rows = await prisma.$queryRaw<{ day: string; value: string }[]>`
    SELECT to_char(o."orderedAt" AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, ${metricSql(q.metric)} AS value
    FROM "Order" o WHERE ${await scopeSql(auth)} AND ${LIVE} AND ${between(days[0]!, days.at(-1)!, tz)} GROUP BY 1`;
  const by = new Map(rows.map((r) => [r.day, r.value]));
  const zero = q.metric === 'value' ? '0.00' : '0';
  return { metric: q.metric, points: days.map((date) => ({ date, value: date > today ? null : (by.get(date) ?? zero) })) };
}

/* ---------------- Order Stats: by team and by status ---------------- */

export async function orderStats(auth: AuthContext, q: OrderPeriodQuery): Promise<OrderStatsDTO> {
  const tz = await companyTz(auth.companyId);
  const days = periodDays(q.period, localDateKey(new Date(), tz));
  const scope = await scopeSql(auth);
  const range = between(days[0]!, days.at(-1)!, tz);
  const [byTeam, byStatus] = await Promise.all([
    prisma.$queryRaw<{ name: string; value: string }[]>`
      SELECT COALESCE(t."name", 'No team') AS name, ${metricSql(q.metric)} AS value
      FROM "Order" o LEFT JOIN "Team" t ON t."id" = o."teamId"
      WHERE ${scope} AND ${LIVE} AND ${range} GROUP BY 1 ORDER BY SUM(${q.metric === 'value' ? Prisma.sql`o."total"` : Prisma.sql`o."quantity"`}) DESC, 1`,
    prisma.$queryRaw<{ status: OrderStatus; value: string }[]>`
      SELECT o."status" AS status, ${metricSql(q.metric)} AS value FROM "Order" o WHERE ${scope} AND ${range} GROUP BY 1`,
  ]);
  const zero = q.metric === 'value' ? '0.00' : '0';
  return { metric: q.metric, byTeam, byStatus: ORDER_STATUSES.map((s) => ({ status: s, value: byStatus.find((r) => r.status === s)?.value ?? zero })) };
}

/* ---------------- Top performing products by value ---------------- */

function itemSearch(search: string) {
  const words = searchWords(search);
  if (!words.length) return Prisma.sql`TRUE`;
  return Prisma.join(
    words.map((w) => Prisma.sql`(it."name" ILIKE ${'%' + w + '%'} OR it."code" ILIKE ${'%' + w + '%'})`),
    ' AND ',
  );
}

export async function topProducts(auth: AuthContext, q: OrderTopProductsQuery): Promise<TopProductDTO[]> {
  const tz = await companyTz(auth.companyId);
  const days = periodDays(q.period, localDateKey(new Date(), tz));
  const rows = await prisma.$queryRaw<{ product_id: string | null; name: string; code: string; quantity: number; value: string }[]>`
    SELECT it."productId" AS product_id, MAX(it."name") AS name, MAX(it."code") AS code, SUM(it."quantity")::int AS quantity, ROUND(SUM(it."amount"), 2)::text AS value
    FROM "Order" o JOIN "OrderItem" it ON it."orderId" = o."id"
    WHERE ${await scopeSql(auth)} AND ${LIVE} AND ${between(days[0]!, days.at(-1)!, tz)} AND ${itemSearch(q.search)}
    GROUP BY it."productId", CASE WHEN it."productId" IS NULL THEN it."code" END
    ORDER BY SUM(it."amount") DESC, 2 LIMIT 10`;
  return rows.map((r) => ({ productId: r.product_id, name: r.name, code: r.code, quantity: r.quantity, value: r.value }));
}

/* ---------------- Orders Summary, grouped by product ---------------- */

const SUMMARY_SORTS = ['value', 'name', 'code', 'orders', 'quantity'] as const;

async function summaryRows(auth: AuthContext, q: Omit<OrderSummaryQuery, 'page' | 'pageSize'>, page?: { skip: number; take: number }) {
  const tz = await companyTz(auth.companyId);
  const [field, dir] = sortOf(q.sort ?? 'value:desc', SUMMARY_SORTS);
  const col = { value: Prisma.sql`SUM(it."amount")`, name: Prisma.sql`MAX(it."name")`, code: Prisma.sql`MAX(it."code")`, orders: Prisma.sql`COUNT(DISTINCT o."id")`, quantity: Prisma.sql`SUM(it."quantity")` }[field];
  const where = Prisma.sql`${await scopeSql(auth)} AND ${LIVE} AND ${between(q.from, q.to, tz)} AND ${itemSearch(q.search)}`;
  const group = Prisma.sql`GROUP BY it."productId", CASE WHEN it."productId" IS NULL THEN it."code" END`;
  const [rows, count] = await Promise.all([
    prisma.$queryRaw<{ product_id: string | null; name: string; code: string; category: string | null; orders: number; quantity: number; value: string }[]>`
      SELECT it."productId" AS product_id, MAX(it."name") AS name, MAX(it."code") AS code, MAX(p."category") AS category,
        COUNT(DISTINCT o."id")::int AS orders, SUM(it."quantity")::int AS quantity, ROUND(SUM(it."amount"), 2)::text AS value
      FROM "Order" o JOIN "OrderItem" it ON it."orderId" = o."id" LEFT JOIN "Product" p ON p."id" = it."productId"
      WHERE ${where} ${group}
      ORDER BY ${col} ${dir === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`}, 2 ASC
      ${page ? Prisma.sql`OFFSET ${page.skip} LIMIT ${page.take}` : Prisma.sql`LIMIT 10000`}`,
    prisma.$queryRaw<[{ n: number }]>`SELECT COUNT(*)::int AS n FROM (SELECT 1 FROM "Order" o JOIN "OrderItem" it ON it."orderId" = o."id" WHERE ${where} ${group}) g`,
  ]);
  return { rows: rows.map((r): OrderSummaryRowDTO => ({ productId: r.product_id, name: r.name, code: r.code, category: r.category, orders: r.orders, quantity: r.quantity, value: r.value })), total: count[0].n };
}

export async function orderSummary(auth: AuthContext, q: OrderSummaryQuery): Promise<Paginated<OrderSummaryRowDTO>> {
  const { rows, total } = await summaryRows(auth, q, { skip: q.page * q.pageSize, take: q.pageSize });
  return { data: rows, total, page: q.page, pageSize: q.pageSize };
}

export async function orderSummaryCsv(auth: AuthContext, q: Omit<OrderSummaryQuery, 'page' | 'pageSize'>) {
  const { rows } = await summaryRows(auth, q);
  const csv = toCsv(['SKU Name', 'SKU ID', 'Category', 'Orders', 'Quantity', 'Value'], rows.map((r) => [r.name, r.code, r.category ?? '', r.orders, r.quantity, r.value]));
  return { csv, count: rows.length };
}
