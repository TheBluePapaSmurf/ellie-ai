import { ValidationError } from '@ellie/core';
import { OFFER_ERRORS, formatOffer, type CarouselLanguage, type Offer, type OfferText, type OverlayText, type TextSettings } from '../contracts';

/**
 * The exact texts that go on the image: the user's headline and call to action plus the price
 * texts of the chosen offer (resolved against the product's standard price). One place, so the
 * in-model prompt and the overlay always show the same words.
 */
export function resolveTextContent(text: TextSettings, standardPriceCents: number | null): OverlayText {
  if (text.mode === 'none') return {};
  const { headline, price, cta } = text.content ?? {};
  const resolved: OverlayText = { ...(headline ? { headline } : {}), ...(price ? { price } : {}), ...(cta ? { cta } : {}) };
  if (!text.offer) return resolved;
  return { ...resolved, ...resolveOffer(text.offer, standardPriceCents, text.language ?? 'nl') };
}

/** The price texts of an offer; a ValidationError when the product's price doesn't allow it. */
export function resolveOffer(offer: Offer, standardPriceCents: number | null, language: CarouselLanguage): OfferText {
  const result = formatOffer(offer, standardPriceCents, language);
  if (!result.ok) throw new ValidationError(OFFER_ERRORS[result.reason]);
  return result.text;
}
