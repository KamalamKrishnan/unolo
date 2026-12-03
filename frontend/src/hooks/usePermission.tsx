import { type ReactNode } from 'react';
import { hasAllPermissions, hasAnyPermission, hasPermission, type ModuleKey, type Permission } from '@fieldops/shared';
import { useSession } from '@/contexts/SessionContext';

/** The only way UI code should ask "may the current user do X?". */
export function usePermissions() {
  const { session } = useSession();
  const granted = session.user.permissions;
  const enabled = session.company.enabledModules;
  const moduleOn = (p: Permission) => enabled.includes(p.split(':')[0] as ModuleKey);
  return {
    can: (p: Permission) => hasPermission(granted, p) && moduleOn(p),
    canAny: (ps: Permission[]) => hasAnyPermission(granted, ps.filter(moduleOn)),
    canAll: (ps: Permission[]) => ps.every(moduleOn) && hasAllPermissions(granted, ps),
    isModuleEnabled: (m: ModuleKey) => enabled.includes(m),
    scope: session.user.scope,
  };
}

/** Renders children only when the user holds the permission. */
export function Can({ permission, children, fallback = null }: { permission: Permission; children: ReactNode; fallback?: ReactNode }) {
  const { can } = usePermissions();
  return <>{can(permission) ? children : fallback}</>;
}
