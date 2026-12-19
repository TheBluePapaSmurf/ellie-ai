import { describe, expect, it } from 'vitest';
import { planJobs } from '../domain/jobs';
import { DAILY_TEMPLATES } from '../contracts';
import { assignOwnTemplates, assignTemplates, isDue, localNow, productsForTemplates, seasonalTemplates, seededRng, selectProducts } from '../domain/selection';

const catalog = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, favorite: i === 11 }));
const TEMPLATES = ['product-only', 'person-with-product', 'whatsapp-chat', 'product-carousel'];

describe('selectProducts', () => {
  it('always includes pins and favourites, pins first', () => {
    const picked = selectProducts({ catalog, pinnedIds: ['p5'], lastDropAt: new Map(), count: 3, rng: seededRng('a') });
    expect(picked[0]).toBe('p5');
    expect(picked).toContain('p11');
    expect(picked).toHaveLength(3);
  });

  it('ignores pins for products that are no longer in the catalogue', () => {
    const picked = selectProducts({ catalog, pinnedIds: ['gone'], lastDropAt: new Map(), count: 2, rng: seededRng('a') });
    expect(picked).not.toContain('gone');
  });

  it('is deterministic per seed', () => {
    const run = (seed: string) => selectProducts({ catalog, pinnedIds: [], lastDropAt: new Map(), count: 5, rng: seededRng(seed) });
    expect(run('u:2026-12-06')).toEqual(run('u:2026-12-06'));
  });

  it('rotates: over N days every product gets its turn', () => {
    const lastDropAt = new Map<string, Date>();
    const seen = new Set<string>();
    for (let day = 0; day < 4; day++) {
      const picked = selectProducts({ catalog, pinnedIds: [], lastDropAt, count: 4, rng: seededRng(`u:${day}`) });
      for (const id of picked) {
        seen.add(id);
        lastDropAt.set(id, new Date(2026, 11, day + 1));
      }
    }
    expect(seen.size).toBe(catalog.length);
  });

  it('never goes over the count, whatever the pins and favourites', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `f${i}`, favorite: true }));
    const picked = selectProducts({ catalog: [...catalog, ...many], pinnedIds: ['p1', 'p2', 'p3'], lastDropAt: new Map(), count: 25, rng: seededRng('x') });
    expect(picked).toHaveLength(25);
    expect(picked.slice(0, 3)).toEqual(['p1', 'p2', 'p3']);
    expect(picked.slice(3).every((id) => id.startsWith('f') || id === 'p11')).toBe(true); // favourites only
  });

  it('takes only as many pins as fit, in pin order', () => {
    expect(selectProducts({ catalog, pinnedIds: ['p4', 'p5', 'p6'], lastDropAt: new Map(), count: 2, rng: seededRng('x') })).toEqual(['p4', 'p5']);
  });

  it('rotates favourites too: least recently in a drop first', () => {
    const favourites = Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, favorite: true }));
    const lastDropAt = new Map<string, Date>();
    const seen = new Set<string>();
    for (let day = 0; day < 3; day++) {
      const picked = selectProducts({ catalog: favourites, pinnedIds: [], lastDropAt, count: 2, rng: seededRng(`u:${day}`) });
      expect(picked).toHaveLength(2);
      for (const id of picked) {
        seen.add(id);
        lastDropAt.set(id, new Date(2026, 11, day + 1));
      }
    }
    expect(seen.size).toBe(6);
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
  it('groups by template, one carousel, chat and deal job per product', () => {
    const jobs = planJobs({
      assignments: new Map([
        ['a', 'product-only'],
        ['b', 'product-only'],
        ['c', 'product-carousel'],
        ['d', 'whatsapp-chat'],
        ['e', 'whatsapp-chat'],
        ['f', 'product-only'],
      ]),
      offers: new Map([['f', { price: { kind: 'percent', percent: 20 } }]]),
      priced: new Set(['d']),
      maxPerJob: 50,
    });
    expect(jobs).toEqual([
      { kind: 'batch', templateId: 'product-only', productIds: ['a', 'b'], offer: null },
      { kind: 'carousel', templateId: 'product-carousel', productIds: ['c'], offer: null },
      { kind: 'chat', templateId: 'whatsapp-chat', productIds: ['d'], offer: { price: { kind: 'standard' } } },
      { kind: 'chat', templateId: 'whatsapp-chat', productIds: ['e'], offer: null },
      { kind: 'batch', templateId: 'product-only', productIds: ['f'], offer: { price: { kind: 'percent', percent: 20 } } },
    ]);
  });

  it('makes one post per product with the pinned deal only (the product’s own offer is resolved later)', () => {
    const jobs = planJobs({
      assignments: new Map([
        ['a', 'meme'],
        ['b', 'meme'],
        ['c', 'whatsapp'],
      ]),
      offers: new Map([['b', { price: { kind: 'none' as const }, freeShipping: true }]]),
      priced: new Set(['c']),
      maxPerJob: 50,
    });
    expect(jobs).toEqual([
      { kind: 'post', templateId: 'meme', productIds: ['a'], offer: null },
      { kind: 'post', templateId: 'meme', productIds: ['b'], offer: { price: { kind: 'none' as const }, freeShipping: true } },
      { kind: 'post', templateId: 'whatsapp', productIds: ['c'], offer: null },
    ]);
  });

  it('spreads the post templates evenly and never repeats a product’s previous one', () => {
    const n = DAILY_TEMPLATES.length;
    const ids = Array.from({ length: n * 2 }, (_, i) => `p${i}`);
    const previous = new Map(ids.map((id, i) => [id, DAILY_TEMPLATES[i % n]!]));
    const result = assignTemplates({ productIds: ids, templates: DAILY_TEMPLATES, previous, rng: seededRng('posts') });
    const counts = new Map<string, number>();
    for (const [id, template] of result) {
      expect(template).not.toBe(previous.get(id));
      counts.set(template, (counts.get(template) ?? 0) + 1);
    }
    expect([...counts.values()]).toEqual(Array(n).fill(2));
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

describe('own templates', () => {
  const A = 'custom-0b7c1f0e-6a55-4f0c-9d2e-3b1c5a7d9e10';
  const B = 'custom-1b7c1f0e-6a55-4f0c-9d2e-3b1c5a7d9e10';
  const C = 'custom-2b7c1f0e-6a55-4f0c-9d2e-3b1c5a7d9e10';

  it('bring their own products (null = every product)', () => {
    expect(productsForTemplates(catalog, [{ templateId: A, productIds: ['p3', 'p7'] }, { templateId: B, productIds: ['p7', 'p9'] }]).map((p) => p.id)).toEqual(['p3', 'p7', 'p9']);
    expect(productsForTemplates(catalog, [{ templateId: A, productIds: ['p3'] }, { templateId: B, productIds: null }])).toHaveLength(catalog.length);
  });

  it('give each product a template meant for it, spread evenly, never the previous one when another fits', () => {
    const templates = [
      { templateId: A, productIds: ['p1'] },
      { templateId: B, productIds: null },
      { templateId: C, productIds: null },
    ];
    const assigned = assignOwnTemplates({ productIds: ['p1', 'p2', 'p3', 'p4'], templates, previous: new Map([['p2', B]]), rng: seededRng('x') });
    expect(assigned.size).toBe(4);
    expect([A, B, C]).toContain(assigned.get('p1'));
    expect(assigned.get('p2')).not.toBe(B);
    for (const id of ['p2', 'p3', 'p4']) expect(assigned.get(id)).not.toBe(A);
    const counts = [B, C].map((id) => [...assigned.values()].filter((v) => v === id).length);
    expect(Math.abs(counts[0]! - counts[1]!)).toBeLessThanOrEqual(1);
  });

  it('leave out products no template fits, and keep a lone fitting template even if it was the previous one', () => {
    const assigned = assignOwnTemplates({ productIds: ['p1', 'p2'], templates: [{ templateId: A, productIds: ['p1'] }], previous: new Map([['p1', A]]), rng: seededRng('x') });
    expect([...assigned]).toEqual([['p1', A]]);
  });

  it('take part in a drop only in the days before their event (judged by the post day)', () => {
    const templates = [
      { templateId: A, productIds: ['p1'], events: [], eventLeadDays: null },
      { templateId: B, productIds: ['p1'], events: ['christmas'], eventLeadDays: null },
      { templateId: C, productIds: ['p2'], events: ['valentines-day'], eventLeadDays: null },
    ];
    const november = seasonalTemplates(templates, '2027-11-10');
    expect(november.active.map((t) => [t.templateId, t.eventDate])).toEqual([[A, null], [B, '2027-12-25']]);
    expect(november).toMatchObject({ resting: 1, nextFrom: '2028-01-15' });
    // Christmas is over: rests until next year's window.
    const boxingDay = seasonalTemplates(templates, '2027-12-26');
    expect(boxingDay.active.map((t) => t.templateId)).toEqual([A]);
    expect(boxingDay.nextFrom).toBe('2028-01-15');
  });

  it('prefer the template of the nearest event for its product, while it lasts', () => {
    const templates = [
      { templateId: A, productIds: ['p1', 'p2'], eventDate: null },
      { templateId: B, productIds: ['p1'], eventDate: '2027-12-25' },
      { templateId: C, productIds: ['p1'], eventDate: '2027-12-05' },
    ];
    for (const seed of ['a', 'b', 'c']) {
      const assigned = assignOwnTemplates({ productIds: ['p1', 'p2'], templates, previous: new Map([['p1', C]]), rng: seededRng(seed) });
      expect(assigned.get('p1')).toBe(C);
      expect(assigned.get('p2')).toBe(A);
    }
  });

  it('make one job per product', () => {
    const jobs = planJobs({ assignments: new Map([['p1', A], ['p2', A]]), offers: new Map(), priced: new Set(), maxPerJob: 10 });
    expect(jobs.map((j) => [j.kind, j.templateId, j.productIds])).toEqual([
      ['custom', A, ['p1']],
      ['custom', A, ['p2']],
    ]);
  });
});
