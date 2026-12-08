import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { targetInputSchema, targetOverviewQuerySchema, targetQuerySchema, type Permission, type TargetInputParsed, type TargetQuery } from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { unauthorized } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import * as targets from '../services/targets/targets.service.js';

/** Targets API. view: overview, list, detail, options · create / edit / delete: within the caller's scope (see targets.service). */
export const targetsRouter = Router();
const r = targetsRouter;

const can = (p: Permission) => [requireAuth, requirePermission(p)];
function ctx(req: Request) {
  if (!req.auth) throw unauthorized();
  return { auth: req.auth, client: { ip: req.ip, userAgent: req.get('user-agent') ?? undefined } };
}
const log = (req: Request, action: string, meta: Record<string, unknown>) => {
  const { auth, client } = ctx(req);
  return audit(action, { userId: auth.apiKeyId ? undefined : auth.userId, companyId: auth.companyId, meta: meta as never }, client);
};
const idsSchema = z.object({ ids: z.array(z.uuid()).min(1, 'Select at least one').max(200, 'At most 200 at a time') });

r.get('/targets/overview', can('targets:view'), validateQuery(targetOverviewQuerySchema), async (req: Request, res: Response) => {
  res.json(await targets.targetOverview(ctx(req).auth, parsedQuery<{ month?: string }>(res).month));
});
r.get('/targets/options', can('targets:view'), async (req: Request, res: Response) => void res.json(await targets.targetOptions(ctx(req).auth)));
r.get('/targets', can('targets:view'), validateQuery(targetQuerySchema), async (req: Request, res: Response) => {
  res.json(await targets.listTargets(ctx(req).auth, parsedQuery<TargetQuery>(res)));
});
r.get('/targets/:id', can('targets:view'), async (req: Request, res: Response) => void res.json(await targets.getTarget(ctx(req).auth, idParam(req))));
r.post('/targets', can('targets:create'), validateBody(targetInputSchema), async (req: Request, res: Response) => {
  const out = await targets.createTarget(ctx(req).auth, req.body as TargetInputParsed);
  await log(req, 'targets.create', { id: out.id, name: out.name, metric: out.metric });
  res.status(201).json(out);
});
r.put('/targets/:id', can('targets:edit'), validateBody(targetInputSchema), async (req: Request, res: Response) => {
  const out = await targets.updateTarget(ctx(req).auth, idParam(req), req.body as TargetInputParsed);
  await log(req, 'targets.update', { id: out.id, name: out.name });
  res.json(out);
});
r.post('/targets/delete', can('targets:delete'), validateBody(idsSchema), async (req: Request, res: Response) => {
  const ids = (req.body as { ids: string[] }).ids;
  const out = await targets.deleteTargets(ctx(req).auth, ids);
  await log(req, 'targets.delete', { ids, deleted: out.deleted });
  res.json(out);
});
