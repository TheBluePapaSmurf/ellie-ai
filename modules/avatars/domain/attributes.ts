import { ValidationError } from '@ellie/core';
import type { AvatarAttributes, AvatarGroup } from '../contracts';

export interface AvatarOption {
  key: string;
  group: string;
  /** Only for these genders (e.g. facial hair); absent = everyone. */
  genders?: readonly string[];
  /** For gender options: which gender this is. */
  gender?: string;
}

const keysOf = (value: string | string[] | undefined): string[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

/**
 * Every chosen value must be an enabled prompt-library avatar preset of the right group (so the
 * Prompt Engine can always describe the avatar), and must suit the chosen gender.
 */
export function assertValidAttributes(attributes: AvatarAttributes, options: readonly AvatarOption[]): void {
  const byKey = new Map(options.map((o) => [o.key, o]));
  const gender = attributes.gender ? byKey.get(keysOf(attributes.gender)[0]!)?.gender : undefined;
  for (const [group, value] of Object.entries(attributes) as [AvatarGroup, string | string[] | undefined][]) {
    const keys = keysOf(value);
    if (new Set(keys).size !== keys.length) throw new ValidationError(`Choose each ${group} option only once`);
    for (const key of keys) {
      const option = byKey.get(key);
      if (option?.group !== group) throw new ValidationError(`Unknown ${group} option '${key}'`);
      if (gender && option.genders && !option.genders.includes(gender)) {
        throw new ValidationError(`'${key}' isn't available for this gender`);
      }
    }
  }
}

/** Only defined values (and no empty lists), so stored JSON stays clean. */
export function compactAttributes(attributes: AvatarAttributes): AvatarAttributes {
  return Object.fromEntries(
    Object.entries(attributes).filter(([, value]) => (Array.isArray(value) ? value.length > 0 : Boolean(value))),
  ) as AvatarAttributes;
}
