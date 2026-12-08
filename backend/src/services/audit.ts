import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../db.js';
import { logger } from '../utils/logger.js';

export interface ClientInfo {
  ip?: string;
  userAgent?: string;
}

/** Records a security- or admin-relevant event. Never throws: auditing must not break the action. */
export async function audit(action: string, data: { userId?: string; companyId?: string; meta?: Prisma.InputJsonValue }, client: ClientInfo = {}) {
  try {
    await prisma.auditLog.create({
      data: { action, userId: data.userId, companyId: data.companyId, meta: data.meta, ip: client.ip?.slice(0, 64), userAgent: client.userAgent?.slice(0, 255) },
    });
  } catch (e) {
    logger.error({ err: e, action }, 'audit log write failed');
  }
}
