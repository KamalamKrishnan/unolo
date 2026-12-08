/**
 * Panel notifications (the bell). Events in the other modules call `deliver` after their change is saved;
 * each recipient gets one row. Delivery never breaks the action that caused it: failures are logged.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import {
  hasPermission,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_MODULE,
  NOTIFICATION_RETENTION_DAYS,
  type ModuleKey,
  type NotificationCategory,
  type NotificationCountsDTO,
  type NotificationDTO,
  type NotificationListDTO,
  type NotificationPreferencesDTO,
  type NotificationQuery,
  type Permission,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, forbidden, notFound } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';

/* ------------------------------------------------------------------ */
/* Delivery                                                            */
/* ------------------------------------------------------------------ */

export interface NotificationEvent {
  category: NotificationCategory;
  type: string;
  title: string;
  body: string;
  link: string;
  entityId?: string | null;
  /** The person who caused it: never notified about their own action. */
  actorId?: string | null;
  /** Identifies the event; one notification per recipient and key. */
  dedupeKey: string;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Creates the notification for each recipient who may receive it: an active user of the company, not the
 * actor, whose role can view the category's module (and the module is on), and who hasn't muted the category.
 * Returns the user ids notified.
 */
export async function deliver(companyId: string, recipients: (string | null | undefined)[], e: NotificationEvent): Promise<string[]> {
  try {
    const ids = [...new Set(recipients.filter((x): x is string => !!x && x !== e.actorId))];
    if (!ids.length) return [];
    const module = NOTIFICATION_CATEGORY_MODULE[e.category];
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { enabledModules: true } });
    if (!company?.enabledModules.includes(module)) return [];
    const users = await prisma.user.findMany({
      where: { id: { in: ids }, companyId, active: true, deletedAt: null, NOT: { notificationMutes: { has: e.category } } },
      select: { id: true, role: { select: { permissions: true } } },
    });
    const to = users.filter((u) => hasPermission(u.role.permissions as Permission[], `${module}:view`)).map((u) => u.id);
    if (!to.length) return [];
    await prisma.userNotification.createMany({
      data: to.map((userId) => ({
        companyId,
        userId,
        category: e.category,
        type: e.type,
        title: clip(e.title, 160),
        body: clip(e.body, 500),
        link: clip(e.link, 300),
        entityId: e.entityId ?? null,
        actorId: e.actorId ?? null,
        dedupeKey: clip(e.dedupeKey, 200),
      })),
      skipDuplicates: true,
    });
    return to;
  } catch (err) {
    logger.error({ err, type: e.type, dedupeKey: e.dedupeKey }, 'notification delivery failed');
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Who to notify                                                       */
/* ------------------------------------------------------------------ */

/** The employee a record is about. */
export interface Subject {
  id: string;
  userId: string | null;
  reportingManagerId: string | null;
}

const activeUser = (companyId: string): Prisma.UserWhereInput => ({ companyId, active: true, deletedAt: null });

/** All-scope users with the permission (they act on every employee), except the employee themself. */
export async function allScopeWith(companyId: string, permission: Permission, subject: Subject) {
  const users = await prisma.user.findMany({ where: { ...activeUser(companyId), role: { scope: 'all', permissions: { has: permission } } }, select: { id: true } });
  return users.map((u) => u.id).filter((id) => id !== subject.userId);
}

/** The employee's reporting manager, if they are an active user with the permission (and not the employee). */
export async function eligibleManager(companyId: string, permission: Permission, subject: Subject) {
  if (!subject.reportingManagerId || subject.reportingManagerId === subject.userId) return null;
  const u = await prisma.user.findFirst({ where: { ...activeUser(companyId), id: subject.reportingManagerId, role: { permissions: { has: permission } } }, select: { id: true } });
  return u?.id ?? null;
}

/** Everyone whose scope covers the employee and who has the permission: all-scope users and the reporting manager. */
export async function coveringWith(companyId: string, permission: Permission, subject: Subject) {
  const [all, manager] = await Promise.all([allScopeWith(companyId, permission, subject), eligibleManager(companyId, permission, subject)]);
  return manager ? [...all, manager] : all;
}

/** Who a request waits for: the reporting manager when they can decide it, otherwise all-scope approvers. */
export async function waitingFor(companyId: string, permission: Permission, subject: Subject, managerStage: boolean) {
  const manager = managerStage ? await eligibleManager(companyId, permission, subject) : null;
  return manager ? [manager] : allScopeWith(companyId, permission, subject);
}

/* ------------------------------------------------------------------ */
/* Inbox                                                               */
/* ------------------------------------------------------------------ */

function inboxUser(auth: AuthContext) {
  if (auth.apiKeyId) throw forbidden('Notifications belong to a signed-in user.');
  return auth.userId;
}

/** Categories the caller can receive: the module is on and their role can view it. */
export function visibleCategories(auth: AuthContext): NotificationCategory[] {
  const enabled = new Set<ModuleKey>(auth.session.company.enabledModules);
  return NOTIFICATION_CATEGORIES.filter((c) => {
    const m = NOTIFICATION_CATEGORY_MODULE[c];
    return enabled.has(m) && hasPermission(auth.session.user.permissions, `${m}:view`);
  });
}

const dto = (n: { id: string; category: string; type: string; title: string; body: string; link: string; createdAt: Date; readAt: Date | null }, names: Map<string, string>, actorId: string | null): NotificationDTO => ({
  id: n.id,
  category: n.category as NotificationCategory,
  type: n.type,
  title: n.title,
  body: n.body,
  link: n.link,
  actor: actorId ? (names.get(actorId) ?? null) : null,
  createdAt: n.createdAt.toISOString(),
  readAt: n.readAt?.toISOString() ?? null,
});

const encodeCursor = (n: { createdAt: Date; id: string }) => `${n.createdAt.toISOString()}_${n.id}`;
function decodeCursor(c: string) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)_([0-9a-f-]{36})$/.exec(c);
  if (!m) throw badRequest('Invalid cursor.', { before: 'Invalid cursor' });
  return { createdAt: new Date(m[1]!), id: m[2]! };
}

export async function unreadCounts(auth: AuthContext): Promise<NotificationCountsDTO> {
  const userId = inboxUser(auth);
  const cats = visibleCategories(auth);
  const rows = await prisma.userNotification.groupBy({ by: ['category'], where: { userId, readAt: null, category: { in: cats } }, _count: { _all: true } });
  const byCategory = Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c, 0])) as Record<NotificationCategory, number>;
  for (const r of rows) byCategory[r.category as NotificationCategory] = r._count._all;
  return { total: rows.reduce((t, r) => t + r._count._all, 0), byCategory };
}

/** Newest first, in pages: `before` is the previous page's cursor. */
export async function listNotifications(auth: AuthContext, q: NotificationQuery): Promise<NotificationListDTO> {
  const userId = inboxUser(auth);
  const categories = visibleCategories(auth);
  const where: Prisma.UserNotificationWhereInput = {
    userId,
    category: { in: q.category ? categories.filter((c) => c === q.category) : categories },
    ...(q.unread ? { readAt: null } : {}),
  };
  if (q.before) {
    const c = decodeCursor(q.before);
    where.OR = [{ createdAt: { lt: c.createdAt } }, { createdAt: c.createdAt, id: { lt: c.id } }];
  }
  const rows = await prisma.userNotification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: q.limit + 1 });
  const page = rows.slice(0, q.limit);
  const actorIds = [...new Set(page.map((r) => r.actorId).filter((x): x is string => !!x))];
  const names = new Map((await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return {
    data: page.map((r) => dto(r, names, r.actorId)),
    nextCursor: rows.length > q.limit ? encodeCursor(page[page.length - 1]!) : null,
    unread: await unreadCounts(auth),
    categories,
  };
}

/** Marks one of the caller's notifications read or unread. Someone else's is "not found". */
export async function setRead(auth: AuthContext, id: string, read: boolean) {
  const userId = inboxUser(auth);
  const n = await prisma.userNotification.findFirst({ where: { id, userId }, select: { id: true, readAt: true } });
  if (!n) throw notFound('Notification not found.');
  if (read !== !!n.readAt) await prisma.userNotification.update({ where: { id }, data: { readAt: read ? new Date() : null } });
  return unreadCounts(auth);
}

export async function readAll(auth: AuthContext, category?: NotificationCategory) {
  const userId = inboxUser(auth);
  const cats = visibleCategories(auth).filter((c) => !category || c === category);
  const { count } = await prisma.userNotification.updateMany({ where: { userId, readAt: null, category: { in: cats } }, data: { readAt: new Date() } });
  return { updated: count, unread: await unreadCounts(auth) };
}

export async function getPreferences(auth: AuthContext): Promise<NotificationPreferencesDTO> {
  const userId = inboxUser(auth);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { notificationMutes: true } });
  return { muted: u.notificationMutes as NotificationCategory[], categories: visibleCategories(auth) };
}

export async function setPreferences(auth: AuthContext, muted: NotificationCategory[]) {
  const userId = inboxUser(auth);
  await prisma.user.update({ where: { id: userId }, data: { notificationMutes: [...new Set(muted)] } });
  return getPreferences(auth);
}

/* ------------------------------------------------------------------ */
/* Retention                                                           */
/* ------------------------------------------------------------------ */

export async function cleanUpNotifications(now = new Date()) {
  const { count } = await prisma.userNotification.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 86_400_000) } } });
  return count;
}

let timer: NodeJS.Timeout | null = null;

/** Removes old notifications every hour in the API process. */
export function startNotificationCleanup(intervalMs = 3_600_000) {
  if (timer) return;
  timer = setInterval(() => void cleanUpNotifications().catch((err) => logger.error({ err }, 'notification clean-up failed')), intervalMs);
  timer.unref();
}

export function stopNotificationCleanup() {
  if (timer) clearInterval(timer);
  timer = null;
}
