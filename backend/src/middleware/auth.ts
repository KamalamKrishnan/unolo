import type { NextFunction, Request, Response } from 'express';
import { hasPermission, type SessionDTO } from '@fieldops/shared';
import { loadSessionUser, toSessionDTO, verifyAccessToken } from '../services/auth.service.js';
import { isApiKeyToken, resolveApiKey } from '../services/settings/simple.service.js';
import { logoUrlFor } from '../services/settings/account.service.js';
import type { ModuleKey, Permission } from '@fieldops/shared';
import { forbidden, unauthorized } from '../utils/errors.js';
import { ACCESS_COOKIE } from '../utils/cookies.js';

export interface AuthContext {
  userId: string;
  companyId: string;
  session: SessionDTO;
  /** Set when the request used an API access token instead of a signed-in user. */
  apiKeyId?: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

/** An explicit Authorization header wins over the session cookie, so API keys behave the same from any client. */
function readToken(req: Request): string | undefined {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  return req.cookies?.[ACCESS_COOKIE] as string | undefined;
}

/**
 * Verifies the access token and loads the user, role and company on every request,
 * so deactivation, role edits and password changes take effect immediately.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = readToken(req);
  if (!token) throw unauthorized();

  // Integration access: read-only (view + export) for the key's modules.
  if (isApiKeyToken(token)) {
    const key = await resolveApiKey(token);
    if (!key) throw unauthorized('This API key is invalid or has been revoked.');
    const modules = (key.modules as ModuleKey[]).filter((m) => key.company.enabledModules.includes(m));
    const permissions = modules.flatMap((m) => [`${m}:view`, `${m}:export`] as Permission[]);
    req.auth = {
      userId: key.createdById ?? key.id,
      companyId: key.companyId,
      apiKeyId: key.id,
      session: {
        user: { id: key.id, name: `API key: ${key.name}`, email: '', roleKey: 'API_KEY', roleLabel: 'API key', permissions, scope: 'all' },
        company: {
          id: key.company.id,
          name: key.company.name,
          plan: key.company.plan,
          enabledModules: key.company.enabledModules as ModuleKey[],
          timezone: key.company.timezone,
          currency: key.company.currency,
          displayInCompanyTz: key.company.displayInCompanyTz,
          logoUrl: logoUrlFor(key.company),
        },
      },
    };
    return next();
  }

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
