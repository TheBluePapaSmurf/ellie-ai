import type { Offer } from '@ellie/mod-prompt-engine/contracts';

/** One generation job of a drop: a template, its products, and the deal shown on the image(s). */
export interface PlannedJob {
  kind: 'batch' | 'carousel';
  templateId: string;
  productIds: string[];
  /** Shown on the image (batch: overlay text; carousel: the conversion slide). */
  offer: Offer | null;
}

export const CAROUSEL_TEMPLATE = 'product-carousel';
export const WHATSAPP_TEMPLATE = 'whatsapp-status';
const STANDARD_PRICE: Offer = { price: { kind: 'standard' } };

/**
 * Groups a drop's products into as few generation jobs as possible (a job has one template and
 * one offer): a carousel per product, a job per product with its own deal (a pin), and one job
 * per template for the rest. WhatsApp Status shows the standard price when the product has one.
 */
export function planJobs(input: {
  /** Product id → template, in drop order. */
  assignments: ReadonlyMap<string, string>;
  /** Deals the user pinned for this drop. */
  offers: ReadonlyMap<string, Offer>;
  /** Products with a standard price. */
  priced: ReadonlySet<string>;
  maxPerJob: number;
}): PlannedJob[] {
  const jobs: PlannedJob[] = [];
  const shared = new Map<string, PlannedJob>();
  for (const [productId, templateId] of input.assignments) {
    const own = input.offers.get(productId) ?? null;
    if (templateId === CAROUSEL_TEMPLATE) {
      jobs.push({ kind: 'carousel', templateId, productIds: [productId], offer: own });
      continue;
    }
    if (own) {
      jobs.push({ kind: 'batch', templateId, productIds: [productId], offer: own });
      continue;
    }
    const offer = templateId === WHATSAPP_TEMPLATE && input.priced.has(productId) ? STANDARD_PRICE : null;
    const key = `${templateId}|${offer ? 'price' : 'none'}`;
    let job = shared.get(key);
    if (!job || job.productIds.length >= input.maxPerJob) {
      job = { kind: 'batch', templateId, productIds: [], offer };
      shared.set(key, job);
      jobs.push(job);
    }
    job.productIds.push(productId);
  }
  return jobs;
}
