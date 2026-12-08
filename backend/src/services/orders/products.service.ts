import { Prisma, type Product } from '../../generated/prisma/client.js';
import { PRODUCT_SORTS, type Paginated, type ProductDTO, type ProductInputParsed, type ProductOptionsDTO, type ProductQuery, fileUrl } from '@fieldops/shared';
import { setAttachedFiles } from '../files/files.service.js';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, notFound } from '../../utils/errors.js';
import { toCsv } from '../../utils/csv.js';
import { iso, searchWords, sortOf, userNames, withCodeGuard } from '../clients/common.js';

export const PRODUCT_CSV_LIMIT = 10_000;

/** Prisma Decimal → "12.50" */
export const dec = (d: Prisma.Decimal | null | undefined) => (d ?? new Prisma.Decimal(0)).toFixed(2);

/** Products are a company-wide catalogue: everyone with orders:view reads all of them. */
const live = (auth: AuthContext): Prisma.ProductWhereInput => ({ companyId: auth.companyId, deletedAt: null });

function listWhere(auth: AuthContext, q: Omit<ProductQuery, 'page' | 'pageSize' | 'sort'>): Prisma.ProductWhereInput {
  const and: Prisma.ProductWhereInput[] = [live(auth)];
  for (const t of searchWords(q.search))
    and.push({
      OR: [
        { name: { contains: t, mode: 'insensitive' } },
        { code: { contains: t, mode: 'insensitive' } },
        { description: { contains: t, mode: 'insensitive' } },
        { category: { contains: t, mode: 'insensitive' } },
      ],
    });
  if (q.category.length) and.push({ category: { in: q.category } });
  if (q.tax !== 'all') and.push({ taxApplicable: q.tax === 'yes' });
  if (q.discount !== 'all') and.push({ discountApplicable: q.discount === 'yes' });
  return { AND: and };
}

function orderBy(sort: string | undefined): Prisma.ProductOrderByWithRelationInput[] {
  const [field, dir] = sortOf(sort, PRODUCT_SORTS);
  const nulls = (f: 'category') => ({ [f]: { sort: dir, nulls: 'last' } }) as Prisma.ProductOrderByWithRelationInput;
  return [field === 'category' ? nulls('category') : ({ [field]: dir } as Prisma.ProductOrderByWithRelationInput), { name: 'asc' }, { id: 'asc' }];
}

async function toDTOs(rows: Product[]): Promise<ProductDTO[]> {
  const names = await userNames(rows.map((r) => r.createdById));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    code: r.code,
    description: r.description,
    category: r.category,
    listPrice: dec(r.listPrice),
    taxApplicable: r.taxApplicable,
    taxPct: dec(r.taxPct),
    discountApplicable: r.discountApplicable,
    maxDiscountPct: dec(r.maxDiscountPct),
    imageUrl: r.imageFileId ? fileUrl(r.imageFileId) : null,
    createdBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
  }));
}

export async function listProducts(auth: AuthContext, q: ProductQuery): Promise<Paginated<ProductDTO>> {
  const where = listWhere(auth, q);
  const [total, rows] = await prisma.$transaction([
    prisma.product.count({ where }),
    prisma.product.findMany({ where, orderBy: orderBy(q.sort), skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: await toDTOs(rows), total, page: q.page, pageSize: q.pageSize };
}

export async function getProduct(auth: AuthContext, id: string) {
  const row = await prisma.product.findFirst({ where: { ...live(auth), id } });
  if (!row) throw notFound('Product not found.');
  return (await toDTOs([row]))[0]!;
}

export async function productOptions(auth: AuthContext): Promise<ProductOptionsDTO> {
  const rows = await prisma.product.findMany({ where: { ...live(auth), category: { not: null } }, distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } });
  return { categories: rows.map((r) => r.category!) };
}

/** SKU IDs are compared ignoring case, matching the partial unique index. */
async function checkCode(auth: AuthContext, code: string, exceptId?: string) {
  const clash = await prisma.product.findFirst({ where: { ...live(auth), code: { equals: code, mode: 'insensitive' }, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true } });
  if (clash) throw badRequest('That SKU ID is already used.', { code: 'Already used' });
}

const data = (input: ProductInputParsed) => ({
  name: input.name,
  code: input.code,
  description: input.description,
  category: input.category,
  listPrice: input.listPrice,
  taxApplicable: input.taxApplicable,
  taxPct: input.taxPct,
  discountApplicable: input.discountApplicable,
  maxDiscountPct: input.maxDiscountPct,
});

export async function createProduct(auth: AuthContext, input: ProductInputParsed) {
  await checkCode(auth, input.code);
  const created = await withCodeGuard('code', 'SKU ID', () => prisma.product.create({ data: { companyId: auth.companyId, ...data(input), createdById: auth.userId, updatedById: auth.userId } }));
  const row = await applyImage(auth, created, input.imageFileId);
  return (await toDTOs([row]))[0]!;
}

/** Changing a product never touches past orders: their lines keep a copy of the name, SKU ID and prices. */
export async function updateProduct(auth: AuthContext, id: string, input: ProductInputParsed) {
  await getProduct(auth, id);
  await checkCode(auth, input.code, id);
  const updated = await withCodeGuard('code', 'SKU ID', () => prisma.product.update({ where: { id }, data: { ...data(input), updatedById: auth.userId } }));
  const row = await applyImage(auth, updated, input.imageFileId);
  return (await toDTOs([row]))[0]!;
}

/** Sets or removes the product image (undefined keeps it). The previous image file is deleted. */
async function applyImage(auth: AuthContext, row: Product, imageFileId: string | null | undefined): Promise<Product> {
  if (imageFileId === undefined || imageFileId === row.imageFileId) return row;
  return prisma.$transaction(async (tx) => {
    const next = await tx.product.update({ where: { id: row.id }, data: { imageFileId: null } });
    await setAttachedFiles(tx, auth, ['product_image'], { type: 'product', id: row.id }, imageFileId ? [imageFileId] : [], { field: 'imageFileId' });
    return imageFileId ? tx.product.update({ where: { id: row.id }, data: { imageFileId } }) : next;
  });
}

/** Soft delete: past order lines keep their copy and their link. */
export async function deleteProducts(auth: AuthContext, ids: string[]) {
  const { count } = await prisma.product.updateMany({ where: { ...live(auth), id: { in: ids } }, data: { deletedAt: new Date(), updatedById: auth.userId } });
  return { deleted: count, skipped: ids.length - count };
}

export async function productsCsv(auth: AuthContext, q: Omit<ProductQuery, 'page' | 'pageSize'>) {
  const rows = await prisma.product.findMany({ where: listWhere(auth, q), orderBy: orderBy(q.sort), take: PRODUCT_CSV_LIMIT });
  const dtos = await toDTOs(rows);
  const header = ['SKU Name', 'SKU ID', 'SKU Description', 'Category', 'List Price', 'Tax Applicable', 'Tax %', 'Discount Applicable', 'Max Discount Rate %', 'Created By', 'Created At'];
  const yes = (b: boolean) => (b ? 'Yes' : 'No');
  const body = dtos.map((p) => [p.name, p.code, p.description ?? '', p.category ?? '', p.listPrice, yes(p.taxApplicable), p.taxPct, yes(p.discountApplicable), p.maxDiscountPct, p.createdBy ?? '', p.createdAt]);
  return { csv: toCsv(header, body), count: dtos.length };
}
