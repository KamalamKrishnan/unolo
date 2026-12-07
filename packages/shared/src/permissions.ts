/**
 * Centralised role & permission model.
 *
 * Every UI gate (navigation, buttons, routes) and every API guard must go through
 * `hasPermission` with a key from this file. Page components never check role names.
 *
 * Built-in roles are seeded from DEFAULT_ROLE_PERMISSIONS. Custom roles (Organization → Roles)
 * store their own permission arrays using the same keys.
 */

export const MODULES = [
  'dashboard',
  'attendance',
  'leaves',
  'organization',
  'tasks',
  'targets',
  'orders',
  'expenses',
  'clients',
  'reports',
  'settings',
] as const;
export type ModuleKey = (typeof MODULES)[number];

export const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'] as const;
export type Action = (typeof ACTIONS)[number];

export type Permission = `${ModuleKey}:${Action}`;

export const BUILT_IN_ROLES = ['ADMIN', 'MARKETING_PERSON'] as const;
export type BuiltInRole = (typeof BUILT_IN_ROLES)[number];

export const ROLE_LABELS: Record<BuiltInRole, string> = {
  ADMIN: 'Admin',
  MARKETING_PERSON: 'Marketing Person',
};

/** Which records a role may see: everything in the company, or only its own / its reportees'. */
export type DataScope = 'all' | 'own';

export const MODULE_LABELS: Record<ModuleKey, string> = {
  dashboard: 'Dashboard',
  attendance: 'Attendance',
  leaves: 'Leaves',
  organization: 'Organization',
  tasks: 'Tasks',
  targets: 'Targets',
  orders: 'Order',
  expenses: 'Expenses',
  clients: 'Clients & Sites',
  reports: 'Reports',
  settings: 'Settings',
};

export const ALL_PERMISSIONS: Permission[] = MODULES.flatMap((m) =>
  ACTIONS.map((a) => `${m}:${a}` as Permission),
);

const perms = (module: ModuleKey, ...actions: Action[]): Permission[] =>
  actions.map((a) => `${module}:${a}` as Permission);

export const DEFAULT_ROLE_PERMISSIONS: Record<BuiltInRole, Permission[]> = {
  ADMIN: ALL_PERMISSIONS,
  MARKETING_PERSON: [
    ...perms('dashboard', 'view'),
    ...perms('attendance', 'view', 'create'),
    ...perms('leaves', 'view', 'create'),
    ...perms('tasks', 'view', 'create', 'edit'),
    ...perms('targets', 'view'),
    ...perms('orders', 'view', 'create'),
    ...perms('expenses', 'view', 'create'),
    ...perms('clients', 'view', 'create', 'edit'),
    // Reports on their own and their reportees' data; custom reports and schedules of their own.
    ...perms('reports', 'view', 'export', 'create'),
  ],
};

export const DEFAULT_ROLE_SCOPE: Record<BuiltInRole, DataScope> = {
  ADMIN: 'all',
  MARKETING_PERSON: 'own',
};

export function hasPermission(granted: readonly Permission[] | undefined, required: Permission): boolean {
  return !!granted && granted.includes(required);
}

export function hasAnyPermission(granted: readonly Permission[] | undefined, required: readonly Permission[]): boolean {
  return required.some((p) => hasPermission(granted, p));
}

export function hasAllPermissions(granted: readonly Permission[] | undefined, required: readonly Permission[]): boolean {
  return required.every((p) => hasPermission(granted, p));
}

export function isPermission(value: string): value is Permission {
  return (ALL_PERMISSIONS as string[]).includes(value);
}
