import { OFFER_ERRORS, Offer, formatOffer } from '@ellie/mod-prompt-engine/contracts';

/** The stored JSON as a valid offer, or null (missing or from an older shape). */
export function readOffer(raw: unknown): Offer | null {
  const parsed = Offer.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * Why this offer can't stand next to this standard price (e.g. a sale price that isn't lower, or
 * "standard price" without one), or null when it fits. Validity doesn't depend on the wording language.
 */
export function offerProblem(offer: Offer | null, priceCents: number | null): string | null {
  if (!offer) return null;
  const result = formatOffer(offer, priceCents, 'nl');
  return result.ok ? null : OFFER_ERRORS[result.reason];
}

/** The stored offer only while it still fits the price (a shop import may change the price later). */
export function usableOffer(raw: unknown, priceCents: number | null): Offer | null {
  const offer = readOffer(raw);
  return offer && offerProblem(offer, priceCents) === null ? offer : null;
}
