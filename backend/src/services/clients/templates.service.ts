/**
 * Settings → Client Templates: named sets of extra client fields, visible to chosen teams (none = every
 * team), and mappings that say which field of one template fills which field of another.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import {
  checkTemplateValues,
  type ClientTemplateDTO,
  type ClientTemplateInputParsed,
  type Option,
  type TemplateField,
  type TemplateMappingDTO,
  type TemplateMappingInputParsed,
  type TemplateValues,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, conflict, notFound, validationError } from '../../utils/errors.js';

export const MAX_CLIENT_TEMPLATES = 50;

type TemplateRow = Prisma.ClientTemplateGetPayload<{ include: { _count: { select: { clients: true } } } }>;
const countInclude = { _count: { select: { clients: { where: { deletedAt: null } } } } } as const;

async function names(ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  const users = list.length ? await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } }) : [];
  return new Map(users.map((u) => [u.id, u.name]));
}

async function toDTOs(companyId: string, rows: TemplateRow[]): Promise<ClientTemplateDTO[]> {
  const teamIds = [...new Set(rows.flatMap((r) => r.teamIds))];
  const [users, teams] = await Promise.all([
    names(rows.flatMap((r) => [r.createdById, r.updatedById])),
    teamIds.length ? prisma.team.findMany({ where: { companyId, id: { in: teamIds } }, select: { id: true, name: true } }) : [],
  ]);
  const teamMap = new Map(teams.map((t) => [t.id, t]));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    teams: r.teamIds.flatMap((id) => teamMap.get(id) ?? []),
    fields: r.fields as unknown as TemplateField[],
    clientCount: r._count.clients,
    createdBy: r.createdById ? (users.get(r.createdById) ?? null) : null,
    createdAt: r.createdAt.toISOString(),
    updatedBy: r.updatedById ? (users.get(r.updatedById) ?? null) : null,
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function listTemplates(companyId: string): Promise<ClientTemplateDTO[]> {
  const rows = await prisma.clientTemplate.findMany({ where: { companyId, deletedAt: null }, orderBy: [{ name: 'asc' }, { id: 'asc' }], include: countInclude });
  return toDTOs(companyId, rows);
}

async function findTemplate(companyId: string, id: string) {
  const t = await prisma.clientTemplate.findFirst({ where: { id, companyId, deletedAt: null }, include: countInclude });
  if (!t) throw notFound('Template not found.');
  return t;
}

async function checkInput(companyId: string, input: ClientTemplateInputParsed, exceptId?: string) {
  const teamIds = [...new Set(input.teamIds)];
  if (teamIds.length && (await prisma.team.count({ where: { companyId, id: { in: teamIds } } })) !== teamIds.length) throw badRequest('Choose teams from the list.', { teamIds: 'Choose teams from the list' });
  const dup = await prisma.clientTemplate.findFirst({ where: { companyId, deletedAt: null, name: { equals: input.name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  if (dup) throw badRequest('A template with this name already exists.', { name: 'Already used by another template' });
  return teamIds;
}

const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === 'P2002' || /unique/i.test((e as Error)?.message ?? '');

export async function createTemplate(auth: AuthContext, input: ClientTemplateInputParsed): Promise<ClientTemplateDTO> {
  if ((await prisma.clientTemplate.count({ where: { companyId: auth.companyId, deletedAt: null } })) >= MAX_CLIENT_TEMPLATES) throw badRequest(`A workspace can have at most ${MAX_CLIENT_TEMPLATES} templates.`);
  const teamIds = await checkInput(auth.companyId, input);
  const by = auth.apiKeyId ? null : auth.userId;
  try {
    const row = await prisma.clientTemplate.create({
      data: { companyId: auth.companyId, name: input.name, description: input.description, teamIds, fields: input.fields as unknown as Prisma.InputJsonValue, createdById: by, updatedById: by },
      include: countInclude,
    });
    return (await toDTOs(auth.companyId, [row]))[0]!;
  } catch (e) {
    if (isUniqueViolation(e)) throw badRequest('A template with this name already exists.', { name: 'Already used by another template' });
    throw e;
  }
}

/**
 * Removing a field keeps clients' stored values for it (they are ignored and dropped on the client's next save);
 * changing a field's type or options applies the next time a client is saved (Inferred).
 */
export async function updateTemplate(auth: AuthContext, id: string, input: ClientTemplateInputParsed): Promise<ClientTemplateDTO> {
  await findTemplate(auth.companyId, id);
  const teamIds = await checkInput(auth.companyId, input, id);
  try {
    const row = await prisma.clientTemplate.update({
      where: { id },
      data: { name: input.name, description: input.description, teamIds, fields: input.fields as unknown as Prisma.InputJsonValue, updatedById: auth.apiKeyId ? null : auth.userId },
      include: countInclude,
    });
    // Mappings may name fields that no longer exist; drop those pairs.
    await pruneMappings(id, new Set(input.fields.map((f) => f.key)));
    return (await toDTOs(auth.companyId, [row]))[0]!;
  } catch (e) {
    if (isUniqueViolation(e)) throw badRequest('A template with this name already exists.', { name: 'Already used by another template' });
    throw e;
  }
}

/** A template in use by clients cannot be deleted (move those clients to another template first). */
export async function deleteTemplate(auth: AuthContext, id: string) {
  const t = await findTemplate(auth.companyId, id);
  if (t._count.clients) throw conflict(`${t._count.clients} client${t._count.clients === 1 ? ' uses' : 's use'} this template. Change their template first.`);
  await prisma.$transaction([
    prisma.clientTemplateMapping.deleteMany({ where: { OR: [{ sourceTemplateId: id }, { targetTemplateId: id }] } }),
    prisma.clientTemplate.update({ where: { id }, data: { deletedAt: new Date(), updatedById: auth.apiKeyId ? null : auth.userId } }),
  ]);
  return { id, name: t.name };
}

/* ------------------------------------------------------------------ */
/* Use on clients                                                      */
/* ------------------------------------------------------------------ */

/** Templates a caller may pick on the client form: all for all-scope users, else those for their teams or every team. */
export async function templatesFor(auth: AuthContext, scope: { all: boolean; teamIds: string[] }): Promise<(Option & { fields: TemplateField[] })[]> {
  const rows = await prisma.clientTemplate.findMany({
    where: { companyId: auth.companyId, deletedAt: null, ...(scope.all ? {} : { OR: [{ teamIds: { isEmpty: true } }, { teamIds: { hasSome: scope.teamIds } }] }) },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, fields: true },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, fields: r.fields as unknown as TemplateField[] }));
}

/**
 * Validates a client's template choice and values. Without a template the values are cleared.
 * A client keeping its current template may keep it even if it is no longer offered to the caller's team.
 */
export async function resolveTemplateValues(companyId: string, templateId: string | null, raw: TemplateValues): Promise<{ templateId: string | null; templateValues: TemplateValues }> {
  if (!templateId) return { templateId: null, templateValues: {} };
  const t = await prisma.clientTemplate.findFirst({ where: { id: templateId, companyId, deletedAt: null }, select: { fields: true } });
  if (!t) throw badRequest('Template not found.', { templateId: 'Choose a template from the list' });
  const { values, errors } = checkTemplateValues(t.fields as unknown as TemplateField[], raw ?? {});
  if (Object.keys(errors).length) throw validationError(Object.fromEntries(Object.entries(errors).map(([k, v]) => [`templateValues.${k.slice('values.'.length)}`, v])));
  return { templateId, templateValues: values };
}

/* ------------------------------------------------------------------ */
/* Mappings                                                            */
/* ------------------------------------------------------------------ */

type MappingRow = Prisma.ClientTemplateMappingGetPayload<{ include: { source: { select: { id: true; name: true; fields: true } }; target: { select: { id: true; name: true; fields: true } } } }>;
const mappingInclude = { source: { select: { id: true, name: true, fields: true } }, target: { select: { id: true, name: true, fields: true } } } as const;

function mappingDTO(m: MappingRow, users: Map<string, string>): TemplateMappingDTO {
  const targetFields = m.target.fields as unknown as TemplateField[];
  const map = m.fieldMap as Record<string, string>;
  return {
    id: m.id,
    source: { id: m.source.id, name: m.source.name },
    target: { id: m.target.id, name: m.target.name },
    fieldMap: map,
    unmapped: targetFields.filter((f) => !map[f.key]).map((f) => f.label),
    updatedBy: m.updatedById ? (users.get(m.updatedById) ?? null) : null,
    updatedAt: m.updatedAt.toISOString(),
  };
}

export async function listMappings(companyId: string): Promise<TemplateMappingDTO[]> {
  const rows = await prisma.clientTemplateMapping.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' }, include: mappingInclude });
  const users = await names(rows.map((r) => r.updatedById));
  return rows.map((r) => mappingDTO(r, users));
}

/** Every pair must name a field of each template; a target field may only be filled from a compatible type. */
async function checkMapping(companyId: string, input: TemplateMappingInputParsed) {
  const [src, tgt] = await Promise.all([findTemplate(companyId, input.sourceTemplateId), findTemplate(companyId, input.targetTemplateId)]);
  const sf = new Map((src.fields as unknown as TemplateField[]).map((f) => [f.key, f]));
  const tf = new Map((tgt.fields as unknown as TemplateField[]).map((f) => [f.key, f]));
  const errors: Record<string, string> = {};
  const fieldMap: Record<string, string> = {};
  for (const [targetKey, sourceKey] of Object.entries(input.fieldMap)) {
    if (!sourceKey) continue;
    const t = tf.get(targetKey);
    const s = sf.get(sourceKey);
    if (!t) errors[`fieldMap.${targetKey}`] = 'Unknown field in the target template';
    else if (!s) errors[`fieldMap.${targetKey}`] = 'Choose a field of the source template';
    else if (t.type !== 'text' && t.type !== s.type) errors[`fieldMap.${targetKey}`] = `${t.label} can only be filled from a ${t.type} field`;
    else fieldMap[targetKey] = sourceKey;
  }
  if (Object.keys(errors).length) throw validationError(errors);
  return fieldMap;
}

export async function createMapping(auth: AuthContext, input: TemplateMappingInputParsed): Promise<TemplateMappingDTO> {
  const fieldMap = await checkMapping(auth.companyId, input);
  const exists = await prisma.clientTemplateMapping.findUnique({ where: { sourceTemplateId_targetTemplateId: { sourceTemplateId: input.sourceTemplateId, targetTemplateId: input.targetTemplateId } }, select: { id: true } });
  if (exists) throw badRequest('A mapping between these templates already exists.', { targetTemplateId: 'Already mapped' });
  const row = await prisma.clientTemplateMapping.create({
    data: { companyId: auth.companyId, sourceTemplateId: input.sourceTemplateId, targetTemplateId: input.targetTemplateId, fieldMap, updatedById: auth.apiKeyId ? null : auth.userId },
    include: mappingInclude,
  });
  return mappingDTO(row, await names([row.updatedById]));
}

export async function updateMapping(auth: AuthContext, id: string, input: TemplateMappingInputParsed): Promise<TemplateMappingDTO> {
  const current = await prisma.clientTemplateMapping.findFirst({ where: { id, companyId: auth.companyId } });
  if (!current) throw notFound('Mapping not found.');
  if (current.sourceTemplateId !== input.sourceTemplateId || current.targetTemplateId !== input.targetTemplateId) throw badRequest('The templates of a mapping cannot be changed. Create a new mapping instead.');
  const fieldMap = await checkMapping(auth.companyId, input);
  const row = await prisma.clientTemplateMapping.update({ where: { id }, data: { fieldMap, updatedById: auth.apiKeyId ? null : auth.userId }, include: mappingInclude });
  return mappingDTO(row, await names([row.updatedById]));
}

export async function deleteMapping(auth: AuthContext, id: string) {
  const { count } = await prisma.clientTemplateMapping.deleteMany({ where: { id, companyId: auth.companyId } });
  if (!count) throw notFound('Mapping not found.');
  return { id };
}

async function pruneMappings(templateId: string, keys: Set<string>) {
  const rows = await prisma.clientTemplateMapping.findMany({ where: { OR: [{ sourceTemplateId: templateId }, { targetTemplateId: templateId }] } });
  for (const m of rows) {
    const map = m.fieldMap as Record<string, string>;
    const next = Object.fromEntries(Object.entries(map).filter(([t, s]) => (m.targetTemplateId === templateId ? keys.has(t) : true) && (m.sourceTemplateId === templateId ? keys.has(s) : true)));
    if (Object.keys(next).length !== Object.keys(map).length) await prisma.clientTemplateMapping.update({ where: { id: m.id }, data: { fieldMap: next } });
  }
}
