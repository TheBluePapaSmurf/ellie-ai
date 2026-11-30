import type { UserRole } from '../contracts';

/** Role rules live here, not scattered through controllers. */
export const ROLE_HIERARCHY: Record<UserRole, number> = { user: 0, admin: 1 };

export function hasRole(actual: UserRole, required: UserRole): boolean {
  return ROLE_HIERARCHY[actual] >= ROLE_HIERARCHY[required];
}

export function normalizeRole(value: unknown): UserRole {
  return value === 'admin' ? 'admin' : 'user';
}
