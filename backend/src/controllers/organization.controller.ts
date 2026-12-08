import type { Request, Response } from 'express';
import { orgChart } from '../services/organization/hierarchy.service.js';
import type { z } from 'zod';
import type { AdminInput, DesignationInput, EmployeeBulkInput, EmployeeInputParsed, RoleInput, TeamInput, adminListQuerySchema, employeeListQuerySchema } from '@fieldops/shared';
import { idParam, parsedQuery } from '../middleware/common.js';
import { unauthorized } from '../utils/errors.js';
import type { ClientInfo } from '../services/audit.js';
import * as employees from '../services/organization/employees.service.js';
import * as admins from '../services/organization/admins.service.js';
import * as lookups from '../services/organization/lookups.service.js';

function ctx(req: Request): { companyId: string; userId: string; client: ClientInfo } {
  if (!req.auth) throw unauthorized();
  return { companyId: req.auth.companyId, userId: req.auth.userId, client: { ip: req.ip, userAgent: req.get('user-agent') ?? undefined } };
}

/* ---------- Employees ---------- */
export async function listEmployees(req: Request, res: Response) {
  res.json(await employees.listEmployees(ctx(req).companyId, parsedQuery<z.output<typeof employeeListQuerySchema>>(res)));
}
export async function getEmployee(req: Request, res: Response) {
  res.json(await employees.getEmployee(ctx(req).companyId, idParam(req)));
}
export async function createEmployee(req: Request, res: Response) {
  const c = ctx(req);
  res.status(201).json(await employees.createEmployee(c.companyId, req.body as EmployeeInputParsed, c.userId, c.client));
}
export async function updateEmployee(req: Request, res: Response) {
  const c = ctx(req);
  res.json(await employees.updateEmployee(c.companyId, idParam(req), req.body as EmployeeInputParsed, c.userId, c.client));
}
export async function deleteEmployee(req: Request, res: Response) {
  const c = ctx(req);
  await employees.deleteEmployee(c.companyId, idParam(req), c.userId, c.client);
  res.status(204).end();
}
export async function bulkEmployees(req: Request, res: Response) {
  const c = ctx(req);
  res.json(await employees.bulkEmployees(c.companyId, req.body as EmployeeBulkInput, c.userId, c.client));
}
export async function exportEmployees(req: Request, res: Response) {
  const csv = await employees.exportEmployeesCsv(ctx(req).companyId, parsedQuery<z.output<typeof employeeListQuerySchema>>(res));
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="employees-${stamp}.csv"`);
  res.send(csv);
}

/* ---------- Admins ---------- */
type AdminParsed = Parameters<typeof admins.createAdmin>[1];
export async function listAdmins(req: Request, res: Response) {
  const c = ctx(req);
  res.json(await admins.listAdmins(c.companyId, parsedQuery<z.output<typeof adminListQuerySchema>>(res), c.userId));
}
export async function getAdmin(req: Request, res: Response) {
  const c = ctx(req);
  res.json(await admins.getAdmin(c.companyId, idParam(req), c.userId));
}
export async function createAdmin(req: Request, res: Response) {
  const c = ctx(req);
  res.status(201).json(await admins.createAdmin(c.companyId, req.body as AdminInput as AdminParsed, c.userId, c.client));
}
export async function updateAdmin(req: Request, res: Response) {
  const c = ctx(req);
  res.json(await admins.updateAdmin(c.companyId, idParam(req), req.body as AdminParsed, c.userId, c.client));
}
export async function deleteAdmin(req: Request, res: Response) {
  const c = ctx(req);
  await admins.deleteAdmin(c.companyId, idParam(req), c.userId, c.client);
  res.status(204).end();
}
export async function resendAdminInvite(req: Request, res: Response) {
  const c = ctx(req);
  res.json(await admins.resendAdminInvite(c.companyId, idParam(req), c.userId, c.client));
}

/* ---------- Roles, designations, teams, options ---------- */
export async function listRoles(req: Request, res: Response) {
  res.json(await lookups.listRoles(ctx(req).companyId));
}
export async function createRole(req: Request, res: Response) {
  const c = ctx(req);
  await lookups.createRole(c.companyId, req.body as RoleInput, c.userId, c.client);
  res.status(201).json(await lookups.listRoles(c.companyId));
}
export async function updateRole(req: Request, res: Response) {
  const c = ctx(req);
  await lookups.updateRole(c.companyId, idParam(req), req.body as RoleInput, c.userId, c.client);
  res.json(await lookups.listRoles(c.companyId));
}
export async function deleteRole(req: Request, res: Response) {
  const c = ctx(req);
  await lookups.deleteRole(c.companyId, idParam(req), c.userId, c.client);
  res.status(204).end();
}

export async function listDesignations(req: Request, res: Response) {
  res.json(await lookups.listDesignations(ctx(req).companyId));
}
export async function createDesignation(req: Request, res: Response) {
  const c = ctx(req);
  res.status(201).json(await lookups.createDesignation(c.companyId, req.body as DesignationInput));
}
export async function updateDesignation(req: Request, res: Response) {
  const c = ctx(req);
  res.json(await lookups.updateDesignation(c.companyId, idParam(req), req.body as DesignationInput));
}
export async function deleteDesignation(req: Request, res: Response) {
  await lookups.deleteDesignation(ctx(req).companyId, idParam(req));
  res.status(204).end();
}

export async function listTeams(req: Request, res: Response) {
  res.json(await lookups.listTeams(ctx(req).companyId));
}
export async function createTeam(req: Request, res: Response) {
  const c = ctx(req);
  res.status(201).json(await lookups.createTeam(c.companyId, req.body as TeamInput));
}
export async function updateTeam(req: Request, res: Response) {
  const c = ctx(req);
  res.json(await lookups.updateTeam(c.companyId, idParam(req), req.body as TeamInput));
}
export async function deleteTeam(req: Request, res: Response) {
  await lookups.deleteTeam(ctx(req).companyId, idParam(req));
  res.status(204).end();
}

export async function options(req: Request, res: Response) {
  res.json(await lookups.organizationOptions(ctx(req).companyId));
}

export async function hierarchy(req: Request, res: Response) {
  res.json(await orgChart(ctx(req).companyId));
}
