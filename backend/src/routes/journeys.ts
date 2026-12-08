import { Router, type Request, type Response } from 'express';
import type { z } from 'zod';
import { pjpDecisionSchema, pjpInputSchema, pjpQuerySchema, routeInputSchema, routeQuerySchema, type Permission } from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { unauthorized } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import * as svc from '../services/tasks/routes.service.js';

/**
 * Tasks → Routes (view: tasks:view · manage: tasks:edit) and PJP Requests (view: tasks:view ·
 * submit: tasks:create · approve/reject: tasks:edit). Employee data is limited to the caller's scope.
 */
export const journeys = Router();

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

/* ---------- Routes ---------- */
journeys.get('/routes', can('tasks:view'), validateQuery(routeQuerySchema), async (req: Request, res: Response) => {
  res.json(await svc.listRoutes(ctx(req).auth, q(res, routeQuerySchema)));
});
journeys.get('/routes/:id', can('tasks:view'), async (req: Request, res: Response) => {
  res.json(await svc.getRoute(ctx(req).auth, idParam(req)));
});
journeys.post('/routes', can('tasks:edit'), validateBody(routeInputSchema), async (req: Request, res: Response) => {
  const r = await svc.createRoute(ctx(req).auth, body(req, routeInputSchema));
  await log(req, 'route.create', { id: r.id, name: r.name, stops: r.stops.length });
  res.status(201).json(r);
});
journeys.put('/routes/:id', can('tasks:edit'), validateBody(routeInputSchema), async (req: Request, res: Response) => {
  const r = await svc.updateRoute(ctx(req).auth, idParam(req), body(req, routeInputSchema));
  await log(req, 'route.update', { id: r.id, name: r.name, stops: r.stops.length, active: r.active });
  res.json(r);
});
journeys.delete('/routes/:id', can('tasks:edit'), async (req: Request, res: Response) => {
  const r = await svc.deleteRoute(ctx(req).auth, idParam(req));
  await log(req, 'route.delete', r);
  res.status(204).end();
});

/* ---------- PJP requests ---------- */
journeys.get('/pjp-requests/options', can('tasks:view'), async (req: Request, res: Response) => {
  res.json(await svc.pjpOptions(ctx(req).auth));
});
journeys.get('/pjp-requests', can('tasks:view'), validateQuery(pjpQuerySchema), async (req: Request, res: Response) => {
  res.json(await svc.listPjps(ctx(req).auth, q(res, pjpQuerySchema)));
});
journeys.get('/pjp-requests/:id', can('tasks:view'), async (req: Request, res: Response) => {
  res.json(await svc.getPjp(ctx(req).auth, idParam(req)));
});
journeys.post('/pjp-requests', can('tasks:create'), validateBody(pjpInputSchema), async (req: Request, res: Response) => {
  const p = await svc.createPjp(ctx(req).auth, body(req, pjpInputSchema));
  await log(req, 'pjp.create', { id: p.id, employeeId: p.employee.id, fromDate: p.fromDate, toDate: p.toDate, days: p.entries.length });
  res.status(201).json(p);
});
journeys.post('/pjp-requests/:id/decision', can('tasks:edit'), validateBody(pjpDecisionSchema), async (req: Request, res: Response) => {
  const input = body(req, pjpDecisionSchema);
  const r = await svc.decidePjp(ctx(req).auth, idParam(req), input);
  await log(req, `pjp.${input.decision}`, { id: r.pjp.id, employeeId: r.pjp.employee.id, tasksCreated: r.tasksCreated });
  res.json(r);
});
journeys.post('/pjp-requests/:id/cancel', can('tasks:view'), async (req: Request, res: Response) => {
  const p = await svc.cancelPjp(ctx(req).auth, idParam(req));
  await log(req, 'pjp.cancel', { id: p.id, employeeId: p.employee.id });
  res.json(p);
});
