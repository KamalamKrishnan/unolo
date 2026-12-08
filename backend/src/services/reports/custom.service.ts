import { Prisma } from '../../generated/prisma/client.js';
import {
  hasPermission,
  MODULE_LABELS,
  rangeDays,
  reportDef,
  type CustomReportDownloadQuery,
  type CustomReportDTO,
  type CustomReportInput,
  type CustomReportsDTO,
  type RangePreset,
  type ReportFilters,
  type ReportFolderInput,
  type ReportFormat,
  type ReportKey,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, forbidden, notFound, validationError } from '../../utils/errors.js';
import { canRunReport, runnableDef, runReport } from './reports.service.js';

/**
 * Custom reports: a catalogue report with chosen columns, filters and default period, kept in folders.
 * They are shared by the company (a download always runs with the caller's own permissions and scope);
 * only reports the caller can run are listed. Creating needs reports:create; changing or deleting
 * someone else's report needs reports:edit / reports:delete. Folders: reports:edit to add, rename and
 * reorder, reports:delete to delete (their reports move to Uncategorised).
 */

const can = (auth: AuthContext, p: 'reports:edit' | 'reports:delete' | 'reports:create') => hasPermission(auth.session.user.permissions, p);

export function filtersOf(json: Prisma.JsonValue): ReportFilters {
  const o = (json && typeof json === 'object' && !Array.isArray(json) ? json : {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return { teamId: list(o.teamId), employeeId: list(o.employeeId), status: list(o.status) };
}

type Row = Prisma.CustomReportGetPayload<object>;

async function userNames(ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map<string, string>();
  return new Map((await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
}

function toDTO(auth: AuthContext, r: Row, names: Map<string, string>, scheduled: Set<string>): CustomReportDTO {
  const def = reportDef(r.reportKey);
  const f = filtersOf(r.filters);
  const mine = r.createdById === auth.userId;
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    folderId: r.folderId,
    report: r.reportKey as ReportKey,
    reportTitle: def?.title ?? r.reportKey,
    moduleLabel: def ? MODULE_LABELS[def.module] : '',
    columns: r.columns,
    ...f,
    range: r.rangePreset as RangePreset,
    format: r.format as ReportFormat,
    createdBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
    updatedAt: r.updatedAt.toISOString(),
    scheduledByMe: scheduled.has(r.id),
    canEdit: !auth.apiKeyId && ((mine && can(auth, 'reports:create')) || can(auth, 'reports:edit')),
    canDelete: !auth.apiKeyId && ((mine && can(auth, 'reports:create')) || can(auth, 'reports:delete')),
    canRun: !!def && canRunReport(auth, def),
  };
}

export async function listCustomReports(auth: AuthContext): Promise<CustomReportsDTO> {
  const [folders, rows, mySchedules] = await Promise.all([
    prisma.reportFolder.findMany({ where: { companyId: auth.companyId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.customReport.findMany({ where: { companyId: auth.companyId }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    prisma.reportSchedule.findMany({ where: { companyId: auth.companyId, ownerId: auth.userId, customReportId: { not: null } }, select: { customReportId: true } }),
  ]);
  // Reports on modules the caller can't use are not listed.
  const visible = rows.filter((r) => {
    const def = reportDef(r.reportKey);
    return !!def && canRunReport(auth, def);
  });
  const names = await userNames(visible.map((r) => r.createdById));
  const scheduled = new Set(mySchedules.map((s) => s.customReportId!));
  const counts = new Map<string, number>();
  for (const r of visible) if (r.folderId) counts.set(r.folderId, (counts.get(r.folderId) ?? 0) + 1);
  return {
    folders: folders.map((f) => ({ id: f.id, name: f.name, sortOrder: f.sortOrder, reportCount: counts.get(f.id) ?? 0 })),
    reports: visible.map((r) => toDTO(auth, r, names, scheduled)),
  };
}

async function findReport(auth: AuthContext, id: string) {
  const r = await prisma.customReport.findFirst({ where: { id, companyId: auth.companyId } });
  const def = r && reportDef(r.reportKey);
  if (!r || !def || !canRunReport(auth, def)) throw notFound('Custom report not found.');
  return r;
}

async function checkFolder(auth: AuthContext, folderId: string | null) {
  if (folderId && !(await prisma.reportFolder.findFirst({ where: { id: folderId, companyId: auth.companyId }, select: { id: true } }))) throw validationError({ folderId: 'Choose a folder from the list' });
}

const duplicateName = (e: unknown, field: string, message: string) => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return validationError({ [field]: message });
  return e;
};

const dataOf = (input: CustomReportInput) => ({
  name: input.name,
  description: input.description,
  folderId: input.folderId,
  reportKey: input.report,
  columns: input.columns,
  filters: { teamId: input.teamId, employeeId: input.employeeId, status: input.status },
  rangePreset: input.range,
  format: input.format,
});

async function one(auth: AuthContext, id: string) {
  const r = await findReport(auth, id);
  const names = await userNames([r.createdById]);
  const scheduled = await prisma.reportSchedule.count({ where: { ownerId: auth.userId, customReportId: id } });
  return toDTO(auth, r, names, new Set(scheduled ? [id] : []));
}

export async function createCustomReport(auth: AuthContext, input: CustomReportInput) {
  runnableDef(auth, input.report);
  await checkFolder(auth, input.folderId);
  try {
    const r = await prisma.customReport.create({ data: { companyId: auth.companyId, ...dataOf(input), createdById: auth.userId, updatedById: auth.userId } });
    return one(auth, r.id);
  } catch (e) {
    throw duplicateName(e, 'name', 'A custom report with this name already exists');
  }
}

function assertCanEdit(auth: AuthContext, r: Row) {
  if (!((r.createdById === auth.userId && can(auth, 'reports:create')) || can(auth, 'reports:edit'))) throw forbidden('Only its creator or someone who can edit reports can change this report.');
}

export async function updateCustomReport(auth: AuthContext, id: string, input: CustomReportInput) {
  const r = await findReport(auth, id);
  assertCanEdit(auth, r);
  runnableDef(auth, input.report);
  await checkFolder(auth, input.folderId);
  try {
    await prisma.customReport.update({ where: { id }, data: { ...dataOf(input), updatedById: auth.userId } });
  } catch (e) {
    throw duplicateName(e, 'name', 'A custom report with this name already exists');
  }
  return one(auth, id);
}

export async function moveCustomReport(auth: AuthContext, id: string, folderId: string | null) {
  const r = await findReport(auth, id);
  assertCanEdit(auth, r);
  await checkFolder(auth, folderId);
  await prisma.customReport.update({ where: { id }, data: { folderId, updatedById: auth.userId } });
  return one(auth, id);
}

/** Deleting a custom report also deletes the schedules that run it. */
export async function deleteCustomReport(auth: AuthContext, id: string) {
  const r = await findReport(auth, id);
  if (!((r.createdById === auth.userId && can(auth, 'reports:create')) || can(auth, 'reports:delete'))) throw forbidden('Only its creator or someone who can delete reports can delete this report.');
  const schedules = await prisma.reportSchedule.count({ where: { customReportId: id } });
  await prisma.customReport.delete({ where: { id } });
  return { name: r.name, schedules };
}

/** Runs a saved report for a period, with its columns and filters, as the caller. */
export async function runCustomReport(auth: AuthContext, id: string, q: CustomReportDownloadQuery) {
  const r = await findReport(auth, id);
  const def = runnableDef(auth, r.reportKey);
  if (def.dateMode === 'range' && rangeDays(q.from, q.to) > def.maxDays) throw validationError({ to: `Choose at most ${def.maxDays} days for this report` });
  const result = await runReport(auth, r.reportKey, { from: q.from, to: q.to, ...filtersOf(r.filters) }, r.columns);
  return { report: r, result, format: (q.format ?? r.format) as ReportFormat };
}

/* ---------------- Folders ---------------- */

export async function createFolder(auth: AuthContext, input: ReportFolderInput) {
  const max = await prisma.reportFolder.aggregate({ where: { companyId: auth.companyId }, _max: { sortOrder: true } });
  try {
    const f = await prisma.reportFolder.create({ data: { companyId: auth.companyId, name: input.name, sortOrder: (max._max.sortOrder ?? -1) + 1, createdById: auth.userId } });
    return { id: f.id, name: f.name, sortOrder: f.sortOrder, reportCount: 0 };
  } catch (e) {
    throw duplicateName(e, 'name', 'A folder with this name already exists');
  }
}

async function folder(auth: AuthContext, id: string) {
  const f = await prisma.reportFolder.findFirst({ where: { id, companyId: auth.companyId } });
  if (!f) throw notFound('Folder not found.');
  return f;
}

export async function renameFolder(auth: AuthContext, id: string, input: ReportFolderInput) {
  await folder(auth, id);
  try {
    const f = await prisma.reportFolder.update({ where: { id }, data: { name: input.name } });
    return { id: f.id, name: f.name, sortOrder: f.sortOrder };
  } catch (e) {
    throw duplicateName(e, 'name', 'A folder with this name already exists');
  }
}

/** Sets the folder order; `ids` must list every folder of the company once. */
export async function reorderFolders(auth: AuthContext, ids: string[]) {
  const all = await prisma.reportFolder.findMany({ where: { companyId: auth.companyId }, select: { id: true } });
  const known = new Set(all.map((f) => f.id));
  if (ids.length !== all.length || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) throw badRequest('List every folder once to reorder them.');
  await prisma.$transaction(ids.map((id, i) => prisma.reportFolder.update({ where: { id }, data: { sortOrder: i } })));
  return { ok: true };
}

export async function deleteFolder(auth: AuthContext, id: string) {
  const f = await folder(auth, id);
  const moved = await prisma.customReport.count({ where: { folderId: id } });
  await prisma.reportFolder.delete({ where: { id } });
  return { name: f.name, moved };
}

