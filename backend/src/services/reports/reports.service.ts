import {
  hasPermission,
  reportDef,
  REPORTS,
  type ModuleKey,
  type Permission,
  type ReportColumnDef,
  type ReportDef,
  type ReportFilters,
  type ReportFormat,
  type ReportKey,
  type ReportOptionsDTO,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, forbidden, notFound } from '../../utils/errors.js';
import { toCsv } from '../../utils/csv.js';
import { localDateKey } from '../../utils/dates.js';
import { toXlsx, XLSX_MIME } from '../../utils/xlsx.js';
import { companyTz, employeeRef, employeeScope } from '../attendance/engine.js';
import { GENERATORS, type Value } from './generators.js';

/**
 * Report catalogue, running and rendering. Every report needs reports:view (export to download) and the
 * source module's view permission, with both modules enabled; rows follow the caller's data scope.
 */

const allowed = (auth: AuthContext, p: Permission) => hasPermission(auth.session.user.permissions, p) && auth.session.company.enabledModules.includes(p.split(':')[0] as ModuleKey);

/** Shown in the catalogue: the caller can see the source module (unavailable reports included, with their reason). */
export const canSeeReport = (auth: AuthContext, def: ReportDef) => allowed(auth, 'reports:view') && allowed(auth, `${def.module}:view`);
export const canRunReport = (auth: AuthContext, def: ReportDef) => !def.unavailable && canSeeReport(auth, def);

export const catalogue = (auth: AuthContext): ReportDef[] => REPORTS.filter((d) => canSeeReport(auth, d));

/** The report, if the caller may run it; otherwise 400 (unknown or unavailable) or 403. */
export function runnableDef(auth: AuthContext, key: string): ReportDef {
  const def = reportDef(key);
  if (!def) throw notFound('Report not found.');
  if (def.unavailable) throw badRequest(def.unavailable);
  if (!canRunReport(auth, def)) throw forbidden('You do not have access to this report.');
  return def;
}

export async function reportOptions(auth: AuthContext): Promise<ReportOptionsDTO> {
  const [teams, employees, tz] = await Promise.all([
    prisma.team.findMany({ where: { companyId: auth.companyId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.employee.findMany({
      where: employeeScope(auth),
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
      select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, active: true },
    }),
    companyTz(auth.companyId),
  ]);
  return {
    teams,
    employees: employees.map((e) => ({ ...employeeRef(e), active: e.active })),
    today: localDateKey(new Date(), tz),
    // No mail provider is integrated: finished schedules are kept in their run history instead.
    emailDelivery: false,
  };
}

export interface ReportResult {
  def: ReportDef;
  columns: ReportColumnDef[];
  rows: Value[][];
  from: string;
  to: string;
}

/** Runs a report as the caller. `columns` (custom reports) picks and orders the output columns. */
export async function runReport(auth: AuthContext, key: string, p: ReportFilters & { from: string; to: string }, columns?: string[]): Promise<ReportResult> {
  const def = runnableDef(auth, key);
  const generate = GENERATORS[def.key as ReportKey];
  if (!generate) throw badRequest('This report is not available.');
  // As-of reports use one date: the end of the chosen period.
  const from = def.dateMode === 'asOf' ? p.to : p.from;
  const rows = await generate({ auth, tz: await companyTz(auth.companyId), from, to: p.to, teamId: p.teamId, employeeId: p.employeeId, status: p.status });
  const cols = columns?.length ? columns.map((k) => def.columns.find((c) => c.key === k)).filter((c): c is ReportColumnDef => !!c) : def.columns;
  return { def, columns: cols, rows: rows.map((r) => cols.map((c) => r[c.key] ?? null)), from, to: p.to };
}

const csvValue = (type: ReportColumnDef['type'], v: Value) => (v === null ? '' : type === 'hours' && typeof v === 'number' ? v.toFixed(2) : v);

export function renderReport(sheetTitle: string, r: ReportResult, format: ReportFormat): { body: Buffer; mime: string } {
  if (format === 'csv')
    return {
      body: Buffer.from(
        toCsv(
          r.columns.map((c) => c.header),
          r.rows.map((row) => row.map((v, i) => csvValue(r.columns[i]!.type, v))),
        ),
        'utf8',
      ),
      mime: 'text/csv; charset=utf-8',
    };
  return { body: toXlsx(sheetTitle, r.columns, r.rows), mime: XLSX_MIME };
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'report';

/** ASCII-only file name, e.g. "attendance-details-2026-12-01-to-2026-12-07.xlsx". */
export const reportFileName = (base: string, r: Pick<ReportResult, 'def' | 'from' | 'to'>, format: ReportFormat) =>
  `${slug(base)}-${r.def.dateMode === 'asOf' ? `as-of-${r.to}` : `${r.from}-to-${r.to}`}.${format}`;
