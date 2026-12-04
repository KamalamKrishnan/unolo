import type { DeviceIssue, DeviceStatusDTO, TimelineDTO, TimelineEvent } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { addDays, dbDate, keyOfDbDate, localDateKey, localDayBounds, localTime } from '../../utils/dates.js';
import { badRequest, notFound } from '../../utils/errors.js';
import { companyTz, computeDay, employeeFilter, employeeRef, loadCalendar } from '../attendance/engine.js';
import { segment } from './geo.js';
import { moment } from './live.service.js';

/** How far back the "latest phone report" for a day may come from. */
const DEVICE_LOOKBACK_DAYS = 6;

export const deviceDTO = (r: {
  date: Date;
  appVersion: string | null;
  manufacturer: string | null;
  model: string | null;
  osVersion: string | null;
  appSettingsOk: boolean;
  locationSettingsOk: boolean;
  issues: string[];
}): DeviceStatusDTO => ({
  date: keyOfDbDate(r.date),
  appVersion: r.appVersion,
  manufacturer: r.manufacturer,
  model: r.model,
  osVersion: r.osVersion,
  appSettingsOk: r.appSettingsOk,
  locationSettingsOk: r.locationSettingsOk,
  issues: r.issues as DeviceIssue[],
});

export async function timeline(auth: AuthContext, q: { employeeId: string; date: string }): Promise<TimelineDTO> {
  const tz = await companyTz(auth.companyId);
  const now = new Date();
  const today = localDateKey(now, tz);
  if (q.date > today) throw badRequest('Choose today or an earlier date.', { date: 'Choose today or an earlier date.' });

  // History stays visible for employees who have since been deactivated.
  const where = { ...employeeFilter(auth, {}, { includeInactive: true }), id: q.employeeId };
  const cal = await loadCalendar(auth.companyId, where, q.date, q.date);
  const e = cal.employees[0];
  if (!e) throw notFound('Employee not found.');

  const { start, end } = localDayBounds(q.date, tz);
  const [punches, pings, report] = await Promise.all([
    prisma.punchEvent.findMany({
      where: { employeeId: e.id, occurredAt: { gte: start, lt: end } },
      orderBy: { occurredAt: 'asc' },
      select: { id: true, type: true, occurredAt: true, source: true, lat: true, lng: true, address: true },
    }),
    prisma.locationPing.findMany({
      where: { employeeId: e.id, recordedAt: { gte: start, lt: end } },
      orderBy: { recordedAt: 'asc' },
      select: { recordedAt: true, lat: true, lng: true, battery: true, gpsOn: true, address: true },
    }),
    prisma.deviceReport.findFirst({
      where: { employeeId: e.id, date: { lte: dbDate(q.date), gte: dbDate(addDays(q.date, -DEVICE_LOOKBACK_DAYS)) } },
      orderBy: { date: 'desc' },
    }),
  ]);

  const day = computeDay(cal, e, q.date);
  // Worked time so far includes a punch-in that is still open today.
  const lastIn = [...punches].reverse().find((p) => p.type === 'IN');
  const running = day.openIn && q.date === today && lastIn ? Math.max(0, Math.round((now.getTime() - lastIn.occurredAt.getTime()) / 60_000)) : 0;

  const seg = segment(pings.map((p) => ({ at: p.recordedAt, lat: p.lat, lng: p.lng, battery: p.battery, gpsOn: p.gpsOn, address: p.address })));
  const span = (a: Date, b: Date) => ({ start: moment(a, tz), end: moment(b, tz), minutes: Math.round((b.getTime() - a.getTime()) / 60_000) });
  const km = (m: number) => Math.round(m / 100) / 10;

  const events: (TimelineEvent & { sort: number; order: number })[] = [
    ...punches.map((p) => ({
      kind: 'punch' as const,
      id: `punch-${p.id}`,
      type: p.type as 'IN' | 'OUT',
      at: moment(p.occurredAt, tz),
      source: p.source,
      address: p.address,
      lat: p.lat,
      lng: p.lng,
      sort: p.occurredAt.getTime(),
      // At the same instant: punch-in before what follows it, punch-out after what precedes it.
      order: p.type === 'IN' ? 0 : 2,
    })),
    ...seg.segments.map((s, i) => {
      const base = { id: `${s.kind}-${i}`, ...span(s.start, s.end), sort: s.start.getTime(), order: 1 };
      if (s.kind === 'halt') return { ...base, kind: 'halt' as const, lat: s.lat, lng: s.lng, address: s.address, battery: s.battery };
      if (s.kind === 'travel') return { ...base, kind: 'travel' as const, distanceKm: km(s.distanceM) };
      return { ...base, kind: 'gap' as const, gpsOff: s.gpsOff };
    }),
  ];
  events.sort((a, b) => a.sort - b.sort || a.order - b.order);

  return {
    employee: { ...employeeRef(e), team: e.team?.name ?? null },
    date: q.date,
    status: day.status,
    metrics: { attendanceMinutes: day.workedMinutes + running, trackedMinutes: seg.trackedMinutes, distanceKm: km(seg.distanceM), samples: pings.length },
    device: report ? deviceDTO(report) : null,
    path: pings.filter((p) => p.gpsOn).map((p) => ({ at: p.recordedAt.toISOString(), time: localTime(p.recordedAt, tz), lat: p.lat, lng: p.lng, battery: p.battery })),
    events: events.map(({ sort: _s, order: _o, ...ev }) => ev),
  };
}
