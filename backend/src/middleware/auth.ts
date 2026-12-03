import type { NextFunction, Request, Response } from 'express';
import { hasPermission, type Permission, type SessionDTO } from '@fieldops/shared';
import { loadSessionUser, toSessionDTO, verifyAccessToken } from '../services/auth.service.js';
import { forbidden, unauthorized } from '../utils/errors.js';
import { ACCESS_COOKIE } from '../utils/cookies.js';

export interface AuthContext {
  userId: string;
  companyId: string;
  session: SessionDTO;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

function readToken(req: Request): string | undefined {
  const cookie = req.cookies?.[ACCESS_COOKIE] as string | undefined;
  if (cookie) return cookie;
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : undefined;
}

/**
 * Verifies the access token and loads the user, role and company on every request,
 * so deactivation, role edits and password changes take effect immediately.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = readToken(req);
  if (!token) throw unauthorized();
  const payload = verifyAccessToken(token);
  const user = await loadSessionUser(payload.sub);
  if (!user || user.deletedAt || !user.active || user.companyId !== payload.cid) throw unauthorized('Your session is no longer valid. Please sign in again.');
  if (Math.floor(user.passwordChangedAt.getTime() / 1000) > payload.iat) throw unauthorized('Your password was changed. Please sign in again.');
  req.auth = { userId: user.id, companyId: user.companyId, session: toSessionDTO(user) };
  next();
}

/** Route guard using the shared permission keys. Use after requireAuth. */
export const requirePermission =
  (permission: Permission) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) throw unauthorized();
    const { permissions } = req.auth.session.user;
    const module = permission.split(':')[0]!;
    if (!hasPermission(permissions, permission) || !req.auth.session.company.enabledModules.includes(module as never)) throw forbidden();
    next();
  };
