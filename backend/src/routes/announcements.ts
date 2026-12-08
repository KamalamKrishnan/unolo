import { Router, type Request, type Response } from 'express';
import { announcementInputSchema, type AnnouncementInputParsed } from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { idParam, validateBody } from '../middleware/common.js';
import { unauthorized } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import * as svc from '../services/settings/announcements.service.js';

/** Settings → Announcements (settings:view / settings:edit) and the live announcements for any signed-in user. */
export const announcementsRouter = Router();

function ctx(req: Request) {
  if (!req.auth) throw unauthorized();
  return { auth: req.auth, client: { ip: req.ip, userAgent: req.get('user-agent') ?? undefined } };
}
const log = (req: Request, action: string, meta: Record<string, unknown>) => {
  const { auth, client } = ctx(req);
  return audit(action, { userId: auth.userId, companyId: auth.companyId, meta: meta as never }, client);
};
const view = [requireAuth, requirePermission('settings:view')];
const edit = [requireAuth, requirePermission('settings:edit')];

announcementsRouter.get('/announcements/live', requireAuth, async (req: Request, res: Response) => void res.json(await svc.liveAnnouncements(ctx(req).auth)));
announcementsRouter.post('/announcements/:id/dismiss', requireAuth, async (req: Request, res: Response) => {
  await svc.dismissAnnouncement(ctx(req).auth, idParam(req));
  res.status(204).end();
});
announcementsRouter.get('/settings/announcements', view, async (req: Request, res: Response) => void res.json(await svc.listAnnouncements(ctx(req).auth)));
announcementsRouter.post('/settings/announcements', edit, validateBody(announcementInputSchema), async (req: Request, res: Response) => {
  const input = req.body as AnnouncementInputParsed;
  const id = await svc.createAnnouncement(ctx(req).auth, input);
  await log(req, 'announcement.create', { id, title: input.title });
  res.status(201).json({ id });
});
announcementsRouter.put('/settings/announcements/:id', edit, validateBody(announcementInputSchema), async (req: Request, res: Response) => {
  const input = req.body as AnnouncementInputParsed;
  await svc.updateAnnouncement(ctx(req).auth, idParam(req), input);
  await log(req, 'announcement.update', { id: idParam(req), title: input.title, active: input.active });
  res.status(204).end();
});
announcementsRouter.delete('/settings/announcements/:id', edit, async (req: Request, res: Response) => {
  const row = await svc.deleteAnnouncement(ctx(req).auth, idParam(req));
  await log(req, 'announcement.delete', row);
  res.status(204).end();
});
