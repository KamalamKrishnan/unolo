import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  accountSettingsSchema,
  apiKeyInputSchema,
  customFieldInputSchema,
  expenseCategoryInputSchema,
  holidayInputSchema,
  holidayPlanInputSchema,
  leavePolicyInputSchema,
  leaveTypeInputSchema,
  logoUploadSchema,
  modulesInputSchema,
  reorderSchema,
  siteTypeInputSchema,
  taskTemplateInputSchema,
} from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, validateBody, validateQuery, parsedQuery } from '../middleware/common.js';
import { unauthorized } from '../utils/errors.js';
import * as account from '../services/settings/account.service.js';
import * as cf from '../services/settings/customFields.service.js';
import * as simple from '../services/settings/simple.service.js';
import * as leaves from '../services/settings/leaves.service.js';
import * as tasks from '../services/settings/taskTemplates.service.js';

/**
 * Settings API. Thin handlers: validation happens in middleware (shared zod schemas),
 * rules in the services. Reads need settings:view, changes need settings:edit.
 */
export const settings = Router();

const view = [requireAuth, requirePermission('settings:view')];
const edit = [requireAuth, requirePermission('settings:edit')];

function ctx(req: Request) {
  if (!req.auth) throw unauthorized();
  return { companyId: req.auth.companyId, userId: req.auth.userId, client: { ip: req.ip, userAgent: req.get('user-agent') ?? undefined } };
}
// Body is already parsed by validateBody; this only narrows the type.
const body = <T>(req: Request) => req.body as T;
const noContent = (res: Response) => res.status(204).end();

/* ---------- Account, logo, modules ---------- */
settings.get('/settings/account', view, async (req: Request, res: Response) => void res.json(await account.getAccount(ctx(req).companyId)));
settings.put('/settings/account', edit, validateBody(accountSettingsSchema), async (req: Request, res: Response) => {
  const c = ctx(req);
  res.json(await account.updateAccount(c.companyId, body(req), c.userId, c.client));
});
// Any signed-in user may see the company logo (it appears in the sidebar).
settings.get('/settings/logo', requireAuth, async (req: Request, res: Response) => {
  const { bytes, mime } = await account.getLogo(ctx(req).companyId);
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(Buffer.from(bytes));
});
settings.put('/settings/logo', edit, validateBody(logoUploadSchema), async (req: Request, res: Response) => {
  const c = ctx(req);
  res.json(await account.uploadLogo(c.companyId, body<{ dataUrl: string }>(req).dataUrl, c.userId, c.client));
});
settings.delete('/settings/logo', edit, async (req: Request, res: Response) => {
  const c = ctx(req);
  res.json(await account.deleteLogo(c.companyId, c.userId, c.client));
});
settings.put('/settings/modules', edit, validateBody(modulesInputSchema), async (req: Request, res: Response) => {
  const c = ctx(req);
  res.json({ enabledModules: await account.updateModules(c.companyId, body<z.infer<typeof modulesInputSchema>>(req).enabledModules, c.userId, c.client) });
});

/* ---------- Custom fields ---------- */
settings.get('/settings/custom-fields', view, async (req: Request, res: Response) => void res.json(await cf.listCustomFields(ctx(req).companyId)));
settings.post('/settings/custom-fields', edit, validateBody(customFieldInputSchema), async (req: Request, res: Response) => void res.status(201).json(await cf.createCustomField(ctx(req).companyId, body(req))));
settings.put('/settings/custom-fields/:id', edit, validateBody(customFieldInputSchema), async (req: Request, res: Response) => void res.json(await cf.updateCustomField(ctx(req).companyId, idParam(req), body(req))));
settings.delete('/settings/custom-fields/:id', edit, async (req: Request, res: Response) => {
  await cf.deleteCustomField(ctx(req).companyId, idParam(req));
  noContent(res);
});
settings.post('/settings/custom-fields/reorder', edit, validateBody(reorderSchema), async (req: Request, res: Response) => void res.json(await cf.reorderCustomFields(ctx(req).companyId, body<{ ids: string[] }>(req).ids)));

/* ---------- Site types ---------- */
settings.get('/settings/site-types', view, async (req: Request, res: Response) => void res.json(await simple.listSiteTypes(ctx(req).companyId)));
settings.post('/settings/site-types', edit, validateBody(siteTypeInputSchema), async (req: Request, res: Response) => void res.status(201).json(await simple.saveSiteType(ctx(req).companyId, body(req))));
settings.put('/settings/site-types/:id', edit, validateBody(siteTypeInputSchema), async (req: Request, res: Response) => void res.json(await simple.saveSiteType(ctx(req).companyId, body(req), idParam(req))));
settings.delete('/settings/site-types/:id', edit, async (req: Request, res: Response) => {
  await simple.deleteSiteType(ctx(req).companyId, idParam(req));
  noContent(res);
});

/* ---------- Expense categories ---------- */
const categoryPatch = z.object({ active: z.boolean().optional(), enableForAdvances: z.boolean().optional() }).refine((v) => Object.keys(v).length > 0, 'Nothing to change');
settings.get('/settings/expense-categories', view, async (req: Request, res: Response) => void res.json(await simple.listExpenseCategories(ctx(req).companyId)));
settings.post('/settings/expense-categories', edit, validateBody(expenseCategoryInputSchema), async (req: Request, res: Response) => void res.status(201).json(await simple.saveExpenseCategory(ctx(req).companyId, body(req))));
settings.put('/settings/expense-categories/:id', edit, validateBody(expenseCategoryInputSchema), async (req: Request, res: Response) => void res.json(await simple.saveExpenseCategory(ctx(req).companyId, body(req), idParam(req))));
settings.patch('/settings/expense-categories/:id', edit, validateBody(categoryPatch), async (req: Request, res: Response) => void res.json(await simple.patchExpenseCategory(ctx(req).companyId, idParam(req), body(req))));
settings.delete('/settings/expense-categories/:id', edit, async (req: Request, res: Response) => {
  await simple.deleteExpenseCategory(ctx(req).companyId, idParam(req));
  noContent(res);
});

/* ---------- Leaves & holidays ---------- */
settings.get('/settings/leave-types', view, async (req: Request, res: Response) => void res.json(await leaves.listLeaveTypes(ctx(req).companyId)));
settings.post('/settings/leave-types', edit, validateBody(leaveTypeInputSchema), async (req: Request, res: Response) => void res.status(201).json(await leaves.saveLeaveType(ctx(req).companyId, body(req))));
settings.put('/settings/leave-types/:id', edit, validateBody(leaveTypeInputSchema), async (req: Request, res: Response) => void res.json(await leaves.saveLeaveType(ctx(req).companyId, body(req), idParam(req))));
settings.delete('/settings/leave-types/:id', edit, async (req: Request, res: Response) => {
  await leaves.deleteLeaveType(ctx(req).companyId, idParam(req));
  noContent(res);
});

settings.get('/settings/leave-policies', view, async (req: Request, res: Response) => void res.json(await leaves.listLeavePolicies(ctx(req).companyId)));
settings.post('/settings/leave-policies', edit, validateBody(leavePolicyInputSchema), async (req: Request, res: Response) => {
  await leaves.saveLeavePolicy(ctx(req).companyId, body(req));
  res.status(201).json(await leaves.listLeavePolicies(ctx(req).companyId));
});
settings.put('/settings/leave-policies/:id', edit, validateBody(leavePolicyInputSchema), async (req: Request, res: Response) => {
  await leaves.saveLeavePolicy(ctx(req).companyId, body(req), idParam(req));
  res.json(await leaves.listLeavePolicies(ctx(req).companyId));
});
settings.delete('/settings/leave-policies/:id', edit, async (req: Request, res: Response) => {
  await leaves.deleteLeavePolicy(ctx(req).companyId, idParam(req));
  noContent(res);
});

const yearQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() });
settings.get('/settings/holidays', view, validateQuery(yearQuery), async (req: Request, res: Response) => void res.json(await leaves.listHolidays(ctx(req).companyId, parsedQuery<{ year?: number }>(res).year)));
settings.post('/settings/holidays', edit, validateBody(holidayInputSchema), async (req: Request, res: Response) => void res.status(201).json(await leaves.saveHoliday(ctx(req).companyId, body(req))));
settings.put('/settings/holidays/:id', edit, validateBody(holidayInputSchema), async (req: Request, res: Response) => void res.json(await leaves.saveHoliday(ctx(req).companyId, body(req), idParam(req))));
settings.delete('/settings/holidays/:id', edit, async (req: Request, res: Response) => {
  await leaves.deleteHoliday(ctx(req).companyId, idParam(req));
  noContent(res);
});

settings.get('/settings/holiday-plans', view, async (req: Request, res: Response) => void res.json(await leaves.listHolidayPlans(ctx(req).companyId)));
settings.post('/settings/holiday-plans', edit, validateBody(holidayPlanInputSchema), async (req: Request, res: Response) => {
  await leaves.saveHolidayPlan(ctx(req).companyId, body(req));
  res.status(201).json(await leaves.listHolidayPlans(ctx(req).companyId));
});
settings.put('/settings/holiday-plans/:id', edit, validateBody(holidayPlanInputSchema), async (req: Request, res: Response) => {
  await leaves.saveHolidayPlan(ctx(req).companyId, body(req), idParam(req));
  res.json(await leaves.listHolidayPlans(ctx(req).companyId));
});
settings.delete('/settings/holiday-plans/:id', edit, async (req: Request, res: Response) => {
  await leaves.deleteHolidayPlan(ctx(req).companyId, idParam(req));
  noContent(res);
});

/* ---------- Task templates ---------- */
const searchQuery = z.object({ search: z.string().trim().max(100).optional().default('') });
settings.get('/settings/task-templates', view, validateQuery(searchQuery), async (req: Request, res: Response) => void res.json(await tasks.listTaskTemplates(ctx(req).companyId, parsedQuery<{ search: string }>(res).search)));
settings.get('/settings/task-templates/:id', view, async (req: Request, res: Response) => void res.json(await tasks.getTaskTemplate(ctx(req).companyId, idParam(req))));
settings.post('/settings/task-templates', edit, validateBody(taskTemplateInputSchema), async (req: Request, res: Response) => {
  const c = ctx(req);
  res.status(201).json(await tasks.saveTaskTemplate(c.companyId, body(req), c.userId, c.client));
});
settings.put('/settings/task-templates/:id', edit, validateBody(taskTemplateInputSchema), async (req: Request, res: Response) => {
  const c = ctx(req);
  res.json(await tasks.saveTaskTemplate(c.companyId, body(req), c.userId, c.client, idParam(req)));
});
settings.patch('/settings/task-templates/:id', edit, validateBody(z.object({ active: z.boolean() })), async (req: Request, res: Response) => {
  const c = ctx(req);
  res.json(await tasks.setTaskTemplateActive(c.companyId, idParam(req), body<{ active: boolean }>(req).active, c.userId));
});
settings.delete('/settings/task-templates/:id', edit, async (req: Request, res: Response) => {
  const c = ctx(req);
  await tasks.deleteTaskTemplate(c.companyId, idParam(req), c.userId, c.client);
  noContent(res);
});

/* ---------- API access tokens ---------- */
settings.get('/settings/api-keys', view, async (req: Request, res: Response) => void res.json(await simple.listApiKeys(ctx(req).companyId)));
settings.post('/settings/api-keys', edit, validateBody(apiKeyInputSchema), async (req: Request, res: Response) => {
  const c = ctx(req);
  res.status(201).json(await simple.createApiKey(c.companyId, body(req), c.userId, c.client));
});
settings.post('/settings/api-keys/:id/revoke', edit, async (req: Request, res: Response) => {
  const c = ctx(req);
  await simple.revokeApiKey(c.companyId, idParam(req), c.userId, c.client);
  noContent(res);
});
