import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { BulkResult, CustomFieldValues, EmployeeBulkInput, EmployeeDTO, EmployeeInputParsed, Paginated, SaveEmployeeResult } from '@fieldops/shared';
import { validateCustomFieldValues } from '../settings/customFields.service.js';
import type { z } from 'zod';
import type { employeeListQuerySchema } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { AppError, notFound } from '../../utils/errors.js';
import { audit, type ClientInfo } from '../audit.js';
import { createInvite, unusablePasswordHash } from '../invites.js';

type ListQuery = z.output<typeof employeeListQuerySchema>;

const include = {
  team: { select: { id: true, name: true } },
  designation: { select: { id: true, name: true } },
  reportingManager: { select: { id: true, name: true } },
  leavePolicy: { select: { id: true, name: true } },
  holidayPlan: { select: { id: true, name: true } },
  user: { select: { id: true, active: true, lastLoginAt: true, deletedAt: true } },
} satisfies Prisma.EmployeeInclude;
type Row = Prisma.EmployeeGetPayload<{ include: typeof include }>;

export function toDTO(e: Row): EmployeeDTO {
  const login = e.user && !e.user.deletedAt ? e.user : null;
  return {
    id: e.id,
    firstName: e.firstName,
    lastName: e.lastName,
    name: `${e.firstName} ${e.lastName}`.trim(),
    email: e.email,
    countryCode: e.countryCode,
    phone: e.phone,
    internalId: e.internalId,
    userCode: e.userCode,
    joiningDate: e.joiningDate ? e.joiningDate.toISOString().slice(0, 10) : null,
    active: e.active,
    team: e.team,
    designation: e.designation,
    reportingManager: e.reportingManager,
    leavePolicy: e.leavePolicy,
    holidayPlan: e.holidayPlan,
    customFields: (e.customFields ?? {}) as CustomFieldValues,
    loginAccess: !!login?.active,
    invitePending: !!login?.active && !login.lastLoginAt,
    deviceBound: !!e.deviceId,
    createdAt: e.createdAt.toISOString(),
  };
}

function whereFor(companyId: string, q: Omit<ListQuery, 'page' | 'pageSize' | 'sort'>): Prisma.EmployeeWhereInput {
  const where: Prisma.EmployeeWhereInput = { companyId, deletedAt: null };
  if (q.status === 'active') where.active = true;
  if (q.status === 'inactive') where.active = false;
  if (q.teamId.length) where.teamId = { in: q.teamId };
  if (q.designationId.length) where.designationId = { in: q.designationId };
  if (q.reportingManagerId.length) where.reportingManagerId = { in: q.reportingManagerId };
  const s = q.search.trim();
  if (s) {
    const terms = s.split(/\s+/).slice(0, 4);
    // Every word must match some field, so "anita rao" finds first + last name.
    where.AND = terms.map((t) => ({
      OR: [
        { firstName: { contains: t, mode: 'insensitive' as const } },
        { lastName: { contains: t, mode: 'insensitive' as const } },
        { email: { contains: t, mode: 'insensitive' as const } },
        { internalId: { contains: t, mode: 'insensitive' as const } },
        { userCode: { contains: t, mode: 'insensitive' as const } },
        { phone: { contains: t } },
      ],
    }));
  }
  return where;
}

function orderFor(sort: string | undefined): Prisma.EmployeeOrderByWithRelationInput[] {
  const [field = 'name', dir = 'asc'] = (sort ?? 'name:asc').split(':') as [string, 'asc' | 'desc'];
  switch (field) {
    case 'employeeId':
      return [{ internalId: { sort: dir, nulls: 'last' } }, { id: 'asc' }];
    case 'joiningDate':
      return [{ joiningDate: { sort: dir, nulls: 'last' } }, { id: 'asc' }];
    case 'team':
      return [{ team: { name: dir } }, { firstName: 'asc' }, { id: 'asc' }];
    case 'designation':
      return [{ designation: { name: dir } }, { firstName: 'asc' }, { id: 'asc' }];
    case 'createdAt':
      return [{ createdAt: dir }, { id: 'asc' }];
    default:
      return [{ firstName: dir }, { lastName: dir }, { id: 'asc' }];
  }
}

export async function listEmployees(companyId: string, q: ListQuery): Promise<Paginated<EmployeeDTO>> {
  const where = whereFor(companyId, q);
  const [total, rows] = await prisma.$transaction([
    prisma.employee.count({ where }),
    prisma.employee.findMany({ where, include, orderBy: orderFor(q.sort), skip: q.page * q.pageSize, take: q.pageSize }),
  ]);
  return { data: rows.map(toDTO), total, page: q.page, pageSize: q.pageSize };
}

export async function getEmployee(companyId: string, id: string): Promise<EmployeeDTO> {
  const e = await prisma.employee.findFirst({ where: { id, companyId, deletedAt: null }, include });
  if (!e) throw notFound('Employee not found.');
  return toDTO(e);
}

/* ---------------- Validation of references and uniqueness ---------------- */

const fieldError = (status: number, field: string, message: string) => new AppError(status, status === 409 ? 'CONFLICT' : 'BAD_REQUEST', message, { [field]: message });

async function assertRefs(companyId: string, input: EmployeeInputParsed) {
  const [team, designation, manager, policy, plan] = await Promise.all([
    input.teamId ? prisma.team.findFirst({ where: { id: input.teamId, companyId }, select: { id: true } }) : null,
    input.designationId ? prisma.designation.findFirst({ where: { id: input.designationId, companyId }, select: { id: true } }) : null,
    prisma.user.findFirst({ where: { id: input.reportingManagerId, companyId, deletedAt: null, employee: null }, select: { id: true } }),
    input.leavePolicyId ? prisma.leavePolicy.findFirst({ where: { id: input.leavePolicyId, companyId }, select: { id: true } }) : null,
    input.holidayPlanId ? prisma.holidayPlan.findFirst({ where: { id: input.holidayPlanId, companyId }, select: { id: true } }) : null,
  ]);
  if (input.leavePolicyId && !policy) throw fieldError(400, 'leavePolicyId', 'Leave policy not found.');
  if (input.holidayPlanId && !plan) throw fieldError(400, 'holidayPlanId', 'Holiday plan not found.');
  if (input.teamId && !team) throw fieldError(400, 'teamId', 'Team not found.');
  if (input.designationId && !designation) throw fieldError(400, 'designationId', 'Designation not found.');
  if (!manager) throw fieldError(400, 'reportingManagerId', 'Choose an admin as reporting manager.');
}

async function assertUnique(companyId: string, input: EmployeeInputParsed, exceptId?: string) {
  const email = input.email.toLowerCase();
  const [byEmail, byInternal] = await Promise.all([
    prisma.employee.findFirst({ where: { companyId, emailNormalized: email, deletedAt: null, NOT: exceptId ? { id: exceptId } : undefined }, select: { id: true } }),
    input.internalId
      ? prisma.employee.findFirst({ where: { companyId, internalId: input.internalId, deletedAt: null, NOT: exceptId ? { id: exceptId } : undefined }, select: { id: true } })
      : null,
  ]);
  if (byEmail) throw fieldError(409, 'email', 'Another employee already uses this email.');
  if (byInternal) throw fieldError(409, 'internalId', 'Another employee already uses this ID.');
}

/** Panel logins are global (email is the sign-in name), so check across all users. */
async function assertLoginEmailFree(email: string, exceptUserId?: string | null) {
  const u = await prisma.user.findUnique({ where: { emailNormalized: email.toLowerCase() }, select: { id: true } });
  if (u && u.id !== exceptUserId) throw fieldError(409, 'email', 'This email is already used by another login.');
}

async function newUserCode(): Promise<string> {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  for (let attempt = 0; attempt < 10; attempt++) {
    const bytes = randomBytes(8);
    const code = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    if (!(await prisma.employee.findUnique({ where: { userCode: code }, select: { id: true } }))) return code;
  }
  throw new Error('Could not generate a unique user code');
}

async function marketingRoleId(companyId: string) {
  const role = await prisma.role.findFirst({ where: { companyId, key: 'MARKETING_PERSON' }, select: { id: true } });
  if (!role) throw new AppError(409, 'CONFLICT', 'The Marketing Person role is missing, so a login cannot be created.');
  return role.id;
}

const fullName = (i: EmployeeInputParsed) => `${i.firstName} ${i.lastName}`.trim();

const employeeData = (i: EmployeeInputParsed) => ({
  firstName: i.firstName,
  lastName: i.lastName,
  email: i.email,
  emailNormalized: i.email.toLowerCase(),
  countryCode: i.countryCode,
  phone: i.phone,
  internalId: i.internalId,
  teamId: i.teamId ?? null,
  designationId: i.designationId ?? null,
  reportingManagerId: i.reportingManagerId,
  leavePolicyId: i.leavePolicyId ?? null,
  holidayPlanId: i.holidayPlanId ?? null,
  joiningDate: i.joiningDate ? new Date(`${i.joiningDate}T00:00:00Z`) : null,
  active: i.active,
});

/* ---------------- Create / update / delete ---------------- */

export async function createEmployee(companyId: string, input: EmployeeInputParsed, actorId: string, client: ClientInfo): Promise<SaveEmployeeResult> {
  await assertRefs(companyId, input);
  await assertUnique(companyId, input);
  const customFields = await validateCustomFieldValues(companyId, input.customFields);
  const wantsLogin = input.loginAccess && input.active;
  if (wantsLogin) await assertLoginEmailFree(input.email);

  const userCode = await newUserCode();
  const passwordHash = wantsLogin ? await unusablePasswordHash() : null;
  const roleId = wantsLogin ? await marketingRoleId(companyId) : null;

  const created = await prisma.$transaction(async (tx) => {
    const user =
      wantsLogin && roleId && passwordHash
        ? await tx.user.create({ data: { companyId, roleId, email: input.email, emailNormalized: input.email.toLowerCase(), name: fullName(input), passwordHash } })
        : null;
    return tx.employee.create({ data: { companyId, userCode, userId: user?.id ?? null, ...employeeData(input), customFields }, include });
  });

  const inviteUrl = created.user ? await createInvite({ id: created.user.id, email: input.email }) : undefined;
  await audit('employee.created', { userId: actorId, companyId, meta: { employeeId: created.id, loginAccess: !!created.user } }, client);
  return { employee: toDTO(created), inviteUrl };
}

export async function updateEmployee(companyId: string, id: string, input: EmployeeInputParsed, actorId: string, client: ClientInfo): Promise<SaveEmployeeResult> {
  const existing = await prisma.employee.findFirst({ where: { id, companyId, deletedAt: null }, include: { user: true } });
  if (!existing) throw notFound('Employee not found.');
  await assertRefs(companyId, input);
  await assertUnique(companyId, input, id);
  const customFields = await validateCustomFieldValues(companyId, input.customFields, (existing.customFields ?? {}) as CustomFieldValues);

  const user = existing.user && !existing.user.deletedAt ? existing.user : null;
  const wantsLogin = input.loginAccess && input.active;
  if (user || wantsLogin) await assertLoginEmailFree(input.email, user?.id);

  let inviteUrl: string | undefined;
  const needsNewLogin = wantsLogin && !user;
  const [roleId, passwordHash] = needsNewLogin ? await Promise.all([marketingRoleId(companyId), unusablePasswordHash()]) : [null, null];
  let newUserId: string | null = null;

  const updated = await prisma.$transaction(async (tx) => {
    if (needsNewLogin && roleId && passwordHash) {
      const u = await tx.user.create({ data: { companyId, roleId, email: input.email, emailNormalized: input.email.toLowerCase(), name: fullName(input), passwordHash } });
      newUserId = u.id;
    }
    if (user) {
      await tx.user.update({
        where: { id: user.id },
        data: { email: input.email, emailNormalized: input.email.toLowerCase(), name: fullName(input), active: wantsLogin },
      });
      if (!wantsLogin) await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    return tx.employee.update({ where: { id }, data: { ...employeeData(input), customFields, ...(newUserId ? { userId: newUserId } : {}) }, include });
  });

  // A re-enabled login that was never used gets a fresh invite too.
  const loginUser = updated.user;
  if (loginUser && wantsLogin && (newUserId || (user && !user.active && !user.lastLoginAt))) inviteUrl = await createInvite({ id: loginUser.id, email: input.email });

  await audit('employee.updated', { userId: actorId, companyId, meta: { employeeId: id, loginAccess: wantsLogin } }, client);
  return { employee: toDTO(updated), inviteUrl };
}

/** Soft-deletes employees and retires their logins (freeing the email for reuse). */
async function deleteMany(companyId: string, ids: string[]) {
  const rows = await prisma.employee.findMany({ where: { id: { in: ids }, companyId, deletedAt: null }, select: { id: true, userId: true } });
  const now = new Date();
  const userIds = rows.map((r) => r.userId).filter((x): x is string => !!x);
  await prisma.$transaction([
    prisma.employee.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { deletedAt: now, active: false } }),
    ...userIds.map((uid) =>
      prisma.user.update({ where: { id: uid }, data: { active: false, deletedAt: now, emailNormalized: `deleted+${uid}@invalid` } }),
    ),
    prisma.refreshToken.updateMany({ where: { userId: { in: userIds }, revokedAt: null }, data: { revokedAt: now } }),
  ]);
  return rows.length;
}

export async function deleteEmployee(companyId: string, id: string, actorId: string, client: ClientInfo) {
  const n = await deleteMany(companyId, [id]);
  if (n === 0) throw notFound('Employee not found.');
  await audit('employee.deleted', { userId: actorId, companyId, meta: { employeeIds: [id] } }, client);
}

export async function bulkEmployees(companyId: string, input: EmployeeBulkInput, actorId: string, client: ClientInfo): Promise<BulkResult> {
  const ids = [...new Set(input.ids)];
  const rows = await prisma.employee.findMany({ where: { id: { in: ids }, companyId, deletedAt: null }, include });
  let affected = 0;
  let invites: BulkResult['invites'];

  switch (input.action) {
    case 'delete':
      affected = await deleteMany(companyId, rows.map((r) => r.id));
      break;
    case 'revokeAccess': {
      const userIds = rows.filter((r) => r.user && r.user.active && !r.user.deletedAt).map((r) => r.user!.id);
      await prisma.$transaction([
        prisma.user.updateMany({ where: { id: { in: userIds } }, data: { active: false } }),
        prisma.refreshToken.updateMany({ where: { userId: { in: userIds }, revokedAt: null }, data: { revokedAt: new Date() } }),
      ]);
      affected = userIds.length;
      break;
    }
    case 'resetDevice': {
      const withDevice = rows.filter((r) => r.deviceId).map((r) => r.id);
      await prisma.employee.updateMany({ where: { id: { in: withDevice } }, data: { deviceId: null, deviceBoundAt: null } });
      affected = withDevice.length;
      break;
    }
    case 'resendInvite': {
      const pending = rows.filter((r) => r.user && r.user.active && !r.user.deletedAt && !r.user.lastLoginAt);
      invites = [];
      for (const r of pending) invites.push({ employeeId: r.id, name: `${r.firstName} ${r.lastName}`, inviteUrl: await createInvite({ id: r.user!.id, email: r.email }) });
      affected = pending.length;
      break;
    }
  }
  await audit(`employee.bulk.${input.action}`, { userId: actorId, companyId, meta: { requested: ids.length, affected } }, client);
  return { action: input.action, affected, skipped: ids.length - affected, invites };
}

/* ---------------- CSV export ---------------- */

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formulas (CSV injection). Plain phone numbers like "+91 98765 43210" are safe.
  if (/^[=+\-@\t\r]/.test(s) && !/^\+?\d[\d\s-]*$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const EXPORT_LIMIT = 10_000;

export async function exportEmployeesCsv(companyId: string, q: ListQuery): Promise<string> {
  const rows = await prisma.employee.findMany({ where: whereFor(companyId, q), include, orderBy: orderFor(q.sort), take: EXPORT_LIMIT });
  const header = ['First Name', 'Last Name', 'Email', 'Phone', 'User ID', 'Employee ID', 'Joining Date', 'Reporting Manager', 'Team', 'Designation', 'Status', 'Login Access'];
  const lines = rows.map(toDTO).map((e) =>
    [e.firstName, e.lastName, e.email, `${e.countryCode} ${e.phone}`, e.userCode, e.internalId, e.joiningDate, e.reportingManager?.name, e.team?.name, e.designation?.name, e.active ? 'Active' : 'Inactive', e.loginAccess ? 'Yes' : 'No']
      .map(csvCell)
      .join(','),
  );
  // BOM so Excel opens UTF-8 names correctly.
  return '﻿' + [header.join(','), ...lines].join('\r\n') + '\r\n';
}
