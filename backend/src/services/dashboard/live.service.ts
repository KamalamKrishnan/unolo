import {
  INACTIVE_AFTER_MINUTES,
  PING_MAX_AGE_DAYS,
  type DashboardOverviewDTO,
  type LastLocation,
  type LiveDTO,
  type LiveEmployeeRow,
  type LocalMoment,
  type OffDutyReason,
  type WorkingHoursDTO,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { toCsv } from '../../utils/csv.js';
import { addDays, dateRange, localDateKey, localDayBounds, localTime } from '../../utils/dates.js';
import { badRequest } from '../../utils/errors.js';
import { companyTz, computeDay, employeeFilter, employeeRef, loadCalendar } from '../attendance/engine.js';

/** Most employees one dashboard request covers. */
export const LIVE_EMPLOYEE_LIMIT = 2000;

export const moment = (d: Date, tz: string): LocalMoment => ({ at: d.toISOString(), date: localDateKey(d, tz), time: localTime(d, tz) });

interface PingRow {
  employeeId: string;
  recordedAt: Date;
  lat: number;
  lng: number;
  battery: number | null;
  gpsOn: boolean;
  address: string | null;
}

/** Latest sample per employee in the last PING_MAX_AGE_DAYS (one indexed DISTINCT ON scan). */
export async function latestPings(ids: string[]): Promise<Map<string, PingRow>> {
  if (!ids.length) return new Map();
  const since = new Date(Date.now() - PING_MAX_AGE_DAYS * 86_400_000);
  const rows = await prisma.$queryRaw<PingRow[]>`
    SELECT DISTINCT ON ("employeeId") "employeeId", "recordedAt", lat, lng, battery, "gpsOn", address
    FROM "LocationPing"
    WHERE "employeeId" = ANY(${ids}::uuid[]) AND "recordedAt" >= ${since}
    ORDER BY "employeeId", "recordedAt" DESC`;
  return new Map(rows.map((r) => [r.employeeId, r]));
}

const OFF_REASON: Partial<Record<string, OffDutyReason>> = { WO: 'Weekly Off', PH: 'Public Holiday', L: 'On Leave' };

/** Today's punch state, last known position and battery for every employee the caller may see. */
export async function liveSnapshot(auth: AuthContext, q: { teamId: string[] }) {
  const tz = await companyTz(auth.companyId);
  const now = new Date();
  const today = localDateKey(now, tz);
  const where = employeeFilter(auth, { teamId: q.teamId });
  const cal = await loadCalendar(auth.companyId, where, today, today, { skip: 0, take: LIVE_EMPLOYEE_LIMIT });
  const ids = cal.employees.map((e) => e.id);
  const { start, end } = localDayBounds(today, tz);
  const [extra, punches, pings] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, phone: true, countryCode: true, teamId: true } }),
    prisma.punchEvent.findMany({
      where: { employeeId: { in: ids }, occurredAt: { gte: start, lt: end } },
      orderBy: { occurredAt: 'asc' },
      select: { employeeId: true, type: true, occurredAt: true, source: true, lat: true, lng: true, address: true },
    }),
    latestPings(ids),
  ]);
  const info = new Map(extra.map((e) => [e.id, e]));
  const punchesOf = new Map<string, typeof punches>();
  for (const p of punches) (punchesOf.get(p.employeeId) ?? punchesOf.set(p.employeeId, []).get(p.employeeId)!).push(p);

  const rows: (LiveEmployeeRow & { teamId: string | null })[] = cal.employees.map((e) => {
    const day = computeDay(cal, e, today);
    const ps = punchesOf.get(e.id) ?? [];
    const firstIn = ps.find((p) => p.type === 'IN');
    const last = ps[ps.length - 1];
    const lastIn = [...ps].reverse().find((p) => p.type === 'IN');
    const state = day.openIn ? 'in' : day.lastPunchType === 'OUT' ? 'out' : 'none';

    const ping = pings.get(e.id);
    const punchWithPos = [...ps].reverse().find((p) => p.lat !== null && p.lng !== null);
    let lastLocation: LastLocation | null = null;
    if (ping && (!punchWithPos || ping.recordedAt >= punchWithPos.occurredAt))
      lastLocation = { ...moment(ping.recordedAt, tz), lat: ping.lat, lng: ping.lng, address: ping.address, battery: ping.battery, gpsOn: ping.gpsOn, source: 'ping' };
    else if (punchWithPos)
      lastLocation = { ...moment(punchWithPos.occurredAt, tz), lat: punchWithPos.lat!, lng: punchWithPos.lng!, address: punchWithPos.address, battery: ping?.battery ?? null, gpsOn: ping?.gpsOn ?? null, source: 'punch' };

    // Inactive: punched in, and nothing heard from the phone for the threshold since the later of punch-in and the last sample.
    const heard = Math.max(lastIn?.occurredAt.getTime() ?? 0, ping?.recordedAt.getTime() ?? 0);
    const inactive = state === 'in' && now.getTime() - heard > INACTIVE_AFTER_MINUTES * 60_000;
    const x = info.get(e.id);
    return {
      employee: employeeRef(e),
      team: e.team?.name ?? null,
      teamId: x?.teamId ?? null,
      phone: x ? `${x.countryCode} ${x.phone}` : '',
      state,
      status: day.status,
      offReason: state === 'none' ? (OFF_REASON[day.status] ?? null) : null,
      punchedIn: firstIn ? moment(firstIn.occurredAt, tz) : null,
      punchedOut: state === 'out' && last ? moment(last.occurredAt, tz) : null,
      punchSource: last?.source ?? null,
      lastLocation,
      inactive,
    };
  });
  return { today, generatedAt: now.toISOString(), inactiveAfterMinutes: INACTIVE_AFTER_MINUTES, rows };
}

const publicRows = (rows: (LiveEmployeeRow & { teamId: string | null })[]): LiveEmployeeRow[] => rows.map(({ teamId: _t, ...r }) => r);

export async function live(auth: AuthContext, q: { teamId: string[] }): Promise<LiveDTO> {
  const s = await liveSnapshot(auth, q);
  return { ...s, rows: publicRows(s.rows) };
}

export async function overview(auth: AuthContext, q: { teamId: string[] }): Promise<DashboardOverviewDTO> {
  const s = await liveSnapshot(auth, q);
  const totals = { employees: s.rows.length, punchedIn: 0, punchedOut: 0, notPunched: 0, offDuty: 0, inactive: 0 };
  const staffing = { present: 0, expected: 0 };
  const teams = new Map<string, DashboardOverviewDTO['teams'][number]>();
  const offDuty: DashboardOverviewDTO['offDuty'] = [];
  for (const r of s.rows) {
    if (r.state === 'in') totals.punchedIn++;
    else if (r.state === 'out') totals.punchedOut++;
    else if (r.offReason) totals.offDuty++;
    else totals.notPunched++;
    if (r.inactive) totals.inactive++;
    if (r.offReason) offDuty.push({ employee: r.employee, team: r.team, reason: r.offReason });
    // Not yet joined ('-') and scheduled days off don't count towards staffing.
    if (r.status !== '-' && !r.offReason) {
      staffing.expected++;
      if (r.state !== 'none') staffing.present++;
    }
    const k = r.teamId ?? '';
    const t = teams.get(k) ?? teams.set(k, { teamId: r.teamId, team: r.team ?? 'No team', punchedIn: 0, punchedOut: 0, total: 0 }).get(k)!;
    t.total++;
    if (r.state === 'in') t.punchedIn++;
    else if (r.state === 'out') t.punchedOut++;
  }
  return {
    ...s,
    rows: publicRows(s.rows),
    totals,
    staffing,
    teams: [...teams.values()].sort((a, b) => (a.teamId === null ? 1 : b.teamId === null ? -1 : a.team.localeCompare(b.team))),
    offDuty,
  };
}

/** Average hours worked per day of a month, over employees who worked that day. */
export async function workingHours(auth: AuthContext, q: { month?: string; teamId?: string[] }): Promise<WorkingHoursDTO> {
  const tz = await companyTz(auth.companyId);
  const today = localDateKey(new Date(), tz);
  const month = q.month ?? today.slice(0, 7);
  if (month > today.slice(0, 7)) throw badRequest('Choose this month or an earlier one.', { month: 'Choose this month or an earlier one.' });
  const from = `${month}-01`;
  const monthEnd = addDays(`${addDays(from, 32).slice(0, 7)}-01`, -1);
  const to = monthEnd < today ? monthEnd : today;
  const cal = await loadCalendar(auth.companyId, employeeFilter(auth, { teamId: q.teamId ?? [] }), from, to, { skip: 0, take: LIVE_EMPLOYEE_LIMIT });
  const days = dateRange(from, to).map((date) => {
    let sum = 0;
    let n = 0;
    for (const e of cal.employees) {
      const m = computeDay(cal, e, date).workedMinutes;
      if (m > 0) {
        sum += m;
        n++;
      }
    }
    return { date, avgHours: n ? Math.round((sum / n / 60) * 10) / 10 : 0, employees: n };
  });
  return { month, days };
}

const STATE_LABEL = { in: 'Punched In', out: 'Punched Out' } as const;

export async function attendanceStatusCsv(auth: AuthContext, q: { teamId: string[] }) {
  const s = await liveSnapshot(auth, q);
  const header = ['Employee', 'Employee ID', 'Team', 'Phone', 'Status', 'Punch In', 'Punch Out', 'Punch Source', 'Inactive', 'Last Location', 'Latitude', 'Longitude', 'Last Seen', 'Battery %'];
  const rows = s.rows.map((r) => [
    r.employee.name,
    r.employee.code,
    r.team ?? '',
    r.phone,
    r.state === 'none' ? (r.offReason ?? 'Not punched') : STATE_LABEL[r.state],
    r.punchedIn?.time ?? '',
    r.punchedOut?.time ?? '',
    r.punchSource ?? '',
    r.inactive ? 'Yes' : 'No',
    r.lastLocation?.address ?? '',
    r.lastLocation?.lat.toFixed(5) ?? '',
    r.lastLocation?.lng.toFixed(5) ?? '',
    r.lastLocation ? `${r.lastLocation.date} ${r.lastLocation.time}` : '',
    r.lastLocation?.battery ?? '',
  ]);
  return { today: s.today, csv: toCsv(header, rows) };
}
