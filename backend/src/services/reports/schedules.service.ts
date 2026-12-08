import type { Prisma } from '../../generated/prisma/client.js';
import {
  hasPermission,
  presetRange,
  RANGE_PRESET_DAYS,
  REPORT_RUN_RETENTION_DAYS,
  reportDef,
  type RangePreset,
  type ReportFormat,
  type ReportKey,
  type ReportRunDTO,
  type ReportRunStatus,
  type ReportScheduleDTO,
  type ReportScheduleInput,
  type ScheduleFrequency,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { AppError, forbidden, notFound, validationError } from '../../utils/errors.js';
import { addDays, dbDate, keyOfDbDate, localDateKey, weekday, zonedTimeToUtc } from '../../utils/dates.js';
import { logger } from '../../utils/logger.js';
import { loadSessionUser, toSessionDTO } from '../auth.service.js';
import { companyTz } from '../attendance/engine.js';
import { filtersOf } from './custom.service.js';
import { canRunReport, renderReport, reportFileName, runnableDef, runReport } from './reports.service.js';

/**
 * Scheduled reports. A schedule belongs to the user who created it and runs as that user, with their
 * permissions and data scope at run time (a deactivated owner or a lost permission fails the run).
 * Users see and manage their own schedules; all-scope users with reports:edit see and manage everyone's.
 * Each run covers its period preset relative to the run date (company time) and keeps the file for
 * REPORT_RUN_RETENTION_DAYS. No mail provider is integrated, so files are downloaded from the run history.
 */

/* ------------------------------------------------------------------ */
/* Timetable                                                           */
/* ------------------------------------------------------------------ */

interface Timetable {
  frequency: string;
  weekday: number | null;
  monthDay: number | null;
  time: string;
}

const lastDayOfMonth = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
};

function runsOn(t: Timetable, day: string) {
  if (t.frequency === 'weekly') return weekday(day) === t.weekday;
  if (t.frequency === 'monthly') return Number(day.slice(8, 10)) === Math.min(t.monthDay ?? 1, lastDayOfMonth(day));
  return true;
}

/** The first run strictly after `after`, at the schedule's time in the company's time zone. */
export function nextRunAfter(t: Timetable, tz: string, after: Date): Date {
  const start = localDateKey(after, tz);
  for (let i = 0; i <= 62; i++) {
    const day = addDays(start, i);
    if (!runsOn(t, day)) continue;
    const at = zonedTimeToUtc(day, t.time, tz);
    if (at > after) return at;
  }
  throw new Error('No run date within two months');
}

/* ------------------------------------------------------------------ */
/* DTOs and access                                                     */
/* ------------------------------------------------------------------ */

const scheduleInclude = {
  owner: { select: { name: true } },
  customReport: { select: { id: true, name: true, reportKey: true } },
  runs: { orderBy: { startedAt: 'desc' }, take: 1, select: { id: true, status: true, startedAt: true, error: true } },
} satisfies Prisma.ReportScheduleInclude;
type ScheduleRow = Prisma.ReportScheduleGetPayload<{ include: typeof scheduleInclude }>;

const seesAll = (auth: AuthContext) => auth.session.user.scope === 'all' && hasPermission(auth.session.user.permissions, 'reports:edit');
const canManage = (auth: AuthContext, s: { ownerId: string }) => !auth.apiKeyId && (s.ownerId === auth.userId || seesAll(auth));
const keyOf = (s: { reportKey: string | null; customReport: { reportKey: string } | null }) => (s.customReport?.reportKey ?? s.reportKey ?? '') as ReportKey;

function toDTO(auth: AuthContext, s: ScheduleRow): ReportScheduleDTO {
  const key = keyOf(s);
  const last = s.runs[0];
  return {
    id: s.id,
    name: s.name,
    report: key,
    reportTitle: reportDef(key)?.title ?? key,
    customReport: s.customReport ? { id: s.customReport.id, name: s.customReport.name } : null,
    ...filtersOf(s.filters),
    range: s.rangePreset as RangePreset,
    format: s.format as ReportFormat,
    frequency: s.frequency as ScheduleFrequency,
    weekday: s.weekday,
    monthDay: s.monthDay,
    time: s.time,
    active: s.active,
    nextRunAt: s.nextRunAt?.toISOString() ?? null,
    lastRun: last ? { id: last.id, status: last.status as ReportRunStatus, startedAt: last.startedAt.toISOString(), error: last.error } : null,
    owner: s.owner.name,
    canManage: canManage(auth, s),
  };
}

const visibleWhere = (auth: AuthContext): Prisma.ReportScheduleWhereInput => ({ companyId: auth.companyId, ...(seesAll(auth) ? {} : { ownerId: auth.userId }) });

export async function listSchedules(auth: AuthContext): Promise<ReportScheduleDTO[]> {
  const rows = await prisma.reportSchedule.findMany({ where: visibleWhere(auth), include: scheduleInclude, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  return rows.map((s) => toDTO(auth, s));
}

async function findSchedule(auth: AuthContext, id: string) {
  const s = await prisma.reportSchedule.findFirst({ where: { ...visibleWhere(auth), id }, include: scheduleInclude });
  if (!s) throw notFound('Schedule not found.');
  return s;
}

async function managed(auth: AuthContext, id: string) {
  const s = await findSchedule(auth, id);
  if (!canManage(auth, s)) throw forbidden('Only its owner can change this schedule.');
  return s;
}

/** Checks the source (a report the caller can run, or a custom report they can see) and returns the data to store. */
async function dataOf(auth: AuthContext, input: ReportScheduleInput, tz: string) {
  if (input.customReportId) {
    const c = await prisma.customReport.findFirst({ where: { id: input.customReportId, companyId: auth.companyId }, select: { reportKey: true } });
    const def = c && reportDef(c.reportKey);
    if (!def || !canRunReport(auth, def)) throw validationError({ report: 'Choose a report from the list' });
    if (def.dateMode === 'range' && RANGE_PRESET_DAYS[input.range] > def.maxDays)
      throw validationError({ range: `This report covers at most ${def.maxDays} days; choose a shorter period` });
  } else runnableDef(auth, input.report!);
  return {
    name: input.name,
    reportKey: input.customReportId ? null : input.report,
    customReportId: input.customReportId,
    filters: input.customReportId ? { teamId: [], employeeId: [], status: [] } : { teamId: input.teamId, employeeId: input.employeeId, status: input.status },
    rangePreset: input.range,
    format: input.format,
    frequency: input.frequency,
    weekday: input.frequency === 'weekly' ? input.weekday : null,
    monthDay: input.frequency === 'monthly' ? input.monthDay : null,
    time: input.time,
    active: input.active,
    nextRunAt: input.active ? nextRunAfter(input, tz, new Date()) : null,
  };
}

export async function createSchedule(auth: AuthContext, input: ReportScheduleInput) {
  const tz = await companyTz(auth.companyId);
  const s = await prisma.reportSchedule.create({ data: { companyId: auth.companyId, ownerId: auth.userId, ...(await dataOf(auth, input, tz)) }, include: scheduleInclude });
  return toDTO(auth, s);
}

export async function updateSchedule(auth: AuthContext, id: string, input: ReportScheduleInput) {
  await managed(auth, id);
  const tz = await companyTz(auth.companyId);
  const s = await prisma.reportSchedule.update({ where: { id }, data: await dataOf(auth, input, tz), include: scheduleInclude });
  return toDTO(auth, s);
}

export async function setScheduleActive(auth: AuthContext, id: string, active: boolean) {
  const cur = await managed(auth, id);
  const tz = await companyTz(auth.companyId);
  const s = await prisma.reportSchedule.update({ where: { id }, data: { active, nextRunAt: active ? nextRunAfter(cur, tz, new Date()) : null }, include: scheduleInclude });
  return toDTO(auth, s);
}

export async function deleteSchedule(auth: AuthContext, id: string) {
  const s = await managed(auth, id);
  await prisma.reportSchedule.delete({ where: { id } });
  return { name: s.name };
}

/* ------------------------------------------------------------------ */
/* Runs                                                                */
/* ------------------------------------------------------------------ */

const runSelect = { id: true, trigger: true, status: true, fromDate: true, toDate: true, startedAt: true, finishedAt: true, rowCount: true, fileName: true, size: true, error: true, expiresAt: true } as const;
type RunRow = Prisma.ReportRunGetPayload<{ select: typeof runSelect }>;

const runDTO = (r: RunRow, now = new Date()): ReportRunDTO => ({
  id: r.id,
  trigger: r.trigger as ReportRunDTO['trigger'],
  status: r.status as ReportRunStatus,
  from: keyOfDbDate(r.fromDate),
  to: keyOfDbDate(r.toDate),
  startedAt: r.startedAt.toISOString(),
  finishedAt: r.finishedAt?.toISOString() ?? null,
  rowCount: r.rowCount,
  fileName: r.fileName,
  size: r.size,
  error: r.error,
  downloadable: r.status === 'succeeded' && !!r.expiresAt && r.expiresAt > now,
});

export async function listRuns(auth: AuthContext, id: string): Promise<ReportRunDTO[]> {
  await findSchedule(auth, id);
  const rows = await prisma.reportRun.findMany({ where: { scheduleId: id }, orderBy: { startedAt: 'desc' }, take: 50, select: runSelect });
  return rows.map((r) => runDTO(r));
}

export async function runFile(auth: AuthContext, scheduleId: string, runId: string) {
  await findSchedule(auth, scheduleId);
  const r = await prisma.reportRun.findFirst({ where: { id: runId, scheduleId }, select: { content: true, fileName: true, mime: true, expiresAt: true, status: true } });
  if (!r || r.status !== 'succeeded') throw notFound('File not found.');
  if (!r.content || !r.expiresAt || r.expiresAt <= new Date()) throw new AppError(410, 'GONE', `Files are kept for ${REPORT_RUN_RETENTION_DAYS} days. Run the schedule again for a new file.`);
  return { content: Buffer.from(r.content), fileName: r.fileName ?? 'report', mime: r.mime ?? 'application/octet-stream' };
}

type Executable = Prisma.ReportScheduleGetPayload<{ include: { customReport: true } }>;

/** Builds the owner's context as of now (deactivation and role changes apply). */
async function ownerAuth(s: Executable): Promise<AuthContext> {
  const user = await loadSessionUser(s.ownerId);
  if (!user || user.deletedAt || !user.active || user.companyId !== s.companyId) throw new AppError(400, 'OWNER_INACTIVE', 'The owner of this schedule can no longer sign in.');
  const auth: AuthContext = { userId: user.id, companyId: user.companyId, session: toSessionDTO(user) };
  if (!hasPermission(auth.session.user.permissions, 'reports:export')) throw new AppError(403, 'FORBIDDEN', 'The owner of this schedule can no longer download reports.');
  return auth;
}

/** Runs a schedule now and records the run (also on failure). */
export async function executeSchedule(s: Executable, trigger: 'schedule' | 'manual', now = new Date()): Promise<ReportRunDTO> {
  const tz = await companyTz(s.companyId);
  const { from, to } = presetRange(s.rangePreset as RangePreset, localDateKey(now, tz));
  const run = await prisma.reportRun.create({ data: { companyId: s.companyId, scheduleId: s.id, trigger, status: 'running', fromDate: dbDate(from), toDate: dbDate(to), startedAt: now }, select: { id: true } });
  try {
    const auth = await ownerAuth(s);
    const key = s.customReport?.reportKey ?? s.reportKey!;
    const filters = s.customReport ? filtersOf(s.customReport.filters) : filtersOf(s.filters);
    const result = await runReport(auth, key, { from, to, ...filters }, s.customReport?.columns);
    const format = s.format as ReportFormat;
    const file = renderReport(s.customReport?.name ?? result.def.title, result, format);
    const done = await prisma.reportRun.update({
      where: { id: run.id },
      data: {
        status: 'succeeded',
        finishedAt: new Date(),
        rowCount: result.rows.length,
        fileName: reportFileName(s.name, result, format),
        mime: file.mime,
        size: file.body.length,
        content: new Uint8Array(file.body),
        expiresAt: new Date(now.getTime() + REPORT_RUN_RETENTION_DAYS * 86_400_000),
      },
      select: runSelect,
    });
    return runDTO(done);
  } catch (err) {
    const message = err instanceof AppError ? err.message : 'The report could not be generated.';
    if (!(err instanceof AppError)) logger.error({ err, scheduleId: s.id }, 'scheduled report failed');
    const failed = await prisma.reportRun.update({ where: { id: run.id }, data: { status: 'failed', finishedAt: new Date(), error: message.slice(0, 500) }, select: runSelect });
    return runDTO(failed);
  }
}

export async function runScheduleNow(auth: AuthContext, id: string) {
  await managed(auth, id);
  const s = await prisma.reportSchedule.findUniqueOrThrow({ where: { id }, include: { customReport: true } });
  return executeSchedule(s, 'manual');
}

/**
 * Runs schedules that are due. Each one is claimed by moving its nextRunAt forward with a conditional
 * update, so several API processes never run the same occurrence twice. Missed occurrences (the API was
 * down) run once, then the timetable continues from now.
 */
export async function runDueSchedules(now = new Date()) {
  const due = await prisma.reportSchedule.findMany({ where: { active: true, nextRunAt: { lte: now } }, include: { customReport: true }, orderBy: { nextRunAt: 'asc' }, take: 20 });
  let ran = 0;
  for (const s of due) {
    const tz = await companyTz(s.companyId);
    const claimed = await prisma.reportSchedule.updateMany({ where: { id: s.id, active: true, nextRunAt: s.nextRunAt }, data: { nextRunAt: nextRunAfter(s, tz, now) } });
    if (claimed.count !== 1) continue;
    await executeSchedule(s, 'schedule', now);
    ran++;
  }
  return ran;
}

/** Drops expired files (the run record stays) and fails runs left "running" by a crash. */
export async function cleanUpRuns(now = new Date()) {
  const [expired, stale] = await Promise.all([
    prisma.reportRun.updateMany({ where: { expiresAt: { lte: now }, content: { not: null } }, data: { content: null } }),
    prisma.reportRun.updateMany({ where: { status: 'running', startedAt: { lt: new Date(now.getTime() - 60 * 60_000) } }, data: { status: 'failed', finishedAt: now, error: 'The run was interrupted. Run the schedule again.' } }),
  ]);
  return { expired: expired.count, stale: stale.count };
}

let timer: NodeJS.Timeout | null = null;
let busy = false;

/** Checks for due schedules every minute in the API process. */
export function startReportScheduler(intervalMs = 60_000) {
  if (timer) return;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await runDueSchedules();
      await cleanUpRuns();
    } catch (err) {
      logger.error({ err }, 'report scheduler tick failed');
    } finally {
      busy = false;
    }
  };
  timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
}

export function stopReportScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
