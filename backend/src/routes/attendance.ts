import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  devicePunchSchema,
  listQuery,
  markAttendanceSchema,
  musterQuerySchema,
  overviewQuerySchema,
  punchQuerySchema,
  regularisationDecisionSchema,
  regularisationInputSchema,
  regularisationQuerySchema,
  rosterQuerySchema,
  rosterSetSchema,
  shiftInputSchema,
  weeklyPatternSchema,
  type Permission,
} from '@fieldops/shared';
import { env } from '../config/env.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { notFound, unauthorized } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import * as shifts from '../services/attendance/shifts.service.js';
import * as muster from '../services/attendance/muster.service.js';
import * as reg from '../services/attendance/regularisation.service.js';
import { overview } from '../services/attendance/overview.service.js';

/**
 * Attendance API. Data is always limited to the employees the caller may see (see engine.employeeScope).
 * view: read · create: raise regularisations / device punches · edit: shifts, roster, marking · delete: shifts
 * approve: decide regularisations · export: muster CSV.
 */
export const attendance = Router();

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

/* ---------- Config ---------- */
attendance.get('/attendance/config', can('attendance:view'), (_req: Request, res: Response) => void res.json({ deviceSimulator: env.ENABLE_DEVICE_SIMULATOR }));

/* ---------- Employee picker ---------- */
const searchQuery = z.object({ search: z.string().trim().max(100).optional().default('') });
attendance.get('/attendance/employees', can('attendance:view'), validateQuery(searchQuery), async (req: Request, res: Response) => {
  res.json(await shifts.employeeOptions(ctx(req).auth, q(res, searchQuery).search));
});

/* ---------- Overview ---------- */
attendance.get('/attendance/overview', can('attendance:view'), validateQuery(overviewQuerySchema), async (req: Request, res: Response) => {
  res.json(await overview(ctx(req).auth, q(res, overviewQuerySchema)));
});

/* ---------- Shifts ---------- */
attendance.get('/attendance/shifts', can('attendance:view'), async (req: Request, res: Response) => void res.json(await shifts.listShifts(ctx(req).auth.companyId)));
attendance.post('/attendance/shifts', can('attendance:edit'), validateBody(shiftInputSchema), async (req: Request, res: Response) => {
  const s = await shifts.saveShift(ctx(req).auth.companyId, body(req, shiftInputSchema));
  await log(req, 'shift.create', { id: s.id, name: s.name });
  res.status(201).json(s);
});
attendance.put('/attendance/shifts/:id', can('attendance:edit'), validateBody(shiftInputSchema), async (req: Request, res: Response) => {
  const s = await shifts.saveShift(ctx(req).auth.companyId, body(req, shiftInputSchema), idParam(req));
  await log(req, 'shift.update', { id: s.id, name: s.name });
  res.json(s);
});
attendance.delete('/attendance/shifts/:id', can('attendance:delete'), async (req: Request, res: Response) => {
  const id = idParam(req);
  await shifts.deleteShift(ctx(req).auth.companyId, id);
  await log(req, 'shift.delete', { id });
  res.status(204).end();
});

attendance.get('/attendance/weekly-shifts', can('attendance:view'), validateQuery(listQuery), async (req: Request, res: Response) => {
  res.json(await shifts.listWeekly(ctx(req).auth, q(res, listQuery)));
});
attendance.put('/attendance/weekly-shifts', can('attendance:edit'), validateBody(weeklyPatternSchema), async (req: Request, res: Response) => {
  const input = body(req, weeklyPatternSchema);
  const r = await shifts.setWeeklyPattern(ctx(req).auth, input);
  await log(req, 'shift.weekly.set', { employees: input.employeeIds.length, pattern: input.pattern });
  res.json(r);
});

/* ---------- Roster ---------- */
attendance.get('/attendance/roster', can('attendance:view'), validateQuery(rosterQuerySchema), async (req: Request, res: Response) => {
  res.json(await shifts.rosterGrid(ctx(req).auth, q(res, rosterQuerySchema)));
});
attendance.put('/attendance/roster', can('attendance:edit'), validateBody(rosterSetSchema), async (req: Request, res: Response) => {
  const input = body(req, rosterSetSchema);
  const r = await shifts.setRoster(ctx(req).auth, input);
  await log(req, 'roster.set', { entries: input.entries.length });
  res.json(r);
});

/* ---------- Muster ---------- */
attendance.get('/attendance/muster', can('attendance:view'), validateQuery(musterQuerySchema), async (req: Request, res: Response) => {
  res.json(await muster.musterGrid(ctx(req).auth, q(res, musterQuerySchema)));
});
attendance.get('/attendance/muster/export.csv', can('attendance:export'), validateQuery(musterQuerySchema), async (req: Request, res: Response) => {
  const query = q(res, musterQuerySchema);
  const csv = await muster.musterCsv(ctx(req).auth, query);
  await log(req, 'attendance.muster.export', { from: query.from, to: query.to });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="attendance-${query.from}-to-${query.to}.csv"`);
  res.send(csv);
});
attendance.post('/attendance/muster/mark', can('attendance:edit'), validateBody(markAttendanceSchema), async (req: Request, res: Response) => {
  const input = body(req, markAttendanceSchema);
  const r = await muster.markAttendance(ctx(req).auth, input);
  await log(req, 'attendance.mark', { status: input.status, entries: input.entries.length });
  res.json(r);
});

/* ---------- Punches ---------- */
attendance.get('/attendance/punches', can('attendance:view'), validateQuery(punchQuerySchema), async (req: Request, res: Response) => {
  res.json(await muster.listPunches(ctx(req).auth, q(res, punchQuerySchema)));
});
attendance.post('/attendance/device/punch', can('attendance:create'), validateBody(devicePunchSchema), async (req: Request, res: Response) => {
  if (!env.ENABLE_DEVICE_SIMULATOR) throw notFound();
  res.status(201).json(await muster.simulatePunch(ctx(req).auth, body(req, devicePunchSchema)));
});

/* ---------- Regularisation ---------- */
attendance.get('/attendance/regularisations', can('attendance:view'), validateQuery(regularisationQuerySchema), async (req: Request, res: Response) => {
  res.json(await reg.listRequests(ctx(req).auth, q(res, regularisationQuerySchema)));
});
attendance.post('/attendance/regularisations', can('attendance:create'), validateBody(regularisationInputSchema), async (req: Request, res: Response) => {
  const r = await reg.createRequest(ctx(req).auth, body(req, regularisationInputSchema));
  await log(req, 'regularisation.create', { id: r.id, employeeId: r.employee.id, date: r.date });
  res.status(201).json(r);
});
attendance.post('/attendance/regularisations/:id/decision', can('attendance:approve'), validateBody(regularisationDecisionSchema), async (req: Request, res: Response) => {
  const d = body(req, regularisationDecisionSchema);
  const r = await reg.decideRequest(ctx(req).auth, idParam(req), d);
  await log(req, `regularisation.${d.decision}`, { id: r.id });
  res.json(r);
});
attendance.post('/attendance/regularisations/:id/cancel', can('attendance:create'), async (req: Request, res: Response) => {
  const r = await reg.cancelRequest(ctx(req).auth, idParam(req));
  await log(req, 'regularisation.cancel', { id: r.id });
  res.json(r);
});
