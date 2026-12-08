import type { ExpenseCategory } from '../../generated/prisma/client.js';
import { API_KEY_MODULES, type ApiKeyDTO, type ApiKeyInput, type CreatedApiKey, type ExpenseCategoryDTO, type ExpenseCategoryInput, type ModuleKey, type SiteTypeDTO, type SiteTypeInput } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';
import { randomToken, sha256 } from '../../utils/crypto.js';
import { audit, type ClientInfo } from '../audit.js';

const nameTaken = (label: string) => new AppError(409, 'CONFLICT', `${label} with this name already exists.`, { name: `${label} with this name already exists.` });

/* ---------------- Site types ---------------- */

export async function listSiteTypes(companyId: string): Promise<SiteTypeDTO[]> {
  const rows = await prisma.siteType.findMany({ where: { companyId }, orderBy: { name: 'asc' } });
  return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt.toISOString() }));
}

async function siteTypeNameFree(companyId: string, name: string, exceptId?: string) {
  if (await prisma.siteType.findFirst({ where: { companyId, name: { equals: name, mode: 'insensitive' }, NOT: exceptId ? { id: exceptId } : undefined } })) throw nameTaken('A site type');
}

export async function saveSiteType(companyId: string, input: SiteTypeInput, id?: string) {
  await siteTypeNameFree(companyId, input.name, id);
  if (id) {
    if (!(await prisma.siteType.findFirst({ where: { id, companyId } }))) throw notFound('Site type not found.');
    return prisma.siteType.update({ where: { id }, data: { name: input.name } });
  }
  return prisma.siteType.create({ data: { companyId, name: input.name } });
}

export async function deleteSiteType(companyId: string, id: string) {
  const type = await prisma.siteType.findFirst({ where: { id, companyId }, select: { id: true } });
  if (!type) throw notFound('Site type not found.');
  const inUse = await prisma.site.count({ where: { siteTypeId: id, deletedAt: null } });
  if (inUse) throw conflict(`${inUse} site${inUse === 1 ? ' uses' : 's use'} this site type. Change their type first.`);
  // Deleted sites keep no link to a removed type.
  await prisma.$transaction([prisma.site.updateMany({ where: { siteTypeId: id }, data: { siteTypeId: null } }), prisma.siteType.delete({ where: { id } })]);
}

/* ---------------- Expense categories ---------------- */

const num = (d: { toNumber(): number } | null) => (d === null ? null : d.toNumber());
const toCategoryDTO = (c: ExpenseCategory): ExpenseCategoryDTO => ({
  id: c.id,
  name: c.name,
  active: c.active,
  enableForAdvances: c.enableForAdvances,
  perClaimLimit: num(c.perClaimLimit),
  monthlyLimit: num(c.monthlyLimit),
  receiptRequired: c.receiptRequired,
  ratePerKm: num(c.ratePerKm),
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

export async function listExpenseCategories(companyId: string): Promise<ExpenseCategoryDTO[]> {
  return (await prisma.expenseCategory.findMany({ where: { companyId }, orderBy: { name: 'asc' } })).map(toCategoryDTO);
}

type CategoryParsed = Required<Omit<ExpenseCategoryInput, 'perClaimLimit' | 'monthlyLimit' | 'ratePerKm'>> & { perClaimLimit: number | null; monthlyLimit: number | null; ratePerKm: number | null };

export async function saveExpenseCategory(companyId: string, input: CategoryParsed, id?: string) {
  const clash = await prisma.expenseCategory.findFirst({ where: { companyId, name: { equals: input.name, mode: 'insensitive' }, NOT: id ? { id } : undefined } });
  if (clash) throw nameTaken('A category');
  const data = { name: input.name, active: input.active, enableForAdvances: input.enableForAdvances, perClaimLimit: input.perClaimLimit, monthlyLimit: input.monthlyLimit, receiptRequired: input.receiptRequired, ratePerKm: input.ratePerKm };
  if (id) {
    if (!(await prisma.expenseCategory.findFirst({ where: { id, companyId } }))) throw notFound('Category not found.');
    return toCategoryDTO(await prisma.expenseCategory.update({ where: { id }, data }));
  }
  return toCategoryDTO(await prisma.expenseCategory.create({ data: { companyId, ...data } }));
}

/** Toggle switches in the list (Status, Enable For Advances) without resending the whole record. */
export async function patchExpenseCategory(companyId: string, id: string, patch: { active?: boolean; enableForAdvances?: boolean }) {
  if (!(await prisma.expenseCategory.findFirst({ where: { id, companyId } }))) throw notFound('Category not found.');
  return toCategoryDTO(await prisma.expenseCategory.update({ where: { id }, data: patch }));
}

export async function deleteExpenseCategory(companyId: string, id: string) {
  if (!(await prisma.expenseCategory.findFirst({ where: { id, companyId }, select: { id: true } }))) throw notFound('Category not found.');
  // Claims keep their category; turn the category off instead to stop new claims.
  const inUse = await prisma.expenseClaim.count({ where: { categoryId: id } });
  if (inUse) throw conflict(`${inUse} expense claim${inUse === 1 ? ' uses' : 's use'} this category. Turn it off instead to stop new claims.`);
  await prisma.expenseCategory.delete({ where: { id } });
}

/* ---------------- API keys ---------------- */

const KEY_PREFIX = 'fo_live_';

async function toApiKeyDTOs(companyId: string): Promise<ApiKeyDTO[]> {
  const rows = await prisma.apiKey.findMany({ where: { companyId }, orderBy: [{ revokedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }] });
  const creators = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.createdById).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const nameOf = new Map(creators.map((c) => [c.id, c.name]));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    modules: r.modules as ModuleKey[],
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdById ? (nameOf.get(r.createdById) ?? null) : null,
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
    revokedAt: r.revokedAt?.toISOString() ?? null,
  }));
}

export const listApiKeys = toApiKeyDTOs;

export async function createApiKey(companyId: string, input: ApiKeyInput, actorId: string, client: ClientInfo): Promise<CreatedApiKey> {
  const modules = [...new Set(input.modules)].filter((m) => (API_KEY_MODULES as readonly string[]).includes(m));
  const key = KEY_PREFIX + randomToken();
  const row = await prisma.apiKey.create({ data: { companyId, name: input.name, prefix: key.slice(0, 14), keyHash: sha256(key), modules, createdById: actorId } });
  await audit('api_key.created', { userId: actorId, companyId, meta: { apiKeyId: row.id, modules } }, client);
  const dto = (await toApiKeyDTOs(companyId)).find((k) => k.id === row.id)!;
  return { apiKey: dto, key };
}

export async function revokeApiKey(companyId: string, id: string, actorId: string, client: ClientInfo) {
  const row = await prisma.apiKey.findFirst({ where: { id, companyId } });
  if (!row) throw notFound('Key not found.');
  if (!row.revokedAt) await prisma.apiKey.update({ where: { id }, data: { revokedAt: new Date() } });
  await audit('api_key.revoked', { userId: actorId, companyId, meta: { apiKeyId: id } }, client);
}

export const isApiKeyToken = (token: string) => token.startsWith(KEY_PREFIX);

/** Resolves a presented API key. lastUsedAt is updated at most once a minute. */
export async function resolveApiKey(token: string) {
  const row = await prisma.apiKey.findUnique({ where: { keyHash: sha256(token) }, include: { company: { omit: { logo: true } } } });
  if (!row || row.revokedAt) return null;
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) await prisma.apiKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
  return row;
}
