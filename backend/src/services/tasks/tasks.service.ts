import { Prisma } from '../../generated/prisma/client.js';
import {
  TASK_ASSIGNEE_LABELS,
  TASK_FILE_FIELD_TYPES,
  TASK_FILE_PURPOSE,
  TASK_SOURCE_LABELS,
  TASK_STATUS_LABELS,
  validateTaskValues,
  type Paginated,
  type TaskAssigneeType,
  type TaskBulkResult,
  type TaskCompleteInput,
  type TaskDetailDTO,
  type TaskDTO,
  type TaskFormOptionsDTO,
  type TaskInputParsed,
  type TaskQuery,
  type TaskReassignInput,
  type TaskRescheduleInput,
  type TaskSource,
  type TaskStartInput,
  type TaskStatus,
  type TaskTemplateSections,
  type TaskValues,
  type ClientPickDTO,
  type StoredFileDTO,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, conflict, forbidden, notFound, validationError } from '../../utils/errors.js';
import { localDayBounds, localDateKey, localTime, minutesBetween, zonedTimeToUtc } from '../../utils/dates.js';
import { toCsv } from '../../utils/csv.js';
import { companyTz, employeeRef, employeeScope } from '../attendance/engine.js';
import { moment } from '../dashboard/live.service.js';
import { tasksAssigned } from '../notifications/events.js';
import { filesOf, setAttachedFiles } from '../files/files.service.js';
import { clientScope } from '../clients/clients.service.js';

/** Upper bound for one CSV export. */
export const TASK_CSV_LIMIT = 10_000;
/** Field events may be stamped a little ahead of the server clock (phone clock drift). */
const CLOCK_SKEW_MS = 5 * 60_000;

/* ------------------------------------------------------------------ */
/* Scope                                                               */
/* ------------------------------------------------------------------ */

/**
 * All-scope callers see every task in the company. Own-scope callers see tasks of the employees
 * they may see (themselves and their reports) plus open team tasks for their own team.
 */
export async function taskScope(auth: AuthContext): Promise<{ all: boolean; employeeIds: string[]; ownTeamId: string | null; where: Prisma.TaskWhereInput }> {
  const base: Prisma.TaskWhereInput = { companyId: auth.companyId, deletedAt: null };
  if (auth.session.user.scope === 'all') return { all: true, employeeIds: [], ownTeamId: null, where: base };
  const people = await prisma.employee.findMany({ where: employeeScope(auth), select: { id: true, userId: true, teamId: true } });
  const ownTeamId = people.find((p) => p.userId === auth.userId)?.teamId ?? null;
  const employeeIds = people.map((p) => p.id);
  const or: Prisma.TaskWhereInput[] = [{ employeeId: { in: employeeIds } }];
  if (ownTeamId) or.push({ employeeId: null, teamId: ownTeamId });
  return { all: false, employeeIds, ownTeamId, where: { ...base, OR: or } };
}

/** Shown status at `now`. */
export const statusOf = (t: { status: string; scheduledStart: Date }, now: Date): TaskStatus =>
  t.status === 'not_started' ? (t.scheduledStart < now ? 'delayed' : 'not_started') : (t.status as TaskStatus);

export function statusWhere(status: TaskStatus | 'all', now: Date): Prisma.TaskWhereInput {
  switch (status) {
    case 'all':
      return {};
    case 'delayed':
      return { status: 'not_started', scheduledStart: { lt: now } };
    case 'not_started':
      return { status: 'not_started', scheduledStart: { gte: now } };
    default:
      return { status };
  }
}

function searchWhere(search: string): Prisma.TaskWhereInput[] {
  return search
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .map((t) => ({
      OR: [
        { employee: { OR: [{ firstName: { contains: t, mode: 'insensitive' } }, { lastName: { contains: t, mode: 'insensitive' } }, { internalId: { contains: t, mode: 'insensitive' } }] } },
        { internalId: { contains: t, mode: 'insensitive' } },
        { template: { name: { contains: t, mode: 'insensitive' } } },
        { address: { contains: t, mode: 'insensitive' } },
        { client: { name: { contains: t, mode: 'insensitive' } } },
      ],
    }));
}

export async function listWhere(auth: AuthContext, q: Omit<TaskQuery, 'page' | 'pageSize'>, now: Date, tz: string): Promise<Prisma.TaskWhereInput> {
  const scope = await taskScope(auth);
  const and: Prisma.TaskWhereInput[] = [
    scope.where,
    { scheduledStart: { gte: localDayBounds(q.from, tz).start, lt: localDayBounds(q.to, tz).end } },
    statusWhere(q.status, now),
    ...searchWhere(q.search),
  ];
  if (q.teamId.length) and.push({ OR: [{ teamId: { in: q.teamId } }, { employee: { teamId: { in: q.teamId } } }] });
  if (q.templateId.length) and.push({ templateId: { in: q.templateId } });
  return { AND: and };
}

/* ------------------------------------------------------------------ */
/* DTOs                                                                */
/* ------------------------------------------------------------------ */

export const taskInclude = {
  template: { select: { id: true, name: true, sections: true } },
  team: { select: { id: true, name: true } },
  client: { select: { id: true, name: true } },
  employee: { select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, userId: true, teamId: true, team: { select: { id: true, name: true } } } },
} satisfies Prisma.TaskInclude;
type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

async function userNames(ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map<string, string>();
  return new Map((await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
}

const valueCount = (v: Prisma.JsonValue) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).length : 0);

function toDTO(r: TaskRow, tz: string, now: Date, names: Map<string, string>): TaskDTO {
  return {
    id: r.id,
    template: r.template ? { id: r.template.id, name: r.template.name } : null,
    status: statusOf(r, now),
    assigneeType: r.assigneeType as TaskAssigneeType,
    employee: r.employee ? employeeRef(r.employee) : null,
    team: r.team ?? r.employee?.team ?? null,
    date: localDateKey(r.scheduledStart, tz),
    startTime: localTime(r.scheduledStart, tz),
    endTime: localTime(r.scheduledEnd, tz),
    scheduledStart: r.scheduledStart.toISOString(),
    scheduledEnd: r.scheduledEnd.toISOString(),
    startedAt: r.startedAt ? moment(r.startedAt, tz) : null,
    completedAt: r.completedAt ? moment(r.completedAt, tz) : null,
    startDelayMinutes: r.startedAt && r.startedAt > r.scheduledStart ? minutesBetween(r.scheduledStart, r.startedAt) : null,
    durationMinutes: r.startedAt && r.completedAt ? minutesBetween(r.startedAt, r.completedAt) : null,
    client: r.client,
    address: r.address,
    lat: r.lat,
    lng: r.lng,
    notes: r.notes,
    internalId: r.internalId,
    source: r.source as TaskSource,
    valueCount: valueCount(r.values),
    createdBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
    createdAt: r.createdAt.toISOString(),
    updatedBy: r.updatedById ? (names.get(r.updatedById) ?? null) : null,
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function toDTOs(rows: TaskRow[], tz: string) {
  const names = await userNames(rows.flatMap((r) => [r.createdById, r.updatedById]));
  const now = new Date();
  return rows.map((r) => toDTO(r, tz, now, names));
}

const sectionsOf = (r: TaskRow): TaskTemplateSections => (r.template?.sections as TaskTemplateSections | undefined) ?? [];

/** Image/file field values are stored-file ids; resolves them to the task's attached files. */
async function filesByField(r: TaskRow): Promise<Record<string, StoredFileDTO[]>> {
  const fileFields = sectionsOf(r).flatMap((s) => s.fields).filter((f) => TASK_FILE_FIELD_TYPES.includes(f.type));
  if (!fileFields.length) return {};
  const attached = new Map(((await filesOf('task', [r.id])).get(r.id) ?? []).map((f) => [f.id, f]));
  const values = (r.values ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    fileFields.map((f) => [f.id, (Array.isArray(values[f.id]) ? (values[f.id] as string[]) : []).map((id) => attached.get(id)).filter((x): x is StoredFileDTO => !!x)]),
  );
}

async function detailDTO(r: TaskRow, tz: string): Promise<TaskDetailDTO> {
  const [dto] = await toDTOs([r], tz);
  return { ...dto!, sections: sectionsOf(r), values: (r.values ?? {}) as TaskValues, files: await filesByField(r), editable: r.status === 'not_started' };
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

export async function listTasks(auth: AuthContext, q: TaskQuery): Promise<Paginated<TaskDTO>> {
  const tz = await companyTz(auth.companyId);
  const where = await listWhere(auth, q, new Date(), tz);
  const [total, rows] = await prisma.$transaction([
    prisma.task.count({ where }),
    // Agenda order: earliest scheduled first.
    prisma.task.findMany({ where, include: taskInclude, orderBy: [{ scheduledStart: 'asc' }, { id: 'asc' }], skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: await toDTOs(rows, tz), total, page: q.page, pageSize: q.pageSize };
}

async function findInScope(auth: AuthContext, id: string) {
  const scope = await taskScope(auth);
  const row = await prisma.task.findFirst({ where: { ...scope.where, id }, include: taskInclude });
  if (!row) throw notFound('Task not found.');
  return row;
}

export async function getTask(auth: AuthContext, id: string) {
  return detailDTO(await findInScope(auth, id), await companyTz(auth.companyId));
}

export async function formOptions(auth: AuthContext): Promise<TaskFormOptionsDTO> {
  const scope = await taskScope(auth);
  const [templates, teams] = await Promise.all([
    prisma.taskTemplate.findMany({ where: { companyId: auth.companyId, active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, teamIds: true } }),
    // Own-scope users may only assign to their own team (none if they have no team).
    scope.all || scope.ownTeamId
      ? prisma.team.findMany({ where: { companyId: auth.companyId, ...(scope.all ? {} : { id: scope.ownTeamId! }) }, orderBy: { name: 'asc' }, select: { id: true, name: true } })
      : Promise.resolve([]),
  ]);
  return { templates, teams };
}

/* ------------------------------------------------------------------ */
/* Create / edit                                                       */
/* ------------------------------------------------------------------ */

/** Checks the assignee is someone the caller may assign to, and returns the team the template must be visible to. */
async function resolveAssignee(auth: AuthContext, a: { assigneeType: TaskAssigneeType; employeeId?: string | null; teamId?: string | null }) {
  const scope = await taskScope(auth);
  if (a.assigneeType === 'employee') {
    const emp = await prisma.employee.findFirst({ where: { ...employeeScope(auth), id: a.employeeId!, active: true }, select: { id: true, teamId: true } });
    if (!emp) throw badRequest('Employee not found.', { employeeId: 'Choose an active employee you manage' });
    return { employeeId: emp.id, teamId: null, visibilityTeamId: emp.teamId };
  }
  if (!scope.all && a.teamId !== scope.ownTeamId) throw badRequest('You can only assign tasks to your own team.', { teamId: 'You can only assign tasks to your own team' });
  const team = await prisma.team.findFirst({ where: { companyId: auth.companyId, id: a.teamId! }, select: { id: true } });
  if (!team) throw badRequest('Team not found.', { teamId: 'Team not found' });
  return { employeeId: null, teamId: team.id, visibilityTeamId: team.id };
}

async function checkTemplate(auth: AuthContext, templateId: string | null | undefined, visibilityTeamId: string | null, keepId?: string | null) {
  if (!templateId) return null;
  const t = await prisma.taskTemplate.findFirst({ where: { companyId: auth.companyId, id: templateId }, select: { id: true, active: true, teamIds: true } });
  if (!t) throw badRequest('Task type not found.', { templateId: 'Task type not found' });
  // An inactive template may stay on a task that already uses it, but can't be chosen for new ones.
  if (!t.active && t.id !== keepId) throw badRequest('This task type is inactive.', { templateId: 'This task type is inactive' });
  if (t.teamIds.length && (!visibilityTeamId || !t.teamIds.includes(visibilityTeamId)))
    throw badRequest('This task type is not available to that team.', { templateId: 'Not available to the assignee’s team' });
  return t.id;
}

async function checkInternalId(auth: AuthContext, internalId: string | null, exceptId?: string) {
  if (!internalId) return;
  const dup = await prisma.task.findFirst({ where: { companyId: auth.companyId, deletedAt: null, internalId, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  if (dup) throw badRequest('That Internal Task ID is already used.', { internalId: 'Already used by another task' });
}

/** Unique-index races surface as P2002; report them on the field like the pre-check does. */
async function withInternalIdGuard<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw badRequest('That Internal Task ID is already used.', { internalId: 'Already used by another task' });
    throw e;
  }
}

/** Checks the client is one the caller can see; its address and location fill in blanks. */
async function resolveClient(auth: AuthContext, input: TaskInputParsed) {
  const place = { clientId: null as string | null, address: input.address, lat: input.lat ?? null, lng: input.lng ?? null };
  if (!input.clientId) return place;
  const scope = await clientScope(auth);
  const c = await prisma.client.findFirst({ where: { AND: [scope.where, { id: input.clientId }] }, select: { id: true, address: true, lat: true, lng: true } });
  if (!c) throw badRequest('Client not found.', { clientId: 'Choose a client you can see' });
  place.clientId = c.id;
  if (!place.address) place.address = c.address;
  if (place.lat === null && c.lat !== null && c.lng !== null) Object.assign(place, { lat: c.lat, lng: c.lng });
  return place;
}

/** Task form client picker: clients the caller can see, matching a search. */
export async function clientPicks(auth: AuthContext, search: string): Promise<ClientPickDTO[]> {
  const scope = await clientScope(auth);
  const words = search.trim().split(/\s+/).filter(Boolean).slice(0, 4);
  const rows = await prisma.client.findMany({
    where: { AND: [scope.where, ...words.map((t) => ({ OR: [{ name: { contains: t, mode: 'insensitive' as const } }, { code: { contains: t, mode: 'insensitive' as const } }, { address: { contains: t, mode: 'insensitive' as const } }] }))] },
    orderBy: { name: 'asc' },
    take: 500,
    select: { id: true, name: true, code: true, address: true, lat: true, lng: true },
  });
  return rows;
}

function scheduleOf(d: { date: string; startTime: string; endTime: string }, tz: string) {
  return { scheduledStart: zonedTimeToUtc(d.date, d.startTime, tz), scheduledEnd: zonedTimeToUtc(d.date, d.endTime, tz) };
}

export async function createTask(auth: AuthContext, input: TaskInputParsed, source: TaskSource = 'panel') {
  if (auth.apiKeyId) throw forbidden();
  const tz = await companyTz(auth.companyId);
  const who = await resolveAssignee(auth, input);
  const templateId = await checkTemplate(auth, input.templateId, who.visibilityTeamId);
  await checkInternalId(auth, input.internalId);
  const place = await resolveClient(auth, input);
  const row = await withInternalIdGuard(() =>
    prisma.task.create({
      data: {
        companyId: auth.companyId,
        templateId,
        assigneeType: input.assigneeType,
        employeeId: who.employeeId,
        teamId: who.teamId,
        ...scheduleOf(input, tz),
        ...place,
        notes: input.notes,
        internalId: input.internalId,
        source,
        createdById: auth.userId,
        updatedById: auth.userId,
      },
      include: taskInclude,
    }),
  );
  await tasksAssigned([row.id], auth.userId);
  return detailDTO(row, tz);
}

const STARTED = 'This task has already started, so it can’t be changed.';

export async function updateTask(auth: AuthContext, id: string, input: TaskInputParsed) {
  if (auth.apiKeyId) throw forbidden();
  const tz = await companyTz(auth.companyId);
  const current = await findInScope(auth, id);
  if (current.status !== 'not_started') throw conflict(STARTED);
  const who = await resolveAssignee(auth, input);
  const templateId = await checkTemplate(auth, input.templateId, who.visibilityTeamId, current.templateId);
  await checkInternalId(auth, input.internalId, id);
  const place = await resolveClient(auth, input);
  const row = await withInternalIdGuard(() =>
    prisma.task.update({
      // Guarded on status so a start that lands in between isn't overwritten.
      where: { id, status: 'not_started' },
      data: {
        templateId,
        assigneeType: input.assigneeType,
        employeeId: who.employeeId,
        teamId: who.teamId,
        ...scheduleOf(input, tz),
        ...place,
        notes: input.notes,
        internalId: input.internalId,
        updatedById: auth.userId,
      },
      include: taskInclude,
    }),
  ).catch((e: unknown) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw conflict(STARTED);
    throw e;
  });
  if (row.employeeId !== current.employeeId) await tasksAssigned([row.id], auth.userId);
  return detailDTO(row, tz);
}

/* ------------------------------------------------------------------ */
/* Bulk                                                                */
/* ------------------------------------------------------------------ */

async function bulkTargets(auth: AuthContext, ids: string[]) {
  if (auth.apiKeyId) throw forbidden();
  const scope = await taskScope(auth);
  return prisma.task.findMany({ where: { ...scope.where, id: { in: ids } }, select: { id: true, status: true, templateId: true, template: { select: { teamIds: true } } } });
}

export async function rescheduleTasks(auth: AuthContext, input: TaskRescheduleInput): Promise<TaskBulkResult> {
  const tz = await companyTz(auth.companyId);
  const targets = (await bulkTargets(auth, input.ids)).filter((t) => t.status === 'not_started');
  const { count } = await prisma.task.updateMany({
    where: { id: { in: targets.map((t) => t.id) }, status: 'not_started' },
    data: { ...scheduleOf(input, tz), updatedById: auth.userId },
  });
  return { updated: count, skipped: input.ids.length - count };
}

export async function reassignTasks(auth: AuthContext, input: TaskReassignInput): Promise<TaskBulkResult> {
  const who = await resolveAssignee(auth, { assigneeType: input.assigneeType ?? 'employee', employeeId: input.employeeId, teamId: input.teamId });
  // Tasks whose form isn't available to the new assignee's team are skipped.
  const targets = (await bulkTargets(auth, input.ids)).filter(
    (t) => t.status === 'not_started' && (!t.template?.teamIds.length || (who.visibilityTeamId !== null && t.template.teamIds.includes(who.visibilityTeamId))),
  );
  const { count } = await prisma.task.updateMany({
    where: { id: { in: targets.map((t) => t.id) }, status: 'not_started' },
    data: { assigneeType: input.assigneeType ?? 'employee', employeeId: who.employeeId, teamId: who.teamId, updatedById: auth.userId },
  });
  if (who.employeeId) await tasksAssigned(targets.map((t) => t.id), auth.userId);
  return { updated: count, skipped: input.ids.length - count };
}

/** Soft delete; any status. */
export async function deleteTasks(auth: AuthContext, ids: string[]): Promise<TaskBulkResult> {
  const targets = await bulkTargets(auth, ids);
  const { count } = await prisma.task.updateMany({ where: { id: { in: targets.map((t) => t.id) }, deletedAt: null }, data: { deletedAt: new Date(), updatedById: auth.userId } });
  return { updated: count, skipped: ids.length - count };
}

/* ------------------------------------------------------------------ */
/* Field app: start / complete                                         */
/* ------------------------------------------------------------------ */

async function ownEmployee(auth: AuthContext) {
  if (auth.apiKeyId) throw forbidden();
  const emp = await prisma.employee.findFirst({ where: { companyId: auth.companyId, userId: auth.userId, deletedAt: null, active: true }, select: { id: true, teamId: true } });
  if (!emp) throw badRequest('Your login is not linked to an active employee record.');
  return emp;
}

function eventTime(at: string | undefined, now: Date) {
  const t = at ? new Date(at) : now;
  if (t.getTime() > now.getTime() + CLOCK_SKEW_MS) throw badRequest('The event time is in the future.', { at: 'Cannot be in the future' });
  return t;
}

/** Starts a task as `emp`: their own task, or an open task for their team (which becomes theirs). */
async function startAs(auth: AuthContext, emp: { id: string; teamId: string | null }, id: string, input: TaskStartInput) {
  const task = await prisma.task.findFirst({ where: { companyId: auth.companyId, deletedAt: null, id }, select: { id: true, status: true, employeeId: true, teamId: true } });
  const mine = task && (task.employeeId === emp.id || (task.employeeId === null && task.teamId !== null && task.teamId === emp.teamId));
  if (!task || !mine) throw notFound('Task not found.');
  if (task.status !== 'not_started') throw conflict('This task has already been started.');
  const at = eventTime(input.at, new Date());
  const { count } = await prisma.task.updateMany({
    where: { id, status: 'not_started', OR: [{ employeeId: emp.id }, { employeeId: null }] },
    data: { status: 'in_progress', startedAt: at, employeeId: emp.id, startLat: input.lat ?? null, startLng: input.lng ?? null },
  });
  if (!count) throw conflict('This task has already been started.');
  return id;
}

async function completeAs(auth: AuthContext, emp: { id: string }, id: string, input: TaskCompleteInput) {
  const task = await prisma.task.findFirst({ where: { companyId: auth.companyId, deletedAt: null, id, employeeId: emp.id }, include: { template: { select: { sections: true } } } });
  if (!task) throw notFound('Task not found.');
  if (task.status === 'completed') throw conflict('This task is already completed.');
  if (task.status !== 'in_progress' || !task.startedAt) throw conflict('Start the task before completing it.');
  const at = eventTime(input.at, new Date());
  if (at < task.startedAt) throw badRequest('A task can’t be completed before it started.', { at: 'Before the start time' });
  const { values, errors } = validateTaskValues((task.template?.sections as TaskTemplateSections | undefined) ?? [], input.values ?? {});
  if (Object.keys(errors).length) throw validationError(Object.fromEntries(Object.entries(errors).map(([k, v]) => [`values.${k}`, v])));
  const fields = ((task.template?.sections as TaskTemplateSections | undefined) ?? []).flatMap((s) => s.fields);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.task.updateMany({
      where: { id, status: 'in_progress' },
      data: { status: 'completed', completedAt: at, endLat: input.lat ?? null, endLng: input.lng ?? null, values: values as Prisma.InputJsonValue },
    });
    if (!count) throw conflict('This task is already completed.');
    // Uploaded drafts of image/file fields become the task's files.
    for (const type of ['image', 'file'] as const) {
      const ofType = fields.filter((f) => f.type === type);
      for (const f of ofType) {
        const ids = (values[f.id] as string[] | undefined) ?? [];
        await setAttachedFiles(tx, auth, [TASK_FILE_PURPOSE[type]], { type: 'task', id }, ids, { field: `values.${f.id}`, replace: false });
      }
    }
  });
  return id;
}

export async function startOwnTask(auth: AuthContext, id: string, input: TaskStartInput) {
  await startAs(auth, await ownEmployee(auth), id, input);
  return getTask(auth, id);
}

export async function completeOwnTask(auth: AuthContext, id: string, input: TaskCompleteInput) {
  await completeAs(auth, await ownEmployee(auth), id, input);
  return getTask(auth, id);
}

/** Field app: the caller's tasks for a local day, including open tasks for their team. */
export async function myTasks(auth: AuthContext, date: string) {
  const emp = await ownEmployee(auth);
  const tz = await companyTz(auth.companyId);
  const b = localDayBounds(date, tz);
  const or: Prisma.TaskWhereInput[] = [{ employeeId: emp.id }];
  if (emp.teamId) or.push({ employeeId: null, teamId: emp.teamId });
  const rows = await prisma.task.findMany({
    where: { companyId: auth.companyId, deletedAt: null, scheduledStart: { gte: b.start, lt: b.end }, OR: or },
    include: taskInclude,
    orderBy: [{ scheduledStart: 'asc' }, { id: 'asc' }],
  });
  return Promise.all(rows.map((r) => detailDTO(r, tz)));
}

/**
 * Development device simulator: acts as the task's assignee. All-scope callers may act for anyone;
 * others only for themselves. Disabled unless ENABLE_DEVICE_SIMULATOR is set (checked by the route).
 */
export async function simulateTask(auth: AuthContext, id: string, input: { action: 'start' } | { action: 'complete'; values: Record<string, unknown> }) {
  const task = await findInScope(auth, id);
  let emp: { id: string; teamId: string | null };
  if (auth.session.user.scope === 'all') {
    if (!task.employee) throw badRequest('Assign the task to an employee first: an open team task is started by whoever picks it up.');
    emp = { id: task.employee.id, teamId: task.employee.teamId };
  } else emp = await ownEmployee(auth);
  if (input.action === 'start') await startAs(auth, emp, id, {});
  else await completeAs(auth, emp, id, { values: input.values });
  return getTask(auth, id);
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

const hm = (m: number | null) => (m === null ? '' : `${Math.floor(m / 60)}h ${m % 60}m`);

function valueText(v: unknown) {
  if (Array.isArray(v)) return v.join(', ');
  if (v && typeof v === 'object') return `${(v as { lat: number }).lat}, ${(v as { lng: number }).lng}`;
  return String(v ?? '');
}

/** A task's form answers as "Label: value; …" (file fields left out). Also used by Reports. */
export function formValuesText(r: TaskRow) {
  const labels = new Map(sectionsOf(r).flatMap((s) => s.fields.filter((f) => !TASK_FILE_FIELD_TYPES.includes(f.type)).map((f) => [f.id, f.label] as const)));
  return Object.entries((r.values ?? {}) as Record<string, unknown>)
    .filter(([k]) => labels.has(k))
    .map(([k, v]) => `${labels.get(k)}: ${valueText(v)}`)
    .join('; ');
}

export async function tasksCsv(auth: AuthContext, q: Omit<TaskQuery, 'page' | 'pageSize'>) {
  const tz = await companyTz(auth.companyId);
  const where = await listWhere(auth, q, new Date(), tz);
  const rows = await prisma.task.findMany({ where, include: taskInclude, orderBy: [{ scheduledStart: 'asc' }, { id: 'asc' }], take: TASK_CSV_LIMIT });
  const dtos = await toDTOs(rows, tz);
  const header = [
    'Task Type',
    'Completion Status',
    'Scheduled Date',
    'Scheduled Start',
    'Scheduled End',
    'Employee Name',
    'Employee ID',
    'Assignee Type',
    'Team Name',
    'Start Time',
    'End Time',
    'Start Delayed Time',
    'Task Duration',
    'Client',
    'Address',
    'Internal Task ID',
    'Assignment Source',
    'Created By',
    'Created At',
    'Form Values',
  ];
  const body = dtos.map((t, i) => {
    const values = formValuesText(rows[i]!);
    return [
      t.template?.name ?? 'Default task',
      TASK_STATUS_LABELS[t.status],
      t.date,
      t.startTime,
      t.endTime,
      t.employee?.name ?? '',
      t.employee?.code ?? '',
      TASK_ASSIGNEE_LABELS[t.assigneeType],
      t.team?.name ?? '',
      t.startedAt ? `${t.startedAt.date} ${t.startedAt.time}` : '',
      t.completedAt ? `${t.completedAt.date} ${t.completedAt.time}` : '',
      hm(t.startDelayMinutes),
      hm(t.durationMinutes),
      t.client?.name ?? '',
      t.address ?? '',
      t.internalId ?? '',
      TASK_SOURCE_LABELS[t.source],
      t.createdBy ?? '',
      `${localDateKey(new Date(t.createdAt), tz)} ${localTime(new Date(t.createdAt), tz)}`,
      values,
    ];
  });
  return { csv: toCsv(header, body), count: dtos.length };
}
