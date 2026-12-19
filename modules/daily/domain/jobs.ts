import { POST_TEMPLATE_IDS, type Offer } from '@ellie/mod-prompt-engine/contracts';
import { customTemplateRowId } from '@ellie/mod-templates/contracts';

/** One generation job of a drop: a template, its products, and the deal shown on the image(s). */
export interface PlannedJob {
  kind: 'post' | 'batch' | 'carousel' | 'chat' | 'custom';
  templateId: string;
  productIds: string[];
  /** Shown on the image (batch: painted-in text; carousel: the conversion slide; chat: the product card). */
  offer: Offer | null;
}

export const CAROUSEL_TEMPLATE = 'product-carousel';
export const WHATSAPP_CHAT_TEMPLATE = 'whatsapp-chat';
const STANDARD_PRICE: Offer = { price: { kind: 'standard' } };

export function isPostTemplate(templateId: string): boolean {
  return (POST_TEMPLATE_IDS as readonly string[]).includes(templateId);
}

/** The user's own template (`custom-<uuid>`). */
export function isOwnTemplate(templateId: string): boolean {
  return customTemplateRowId(templateId) !== null;
}

/**
 * Groups a drop's products into as few generation jobs as possible (a job has one template and
 * one offer): a post (2–3 slides written for that product, the pinned deal or else the product's
 * own offer, resolved by generation), a carousel or WhatsApp chat per product, a job
 * per product with its own deal (a pin), and one job per template for the rest. A chat's product
 * card shows the standard price when the product has one and no deal was pinned.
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
    if (isPostTemplate(templateId)) {
      jobs.push({ kind: 'post', templateId, productIds: [productId], offer: own });
      continue;
    }
    if (isOwnTemplate(templateId)) {
      // One post per product: its own image(s), caption and hashtags.
      jobs.push({ kind: 'custom', templateId, productIds: [productId], offer: own });
      continue;
    }
    if (templateId === CAROUSEL_TEMPLATE) {
      jobs.push({ kind: 'carousel', templateId, productIds: [productId], offer: own });
      continue;
    }
    if (templateId === WHATSAPP_CHAT_TEMPLATE) {
      jobs.push({ kind: 'chat', templateId, productIds: [productId], offer: own ?? (input.priced.has(productId) ? STANDARD_PRICE : null) });
      continue;
    }
    if (own) {
      jobs.push({ kind: 'batch', templateId, productIds: [productId], offer: own });
      continue;
    }
    let job = shared.get(templateId);
    if (!job || job.productIds.length >= input.maxPerJob) {
      job = { kind: 'batch', templateId, productIds: [], offer: null };
      shared.set(templateId, job);
      jobs.push(job);
    }
    job.productIds.push(productId);
  }
  return jobs;
}
