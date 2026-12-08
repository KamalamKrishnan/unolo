import type { Prisma } from '../../generated/prisma/client.js';
import type { z } from 'zod';
import type { AdminDTO, AdminInput, Paginated, SaveAdminResult, adminListQuerySchema } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';
import { audit, type ClientInfo } from '../audit.js';
import { createInvite, unusablePasswordHash } from '../invites.js';

type ListQuery = z.output<typeof adminListQuerySchema>;
type AdminInputParsed = Omit<AdminInput, 'active'> & { active: boolean; internalId: string | null };

/** Admins are panel users without an employee profile. */
const adminWhere = (companyId: string): Prisma.UserWhereInput => ({ companyId, deletedAt: null, employee: null });

const include = {
  role: { select: { id: true, name: true, key: true, scope: true } },
  designation: { select: { id: true, name: true } },
  reportsTo: { select: { id: true, name: true } },
} satisfies Prisma.UserInclude;
type Row = Prisma.UserGetPayload<{ include: typeof include }>;

/** Direct and total (recursive) reportees for every admin, computed in memory (admin counts are small). */
async function reporteeCounts(companyId: string) {
  const [admins, employees] = await Promise.all([
    prisma.user.findMany({ where: adminWhere(companyId), select: { id: true, reportsToId: true } }),
    prisma.employee.groupBy({ by: ['reportingManagerId'], where: { companyId, deletedAt: null, reportingManagerId: { not: null } }, _count: { _all: true } }),
  ]);
  const children = new Map<string, string[]>();
  for (const a of admins) if (a.reportsToId) children.set(a.reportsToId, [...(children.get(a.reportsToId) ?? []), a.id]);
  const empCount = new Map(employees.map((e) => [e.reportingManagerId!, e._count._all]));
  const totals = new Map<string, number>();
  const total = (id: string, seen = new Set<string>()): number => {
    if (totals.has(id)) return totals.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const kids = children.get(id) ?? [];
    const t = (empCount.get(id) ?? 0) + kids.length + kids.reduce((s, k) => s + total(k, seen), 0);
    totals.set(id, t);
    return t;
  };
  return {
    direct: (id: string) => (empCount.get(id) ?? 0) + (children.get(id)?.length ?? 0),
    total,
    parentOf: new Map(admins.map((a) => [a.id, a.reportsToId])),
  };
}

function toDTO(u: Row, counts: Awaited<ReturnType<typeof reporteeCounts>>, actorId: string): AdminDTO {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    internalId: u.internalId,
    active: u.active,
    role: { id: u.role.id, name: u.role.name, key: u.role.key, scope: u.role.scope === 'all' ? 'all' : 'own' },
    designation: u.designation,
    reportsTo: u.reportsTo,
    directReportees: counts.direct(u.id),
    totalReportees: counts.total(u.id),
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    isSelf: u.id === actorId,
  };
}

function orderFor(sort: string | undefined): Prisma.UserOrderByWithRelationInput[] {
  const [field = 'name', dir = 'asc'] = (sort ?? 'name:asc').split(':') as [string, 'asc' | 'desc'];
  if (field === 'internalId') return [{ internalId: { sort: dir, nulls: 'last' } }, { id: 'asc' }];
  if (field === 'role') return [{ role: { name: dir } }, { name: 'asc' }, { id: 'asc' }];
  if (field === 'createdAt') return [{ createdAt: dir }, { id: 'asc' }];
  return [{ name: dir }, { id: 'asc' }];
}

export async function listAdmins(companyId: string, q: ListQuery, actorId: string): Promise<Paginated<AdminDTO>> {
  const where: Prisma.UserWhereInput = { ...adminWhere(companyId) };
  if (q.roleId.length) where.roleId = { in: q.roleId };
  if (q.search) where.OR = [{ name: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }, { internalId: { contains: q.search, mode: 'insensitive' } }];
  const [total, rows, counts] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({ where, include, orderBy: orderFor(q.sort), skip: q.page * q.pageSize, take: q.pageSize }),
    reporteeCounts(companyId),
  ]);
  return { data: rows.map((r) => toDTO(r, counts, actorId)), total, page: q.page, pageSize: q.pageSize };
}

export async function getAdmin(companyId: string, id: string, actorId: string): Promise<AdminDTO> {
  const u = await prisma.user.findFirst({ where: { id, ...adminWhere(companyId) }, include });
  if (!u) throw notFound('Admin not found.');
  return toDTO(u, await reporteeCounts(companyId), actorId);
}

const fieldError = (status: number, field: string, message: string) => new AppError(status, status === 409 ? 'CONFLICT' : 'BAD_REQUEST', message, { [field]: message });

async function validate(companyId: string, input: AdminInputParsed, selfId?: string) {
  const [role, designation, emailOwner] = await Promise.all([
    prisma.role.findFirst({ where: { id: input.roleId, companyId } }),
    input.designationId ? prisma.designation.findFirst({ where: { id: input.designationId, companyId } }) : null,
    prisma.user.findUnique({ where: { emailNormalized: input.email.toLowerCase() }, select: { id: true } }),
  ]);
  if (!role) throw fieldError(400, 'roleId', 'Role not found.');
  if (role.key === 'MARKETING_PERSON') throw fieldError(400, 'roleId', 'Marketing Person is for field employees. Add them under Employees instead.');
  if (input.designationId && !designation) throw fieldError(400, 'designationId', 'Designation not found.');
  if (emailOwner && emailOwner.id !== selfId) throw fieldError(409, 'email', 'This email is already used by another login.');

  if (input.reportsToId) {
    if (input.reportsToId === selfId) throw fieldError(400, 'reportsToId', 'An admin cannot report to themselves.');
    const counts = await reporteeCounts(companyId);
    if (!counts.parentOf.has(input.reportsToId)) throw fieldError(400, 'reportsToId', 'Choose an admin.');
    // Walking up from the new manager must never reach this admin.
    let cur: string | null | undefined = input.reportsToId;
    for (let guard = 0; cur && guard < 1000; guard++) {
      if (cur === selfId) throw fieldError(400, 'reportsToId', 'This would create a reporting loop.');
      cur = counts.parentOf.get(cur);
    }
  }
  return role;
}

/** At least one active user must keep the built-in Admin role. */
async function assertNotLastAdmin(companyId: string, userId: string) {
  const others = await prisma.user.count({ where: { companyId, deletedAt: null, active: true, role: { key: 'ADMIN' }, NOT: { id: userId } } });
  if (others === 0) throw new AppError(409, 'LAST_ADMIN', 'This is the last active Admin. Make someone else an Admin first.');
}

export async function createAdmin(companyId: string, input: AdminInputParsed, actorId: string, client: ClientInfo): Promise<SaveAdminResult> {
  await validate(companyId, input);
  const user = await prisma.user.create({
    data: {
      companyId,
      roleId: input.roleId,
      name: input.name,
      email: input.email,
      emailNormalized: input.email.toLowerCase(),
      passwordHash: await unusablePasswordHash(),
      internalId: input.internalId,
      designationId: input.designationId ?? null,
      reportsToId: input.reportsToId ?? null,
      active: input.active,
    },
    include,
  });
  const inviteUrl = input.active ? await createInvite({ id: user.id, email: user.email }) : undefined;
  await audit('admin.created', { userId: actorId, companyId, meta: { adminId: user.id, roleId: input.roleId } }, client);
  return { admin: toDTO(user, await reporteeCounts(companyId), actorId), inviteUrl };
}

export async function updateAdmin(companyId: string, id: string, input: AdminInputParsed, actorId: string, client: ClientInfo): Promise<SaveAdminResult> {
  const existing = await prisma.user.findFirst({ where: { id, ...adminWhere(companyId) }, include });
  if (!existing) throw notFound('Admin not found.');
  const role = await validate(companyId, input, id);

  if (id === actorId && (role.id !== existing.roleId || !input.active)) throw new AppError(409, 'SELF_LOCKOUT', 'You cannot change your own role or deactivate yourself.');
  if (existing.role.key === 'ADMIN' && existing.active && (role.key !== 'ADMIN' || !input.active)) await assertNotLastAdmin(companyId, id);

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.user.update({
      where: { id },
      data: {
        roleId: input.roleId,
        name: input.name,
        email: input.email,
        emailNormalized: input.email.toLowerCase(),
        internalId: input.internalId,
        designationId: input.designationId ?? null,
        reportsToId: input.reportsToId ?? null,
        active: input.active,
      },
      include,
    });
    if (!input.active) await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    return u;
  });
  await audit('admin.updated', { userId: actorId, companyId, meta: { adminId: id, roleId: input.roleId, active: input.active } }, client);
  return { admin: toDTO(updated, await reporteeCounts(companyId), actorId) };
}

export async function deleteAdmin(companyId: string, id: string, actorId: string, client: ClientInfo) {
  const existing = await prisma.user.findFirst({ where: { id, ...adminWhere(companyId) }, include });
  if (!existing) throw notFound('Admin not found.');
  if (id === actorId) throw new AppError(409, 'SELF_LOCKOUT', 'You cannot delete your own account.');
  if (existing.role.key === 'ADMIN' && existing.active) await assertNotLastAdmin(companyId, id);
  const direct = (await reporteeCounts(companyId)).direct(id);
  if (direct > 0) throw conflict(`${existing.name} has ${direct} direct reportee${direct === 1 ? '' : 's'}. Assign them to another manager first.`);

  const now = new Date();
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { active: false, deletedAt: now, emailNormalized: `deleted+${id}@invalid` } }),
    prisma.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } }),
  ]);
  await audit('admin.deleted', { userId: actorId, companyId, meta: { adminId: id } }, client);
}

export async function resendAdminInvite(companyId: string, id: string, actorId: string, client: ClientInfo) {
  const u = await prisma.user.findFirst({ where: { id, ...adminWhere(companyId) } });
  if (!u) throw notFound('Admin not found.');
  if (!u.active) throw conflict('Activate this admin before sending an invite.');
  if (u.lastLoginAt) throw conflict('This admin has already signed in. They can use “Forgot password” instead.');
  const inviteUrl = await createInvite({ id: u.id, email: u.email });
  await audit('admin.invite_resent', { userId: actorId, companyId, meta: { adminId: id } }, client);
  return { inviteUrl };
}
