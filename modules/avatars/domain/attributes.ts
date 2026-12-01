import { ValidationError } from '@ellie/core';
import type { AvatarAttributes, AvatarGroup } from '../contracts';

export interface AvatarOption {
  key: string;
  group: string;
}

/**
 * Every chosen value must be an enabled prompt-library avatar preset of the right group —
 * so the Prompt Engine can always turn the avatar into a description.
 */
export function assertValidAttributes(attributes: AvatarAttributes, options: readonly AvatarOption[]): void {
  const groupOf = new Map(options.map((o) => [o.key, o.group]));
  for (const [group, key] of Object.entries(attributes) as [AvatarGroup, string | undefined][]) {
    if (!key) continue;
    if (groupOf.get(key) !== group) throw new ValidationError(`Unknown ${group} option '${key}'`);
  }
}

/** Only defined values, so stored JSON stays clean. */
export function compactAttributes(attributes: AvatarAttributes): Record<string, string> {
  return Object.fromEntries(Object.entries(attributes).filter((entry): entry is [string, string] => Boolean(entry[1])));
}
