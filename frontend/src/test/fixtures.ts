import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, MODULES, ROLE_LABELS, type BuiltInRole, type ModuleKey } from '@fieldops/shared';
import type { Session } from '@/contexts/SessionContext';

/** Fictional session for component tests. */
export function makeSession(role: BuiltInRole = 'ADMIN', enabledModules: ModuleKey[] = [...MODULES]): Session {
  return {
    user: {
      id: `test-${role}`,
      name: role === 'ADMIN' ? 'Meera Iyer' : 'Arjun Nair',
      email: role === 'ADMIN' ? 'admin@example.com' : 'field.rep@example.com',
      roleKey: role,
      roleLabel: ROLE_LABELS[role],
      permissions: DEFAULT_ROLE_PERMISSIONS[role],
      scope: DEFAULT_ROLE_SCOPE[role],
    },
    company: { id: 'test-co', name: 'Northwind Field Services', plan: 'Standard', enabledModules, timezone: 'Asia/Kolkata', currency: 'INR', displayInCompanyTz: false, logoUrl: null },
  };
}
