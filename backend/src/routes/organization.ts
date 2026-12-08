import { Router } from 'express';
import {
  adminInputSchema,
  adminListQuerySchema,
  designationInputSchema,
  employeeBulkSchema,
  employeeInputSchema,
  employeeListQuerySchema,
  roleInputSchema,
  teamInputSchema,
} from '@fieldops/shared';
import * as c from '../controllers/organization.controller.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { validateBody, validateQuery } from '../middleware/common.js';

export const organization = Router();

// Auth is attached per route (not router.use) so unknown URLs still get 404, not 401.
const view = [requireAuth, requirePermission('organization:view')];
const create = [requireAuth, requirePermission('organization:create')];
const edit = [requireAuth, requirePermission('organization:edit')];
const del = [requireAuth, requirePermission('organization:delete')];
const exp = [requireAuth, requirePermission('organization:export')];

organization.get('/organization/options', view, c.options);
organization.get('/organization/hierarchy', view, c.hierarchy);

organization.get('/employees', view, validateQuery(employeeListQuerySchema), c.listEmployees);
organization.get('/employees/export.csv', exp, validateQuery(employeeListQuerySchema.omit({ page: true, pageSize: true })), c.exportEmployees);
organization.post('/employees/bulk', requireAuth, validateBody(employeeBulkSchema), (req, res, next) =>
  // Deleting needs delete permission; the other bulk actions are edits.
  requirePermission((req.body as { action: string }).action === 'delete' ? 'organization:delete' : 'organization:edit')(req, res, next),
  c.bulkEmployees,
);
organization.get('/employees/:id', view, c.getEmployee);
organization.post('/employees', create, validateBody(employeeInputSchema), c.createEmployee);
organization.put('/employees/:id', edit, validateBody(employeeInputSchema), c.updateEmployee);
organization.delete('/employees/:id', del, c.deleteEmployee);

organization.get('/admins', view, validateQuery(adminListQuerySchema), c.listAdmins);
organization.get('/admins/:id', view, c.getAdmin);
organization.post('/admins', create, validateBody(adminInputSchema), c.createAdmin);
organization.put('/admins/:id', edit, validateBody(adminInputSchema), c.updateAdmin);
organization.delete('/admins/:id', del, c.deleteAdmin);
organization.post('/admins/:id/invite', edit, c.resendAdminInvite);

organization.get('/roles', view, c.listRoles);
organization.post('/roles', create, validateBody(roleInputSchema), c.createRole);
organization.put('/roles/:id', edit, validateBody(roleInputSchema), c.updateRole);
organization.delete('/roles/:id', del, c.deleteRole);

organization.get('/designations', view, c.listDesignations);
organization.post('/designations', create, validateBody(designationInputSchema), c.createDesignation);
organization.put('/designations/:id', edit, validateBody(designationInputSchema), c.updateDesignation);
organization.delete('/designations/:id', del, c.deleteDesignation);

organization.get('/teams', view, c.listTeams);
organization.post('/teams', create, validateBody(teamInputSchema), c.createTeam);
organization.put('/teams/:id', edit, validateBody(teamInputSchema), c.updateTeam);
organization.delete('/teams/:id', del, c.deleteTeam);
