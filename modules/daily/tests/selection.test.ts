import { describe, expect, it } from 'vitest';
import { planJobs } from '../domain/jobs';
import { assignTemplates, isDue, localNow, seededRng, selectProducts } from '../domain/selection';

const catalog = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, favorite: i === 11 }));
const TEMPLATES = ['product-only', 'person-with-product', 'whatsapp-status', 'product-carousel'];

describe('selectProducts', () => {
  it('always includes pins and favourites, pins first', () => {
    const picked = selectProducts({ catalog, pinnedIds: ['p5'], lastDropAt: new Map(), count: 3, max: 50, rng: seededRng('a') });
    expect(picked[0]).toBe('p5');
    expect(picked).toContain('p11');
    expect(picked).toHaveLength(3);
  });

  it('ignores pins for products that are no longer in the catalogue', () => {
    const picked = selectProducts({ catalog, pinnedIds: ['gone'], lastDropAt: new Map(), count: 2, max: 50, rng: seededRng('a') });
    expect(picked).not.toContain('gone');
  });

  it('is deterministic per seed', () => {
    const run = (seed: string) => selectProducts({ catalog, pinnedIds: [], lastDropAt: new Map(), count: 5, max: 50, rng: seededRng(seed) });
    expect(run('u:2026-12-06')).toEqual(run('u:2026-12-06'));
  });

  it('rotates: over N days every product gets its turn', () => {
    const lastDropAt = new Map<string, Date>();
    const seen = new Set<string>();
    for (let day = 0; day < 4; day++) {
      const picked = selectProducts({ catalog, pinnedIds: [], lastDropAt, count: 4, max: 50, rng: seededRng(`u:${day}`) });
      for (const id of picked) {
        seen.add(id);
        lastDropAt.set(id, new Date(2026, 11, day + 1));
      }
    }
    expect(seen.size).toBe(catalog.length);
  });

  it('never goes over max, even with many favourites', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ id: `f${i}`, favorite: true }));
    expect(selectProducts({ catalog: many, pinnedIds: [], lastDropAt: new Map(), count: 10, max: 50, rng: seededRng('x') })).toHaveLength(50);
  });
});

describe('assignTemplates', () => {
  it('never repeats yesterday’s template and spreads evenly', () => {
    const productIds = catalog.map((p) => p.id);
    const previous = new Map(productIds.map((id, i) => [id, TEMPLATES[i % 4]!]));
    const result = assignTemplates({ productIds, templates: TEMPLATES, previous, rng: seededRng('t') });
    for (const id of productIds) expect(result.get(id)).not.toBe(previous.get(id));
    const counts = TEMPLATES.map((t) => [...result.values()].filter((v) => v === t).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });

  it('never repeats, for any seed and drop size', () => {
    for (let n = 1; n <= 30; n += 7) {
      for (let seed = 0; seed < 40; seed++) {
        const productIds = Array.from({ length: n }, (_, i) => `p${i}`);
        const previous = new Map(productIds.map((id) => [id, TEMPLATES[seed % 4]!]));
        const result = assignTemplates({ productIds, templates: TEMPLATES, previous, rng: seededRng(`s${seed}`) });
        for (const id of productIds) expect(result.get(id)).not.toBe(previous.get(id));
      }
    }
  });

  it('keeps the only allowed template', () => {
    const result = assignTemplates({ productIds: ['a'], templates: ['product-only'], previous: new Map([['a', 'product-only']]), rng: seededRng('t') });
    expect(result.get('a')).toBe('product-only');
  });
});

describe('planJobs', () => {
  it('groups by template, one carousel and one deal job per product, WhatsApp with price separately', () => {
    const jobs = planJobs({
      assignments: new Map([
        ['a', 'product-only'],
        ['b', 'product-only'],
        ['c', 'product-carousel'],
        ['d', 'whatsapp-status'],
        ['e', 'whatsapp-status'],
        ['f', 'product-only'],
      ]),
      offers: new Map([['f', { price: { kind: 'percent', percent: 20 } }]]),
      priced: new Set(['d']),
      maxPerJob: 50,
    });
    expect(jobs).toEqual([
      { kind: 'batch', templateId: 'product-only', productIds: ['a', 'b'], offer: null },
      { kind: 'carousel', templateId: 'product-carousel', productIds: ['c'], offer: null },
      { kind: 'batch', templateId: 'whatsapp-status', productIds: ['d'], offer: { price: { kind: 'standard' } } },
      { kind: 'batch', templateId: 'whatsapp-status', productIds: ['e'], offer: null },
      { kind: 'batch', templateId: 'product-only', productIds: ['f'], offer: { price: { kind: 'percent', percent: 20 } } },
    ]);
  });
});

describe('schedule timing', () => {
  it('uses the schedule’s time zone', () => {
    // 23:30 UTC on 5 Dec = 00:30 on 6 Dec in Amsterdam.
    expect(localNow(new Date('2026-12-05T23:30:00Z'), 'Europe/Amsterdam')).toEqual({ date: '2026-12-06', hour: 0 });
  });

  it('is due once the hour has come, once per day', () => {
    const now = new Date('2026-12-06T08:15:00Z'); // 09:15 Amsterdam
    const base = { enabled: true, runHour: 9, timezone: 'Europe/Amsterdam', lastRunDate: '2026-12-05' };
    expect(isDue(base, now)).toBe('2026-12-06');
    expect(isDue({ ...base, runHour: 10 }, now)).toBeNull();
    expect(isDue({ ...base, lastRunDate: '2026-12-06' }, now)).toBeNull();
    expect(isDue({ ...base, enabled: false }, now)).toBeNull();
  });
});
