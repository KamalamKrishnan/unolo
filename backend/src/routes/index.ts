import { Router, type Request, type Response } from 'express';
import { changePasswordSchema, forgotPasswordSchema, loginSchema, resetPasswordSchema } from '@fieldops/shared';
import * as authCtrl from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { loginLimiter, sensitiveLimiter, validateBody } from '../middleware/common.js';
import { prisma } from '../db.js';
import { organization } from './organization.js';
import { settings } from './settings.js';
import { attendance } from './attendance.js';
import { leaves } from './leaves.js';
import { dashboard } from './dashboard.js';
import { tasks } from './tasks.js';
import { journeys } from './journeys.js';
import { clients } from './clients.js';
import { ordersRouter } from './orders.js';
import { expensesRouter } from './expenses.js';
import { reportsRouter } from './reports.js';
import { notificationsRouter } from './notifications.js';
import { targetsRouter } from './targets.js';
import { fieldSettingsRouter } from './fieldSettings.js';
import { filesRouter } from './files.js';
import { importsRouter } from './imports.js';
import { announcementsRouter } from './announcements.js';
import { ssoRouter } from './sso.js';

export const api = Router();

/* ---------- Health ---------- */
api.get('/health', async (_req: Request, res: Response) => {
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', db: 'ok', dbLatencyMs: Date.now() - started, uptimeSec: Math.round(process.uptime()) });
  } catch {
    res.status(503).json({ status: 'degraded', db: 'unreachable' });
  }
});

/* ---------- Auth ---------- */
const auth = Router();
auth.post('/login', loginLimiter, validateBody(loginSchema), authCtrl.login);
auth.post('/refresh', authCtrl.refresh);
auth.post('/logout', authCtrl.logout);
auth.get('/me', requireAuth, authCtrl.me);
auth.post('/change-password', sensitiveLimiter, requireAuth, validateBody(changePasswordSchema), authCtrl.changePassword);
auth.post('/forgot-password', sensitiveLimiter, validateBody(forgotPasswordSchema), authCtrl.forgotPassword);
auth.post('/reset-password', sensitiveLimiter, validateBody(resetPasswordSchema), authCtrl.resetPassword);
api.use('/auth', auth);

/* ---------- Organization ---------- */
api.use(organization);

/* ---------- Settings ---------- */
api.use(settings);

/* ---------- Attendance ---------- */
api.use(attendance);

/* ---------- Leaves ---------- */
api.use(leaves);

/* ---------- Dashboard & tracking ---------- */
api.use(dashboard);

/* ---------- Tasks ---------- */
api.use(tasks);
api.use(journeys);
api.use(clients);
api.use(ordersRouter);
api.use(expensesRouter);
api.use(reportsRouter);
api.use(notificationsRouter);
api.use(targetsRouter);
api.use(fieldSettingsRouter);
api.use(filesRouter);
api.use(importsRouter);
api.use(announcementsRouter);
api.use(ssoRouter);
