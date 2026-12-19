/**
 * Daily Drop rules, framework-free. Deterministic for a seed (`userId:runDate`): the same day
 * always gives the same pick, so a retried run never reshuffles.
 */

import { POST_DAY_OFFSET_DAYS, eventWindow } from '@ellie/mod-templates/contracts';

export type Rng = () => number;

/** Small seeded PRNG (mulberry32 over an FNV-1a hash of the seed). */
export function seededRng(seed: string): Rng {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export interface CandidateProduct {
  id: string;
  favorite: boolean;
}

/**
 * Which products are in today's drop: exactly `count` (fewer only when the catalogue is smaller),
 * in this order: 1. pinned by the user for this drop (e.g. on sale), in pin order; 2. favourites;
 * 3. the rest. Favourites and the rest both rotate: never in a drop first, then the longest ago;
 * ties shuffled. Pins that don't fit stay pinned for the next drop (the caller keeps them).
 */
export function selectProducts(input: {
  catalog: readonly CandidateProduct[];
  pinnedIds: readonly string[];
  /** Product id → last time it was in a drop. */
  lastDropAt: ReadonlyMap<string, Date>;
  count: number;
  rng: Rng;
}): string[] {
  const limit = Math.max(input.count, 0);
  const live = new Set(input.catalog.map((p) => p.id));
  const picked = new Set<string>();
  const add = (id: string) => {
    if (picked.size < limit && live.has(id)) picked.add(id);
  };
  for (const id of input.pinnedIds) add(id);
  const byRotation = (products: readonly CandidateProduct[]) =>
    // Stable sort keeps the shuffled order within equal "last seen" moments.
    shuffle(products, input.rng).sort((a, b) => (input.lastDropAt.get(a.id)?.getTime() ?? -1) - (input.lastDropAt.get(b.id)?.getTime() ?? -1));
  for (const product of byRotation(input.catalog.filter((p) => p.favorite && !picked.has(p.id)))) add(product.id);
  for (const product of byRotation(input.catalog.filter((p) => !p.favorite && !picked.has(p.id)))) add(product.id);
  return [...picked];
}

/**
 * A template per product: spread evenly over the allowed templates (round robin over a shuffled
 * order, so the spread differs every day), and never the template the product had in its
 * previous drop when another one is allowed: conflicts are fixed by swapping with a product for
 * which the swap is fine too, so the spread stays even.
 */
export function assignTemplates(input: {
  productIds: readonly string[];
  templates: readonly string[];
  /** Product id → template of its previous drop. */
  previous: ReadonlyMap<string, string>;
  rng: Rng;
}): Map<string, string> {
  if (input.templates.length === 0) throw new Error('No templates to assign');
  const products = shuffle(input.productIds, input.rng);
  const templates = shuffle(input.templates, input.rng);
  const assigned = products.map((_, i) => templates[i % templates.length]!);
  const last = (i: number) => input.previous.get(products[i]!);

  if (templates.length > 1) {
    for (let i = 0; i < products.length; i++) {
      if (assigned[i] !== last(i)) continue;
      const j = products.findIndex((_, k) => k !== i && assigned[k] !== assigned[i] && assigned[k] !== last(i) && assigned[i] !== last(k));
      if (j >= 0) {
        [assigned[i], assigned[j]] = [assigned[j]!, assigned[i]!];
      } else {
        // No fair swap (tiny drops): any other template beats a repeat.
        assigned[i] = templates.find((t) => t !== last(i))!;
      }
    }
  }
  return new Map(products.map((id, i) => [id, assigned[i]!]));
}

/** One of the user's own templates as a drop sees it: the products it is meant for (null = every product). */
export interface OwnTemplate {
  templateId: string;
  productIds: readonly string[] | null;
  /** Date of the event it is in season for (it then goes before the product's other templates); null/absent = always on. */
  eventDate?: string | null;
}

/** Event templates are judged by the day the posts go online (templates contracts). */
export const POST_DAY_OFFSET = POST_DAY_OFFSET_DAYS;

/**
 * The templates that take part on `postDay`: those without events always, an event template only
 * in the days before its event (`eventWindow`), carrying that event's date. `resting` = event
 * templates left out today, with the first day one of them joins again (null = no known date).
 */
export function seasonalTemplates<T extends { templateId: string; productIds: readonly string[] | null; events: readonly string[]; eventLeadDays: number | null }>(
  templates: readonly T[],
  postDay: string,
): { active: (OwnTemplate & { eventDate: string | null })[]; resting: number; nextFrom: string | null } {
  const active: (OwnTemplate & { eventDate: string | null })[] = [];
  let resting = 0;
  let nextFrom: string | null = null;
  for (const t of templates) {
    if (t.events.length === 0) {
      active.push({ templateId: t.templateId, productIds: t.productIds, eventDate: null });
      continue;
    }
    const window = eventWindow(t.events, t.eventLeadDays, postDay);
    if (window?.active) {
      active.push({ templateId: t.templateId, productIds: t.productIds, eventDate: window.date });
      continue;
    }
    resting++;
    if (window && (nextFrom === null || window.from < nextFrom)) nextFrom = window.from;
  }
  return { active, resting, nextFrom };
}

/** Products at least one of the templates is meant for, in catalogue order. */
export function productsForTemplates<T extends { id: string }>(catalog: readonly T[], templates: readonly OwnTemplate[]): T[] {
  if (templates.some((t) => t.productIds === null)) return [...catalog];
  const fits = new Set(templates.flatMap((t) => t.productIds ?? []));
  return catalog.filter((p) => fits.has(p.id));
}

/**
 * One of the user's own templates per product, among the templates meant for that product: the
 * least used so far today (an even spread), not the product's previous template when another
 * fits, ties seeded. Products no template fits are left out.
 */
export function assignOwnTemplates(input: {
  productIds: readonly string[];
  templates: readonly OwnTemplate[];
  previous: ReadonlyMap<string, string>;
  rng: Rng;
}): Map<string, string> {
  const used = new Map<string, number>(input.templates.map((t) => [t.templateId, 0]));
  const order = shuffle(input.templates, input.rng);
  const out = new Map<string, string>();
  for (const productId of input.productIds) {
    const fits = order.filter((t) => t.productIds === null || t.productIds.includes(productId));
    if (fits.length === 0) continue;
    // An event coming up goes first: only the templates for the nearest event, while it lasts.
    const soonest = fits.reduce<string | null>((min, t) => (t.eventDate && (min === null || t.eventDate < min) ? t.eventDate : min), null);
    const fitting = soonest ? fits.filter((t) => t.eventDate === soonest) : fits;
    const fresh = fitting.length > 1 ? fitting.filter((t) => t.templateId !== input.previous.get(productId)) : fitting;
    const pick = fresh.reduce((best, t) => (used.get(t.templateId)! < used.get(best.templateId)! ? t : best));
    used.set(pick.templateId, used.get(pick.templateId)! + 1);
    out.set(productId, pick.templateId);
  }
  return out;
}

/** Images an older template makes for one product (a carousel has three slides). Posts: their slide count. */
export function imagesFor(templateId: string): number {
  return templateId === 'product-carousel' ? 3 : 1;
}

/** Local date ("2026-12-06") and hour in a time zone. */
export function localNow(now: Date, timeZone: string): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/** A schedule is due once its local hour has come and today's drop hasn't been started. */
export function isDue(schedule: { enabled: boolean; runHour: number; timezone: string; lastRunDate: string | null }, now: Date): string | null {
  if (!schedule.enabled) return null;
  const local = localNow(now, schedule.timezone);
  if (local.hour < schedule.runHour) return null;
  if (schedule.lastRunDate !== null && schedule.lastRunDate >= local.date) return null;
  return local.date;
}
