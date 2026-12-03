import { prisma } from '../db.js';
import { env } from '../config/env.js';
import { hashPassword, randomToken, sha256 } from '../utils/crypto.js';
import { logger } from '../utils/logger.js';

export const INVITE_TTL_DAYS = 7;

/** A password nobody knows: new accounts can only be entered through their invite link. */
export const unusablePasswordHash = () => hashPassword(randomToken());

/**
 * Creates a one-time "set your password" link for a new login. Older unused invites are voided.
 * The link is returned to the admin who created the account (shown once) and, in development,
 * also written to the log. Email delivery is added when a mail provider is configured.
 */
export async function createInvite(user: { id: string; email: string }): Promise<string> {
  const token = randomToken();
  await prisma.$transaction([
    prisma.passwordResetToken.updateMany({ where: { userId: user.id, purpose: 'invite', usedAt: null }, data: { usedAt: new Date() } }),
    prisma.passwordResetToken.create({
      data: { userId: user.id, purpose: 'invite', tokenHash: sha256(token), expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000) },
    }),
  ]);
  const url = `${env.APP_URL}/reset-password?token=${token}&invite=1`;
  if (env.MAIL_TRANSPORT === 'log') logger.info({ to: user.email, inviteUrl: url }, 'invite link (MAIL_TRANSPORT=log)');
  return url;
}
