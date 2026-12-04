import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  balanceQuerySchema,
  compOffInputSchema,
  compOffQuerySchema,
  leaveAdjustmentSchema,
  leaveDecisionSchema,
  leaveOverviewQuerySchema,
  leavePreviewQuerySchema,
  leaveRequestInputSchema,
  leaveRequestQuerySchema,
  type Permission,
} from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { unauthorized } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import * as req_ from '../services/leaves/requests.service.js';
import * as ov from '../services/leaves/overview.service.js';
import { employeeOptions } from '../services/attendance/shifts.service.js';

/**
 * Leaves API. Data is limited to the employees the caller may see (attendance engine scope).
 * view: read · create: apply / request comp off / cancel own · approve: decide requests
 * edit: adjust balances · export: balance CSV.
 */
export const leaves = Router();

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
const employeeQuery = z.object({ employeeId: z.uuid().optional() });

/* ---------- Overview ---------- */
leaves.get('/leaves/overview', can('leaves:view'), validateQuery(leaveOverviewQuerySchema), async (req: Request, res: Response) => {
  res.json(await ov.leaveOverview(ctx(req).auth, q(res, leaveOverviewQuerySchema)));
});

/* ---------- Apply form helpers ---------- */
const searchQuery = z.object({ search: z.string().trim().max(100).optional().default('') });
/** Employee picker (same list as attendance, without needing attendance access). */
leaves.get('/leaves/employees', can('leaves:view'), validateQuery(searchQuery), async (req: Request, res: Response) => {
  res.json(await employeeOptions(ctx(req).auth, q(res, searchQuery).search));
});
leaves.get('/leaves/options', can('leaves:view'), validateQuery(employeeQuery), async (req: Request, res: Response) => {
  res.json(await req_.leaveOptions(ctx(req).auth, q(res, employeeQuery).employeeId));
});
leaves.get('/leaves/preview', can('leaves:create'), validateQuery(leavePreviewQuerySchema), async (req: Request, res: Response) => {
  res.json(await req_.previewLeave(ctx(req).auth, q(res, leavePreviewQuerySchema)));
});

/* ---------- Leave requests ---------- */
leaves.get('/leaves/requests', can('leaves:view'), validateQuery(leaveRequestQuerySchema), async (req: Request, res: Response) => {
  res.json(await req_.listLeaveRequests(ctx(req).auth, q(res, leaveRequestQuerySchema)));
});
leaves.post('/leaves/requests', can('leaves:create'), validateBody(leaveRequestInputSchema), async (req: Request, res: Response) => {
  const r = await req_.createLeaveRequest(ctx(req).auth, body(req, leaveRequestInputSchema));
  await log(req, 'leave.request.create', { id: r.id, employeeId: r.employee.id, days: r.days });
  res.status(201).json(r);
});
leaves.post('/leaves/requests/:id/decision', can('leaves:approve'), validateBody(leaveDecisionSchema), async (req: Request, res: Response) => {
  const d = body(req, leaveDecisionSchema);
  const r = await req_.decideLeaveRequest(ctx(req).auth, idParam(req), d);
  await log(req, `leave.request.${d.decision}`, { id: r.id, status: r.status });
  res.json(r);
});
leaves.post('/leaves/requests/:id/cancel', can('leaves:create'), async (req: Request, res: Response) => {
  const r = await req_.cancelLeaveRequest(ctx(req).auth, idParam(req));
  await log(req, 'leave.request.cancel', { id: r.id });
  res.json(r);
});

/* ---------- Balances ---------- */
leaves.get('/leaves/balances', can('leaves:view'), validateQuery(balanceQuerySchema), async (req: Request, res: Response) => {
  res.json(await ov.listBalances(ctx(req).auth, q(res, balanceQuerySchema)));
});
leaves.get('/leaves/balances/export.csv', can('leaves:export'), validateQuery(balanceQuerySchema), async (req: Request, res: Response) => {
  const csv = await ov.balancesCsv(ctx(req).auth, q(res, balanceQuerySchema));
  await log(req, 'leave.balance.export', {});
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="leave-balances-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});
const txQuery = z.object({ leaveTypeId: z.uuid() });
leaves.get('/leaves/balances/:id/transactions', can('leaves:view'), validateQuery(txQuery), async (req: Request, res: Response) => {
  res.json(await ov.balanceTransactions(ctx(req).auth, idParam(req), q(res, txQuery).leaveTypeId));
});
leaves.post('/leaves/balances/adjust', can('leaves:edit'), validateBody(leaveAdjustmentSchema), async (req: Request, res: Response) => {
  const input = body(req, leaveAdjustmentSchema);
  const r = await req_.adjustBalance(ctx(req).auth, input);
  await log(req, 'leave.balance.adjust', { employeeId: input.employeeId, leaveTypeId: input.leaveTypeId, days: input.days });
  res.json(r);
});

/* ---------- Comp off ---------- */
leaves.get('/leaves/comp-off', can('leaves:view'), validateQuery(compOffQuerySchema), async (req: Request, res: Response) => {
  res.json(await req_.listCompOff(ctx(req).auth, q(res, compOffQuerySchema)));
});
leaves.post('/leaves/comp-off', can('leaves:create'), validateBody(compOffInputSchema), async (req: Request, res: Response) => {
  const r = await req_.createCompOff(ctx(req).auth, body(req, compOffInputSchema));
  await log(req, 'leave.compoff.create', { id: r.id, employeeId: r.employee.id, workedDate: r.workedDate });
  res.status(201).json(r);
});
leaves.post('/leaves/comp-off/:id/decision', can('leaves:approve'), validateBody(leaveDecisionSchema), async (req: Request, res: Response) => {
  const d = body(req, leaveDecisionSchema);
  const r = await req_.decideCompOff(ctx(req).auth, idParam(req), d);
  await log(req, `leave.compoff.${d.decision}`, { id: r.id, status: r.status });
  res.json(r);
});
leaves.post('/leaves/comp-off/:id/cancel', can('leaves:create'), async (req: Request, res: Response) => {
  const r = await req_.cancelCompOff(ctx(req).auth, idParam(req));
  await log(req, 'leave.compoff.cancel', { id: r.id });
  res.json(r);
});
