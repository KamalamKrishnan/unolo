/**
 * Dashboard → Site Attendance (Inferred): who was at which client site on a day. A location sample
 * (GPS on) or punch location within a client's radius counts as presence at that site. Rows are one
 * per employee and site: first and last time seen, and the samples in between.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import type { SiteAttendanceDTO, SiteAttendanceQuery, SiteVisitRow } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { localDayBounds, localTime, minutesBetween } from '../../utils/dates.js';
import { toCsv } from '../../utils/csv.js';
import { companyTz, employeeFilter, employeeRef } from '../attendance/engine.js';
import { clientScope } from '../clients/clients.service.js';
import { haversineM } from './geo.js';

/** Upper bound on samples scanned for one day. */
export const SITE_SAMPLE_LIMIT = 100_000;

export async function siteAttendance(auth: AuthContext, q: SiteAttendanceQuery): Promise<SiteAttendanceDTO> {
  const tz = await companyTz(auth.companyId);
  const { start, end } = localDayBounds(q.date, tz);
  const scope = await clientScope(auth);
  const clientWhere: Prisma.ClientWhereInput = { AND: [scope.where, { lat: { not: null }, lng: { not: null } }] };
  const employeeWhere = employeeFilter(auth, { teamId: q.teamId }, { includeInactive: true });
  const [clients, employees] = await Promise.all([
    prisma.client.findMany({ where: clientWhere, select: { id: true, name: true, code: true, address: true, lat: true, lng: true, radius: true } }),
    prisma.employee.findMany({ where: employeeWhere, select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, team: { select: { name: true } } } }),
  ]);
  const empty = { date: q.date, siteCount: clients.length, sitesVisited: 0, employeesSeen: 0, rows: [], truncated: false };
  if (!clients.length || !employees.length) return empty;
  const ids = employees.map((e) => e.id);
  const [pings, punches] = await Promise.all([
    prisma.locationPing.findMany({
      where: { employeeId: { in: ids }, recordedAt: { gte: start, lt: end }, gpsOn: true },
      orderBy: { recordedAt: 'asc' },
      take: SITE_SAMPLE_LIMIT,
      select: { employeeId: true, recordedAt: true, lat: true, lng: true },
    }),
    prisma.punchEvent.findMany({
      where: { employeeId: { in: ids }, occurredAt: { gte: start, lt: end }, lat: { not: null }, lng: { not: null } },
      select: { employeeId: true, occurredAt: true, lat: true, lng: true },
    }),
  ]);
  const samples = [...pings.map((p) => ({ employeeId: p.employeeId, at: p.recordedAt, lat: p.lat, lng: p.lng })), ...punches.map((p) => ({ employeeId: p.employeeId, at: p.occurredAt, lat: p.lat!, lng: p.lng! }))];

  // Cheap bounding-box check before the exact distance (1° latitude ≈ 111 km).
  const sites = clients.map((c) => {
    const dLat = c.radius / 111_000;
    const dLng = c.radius / (111_000 * Math.max(0.01, Math.cos((c.lat! * Math.PI) / 180)));
    return { c: { ...c, lat: c.lat!, lng: c.lng! }, minLat: c.lat! - dLat, maxLat: c.lat! + dLat, minLng: c.lng! - dLng, maxLng: c.lng! + dLng };
  });
  const visits = new Map<string, { clientIdx: number; employeeId: string; first: Date; last: Date; samples: number }>();
  for (const s of samples)
    sites.forEach((site, i) => {
      if (s.lat < site.minLat || s.lat > site.maxLat || s.lng < site.minLng || s.lng > site.maxLng) return;
      if (haversineM(site.c, s) > site.c.radius) return;
      const k = `${i}|${s.employeeId}`;
      const v = visits.get(k);
      if (!v) visits.set(k, { clientIdx: i, employeeId: s.employeeId, first: s.at, last: s.at, samples: 1 });
      else {
        if (s.at < v.first) v.first = s.at;
        if (s.at > v.last) v.last = s.at;
        v.samples++;
      }
    });

  const byId = new Map(employees.map((e) => [e.id, e]));
  const words = q.search.toLowerCase().split(/\s+/).filter(Boolean);
  const rows: SiteVisitRow[] = [...visits.values()]
    .map((v) => {
      const e = byId.get(v.employeeId)!;
      return {
        client: sites[v.clientIdx]!.c,
        employee: employeeRef(e),
        team: e.team?.name ?? null,
        firstSeen: localTime(v.first, tz),
        lastSeen: localTime(v.last, tz),
        minutes: minutesBetween(v.first, v.last),
        samples: v.samples,
        _first: v.first.getTime(),
      };
    })
    .filter((r) => words.every((w) => `${r.client.name} ${r.client.code ?? ''} ${r.employee.name} ${r.employee.code}`.toLowerCase().includes(w)))
    .sort((a, b) => a.client.name.localeCompare(b.client.name) || a._first - b._first)
    .map(({ _first: _f, ...r }) => r);
  return {
    date: q.date,
    siteCount: clients.length,
    sitesVisited: new Set(rows.map((r) => r.client.id)).size,
    employeesSeen: new Set(rows.map((r) => r.employee.id)).size,
    rows,
    truncated: pings.length === SITE_SAMPLE_LIMIT,
  };
}

export async function siteAttendanceCsv(auth: AuthContext, q: SiteAttendanceQuery) {
  const d = await siteAttendance(auth, q);
  const header = ['Date', 'Client Name', 'Client ID', 'Address', 'Employee Name', 'Employee ID', 'Team', 'First Seen', 'Last Seen', 'Time at Site (min)', 'Samples'];
  const body = d.rows.map((r) => [d.date, r.client.name, r.client.code ?? '', r.client.address ?? '', r.employee.name, r.employee.code, r.team ?? '', r.firstSeen, r.lastSeen, r.minutes, r.samples]);
  return { csv: toCsv(header, body), count: d.rows.length };
}
