import { Router, type Request, type Response } from 'express';
import { ssoConfigInputSchema, ssoStartQuerySchema, type SsoConfigInputParsed } from '@fieldops/shared';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { loginLimiter, parsedQuery, validateBody, validateQuery } from '../middleware/common.js';
import { unauthorized } from '../utils/errors.js';
import * as sso from '../services/auth/sso.service.js';

/**
 * Single sign-on (OpenID Connect). Public: GET /auth/sso/status, /auth/sso/start, /auth/sso/callback
 * (rate-limited like login). Admin: GET /settings/sso (settings:view), PUT /settings/sso (settings:edit).
 */
export const ssoRouter = Router();

ssoRouter.get('/auth/sso/status', async (_req: Request, res: Response) => void res.json(await sso.ssoStatus()));
ssoRouter.get('/auth/sso/start', loginLimiter, validateQuery(ssoStartQuerySchema), async (req: Request, res: Response) => {
  await sso.startSso(req, res, parsedQuery<{ email: string; redirect?: string }>(res));
});
ssoRouter.get('/auth/sso/callback', loginLimiter, async (req: Request, res: Response) => {
  await sso.ssoCallback(req, res);
});

ssoRouter.get('/settings/sso', requireAuth, requirePermission('settings:view'), async (req: Request, res: Response) => {
  if (!req.auth) throw unauthorized();
  res.json(await sso.getSsoConfig(req.auth));
});
ssoRouter.put('/settings/sso', requireAuth, requirePermission('settings:edit'), validateBody(ssoConfigInputSchema), async (req: Request, res: Response) => {
  if (!req.auth) throw unauthorized();
  res.json(await sso.saveSsoConfig(req.auth, req.body as SsoConfigInputParsed, { ip: req.ip, userAgent: req.get('user-agent') ?? undefined }));
});
