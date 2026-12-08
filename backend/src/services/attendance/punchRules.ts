/**
 * Settings → Attendance Rules, applied to punches from the field app (the device punch path)
 * and by the hourly auto punch-out job. A team without saved rules uses the defaults (no restrictions).
 */
import { prisma } from '../../db.js';
import { badRequest } from '../../utils/errors.js';
import { localDateKey, zonedTimeToUtc } from '../../utils/dates.js';
import { logger } from '../../utils/logger.js';
import { haversineM } from '../dashboard/geo.js';
import { settingsFor } from '../settings/teamSettings.service.js';
import { companyTz, loadCalendar, scheduleFor } from './engine.js';

interface PunchAttempt {
  companyId: string;
  employee: { id: string; teamId: string | null };
  type: 'IN' | 'OUT';
  at: Date;
  tz: string;
  lat?: number | null;
  lng?: number | null;
}

/** Throws a 400 naming the rule when the punch is not allowed. */
export async function checkPunchRules(p: PunchAttempt) {
  const rules = await settingsFor('attendance', p.employee.teamId);
  const hasLocation = p.lat != null && p.lng != null;

  if ((rules.requireLocation || rules.punchInsideGeofence) && !hasLocation)
    throw badRequest('Your location is required to punch. Turn on location and try again.', { lat: 'Location is required' });

  if (rules.punchInsideGeofence && hasLocation) {
    const fences = await prisma.geofence.findMany({ where: { companyId: p.companyId, purpose: 'restriction', deletedAt: null }, select: { lat: true, lng: true, radius: true } });
    // Inferred: with no restriction geofences defined there is nowhere to punch, so the rule is not applied.
    if (fences.length && !fences.some((f) => haversineM(f, { lat: p.lat!, lng: p.lng! }) <= f.radius))
      throw badRequest('You are outside the allowed punch area (restriction geofence).', { lat: 'Outside the allowed punch area' });
  }

  if (rules.blockEarlyPunchOut && p.type === 'OUT') {
    const date = localDateKey(p.at, p.tz);
    const cal = await loadCalendar(p.companyId, { id: p.employee.id }, date, date);
    const emp = cal.employees[0];
    const shift = emp ? scheduleFor(cal, emp, date).shift : null;
    if (shift) {
      let end = zonedTimeToUtc(date, shift.endTime, p.tz);
      // An overnight shift ends on the next day.
      if (shift.endTime <= shift.startTime) end = new Date(end.getTime() + 86_400_000);
      if (p.at < end) throw badRequest(`Punch out is allowed after the shift ends (${shift.endTime}).`, { type: 'Shift has not ended' });
    }
  }
}

/**
 * Closes punches left open longer than the team's auto punch-out limit by adding an OUT
 * (source "auto") at punch-in + limit. Returns how many were closed.
 */
export async function runAutoPunchOut(now = new Date()) {
  const rows = await prisma.teamAttendanceSettings.findMany({ where: { autoPunchOutHours: { not: null } }, select: { teamId: true, companyId: true, autoPunchOutHours: true } });
  let closed = 0;
  for (const r of rows) {
    const cutoff = new Date(now.getTime() - r.autoPunchOutHours! * 3_600_000);
    // Only the last 2 days are scanned: older open punches predate the rule or were already handled.
    const since = new Date(now.getTime() - (r.autoPunchOutHours! + 48) * 3_600_000);
    const lastPunches = await prisma.punchEvent.findMany({
      where: { companyId: r.companyId, employee: { teamId: r.teamId, deletedAt: null }, occurredAt: { gte: since } },
      orderBy: { occurredAt: 'desc' },
      distinct: ['employeeId'],
      select: { employeeId: true, type: true, occurredAt: true },
    });
    for (const p of lastPunches) {
      if (p.type !== 'IN' || p.occurredAt > cutoff) continue;
      await prisma.punchEvent.create({
        data: { companyId: r.companyId, employeeId: p.employeeId, type: 'OUT', occurredAt: new Date(p.occurredAt.getTime() + r.autoPunchOutHours! * 3_600_000), source: 'auto' },
      });
      closed++;
    }
  }
  return closed + (await runShiftEndPunchOut(now));
}

/**
 * Closes punches still open this many minutes after the scheduled end of the shift they started in,
 * by adding an OUT (source "auto") at shift end + minutes. Days without a shift are not closed.
 */
export async function runShiftEndPunchOut(now = new Date()) {
  const rows = await prisma.teamAttendanceSettings.findMany({
    where: { autoPunchOutAfterShiftMinutes: { not: null } },
    select: { teamId: true, companyId: true, autoPunchOutAfterShiftMinutes: true },
  });
  let closed = 0;
  for (const r of rows) {
    const tz = await companyTz(r.companyId);
    // Shifts last at most a day, so a punch-in older than 2 days predates the rule or was handled.
    const since = new Date(now.getTime() - 48 * 3_600_000);
    const lastPunches = await prisma.punchEvent.findMany({
      where: { companyId: r.companyId, employee: { teamId: r.teamId, deletedAt: null }, occurredAt: { gte: since } },
      orderBy: { occurredAt: 'desc' },
      distinct: ['employeeId'],
      select: { employeeId: true, type: true, occurredAt: true },
    });
    for (const p of lastPunches) {
      if (p.type !== 'IN') continue;
      const date = localDateKey(p.occurredAt, tz);
      const cal = await loadCalendar(r.companyId, { id: p.employeeId }, date, date);
      const emp = cal.employees[0];
      const shift = emp ? scheduleFor(cal, emp, date).shift : null;
      if (!shift) continue;
      let end = zonedTimeToUtc(date, shift.endTime, tz);
      if (shift.endTime <= shift.startTime) end = new Date(end.getTime() + 86_400_000);
      const at = new Date(end.getTime() + r.autoPunchOutAfterShiftMinutes! * 60_000);
      // A punch-in after the shift ended (overtime) is left to the hours-based rule.
      if (at > now || at <= p.occurredAt) continue;
      await prisma.punchEvent.create({ data: { companyId: r.companyId, employeeId: p.employeeId, type: 'OUT', occurredAt: at, source: 'auto' } });
      closed++;
    }
  }
  return closed;
}

let timer: NodeJS.Timeout | null = null;
export function startAutoPunchOut(intervalMs = 15 * 60_000) {
  if (timer) return;
  timer = setInterval(() => void runAutoPunchOut().catch((err) => logger.error({ err }, 'auto punch-out failed')), intervalMs);
  timer.unref();
}
export function stopAutoPunchOut() {
  if (timer) clearInterval(timer);
  timer = null;
}
