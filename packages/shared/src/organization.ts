import { z } from 'zod';
import { ACTIONS, MODULES, type Permission } from './permissions.js';
import { customFieldValuesSchema, type CustomFieldDTO, type CustomFieldValues } from './settings.js';

/* ------------------------------------------------------------------ */
/* Common list query + response                                        */
/* ------------------------------------------------------------------ */

export const PAGE_SIZES = [10, 20, 50, 100] as const;

const csvIds = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean)))
  .pipe(z.array(z.uuid('Invalid id')).max(200));

/** Query string accepted by every list endpoint. */
export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(0).max(100_000).default(0),
  pageSize: z.coerce.number().int().refine((n) => (PAGE_SIZES as readonly number[]).includes(n), 'Unsupported page size').default(20),
  search: z.string().trim().max(100).optional().default(''),
  /** "field:asc" or "field:desc" */
  sort: z
    .string()
    .regex(/^[A-Za-z]+:(asc|desc)$/, 'sort must look like name:asc')
    .optional(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export interface Paginated<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Option {
  id: string;
  name: string;
}

/* ------------------------------------------------------------------ */
/* Field rules (from the reference: names 45, email 60, internal ID 45) */
/* ------------------------------------------------------------------ */

const name45 = (label: string) => z.string({ error: `${label} is required` }).trim().min(1, `${label} is required`).max(45, `${label} must be 45 characters or fewer`);
const email60 = z.string({ error: 'Email is required' }).trim().min(1, 'Email is required').max(60, 'Email must be 60 characters or fewer').email('Enter a valid email address');
const optionalId = z.uuid('Invalid selection').nullable().optional();
const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const countryCodeSchema = z.string().regex(/^\+\d{1,4}$/, 'Choose a country code');
export const phoneSchema = z
  .string({ error: 'Phone is required' })
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\d{6,15}$/, 'Enter 6–15 digits'));

/* ------------------------------------------------------------------ */
/* Employees                                                           */
/* ------------------------------------------------------------------ */

export const employeeInputSchema = z.object({
  firstName: name45('First name'),
  lastName: name45('Last name'),
  email: email60,
  countryCode: countryCodeSchema,
  phone: phoneSchema,
  reportingManagerId: z.uuid('Choose a reporting manager'),
  internalId: optionalText(45, 'Internal employee ID'),
  teamId: optionalId,
  designationId: optionalId,
  joiningDate: z.iso.date('Use a valid date').nullable().optional(),
  active: z.boolean().default(true),
  leavePolicyId: optionalId,
  holidayPlanId: optionalId,
  /** Values keyed by custom field id; checked against active definitions on the server. */
  customFields: customFieldValuesSchema,
  /** Creates (or keeps) a panel login with the Marketing Person role. */
  loginAccess: z.boolean().default(false),
});
export type EmployeeInput = z.input<typeof employeeInputSchema>;
export type EmployeeInputParsed = z.output<typeof employeeInputSchema>;

export const employeeListQuerySchema = listQuerySchema.extend({
  teamId: csvIds,
  designationId: csvIds,
  reportingManagerId: csvIds,
  status: z.enum(['active', 'inactive', 'all']).default('all'),
  sort: z
    .string()
    .regex(/^(name|employeeId|joiningDate|team|designation|createdAt):(asc|desc)$/, 'Unsupported sort')
    .optional(),
});
export type EmployeeListQuery = z.input<typeof employeeListQuerySchema>;

export const EMPLOYEE_BULK_ACTIONS = ['delete', 'revokeAccess', 'resetDevice', 'resendInvite'] as const;
export const employeeBulkSchema = z.object({
  action: z.enum(EMPLOYEE_BULK_ACTIONS),
  ids: z.array(z.uuid()).min(1, 'Select at least one employee').max(500),
});
export type EmployeeBulkInput = z.infer<typeof employeeBulkSchema>;

export interface EmployeeDTO {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  countryCode: string;
  phone: string;
  internalId: string | null;
  userCode: string;
  joiningDate: string | null;
  active: boolean;
  team: Option | null;
  designation: Option | null;
  reportingManager: Option | null;
  leavePolicy: Option | null;
  holidayPlan: Option | null;
  customFields: CustomFieldValues;
  loginAccess: boolean;
  /** Login exists but the person has never signed in. */
  invitePending: boolean;
  deviceBound: boolean;
  createdAt: string;
}

export interface BulkResult {
  action: (typeof EMPLOYEE_BULK_ACTIONS)[number];
  affected: number;
  skipped: number;
  /** Invite links, only for resendInvite (shown once to the admin). */
  invites?: { employeeId: string; name: string; inviteUrl: string }[];
}

export interface SaveEmployeeResult {
  employee: EmployeeDTO;
  /** Present when a login was created: share it with the employee. Shown once. */
  inviteUrl?: string;
}

/* ------------------------------------------------------------------ */
/* Admins                                                              */
/* ------------------------------------------------------------------ */

export const adminInputSchema = z.object({
  name: z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').max(120, 'Name must be 120 characters or fewer'),
  email: email60,
  roleId: z.uuid('Choose a role'),
  internalId: optionalText(45, 'Admin ID'),
  designationId: optionalId,
  reportsToId: optionalId,
  active: z.boolean().default(true),
});
export type AdminInput = z.input<typeof adminInputSchema>;

export const adminListQuerySchema = listQuerySchema.extend({
  roleId: csvIds,
  sort: z
    .string()
    .regex(/^(name|internalId|role|createdAt):(asc|desc)$/, 'Unsupported sort')
    .optional(),
});

export interface AdminDTO {
  id: string;
  name: string;
  email: string;
  internalId: string | null;
  active: boolean;
  role: Option & { key: string | null; scope: 'all' | 'own' };
  designation: Option | null;
  reportsTo: Option | null;
  directReportees: number;
  totalReportees: number;
  lastLoginAt: string | null;
  isSelf: boolean;
}

export interface SaveAdminResult {
  admin: AdminDTO;
  inviteUrl?: string;
}

/* ------------------------------------------------------------------ */
/* Roles                                                               */
/* ------------------------------------------------------------------ */

const permissionKey = z.string().refine((p) => {
  const [m, a] = p.split(':');
  return (MODULES as readonly string[]).includes(m ?? '') && (ACTIONS as readonly string[]).includes(a ?? '');
}, 'Unknown permission');

export const roleInputSchema = z.object({
  name: z.string({ error: 'Role name is required' }).trim().min(2, 'Use at least 2 characters').max(60, 'Role name must be 60 characters or fewer'),
  description: optionalText(255, 'Description'),
  permissions: z.array(permissionKey).max(200),
  scope: z.enum(['all', 'own']),
});
export type RoleInput = z.input<typeof roleInputSchema>;

export interface RoleDTO {
  id: string;
  key: string | null;
  name: string;
  description: string | null;
  permissions: Permission[];
  scope: 'all' | 'own';
  builtIn: boolean;
  /** Built-in Admin role: permissions can't be edited (prevents locking everyone out). */
  locked: boolean;
  userCount: number;
}

/* ------------------------------------------------------------------ */
/* Designations and teams                                              */
/* ------------------------------------------------------------------ */

export const designationInputSchema = z.object({
  name: z.string({ error: 'Name is required' }).trim().min(2, 'Use at least 2 characters').max(80, 'Name must be 80 characters or fewer'),
});
export type DesignationInput = z.input<typeof designationInputSchema>;

export interface DesignationDTO {
  id: string;
  name: string;
  employeeCount: number;
  adminCount: number;
}

export const teamInputSchema = z.object({
  name: z.string({ error: 'Team name is required' }).trim().min(2, 'Use at least 2 characters').max(80, 'Team name must be 80 characters or fewer'),
  parentId: optionalId,
});
export type TeamInput = z.input<typeof teamInputSchema>;

export interface TeamDTO {
  id: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
  employeeCount: number;
  childCount: number;
}

/** Lookups for organization forms and filters, in one request. */
export interface OrganizationOptions {
  teams: Option[];
  designations: Option[];
  managers: Option[];
  roles: (Option & { key: string | null })[];
  leavePolicies: Option[];
  holidayPlans: Option[];
  /** Active employee custom fields, in display order. */
  customFields: CustomFieldDTO[];
}

/* ------------------------------------------------------------------ */
/* Hierarchy                                                           */
/* ------------------------------------------------------------------ */

/**
 * Organization → Hierarchy: admins (by "reports to") and employees (by reporting manager) as one
 * tree. Node ids are "u:<userId>" for admin logins and "e:<employeeId>" for employees.
 */
export interface OrgChartNode {
  id: string;
  kind: 'admin' | 'employee';
  name: string;
  /** Employee ID or user code for employees; role name for admins. */
  sub: string | null;
  designation: string | null;
  team: string | null;
  parentId: string | null;
}
export interface OrgChartDTO {
  nodes: OrgChartNode[];
}
