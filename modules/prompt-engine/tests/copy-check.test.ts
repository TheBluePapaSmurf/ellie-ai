import { describe, expect, it } from 'vitest';
import { CarouselPlan } from '../contracts';
import { sampleCarouselPlan } from '../domain/carousel-planner';
import { reviewCarouselPlan, reviewHeadlines } from '../domain/copy-check';
import { COPY_PRINCIPLES, copyPrinciplesBlock, feedbackBlock } from '../domain/copy-principles';

const product = { name: 'Thermo panty met fleece', brand: 'WarmLegs', description: 'Panty met zachte fleece aan de binnenkant, warm tot -5 graden, 200 denier.' };

/** A plan that follows the principles: hook, concrete details from the description, no empty praise. */
const good = CarouselPlan.parse({
  ...sampleCarouselPlan({ product, language: 'nl' }),
  problem: { scene: 'She shivers at a windy bus stop.', headline: 'Koude benen in je rokje?', captions: ['Je wilt een rokje aan…', '…maar je bevriest bij de bushalte.'] },
  solution: { scene: 'She smiles at the same bus stop.', headline: 'Zo blijf je warm', lines: ['Zachte fleece aan de binnenkant.', 'Warm tot -5 graden.'], detail: 'Close-up of the fleece lining.' },
  conversion: {
    scene: 'She poses in a bright room.',
    title: 'Thermo panty',
    benefits: [
      { label: 'Fleece aan de binnenkant', icon: 'thermometer' },
      { label: 'Warm tot -5 graden', icon: 'sun' },
      { label: 'Dekkend: 200 denier', icon: 'shield' },
    ],
    claim: 'Warm én flatteus',
    cta: 'Shop via het winkelmandje',
  },
});

describe('reviewCarouselPlan', () => {
  it('flags invented deadlines and scarcity, unless the seller named a deadline', () => {
    for (const claim of ['Alleen zolang de deal loopt', 'Op = op!', 'Laatste kans', 'Bijna uitverkocht', 'Only while stocks last', 'Solange der Vorrat reicht', 'Dans la limite des stocks']) {
      const plan = structuredClone(good);
      plan.conversion.claim = claim;
      expect(reviewCarouselPlan(plan, product).some((n) => n.includes(`"${claim}" claims a time limit or scarcity`)), claim).toBe(true);
      expect(reviewCarouselPlan(plan, product, 'Black Friday actie t/m zondag')).toEqual([]);
    }
    // Urging without a deadline or a stock claim is fine.
    const plan = structuredClone(good);
    plan.conversion.claim = 'Nu extra voordelig';
    plan.conversion.cta = 'Bestel via het winkelmandje';
    expect(reviewCarouselPlan(plan, product)).toEqual([]);
  });

  it('has no notes for copy that follows the principles', () => {
    expect(reviewCarouselPlan(good, product)).toEqual([]);
  });

  it('flags a bare label hook, empty praise and the product on slide 1', () => {
    const plan = structuredClone(good);
    plan.problem.headline = 'Het probleem:';
    plan.problem.captions = ['Je WarmLegs is niet warm genoeg…'];
    plan.conversion.benefits[0]!.label = 'Hoge kwaliteit';
    const notes = reviewCarouselPlan(plan, product);
    expect(notes.some((n) => n.includes('is a label, not a hook'))).toBe(true);
    expect(notes.some((n) => n.includes('names the product or brand'))).toBe(true);
    expect(notes.some((n) => n.includes('"Hoge kwaliteit" is empty praise'))).toBe(true);
  });

  it('flags numbers the product information does not contain, and figures left unused', () => {
    const invented = structuredClone(good);
    invented.solution.lines = ['Warm tot -20 graden.'];
    expect(reviewCarouselPlan(invented, product).some((n) => n.includes('uses 20'))).toBe(true);

    const vague = structuredClone(good);
    vague.solution.lines = ['Lekker warm, de hele dag.'];
    vague.conversion.benefits = [
      { label: 'Fleece aan de binnenkant', icon: 'thermometer' },
      { label: 'Blijft warm', icon: 'sun' },
      { label: 'Mooi dekkend', icon: 'shield' },
    ];
    expect(reviewCarouselPlan(vague, product).some((n) => n.includes('uses none'))).toBe(true);
  });

  it('allows numbers that describe the moment on slide 1, and written-out numbers from the description', () => {
    const plan = structuredClone(good);
    plan.problem.headline = 'Batterij op 3 procent?';
    expect(reviewCarouselPlan(plan, product)).toEqual([]);

    const blender = { name: 'Portable Mini Blender', brand: 'Zipp', description: 'Six stainless steel blades crush ice. Fünf Farben, dix-huit recettes.' };
    const sharp = structuredClone(good);
    sharp.solution.lines = ['6 mesjes crushen ijs.'];
    sharp.conversion.benefits = [
      { label: '5 kleuren', icon: 'sparkle' },
      { label: '18 recepten', icon: 'star' },
      { label: '1 klik', icon: 'check' },
    ];
    const notes = reviewCarouselPlan(sharp, blender);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('"1 klik" uses 1');
  });

  it('flags written-out numbers in the copy that the product information lacks', () => {
    const blender = { name: 'Portable Mini Blender', brand: 'Zipp', description: 'Six stainless steel blades crush ice.' };
    const plan = structuredClone(good);
    plan.solution.headline = 'Overal vers blenden met één druk';
    plan.solution.lines = ['Zes stalen messen malen ijs fijn.'];
    plan.conversion.benefits = [
      { label: 'Vier de zomer', icon: 'sun' },
      { label: 'Onze snelste blender', icon: 'bolt' },
      { label: 'Fleece aan de binnenkant', icon: 'leaf' },
    ];
    const notes = reviewCarouselPlan(plan, blender);
    expect(notes).toEqual([expect.stringContaining('"Overal vers blenden met één druk" uses 1')]);
  });

  it('flags long lines and emojis, and caps the number of notes', () => {
    const plan = structuredClone(good);
    plan.problem.captions = ['Je wilt zo graag elke dag een leuk rokje aan naar je werk en daarna uit'];
    plan.conversion.claim = 'Warm 🔥';
    const notes = reviewCarouselPlan(plan, product);
    expect(notes.some((n) => n.includes('too long to read at a glance'))).toBe(true);
    expect(notes.some((n) => n.includes('emoji or hashtag'))).toBe(true);
    expect(reviewCarouselPlan(sampleCarouselPlan({ product: { ...product, description: null }, language: 'en' }), product).length).toBeLessThanOrEqual(6);
  });

  it('does not mistake a word that contains the brand for the brand', () => {
    const plan = structuredClone(good);
    plan.problem.captions = ['Je illuminatie-lampje helpt niet.'];
    expect(reviewCarouselPlan(plan, { ...product, brand: 'Lumi' })).toEqual([]);
  });
});

describe('reviewHeadlines', () => {
  const strips = { name: 'Teeth Whitening Strips', brand: 'Brite', description: 'Whiter teeth in 20 minutes, enamel-safe.' };

  it('accepts concrete questions that only use numbers from the description', () => {
    expect(reviewHeadlines(['Whiter teeth in 20 minutes?', 'Coffee stains ruining your smile?'], strips)).toEqual([]);
  });

  it('flags the brand, statements, empty praise and invented numbers', () => {
    const notes = reviewHeadlines(['Brite makes it easy?', 'Whiter teeth today.', 'High quality whitening?', 'Whiter in 5 minutes?'], strips);
    expect(notes.some((n) => n.includes('uses the brand name'))).toBe(true);
    expect(notes.some((n) => n.includes('is not a question'))).toBe(true);
    expect(notes.some((n) => n.includes('empty praise'))).toBe(true);
    expect(notes.some((n) => n.includes('uses 5'))).toBe(true);
  });
});

describe('copy principles', () => {
  it('renders as one instruction block, and feedback only when there is some', () => {
    const block = copyPrinciplesBlock();
    for (const principle of COPY_PRINCIPLES) expect(block).toContain(principle);
    expect(feedbackBlock([])).toBeNull();
    expect(feedbackBlock(['Fix this.'])).toContain('- Fix this.');
  });
});
