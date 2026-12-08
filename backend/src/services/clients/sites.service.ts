import { Prisma, type Geofence } from '../../generated/prisma/client.js';
import {
  GEOFENCE_PURPOSE_LABELS,
  GEOFENCE_SORTS,
  MAP_POINT_LIMIT,
  SITE_SORTS,
  type GeofenceConvertInput,
  type GeofenceDTO,
  type GeofenceInputParsed,
  type GeofencePurpose,
  type GeofenceQuery,
  type MapPointsDTO,
  type Paginated,
  type PlaceBulkResult,
  type SiteConvertInput,
  type SiteDTO,
  type SiteInputParsed,
  type SiteOptionsDTO,
  type SiteQuery,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, notFound } from '../../utils/errors.js';
import { toCsv } from '../../utils/csv.js';
import { iso, phoneOf, searchWords, sortOf, userNames, withCodeGuard } from './common.js';

/**
 * Sites and geofences are company places: everyone with Clients & Sites access sees all of them.
 * Changing them needs the edit / create / delete permissions.
 */
export const PLACE_CSV_LIMIT = 10_000;

/* ------------------------------------------------------------------ */
/* Sites                                                               */
/* ------------------------------------------------------------------ */

const siteInclude = { siteType: { select: { id: true, name: true } } } satisfies Prisma.SiteInclude;
type SiteRow = Prisma.SiteGetPayload<{ include: typeof siteInclude }>;

function siteWhere(auth: AuthContext, q: Pick<SiteQuery, 'search' | 'siteTypeId'>): Prisma.SiteWhereInput {
  const and: Prisma.SiteWhereInput[] = [{ companyId: auth.companyId, deletedAt: null }];
  for (const t of searchWords(q.search))
    and.push({
      OR: [
        { name: { contains: t, mode: 'insensitive' } },
        { code: { contains: t, mode: 'insensitive' } },
        { address: { contains: t, mode: 'insensitive' } },
        { city: { contains: t, mode: 'insensitive' } },
        { contactName: { contains: t, mode: 'insensitive' } },
        { siteType: { name: { contains: t, mode: 'insensitive' } } },
      ],
    });
  if (q.siteTypeId.length) and.push({ siteTypeId: { in: q.siteTypeId } });
  return { AND: and };
}

function siteOrder(sort: string | undefined): Prisma.SiteOrderByWithRelationInput[] {
  const [field, dir] = sortOf(sort, SITE_SORTS);
  if (field === 'code') return [{ code: { sort: dir, nulls: 'last' } }, { name: 'asc' }, { id: 'asc' }];
  if (field === 'siteType') return [{ siteType: { name: dir } }, { name: 'asc' }, { id: 'asc' }];
  if (field === 'createdAt' || field === 'updatedAt') return [{ [field]: dir }, { id: 'asc' }];
  return [{ name: dir }, { id: 'asc' }];
}

async function siteDTOs(rows: SiteRow[]): Promise<SiteDTO[]> {
  const names = await userNames(rows.flatMap((r) => [r.createdById, r.updatedById]));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    code: r.code,
    siteType: r.siteType,
    address: r.address,
    city: r.city,
    pincode: r.pincode,
    lat: r.lat,
    lng: r.lng,
    radius: r.radius,
    email: r.email,
    description: r.description,
    contactName: r.contactName,
    countryCode: r.countryCode,
    contactNumber: r.contactNumber,
    createdBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
    createdAt: iso(r.createdAt),
    updatedBy: r.updatedById ? (names.get(r.updatedById) ?? null) : null,
    updatedAt: iso(r.updatedAt),
  }));
}

export async function listSites(auth: AuthContext, q: SiteQuery): Promise<Paginated<SiteDTO>> {
  const where = siteWhere(auth, q);
  const [total, rows] = await prisma.$transaction([
    prisma.site.count({ where }),
    prisma.site.findMany({ where, include: siteInclude, orderBy: siteOrder(q.sort), skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: await siteDTOs(rows), total, page: q.page, pageSize: q.pageSize };
}

async function findSite(auth: AuthContext, id: string) {
  const row = await prisma.site.findFirst({ where: { companyId: auth.companyId, deletedAt: null, id }, include: siteInclude });
  if (!row) throw notFound('Site not found.');
  return row;
}

export const getSite = async (auth: AuthContext, id: string) => (await siteDTOs([await findSite(auth, id)]))[0]!;

export async function siteMap(auth: AuthContext, q: Pick<SiteQuery, 'search' | 'siteTypeId'>): Promise<MapPointsDTO> {
  const where = siteWhere(auth, q);
  const [total, rows] = await prisma.$transaction([
    prisma.site.count({ where }),
    prisma.site.findMany({ where, include: siteInclude, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: MAP_POINT_LIMIT }),
  ]);
  return { points: rows.map((r) => ({ id: r.id, name: r.name, lat: r.lat, lng: r.lng, radius: r.radius, kind: r.siteType?.name ?? null, address: r.address })), total, withoutLocation: 0 };
}

export async function siteOptions(auth: AuthContext): Promise<SiteOptionsDTO> {
  return { siteTypes: await prisma.siteType.findMany({ where: { companyId: auth.companyId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }) };
}

async function checkSiteType(auth: AuthContext, id: string | null) {
  if (id && !(await prisma.siteType.findFirst({ where: { companyId: auth.companyId, id }, select: { id: true } }))) throw badRequest('Site type not found.', { siteTypeId: 'Site type not found' });
}

async function checkSiteCode(auth: AuthContext, code: string | null, exceptId?: string) {
  if (!code) return;
  const dup = await prisma.site.findFirst({ where: { companyId: auth.companyId, deletedAt: null, code: { equals: code, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  if (dup) throw badRequest('That Site ID is already used.', { code: 'Already used by another site' });
}

const siteFields = (i: SiteInputParsed) => ({
  name: i.name,
  code: i.code,
  siteTypeId: i.siteTypeId,
  address: i.address,
  city: i.city,
  pincode: i.pincode,
  lat: i.lat,
  lng: i.lng,
  radius: i.radius,
  email: i.email,
  description: i.description,
  contactName: i.contactName,
  countryCode: i.contactNumber ? i.countryCode : null,
  contactNumber: i.contactNumber,
});

export async function createSite(auth: AuthContext, input: SiteInputParsed) {
  await checkSiteType(auth, input.siteTypeId);
  await checkSiteCode(auth, input.code);
  const row = await withCodeGuard('code', 'Site ID', () =>
    prisma.site.create({ data: { companyId: auth.companyId, ...siteFields(input), createdById: auth.userId, updatedById: auth.userId }, include: siteInclude }),
  );
  return (await siteDTOs([row]))[0]!;
}

export async function updateSite(auth: AuthContext, id: string, input: SiteInputParsed) {
  await findSite(auth, id);
  await checkSiteType(auth, input.siteTypeId);
  await checkSiteCode(auth, input.code, id);
  const row = await withCodeGuard('code', 'Site ID', () => prisma.site.update({ where: { id }, data: { ...siteFields(input), updatedById: auth.userId }, include: siteInclude }));
  return (await siteDTOs([row]))[0]!;
}

export async function deleteSites(auth: AuthContext, ids: string[]): Promise<PlaceBulkResult> {
  const r = await prisma.site.updateMany({ where: { companyId: auth.companyId, deletedAt: null, id: { in: ids } }, data: { deletedAt: new Date(), updatedById: auth.userId } });
  if (!r.count) throw notFound('None of the selected sites were found.');
  return { done: r.count, skipped: [] };
}

/** Sites → geofences with the chosen purpose; the sites are removed. */
export async function convertSites(auth: AuthContext, input: SiteConvertInput): Promise<PlaceBulkResult> {
  const rows = await prisma.site.findMany({ where: { companyId: auth.companyId, deletedAt: null, id: { in: input.ids } } });
  if (!rows.length) throw notFound('None of the selected sites were found.');
  let done = 0;
  for (const s of rows) {
    const [, gone] = await prisma.$transaction([
      prisma.geofence.create({
        data: { companyId: auth.companyId, name: s.name, purpose: input.purpose, address: s.address, lat: s.lat, lng: s.lng, radius: s.radius, description: s.description, createdById: auth.userId, updatedById: auth.userId },
      }),
      prisma.site.updateMany({ where: { id: s.id, deletedAt: null }, data: { deletedAt: new Date(), updatedById: auth.userId } }),
    ]);
    if (gone.count) done++;
  }
  return { done, skipped: [] };
}

export async function sitesCsv(auth: AuthContext, q: Omit<SiteQuery, 'page' | 'pageSize'>) {
  const rows = await prisma.site.findMany({ where: siteWhere(auth, q), include: siteInclude, orderBy: siteOrder(q.sort), take: PLACE_CSV_LIMIT });
  const list = await siteDTOs(rows);
  const header = ['Site', 'Site ID', 'Site Type', 'Address', 'City', 'Pincode', 'Email', 'Description', 'Contact Person', 'Contact Number', 'Latitude', 'Longitude', 'Radius (m)', 'Created By', 'Created Date', 'Last Modified By', 'Last Modified Date'];
  const body = list.map((s) => [s.name, s.code, s.siteType?.name, s.address, s.city, s.pincode, s.email, s.description, s.contactName, phoneOf(s), s.lat, s.lng, s.radius, s.createdBy, s.createdAt, s.updatedBy, s.updatedAt]);
  return { csv: toCsv(header, body), count: list.length };
}

/* ------------------------------------------------------------------ */
/* Geofences                                                           */
/* ------------------------------------------------------------------ */

function geofenceWhere(auth: AuthContext, q: Pick<GeofenceQuery, 'search' | 'purpose'>): Prisma.GeofenceWhereInput {
  const and: Prisma.GeofenceWhereInput[] = [{ companyId: auth.companyId, deletedAt: null }];
  for (const t of searchWords(q.search)) and.push({ OR: [{ name: { contains: t, mode: 'insensitive' } }, { address: { contains: t, mode: 'insensitive' } }] });
  if (q.purpose !== 'all') and.push({ purpose: q.purpose });
  return { AND: and };
}

function geofenceOrder(sort: string | undefined): Prisma.GeofenceOrderByWithRelationInput[] {
  const [field, dir] = sortOf(sort, GEOFENCE_SORTS);
  return field === 'name' ? [{ name: dir }, { id: 'asc' }] : [{ [field]: dir }, { name: 'asc' }, { id: 'asc' }];
}

async function geofenceDTOs(rows: Geofence[]): Promise<GeofenceDTO[]> {
  const names = await userNames(rows.flatMap((r) => [r.createdById, r.updatedById]));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    purpose: r.purpose as GeofencePurpose,
    address: r.address,
    lat: r.lat,
    lng: r.lng,
    radius: r.radius,
    description: r.description,
    createdBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
    createdAt: iso(r.createdAt),
    updatedBy: r.updatedById ? (names.get(r.updatedById) ?? null) : null,
    updatedAt: iso(r.updatedAt),
  }));
}

export async function listGeofences(auth: AuthContext, q: GeofenceQuery): Promise<Paginated<GeofenceDTO>> {
  const where = geofenceWhere(auth, q);
  const [total, rows] = await prisma.$transaction([
    prisma.geofence.count({ where }),
    prisma.geofence.findMany({ where, orderBy: geofenceOrder(q.sort), skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: await geofenceDTOs(rows), total, page: q.page, pageSize: q.pageSize };
}

/** Counts per purpose for the filter chips (search applied, purpose not). */
export async function geofenceCounts(auth: AuthContext, search: string): Promise<Record<GeofencePurpose | 'all', number>> {
  const rows = await prisma.geofence.groupBy({ by: ['purpose'], where: geofenceWhere(auth, { search, purpose: 'all' }), _count: { _all: true } });
  const out = { all: 0, notification: 0, restriction: 0, territory: 0 };
  for (const r of rows) {
    out[r.purpose as GeofencePurpose] = r._count._all;
    out.all += r._count._all;
  }
  return out;
}

async function findGeofence(auth: AuthContext, id: string) {
  const row = await prisma.geofence.findFirst({ where: { companyId: auth.companyId, deletedAt: null, id } });
  if (!row) throw notFound('Geofence not found.');
  return row;
}

export const getGeofence = async (auth: AuthContext, id: string) => (await geofenceDTOs([await findGeofence(auth, id)]))[0]!;

export async function geofenceMap(auth: AuthContext, q: Pick<GeofenceQuery, 'search' | 'purpose'>): Promise<MapPointsDTO> {
  const where = geofenceWhere(auth, q);
  const [total, rows] = await prisma.$transaction([prisma.geofence.count({ where }), prisma.geofence.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: MAP_POINT_LIMIT })]);
  return {
    points: rows.map((r) => ({ id: r.id, name: r.name, lat: r.lat, lng: r.lng, radius: r.radius, kind: GEOFENCE_PURPOSE_LABELS[r.purpose as GeofencePurpose] ?? null, address: r.address })),
    total,
    withoutLocation: 0,
  };
}

const geofenceFields = (i: GeofenceInputParsed) => ({ name: i.name, purpose: i.purpose, address: i.address, lat: i.lat, lng: i.lng, radius: i.radius, description: i.description });

export async function createGeofence(auth: AuthContext, input: GeofenceInputParsed) {
  const row = await prisma.geofence.create({ data: { companyId: auth.companyId, ...geofenceFields(input), createdById: auth.userId, updatedById: auth.userId } });
  return (await geofenceDTOs([row]))[0]!;
}

export async function updateGeofence(auth: AuthContext, id: string, input: GeofenceInputParsed) {
  await findGeofence(auth, id);
  const row = await prisma.geofence.update({ where: { id }, data: { ...geofenceFields(input), updatedById: auth.userId } });
  return (await geofenceDTOs([row]))[0]!;
}

export async function deleteGeofences(auth: AuthContext, ids: string[]): Promise<PlaceBulkResult> {
  const r = await prisma.geofence.updateMany({ where: { companyId: auth.companyId, deletedAt: null, id: { in: ids } }, data: { deletedAt: new Date(), updatedById: auth.userId } });
  if (!r.count) throw notFound('None of the selected geofences were found.');
  return { done: r.count, skipped: [] };
}

/** Geofences → sites of the chosen type; the geofences are removed. */
export async function convertGeofences(auth: AuthContext, input: GeofenceConvertInput & { siteTypeId: string | null }): Promise<PlaceBulkResult> {
  await checkSiteType(auth, input.siteTypeId);
  const rows = await prisma.geofence.findMany({ where: { companyId: auth.companyId, deletedAt: null, id: { in: input.ids } } });
  if (!rows.length) throw notFound('None of the selected geofences were found.');
  let done = 0;
  for (const g of rows) {
    const [, gone] = await prisma.$transaction([
      prisma.site.create({
        data: { companyId: auth.companyId, name: g.name, siteTypeId: input.siteTypeId, address: g.address, lat: g.lat, lng: g.lng, radius: g.radius, description: g.description, createdById: auth.userId, updatedById: auth.userId },
      }),
      prisma.geofence.updateMany({ where: { id: g.id, deletedAt: null }, data: { deletedAt: new Date(), updatedById: auth.userId } }),
    ]);
    if (gone.count) done++;
  }
  return { done, skipped: [] };
}

export async function geofencesCsv(auth: AuthContext, q: Omit<GeofenceQuery, 'page' | 'pageSize'>) {
  const list = await geofenceDTOs(await prisma.geofence.findMany({ where: geofenceWhere(auth, q), orderBy: geofenceOrder(q.sort), take: PLACE_CSV_LIMIT }));
  const header = ['Geofence', 'Purpose', 'Address', 'Latitude', 'Longitude', 'Radius (m)', 'Description', 'Created By', 'Created Date', 'Last Modified By', 'Last Modified Date'];
  const body = list.map((g) => [g.name, GEOFENCE_PURPOSE_LABELS[g.purpose], g.address, g.lat, g.lng, g.radius, g.description, g.createdBy, g.createdAt, g.updatedBy, g.updatedAt]);
  return { csv: toCsv(header, body), count: list.length };
}
