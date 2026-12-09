import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Prisma } from '../generated/prisma/client.js';
import { isPermission, type ChangePasswordInput, type LoginInput, type ModuleKey, type Permission, type ResetPasswordInput, type SessionDTO } from '@fieldops/shared';
import { prisma } from '../db.js';
import { env } from '../config/env.js';
import { getDummyHash, hashPassword, randomToken, sha256, verifyPassword } from '../utils/crypto.js';
import { AppError, badRequest, notConfigured, unauthorized } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { audit, type ClientInfo } from './audit.js';
import { logoUrlFor } from './settings/account.service.js';

export type { ClientInfo };

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
const RESET_TOKEN_TTL_MIN = 60;

export interface AccessTokenPayload {
  sub: string;
  cid: string;
  /** Issued-at in seconds (standard JWT claim). */
  iat: number;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

/** Company without the logo bytes: this runs on every request. */
const userWithRelations = { role: true, company: { omit: { logo: true } } } satisfies Prisma.UserInclude;
type UserWithRelations = Prisma.UserGetPayload<{ include: typeof userWithRelations }>;

export function toSessionDTO(u: UserWithRelations): SessionDTO {
  return {
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      roleKey: u.role.key ?? u.role.id,
      roleLabel: u.role.name,
      permissions: u.role.permissions.filter(isPermission) as Permission[],
      scope: u.role.scope === 'all' ? 'all' : 'own',
    },
    company: {
      id: u.company.id,
      name: u.company.name,
      plan: u.company.plan,
      enabledModules: u.company.enabledModules as ModuleKey[],
      timezone: u.company.timezone,
      currency: u.company.currency,
      displayInCompanyTz: u.company.displayInCompanyTz,
      logoUrl: logoUrlFor(u.company),
    },
  };
}

function signAccessToken(userId: string, companyId: string) {
  return jwt.sign({ cid: companyId }, env.JWT_ACCESS_SECRET, {
    subject: userId,
    expiresIn: env.ACCESS_TOKEN_TTL_MIN * 60,
    algorithm: 'HS256',
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const p = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (typeof p.sub !== 'string' || typeof p.cid !== 'string' || typeof p.iat !== 'number') throw new Error('bad claims');
    return { sub: p.sub, cid: p.cid, iat: p.iat };
  } catch {
    throw unauthorized('Your session has expired. Please sign in again.');
  }
}

function prepareTokens(userId: string, companyId: string, familyId: string, client: ClientInfo) {
  const id = randomUUID();
  const refreshToken = randomToken();
  const refreshExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  const row: Prisma.RefreshTokenUncheckedCreateInput = {
    id,
    userId,
    familyId,
    tokenHash: sha256(refreshToken),
    expiresAt: refreshExpiresAt,
    ip: client.ip?.slice(0, 64),
    userAgent: client.userAgent?.slice(0, 255),
  };
  return { row, tokens: { id, accessToken: signAccessToken(userId, companyId), refreshToken, refreshExpiresAt } };
}

/** Interactive transactions get explicit limits so a busy pool fails clearly instead of at Prisma's 5s default. */
const TX_OPTS = { maxWait: 10_000, timeout: 15_000 };

const INVALID_CREDENTIALS = 'Incorrect email or password.';

export async function login(input: LoginInput, client: ClientInfo): Promise<{ session: SessionDTO; tokens: IssuedTokens }> {
  const user = await prisma.user.findUnique({ where: { emailNormalized: input.email.toLowerCase() }, include: userWithRelations });

  if (!user || user.deletedAt) {
    await verifyPassword(input.password, await getDummyHash());
    await audit('login.failed', { meta: { reason: 'unknown_email' } }, client);
    throw unauthorized(INVALID_CREDENTIALS);
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await audit('login.locked', { userId: user.id, companyId: user.companyId }, client);
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new AppError(423, 'ACCOUNT_LOCKED', `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`);
  }

  const ok = await verifyPassword(input.password, user.passwordHash);
  if (!ok) {
    const failed = user.failedLoginCount + 1;
    const lock = failed >= MAX_FAILED_LOGINS;
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null },
    });
    await audit(lock ? 'login.lockout' : 'login.failed', { userId: user.id, companyId: user.companyId, meta: { reason: 'bad_password' } }, client);
    throw unauthorized(INVALID_CREDENTIALS);
  }

  if (!user.active) {
    await audit('login.inactive', { userId: user.id, companyId: user.companyId }, client);
    throw new AppError(403, 'ACCOUNT_INACTIVE', 'Your account is inactive. Contact your administrator.');
  }

  const { row, tokens } = prepareTokens(user.id, user.companyId, randomUUID(), client);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } }),
    prisma.refreshToken.create({ data: row }),
  ]);
  await audit('login.success', { userId: user.id, companyId: user.companyId }, client);
  return { session: toSessionDTO(user), tokens };
}

/**
 * Starts a session for a user whose identity an external provider has already verified (single sign-on).
 * The user must belong to `companyId` (the workspace whose provider authenticated them) and be active.
 * Returns a reason instead of throwing so the SSO callback can redirect with a friendly message.
 */
export async function startVerifiedSession(
  email: string,
  companyId: string,
  client: ClientInfo,
): Promise<{ ok: true; session: SessionDTO; tokens: IssuedTokens } | { ok: false; reason: 'no_account' | 'inactive' }> {
  const user = await prisma.user.findUnique({ where: { emailNormalized: email.toLowerCase() }, include: userWithRelations });
  // A user of another workspace is treated exactly like an unknown email: no cross-tenant sign-in.
  if (!user || user.deletedAt || user.companyId !== companyId) {
    await audit('login.sso_failed', { companyId, meta: { reason: 'no_account' } }, client);
    return { ok: false, reason: 'no_account' };
  }
  if (!user.active || (user.lockedUntil && user.lockedUntil > new Date())) {
    await audit('login.sso_failed', { userId: user.id, companyId, meta: { reason: 'inactive' } }, client);
    return { ok: false, reason: 'inactive' };
  }
  const { row, tokens } = prepareTokens(user.id, user.companyId, randomUUID(), client);
  await prisma.$transaction([prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }), prisma.refreshToken.create({ data: row })]);
  await audit('login.success', { userId: user.id, companyId: user.companyId, meta: { method: 'sso' } }, client);
  return { ok: true, session: toSessionDTO(user), tokens };
}

/**
 * Rotates a refresh token. Presenting a token that was already rotated is treated as theft:
 * the whole token family is revoked and the user must sign in again.
 */
export async function refresh(presented: string | undefined, client: ClientInfo): Promise<{ session: SessionDTO; tokens: IssuedTokens }> {
  if (!presented) throw unauthorized();
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(presented) }, include: { user: { include: userWithRelations } } });
  if (!row) throw unauthorized('Your session has expired. Please sign in again.');

  if (row.revokedAt) {
    await prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit('session.reuse_detected', { userId: row.userId, companyId: row.user.companyId }, client);
    throw unauthorized('Your session was ended for security reasons. Please sign in again.');
  }
  if (row.expiresAt <= new Date()) throw unauthorized('Your session has expired. Please sign in again.');
  const user = row.user;
  if (!user.active || user.deletedAt) throw unauthorized('Your account is no longer active.');

  const next = prepareTokens(user.id, user.companyId, row.familyId, client);
  const tokens = await prisma.$transaction(async (tx) => {
    // Conditional update guards against two concurrent refreshes both succeeding.
    const res = await tx.refreshToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date(), replacedBy: next.tokens.id } });
    if (res.count !== 1) throw unauthorized('Your session has expired. Please sign in again.');
    await tx.refreshToken.create({ data: next.row });
    return next.tokens;
  }, TX_OPTS);
  return { session: toSessionDTO(user), tokens };
}

export async function logout(presented: string | undefined, client: ClientInfo, userId?: string) {
  if (presented) {
    const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(presented) } });
    if (row) await prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
  if (userId) await audit('logout', { userId }, client);
}

export async function loadSessionUser(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, include: userWithRelations });
}

export async function changePassword(userId: string, input: ChangePasswordInput, client: ClientInfo, keepFamilyOf?: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw unauthorized();
  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) throw badRequest('Current password is incorrect.', { currentPassword: 'Current password is incorrect.' });

  const keep = keepFamilyOf ? await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(keepFamilyOf) } }) : null;
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(input.newPassword), passwordChangedAt: new Date() } }),
    // Sign out every other device; the current session keeps working.
    prisma.refreshToken.updateMany({ where: { userId, revokedAt: null, ...(keep ? { familyId: { not: keep.familyId } } : {}) }, data: { revokedAt: new Date() } }),
  ]);
  await audit('password.changed', { userId, companyId: user.companyId }, client);
  // Access tokens issued before the change are rejected by requireAuth; issue a fresh one for this device.
  return signAccessToken(user.id, user.companyId);
}

/** Always resolves the same way for unknown emails so the response can't be used to discover accounts. */
export async function requestPasswordReset(email: string, client: ClientInfo) {
  if (env.MAIL_TRANSPORT !== 'log') throw notConfigured('Password reset by email is not configured for this workspace. Ask your administrator to reset your password.');
  const user = await prisma.user.findUnique({ where: { emailNormalized: email.toLowerCase() } });
  if (!user || !user.active || user.deletedAt) return;

  const token = randomToken();
  await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MIN * 60_000) } });
  await audit('password.reset_requested', { userId: user.id, companyId: user.companyId }, client);
  // Development transport: the link goes to the server log instead of an inbox.
  logger.info({ to: user.email, resetUrl: `${env.APP_URL}/reset-password?token=${token}` }, 'password reset link (MAIL_TRANSPORT=log)');
}

export async function resetPassword(input: ResetPasswordInput, client: ClientInfo) {
  const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(input.token) }, include: { user: true } });
  if (!row || row.usedAt || row.expiresAt <= new Date()) throw badRequest('This reset link is invalid or has expired. Request a new one.');
  await prisma.$transaction([
    prisma.passwordResetToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: row.userId }, data: { passwordHash: await hashPassword(input.newPassword), passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null } }),
    prisma.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await audit('password.reset', { userId: row.userId, companyId: row.user.companyId }, client);
}
