import type { CloudService } from '../contracts';

/** UTC date of a moment, "2026-12-09". */
export const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

/** Whose object a storage key is: `users/<id>/…` and `uploads/<id>/…`; shared objects (previews, extension) belong to nobody. */
export function ownerOfKey(key: string): string | null {
  const match = /^(?:users|uploads)\/([^/]+)\//.exec(key);
  return match ? decodeURIComponent(match[1]!) : null;
}

/** Adds bytes per owner of each key (keys without an owner are skipped). */
export function bytesPerOwner(objects: Iterable<{ key: string; bytes: number }>, into = new Map<string, number>()): Map<string, number> {
  for (const { key, bytes } of objects) {
    const owner = ownerOfKey(key);
    if (owner && bytes > 0) into.set(owner, (into.get(owner) ?? 0) + bytes);
  }
  return into;
}

/** Redis hash field for buffered compute time: "<service>|<userId>". */
export const computeField = (service: CloudService, userId: string): string => `${service}|${userId}`;

export function parseComputeField(field: string): { service: CloudService; userId: string } | null {
  const at = field.indexOf('|');
  if (at < 0) return null;
  const service = field.slice(0, at);
  if (service !== 'api' && service !== 'worker') return null;
  return { service, userId: field.slice(at + 1) };
}
