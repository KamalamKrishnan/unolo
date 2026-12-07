import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
  isPermission,
} from './permissions.js';

describe('permissions', () => {
  it('admin has every permission', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.ADMIN).toEqual(ALL_PERMISSIONS);
  });

  it('marketing person cannot reach organization or settings, but has reports on their own data', () => {
    const mp = DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON;
    expect(hasPermission(mp, 'organization:view')).toBe(false);
    expect(hasPermission(mp, 'settings:view')).toBe(false);
    expect(hasPermission(mp, 'reports:view')).toBe(true);
    expect(hasPermission(mp, 'reports:export')).toBe(true);
    expect(hasPermission(mp, 'reports:edit')).toBe(false);
    expect(hasPermission(mp, 'reports:delete')).toBe(false);
    expect(hasPermission(mp, 'clients:create')).toBe(true);
  });

  it('marketing person cannot approve anything', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON.some((p) => p.endsWith(':approve'))).toBe(false);
  });

  it('any / all helpers', () => {
    const g = DEFAULT_ROLE_PERMISSIONS.MARKETING_PERSON;
    expect(hasAnyPermission(g, ['settings:view', 'tasks:view'])).toBe(true);
    expect(hasAllPermissions(g, ['settings:view', 'tasks:view'])).toBe(false);
    expect(hasPermission(undefined, 'tasks:view')).toBe(false);
  });

  it('validates permission strings', () => {
    expect(isPermission('tasks:view')).toBe(true);
    expect(isPermission('tasks:fly')).toBe(false);
  });
});
