import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  expenseAttachmentUploadSchema,
  expenseDecisionSchema,
  expensePaySchema,
  expensePeriodQuerySchema,
  expenseQuerySchema,
  expenseSettingsSchema,
  expenseSimulateSchema,
  expenseSubmitSchema,
  expenseTopTeamsQuerySchema,
  expenseWithdrawSchema,
  MAX_EXPENSE_RANGE_DAYS,
  type Permission,
} from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { notFound, unauthorized } from '../utils/errors.js';
import { env } from '../config/env.js';
import { audit } from '../services/audit.js';
import * as expenses from '../services/expenses/expenses.service.js';
import * as overview from '../services/expenses/overview.service.js';
import * as config from '../services/expenses/config.service.js';

/**
 * Expenses module API. Claims are limited to the caller's scope (see expenseScope).
 * view: read claims, receipts and the overview · create: submit, edit and withdraw one's own claims
 * from the field app (and the development simulator) · approve: approve, reject and mark as paid
 * (see canDecide / canPay) · export: CSV. Categories live under Settings (settings:view / settings:edit).
 */
export const expensesRouter = Router();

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
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function attachmentParam(req: Request) {
  const id = req.params.attachmentId;
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw notFound();
  return id;
}
const r = expensesRouter;

/* ---------- Overview ---------- */
r.get('/expenses/overview/kpis', can('expenses:view'), async (req: Request, res: Response) => void res.json(await overview.expenseKpis(ctx(req).auth)));
r.get('/expenses/overview/trend', can('expenses:view'), validateQuery(expensePeriodQuerySchema), async (req: Request, res: Response) => {
  res.json(await overview.expenseTrend(ctx(req).auth, q(res, expensePeriodQuerySchema)));
});
r.get('/expenses/overview/by-category', can('expenses:view'), validateQuery(expensePeriodQuerySchema), async (req: Request, res: Response) => {
  res.json(await overview.expenseByCategory(ctx(req).auth, q(res, expensePeriodQuerySchema)));
});
r.get('/expenses/overview/top-teams', can('expenses:view'), validateQuery(expenseTopTeamsQuerySchema), async (req: Request, res: Response) => {
  res.json(await overview.topTeams(ctx(req).auth, q(res, expenseTopTeamsQuerySchema)));
});

/* ---------- Claims ---------- */
r.get('/expenses/config', can('expenses:view'), (_req: Request, res: Response) => void res.json({ deviceSimulator: env.ENABLE_DEVICE_SIMULATOR }));
r.get('/expenses/options', can('expenses:view'), async (req: Request, res: Response) => void res.json(await expenses.expenseOptions(ctx(req).auth)));
r.get('/expenses.csv', can('expenses:export'), validateQuery(expenseQuerySchema), async (req: Request, res: Response) => {
  const query = q(res, expenseQuerySchema);
  const { csv, count } = await expenses.expensesCsv(ctx(req).auth, query);
  await log(req, 'expenses.export', { from: query.from, to: query.to, count });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="expenses-${query.from}-to-${query.to}.csv"`);
  res.send(csv);
});
r.get('/expenses', can('expenses:view'), validateQuery(expenseQuerySchema), async (req: Request, res: Response) => {
  res.json(await expenses.listExpenses(ctx(req).auth, q(res, expenseQuerySchema)));
});
r.post('/expenses/simulate', can('expenses:create'), validateBody(expenseSimulateSchema), async (req: Request, res: Response) => {
  if (!env.ENABLE_DEVICE_SIMULATOR) throw notFound();
  const e = await expenses.simulateExpense(ctx(req).auth, body(req, expenseSimulateSchema));
  await log(req, 'expense.simulate', { id: e.id, employeeId: e.employee.id, claimed: e.claimed });
  res.status(201).json(e);
});
r.get('/expenses/:id', can('expenses:view'), async (req: Request, res: Response) => void res.json(await expenses.getExpense(ctx(req).auth, idParam(req))));
r.get('/expenses/:id/attachments/:attachmentId', can('expenses:view'), async (req: Request, res: Response) => {
  const a = await expenses.getAttachment(ctx(req).auth, idParam(req), attachmentParam(req));
  // Stored types are sniffed on upload (PNG, JPEG, PDF) and never sniffed again. Images get a sandbox;
  // browsers refuse to render PDFs under one, and their viewer runs no page script anyway.
  res.setHeader('Content-Type', a.mime);
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (a.mime === 'application/pdf') res.removeHeader('Content-Security-Policy');
  else res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.send(Buffer.from(a.bytes));
});
r.post('/expenses/:id/decision', can('expenses:approve'), validateBody(expenseDecisionSchema), async (req: Request, res: Response) => {
  const input = body(req, expenseDecisionSchema);
  const e = await expenses.decideExpense(ctx(req).auth, idParam(req), input);
  await log(req, `expense.${input.decision}`, { id: e.id, status: e.status, amount: e.lastApproved });
  res.json(e);
});
r.post('/expenses/:id/pay', can('expenses:approve'), validateBody(expensePaySchema), async (req: Request, res: Response) => {
  const e = await expenses.payExpense(ctx(req).auth, idParam(req), body(req, expensePaySchema));
  await log(req, 'expense.pay', { id: e.id, amount: e.approved, paidOn: e.paidOn });
  res.json(e);
});

/* ---------- Field app (the mobile app acts for the signed-in employee) ---------- */
const rangeQuery = z
  .object({ from: z.iso.date('Use a valid date'), to: z.iso.date('Use a valid date') })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'End date must be on or after the start date' })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 < MAX_EXPENSE_RANGE_DAYS, { path: ['to'], message: `Choose at most ${MAX_EXPENSE_RANGE_DAYS} days` });
r.get('/tracking/expense-categories', can('expenses:create'), async (req: Request, res: Response) => void res.json(await expenses.categoriesForApp(ctx(req).auth)));
r.get('/tracking/expenses', can('expenses:create'), validateQuery(rangeQuery), async (req: Request, res: Response) => {
  const { from, to } = q(res, rangeQuery);
  res.json(await expenses.myExpenses(ctx(req).auth, from, to));
});
r.post('/tracking/expense-attachments', can('expenses:create'), validateBody(expenseAttachmentUploadSchema), async (req: Request, res: Response) => {
  res.status(201).json(await expenses.uploadOwnAttachment(ctx(req).auth, body(req, expenseAttachmentUploadSchema)));
});
r.post('/tracking/expenses', can('expenses:create'), validateBody(expenseSubmitSchema), async (req: Request, res: Response) => {
  const e = await expenses.submitOwnExpense(ctx(req).auth, body(req, expenseSubmitSchema));
  await log(req, 'expense.submit', { id: e.id, claimed: e.claimed });
  res.status(201).json(e);
});
r.put('/tracking/expenses/:id', can('expenses:create'), validateBody(expenseSubmitSchema), async (req: Request, res: Response) => {
  const e = await expenses.updateOwnExpense(ctx(req).auth, idParam(req), body(req, expenseSubmitSchema));
  await log(req, 'expense.edit', { id: e.id, claimed: e.claimed });
  res.json(e);
});
r.post('/tracking/expenses/:id/withdraw', can('expenses:create'), validateBody(expenseWithdrawSchema), async (req: Request, res: Response) => {
  const e = await expenses.withdrawOwnExpense(ctx(req).auth, idParam(req), body(req, expenseWithdrawSchema).comment);
  await log(req, 'expense.withdraw', { id: e.id });
  res.json(e);
});

/* ---------- Settings → Expense → Additional Settings ---------- */
r.get('/settings/expense-settings', can('settings:view'), async (req: Request, res: Response) => void res.json(await config.getExpenseSettings(ctx(req).auth.companyId)));
r.put('/settings/expense-settings', can('settings:edit'), validateBody(expenseSettingsSchema), async (req: Request, res: Response) => {
  const s = await config.saveExpenseSettings(ctx(req).auth.companyId, body(req, expenseSettingsSchema));
  await log(req, 'settings.expenses.update', { ...s });
  res.json(s);
});
