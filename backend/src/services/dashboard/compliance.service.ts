import {
  DEVICE_ISSUES,
  NOTIFY_COOLDOWN_MINUTES,
  type ComplianceDTO,
  type ComplianceNotifyInput,
  type ComplianceNotifyResult,
  type ComplianceRow,
  type ComplianceState,
  type DeviceIssue,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { addDays, dateRange, dbDate, keyOfDbDate, localDateKey } from '../../utils/dates.js';
import { companyTz, employeeFilter, employeeRef } from '../attendance/engine.js';
import { LIVE_EMPLOYEE_LIMIT } from './live.service.js';
import { getComplianceSettings } from '../settings/teamSettings.service.js';

const KIND = { app: 'compliance_app', location: 'compliance_location' } as const;
const state = (r: { appSettingsOk: boolean; locationSettingsOk: boolean } | undefined, k: 'app' | 'location'): ComplianceState =>
  !r ? 'none' : (k === 'app' ? r.appSettingsOk : r.locationSettingsOk) ? 'good' : 'bad';

export async function compliance(auth: AuthContext, q: { days: number; filter: 'all' | 'bad_app' | 'bad_location'; teamId: string[] }): Promise<ComplianceDTO> {
  const tz = await companyTz(auth.companyId);
  const today = localDateKey(new Date(), tz);
  const yesterday = addDays(today, -1);
  const days = dateRange(addDays(today, -(q.days - 1)), today);
  const employees = await prisma.employee.findMany({
    where: employeeFilter(auth, { teamId: q.teamId }),
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
    take: LIVE_EMPLOYEE_LIMIT,
    select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, team: { select: { name: true } } },
  });
  const ids = employees.map((e) => e.id);
  const { badDaysLimit } = await getComplianceSettings(auth.companyId);
  const [reports, notified] = await Promise.all([
    prisma.deviceReport.findMany({ where: { employeeId: { in: ids }, date: { gte: dbDate(days[0]!), lte: dbDate(today) } }, orderBy: { date: 'asc' } }),
    prisma.notification.groupBy({ by: ['employeeId'], where: { employeeId: { in: ids }, kind: { in: Object.values(KIND) } }, _max: { createdAt: true } }),
  ]);
  const byEmp = new Map<string, Map<string, (typeof reports)[number]>>();
  for (const r of reports) (byEmp.get(r.employeeId) ?? byEmp.set(r.employeeId, new Map()).get(r.employeeId)!).set(keyOfDbDate(r.date), r);
  const lastNotified = new Map(notified.map((n) => [n.employeeId, n._max.createdAt]));

  let badApp = 0;
  let badLocation = 0;
  let flagged = 0;
  const rows: (ComplianceRow & { badAppYesterday: boolean; badLocationYesterday: boolean })[] = employees.map((e) => {
    const m = byEmp.get(e.id) ?? new Map();
    const latest = [...m.values()].pop();
    const y = m.get(yesterday);
    const badAppYesterday = state(y, 'app') === 'bad';
    const badLocationYesterday = state(y, 'location') === 'bad';
    if (badAppYesterday) badApp++;
    if (badLocationYesterday) badLocation++;
    const badDays = [...m.values()].filter((r) => state(r, 'app') === 'bad' || state(r, 'location') === 'bad').length;
    if (badDays >= badDaysLimit) flagged++;
    return {
      employee: employeeRef(e),
      team: e.team?.name ?? null,
      appVersion: latest?.appVersion ?? null,
      device: latest ? [latest.manufacturer, latest.model].filter(Boolean).join(' ') || null : null,
      appSetting: state(latest, 'app'),
      locationSetting: state(latest, 'location'),
      issues: (latest?.issues ?? []) as DeviceIssue[],
      days: days.map((date) => {
        const r = m.get(date);
        return { date, app: state(r, 'app'), location: state(r, 'location'), issues: (r?.issues ?? []) as DeviceIssue[] };
      }),
      lastNotifiedAt: lastNotified.get(e.id)?.toISOString() ?? null,
      badDays,
      flagged: badDays >= badDaysLimit,
      badAppYesterday,
      badLocationYesterday,
    };
  });
  const filtered = rows.filter((r) => q.filter === 'all' || (q.filter === 'bad_app' ? r.badAppYesterday : r.badLocationYesterday));
  return { yesterday, days, badApp, badLocation, badDaysLimit, flagged, rows: filtered.map(({ badAppYesterday: _a, badLocationYesterday: _l, ...r }) => r) };
}

const MESSAGE = {
  app: { title: 'Please check your app settings', lead: 'Your phone is stopping Trackora from running in the background, so your work may not be recorded.' },
  location: { title: 'Please check your location settings', lead: 'Your phone is not sharing location reliably, so your visits and travel may not be recorded.' },
} as const;

/** Stores a reminder for each visible employee; the app shows it when it next syncs. */
export async function notify(auth: AuthContext, input: ComplianceNotifyInput, createdById: string | null): Promise<ComplianceNotifyResult> {
  const visible = await prisma.employee.findMany({ where: { ...employeeFilter(auth, {}), id: { in: input.employeeIds } }, select: { id: true } });
  const since = new Date(Date.now() - NOTIFY_COOLDOWN_MINUTES * 60_000);
  const recent = new Set(
    (await prisma.notification.findMany({ where: { employeeId: { in: visible.map((v) => v.id) }, kind: KIND[input.kind], createdAt: { gte: since } }, select: { employeeId: true } })).map((n) => n.employeeId),
  );
  const targets = visible.filter((v) => !recent.has(v.id)).map((v) => v.id);
  // Name the problems of this kind from each person's most recent report that had any (within the last two weeks).
  const recentReports = await prisma.deviceReport.findMany({
    where: { employeeId: { in: targets }, date: { gte: new Date(Date.now() - 14 * 86_400_000) } },
    orderBy: { date: 'desc' },
    select: { employeeId: true, issues: true },
  });
  const issuesOf = new Map<string, string[]>();
  for (const r of recentReports) {
    const own = r.issues.filter((i) => DEVICE_ISSUES[i as DeviceIssue]?.kind === input.kind);
    if (own.length && !issuesOf.has(r.employeeId)) issuesOf.set(r.employeeId, own);
  }
  const msg = MESSAGE[input.kind];
  await prisma.notification.createMany({
    data: targets.map((employeeId) => {
      const list = (issuesOf.get(employeeId) ?? []).map((i) => DEVICE_ISSUES[i as DeviceIssue].label);
      return {
        companyId: auth.companyId,
        employeeId,
        kind: KIND[input.kind],
        title: msg.title,
        body: list.length ? `${msg.lead} To fix: ${list.join('; ')}.` : msg.lead,
        createdById,
      };
    }),
  });
  return { sent: targets.length, skipped: new Set(input.employeeIds).size - targets.length };
}
