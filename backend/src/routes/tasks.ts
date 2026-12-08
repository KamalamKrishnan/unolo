import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  taskCompleteSchema,
  taskDeleteSchema,
  taskInputSchema,
  taskOverviewQuerySchema,
  taskQuerySchema,
  taskReassignSchema,
  taskRescheduleSchema,
  taskSimulateSchema,
  taskStartSchema,
  type Permission,
} from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { notFound, unauthorized } from '../utils/errors.js';
import { env } from '../config/env.js';
import { audit } from '../services/audit.js';
import * as svc from '../services/tasks/tasks.service.js';
import { taskOverview } from '../services/tasks/overview.service.js';
import { employeeOptions } from '../services/attendance/shifts.service.js';

/**
 * Tasks API. Data is limited to the caller's scope (see taskScope).
 * view: read · create: new tasks, and start/complete own tasks from the app · edit: change, reschedule,
 * reassign · delete · export: CSV.
 */
export const tasks = Router();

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

/* ---------- Reads ---------- */
tasks.get('/tasks/config', can('tasks:view'), (_req: Request, res: Response) => void res.json({ deviceSimulator: env.ENABLE_DEVICE_SIMULATOR }));
tasks.get('/tasks/overview', can('tasks:view'), validateQuery(taskOverviewQuerySchema), async (req: Request, res: Response) => {
  res.json(await taskOverview(ctx(req).auth, q(res, taskOverviewQuerySchema)));
});
tasks.get('/tasks/options', can('tasks:view'), async (req: Request, res: Response) => {
  res.json(await svc.formOptions(ctx(req).auth));
});
const searchQuery = z.object({ search: z.string().trim().max(100).optional().default('') });
tasks.get('/tasks/employees', can('tasks:view'), validateQuery(searchQuery), async (req: Request, res: Response) => {
  res.json(await employeeOptions(ctx(req).auth, q(res, searchQuery).search));
});
tasks.get('/tasks/clients', can('tasks:view'), validateQuery(searchQuery), async (req: Request, res: Response) => {
  res.json(await svc.clientPicks(ctx(req).auth, q(res, searchQuery).search));
});
tasks.get('/tasks', can('tasks:view'), validateQuery(taskQuerySchema), async (req: Request, res: Response) => {
  res.json(await svc.listTasks(ctx(req).auth, q(res, taskQuerySchema)));
});
tasks.get('/tasks.csv', can('tasks:export'), validateQuery(taskQuerySchema), async (req: Request, res: Response) => {
  const query = q(res, taskQuerySchema);
  const { csv, count } = await svc.tasksCsv(ctx(req).auth, query);
  await log(req, 'tasks.export', { from: query.from, to: query.to, count });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="tasks-${query.from}-to-${query.to}.csv"`);
  res.send(csv);
});

/* ---------- Bulk (before /tasks/:id) ---------- */
tasks.post('/tasks/bulk/reschedule', can('tasks:edit'), validateBody(taskRescheduleSchema), async (req: Request, res: Response) => {
  const input = body(req, taskRescheduleSchema);
  const r = await svc.rescheduleTasks(ctx(req).auth, input);
  await log(req, 'tasks.reschedule', { ids: input.ids, date: input.date, startTime: input.startTime, endTime: input.endTime, ...r });
  res.json(r);
});
tasks.post('/tasks/bulk/reassign', can('tasks:edit'), validateBody(taskReassignSchema), async (req: Request, res: Response) => {
  const input = body(req, taskReassignSchema);
  const r = await svc.reassignTasks(ctx(req).auth, input);
  await log(req, 'tasks.reassign', { ids: input.ids, assigneeType: input.assigneeType, employeeId: input.employeeId, teamId: input.teamId, ...r });
  res.json(r);
});
tasks.post('/tasks/bulk/delete', can('tasks:delete'), validateBody(taskDeleteSchema), async (req: Request, res: Response) => {
  const input = body(req, taskDeleteSchema);
  const r = await svc.deleteTasks(ctx(req).auth, input.ids);
  await log(req, 'tasks.delete', { ids: input.ids, ...r });
  res.json(r);
});

/* ---------- One task ---------- */
tasks.post('/tasks', can('tasks:create'), validateBody(taskInputSchema), async (req: Request, res: Response) => {
  const t = await svc.createTask(ctx(req).auth, body(req, taskInputSchema));
  await log(req, 'task.create', { id: t.id, employeeId: t.employee?.id, teamId: t.team?.id, templateId: t.template?.id, date: t.date });
  res.status(201).json(t);
});
tasks.get('/tasks/:id', can('tasks:view'), async (req: Request, res: Response) => {
  res.json(await svc.getTask(ctx(req).auth, idParam(req)));
});
tasks.put('/tasks/:id', can('tasks:edit'), validateBody(taskInputSchema), async (req: Request, res: Response) => {
  const t = await svc.updateTask(ctx(req).auth, idParam(req), body(req, taskInputSchema));
  await log(req, 'task.update', { id: t.id, employeeId: t.employee?.id, teamId: t.team?.id, date: t.date });
  res.json(t);
});
tasks.post('/tasks/:id/simulate', can('tasks:create'), validateBody(taskSimulateSchema), async (req: Request, res: Response) => {
  if (!env.ENABLE_DEVICE_SIMULATOR) throw notFound();
  const input = body(req, taskSimulateSchema);
  const t = await svc.simulateTask(ctx(req).auth, idParam(req), input);
  await log(req, `task.simulate.${input.action}`, { id: t.id });
  res.json(t);
});

/* ---------- Field app (the mobile app acts for the signed-in employee) ---------- */
const dayQuery = z.object({ date: z.iso.date('Use a valid date') });
tasks.get('/tracking/tasks', can('tasks:create'), validateQuery(dayQuery), async (req: Request, res: Response) => {
  res.json(await svc.myTasks(ctx(req).auth, q(res, dayQuery).date));
});
tasks.post('/tracking/tasks/:id/start', can('tasks:create'), validateBody(taskStartSchema), async (req: Request, res: Response) => {
  res.json(await svc.startOwnTask(ctx(req).auth, idParam(req), body(req, taskStartSchema)));
});
tasks.post('/tracking/tasks/:id/complete', can('tasks:create'), validateBody(taskCompleteSchema), async (req: Request, res: Response) => {
  res.json(await svc.completeOwnTask(ctx(req).auth, idParam(req), body(req, taskCompleteSchema)));
});
