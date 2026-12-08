import { Router, type Request, type Response } from 'express';
import {
  notificationPreferencesSchema,
  notificationQuerySchema,
  notificationReadAllSchema,
  notificationReadSchema,
  type NotificationCategory,
  type NotificationQuery,
} from '@fieldops/shared';
import { requireAuth } from '../middleware/auth.js';
import { idParam, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { unauthorized } from '../utils/errors.js';
import * as inbox from '../services/notifications/notifications.service.js';

/**
 * The signed-in user's own notifications (the bell). Needs only a session: every call reads or changes the
 * caller's rows and nobody else's, filtered to the categories whose module they can view. API keys are refused.
 */
export const notificationsRouter = Router();
const r = notificationsRouter;

function auth(req: Request) {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

r.get('/notifications', requireAuth, validateQuery(notificationQuerySchema), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.json(await inbox.listNotifications(auth(req), parsedQuery<NotificationQuery>(res)));
});
r.get('/notifications/unread-count', requireAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.json(await inbox.unreadCounts(auth(req)));
});
r.post('/notifications/read-all', requireAuth, validateBody(notificationReadAllSchema), async (req: Request, res: Response) => {
  res.json(await inbox.readAll(auth(req), (req.body as { category?: NotificationCategory }).category));
});
r.get('/notifications/preferences', requireAuth, async (req: Request, res: Response) => void res.json(await inbox.getPreferences(auth(req))));
r.put('/notifications/preferences', requireAuth, validateBody(notificationPreferencesSchema), async (req: Request, res: Response) => {
  res.json(await inbox.setPreferences(auth(req), (req.body as { muted: NotificationCategory[] }).muted));
});
r.post('/notifications/:id/read', requireAuth, validateBody(notificationReadSchema), async (req: Request, res: Response) => {
  res.json(await inbox.setRead(auth(req), idParam(req), (req.body as { read: boolean }).read));
});
