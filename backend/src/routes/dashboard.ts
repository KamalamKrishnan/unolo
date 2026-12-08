import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  complianceNotifySchema,
  complianceQuerySchema,
  deviceReportSchema,
  liveQuerySchema,
  locationUploadSchema,
  siteAttendanceQuerySchema,
  timelineQuerySchema,
  workingHoursQuerySchema,
  type Permission,
} from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { unauthorized } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import * as live from '../services/dashboard/live.service.js';
import { timeline } from '../services/dashboard/timeline.service.js';
import { compliance, notify } from '../services/dashboard/compliance.service.js';
import * as tracking from '../services/dashboard/tracking.service.js';
import { employeeOptions } from '../services/attendance/shifts.service.js';
import { siteAttendance, siteAttendanceCsv } from '../services/dashboard/siteAttendance.service.js';
import { todayActivity } from '../services/dashboard/activity.service.js';

/**
 * Dashboard API (read side) and the tracking API the mobile app writes to.
 * dashboard:view: overview, live, timeline, compliance · dashboard:export: attendance status CSV
 * dashboard:edit: compliance reminders · attendance:create: upload own location and phone health.
 * Data is always limited to the employees the caller may see (attendance engine scope).
 */
export const dashboard = Router();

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

/* ---------- Read side ---------- */
dashboard.get('/dashboard/overview', can('dashboard:view'), validateQuery(liveQuerySchema), async (req: Request, res: Response) => {
  res.json(await live.overview(ctx(req).auth, q(res, liveQuerySchema)));
});
dashboard.get('/dashboard/live', can('dashboard:view'), validateQuery(liveQuerySchema), async (req: Request, res: Response) => {
  res.json(await live.live(ctx(req).auth, q(res, liveQuerySchema)));
});
dashboard.get('/dashboard/working-hours', can('dashboard:view'), validateQuery(workingHoursQuerySchema), async (req: Request, res: Response) => {
  res.json(await live.workingHours(ctx(req).auth, q(res, workingHoursQuerySchema)));
});
dashboard.get('/dashboard/attendance-status.csv', can('dashboard:export'), validateQuery(liveQuerySchema), async (req: Request, res: Response) => {
  const { today, csv } = await live.attendanceStatusCsv(ctx(req).auth, q(res, liveQuerySchema));
  await log(req, 'dashboard.attendance_status.export', {});
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="attendance-status-${today}.csv"`);
  res.send(csv);
});
dashboard.get('/dashboard/activity', can('dashboard:view'), async (req: Request, res: Response) => {
  res.json(await todayActivity(ctx(req).auth));
});
dashboard.get('/dashboard/site-attendance', can('dashboard:view'), validateQuery(siteAttendanceQuerySchema), async (req: Request, res: Response) => {
  res.json(await siteAttendance(ctx(req).auth, q(res, siteAttendanceQuerySchema)));
});
dashboard.get('/dashboard/site-attendance.csv', can('dashboard:export'), validateQuery(siteAttendanceQuerySchema), async (req: Request, res: Response) => {
  const query = q(res, siteAttendanceQuerySchema);
  const { csv, count } = await siteAttendanceCsv(ctx(req).auth, query);
  await log(req, 'dashboard.site_attendance.export', { date: query.date, count });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="site-attendance-${query.date}.csv"`);
  res.send(csv);
});
dashboard.get('/dashboard/timeline', can('dashboard:view'), validateQuery(timelineQuerySchema), async (req: Request, res: Response) => {
  res.json(await timeline(ctx(req).auth, q(res, timelineQuerySchema)));
});
const searchQuery = z.object({ search: z.string().trim().max(100).optional().default('') });
/** Employee picker for the timeline (same list as attendance, without needing attendance access). */
dashboard.get('/dashboard/employees', can('dashboard:view'), validateQuery(searchQuery), async (req: Request, res: Response) => {
  res.json(await employeeOptions(ctx(req).auth, q(res, searchQuery).search));
});

/* ---------- Compliance ---------- */
dashboard.get('/dashboard/compliance', can('dashboard:view'), validateQuery(complianceQuerySchema), async (req: Request, res: Response) => {
  res.json(await compliance(ctx(req).auth, q(res, complianceQuerySchema)));
});
dashboard.post('/dashboard/compliance/notify', can('dashboard:edit'), validateBody(complianceNotifySchema), async (req: Request, res: Response) => {
  const { auth } = ctx(req);
  const input = body(req, complianceNotifySchema);
  const result = await notify(auth, input, auth.apiKeyId ? null : auth.userId);
  await log(req, 'dashboard.compliance.notify', { kind: input.kind, sent: result.sent, skipped: result.skipped });
  res.json(result);
});

/* ---------- Tracking (mobile app) ---------- */
dashboard.post('/tracking/locations', can('attendance:create'), validateBody(locationUploadSchema), async (req: Request, res: Response) => {
  res.json(await tracking.uploadPings(ctx(req).auth, body(req, locationUploadSchema)));
});
dashboard.post('/tracking/device-status', can('attendance:create'), validateBody(deviceReportSchema), async (req: Request, res: Response) => {
  res.json(await tracking.reportDevice(ctx(req).auth, body(req, deviceReportSchema)));
});
dashboard.get('/tracking/notifications', requireAuth, async (req: Request, res: Response) => {
  res.json(await tracking.myNotifications(ctx(req).auth));
});
dashboard.post('/tracking/notifications/:id/read', requireAuth, async (req: Request, res: Response) => {
  res.json(await tracking.markNotificationRead(ctx(req).auth, idParam(req)));
});
