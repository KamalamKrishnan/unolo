/**
 * What the mobile app sends: location samples and phone-health reports, plus the reminders it fetches.
 * The caller uploads for their own employee record; only all-scope callers (API keys, admins) may name another employee.
 */
import { DEVICE_ISSUES, PING_MAX_AGE_DAYS, type DeviceIssue, type DeviceNotificationDTO, type DeviceReportInput, type LocationUploadInput } from '@fieldops/shared';
import type { z } from 'zod';
import type { deviceReportSchema, locationUploadSchema } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { dbDate, localDateKey } from '../../utils/dates.js';
import { badRequest, forbidden, notFound } from '../../utils/errors.js';
import { companyTz, employeeScope } from '../attendance/engine.js';
import { deviceDTO } from './timeline.service.js';
import { geofenceCrossings, locationIssues } from '../notifications/events.js';
import { settingsFor } from '../settings/teamSettings.service.js';

async function targetEmployee(auth: AuthContext, employeeId: string | undefined) {
  const select = { id: true, userId: true, active: true, teamId: true } as const;
  const emp = employeeId
    ? await prisma.employee.findFirst({ where: { ...employeeScope(auth), id: employeeId }, select })
    : await prisma.employee.findFirst({ where: { companyId: auth.companyId, userId: auth.userId, deletedAt: null }, select });
  if (!emp) throw employeeId ? notFound('Employee not found.') : badRequest('This login is not linked to an employee, so there is nobody to record this for.');
  if (auth.session.user.scope !== 'all' && emp.userId !== auth.userId) throw forbidden('You can only send your own location.');
  if (!emp.active) throw badRequest('This employee is inactive.');
  return emp;
}

export async function uploadPings(auth: AuthContext, input: z.output<typeof locationUploadSchema> | LocationUploadInput) {
  const emp = await targetEmployee(auth, input.employeeId);
  // Settings -> Location Tracking: a team with tracking switched off stores no samples.
  if (!(await settingsFor('location', emp.teamId)).trackingEnabled) throw badRequest("Location tracking is turned off for this employee's team.");
  const now = Date.now();
  const oldest = now - PING_MAX_AGE_DAYS * 86_400_000;
  const valid = input.pings.filter((p) => {
    const t = Date.parse(p.recordedAt);
    return t <= now + 60_000 && t >= oldest;
  });
  const { count } = valid.length
    ? await prisma.locationPing.createMany({
        data: valid.map((p) => ({
          companyId: auth.companyId,
          employeeId: emp.id,
          recordedAt: new Date(p.recordedAt),
          lat: p.lat,
          lng: p.lng,
          accuracyM: p.accuracyM ?? null,
          battery: p.battery ?? null,
          gpsOn: p.gpsOn ?? true,
          address: p.address ?? null,
        })),
        skipDuplicates: true,
      })
    : { count: 0 };
  if (count) await geofenceCrossings(auth.companyId, emp.id, await companyTz(auth.companyId), valid.map((p) => ({ recordedAt: new Date(p.recordedAt), lat: p.lat, lng: p.lng, gpsOn: p.gpsOn ?? true })));
  // rejected: in the future or older than the window; duplicates: already stored (offline re-sends).
  return { accepted: count, duplicates: valid.length - count, rejected: input.pings.length - valid.length };
}

const issuesOfKind = (issues: string[], kind: 'app' | 'location') => issues.filter((i) => DEVICE_ISSUES[i as DeviceIssue]?.kind === kind);

/** Merges a phone-health report into that employee-day: issues accumulate, so a day stays bad once any report was bad. */
export async function reportDevice(auth: AuthContext, input: z.output<typeof deviceReportSchema> | DeviceReportInput) {
  const emp = await targetEmployee(auth, input.employeeId);
  const at = input.reportedAt ? new Date(input.reportedAt) : new Date();
  if (at.getTime() > Date.now() + 60_000) throw badRequest('A report cannot be in the future.', { reportedAt: 'A report cannot be in the future.' });
  if (at.getTime() < Date.now() - 86_400_000 * 2) throw badRequest('A report can be at most two days old.', { reportedAt: 'A report can be at most two days old.' });
  const tz = await companyTz(auth.companyId);
  const date = dbDate(localDateKey(at, tz));
  const issues = input.issues ?? [];

  const saved = await prisma.$transaction(async (tx) => {
    const prev = await tx.deviceReport.findUnique({ where: { employeeId_date: { employeeId: emp.id, date } } });
    const merged = [...new Set([...(prev?.issues ?? []), ...issues])];
    const newer = !prev || at >= prev.reportedAt;
    const pick = <T>(next: T | undefined, old: T | null | undefined) => (newer ? (next ?? old ?? null) : (old ?? next ?? null));
    const data = {
      appVersion: pick(input.appVersion, prev?.appVersion),
      manufacturer: pick(input.manufacturer, prev?.manufacturer),
      model: pick(input.model, prev?.model),
      osVersion: pick(input.osVersion, prev?.osVersion),
      issues: merged,
      appSettingsOk: issuesOfKind(merged, 'app').length === 0,
      locationSettingsOk: issuesOfKind(merged, 'location').length === 0,
      reportedAt: newer ? at : prev!.reportedAt,
    };
    return prev
      ? tx.deviceReport.update({ where: { id: prev.id }, data })
      : tx.deviceReport.create({ data: { companyId: auth.companyId, employeeId: emp.id, date, ...data } });
  });
  await locationIssues(emp.id, localDateKey(at, tz), issues);
  return deviceDTO(saved);
}

const notificationDTO = (n: { id: string; kind: string; title: string; body: string; createdAt: Date; readAt: Date | null }): DeviceNotificationDTO => ({
  id: n.id,
  kind: n.kind,
  title: n.title,
  body: n.body,
  createdAt: n.createdAt.toISOString(),
  readAt: n.readAt?.toISOString() ?? null,
});

/** The caller's own reminders, unread first, at most 50. */
export async function myNotifications(auth: AuthContext) {
  const emp = await targetEmployee(auth, undefined);
  const rows = await prisma.notification.findMany({ where: { employeeId: emp.id }, orderBy: [{ readAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }], take: 50 });
  return rows.map(notificationDTO);
}

export async function markNotificationRead(auth: AuthContext, id: string) {
  const emp = await targetEmployee(auth, undefined);
  const n = await prisma.notification.findFirst({ where: { id, employeeId: emp.id } });
  if (!n) throw notFound('Notification not found.');
  return notificationDTO(n.readAt ? n : await prisma.notification.update({ where: { id }, data: { readAt: new Date() } }));
}
