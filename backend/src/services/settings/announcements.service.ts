/**
 * Settings → Announcements (settings:view to list, settings:edit to manage) and the live list every
 * signed-in user gets (active, inside the window, not dismissed by them).
 */
import type { AnnouncementDTO, AnnouncementInputParsed, AnnouncementState, LiveAnnouncementDTO } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { forbidden, notFound } from '../../utils/errors.js';

const MAX_LIVE = 5;

function stateOf(a: { active: boolean; startsAt: Date; endsAt: Date | null }, now: Date): AnnouncementState {
  if (!a.active) return 'off';
  if (a.startsAt > now) return 'scheduled';
  if (a.endsAt && a.endsAt <= now) return 'ended';
  return 'live';
}

export async function listAnnouncements(auth: AuthContext): Promise<AnnouncementDTO[]> {
  const rows = await prisma.announcement.findMany({ where: { companyId: auth.companyId }, orderBy: [{ startsAt: 'desc' }, { id: 'asc' }], include: { _count: { select: { dismissals: true } } } });
  const ids = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))];
  const names = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const now = new Date();
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt?.toISOString() ?? null,
    active: r.active,
    state: stateOf(r, now),
    dismissedCount: r._count.dismissals,
    createdBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

const data = (i: AnnouncementInputParsed) => ({ title: i.title, body: i.body, startsAt: new Date(i.startsAt), endsAt: i.endsAt ? new Date(i.endsAt) : null, active: i.active });

export async function createAnnouncement(auth: AuthContext, input: AnnouncementInputParsed) {
  if (auth.apiKeyId) throw forbidden();
  const row = await prisma.announcement.create({ data: { companyId: auth.companyId, ...data(input), createdById: auth.userId } });
  return row.id;
}

async function find(auth: AuthContext, id: string) {
  const row = await prisma.announcement.findFirst({ where: { id, companyId: auth.companyId }, select: { id: true, title: true } });
  if (!row) throw notFound('Announcement not found.');
  return row;
}

/** Editing keeps earlier "Don't show again" choices. */
export async function updateAnnouncement(auth: AuthContext, id: string, input: AnnouncementInputParsed) {
  if (auth.apiKeyId) throw forbidden();
  await find(auth, id);
  await prisma.announcement.update({ where: { id }, data: data(input) });
}

export async function deleteAnnouncement(auth: AuthContext, id: string) {
  if (auth.apiKeyId) throw forbidden();
  const row = await find(auth, id);
  await prisma.announcement.delete({ where: { id } });
  return row;
}

export async function liveAnnouncements(auth: AuthContext): Promise<LiveAnnouncementDTO[]> {
  if (auth.apiKeyId) return [];
  const now = new Date();
  const rows = await prisma.announcement.findMany({
    where: { companyId: auth.companyId, active: true, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }], dismissals: { none: { userId: auth.userId } } },
    orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
    take: MAX_LIVE,
    select: { id: true, title: true, body: true, startsAt: true },
  });
  return rows.map((r) => ({ ...r, startsAt: r.startsAt.toISOString() }));
}

export async function dismissAnnouncement(auth: AuthContext, id: string) {
  if (auth.apiKeyId) throw forbidden();
  await find(auth, id);
  await prisma.announcementDismissal.upsert({ where: { announcementId_userId: { announcementId: id, userId: auth.userId } }, create: { announcementId: id, userId: auth.userId }, update: {} });
}
