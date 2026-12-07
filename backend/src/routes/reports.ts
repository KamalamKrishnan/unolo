import { Router, type Request, type Response } from 'express';
import {
  customReportDownloadSchema,
  customReportInputSchema,
  customReportMoveSchema,
  reportDownloadSchema,
  reportFolderInputSchema,
  reportFolderOrderSchema,
  reportScheduleActiveSchema,
  reportScheduleInputSchema,
  type CustomReportDownloadQuery,
  type CustomReportInput,
  type Permission,
  type ReportDownloadQuery,
  type ReportFolderInput,
  type ReportScheduleInput,
} from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { notFound, unauthorized } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import * as reports from '../services/reports/reports.service.js';
import * as custom from '../services/reports/custom.service.js';
import * as schedules from '../services/reports/schedules.service.js';

/**
 * Reports module API. view: catalogue, custom reports, own schedules and their runs · export: download
 * files · create: custom reports and schedules of one's own · edit / delete: folders and other people's
 * custom reports (and, with "all" scope, everyone's schedules). Each report also needs its source
 * module's view permission and follows the caller's data scope (see reports.service).
 */
export const reportsRouter = Router();
const r = reportsRouter;

const can = (p: Permission) => [requireAuth, requirePermission(p)];
function ctx(req: Request) {
  if (!req.auth) throw unauthorized();
  return { auth: req.auth, client: { ip: req.ip, userAgent: req.get('user-agent') ?? undefined } };
}
const log = (req: Request, action: string, meta: Record<string, unknown>) => {
  const { auth, client } = ctx(req);
  return audit(action, { userId: auth.apiKeyId ? undefined : auth.userId, companyId: auth.companyId, meta: meta as never }, client);
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function runParam(req: Request) {
  const id = req.params.runId;
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw notFound();
  return id;
}

function sendFile(res: Response, body: Buffer, mime: string, fileName: string) {
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(body);
}

/* ---------- Catalogue and downloads ---------- */
r.get('/reports/catalogue', can('reports:view'), (req: Request, res: Response) => void res.json(reports.catalogue(ctx(req).auth)));
r.get('/reports/options', can('reports:view'), async (req: Request, res: Response) => void res.json(await reports.reportOptions(ctx(req).auth)));
r.get('/reports/download', can('reports:export'), validateQuery(reportDownloadSchema), async (req: Request, res: Response) => {
  const q = parsedQuery<ReportDownloadQuery>(res);
  const result = await reports.runReport(ctx(req).auth, q.report, q);
  const file = reports.renderReport(result.def.title, result, q.format);
  await log(req, 'reports.download', { report: q.report, from: result.from, to: result.to, format: q.format, rows: result.rows.length });
  sendFile(res, file.body, file.mime, reports.reportFileName(result.def.title, result, q.format));
});

/* ---------- Custom reports and folders ---------- */
r.get('/reports/custom', can('reports:view'), async (req: Request, res: Response) => void res.json(await custom.listCustomReports(ctx(req).auth)));
r.post('/reports/custom', can('reports:create'), validateBody(customReportInputSchema), async (req: Request, res: Response) => {
  const out = await custom.createCustomReport(ctx(req).auth, req.body as CustomReportInput);
  await log(req, 'reports.custom.create', { id: out.id, name: out.name, report: out.report });
  res.status(201).json(out);
});
r.put('/reports/custom/:id', can('reports:view'), validateBody(customReportInputSchema), async (req: Request, res: Response) => {
  const out = await custom.updateCustomReport(ctx(req).auth, idParam(req), req.body as CustomReportInput);
  await log(req, 'reports.custom.update', { id: out.id, name: out.name });
  res.json(out);
});
r.patch('/reports/custom/:id/folder', can('reports:view'), validateBody(customReportMoveSchema), async (req: Request, res: Response) => {
  const out = await custom.moveCustomReport(ctx(req).auth, idParam(req), (req.body as { folderId: string | null }).folderId);
  await log(req, 'reports.custom.move', { id: out.id, folderId: out.folderId });
  res.json(out);
});
r.delete('/reports/custom/:id', can('reports:view'), async (req: Request, res: Response) => {
  const id = idParam(req);
  const out = await custom.deleteCustomReport(ctx(req).auth, id);
  await log(req, 'reports.custom.delete', { id, ...out });
  res.status(204).end();
});
r.get('/reports/custom/:id/download', can('reports:export'), validateQuery(customReportDownloadSchema), async (req: Request, res: Response) => {
  const q = parsedQuery<CustomReportDownloadQuery>(res);
  const { report, result, format } = await custom.runCustomReport(ctx(req).auth, idParam(req), q);
  const file = reports.renderReport(report.name, result, format);
  await log(req, 'reports.download', { customReportId: report.id, report: report.reportKey, from: result.from, to: result.to, format, rows: result.rows.length });
  sendFile(res, file.body, file.mime, reports.reportFileName(report.name, result, format));
});

r.post('/reports/folders', can('reports:edit'), validateBody(reportFolderInputSchema), async (req: Request, res: Response) => {
  const out = await custom.createFolder(ctx(req).auth, req.body as ReportFolderInput);
  await log(req, 'reports.folder.create', { id: out.id, name: out.name });
  res.status(201).json(out);
});
r.post('/reports/folders/reorder', can('reports:edit'), validateBody(reportFolderOrderSchema), async (req: Request, res: Response) => {
  res.json(await custom.reorderFolders(ctx(req).auth, (req.body as { ids: string[] }).ids));
});
r.put('/reports/folders/:id', can('reports:edit'), validateBody(reportFolderInputSchema), async (req: Request, res: Response) => {
  const out = await custom.renameFolder(ctx(req).auth, idParam(req), req.body as ReportFolderInput);
  await log(req, 'reports.folder.rename', { id: out.id, name: out.name });
  res.json(out);
});
r.delete('/reports/folders/:id', can('reports:delete'), async (req: Request, res: Response) => {
  const id = idParam(req);
  const out = await custom.deleteFolder(ctx(req).auth, id);
  await log(req, 'reports.folder.delete', { id, ...out });
  res.status(204).end();
});

/* ---------- Schedules ---------- */
r.get('/reports/schedules', can('reports:view'), async (req: Request, res: Response) => void res.json(await schedules.listSchedules(ctx(req).auth)));
r.post('/reports/schedules', can('reports:create'), validateBody(reportScheduleInputSchema), async (req: Request, res: Response) => {
  const out = await schedules.createSchedule(ctx(req).auth, req.body as ReportScheduleInput);
  await log(req, 'reports.schedule.create', { id: out.id, name: out.name, report: out.report });
  res.status(201).json(out);
});
r.put('/reports/schedules/:id', can('reports:create'), validateBody(reportScheduleInputSchema), async (req: Request, res: Response) => {
  const out = await schedules.updateSchedule(ctx(req).auth, idParam(req), req.body as ReportScheduleInput);
  await log(req, 'reports.schedule.update', { id: out.id, name: out.name });
  res.json(out);
});
r.patch('/reports/schedules/:id', can('reports:create'), validateBody(reportScheduleActiveSchema), async (req: Request, res: Response) => {
  const out = await schedules.setScheduleActive(ctx(req).auth, idParam(req), (req.body as { active: boolean }).active);
  await log(req, out.active ? 'reports.schedule.resume' : 'reports.schedule.pause', { id: out.id });
  res.json(out);
});
r.delete('/reports/schedules/:id', can('reports:create'), async (req: Request, res: Response) => {
  const id = idParam(req);
  const out = await schedules.deleteSchedule(ctx(req).auth, id);
  await log(req, 'reports.schedule.delete', { id, ...out });
  res.status(204).end();
});
r.post('/reports/schedules/:id/run', can('reports:create'), async (req: Request, res: Response) => {
  const id = idParam(req);
  const run = await schedules.runScheduleNow(ctx(req).auth, id);
  await log(req, 'reports.schedule.run', { id, runId: run.id, status: run.status });
  res.status(201).json(run);
});
r.get('/reports/schedules/:id/runs', can('reports:view'), async (req: Request, res: Response) => void res.json(await schedules.listRuns(ctx(req).auth, idParam(req))));
r.get('/reports/schedules/:id/runs/:runId/file', can('reports:export'), async (req: Request, res: Response) => {
  const f = await schedules.runFile(ctx(req).auth, idParam(req), runParam(req));
  sendFile(res, f.content, f.mime, f.fileName);
});
