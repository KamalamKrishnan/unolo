import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  clientInputSchema,
  clientTemplateConvertSchema,
  clientMoveSchema,
  clientQuerySchema,
  geofenceConvertSchema,
  geofenceInputSchema,
  geofenceQuerySchema,
  placeIdsSchema,
  siteConvertSchema,
  siteInputSchema,
  siteQuerySchema,
  type Permission,
} from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { forbidden, unauthorized } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import * as clientSvc from '../services/clients/clients.service.js';
import * as placeSvc from '../services/clients/sites.service.js';

/**
 * Clients & Sites API.
 * view: read · create: new records · edit: change, move to site, convert · delete · export: CSV.
 * Clients are limited to the caller's scope (see clientScope); sites and geofences are company-wide.
 */
export const clients = Router();

const can = (p: Permission) => [requireAuth, requirePermission(p)];
function ctx(req: Request) {
  if (!req.auth) throw unauthorized();
  return { auth: req.auth, client: { ip: req.ip, userAgent: req.get('user-agent') ?? undefined } };
}
/** Writes need a signed-in person: records keep who created and changed them. */
function person(req: Request) {
  const c = ctx(req);
  if (c.auth.apiKeyId) throw forbidden('API access tokens can read clients and sites but not change them.');
  return c.auth;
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

/* ---------- Clients ---------- */
clients.get('/clients/options', can('clients:view'), async (req: Request, res: Response) => void res.json(await clientSvc.clientOptions(ctx(req).auth)));
clients.get('/clients/map', can('clients:view'), validateQuery(clientQuerySchema), async (req: Request, res: Response) => {
  res.json(await clientSvc.clientMap(ctx(req).auth, q(res, clientQuerySchema)));
});
clients.get('/clients', can('clients:view'), validateQuery(clientQuerySchema), async (req: Request, res: Response) => {
  res.json(await clientSvc.listClients(ctx(req).auth, q(res, clientQuerySchema)));
});
clients.get('/clients.csv', can('clients:export'), validateQuery(clientQuerySchema), async (req: Request, res: Response) => {
  const { csv, count } = await clientSvc.clientsCsv(ctx(req).auth, q(res, clientQuerySchema));
  await log(req, 'clients.export', { count });
  sendCsv(res, 'clients', csv);
});
clients.post('/clients/bulk/delete', can('clients:delete'), validateBody(placeIdsSchema), async (req: Request, res: Response) => {
  const input = body(req, placeIdsSchema);
  const r = await clientSvc.deleteClients(person(req), input.ids);
  await log(req, 'clients.delete', { ids: input.ids, done: r.done, skipped: r.skipped.length });
  res.json(r);
});
clients.post('/clients/bulk/move-to-site', can('clients:edit'), validateBody(clientMoveSchema), async (req: Request, res: Response) => {
  const input = body(req, clientMoveSchema);
  const r = await clientSvc.moveClientsToSites(person(req), input);
  await log(req, 'clients.moveToSite', { ids: input.ids, siteTypeId: input.siteTypeId, done: r.done, skipped: r.skipped.length });
  res.json(r);
});
clients.post('/clients', can('clients:create'), validateBody(clientInputSchema), async (req: Request, res: Response) => {
  const row = await clientSvc.createClient(person(req), body(req, clientInputSchema));
  await log(req, 'clients.create', { id: row.id, name: row.name });
  res.status(201).json(row);
});
clients.get('/clients/:id', can('clients:view'), async (req: Request, res: Response) => void res.json(await clientSvc.getClient(ctx(req).auth, idParam(req))));
clients.put('/clients/:id', can('clients:edit'), validateBody(clientInputSchema), async (req: Request, res: Response) => {
  const row = await clientSvc.updateClient(person(req), idParam(req), body(req, clientInputSchema));
  await log(req, 'clients.update', { id: row.id, name: row.name });
  res.json(row);
});
clients.post('/clients/:id/convert-template', can('clients:edit'), validateBody(clientTemplateConvertSchema), async (req: Request, res: Response) => {
  const input = body(req, clientTemplateConvertSchema);
  const row = await clientSvc.convertClientTemplate(person(req), idParam(req), input.targetTemplateId);
  await log(req, 'clients.convertTemplate', { id: row.id, templateId: input.targetTemplateId });
  res.json(row);
});

/* ---------- Sites ---------- */
clients.get('/sites/options', can('clients:view'), async (req: Request, res: Response) => void res.json(await placeSvc.siteOptions(ctx(req).auth)));
clients.get('/sites/map', can('clients:view'), validateQuery(siteQuerySchema), async (req: Request, res: Response) => {
  res.json(await placeSvc.siteMap(ctx(req).auth, q(res, siteQuerySchema)));
});
clients.get('/sites', can('clients:view'), validateQuery(siteQuerySchema), async (req: Request, res: Response) => {
  res.json(await placeSvc.listSites(ctx(req).auth, q(res, siteQuerySchema)));
});
clients.get('/sites.csv', can('clients:export'), validateQuery(siteQuerySchema), async (req: Request, res: Response) => {
  const { csv, count } = await placeSvc.sitesCsv(ctx(req).auth, q(res, siteQuerySchema));
  await log(req, 'sites.export', { count });
  sendCsv(res, 'sites', csv);
});
clients.post('/sites/bulk/delete', can('clients:delete'), validateBody(placeIdsSchema), async (req: Request, res: Response) => {
  const input = body(req, placeIdsSchema);
  const r = await placeSvc.deleteSites(person(req), input.ids);
  await log(req, 'sites.delete', { ids: input.ids, done: r.done });
  res.json(r);
});
clients.post('/sites/bulk/convert', can('clients:edit'), validateBody(siteConvertSchema), async (req: Request, res: Response) => {
  const input = body(req, siteConvertSchema);
  const r = await placeSvc.convertSites(person(req), input);
  await log(req, 'sites.convertToGeofence', { ids: input.ids, purpose: input.purpose, done: r.done });
  res.json(r);
});
clients.post('/sites', can('clients:create'), validateBody(siteInputSchema), async (req: Request, res: Response) => {
  const row = await placeSvc.createSite(person(req), body(req, siteInputSchema));
  await log(req, 'sites.create', { id: row.id, name: row.name });
  res.status(201).json(row);
});
clients.get('/sites/:id', can('clients:view'), async (req: Request, res: Response) => void res.json(await placeSvc.getSite(ctx(req).auth, idParam(req))));
clients.put('/sites/:id', can('clients:edit'), validateBody(siteInputSchema), async (req: Request, res: Response) => {
  const row = await placeSvc.updateSite(person(req), idParam(req), body(req, siteInputSchema));
  await log(req, 'sites.update', { id: row.id, name: row.name });
  res.json(row);
});

/* ---------- Geofences ---------- */
const countsQuery = z.object({ search: z.string().trim().max(100).optional().default('') });
clients.get('/geofences/counts', can('clients:view'), validateQuery(countsQuery), async (req: Request, res: Response) => {
  res.json(await placeSvc.geofenceCounts(ctx(req).auth, q(res, countsQuery).search));
});
clients.get('/geofences/map', can('clients:view'), validateQuery(geofenceQuerySchema), async (req: Request, res: Response) => {
  res.json(await placeSvc.geofenceMap(ctx(req).auth, q(res, geofenceQuerySchema)));
});
clients.get('/geofences', can('clients:view'), validateQuery(geofenceQuerySchema), async (req: Request, res: Response) => {
  res.json(await placeSvc.listGeofences(ctx(req).auth, q(res, geofenceQuerySchema)));
});
clients.get('/geofences.csv', can('clients:export'), validateQuery(geofenceQuerySchema), async (req: Request, res: Response) => {
  const { csv, count } = await placeSvc.geofencesCsv(ctx(req).auth, q(res, geofenceQuerySchema));
  await log(req, 'geofences.export', { count });
  sendCsv(res, 'geofences', csv);
});
clients.post('/geofences/bulk/delete', can('clients:delete'), validateBody(placeIdsSchema), async (req: Request, res: Response) => {
  const input = body(req, placeIdsSchema);
  const r = await placeSvc.deleteGeofences(person(req), input.ids);
  await log(req, 'geofences.delete', { ids: input.ids, done: r.done });
  res.json(r);
});
clients.post('/geofences/bulk/convert', can('clients:edit'), validateBody(geofenceConvertSchema), async (req: Request, res: Response) => {
  const input = body(req, geofenceConvertSchema);
  const r = await placeSvc.convertGeofences(person(req), input);
  await log(req, 'geofences.convertToSite', { ids: input.ids, siteTypeId: input.siteTypeId, done: r.done });
  res.json(r);
});
clients.post('/geofences', can('clients:create'), validateBody(geofenceInputSchema), async (req: Request, res: Response) => {
  const row = await placeSvc.createGeofence(person(req), body(req, geofenceInputSchema));
  await log(req, 'geofences.create', { id: row.id, name: row.name });
  res.status(201).json(row);
});
clients.get('/geofences/:id', can('clients:view'), async (req: Request, res: Response) => void res.json(await placeSvc.getGeofence(ctx(req).auth, idParam(req))));
clients.put('/geofences/:id', can('clients:edit'), validateBody(geofenceInputSchema), async (req: Request, res: Response) => {
  const row = await placeSvc.updateGeofence(person(req), idParam(req), body(req, geofenceInputSchema));
  await log(req, 'geofences.update', { id: row.id, name: row.name });
  res.json(row);
});
