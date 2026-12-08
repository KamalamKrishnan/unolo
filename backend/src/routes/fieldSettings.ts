import { Router, type Request, type Response } from 'express';
import type { z } from 'zod';
import {
  attendanceSettingsSchema,
  clientTemplateInputSchema,
  communicationRuleInputSchema,
  complianceSettingsSchema,
  integrationLogQuerySchema,
  listQuerySchema,
  locationSettingsSchema,
  odometerSettingsSchema,
  teamSettingsCopySchema,
  templateMappingInputSchema,
  webhookInputSchema,
  type TeamSettingSection,
} from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { unauthorized } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import * as team from '../services/settings/teamSettings.service.js';
import * as templates from '../services/clients/templates.service.js';
import * as webhooks from '../services/integrations/webhooks.service.js';
import * as comms from '../services/integrations/communication.service.js';

/**
 * Settings → Attendance Rules, Location Tracking, Odometer (per team), Compliance, Client Templates,
 * Communication Rules and Integrations. Reads need settings:view, changes settings:edit.
 * GET /tracking/config is for the field app: the caller's own team settings.
 */
export const fieldSettingsRouter = Router();
const r = fieldSettingsRouter;

const view = [requireAuth, requirePermission('settings:view')];
const edit = [requireAuth, requirePermission('settings:edit')];
function ctx(req: Request) {
  if (!req.auth) throw unauthorized();
  return { auth: req.auth, client: { ip: req.ip, userAgent: req.get('user-agent') ?? undefined } };
}
const body = <S extends z.ZodType>(req: Request, _s: S) => req.body as z.output<S>;
const q = <S extends z.ZodType>(res: Response, _s: S) => parsedQuery<z.output<S>>(res);
const log = (req: Request, action: string, meta: Record<string, unknown>) => {
  const { auth, client } = ctx(req);
  return audit(action, { userId: auth.apiKeyId ? undefined : auth.userId, companyId: auth.companyId, meta: meta as never }, client);
};

/* ---------- Per-team settings ---------- */
const SECTIONS: { path: string; section: TeamSettingSection; schema: z.ZodType }[] = [
  { path: 'attendance', section: 'attendance', schema: attendanceSettingsSchema },
  { path: 'location-tracking', section: 'location', schema: locationSettingsSchema },
  { path: 'odometer', section: 'odometer', schema: odometerSettingsSchema },
];
for (const { path, section, schema } of SECTIONS) {
  r.get(`/settings/${path}`, view, async (req: Request, res: Response) => void res.json(await team.listTeamSettings(ctx(req).auth.companyId, section)));
  r.post(`/settings/${path}/copy`, edit, validateBody(teamSettingsCopySchema), async (req: Request, res: Response) => {
    const input = body(req, teamSettingsCopySchema);
    const result = await team.copyTeamSettings(ctx(req).auth, section, input);
    await log(req, `settings.${section}.copy`, { ...input, ...result });
    res.json(result);
  });
  r.put(`/settings/${path}/:id`, edit, validateBody(schema), async (req: Request, res: Response) => {
    const input = req.body as never;
    const row = await team.saveTeamSettings(ctx(req).auth, section, idParam(req), input);
    await log(req, `settings.${section}.update`, { teamId: row.team.id, ...row.settings });
    res.json(row);
  });
}

r.get('/tracking/config', requireAuth, async (req: Request, res: Response) => void res.json(await team.deviceConfig(ctx(req).auth)));

/* ---------- Compliance ---------- */
r.get('/settings/compliance', view, async (req: Request, res: Response) => void res.json(await team.getComplianceSettings(ctx(req).auth.companyId)));
r.put('/settings/compliance', edit, validateBody(complianceSettingsSchema), async (req: Request, res: Response) => {
  const s = await team.saveComplianceSettings(ctx(req).auth.companyId, body(req, complianceSettingsSchema));
  await log(req, 'settings.compliance.update', s);
  res.json(s);
});

/* ---------- Client templates ---------- */
r.get('/settings/client-templates', view, async (req: Request, res: Response) => void res.json(await templates.listTemplates(ctx(req).auth.companyId)));
r.get('/settings/client-templates/mappings', view, async (req: Request, res: Response) => void res.json(await templates.listMappings(ctx(req).auth.companyId)));
r.post('/settings/client-templates/mappings', edit, validateBody(templateMappingInputSchema), async (req: Request, res: Response) => {
  const m = await templates.createMapping(ctx(req).auth, body(req, templateMappingInputSchema));
  await log(req, 'settings.clientTemplates.mapping.create', { id: m.id, source: m.source.id, target: m.target.id });
  res.status(201).json(m);
});
r.put('/settings/client-templates/mappings/:id', edit, validateBody(templateMappingInputSchema), async (req: Request, res: Response) => {
  const m = await templates.updateMapping(ctx(req).auth, idParam(req), body(req, templateMappingInputSchema));
  await log(req, 'settings.clientTemplates.mapping.update', { id: m.id });
  res.json(m);
});
r.delete('/settings/client-templates/mappings/:id', edit, async (req: Request, res: Response) => {
  const result = await templates.deleteMapping(ctx(req).auth, idParam(req));
  await log(req, 'settings.clientTemplates.mapping.delete', result);
  res.json(result);
});
r.post('/settings/client-templates', edit, validateBody(clientTemplateInputSchema), async (req: Request, res: Response) => {
  const t = await templates.createTemplate(ctx(req).auth, body(req, clientTemplateInputSchema));
  await log(req, 'settings.clientTemplates.create', { id: t.id, name: t.name, fields: t.fields.length });
  res.status(201).json(t);
});
r.put('/settings/client-templates/:id', edit, validateBody(clientTemplateInputSchema), async (req: Request, res: Response) => {
  const t = await templates.updateTemplate(ctx(req).auth, idParam(req), body(req, clientTemplateInputSchema));
  await log(req, 'settings.clientTemplates.update', { id: t.id, name: t.name, fields: t.fields.length });
  res.json(t);
});
r.delete('/settings/client-templates/:id', edit, async (req: Request, res: Response) => {
  const result = await templates.deleteTemplate(ctx(req).auth, idParam(req));
  await log(req, 'settings.clientTemplates.delete', result);
  res.json(result);
});

/* ---------- Communication rules ---------- */
r.get('/settings/communication', view, async (req: Request, res: Response) => void res.json(await comms.communicationSettings(ctx(req).auth.companyId)));
r.get('/settings/communication/logs', view, validateQuery(listQuerySchema), async (req: Request, res: Response) => {
  res.json(await comms.listCommunicationLogs(ctx(req).auth.companyId, q(res, listQuerySchema)));
});
r.post('/settings/communication/rules', edit, validateBody(communicationRuleInputSchema), async (req: Request, res: Response) => {
  const rule = await comms.createRule(ctx(req).auth, body(req, communicationRuleInputSchema));
  await log(req, 'settings.communication.create', { id: rule.id, event: rule.event, recipient: rule.recipient });
  res.status(201).json(rule);
});
r.put('/settings/communication/rules/:id', edit, validateBody(communicationRuleInputSchema), async (req: Request, res: Response) => {
  const rule = await comms.updateRule(ctx(req).auth, idParam(req), body(req, communicationRuleInputSchema));
  await log(req, 'settings.communication.update', { id: rule.id, event: rule.event, recipient: rule.recipient, active: rule.active });
  res.json(rule);
});
r.delete('/settings/communication/rules/:id', edit, async (req: Request, res: Response) => {
  const result = await comms.deleteRule(ctx(req).auth, idParam(req));
  await log(req, 'settings.communication.delete', result);
  res.json(result);
});

/* ---------- Integrations & webhooks ---------- */
r.get('/settings/integrations', view, async (_req: Request, res: Response) => void res.json(webhooks.listIntegrations()));
r.get('/settings/integrations/webhooks', view, async (req: Request, res: Response) => void res.json(await webhooks.listWebhooks(ctx(req).auth.companyId)));
r.post('/settings/integrations/webhooks', edit, validateBody(webhookInputSchema), async (req: Request, res: Response) => {
  const w = await webhooks.createWebhook(ctx(req).auth, body(req, webhookInputSchema));
  await log(req, 'settings.webhooks.create', { id: w.id, name: w.name, events: w.events });
  res.status(201).json(w);
});
r.put('/settings/integrations/webhooks/:id', edit, validateBody(webhookInputSchema), async (req: Request, res: Response) => {
  const w = await webhooks.updateWebhook(ctx(req).auth, idParam(req), body(req, webhookInputSchema));
  await log(req, 'settings.webhooks.update', { id: w.id, name: w.name, events: w.events, active: w.active });
  res.json(w);
});
r.post('/settings/integrations/webhooks/:id/rotate-secret', edit, async (req: Request, res: Response) => {
  const w = await webhooks.rotateSecret(ctx(req).auth, idParam(req));
  await log(req, 'settings.webhooks.rotateSecret', { id: w.id });
  res.json(w);
});
r.post('/settings/integrations/webhooks/:id/test', edit, async (req: Request, res: Response) => {
  const l = await webhooks.testWebhook(ctx(req).auth, idParam(req));
  await log(req, 'settings.webhooks.test', { id: idParam(req), status: l.status });
  res.json(l);
});
r.delete('/settings/integrations/webhooks/:id', edit, async (req: Request, res: Response) => {
  const result = await webhooks.deleteWebhook(ctx(req).auth, idParam(req));
  await log(req, 'settings.webhooks.delete', result);
  res.json(result);
});
r.get('/settings/integrations/logs', view, validateQuery(integrationLogQuerySchema), async (req: Request, res: Response) => {
  res.json(await webhooks.listLogs(ctx(req).auth.companyId, q(res, integrationLogQuerySchema)));
});
r.post('/settings/integrations/logs/:id/replay', edit, async (req: Request, res: Response) => {
  const l = await webhooks.replayLog(ctx(req).auth, idParam(req));
  await log(req, 'settings.integrations.replay', { from: idParam(req), id: l.id, status: l.status });
  res.json(l);
});

