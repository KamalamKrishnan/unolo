import { isPermission, type DesignationDTO, type DesignationInput, type OrganizationOptions, type Permission, type RoleDTO, type RoleInput, type TeamDTO, type TeamInput } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { listCustomFields } from '../settings/customFields.service.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';
import { audit, type ClientInfo } from '../audit.js';

const byName = { name: 'asc' as const };

/* ---------------- Designations ---------------- */

export async function listDesignations(companyId: string): Promise<DesignationDTO[]> {
  const rows = await prisma.designation.findMany({
    where: { companyId },
    orderBy: byName,
    include: { _count: { select: { employees: { where: { deletedAt: null } }, admins: { where: { deletedAt: null } } } } },
  });
  return rows.map((d) => ({ id: d.id, name: d.name, employeeCount: d._count.employees, adminCount: d._count.admins }));
}

async function assertDesignationNameFree(companyId: string, name: string, exceptId?: string) {
  const clash = await prisma.designation.findFirst({ where: { companyId, name: { equals: name, mode: 'insensitive' }, NOT: exceptId ? { id: exceptId } : undefined } });
  if (clash) throw new AppError(409, 'CONFLICT', 'A designation with this name already exists.', { name: 'A designation with this name already exists.' });
}

export async function createDesignation(companyId: string, input: DesignationInput) {
  await assertDesignationNameFree(companyId, input.name);
  return prisma.designation.create({ data: { companyId, name: input.name } });
}

export async function updateDesignation(companyId: string, id: string, input: DesignationInput) {
  const row = await prisma.designation.findFirst({ where: { id, companyId } });
  if (!row) throw notFound('Designation not found.');
  await assertDesignationNameFree(companyId, input.name, id);
  return prisma.designation.update({ where: { id }, data: { name: input.name } });
}

export async function deleteDesignation(companyId: string, id: string) {
  const [d] = await listDesignations(companyId).then((all) => all.filter((x) => x.id === id));
  if (!d) throw notFound('Designation not found.');
  const inUse = d.employeeCount + d.adminCount;
  if (inUse > 0) throw conflict(`This designation is assigned to ${inUse} ${inUse === 1 ? 'person' : 'people'}. Change their designation first.`);
  await prisma.designation.delete({ where: { id } });
}

/* ---------------- Teams ---------------- */

export async function listTeams(companyId: string): Promise<TeamDTO[]> {
  const rows = await prisma.team.findMany({
    where: { companyId },
    orderBy: byName,
    include: { parent: { select: { name: true } }, _count: { select: { employees: { where: { deletedAt: null } }, children: true } } },
  });
  return rows.map((t) => ({ id: t.id, name: t.name, parentId: t.parentId, parentName: t.parent?.name ?? null, employeeCount: t._count.employees, childCount: t._count.children }));
}

async function assertTeamNameFree(companyId: string, name: string, exceptId?: string) {
  const clash = await prisma.team.findFirst({ where: { companyId, name: { equals: name, mode: 'insensitive' }, NOT: exceptId ? { id: exceptId } : undefined } });
  if (clash) throw new AppError(409, 'CONFLICT', 'A team with this name already exists.', { name: 'A team with this name already exists.' });
}

/** Rejects a parent that doesn't exist in this company or that would create a loop. */
async function assertValidParent(companyId: string, parentId: string | null | undefined, selfId?: string) {
  if (!parentId) return;
  if (parentId === selfId) throw new AppError(400, 'BAD_REQUEST', 'A team cannot be its own parent.', { parentId: 'A team cannot be its own parent.' });
  const teams = await prisma.team.findMany({ where: { companyId }, select: { id: true, parentId: true } });
  const parentOf = new Map(teams.map((t) => [t.id, t.parentId]));
  if (!parentOf.has(parentId)) throw new AppError(400, 'BAD_REQUEST', 'Parent team not found.', { parentId: 'Parent team not found.' });
  // Walk up from the new parent; reaching selfId means a cycle.
  let cur: string | null | undefined = parentId;
  for (let guard = 0; cur && guard < 1000; guard++) {
    if (cur === selfId) throw new AppError(400, 'BAD_REQUEST', 'This would place the team under one of its own sub-teams.', { parentId: 'This would place the team under one of its own sub-teams.' });
    cur = parentOf.get(cur);
  }
}

export async function createTeam(companyId: string, input: TeamInput) {
  await assertTeamNameFree(companyId, input.name);
  await assertValidParent(companyId, input.parentId);
  return prisma.team.create({ data: { companyId, name: input.name, parentId: input.parentId ?? null } });
}

export async function updateTeam(companyId: string, id: string, input: TeamInput) {
  const row = await prisma.team.findFirst({ where: { id, companyId } });
  if (!row) throw notFound('Team not found.');
  await assertTeamNameFree(companyId, input.name, id);
  await assertValidParent(companyId, input.parentId, id);
  return prisma.team.update({ where: { id }, data: { name: input.name, parentId: input.parentId ?? null } });
}

export async function deleteTeam(companyId: string, id: string) {
  const t = (await listTeams(companyId)).find((x) => x.id === id);
  if (!t) throw notFound('Team not found.');
  if (t.childCount > 0) throw conflict(`This team has ${t.childCount} sub-team${t.childCount === 1 ? '' : 's'}. Move or delete them first.`);
  if (t.employeeCount > 0) throw conflict(`This team has ${t.employeeCount} employee${t.employeeCount === 1 ? '' : 's'}. Move them to another team first.`);
  await prisma.team.delete({ where: { id } });
}

/* ---------------- Roles ---------------- */

export async function listRoles(companyId: string): Promise<RoleDTO[]> {
  const rows = await prisma.role.findMany({
    where: { companyId },
    orderBy: [{ key: { sort: 'asc', nulls: 'last' } }, byName],
    include: { _count: { select: { users: { where: { deletedAt: null } } } } },
  });
  return rows.map((r) => ({
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    permissions: r.permissions.filter(isPermission) as Permission[],
    scope: r.scope === 'all' ? 'all' : 'own',
    builtIn: r.key !== null,
    locked: r.key === 'ADMIN',
    userCount: r._count.users,
  }));
}

async function assertRoleNameFree(companyId: string, name: string, exceptId?: string) {
  const clash = await prisma.role.findFirst({ where: { companyId, name: { equals: name, mode: 'insensitive' }, NOT: exceptId ? { id: exceptId } : undefined } });
  if (clash) throw new AppError(409, 'CONFLICT', 'A role with this name already exists.', { name: 'A role with this name already exists.' });
}

export async function createRole(companyId: string, input: RoleInput, actorId: string, client: ClientInfo) {
  await assertRoleNameFree(companyId, input.name);
  const role = await prisma.role.create({
    data: { companyId, key: null, name: input.name, description: input.description ?? null, permissions: [...new Set(input.permissions)], scope: input.scope },
  });
  await audit('role.created', { userId: actorId, companyId, meta: { roleId: role.id, name: role.name } }, client);
  return role;
}

export async function updateRole(companyId: string, id: string, input: RoleInput, actorId: string, client: ClientInfo) {
  const role = await prisma.role.findFirst({ where: { id, companyId } });
  if (!role) throw notFound('Role not found.');
  if (role.key === 'ADMIN') throw new AppError(409, 'ROLE_LOCKED', 'The built-in Admin role cannot be changed, so there is always someone with full access.');
  // Built-in roles keep their name; their permissions and scope can be tuned.
  const name = role.key ? role.name : input.name;
  if (!role.key) await assertRoleNameFree(companyId, name, id);
  const updated = await prisma.role.update({
    where: { id },
    data: { name, description: input.description ?? null, permissions: [...new Set(input.permissions)], scope: input.scope },
  });
  await audit('role.updated', { userId: actorId, companyId, meta: { roleId: id, permissions: updated.permissions, scope: updated.scope } }, client);
  return updated;
}

export async function deleteRole(companyId: string, id: string, actorId: string, client: ClientInfo) {
  const r = (await listRoles(companyId)).find((x) => x.id === id);
  if (!r) throw notFound('Role not found.');
  if (r.builtIn) throw new AppError(409, 'ROLE_LOCKED', 'Built-in roles cannot be deleted.');
  if (r.userCount > 0) throw conflict(`This role is assigned to ${r.userCount} user${r.userCount === 1 ? '' : 's'}. Give them another role first.`);
  await prisma.role.delete({ where: { id } });
  await audit('role.deleted', { userId: actorId, companyId, meta: { roleId: id, name: r.name } }, client);
}

/* ---------------- Options for forms and filters ---------------- */

export async function organizationOptions(companyId: string): Promise<OrganizationOptions> {
  const [teams, designations, managers, roles, leavePolicies, holidayPlans, customFields] = await Promise.all([
    prisma.team.findMany({ where: { companyId }, orderBy: byName, select: { id: true, name: true } }),
    prisma.designation.findMany({ where: { companyId }, orderBy: byName, select: { id: true, name: true } }),
    // Reporting managers are admins: active panel users without an employee profile.
    prisma.user.findMany({ where: { companyId, deletedAt: null, active: true, employee: null }, orderBy: byName, select: { id: true, name: true } }),
    prisma.role.findMany({ where: { companyId }, orderBy: byName, select: { id: true, name: true, key: true } }),
    prisma.leavePolicy.findMany({ where: { companyId }, orderBy: byName, select: { id: true, name: true } }),
    prisma.holidayPlan.findMany({ where: { companyId }, orderBy: byName, select: { id: true, name: true } }),
    listCustomFields(companyId, true),
  ]);
  return { teams, designations, managers, roles, leavePolicies, holidayPlans, customFields };
}
