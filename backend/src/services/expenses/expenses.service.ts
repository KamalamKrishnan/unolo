import { Prisma } from '@prisma/client';
import {
  compareMoney,
  distanceAmount,
  EXPENSE_ATTACHMENT_MAX_BYTES,
  EXPENSE_LIVE_STATUSES,
  EXPENSE_SORTS,
  EXPENSE_STATUS_LABELS,
  fromMinor,
  hasPermission,
  PENDING_WITH_ADMIN,
  toMinor,
  type ExpenseAction,
  type ExpenseAttachmentType,
  type ExpenseAttachmentUploadedDTO,
  type ExpenseCategoryOptionDTO,
  type ExpenseDecision,
  type ExpenseDetailDTO,
  type ExpenseDTO,
  type ExpenseListDTO,
  type ExpenseOptionsDTO,
  type ExpenseQuery,
  type ExpenseSettingsDTO,
  type ExpenseStatus,
  type ExpenseSubmitParsed,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, conflict, forbidden, notFound, tooManyRequests, validationError } from '../../utils/errors.js';
import { addDays, dbDate, keyOfDbDate, localDateKey, localTime } from '../../utils/dates.js';
import { toCsv } from '../../utils/csv.js';
import { companyTz, employeeRef, employeeScope } from '../attendance/engine.js';
import { iso, searchWords, sortOf, userNames } from '../clients/common.js';
import { dec } from '../orders/products.service.js';
import { getExpenseSettings } from './config.service.js';
import { sampleReceiptPdf } from './sample-receipt.js';
import { expenseDecided, expensePaid, expenseSubmitted } from '../notifications/events.js';

export const EXPENSE_CSV_LIMIT = 10_000;
const DAY_MS = 86_400_000;
/** Uploaded files not attached to a claim within a day are removed. */
const DRAFT_TTL_MS = DAY_MS;
const MAX_DRAFTS_PER_EMPLOYEE = 20;

/* ------------------------------------------------------------------ */
/* Scope                                                               */
/* ------------------------------------------------------------------ */

/** All-scope callers see every claim; own-scope callers see their own and their reportees' claims. */
export async function expenseScope(auth: AuthContext): Promise<{ all: boolean; employeeIds: string[]; where: Prisma.ExpenseClaimWhereInput }> {
  const base: Prisma.ExpenseClaimWhereInput = { companyId: auth.companyId };
  if (auth.session.user.scope === 'all') return { all: true, employeeIds: [], where: base };
  const employeeIds = (await prisma.employee.findMany({ where: employeeScope(auth), select: { id: true } })).map((e) => e.id);
  return { all: false, employeeIds, where: { ...base, employeeId: { in: employeeIds } } };
}

/* ------------------------------------------------------------------ */
/* Rules (inferred: the reference tenant had no claims)                */
/* ------------------------------------------------------------------ */

type RuleRow = { status: string; pendingWithId: string | null; employee: { userId: string | null } };
const isAll = (auth: AuthContext) => auth.session.user.scope === 'all';
const approver = (auth: AuthContext) => !auth.apiKeyId && hasPermission(auth.session.user.permissions, 'expenses:approve');
const ownClaim = (auth: AuthContext, r: RuleRow) => r.employee.userId === auth.userId;

/**
 * Pending claims are decided by the manager they wait for, or by any all-scope approver (whose
 * decision is final). Nobody decides their own claim.
 */
export const canDecide = (auth: AuthContext, r: RuleRow) => r.status === 'pending' && approver(auth) && !ownClaim(auth, r) && (isAll(auth) || r.pendingWithId === auth.userId);
/** All-scope approvers mark approved claims as paid. */
export const canPay = (auth: AuthContext, r: RuleRow) => r.status === 'approved' && approver(auth) && isAll(auth) && !ownClaim(auth, r);

/* ------------------------------------------------------------------ */
/* DTOs                                                                */
/* ------------------------------------------------------------------ */

const employeeSelect = { id: true, firstName: true, lastName: true, internalId: true, userCode: true, userId: true, designation: { select: { name: true } } } as const;
export const claimInclude = {
  employee: { select: employeeSelect },
  team: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
  pendingWith: { select: { name: true } },
  _count: { select: { attachments: true } },
} satisfies Prisma.ExpenseClaimInclude;
type ClaimRow = Prisma.ExpenseClaimGetPayload<{ include: typeof claimInclude }>;

interface Ctx {
  tz: string;
  settings: ExpenseSettingsDTO;
  now: Date;
}
export const ctxFor = async (companyId: string): Promise<Ctx> => {
  const [tz, settings] = await Promise.all([companyTz(companyId), getExpenseSettings(companyId)]);
  return { tz, settings, now: new Date() };
};

function overdue(r: { status: string; submittedAt: Date; approvedAt: Date | null }, c: Ctx) {
  if (r.status === 'pending') return c.now.getTime() - r.submittedAt.getTime() >= c.settings.pendingOverdueDays * DAY_MS;
  if (r.status === 'approved' && r.approvedAt) return c.now.getTime() - r.approvedAt.getTime() >= c.settings.approvedOverdueDays * DAY_MS;
  return false;
}

const decOrNull = (d: Prisma.Decimal | null) => (d === null ? null : dec(d));

export function toDTO(r: ClaimRow, c: Ctx): ExpenseDTO {
  return {
    id: r.id,
    expenseDate: keyOfDbDate(r.expenseDate),
    submittedAt: iso(r.submittedAt),
    employee: employeeRef(r.employee),
    designation: r.employee.designation?.name ?? null,
    team: r.team,
    category: r.category,
    description: r.description,
    distanceKm: decOrNull(r.distanceKm),
    claimed: dec(r.claimed),
    lastApproved: decOrNull(r.lastApproved),
    approved: decOrNull(r.approved),
    comment: r.comment,
    status: r.status as ExpenseStatus,
    pendingWith: r.status === 'pending' ? (r.pendingWith?.name ?? PENDING_WITH_ADMIN) : null,
    attachmentCount: r._count.attachments,
    overdue: overdue(r, c),
  };
}

export const attachmentUrl = (claimId: string, id: string) => `/api/v1/expenses/${claimId}/attachments/${id}`;

async function detailDTO(auth: AuthContext, id: string, c: Ctx): Promise<ExpenseDetailDTO> {
  const r = await prisma.expenseClaim.findUniqueOrThrow({
    where: { id },
    include: {
      ...claimInclude,
      attachments: { select: { id: true, name: true, mime: true, size: true }, orderBy: { createdAt: 'asc' } },
      actions: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
    },
  });
  const names = await userNames([r.paidById, ...r.actions.map((a) => a.actorId)]);
  return {
    ...toDTO(r, c),
    ratePerKm: decOrNull(r.ratePerKm),
    attachments: r.attachments.map((a) => ({ id: a.id, name: a.name, mime: a.mime as ExpenseAttachmentType, size: a.size, url: attachmentUrl(r.id, a.id) })),
    history: r.actions.map((a) => ({ id: a.id, action: a.action as ExpenseAction, actor: a.actorId ? (names.get(a.actorId) ?? null) : null, amount: decOrNull(a.amount), comment: a.comment, at: iso(a.createdAt) })),
    paidOn: r.paidOn ? keyOfDbDate(r.paidOn) : null,
    paidReference: r.paidReference,
    paidBy: r.paidById ? (names.get(r.paidById) ?? null) : null,
    canDecide: canDecide(auth, r),
    canPay: canPay(auth, r),
    maxApprovable: dec(r.lastApproved ?? r.claimed),
  };
}

async function findInScope(auth: AuthContext, id: string) {
  const scope = await expenseScope(auth);
  const row = await prisma.expenseClaim.findFirst({ where: { ...scope.where, id }, include: claimInclude });
  if (!row) throw notFound('Expense claim not found.');
  return row;
}

export async function getExpense(auth: AuthContext, id: string) {
  await findInScope(auth, id);
  return detailDTO(auth, id, await ctxFor(auth.companyId));
}

export async function getAttachment(auth: AuthContext, claimId: string, id: string) {
  await findInScope(auth, claimId);
  const a = await prisma.expenseAttachment.findFirst({ where: { id, claimId }, select: { name: true, mime: true, bytes: true } });
  if (!a) throw notFound('Attachment not found.');
  return a;
}

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

type Filters = Omit<ExpenseQuery, 'page' | 'pageSize' | 'sort'>;

export async function listWhere(auth: AuthContext, q: Filters): Promise<Prisma.ExpenseClaimWhereInput> {
  const scope = await expenseScope(auth);
  const and: Prisma.ExpenseClaimWhereInput[] = [scope.where, { expenseDate: { gte: dbDate(q.from), lte: dbDate(q.to) } }];
  for (const t of searchWords(q.search))
    and.push({
      OR: [
        { description: { contains: t, mode: 'insensitive' } },
        { category: { name: { contains: t, mode: 'insensitive' } } },
        { team: { name: { contains: t, mode: 'insensitive' } } },
        { employee: { firstName: { contains: t, mode: 'insensitive' } } },
        { employee: { lastName: { contains: t, mode: 'insensitive' } } },
        { employee: { internalId: { contains: t, mode: 'insensitive' } } },
        { employee: { userCode: { contains: t, mode: 'insensitive' } } },
      ],
    });
  if (q.status.length) and.push({ status: { in: q.status } });
  if (q.categoryId.length) and.push({ categoryId: { in: q.categoryId } });
  if (q.teamId.length) and.push({ teamId: { in: q.teamId } });
  if (q.employeeId.length) and.push({ employeeId: { in: q.employeeId } });
  if (q.actionable === 'mine') {
    // The caller's queue: claims waiting for them, plus (for all-scope approvers) those waiting for any admin.
    if (!approver(auth)) and.push({ id: { in: [] } });
    else {
      const waiting: Prisma.ExpenseClaimWhereInput[] = [{ pendingWithId: auth.userId }];
      if (isAll(auth)) waiting.push({ pendingWithId: null });
      // Not the caller's own claims. Spelled out because NOT (userId = me) is never true for employees without a login.
      and.push({ status: 'pending', OR: waiting }, { OR: [{ employee: { userId: null } }, { employee: { userId: { not: auth.userId } } }] });
    }
  }
  return { AND: and };
}

function orderBy(sort: string | undefined): Prisma.ExpenseClaimOrderByWithRelationInput[] {
  const [field, dir] = sortOf(sort ?? 'expenseDate:desc', EXPENSE_SORTS);
  const map: Record<(typeof EXPENSE_SORTS)[number], Prisma.ExpenseClaimOrderByWithRelationInput> = {
    expenseDate: { expenseDate: dir },
    employee: { employee: { firstName: dir } },
    category: { category: { name: dir } },
    distanceKm: { distanceKm: { sort: dir, nulls: 'last' } },
    claimed: { claimed: dir },
    lastApproved: { lastApproved: { sort: dir, nulls: 'last' } },
    team: { team: { name: dir } },
    status: { status: dir },
    submittedAt: { submittedAt: dir },
  };
  return [map[field], { submittedAt: 'desc' }, { id: 'asc' }];
}

export async function listExpenses(auth: AuthContext, q: ExpenseQuery): Promise<ExpenseListDTO> {
  const c = await ctxFor(auth.companyId);
  const where = await listWhere(auth, q);
  const [total, rows, sums] = await Promise.all([
    prisma.expenseClaim.count({ where }),
    prisma.expenseClaim.findMany({ where, include: claimInclude, orderBy: orderBy(q.sort), skip: q.page * q.pageSize, take: q.pageSize }),
    prisma.expenseClaim.aggregate({ where: { AND: [where, { status: { in: [...EXPENSE_LIVE_STATUSES] } }] }, _sum: { claimed: true, approved: true } }),
  ]);
  return { data: rows.map((r) => toDTO(r, c)), total, page: q.page, pageSize: q.pageSize, totals: { claimed: dec(sums._sum.claimed), approved: dec(sums._sum.approved) } };
}

export async function expenseOptions(auth: AuthContext): Promise<ExpenseOptionsDTO> {
  const scope = await expenseScope(auth);
  const [teams, employees, categories] = await Promise.all([
    prisma.team.findMany({ where: { companyId: auth.companyId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.employee.findMany({ where: { ...employeeScope(auth), ...(scope.all ? {} : { id: { in: scope.employeeIds } }) }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], select: { id: true, firstName: true, lastName: true, internalId: true, userCode: true, active: true } }),
    prisma.expenseCategory.findMany({ where: { companyId: auth.companyId }, orderBy: { name: 'asc' }, select: { id: true, name: true, active: true } }),
  ]);
  return { teams, employees: employees.map((e) => ({ ...employeeRef(e), active: e.active })), categories };
}

/* ------------------------------------------------------------------ */
/* Submitting and editing (field app, simulator)                       */
/* ------------------------------------------------------------------ */

interface Claimant {
  id: string;
  userId: string | null;
  teamId: string | null;
  reportingManagerId: string | null;
}
const claimantSelect = { id: true, userId: true, teamId: true, reportingManagerId: true } as const;

async function ownEmployee(auth: AuthContext): Promise<Claimant> {
  if (auth.apiKeyId) throw forbidden();
  const emp = await prisma.employee.findFirst({ where: { companyId: auth.companyId, userId: auth.userId, deletedAt: null, active: true }, select: claimantSelect });
  if (!emp) throw badRequest('Your login is not linked to an active employee record.');
  return emp;
}

/** The reporting manager approves first when the setting is on and their role can approve expenses. */
async function firstApprover(companyId: string, emp: Claimant, settings: ExpenseSettingsDTO): Promise<string | null> {
  if (!settings.managerApproval || !emp.reportingManagerId || emp.reportingManagerId === emp.userId) return null;
  const u = await prisma.user.findFirst({ where: { id: emp.reportingManagerId, companyId, active: true, deletedAt: null }, select: { role: { select: { permissions: true } } } });
  return u?.role.permissions.includes('expenses:approve') ? emp.reportingManagerId : null;
}

const monthBounds = (dateKey: string) => {
  const start = `${dateKey.slice(0, 7)}-01`;
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return { start, next: d.toISOString().slice(0, 10) };
};

/** Amount already used this calendar month in the category (approved amount once decided, else the claim). */
async function monthUsed(db: Prisma.TransactionClient | typeof prisma, employeeId: string, categoryId: string, dateKey: string, exceptId?: string) {
  const { start, next } = monthBounds(dateKey);
  const except = exceptId ? Prisma.sql`AND "id" <> ${exceptId}::uuid` : Prisma.empty;
  const [{ used }] = await db.$queryRaw<[{ used: string }]>`
    SELECT COALESCE(SUM(COALESCE("approved", "claimed")), 0)::text AS used FROM "ExpenseClaim"
    WHERE "employeeId" = ${employeeId}::uuid AND "categoryId" = ${categoryId}::uuid
      AND "status" IN ('pending', 'approved', 'paid') AND "expenseDate" >= ${start}::date AND "expenseDate" < ${next}::date ${except}`;
  return fromMinor(toMinor(used));
}

interface Prepared {
  category: { id: string; name: string; monthlyLimit: Prisma.Decimal | null; ratePerKm: Prisma.Decimal | null };
  amount: string;
  amountField: 'amount' | 'distanceKm';
}

/** Validates a claim against the category, the submission window and the attachments. */
async function prepare(auth: AuthContext, emp: Claimant, input: ExpenseSubmitParsed, c: Ctx, exceptId?: string): Promise<Prepared> {
  const errors: Record<string, string> = {};
  const category = await prisma.expenseCategory.findFirst({ where: { id: input.categoryId, companyId: auth.companyId } });
  if (!category || !category.active) errors.categoryId = 'This category isn’t available';

  const today = localDateKey(c.now, c.tz);
  if (input.expenseDate > today) errors.expenseDate = 'The expense date can’t be in the future';
  else if (input.expenseDate < addDays(today, -c.settings.submissionWindowDays)) errors.expenseDate = `Claims can go back at most ${c.settings.submissionWindowDays} days`;

  let amount: string | null = null;
  const amountField = category?.ratePerKm ? 'distanceKm' : 'amount';
  if (category?.ratePerKm) {
    if (!input.distanceKm) errors.distanceKm = 'Enter the distance travelled';
    else amount = distanceAmount(input.distanceKm, dec(category.ratePerKm));
  } else if (category) {
    if (!input.amount) errors.amount = 'Enter an amount';
    else amount = input.amount;
  }
  if (category && amount && category.perClaimLimit && compareMoney(amount, dec(category.perClaimLimit)) > 0)
    errors[amountField] = `${category.name} claims are limited to ${dec(category.perClaimLimit)} each${category.ratePerKm ? ` (this distance comes to ${amount})` : ''}`;
  if (amount && compareMoney(amount, '0.00') <= 0) errors[amountField] = 'The amount comes to 0';

  if (input.attachmentIds.length) {
    const n = await prisma.expenseAttachment.count({ where: { id: { in: input.attachmentIds }, companyId: auth.companyId, employeeId: emp.id, OR: [{ claimId: null }, ...(exceptId ? [{ claimId: exceptId }] : [])] } });
    if (n !== input.attachmentIds.length) errors.attachmentIds = 'Some files are no longer available. Upload them again.';
  }
  if (category?.receiptRequired && !input.attachmentIds.length) errors.attachmentIds = `${category.name} claims need a receipt`;
  if (Object.keys(errors).length || !category || !amount) throw validationError(errors);
  return { category, amount, amountField };
}

/** Serialises claims per employee and category, then checks the monthly limit. */
async function checkMonthly(tx: Prisma.TransactionClient, emp: Claimant, input: ExpenseSubmitParsed, p: Prepared, exceptId?: string) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${`expense:${emp.id}:${p.category.id}`}))`;
  if (!p.category.monthlyLimit) return;
  const limit = dec(p.category.monthlyLimit);
  const used = await monthUsed(tx, emp.id, p.category.id, input.expenseDate, exceptId);
  const left = fromMinor(toMinor(limit) - toMinor(used));
  if (compareMoney(fromMinor(toMinor(used) + toMinor(p.amount)), limit) > 0)
    throw validationError({ [p.amountField]: `This goes over the monthly ${p.category.name} limit of ${limit} (${compareMoney(left, '0.00') > 0 ? left : '0.00'} left this month)` });
}

async function linkAttachments(tx: Prisma.TransactionClient, emp: Claimant, claimId: string, ids: string[]) {
  if (!ids.length) return;
  const n = await tx.expenseAttachment.updateMany({ where: { id: { in: ids }, employeeId: emp.id, OR: [{ claimId: null }, { claimId }] }, data: { claimId } });
  if (n.count !== ids.length) throw badRequest('Some files are no longer available. Upload them again.', { attachmentIds: 'Upload the files again' });
}

async function submitAs(auth: AuthContext, emp: Claimant, input: ExpenseSubmitParsed): Promise<string> {
  const c = await ctxFor(auth.companyId);
  const p = await prepare(auth, emp, input, c);
  const pendingWithId = await firstApprover(auth.companyId, emp, c.settings);
  const id = await prisma.$transaction(async (tx) => {
    await checkMonthly(tx, emp, input, p);
    const claim = await tx.expenseClaim.create({
      data: {
        companyId: auth.companyId,
        employeeId: emp.id,
        teamId: emp.teamId,
        categoryId: p.category.id,
        expenseDate: dbDate(input.expenseDate),
        description: input.description,
        distanceKm: input.distanceKm,
        ratePerKm: p.category.ratePerKm,
        claimed: p.amount,
        pendingWithId,
        actions: { create: { action: 'submit', actorId: auth.apiKeyId ? null : auth.userId, amount: p.amount } },
      },
      select: { id: true },
    });
    await linkAttachments(tx, emp, claim.id, input.attachmentIds);
    return claim.id;
  });
  await expenseSubmitted(id, auth.apiKeyId ? null : auth.userId);
  return id;
}

export async function submitOwnExpense(auth: AuthContext, input: ExpenseSubmitParsed) {
  const id = await submitAs(auth, await ownEmployee(auth), input);
  return detailDTO(auth, id, await ctxFor(auth.companyId));
}

async function ownPending(auth: AuthContext, emp: Claimant, id: string) {
  const r = await prisma.expenseClaim.findFirst({ where: { id, companyId: auth.companyId, employeeId: emp.id }, select: { id: true, status: true, version: true, lastApproved: true, comment: true } });
  if (!r) throw notFound('Expense claim not found.');
  if (r.status !== 'pending') throw conflict(`This claim is ${EXPENSE_STATUS_LABELS[r.status as ExpenseStatus].toLowerCase()}, so it can’t be changed.`);
  return r;
}

/** The claimant may change a pending claim until someone has approved part of it. */
export async function updateOwnExpense(auth: AuthContext, id: string, input: ExpenseSubmitParsed) {
  const emp = await ownEmployee(auth);
  const r = await ownPending(auth, emp, id);
  if (r.lastApproved) throw conflict('Your manager has already approved this claim, so it can no longer be edited.');
  const c = await ctxFor(auth.companyId);
  const p = await prepare(auth, emp, input, c, id);
  await prisma.$transaction(async (tx) => {
    await checkMonthly(tx, emp, input, p, id);
    const n = await tx.expenseClaim.updateMany({
      where: { id, version: r.version, status: 'pending', lastApproved: null },
      data: { categoryId: p.category.id, expenseDate: dbDate(input.expenseDate), description: input.description, distanceKm: input.distanceKm, ratePerKm: p.category.ratePerKm, claimed: p.amount, version: { increment: 1 } },
    });
    if (n.count !== 1) throw conflict('This claim changed in the meantime. Refresh and try again.');
    await tx.expenseAttachment.deleteMany({ where: { claimId: id, id: { notIn: input.attachmentIds } } });
    await linkAttachments(tx, emp, id, input.attachmentIds);
    await tx.expenseAction.create({ data: { claimId: id, action: 'edit', actorId: auth.userId, amount: p.amount } });
  });
  return detailDTO(auth, id, c);
}

export async function withdrawOwnExpense(auth: AuthContext, id: string, comment: string | null) {
  const emp = await ownEmployee(auth);
  const r = await ownPending(auth, emp, id);
  await prisma.$transaction(async (tx) => {
    const n = await tx.expenseClaim.updateMany({ where: { id, version: r.version, status: 'pending' }, data: { status: 'withdrawn', leftPendingAt: new Date(), pendingWithId: null, comment: comment ?? r.comment, version: { increment: 1 } } });
    if (n.count !== 1) throw conflict('This claim changed in the meantime. Refresh and try again.');
    await tx.expenseAction.create({ data: { claimId: id, action: 'withdraw', actorId: auth.userId, comment } });
  });
  return detailDTO(auth, id, await ctxFor(auth.companyId));
}

/** Field app: the caller's claims with expense dates in a range. */
export async function myExpenses(auth: AuthContext, from: string, to: string) {
  const emp = await ownEmployee(auth);
  const c = await ctxFor(auth.companyId);
  const rows = await prisma.expenseClaim.findMany({ where: { companyId: auth.companyId, employeeId: emp.id, expenseDate: { gte: dbDate(from), lte: dbDate(to) } }, orderBy: [{ expenseDate: 'desc' }, { submittedAt: 'desc' }], select: { id: true }, take: 200 });
  return Promise.all(rows.map((r) => detailDTO(auth, r.id, c)));
}

/** Field app: active categories with their limits. */
export async function categoriesForApp(auth: AuthContext): Promise<ExpenseCategoryOptionDTO[]> {
  const rows = await prisma.expenseCategory.findMany({ where: { companyId: auth.companyId, active: true }, orderBy: { name: 'asc' } });
  return rows.map((r) => ({ id: r.id, name: r.name, perClaimLimit: decOrNull(r.perClaimLimit), monthlyLimit: decOrNull(r.monthlyLimit), ratePerKm: decOrNull(r.ratePerKm), receiptRequired: r.receiptRequired }));
}

/* ------------------------------------------------------------------ */
/* Attachments                                                         */
/* ------------------------------------------------------------------ */

/** The file type from its first bytes; the declared type is never trusted. */
export function sniffAttachment(b: Buffer): ExpenseAttachmentType | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

const safeName = (name: string) => name.replace(/[\\/\u0000-\u001f\u007f]/g, '_').slice(0, 120);

async function storeAttachment(companyId: string, employeeId: string, name: string, buf: Buffer): Promise<ExpenseAttachmentUploadedDTO> {
  if (!buf.length) throw badRequest('The file is empty.', { file: 'The file is empty' });
  if (buf.length > EXPENSE_ATTACHMENT_MAX_BYTES) throw badRequest('Each file must be 700 KB or smaller.', { file: 'Each file must be 700 KB or smaller' });
  const mime = sniffAttachment(buf);
  if (!mime) throw badRequest('Attach a PNG, JPEG or PDF file.', { file: 'Attach a PNG, JPEG or PDF file' });
  // Housekeeping: uploads never attached to a claim are dropped after a day.
  await prisma.expenseAttachment.deleteMany({ where: { companyId, claimId: null, createdAt: { lt: new Date(Date.now() - DRAFT_TTL_MS) } } });
  if ((await prisma.expenseAttachment.count({ where: { employeeId, claimId: null } })) >= MAX_DRAFTS_PER_EMPLOYEE) throw tooManyRequests('Too many files waiting to be attached. Submit or discard your claim first.');
  const row = await prisma.expenseAttachment.create({ data: { companyId, employeeId, name: safeName(name), mime, size: buf.length, bytes: new Uint8Array(buf) }, select: { id: true, name: true, size: true } });
  return { ...row, mime };
}

/** Field app: uploads a receipt (data URL) before the claim is submitted. */
export async function uploadOwnAttachment(auth: AuthContext, input: { name: string; dataUrl: string }) {
  const emp = await ownEmployee(auth);
  const m = /^data:[\w.+/-]{1,100};base64,([A-Za-z0-9+/=]+)$/.exec(input.dataUrl);
  if (!m) throw badRequest('Attach a PNG, JPEG or PDF file.', { file: 'Attach a PNG, JPEG or PDF file' });
  return storeAttachment(auth.companyId, emp.id, input.name, Buffer.from(m[1]!, 'base64'));
}

/* ------------------------------------------------------------------ */
/* Approval and payment                                                */
/* ------------------------------------------------------------------ */

export async function decideExpense(auth: AuthContext, id: string, d: ExpenseDecision) {
  const r = await findInScope(auth, id);
  if (r.status !== 'pending') throw conflict(`This claim is already ${EXPENSE_STATUS_LABELS[r.status as ExpenseStatus].toLowerCase()}.`);
  if (!canDecide(auth, r)) throw forbidden(ownClaim(auth, r) ? 'You can’t decide your own claim.' : 'This claim is waiting for someone else’s approval.');
  const now = new Date();
  let data: Prisma.ExpenseClaimUncheckedUpdateManyInput;
  let amount: string | null = null;
  if (d.decision === 'reject') data = { status: 'rejected', leftPendingAt: now, pendingWithId: null, comment: d.comment };
  else {
    const max = dec(r.lastApproved ?? r.claimed);
    amount = d.amount ?? max;
    if (compareMoney(amount, max) > 0) throw validationError({ amount: `At most ${max}` });
    if (compareMoney(amount, max) < 0 && !d.comment) throw validationError({ comment: 'Explain why less than the requested amount is approved' });
    const comment = d.comment ?? r.comment;
    // An all-scope approver's decision is final; a manager's sends the claim on to an admin.
    data = isAll(auth) ? { status: 'approved', approved: amount, lastApproved: amount, approvedAt: now, leftPendingAt: now, pendingWithId: null, comment } : { lastApproved: amount, pendingWithId: null, comment };
  }
  await prisma.$transaction(async (tx) => {
    const n = await tx.expenseClaim.updateMany({ where: { id, version: r.version, status: 'pending' }, data: { ...data, version: { increment: 1 } } });
    if (n.count !== 1) throw conflict('This claim changed in the meantime. Refresh and try again.');
    await tx.expenseAction.create({ data: { claimId: id, action: d.decision, actorId: auth.userId, amount, comment: d.comment } });
  });
  await expenseDecided(id, auth.userId);
  return getExpense(auth, id);
}

export async function payExpense(auth: AuthContext, id: string, input: { paidOn: string; reference: string | null }) {
  const r = await findInScope(auth, id);
  if (r.status !== 'approved') throw conflict(r.status === 'paid' ? 'This claim is already paid.' : `Only approved claims can be paid; this one is ${EXPENSE_STATUS_LABELS[r.status as ExpenseStatus].toLowerCase()}.`);
  if (!canPay(auth, r)) throw forbidden(ownClaim(auth, r) ? 'You can’t mark your own claim as paid.' : 'You cannot mark this claim as paid.');
  const c = await ctxFor(auth.companyId);
  if (input.paidOn > localDateKey(c.now, c.tz)) throw validationError({ paidOn: 'The payment date can’t be in the future' });
  if (r.approvedAt && input.paidOn < localDateKey(r.approvedAt, c.tz)) throw validationError({ paidOn: 'The payment date can’t be before the claim was approved' });
  await prisma.$transaction(async (tx) => {
    const n = await tx.expenseClaim.updateMany({ where: { id, version: r.version, status: 'approved' }, data: { status: 'paid', paidAt: c.now, paidOn: dbDate(input.paidOn), paidReference: input.reference, paidById: auth.userId, version: { increment: 1 } } });
    if (n.count !== 1) throw conflict('This claim changed in the meantime. Refresh and try again.');
    await tx.expenseAction.create({ data: { claimId: id, action: 'pay', actorId: auth.userId, amount: r.approved, comment: input.reference ? `Reference: ${input.reference}` : null } });
  });
  await expensePaid(id, auth.userId);
  return detailDTO(auth, id, c);
}

/* ------------------------------------------------------------------ */
/* Development simulator                                               */
/* ------------------------------------------------------------------ */

const SAMPLE_DESCRIPTIONS = ['Client visit', 'Distributor meeting', 'Market survey', 'Stock audit', 'Route visit', 'Team review'];
const pickOne = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]!;

/**
 * Submits a claim as an employee, as the mobile app would: a random active category (unless given),
 * an amount within the per-claim and remaining monthly limit, and a sample receipt when one is required.
 * All-scope callers may act for any active employee; others only for themselves. Disabled unless
 * ENABLE_DEVICE_SIMULATOR is set (checked by the route).
 */
export async function simulateExpense(auth: AuthContext, input: { employeeId: string | null; categoryId: string | null }) {
  let emp: Claimant;
  if (isAll(auth) && input.employeeId) {
    const e = await prisma.employee.findFirst({ where: { id: input.employeeId, companyId: auth.companyId, deletedAt: null, active: true }, select: claimantSelect });
    if (!e) throw badRequest('Choose an active employee.', { employeeId: 'Choose an active employee' });
    emp = e;
  } else emp = await ownEmployee(auth);

  const categories = await prisma.expenseCategory.findMany({ where: { companyId: auth.companyId, active: true, ...(input.categoryId ? { id: input.categoryId } : {}) } });
  if (!categories.length) throw badRequest(input.categoryId ? 'Choose an active category.' : 'Add an active expense category first.', input.categoryId ? { categoryId: 'Choose an active category' } : undefined);
  const c = await ctxFor(auth.companyId);
  const today = localDateKey(c.now, c.tz);
  const expenseDate = addDays(today, -Math.floor(Math.random() * Math.min(3, c.settings.submissionWindowDays + 1)));

  // Prefer a category with room left this month.
  for (const cat of [...categories].sort(() => Math.random() - 0.5)) {
    const left = cat.monthlyLimit ? toMinor(dec(cat.monthlyLimit)) - toMinor(await monthUsed(prisma, emp.id, cat.id, expenseDate)) : 1_000_000n;
    const perClaim = cat.perClaimLimit ? toMinor(dec(cat.perClaimLimit)) : 200_000n;
    const cap = left < perClaim ? left : perClaim;
    if (cap < 100n) continue;
    let amount: string | null = null;
    let distanceKm: string | null = null;
    if (cat.ratePerKm) {
      const rate = toMinor(dec(cat.ratePerKm));
      const maxKm = (cap * 100n) / rate / 100n; // whole km within the cap
      if (maxKm < 1n) continue;
      const km = 1n + BigInt(Math.floor(Math.random() * Number(maxKm < 120n ? maxKm : 120n)));
      distanceKm = `${km}.00`;
    } else {
      const max = Number(cap / 1000n); // in tens
      amount = fromMinor(BigInt(Math.max(1, 1 + Math.floor(Math.random() * Math.max(1, max)))) * 1000n);
      if (toMinor(amount) > cap) amount = fromMinor(cap);
    }
    const receipt = () => sampleReceiptPdf(['SAMPLE RECEIPT (simulated)', '', `Date: ${expenseDate}`, `Category: ${cat.name}`, `Amount: ${amount ?? distanceAmount(distanceKm!, dec(cat.ratePerKm))}`, '', 'Synthetic document for development.']);
    const attachmentIds = cat.receiptRequired ? [(await storeAttachment(auth.companyId, emp.id, 'sample-receipt.pdf', receipt())).id] : [];
    const id = await submitAs(auth, emp, { categoryId: cat.id, expenseDate, description: `${pickOne(SAMPLE_DESCRIPTIONS)} (simulated)`, amount, distanceKm, attachmentIds });
    return detailDTO(auth, id, c);
  }
  throw badRequest('This employee has reached the monthly limit in every category.');
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

export async function expensesCsv(auth: AuthContext, q: Omit<ExpenseQuery, 'page' | 'pageSize'>) {
  const c = await ctxFor(auth.companyId);
  const rows = await prisma.expenseClaim.findMany({ where: await listWhere(auth, q), include: claimInclude, orderBy: orderBy(q.sort), take: EXPENSE_CSV_LIMIT });
  const header = ['Expense Date', 'Employee Name', 'Employee ID', 'Designation', 'Description', 'Category', 'Distance Travelled (km)', 'Claimed Amount', 'Last Approved Amount', 'Approved Amount', 'Status', 'Comment', 'Team', 'Pending With', 'Submitted At', 'Paid On', 'Payment Reference'];
  const body = rows.map((r) => {
    const e = toDTO(r, c);
    return [
      e.expenseDate,
      e.employee.name,
      e.employee.code,
      e.designation ?? '',
      e.description,
      e.category.name,
      e.distanceKm ?? '',
      e.claimed,
      e.lastApproved ?? '',
      e.approved ?? '',
      EXPENSE_STATUS_LABELS[e.status],
      e.comment ?? '',
      e.team?.name ?? '',
      e.pendingWith ?? '',
      `${localDateKey(r.submittedAt, c.tz)} ${localTime(r.submittedAt, c.tz)}`,
      r.paidOn ? keyOfDbDate(r.paidOn) : '',
      r.paidReference ?? '',
    ];
  });
  return { csv: toCsv(header, body), count: rows.length };
}
