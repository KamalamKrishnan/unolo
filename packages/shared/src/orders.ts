import { z } from 'zod';
import { listQuerySchema, type Option, type Paginated } from './organization.js';
import type { EmployeeRef } from './attendance.js';

/* ------------------------------------------------------------------ */
/* Money: exact decimal arithmetic                                     */
/* ------------------------------------------------------------------ */

/**
 * Money travels as decimal strings with two places ("1234.50") and is computed in whole paise with
 * BigInt, so no binary floating point ever touches an amount. Percentages are basis points
 * (12.5% = 1250). Rounding is half-up, to the paisa.
 */
export type Money = string;

export const MONEY_MAX = '10000000.00';
export const MAX_QUANTITY = 100_000;
export const MAX_ORDER_LINES = 100;
export const MAX_PAYMENTS = 20;

const MONEY_RE = /^\d{1,8}(\.\d{1,2})?$/;
const PCT_RE = /^\d{1,3}(\.\d{1,2})?$/;

/** "12.5" → 1250n paise. Assumes a validated string (see moneySchema). */
export function toMinor(v: string): bigint {
  const [whole, frac = ''] = v.split('.');
  return BigInt(whole!) * 100n + BigInt((frac + '00').slice(0, 2));
}

/** 1250n → "12.50" */
export function fromMinor(v: bigint): Money {
  const neg = v < 0n;
  const a = neg ? -v : v;
  return `${neg ? '-' : ''}${a / 100n}.${(a % 100n).toString().padStart(2, '0')}`;
}

/** "12.5" (percent) → 1250n basis points. */
export const toBps = (v: string) => toMinor(v);

/** Integer division rounding half up, for non-negative operands. */
export function roundDiv(n: bigint, d: bigint): bigint {
  return (n * 2n + d) / (2n * d);
}

export const sumMoney = (values: Money[]) => fromMinor(values.reduce((s, v) => s + toMinor(v), 0n));
export const compareMoney = (a: Money, b: Money) => {
  const d = toMinor(a) - toMinor(b);
  return d === 0n ? 0 : d < 0n ? -1 : 1;
};

export interface LinePricing {
  /** Per unit, after the discount. */
  sellingPrice: Money;
  /** Discount for the whole line: (list − selling) × quantity. */
  discount: Money;
  /** Selling price × quantity, before tax. */
  taxable: Money;
  tax: Money;
  /** Taxable + tax. */
  amount: Money;
}

/**
 * Prices one order line. Tax is added on top of the selling price:
 * selling = list × (1 − discount%), rounded to the paisa; tax = selling × quantity × tax%, rounded once per line.
 */
export function priceLine(l: { listPrice: Money; quantity: number; discountPct: string; taxPct: string }): LinePricing {
  const list = toMinor(l.listPrice);
  const q = BigInt(l.quantity);
  const selling = roundDiv(list * (10_000n - toBps(l.discountPct)), 10_000n);
  const taxable = selling * q;
  const tax = roundDiv(taxable * toBps(l.taxPct), 10_000n);
  return { sellingPrice: fromMinor(selling), discount: fromMinor((list - selling) * q), taxable: fromMinor(taxable), tax: fromMinor(tax), amount: fromMinor(taxable + tax) };
}

export interface OrderPricing {
  /** Sum of line taxable amounts (after discounts, before tax). */
  subtotal: Money;
  discount: Money;
  tax: Money;
  total: Money;
  quantity: number;
}

export function priceOrder(lines: (LinePricing & { quantity: number })[]): OrderPricing {
  const sum = (k: keyof LinePricing) => sumMoney(lines.map((l) => l[k]));
  const subtotal = sum('taxable');
  const tax = sum('tax');
  return { subtotal, discount: sum('discount'), tax, total: fromMinor(toMinor(subtotal) + toMinor(tax)), quantity: lines.reduce((s, l) => s + l.quantity, 0) };
}

/* ------------------------------------------------------------------ */
/* Field helpers                                                       */
/* ------------------------------------------------------------------ */

/** Accepts 12, 12.5 or "12.50"; outputs a normalised two-place string. */
const money = (label: string) =>
  z
    .union([z.number(), z.string().trim()], { error: `Enter ${label}` })
    .transform((v) => String(v))
    .refine((v) => v !== '', `Enter ${label}`)
    .refine((v) => MONEY_RE.test(v), 'Use a positive amount with at most 2 decimals')
    .transform((v) => fromMinor(toMinor(v)))
    .refine((v) => compareMoney(v, MONEY_MAX) <= 0, `At most ${MONEY_MAX}`);
const percent = (label: string) =>
  z
    .union([z.number(), z.string().trim()], { error: `Enter ${label}` })
    .transform((v) => String(v))
    .refine((v) => PCT_RE.test(v), 'Use a percentage with at most 2 decimals')
    .transform((v) => fromMinor(toMinor(v)))
    .refine((v) => compareMoney(v, '100.00') <= 0, 'At most 100%');
const required = (label: string, min: number, max: number) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .min(min, `${label} must be at least ${min} characters`)
    .max(max, `${label} must be ${max} characters or fewer`);
const optional = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer`)
    .nullish()
    .transform((v) => v || null);
const csvList = (max: number) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean)))
    .pipe(z.array(z.string().max(100)).max(max));
const uuidQuery = csvList(200).pipe(z.array(z.uuid()));
const date = z.iso.date('Use a valid date');
const yesNo = z.enum(['all', 'yes', 'no']).default('all');

/* ------------------------------------------------------------------ */
/* Products                                                            */
/* ------------------------------------------------------------------ */

export const productInputSchema = z
  .object({
    name: required('SKU name', 2, 100),
    code: z
      .string({ error: 'SKU ID is required' })
      .trim()
      .min(1, 'SKU ID is required')
      .max(45, 'SKU ID must be 45 characters or fewer')
      .regex(/^[\w./-]+$/, 'Use letters, numbers, - _ . /'),
    description: optional('SKU description', 500),
    category: optional('Category', 50).refine((v) => !v?.includes(','), "Category can't contain commas"),
    listPrice: money('a list price'),
    taxApplicable: z.boolean().default(false),
    // A blank box means "not given"; whether it is needed depends on the switch (checked below).
    taxPct: z.preprocess((v) => (v === '' ? null : v), percent('a tax %').nullish()),
    discountApplicable: z.boolean().default(false),
    maxDiscountPct: z.preprocess((v) => (v === '' ? null : v), percent('a max discount %').nullish()),
    /** Shared file storage (purpose product_image). Left out = keep the current image; null removes it. */
    imageFileId: z.uuid('Upload the image again').nullish(),
  })
  .superRefine((p, ctx) => {
    if (p.taxApplicable && (p.taxPct == null || p.taxPct === '0.00')) ctx.addIssue({ code: 'custom', path: ['taxPct'], message: 'Enter a tax % above 0' });
    if (p.discountApplicable && (p.maxDiscountPct == null || p.maxDiscountPct === '0.00')) ctx.addIssue({ code: 'custom', path: ['maxDiscountPct'], message: 'Enter a max discount % above 0' });
  })
  // A percentage only means something when its option is on.
  .transform((p) => ({ ...p, taxPct: p.taxApplicable ? p.taxPct! : '0.00', maxDiscountPct: p.discountApplicable ? p.maxDiscountPct! : '0.00' }));
export type ProductInput = z.input<typeof productInputSchema>;
export type ProductInputParsed = z.output<typeof productInputSchema>;

export const PRODUCT_SORTS = ['name', 'code', 'category', 'listPrice', 'taxPct', 'maxDiscountPct', 'createdAt'] as const;
export const productQuerySchema = listQuerySchema.extend({ category: csvList(50), tax: yesNo, discount: yesNo });
export type ProductQuery = z.output<typeof productQuerySchema>;

export interface ProductDTO {
  id: string;
  name: string;
  code: string;
  description: string | null;
  category: string | null;
  listPrice: Money;
  taxApplicable: boolean;
  taxPct: string;
  discountApplicable: boolean;
  maxDiscountPct: string;
  /** Authenticated image URL, or null. */
  imageUrl: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductOptionsDTO {
  categories: string[];
}

export const MAX_BULK_PRODUCTS = 200;
export const productIdsSchema = z.object({ ids: z.array(z.uuid()).min(1, 'Select at least one').max(MAX_BULK_PRODUCTS, `At most ${MAX_BULK_PRODUCTS} at a time`) });

/* ------------------------------------------------------------------ */
/* Orders                                                              */
/* ------------------------------------------------------------------ */

/**
 * Inferred (the reference tenant had no orders): a placed order is pending until someone with
 * orders:approve approves or rejects it. Pending orders can be cancelled by the person who placed
 * them; approvers can also cancel approved ones. Rejected and cancelled are final.
 */
export const ORDER_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
/** Statuses that count as sales in totals and the overview. */
export const ORDER_LIVE_STATUSES: readonly OrderStatus[] = ['pending', 'approved'];

export const MAX_ORDER_RANGE_DAYS = 93;
export const INVOICE_PREFIX = 'INV-';
export const invoiceNumber = (n: number) => `${INVOICE_PREFIX}${String(n).padStart(6, '0')}`;

const orderLineSchema = z.object({
  productId: z.uuid('Choose a product'),
  quantity: z.number({ error: 'Enter a quantity' }).int('Use whole units').min(1, 'At least 1').max(MAX_QUANTITY, `At most ${MAX_QUANTITY}`),
  discountPct: percent('a discount %').default('0.00'),
});
const paymentSchema = z.object({
  amount: money('an amount').refine((v) => v !== '0.00', 'Enter an amount above 0'),
  paidAt: z.iso.datetime({ offset: true, error: 'Use a valid date and time' }).optional(),
  mode: optional('Payment mode', 30),
  reference: optional('Reference', 60),
});
export type PaymentInput = z.input<typeof paymentSchema>;

/** Field app: an order placed by the signed-in employee. */
export const orderPlaceSchema = z
  .object({
    clientId: z.uuid('Choose a client'),
    taskId: z.uuid().nullish().transform((v) => v ?? null),
    items: z.array(orderLineSchema).min(1, 'Add at least one product').max(MAX_ORDER_LINES, `At most ${MAX_ORDER_LINES} products`),
    payments: z.array(paymentSchema).max(MAX_PAYMENTS).default([]),
    notes: optional('Notes', 500),
    at: z.iso.datetime({ offset: true, error: 'Use a valid date and time' }).optional(),
    lat: z.number().min(-90).max(90).nullish(),
    lng: z.number().min(-180).max(180).nullish(),
  })
  .superRefine((o, ctx) => {
    const seen = new Set<string>();
    o.items.forEach((l, i) => {
      if (seen.has(l.productId)) ctx.addIssue({ code: 'custom', path: ['items', i, 'productId'], message: 'This product is already in the order' });
      seen.add(l.productId);
    });
  });
export type OrderPlaceInput = z.input<typeof orderPlaceSchema>;
export type OrderPlaceParsed = z.output<typeof orderPlaceSchema>;

export const orderPaymentSchema = paymentSchema;
export type OrderPaymentParsed = z.output<typeof paymentSchema>;

/**
 * Development simulator: places an order as an employee. Omitted parts are picked at random from what
 * that employee may use (a visible client, active products, discounts within the limits).
 */
export const orderSimulateSchema = z.object({
  employeeId: z.uuid().nullish().transform((v) => v ?? null),
  clientId: z.uuid().nullish().transform((v) => v ?? null),
  taskId: z.uuid().nullish().transform((v) => v ?? null),
  items: z.array(orderLineSchema).min(1).max(MAX_ORDER_LINES).optional(),
  payments: z.array(paymentSchema).max(MAX_PAYMENTS).optional(),
});
export type OrderSimulateInput = z.input<typeof orderSimulateSchema>;

export const orderDecisionSchema = z
  .object({ decision: z.enum(['approve', 'reject']), remarks: z.string().trim().max(255).optional() })
  .refine((d) => d.decision === 'approve' || (d.remarks && d.remarks.length >= 3), { path: ['remarks'], message: 'Give a reason for rejecting' });
export type OrderDecision = z.infer<typeof orderDecisionSchema>;

export const orderCancelSchema = z.object({ remarks: z.string().trim().max(255).optional() });

export const ORDER_SORTS = ['orderedAt', 'invoiceNumber', 'employee', 'client', 'team', 'skuCount', 'quantity', 'total', 'collected', 'status'] as const;
export const ORDER_SKU_SORTS = ['orderedAt', 'invoiceNumber', 'product', 'code', 'quantity', 'amount'] as const;

export const orderQuerySchema = listQuerySchema
  .extend({
    from: date,
    to: date,
    status: z
      .union([z.string(), z.array(z.string())])
      .optional()
      .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).filter(Boolean)))
      .pipe(z.array(z.enum(ORDER_STATUSES))),
    teamId: uuidQuery,
    employeeId: uuidQuery,
    taskId: z.uuid().optional(),
  })
  .refine((r) => r.from <= r.to, { path: ['to'], message: 'End date must be on or after the start date' })
  .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 < MAX_ORDER_RANGE_DAYS, { path: ['to'], message: `Choose at most ${MAX_ORDER_RANGE_DAYS} days` });
export type OrderQuery = z.output<typeof orderQuerySchema>;

export interface OrderDTO {
  id: string;
  invoiceNumber: string;
  orderedAt: string;
  employee: EmployeeRef;
  client: Option;
  team: Option | null;
  task: Option | null;
  status: OrderStatus;
  skuCount: number;
  quantity: number;
  subtotal: Money;
  discount: Money;
  tax: Money;
  total: Money;
  collected: Money;
  balance: Money;
}

export interface OrderLineDTO {
  id: string;
  productId: string | null;
  name: string;
  code: string;
  quantity: number;
  listPrice: Money;
  discountPct: string;
  sellingPrice: Money;
  discount: Money;
  taxPct: string;
  tax: Money;
  amount: Money;
}

export interface OrderPaymentDTO {
  id: string;
  amount: Money;
  paidAt: string;
  mode: string | null;
  reference: string | null;
  recordedBy: string | null;
}

export interface OrderDetailDTO extends OrderDTO {
  items: OrderLineDTO[];
  payments: OrderPaymentDTO[];
  clientDetails: { address: string | null; phone: string | null };
  notes: string | null;
  lat: number | null;
  lng: number | null;
  decidedBy: string | null;
  decidedAt: string | null;
  remarks: string | null;
  canDecide: boolean;
  canCancel: boolean;
}

export interface OrderListDTO extends Paginated<OrderDTO> {
  /** Over every order matching the filters (not just this page), excluding rejected and cancelled. */
  totals: { quantity: number; value: Money };
}

/** "SKU Details": one row per product line of the matching orders. */
export interface OrderSkuRowDTO {
  id: string;
  orderId: string;
  invoiceNumber: string;
  orderedAt: string;
  employee: EmployeeRef;
  client: Option;
  team: Option | null;
  status: OrderStatus;
  name: string;
  code: string;
  quantity: number;
  listPrice: Money;
  sellingPrice: Money;
  discount: Money;
  tax: Money;
  amount: Money;
}
export interface OrderSkuListDTO extends Paginated<OrderSkuRowDTO> {
  totals: { quantity: number; value: Money };
}

export interface OrderOptionsDTO {
  teams: Option[];
  employees: (Option & { code: string })[];
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

export const ORDER_PERIODS = ['week', 'month'] as const;
export type OrderPeriod = (typeof ORDER_PERIODS)[number];
export const ORDER_PERIOD_LABELS: Record<OrderPeriod, string> = { week: 'This Week', month: 'This Month' };
export const ORDER_METRICS = ['quantity', 'value'] as const;
export type OrderMetric = (typeof ORDER_METRICS)[number];
export const ORDER_METRIC_LABELS: Record<OrderMetric, string> = { quantity: 'Order Quantity', value: 'Order Value' };

export const orderPeriodQuerySchema = z.object({ period: z.enum(ORDER_PERIODS).default('week'), metric: z.enum(ORDER_METRICS).default('quantity') });
export type OrderPeriodQuery = z.output<typeof orderPeriodQuerySchema>;
export const orderTopProductsQuerySchema = z.object({ period: z.enum(ORDER_PERIODS).default('week'), search: z.string().trim().max(100).optional().default('') });
export type OrderTopProductsQuery = z.output<typeof orderTopProductsQuerySchema>;
export const orderSummaryQuerySchema = listQuerySchema
  .extend({ from: date, to: date })
  .refine((r) => r.from <= r.to, { path: ['to'], message: 'End date must be on or after the start date' })
  .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 < MAX_ORDER_RANGE_DAYS, { path: ['to'], message: `Choose at most ${MAX_ORDER_RANGE_DAYS} days` });
export type OrderSummaryQuery = z.output<typeof orderSummaryQuerySchema>;

interface DayFigures {
  orders: number;
  value: Money;
  /** Taxable value ÷ units sold. */
  avgProductPrice: Money;
  /** Discount ÷ list value, as a percentage with two places. */
  avgDiscountPct: string;
  /** Discount ÷ orders. */
  avgDiscount: Money;
}
export interface OrderKpisDTO {
  today: DayFigures;
  yesterday: DayFigures;
}

export interface OrderTrendDTO {
  metric: OrderMetric;
  /** Every day of the period; days still to come have no value. */
  points: { date: string; value: string | null }[];
}

export interface OrderStatsDTO {
  metric: OrderMetric;
  byTeam: { name: string; value: string }[];
  byStatus: { status: OrderStatus; value: string }[];
}

export interface TopProductDTO {
  productId: string | null;
  name: string;
  code: string;
  quantity: number;
  value: Money;
}

export interface OrderSummaryRowDTO {
  productId: string | null;
  name: string;
  code: string;
  category: string | null;
  orders: number;
  quantity: number;
  value: Money;
}

/* ------------------------------------------------------------------ */
/* Receipt template                                                    */
/* ------------------------------------------------------------------ */

export const receiptTemplateSchema = z.object({
  title: required('Receipt title', 1, 60),
  companyName: required('Company name', 1, 100),
  address: optional('Address', 300),
  terms: optional('Terms and conditions', 2000),
});
export type ReceiptTemplateInput = z.input<typeof receiptTemplateSchema>;
export type ReceiptTemplateDTO = z.output<typeof receiptTemplateSchema> & { isDefault: boolean; logoUrl: string | null };

export const DEFAULT_RECEIPT_TITLE = 'RECEIPT';
export const DEFAULT_RECEIPT_TERMS = 'Goods once sold are subject to the agreed return policy. Payment is due within 30 days of the invoice date.';

/* ------------------------------------------------------------------ */
/* Settings → Orders (per team)                                        */
/* ------------------------------------------------------------------ */

/** OTP verification and emailing invoices are shown as unavailable: they need SMS and customer email. */
export const orderSettingsSchema = z.object({
  collectionEnabled: z.boolean(),
  discountAllowed: z.boolean(),
  onlyFromTasks: z.boolean(),
});
export type OrderSettingsInput = z.infer<typeof orderSettingsSchema>;
export const DEFAULT_ORDER_SETTINGS: OrderSettingsInput = { collectionEnabled: true, discountAllowed: true, onlyFromTasks: false };

export interface TeamOrderSettingsDTO extends OrderSettingsInput {
  team: Option;
  /** False until the team's settings are saved once (the defaults apply). */
  saved: boolean;
}

export const orderSettingsCopySchema = z.object({
  fromTeamId: z.uuid(),
  toTeamIds: z.array(z.uuid()).min(1, 'Choose at least one team').max(200),
});
export type OrderSettingsCopyInput = z.infer<typeof orderSettingsCopySchema>;
