import { Prisma, type Client } from '../../generated/prisma/client.js';
import {
  CLIENT_SORTS,
  CLIENT_VISIBILITY_LABELS,
  MAP_POINT_LIMIT,
  type ClientDTO,
  type ClientInputParsed,
  type ClientMoveInput,
  type ClientOptionsDTO,
  type ClientQuery,
  type ClientVisibility,
  type MapPointsDTO,
  type Paginated,
  type PlaceBulkResult,
  mapTemplateValues,
  type TemplateValues,
} from '@fieldops/shared';
import { resolveTemplateValues, templatesFor } from './templates.service.js';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, forbidden, notFound } from '../../utils/errors.js';
import { toCsv } from '../../utils/csv.js';
import { employeeRef, employeeScope } from '../attendance/engine.js';
import { iso, phoneOf, searchWords, sortOf, userNames, withCodeGuard } from './common.js';

export const CLIENT_CSV_LIMIT = 10_000;

/* ------------------------------------------------------------------ */
/* Scope                                                               */
/* ------------------------------------------------------------------ */

interface ClientScope {
  all: boolean;
  /** Own-scope: the caller and their reports, and their teams. */
  employeeIds: string[];
  teamIds: string[];
  where: Prisma.ClientWhereInput;
}

/**
 * All-scope callers see every client. Own-scope callers see clients visible to everyone, to their team
 * or a report's team, to themselves or a report, and clients they created.
 */
export async function clientScope(auth: AuthContext): Promise<ClientScope> {
  const base: Prisma.ClientWhereInput = { companyId: auth.companyId, deletedAt: null };
  if (auth.session.user.scope === 'all') return { all: true, employeeIds: [], teamIds: [], where: base };
  const people = await prisma.employee.findMany({ where: employeeScope(auth), select: { id: true, teamId: true } });
  const employeeIds = people.map((p) => p.id);
  const teamIds = [...new Set(people.map((p) => p.teamId).filter((t): t is string => !!t))];
  const or: Prisma.ClientWhereInput[] = [{ visibility: 'everyone' }, { createdById: auth.userId }];
  if (teamIds.length) or.push({ visibility: 'teams', visibleTeamIds: { hasSome: teamIds } });
  if (employeeIds.length) or.push({ visibility: 'employees', visibleEmployeeIds: { hasSome: employeeIds } });
  return { all: false, employeeIds, teamIds, where: { ...base, OR: or } };
}

/** Own-scope users manage the clients they created; the rest are read-only to them. */
const canManage = (scope: ClientScope, auth: AuthContext, c: Pick<Client, 'createdById'>) => scope.all || c.createdById === auth.userId;

async function listWhere(auth: AuthContext, q: Omit<ClientQuery, 'page' | 'pageSize' | 'sort'>): Promise<Prisma.ClientWhereInput> {
  const scope = await clientScope(auth);
  const and: Prisma.ClientWhereInput[] = [scope.where];
  for (const t of searchWords(q.search))
    and.push({
      OR: [
        { name: { contains: t, mode: 'insensitive' } },
        { code: { contains: t, mode: 'insensitive' } },
        { contactName: { contains: t, mode: 'insensitive' } },
        { contactNumber: { contains: t } },
        { address: { contains: t, mode: 'insensitive' } },
        { city: { contains: t, mode: 'insensitive' } },
        { pincode: { contains: t } },
      ],
    });
  if (q.category.length) and.push({ category: { in: q.category } });
  if (q.city.length) and.push({ city: { in: q.city } });
  if (q.teamId.length) and.push({ OR: [{ visibility: 'everyone' }, { visibility: 'teams', visibleTeamIds: { hasSome: q.teamId } }] });
  if (q.location === 'has') and.push({ lat: { not: null } });
  if (q.location === 'none') and.push({ lat: null });
  return { AND: and };
}

function orderBy(sort: string | undefined): Prisma.ClientOrderByWithRelationInput[] {
  const [field, dir] = sortOf(sort, CLIENT_SORTS);
  const nullable = (f: 'code' | 'city' | 'category') => ({ [f]: { sort: dir, nulls: 'last' } }) as Prisma.ClientOrderByWithRelationInput;
  switch (field) {
    case 'code':
    case 'city':
    case 'category':
      return [nullable(field), { name: 'asc' }, { id: 'asc' }];
    case 'createdAt':
    case 'updatedAt':
      return [{ [field]: dir }, { id: 'asc' }];
    default:
      return [{ name: dir }, { id: 'asc' }];
  }
}

/* ------------------------------------------------------------------ */
/* DTOs                                                                */
/* ------------------------------------------------------------------ */

async function toDTOs(auth: AuthContext, scope: ClientScope, rows: Client[]): Promise<ClientDTO[]> {
  const teamIds = [...new Set(rows.flatMap((r) => r.visibleTeamIds))];
  const empIds = [...new Set(rows.flatMap((r) => r.visibleEmployeeIds))];
  const templateIds = [...new Set(rows.flatMap((r) => (r.templateId ? [r.templateId] : [])))];
  const [names, teams, emps, templates] = await Promise.all([
    userNames(rows.flatMap((r) => [r.createdById, r.updatedById])),
    teamIds.length ? prisma.team.findMany({ where: { companyId: auth.companyId, id: { in: teamIds } }, select: { id: true, name: true } }) : [],
    empIds.length ? prisma.employee.findMany({ where: { companyId: auth.companyId, id: { in: empIds }, deletedAt: null }, select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true } }) : [],
    templateIds.length ? prisma.clientTemplate.findMany({ where: { id: { in: templateIds } }, select: { id: true, name: true } }) : [],
  ]);
  const templateMap = new Map(templates.map((t) => [t.id, t]));
  const teamMap = new Map(teams.map((t) => [t.id, t]));
  const empMap = new Map(emps.map((e) => [e.id, employeeRef(e)]));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    code: r.code,
    visibility: r.visibility as ClientVisibility,
    visibleTeams: r.visibleTeamIds.flatMap((id) => teamMap.get(id) ?? []),
    visibleEmployees: r.visibleEmployeeIds.flatMap((id) => {
      const e = empMap.get(id);
      return e ? [{ id: e.id, name: e.name }] : [];
    }),
    contactName: r.contactName,
    countryCode: r.countryCode,
    contactNumber: r.contactNumber,
    email: r.email,
    address: r.address,
    city: r.city,
    state: r.state,
    country: r.country,
    pincode: r.pincode,
    lat: r.lat,
    lng: r.lng,
    radius: r.radius,
    canOverrideAddress: r.canOverrideAddress,
    category: r.category,
    description: r.description,
    template: r.templateId ? (templateMap.get(r.templateId) ?? null) : null,
    templateValues: r.templateId ? (r.templateValues as TemplateValues) : {},
    createdBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
    createdAt: iso(r.createdAt),
    updatedBy: r.updatedById ? (names.get(r.updatedById) ?? null) : null,
    updatedAt: iso(r.updatedAt),
    editable: auth.session.user.permissions.includes('clients:edit') && canManage(scope, auth, r),
  }));
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

export async function listClients(auth: AuthContext, q: ClientQuery): Promise<Paginated<ClientDTO>> {
  const scope = await clientScope(auth);
  const where = await listWhere(auth, q);
  const [total, rows] = await prisma.$transaction([
    prisma.client.count({ where }),
    prisma.client.findMany({ where, orderBy: orderBy(q.sort), skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: await toDTOs(auth, scope, rows), total, page: q.page, pageSize: q.pageSize };
}

async function findInScope(auth: AuthContext, id: string) {
  const scope = await clientScope(auth);
  const row = await prisma.client.findFirst({ where: { ...scope.where, id } });
  if (!row) throw notFound('Client not found.');
  return { scope, row };
}

export async function getClient(auth: AuthContext, id: string) {
  const { scope, row } = await findInScope(auth, id);
  return (await toDTOs(auth, scope, [row]))[0]!;
}

export async function clientMap(auth: AuthContext, q: Omit<ClientQuery, 'page' | 'pageSize' | 'sort'>): Promise<MapPointsDTO> {
  const where = await listWhere(auth, { ...q, location: 'all' });
  const located: Prisma.ClientWhereInput = { AND: [where, { lat: { not: null } }] };
  const [total, withoutLocation, rows] = await prisma.$transaction([
    prisma.client.count({ where: located }),
    prisma.client.count({ where: { AND: [where, { lat: null }] } }),
    prisma.client.findMany({ where: located, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: MAP_POINT_LIMIT, select: { id: true, name: true, lat: true, lng: true, radius: true, category: true, address: true } }),
  ]);
  return { points: rows.map((r) => ({ id: r.id, name: r.name, lat: r.lat!, lng: r.lng!, radius: r.radius, kind: r.category, address: r.address })), total, withoutLocation };
}

export async function clientOptions(auth: AuthContext): Promise<ClientOptionsDTO> {
  const scope = await clientScope(auth);
  const [cats, cities, teams, emps, templates] = await Promise.all([
    prisma.client.findMany({ where: { ...scope.where, category: { not: null } }, distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } }),
    prisma.client.findMany({ where: { ...scope.where, city: { not: null } }, distinct: ['city'], select: { city: true }, orderBy: { city: 'asc' } }),
    prisma.team.findMany({ where: { companyId: auth.companyId, ...(scope.all ? {} : { id: { in: scope.teamIds } }) }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.employee.findMany({
      where: { ...employeeScope(auth), active: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true },
    }),
    templatesFor(auth, scope),
  ]);
  return { categories: cats.map((c) => c.category!), cities: cities.map((c) => c.city!), teams, employees: emps.map(employeeRef), templates };
}

/* ------------------------------------------------------------------ */
/* Create / edit                                                       */
/* ------------------------------------------------------------------ */

/** Visibility lists must name teams and employees the caller may choose; unused lists are cleared. */
async function checkVisibility(auth: AuthContext, scope: ClientScope, input: ClientInputParsed) {
  const teamIds = input.visibility === 'teams' ? [...new Set(input.visibleTeamIds)] : [];
  const employeeIds = input.visibility === 'employees' ? [...new Set(input.visibleEmployeeIds)] : [];
  if (teamIds.length) {
    const n = await prisma.team.count({ where: { companyId: auth.companyId, id: { in: teamIds } } });
    if (n !== teamIds.length) throw badRequest('Team not found.', { visibleTeamIds: 'Choose teams from the list' });
    if (!scope.all && teamIds.some((t) => !scope.teamIds.includes(t))) throw badRequest('You can only choose your own teams.', { visibleTeamIds: 'You can only choose your own teams' });
  }
  if (employeeIds.length) {
    const n = await prisma.employee.count({ where: { ...employeeScope(auth), id: { in: employeeIds } } });
    if (n !== employeeIds.length) throw badRequest('Employee not found.', { visibleEmployeeIds: 'Choose employees from the list' });
  }
  return { visibleTeamIds: teamIds, visibleEmployeeIds: employeeIds };
}

async function checkCode(auth: AuthContext, code: string | null, exceptId?: string) {
  if (!code) return;
  const dup = await prisma.client.findFirst({ where: { companyId: auth.companyId, deletedAt: null, code: { equals: code, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  if (dup) throw badRequest('That Client ID is already used.', { code: 'Already used by another client' });
}

const fields = (i: ClientInputParsed) => ({
  name: i.name,
  code: i.code,
  visibility: i.visibility,
  contactName: i.contactName,
  countryCode: i.contactNumber ? i.countryCode : null,
  contactNumber: i.contactNumber,
  email: i.email,
  address: i.address,
  city: i.city,
  state: i.state,
  country: i.country,
  pincode: i.pincode,
  lat: i.lat,
  lng: i.lng,
  radius: i.radius,
  canOverrideAddress: i.canOverrideAddress,
  category: i.category,
  description: i.description,
});

export async function createClient(auth: AuthContext, input: ClientInputParsed) {
  const scope = await clientScope(auth);
  const vis = await checkVisibility(auth, scope, input);
  await checkCode(auth, input.code);
  const tpl = await resolveTemplateValues(auth.companyId, input.templateId ?? null, input.templateValues);
  const row = await withCodeGuard('code', 'Client ID', () =>
    prisma.client.create({ data: { companyId: auth.companyId, ...fields(input), ...vis, ...tpl, createdById: auth.userId, updatedById: auth.userId } }),
  );
  return (await toDTOs(auth, scope, [row]))[0]!;
}

export async function updateClient(auth: AuthContext, id: string, input: ClientInputParsed) {
  const { scope, row: current } = await findInScope(auth, id);
  if (!canManage(scope, auth, current)) throw forbidden('You can only change clients you created.');
  const vis = await checkVisibility(auth, scope, input);
  await checkCode(auth, input.code, id);
  const tpl = input.templateId === undefined ? {} : await resolveTemplateValues(auth.companyId, input.templateId, input.templateValues);
  const row = await withCodeGuard('code', 'Client ID', () => prisma.client.update({ where: { id }, data: { ...fields(input), ...vis, ...tpl, updatedById: auth.userId } }));
  return (await toDTOs(auth, scope, [row]))[0]!;
}

/**
 * Converts a client to another template through the mapping from its current template. The mapped values
 * must satisfy the target template; a missing required value is reported (fill it by editing the client).
 */
export async function convertClientTemplate(auth: AuthContext, id: string, targetTemplateId: string) {
  const { scope, row: current } = await findInScope(auth, id);
  if (!canManage(scope, auth, current)) throw forbidden('You can only change clients you created.');
  if (!current.templateId) throw badRequest('This client has no template to convert from. Edit it to choose a template.');
  if (current.templateId === targetTemplateId) throw badRequest('The client already uses this template.', { targetTemplateId: 'Choose a different template' });
  const mapping = await prisma.clientTemplateMapping.findUnique({ where: { sourceTemplateId_targetTemplateId: { sourceTemplateId: current.templateId, targetTemplateId } }, select: { fieldMap: true } });
  if (!mapping) throw badRequest('There is no mapping from the current template to this one. Add one in Settings → Client Templates.', { targetTemplateId: 'No mapping to this template' });
  const tpl = await resolveTemplateValues(auth.companyId, targetTemplateId, mapTemplateValues(mapping.fieldMap as Record<string, string>, current.templateValues as TemplateValues));
  const row = await prisma.client.update({ where: { id }, data: { ...tpl, updatedById: auth.userId } });
  return (await toDTOs(auth, scope, [row]))[0]!;
}

/* ------------------------------------------------------------------ */
/* Bulk                                                                */
/* ------------------------------------------------------------------ */

async function manageable(auth: AuthContext, ids: string[]) {
  const scope = await clientScope(auth);
  const rows = await prisma.client.findMany({ where: { ...scope.where, id: { in: ids } } });
  if (!rows.length) throw notFound('None of the selected clients were found.');
  return { rows: rows.filter((r) => canManage(scope, auth, r)), notMine: rows.filter((r) => !canManage(scope, auth, r)) };
}

const NOT_MINE = 'Created by someone else';

export async function deleteClients(auth: AuthContext, ids: string[]): Promise<PlaceBulkResult> {
  const { rows, notMine } = await manageable(auth, ids);
  const r = await prisma.client.updateMany({ where: { id: { in: rows.map((x) => x.id) }, deletedAt: null }, data: { deletedAt: new Date(), updatedById: auth.userId } });
  return { done: r.count, skipped: notMine.map((x) => ({ name: x.name, reason: NOT_MINE })) };
}

/**
 * Turns clients into sites, keeping name, ID, address, position, radius and contact; the clients are removed.
 * Clients without a position (a site always has one) or whose ID is already a Site ID are skipped.
 */
export async function moveClientsToSites(auth: AuthContext, input: ClientMoveInput & { siteTypeId: string | null }): Promise<PlaceBulkResult> {
  const { rows, notMine } = await manageable(auth, input.ids);
  if (input.siteTypeId && !(await prisma.siteType.findFirst({ where: { companyId: auth.companyId, id: input.siteTypeId }, select: { id: true } })))
    throw badRequest('Site type not found.', { siteTypeId: 'Site type not found' });
  const skipped = notMine.map((x) => ({ name: x.name, reason: NOT_MINE }));
  const codes = rows.map((r) => r.code).filter((c): c is string => !!c);
  const taken = new Set(
    codes.length ? (await prisma.site.findMany({ where: { companyId: auth.companyId, deletedAt: null, code: { in: codes } }, select: { code: true } })).map((s) => s.code!.toLowerCase()) : [],
  );
  let done = 0;
  for (const c of rows) {
    if (c.lat === null || c.lng === null) {
      skipped.push({ name: c.name, reason: 'No map position' });
      continue;
    }
    if (c.code && taken.has(c.code.toLowerCase())) {
      skipped.push({ name: c.name, reason: `Site ID ${c.code} is already used` });
      continue;
    }
    const now = new Date();
    const [, gone] = await prisma.$transaction([
      prisma.site.create({
        data: {
          companyId: auth.companyId,
          name: c.name,
          code: c.code,
          siteTypeId: input.siteTypeId,
          address: c.address,
          city: c.city,
          pincode: c.pincode,
          lat: c.lat,
          lng: c.lng,
          radius: c.radius,
          email: c.email,
          description: c.description,
          contactName: c.contactName,
          countryCode: c.countryCode,
          contactNumber: c.contactNumber,
          createdById: auth.userId,
          updatedById: auth.userId,
        },
      }),
      prisma.client.updateMany({ where: { id: c.id, deletedAt: null }, data: { deletedAt: now, updatedById: auth.userId } }),
    ]);
    if (gone.count) done++;
  }
  return { done, skipped };
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

export async function clientsCsv(auth: AuthContext, q: Omit<ClientQuery, 'page' | 'pageSize'>) {
  const scope = await clientScope(auth);
  const rows = await prisma.client.findMany({ where: await listWhere(auth, q), orderBy: orderBy(q.sort), take: CLIENT_CSV_LIMIT });
  const list = await toDTOs(auth, scope, rows);
  const visibleTo = (c: ClientDTO) =>
    c.visibility === 'teams' ? c.visibleTeams.map((t) => t.name).join('; ') : c.visibility === 'employees' ? c.visibleEmployees.map((e) => e.name).join('; ') : CLIENT_VISIBILITY_LABELS.everyone;
  const header = ['Name', 'Client ID', 'Visible To', 'Contact Name', 'Contact Number', 'Email', 'Address', 'City', 'State', 'Country', 'Pincode', 'Latitude', 'Longitude', 'Radius (m)', 'Category', 'Description', 'Created By', 'Created Date', 'Last Modified By', 'Last Modified Date'];
  const body = list.map((c) => [
    c.name,
    c.code,
    visibleTo(c),
    c.contactName,
    phoneOf(c),
    c.email,
    c.address,
    c.city,
    c.state,
    c.country,
    c.pincode,
    c.lat,
    c.lng,
    c.radius,
    c.category,
    c.description,
    c.createdBy,
    c.createdAt,
    c.updatedBy,
    c.updatedAt,
  ]);
  return { csv: toCsv(header, body), count: list.length };
}
