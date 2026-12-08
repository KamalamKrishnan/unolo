import type { Prisma, TaskTemplate } from '../../generated/prisma/client.js';
import type { TaskTemplateDTO, TaskTemplateSections, TaskTemplateSummaryDTO } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { AppError, notFound } from '../../utils/errors.js';
import { audit, type ClientInfo } from '../audit.js';

interface TemplateParsed {
  name: string;
  description: string | null;
  active: boolean;
  teamIds: string[];
  sections: TaskTemplateSections;
}

async function lookups(companyId: string, rows: TaskTemplate[]) {
  const teamIds = [...new Set(rows.flatMap((r) => r.teamIds))];
  const userIds = [...new Set(rows.flatMap((r) => [r.createdById, r.updatedById]).filter((x): x is string => !!x))];
  const [teams, users] = await Promise.all([
    prisma.team.findMany({ where: { companyId, id: { in: teamIds } }, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
  ]);
  return { team: new Map(teams.map((t) => [t.id, t])), user: new Map(users.map((u) => [u.id, u.name])) };
}

function toSummary(t: TaskTemplate, l: Awaited<ReturnType<typeof lookups>>): TaskTemplateSummaryDTO {
  const sections = t.sections as unknown as TaskTemplateSections;
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    active: t.active,
    // Teams deleted since the template was saved are simply not listed.
    teams: t.teamIds.map((id) => l.team.get(id)).filter((x): x is { id: string; name: string } => !!x),
    fieldCount: sections.reduce((n, s) => n + s.fields.length, 0),
    createdAt: t.createdAt.toISOString(),
    createdBy: t.createdById ? (l.user.get(t.createdById) ?? null) : null,
    updatedAt: t.updatedAt.toISOString(),
    updatedBy: t.updatedById ? (l.user.get(t.updatedById) ?? null) : null,
  };
}

export async function listTaskTemplates(companyId: string, search = ''): Promise<TaskTemplateSummaryDTO[]> {
  const rows = await prisma.taskTemplate.findMany({ where: { companyId, ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}) }, orderBy: { name: 'asc' } });
  const l = await lookups(companyId, rows);
  return rows.map((r) => toSummary(r, l));
}

export async function getTaskTemplate(companyId: string, id: string): Promise<TaskTemplateDTO> {
  const row = await prisma.taskTemplate.findFirst({ where: { id, companyId } });
  if (!row) throw notFound('Task template not found.');
  const l = await lookups(companyId, [row]);
  const live = row.teamIds.filter((t) => l.team.has(t));
  return { ...toSummary(row, l), teamIds: live, sections: row.sections as unknown as TaskTemplateSections };
}

export async function saveTaskTemplate(companyId: string, input: TemplateParsed, actorId: string, client: ClientInfo, id?: string) {
  if (await prisma.taskTemplate.findFirst({ where: { companyId, name: { equals: input.name, mode: 'insensitive' }, NOT: id ? { id } : undefined } }))
    throw new AppError(409, 'CONFLICT', 'A task template with this name already exists.', { name: 'A task template with this name already exists.' });
  const teams = [...new Set(input.teamIds)];
  if (teams.length && (await prisma.team.count({ where: { companyId, id: { in: teams } } })) !== teams.length)
    throw new AppError(400, 'VALIDATION_ERROR', 'A selected team was not found.', { teamIds: 'A selected team was not found.' });
  const data = { name: input.name, description: input.description, active: input.active, teamIds: teams, sections: input.sections as unknown as Prisma.InputJsonValue, updatedById: actorId };
  let row: TaskTemplate;
  if (id) {
    if (!(await prisma.taskTemplate.findFirst({ where: { id, companyId } }))) throw notFound('Task template not found.');
    row = await prisma.taskTemplate.update({ where: { id }, data });
  } else {
    row = await prisma.taskTemplate.create({ data: { companyId, ...data, createdById: actorId } });
  }
  await audit(id ? 'task_template.updated' : 'task_template.created', { userId: actorId, companyId, meta: { templateId: row.id } }, client);
  return getTaskTemplate(companyId, row.id);
}

export async function setTaskTemplateActive(companyId: string, id: string, active: boolean, actorId: string) {
  const n = await prisma.taskTemplate.updateMany({ where: { id, companyId }, data: { active, updatedById: actorId } });
  if (n.count === 0) throw notFound('Task template not found.');
  return getTaskTemplate(companyId, id);
}

export async function deleteTaskTemplate(companyId: string, id: string, actorId: string, client: ClientInfo) {
  // Tasks (Tasks module) will reference templates; until then deletion is free.
  const n = await prisma.taskTemplate.deleteMany({ where: { id, companyId } });
  if (n.count === 0) throw notFound('Task template not found.');
  await audit('task_template.deleted', { userId: actorId, companyId, meta: { templateId: id } }, client);
}
