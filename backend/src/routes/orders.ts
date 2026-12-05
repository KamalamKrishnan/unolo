import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  orderCancelSchema,
  orderDecisionSchema,
  orderPaymentSchema,
  orderPeriodQuerySchema,
  orderPlaceSchema,
  orderQuerySchema,
  orderSettingsCopySchema,
  orderSettingsSchema,
  orderSimulateSchema,
  orderSummaryQuerySchema,
  orderTopProductsQuerySchema,
  productIdsSchema,
  productInputSchema,
  productQuerySchema,
  receiptTemplateSchema,
  type Permission,
} from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { notFound, unauthorized } from '../utils/errors.js';
import { env } from '../config/env.js';
import { audit } from '../services/audit.js';
import * as products from '../services/orders/products.service.js';
import * as orders from '../services/orders/orders.service.js';
import * as overview from '../services/orders/overview.service.js';
import * as config from '../services/orders/config.service.js';

/**
 * Order module API. Orders are limited to the caller's scope (see orderScope); products are a
 * company-wide catalogue.
 * view: read orders, products, overview and the receipt template · create: place orders from the field
 * app (and the development simulator) · edit: add and change products, edit the receipt template ·
 * delete: delete products · approve: approve, reject and cancel orders · export: CSV.
 * Settings → Orders (per team) needs settings:view / settings:edit.
 */
export const ordersRouter = Router();

const can = (p: Permission) => [requireAuth, requirePermission(p)];
function ctx(req: Request) {
  if (!req.auth) throw unauthorized();
  return { auth: req.auth, client: { ip: req.ip, userAgent: req.get('user-agent') ?? undefined } };
}
const q = <S extends z.ZodType>(res: Response, _s: S) => parsedQuery<z.output<S>>(res);
const body = <S extends z.ZodType>(req: Request, _s: S) => req.body as z.output<S>;
const log = (req: Request, action: string, meta: Record<string, unknown>) => {
  const { auth, client } = ctx(req);
  return audit(action, { userId: auth.apiKeyId ? undefined : auth.userId, companyId: auth.companyId, meta: meta as never }, client);
};
function sendCsv(res: Response, name: string, csv: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
}
const r = ordersRouter;

/* ---------- Products ---------- */
r.get('/products/options', can('orders:view'), async (req: Request, res: Response) => void res.json(await products.productOptions(ctx(req).auth)));
r.get('/products', can('orders:view'), validateQuery(productQuerySchema), async (req: Request, res: Response) => {
  res.json(await products.listProducts(ctx(req).auth, q(res, productQuerySchema)));
});
r.get('/products.csv', can('orders:export'), validateQuery(productQuerySchema), async (req: Request, res: Response) => {
  const { csv, count } = await products.productsCsv(ctx(req).auth, q(res, productQuerySchema));
  await log(req, 'products.export', { count });
  sendCsv(res, 'products', csv);
});
r.post('/products/bulk/delete', can('orders:delete'), validateBody(productIdsSchema), async (req: Request, res: Response) => {
  const input = body(req, productIdsSchema);
  const result = await products.deleteProducts(ctx(req).auth, input.ids);
  await log(req, 'products.delete', { ids: input.ids, ...result });
  res.json(result);
});
r.post('/products', can('orders:edit'), validateBody(productInputSchema), async (req: Request, res: Response) => {
  const p = await products.createProduct(ctx(req).auth, body(req, productInputSchema));
  await log(req, 'product.create', { id: p.id, code: p.code });
  res.status(201).json(p);
});
r.get('/products/:id', can('orders:view'), async (req: Request, res: Response) => void res.json(await products.getProduct(ctx(req).auth, idParam(req))));
r.put('/products/:id', can('orders:edit'), validateBody(productInputSchema), async (req: Request, res: Response) => {
  const p = await products.updateProduct(ctx(req).auth, idParam(req), body(req, productInputSchema));
  await log(req, 'product.update', { id: p.id, code: p.code });
  res.json(p);
});

/* ---------- Overview ---------- */
r.get('/orders/overview/kpis', can('orders:view'), async (req: Request, res: Response) => void res.json(await overview.orderKpis(ctx(req).auth)));
r.get('/orders/overview/trend', can('orders:view'), validateQuery(orderPeriodQuerySchema), async (req: Request, res: Response) => {
  res.json(await overview.orderTrend(ctx(req).auth, q(res, orderPeriodQuerySchema)));
});
r.get('/orders/overview/stats', can('orders:view'), validateQuery(orderPeriodQuerySchema), async (req: Request, res: Response) => {
  res.json(await overview.orderStats(ctx(req).auth, q(res, orderPeriodQuerySchema)));
});
r.get('/orders/overview/top-products', can('orders:view'), validateQuery(orderTopProductsQuerySchema), async (req: Request, res: Response) => {
  res.json(await overview.topProducts(ctx(req).auth, q(res, orderTopProductsQuerySchema)));
});
r.get('/orders/overview/summary', can('orders:view'), validateQuery(orderSummaryQuerySchema), async (req: Request, res: Response) => {
  res.json(await overview.orderSummary(ctx(req).auth, q(res, orderSummaryQuerySchema)));
});
r.get('/orders/overview/summary.csv', can('orders:export'), validateQuery(orderSummaryQuerySchema), async (req: Request, res: Response) => {
  const query = q(res, orderSummaryQuerySchema);
  const { csv, count } = await overview.orderSummaryCsv(ctx(req).auth, query);
  await log(req, 'orders.summary.export', { from: query.from, to: query.to, count });
  sendCsv(res, 'orders-summary', csv);
});

/* ---------- Receipt template ---------- */
r.get('/orders/receipt-template', can('orders:view'), async (req: Request, res: Response) => void res.json(await config.getReceiptTemplate(ctx(req).auth.companyId)));
r.put('/orders/receipt-template', can('orders:edit'), validateBody(receiptTemplateSchema), async (req: Request, res: Response) => {
  const t = await config.saveReceiptTemplate(ctx(req).auth, body(req, receiptTemplateSchema));
  await log(req, 'orders.receipt.update', {});
  res.json(t);
});
r.post('/orders/receipt-template/reset', can('orders:edit'), async (req: Request, res: Response) => {
  const t = await config.resetReceiptTemplate(ctx(req).auth);
  await log(req, 'orders.receipt.reset', {});
  res.json(t);
});

/* ---------- Orders ---------- */
r.get('/orders/config', can('orders:view'), (_req: Request, res: Response) => void res.json({ deviceSimulator: env.ENABLE_DEVICE_SIMULATOR }));
r.get('/orders/options', can('orders:view'), async (req: Request, res: Response) => void res.json(await orders.orderOptions(ctx(req).auth)));
r.get('/orders/sku', can('orders:view'), validateQuery(orderQuerySchema), async (req: Request, res: Response) => {
  res.json(await orders.listOrderSkus(ctx(req).auth, q(res, orderQuerySchema)));
});
r.get('/orders/sku.csv', can('orders:export'), validateQuery(orderQuerySchema), async (req: Request, res: Response) => {
  const query = q(res, orderQuerySchema);
  const { csv, count } = await orders.orderSkusCsv(ctx(req).auth, query);
  await log(req, 'orders.sku.export', { from: query.from, to: query.to, count });
  sendCsv(res, 'order-skus', csv);
});
r.get('/orders.csv', can('orders:export'), validateQuery(orderQuerySchema), async (req: Request, res: Response) => {
  const query = q(res, orderQuerySchema);
  const { csv, count } = await orders.ordersCsv(ctx(req).auth, query);
  await log(req, 'orders.export', { from: query.from, to: query.to, count });
  sendCsv(res, 'orders', csv);
});
r.get('/orders', can('orders:view'), validateQuery(orderQuerySchema), async (req: Request, res: Response) => {
  res.json(await orders.listOrders(ctx(req).auth, q(res, orderQuerySchema)));
});
r.post('/orders/simulate', can('orders:create'), validateBody(orderSimulateSchema), async (req: Request, res: Response) => {
  if (!env.ENABLE_DEVICE_SIMULATOR) throw notFound();
  const o = await orders.simulateOrder(ctx(req).auth, body(req, orderSimulateSchema));
  await log(req, 'order.simulate', { id: o.id, invoiceNumber: o.invoiceNumber, employeeId: o.employee.id });
  res.status(201).json(o);
});
r.get('/orders/:id', can('orders:view'), async (req: Request, res: Response) => void res.json(await orders.getOrder(ctx(req).auth, idParam(req))));
r.post('/orders/:id/decision', can('orders:approve'), validateBody(orderDecisionSchema), async (req: Request, res: Response) => {
  const input = body(req, orderDecisionSchema);
  const o = await orders.decideOrder(ctx(req).auth, idParam(req), input);
  await log(req, `order.${input.decision}`, { id: o.id, invoiceNumber: o.invoiceNumber });
  res.json(o);
});
// Who may cancel depends on the order (see canCancel), so the service checks create / approve.
r.post('/orders/:id/cancel', can('orders:view'), validateBody(orderCancelSchema), async (req: Request, res: Response) => {
  const o = await orders.cancelOrder(ctx(req).auth, idParam(req), body(req, orderCancelSchema).remarks);
  await log(req, 'order.cancel', { id: o.id, invoiceNumber: o.invoiceNumber });
  res.json(o);
});

/* ---------- Field app (the mobile app acts for the signed-in employee) ---------- */
const dayQuery = z.object({ date: z.iso.date('Use a valid date') });
r.get('/tracking/orders', can('orders:create'), validateQuery(dayQuery), async (req: Request, res: Response) => {
  res.json(await orders.myOrders(ctx(req).auth, q(res, dayQuery).date));
});
r.post('/tracking/orders', can('orders:create'), validateBody(orderPlaceSchema), async (req: Request, res: Response) => {
  const o = await orders.placeOwnOrder(ctx(req).auth, body(req, orderPlaceSchema));
  await log(req, 'order.place', { id: o.id, invoiceNumber: o.invoiceNumber });
  res.status(201).json(o);
});
r.post('/tracking/orders/:id/payments', can('orders:create'), validateBody(orderPaymentSchema), async (req: Request, res: Response) => {
  const o = await orders.addOwnPayment(ctx(req).auth, idParam(req), body(req, orderPaymentSchema));
  await log(req, 'order.payment', { id: o.id, collected: o.collected });
  res.status(201).json(o);
});
r.post('/tracking/orders/:id/cancel', can('orders:create'), validateBody(orderCancelSchema), async (req: Request, res: Response) => {
  const o = await orders.cancelOrder(ctx(req).auth, idParam(req), body(req, orderCancelSchema).remarks);
  await log(req, 'order.cancel', { id: o.id, invoiceNumber: o.invoiceNumber });
  res.json(o);
});

/* ---------- Settings → Orders (per team) ---------- */
r.get('/settings/orders', can('settings:view'), async (req: Request, res: Response) => void res.json(await config.listTeamSettings(ctx(req).auth.companyId)));
r.post('/settings/orders/copy', can('settings:edit'), validateBody(orderSettingsCopySchema), async (req: Request, res: Response) => {
  const input = body(req, orderSettingsCopySchema);
  const result = await config.copyTeamSettings(ctx(req).auth, input);
  await log(req, 'settings.orders.copy', { ...input, ...result });
  res.json(result);
});
r.put('/settings/orders/:id', can('settings:edit'), validateBody(orderSettingsSchema), async (req: Request, res: Response) => {
  const s = await config.saveTeamSettings(ctx(req).auth, idParam(req), body(req, orderSettingsSchema));
  await log(req, 'settings.orders.update', { teamId: s.team.id, ...body(req, orderSettingsSchema) });
  res.json(s);
});
