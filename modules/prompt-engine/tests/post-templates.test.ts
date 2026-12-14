import { describe, expect, it } from 'vitest';
import { CONTENT_RULES_TEXT } from '../domain/content-rules';
import {
  ANGLE_WEIGHTS,
  MAX_POST_SLIDES,
  POST_ANGLES,
  TEMPLATE_ANGLES,
  POST_TEMPLATE_IDS,
  POST_TEMPLATE_SHAPES,
  CART_CLICK,
  checkPostPlan,
  choosePost,
  isIntimateWear,
  namesPrice,
  postSlideShapes,
  seasonFor,
  parseChatLine,
  type PostChoice,
  type PostPlanInput,
  type PostTemplateId,
} from '../contracts';
import { promisedComfort, similarHook } from '../domain/copy-check';

describe('promisedComfort (review)', () => {
  it('flags promises about pain or comfort, not plain features', () => {
    for (const text of ['Lief strikje en nul pijn aan je voeten', 'Nooit meer blaren!', 'Pijnvrij de hele dag', 'Ultiem comfort', 'Geen drukplekken meer', 'Zero pain all day'])
      expect(promisedComfort([text]), text).toHaveLength(1);
    for (const text of ['Stevige blokhak met een zacht bandje', 'Pumps die bij elke stap van je hiel glijden', 'Glanzende lak en een lief strikje'])
      expect(promisedComfort([text]), text).toEqual([]);
  });
});
import { fakePostPlanAnswer, PostPlannerV1, samplePostPlan, withCartClick } from '../domain/post-planner';
import { ANGLE_BRIEFS } from '../domain/post-angles';
import { CAPTURE_LINE, postCapture } from '../domain/post-capture';
import { postTextSpot } from '../domain/post-text-spot';

/** Deterministic rng for the tests. */
function rngFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALL = [...POST_TEMPLATE_IDS];

describe('choosePost (random choices by the code)', () => {
  it('gives every active template an equal chance', () => {
    const rng = rngFrom(1);
    const counts = new Map<string, number>();
    const draws = ALL.length * 1000;
    for (let i = 0; i < draws; i++) {
      const { templateId } = choosePost({ active: ALL, rng });
      counts.set(templateId, (counts.get(templateId) ?? 0) + 1);
    }
    expect(counts.size).toBe(POST_TEMPLATE_IDS.length);
    for (const count of counts.values()) expect(Math.abs(count - 1000)).toBeLessThan(150);
  });

  it('never repeats the product\'s previous template when another is active', () => {
    const rng = rngFrom(2);
    let previous: PostTemplateId | null = null;
    for (let i = 0; i < 500; i++) {
      const { templateId } = choosePost({ active: ALL, previous, rng });
      expect(templateId).not.toBe(previous);
      previous = templateId;
    }
  });

  it('repeats when only one template is active', () => {
    const rng = rngFrom(3);
    for (let i = 0; i < 20; i++) expect(choosePost({ active: ['meme'], previous: 'meme', rng }).templateId).toBe('meme');
  });

  it('never picks a template that is switched off', () => {
    const rng = rngFrom(4);
    const active: PostTemplateId[] = ['meme', 'verhaal'];
    for (let i = 0; i < 300; i++) expect(active).toContain(choosePost({ active, rng }).templateId);
  });

  it('lets the user\'s template win, even when it was the previous one', () => {
    const rng = rngFrom(5);
    expect(choosePost({ active: ['meme'], previous: 'verhaal', requested: { templateId: 'verhaal' }, rng }).templateId).toBe('verhaal');
  });

  it('always picks 2 or 3 slides, both of them, and every product shot', () => {
    const rng = rngFrom(6);
    const slides = new Set<number>();
    const shots = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const choice = choosePost({ active: ALL, rng });
      expect([2, 3]).toContain(choice.slideCount);
      slides.add(choice.slideCount);
      shots.add(choice.productShot);
    }
    expect([...slides].sort()).toEqual([2, 3]);
    expect([...shots].sort()).toEqual(['display', 'man', 'woman']);
  });

  it('uses WhatsApp variant A for 2 slides and B for 3', () => {
    expect(choosePost({ active: ALL, requested: { templateId: 'whatsapp', slideCount: 2 }, rng: rngFrom(7) }).variant).toBe('A');
    expect(choosePost({ active: ALL, requested: { templateId: 'whatsapp', slideCount: 3 }, rng: rngFrom(7) }).variant).toBe('B');
    expect(choosePost({ active: ALL, requested: { templateId: 'meme' }, rng: rngFrom(7) }).variant).toBeNull();
  });

  it('refuses when nothing is active', () => {
    expect(() => choosePost({ active: [], rng: rngFrom(8) })).toThrow();
  });

  it("never picks the other gender for a women's or a men's product", () => {
    const rng = rngFrom(9);
    for (let i = 0; i < 300; i++) {
      expect(choosePost({ active: ALL, audience: 'women', rng }).productShot).not.toBe('man');
      expect(choosePost({ active: ALL, audience: 'men', rng }).productShot).not.toBe('woman');
    }
    const shots = new Set(Array.from({ length: 300 }, () => choosePost({ active: ALL, audience: 'all', rng }).productShot));
    expect([...shots].sort()).toEqual(['display', 'man', 'woman']);
    expect(choosePost({ active: ALL, audience: 'women', rng }).audience).toBe('women');
  });
});

describe('choosePost (hook angle)', () => {
  it('picks only angles the template fits, and none for templates with their own concept', () => {
    const rng = rngFrom(21);
    for (let i = 0; i < 500; i++) {
      const c = choosePost({ active: ALL, rng });
      const fits = TEMPLATE_ANGLES[c.templateId];
      if (fits.length === 0) expect(c.angle).toBeNull();
      else expect(fits).toContain(c.angle);
    }
  });

  it('uses every angle, "kleingeld" about twice as often as the others', () => {
    const rng = rngFrom(22);
    const counts = new Map<string, number>();
    for (let i = 0; i < 7000; i++) {
      const { angle } = choosePost({ active: ['verhaal'], rng });
      counts.set(angle!, (counts.get(angle!) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual([...POST_ANGLES].sort());
    const total = Object.values(ANGLE_WEIGHTS).reduce((a, b) => a + b, 0);
    for (const angle of POST_ANGLES) expect(counts.get(angle)! / 7000).toBeCloseTo(ANGLE_WEIGHTS[angle] / total, 1);
  });

  it("never repeats the product's previous angle when another fits", () => {
    const rng = rngFrom(23);
    for (let i = 0; i < 300; i++) expect(choosePost({ active: ['what_do_you_mean'], previousAngle: 'relatie', rng }).angle).toBe('cadeau');
  });

  it("lets the user's angle win and only picks templates it fits", () => {
    const rng = rngFrom(24);
    for (let i = 0; i < 200; i++) {
      const c = choosePost({ active: ALL, previousAngle: 'cadeau', requested: { angle: 'cadeau' }, rng });
      expect(c.angle).toBe('cadeau');
      expect(TEMPLATE_ANGLES[c.templateId]).toContain('cadeau');
    }
    // A template that doesn't fit the angle keeps its own concept.
    expect(choosePost({ active: ALL, requested: { templateId: 'probleem_oplossing', angle: 'cadeau' }, rng }).angle).toBeNull();
  });

  it('keeps the template, slides and product shot of a seed as they were before angles', () => {
    // The angle is drawn last: the first three draws decide the rest, exactly as before.
    const a = choosePost({ active: ALL, rng: rngFrom(99) });
    const draws = rngFrom(99);
    const templateId = ALL[Math.floor(draws() * ALL.length)];
    expect(a.templateId).toBe(templateId);
    expect(a.slideCount).toBe(draws() < 0.5 ? 2 : 3);
  });
});

describe('template shapes', () => {
  it('has 2 and 3 slides for every template, hook first and the product on the last slide', () => {
    for (const id of POST_TEMPLATE_IDS) {
      for (const count of [2, 3] as const) {
        const shapes = POST_TEMPLATE_SHAPES[id].slides[count];
        expect(shapes).toHaveLength(count);
        expect(shapes.length).toBeLessThanOrEqual(MAX_POST_SLIDES);
        expect(shapes[0]!.role).toBe('hook');
        expect(shapes.at(-1)!.product).toBe('yes');
      }
    }
  });
});

const choice = (templateId: PostTemplateId, slideCount: 2 | 3): PostChoice => ({
  templateId,
  slideCount,
  productShot: 'woman',
  variant: templateId === 'whatsapp' ? (slideCount === 2 ? 'A' : 'B') : null,
});

describe('checkPostPlan (JSON check)', () => {
  it('accepts the sample plan of every template and slide count', () => {
    for (const id of POST_TEMPLATE_IDS) {
      for (const count of [2, 3] as const) {
        const c = choice(id, count);
        expect(checkPostPlan(samplePostPlan(c, { name: 'Fleece longsleeve' }), c), `${id}/${count}`).toEqual([]);
      }
    }
  });

  it('refuses 1 slide and a wrong slide count', () => {
    const c = choice('verhaal', 3);
    const plan = samplePostPlan(choice('verhaal', 2), { name: 'Longsleeve' });
    expect(checkPostPlan(plan, c).join(' ')).toMatch(/expected 3 slides/);
    expect(checkPostPlan({ ...plan, slides: plan.slides.slice(0, 1) }, choice('verhaal', 2)).join(' ')).toMatch(/2 or 3 slides/);
  });

  it('refuses 4 slides', () => {
    const c = choice('verhaal', 3);
    const plan = samplePostPlan(c, { name: 'Longsleeve' });
    const four = { ...plan, slides: [...plan.slides, { ...plan.slides[2]!, nummer: 4 }] };
    expect(checkPostPlan(four, c).join(' ')).toMatch(/2 or 3 slides/);
  });

  it('refuses a first slide that is not the hook, and a last slide without the product', () => {
    const c = choice('meme', 2);
    const plan = samplePostPlan(c, { name: 'Lash serum' });
    const wrongRole = { ...plan, slides: [{ ...plan.slides[0]!, rol: 'product' as const }, plan.slides[1]!] };
    expect(checkPostPlan(wrongRole, c).join(' ')).toMatch(/slide 1: rol must be "hook"/);
    const hidden = { ...plan, slides: [plan.slides[0]!, { ...plan.slides[1]!, toont_product: false }] };
    expect(checkPostPlan(hidden, c).join(' ')).toMatch(/last slide must show the product/);
  });

  it('refuses another template, chats without A/B and too many words', () => {
    const c = choice('whatsapp', 2);
    const plan = samplePostPlan(c, { name: 'Winterjas' });
    expect(checkPostPlan({ ...plan, template: 'meme' }, c).join(' ')).toMatch(/template must be "whatsapp"/);
    const badChat = { ...plan, slides: [{ ...plan.slides[0]!, tekst: ['Hoi', 'Hallo'] }, plan.slides[1]!] };
    expect(checkPostPlan(badChat, c).join(' ')).toMatch(/must start with "A:" or "B:"/);
    const v = choice('verhaal', 2);
    const wordy = samplePostPlan(v, { name: 'Longsleeve' });
    wordy.slides[0]!.tekst = ['een twee drie vier vijf zes zeven acht negen tien elf twaalf dertien veertien vijftien zestien'];
    expect(checkPostPlan(wordy, v).join(' ')).toMatch(/more than 15 words/);
  });

  it('refuses prices, amounts and discounts anywhere in a post (TikTok Shop prices change)', () => {
    for (const text of ['Nu € 19,95', 'voor 20 euro', 'nu -30%', '30 % korting', 'maar 9,99€']) expect(namesPrice(text), text).toBe(true);
    for (const text of ['en dat voor bijna niks', 'dit moet wel een prijsfout zijn', '1+1 gratis', 'in 3 kleuren']) expect(namesPrice(text), text).toBe(false);
    const c = choice('verhaal', 2);
    const plan = samplePostPlan(c, { name: 'Longsleeve' });
    plan.slides[1]!.tekst = ['Voor maar €32,97 ✨'];
    expect(checkPostPlan(plan, c).join(' ')).toMatch(/names a price/);
    expect(checkPostPlan({ ...samplePostPlan(c, { name: 'Longsleeve' }), caption: 'Nu 20% korting #fyp' }, c).join(' ')).toMatch(/names a price/);
  });

  it('sends the last slide to the shopping cart', () => {
    const c = choice('verhaal', 2);
    const plan = samplePostPlan(c, { name: 'Longsleeve' });
    expect(withCartClick({ ...plan, slides: plan.slides.map((s) => ({ ...s, oproep: undefined })) }, c, 'nl').slides[1]!.oproep).toBe(CART_CLICK.nl);
    expect(withCartClick({ ...plan, slides: plan.slides.map((s, i) => (i === 1 ? { ...s, oproep: 'Scoor jouw paar nu' } : s)) }, c, 'nl').slides[1]!.oproep).toBe(CART_CLICK.nl);
    const own = { ...plan, slides: plan.slides.map((s, i) => (i === 1 ? { ...s, oproep: 'Tik snel op het winkelmandje' } : s)) };
    expect(withCartClick(own, c, 'nl')).toBe(own);
    // An English post (what_do_you_mean) gets an English button, also when the model wrote Dutch.
    expect(withCartClick(own, c, 'en').slides[1]!.oproep).toBe(CART_CLICK.en);
  });

  it('requires the call to action where the template asks for one', () => {
    const c = choice('slechte_goede_rij', 2);
    const plan = samplePostPlan(c, { name: 'Airfryer' });
    const { oproep: _o, ...last } = plan.slides[1]!;
    expect(checkPostPlan({ ...plan, slides: [plan.slides[0]!, last] }, c).join(' ')).toMatch(/call to action/);
  });
});

describe('parseChatLine', () => {
  it('reads sender, text and attachments', () => {
    expect(parseChatLine('A: Ik kan geen jas betalen 😂')).toEqual({ from: 'a', text: 'Ik kan geen jas betalen 😂', attachment: false });
    expect(parseChatLine('b:  [bijlage] Saldo € 3,12')).toEqual({ from: 'b', text: 'Saldo € 3,12', attachment: true });
    expect(parseChatLine('Hoi')).toBeNull();
  });
});

const input = (c: PostChoice, extra: Partial<PostPlanInput> = {}): PostPlanInput => ({
  choice: c,
  templatePrompt: 'TEMPLATE: test',
  product: { name: 'Fleece longsleeve', brand: 'Cosy', description: 'Zachte fleece, 3 kleuren.' },
  price: '€24,95',
  offer: null,
  language: 'nl',
  recentHooks: [],
  photoCount: 2,
  ...extra,
});

describe('PostPlannerV1', () => {
  const planner = new PostPlannerV1();

  it('carries the content rules (adults only, nothing suggestive)', () => {
    expect(planner.request(input(choice('meme', 2))).system).toContain(CONTENT_RULES_TEXT);
  });

  it('puts the code\'s choice, the template brief and the recent hooks in the request', () => {
    const c = choice('whatsapp', 3);
    const request = planner.request(input(c, { recentHooks: ['Omg jongens in deze longsleeve'] }));
    expect(request.system).toContain('TEMPLATE: test');
    expect(request.system).toContain('precies 3');
    expect(request.prompt).toContain('Template: whatsapp (variant B)');
    expect(request.prompt).toContain('Aantal slides: 3');
    expect(request.prompt).toContain('"Omg jongens in deze longsleeve"');
    expect(request.prompt).toMatch(/Aanbieding: {2}\(leeg/);
  });

  it("tells who may wear or use a women's product, and turns a chosen man into a gift giver", () => {
    const request = planner.request(input({ ...choice('probleem_oplossing', 3), productShot: 'man', audience: 'women' }));
    expect(request.prompt).toContain('Doelgroep: dit product is voor vrouwen');
    expect(request.prompt).toContain('Productbeeld: man die het product aan zijn vriendin geeft');
    expect(planner.request(input(choice('meme', 2))).prompt).not.toContain('Doelgroep:');
  });

  it('names the format and its caption strip: 9:16 by default, 3:4 for Daily Drops', () => {
    expect(planner.request(input(choice('meme', 2))).system).toContain('Beeldformaat is 9:16 voor alle slides. Laat ruimte voor tekst: houd gezichten en het product uit de onderste 20%.');
    expect(planner.request(input(choice('meme', 2), { aspectRatio: '3:4' })).system).toContain('Beeldformaat is 3:4 voor alle slides. Laat ruimte voor tekst: houd gezichten en het product uit de onderste 10%.');
  });

  it('gives the hook angle: its brief in the system prompt, its name in the settings', () => {
    const request = planner.request(input({ ...choice('whatsapp', 2), angle: 'kleingeld' }));
    expect(request.system).toContain('INVALSHOEK');
    expect(request.system).toContain(ANGLE_BRIEFS.kleingeld);
    expect(request.prompt).toContain('Invalshoek: kleingeld');
    const without = planner.request(input(choice('probleem_oplossing', 2)));
    expect(without.system).not.toContain('INVALSHOEK');
    expect(without.prompt).not.toContain('Invalshoek:');
  });

  it('never lets an angle ask for amounts, scarcity or real people', () => {
    for (const brief of Object.values(ANGLE_BRIEFS)) {
      expect(namesPrice(brief)).toBe(false);
      expect(brief).not.toMatch(/op = op|zolang de voorraad|alleen vandaag/i);
    }
    expect(ANGLE_BRIEFS.prijsreactie).toContain('nooit een bekend gezicht');
  });

  it('writes English for what_do_you_mean', () => {
    expect(planner.request(input(choice('what_do_you_mean', 2))).system).toContain('in het Engels');
  });

  it('parses the fake answer and drops the hidden hook ideas', () => {
    const c = choice('probleem_oplossing', 3);
    const plan = planner.parse(fakePostPlanAnswer(planner.request(input(c))), input(c));
    expect(plan.slides).toHaveLength(3);
    expect('hook_ideeen' in plan).toBe(false);
  });

  it('throws on an answer that breaks the template, so the caller generates once more', () => {
    const c = choice('verhaal', 3);
    const wrong = samplePostPlan(choice('verhaal', 2), { name: 'Longsleeve' });
    expect(() => planner.parse(wrong, input(c))).toThrow(/doesn't fit the template/);
    expect(() => planner.parse({ slides: [] }, input(c))).toThrow(/incomplete/);
  });

  it('reviews deals without an offer, too many emojis and repeated hooks', () => {
    const c = choice('verhaal', 2);
    const plan = samplePostPlan(c, { name: 'Longsleeve' });
    plan.slides[1]!.tekst = ['Nu met 20% korting 😍😍😍😍'];
    plan.hook = 'Omg jongens in deze longsleeve';
    const notes = planner.review(plan, input(c, { recentHooks: ['Omg jongens in deze trui'] }));
    expect(notes.join(' ')).toMatch(/no offer/);
    expect(notes.join(' ')).toMatch(/4 emojis/);
    expect(notes.join(' ')).toMatch(/too close to a recent hook/);
  });

  it('reviews queue signs that only name the queue, and filler hashtags', () => {
    const c = choice('slechte_goede_rij', 2);
    const plan = samplePostPlan(c, { name: 'Creatine' });
    expect(planner.review(plan, input(c))).toEqual([]);
    plan.slides[0]!.tekst = ['Lange rij', 'Korte rij'];
    expect(planner.review(plan, input(c)).join(' ')).toMatch(/only names the queue/);
    plan.slides[0]!.tekst = ['Ik die mijn creatine in de winkel haal', 'Ik die hem nu hier haal'];
    plan.caption = 'Creatine monohydraat in poedervorm 💪 #creatine #fyp #fitness';
    const notes = planner.review(plan, input(c));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/"#fyp" says nothing about the product/);
    expect(planner.review({ ...plan, caption: 'Creatine in poedervorm #creatine #krachttraining #fitness' }, input(c))).toEqual([]);
    expect(checkPostPlan(plan, c)).toEqual([]);
  });
});

describe('similarHook', () => {
  it('matches the same opening and mostly the same words', () => {
    expect(similarHook('Omg jongens in deze longsleeve', 'Omg jongens in deze trui')).toBe(true);
    expect(similarHook('Mijn reactie als het in de aanbieding is', 'Je zoekt een cadeautje voor je moeder')).toBe(false);
  });
});

describe('PostSlideLayer (image prompts)', async () => {
  const { loadSeedModels } = await import('@ellie/mod-models/server');
  const { loadSeedPresets } = await import('@ellie/mod-prompt-library/server');
  const { findTemplate } = await import('@ellie/mod-templates/contracts');
  const { PromptEngine } = await import('../domain/prompt-engine');
  const presets = loadSeedPresets();
  const models = loadSeedModels();
  const OPENAI = models.find((m) => m.key === 'openai-gpt-image-2')!;
  const template = findTemplate('post-slide')!;
  const engine = new PromptEngine();
  const product = { name: 'Fleece longsleeve', brand: 'Cosy', description: 'Zachte fleece.', priceCents: 2495, referenceImageIds: ['p1', 'p2'] };

  const build = (c: PostChoice, index: number, extra: Partial<NonNullable<import('../contracts').PromptInput['post']>> = {}, aspectRatio = '9:16') =>
    engine.build(
      {
        template,
        model: OPENAI as never,
        product,
        aspectRatio,
        quality: 'medium',
        text: { mode: 'none' },
        post: { plan: samplePostPlan(c, product), choice: c, index, language: 'nl', seed: 'post-1', slideOneRef: 'post-slide-1', ...extra },
      },
      presets,
    );

  it('matches the snapshot for every template and slide', () => {
    for (const id of POST_TEMPLATE_IDS) {
      for (const count of [2, 3] as const) {
        const c = choice(id, count);
        for (let i = 0; i < count; i++) {
          const spec = build(c, i);
          expect({ positive: spec.positive, references: spec.references, postOverlay: spec.postOverlay, rendered: spec.rendered }).toMatchSnapshot(`${id}/${count}/slide ${i + 1}`);
        }
      }
    }
  });

  it('a 3:4 slide (Daily Drops) says so and keeps only the bottom tenth free', () => {
    const tall = build(choice('meme', 2), 1).positive;
    const daily = build(choice('meme', 2), 1, {}, '3:4').positive;
    expect(tall).toContain('photo carousel (9:16)');
    expect(tall).toContain('out of the bottom fifth of the frame');
    expect(daily).toContain('photo carousel (3:4)');
    expect(daily).toContain('out of the bottom tenth of the frame');
    expect(daily).not.toContain('bottom fifth');
  });

  it('composes every free-text slide around a chosen text spot, which the editor gets too', () => {
    for (const id of POST_TEMPLATE_IDS) {
      for (const count of [2, 3] as const) {
        const c = choice(id, count);
        for (let i = 0; i < count; i++) {
          const spec = build(c, i);
          const overlay = spec.postOverlay;
          if (!overlay || overlay.layout === 'chat' || overlay.layout === 'two-boards' || (overlay.layout === 'collage-labels' && overlay.texts.length >= 3)) {
            expect(overlay?.spot).toBeUndefined();
            continue;
          }
          expect(overlay.spot, `${id}/${count}/${i + 1}`).toBeDefined();
          expect(spec.positive).toContain('Composition:');
          expect(spec.positive).toContain('where text is added later');
        }
      }
    }
  });

  it('fixed spots: reaction capitals under the chin, benefits beside the product, a top line at the top', () => {
    const spotOf = (id: PostTemplateId, count: 2 | 3, layout: string) => {
      const c = choice(id, count);
      for (let i = 0; i < count; i++) {
        const o = build(c, i).postOverlay;
        if (o?.layout === layout) return o.spot;
      }
      return 'missing';
    };
    expect(spotOf('what_do_you_mean', 2, 'yellow-caps')).toBe('under-chin');
    for (const id of POST_TEMPLATE_IDS) {
      for (const count of [2, 3] as const) {
        const ad = spotOf(id, count, 'ad-benefits');
        if (ad !== 'missing') expect(ad).toBe('left');
        const top = spotOf(id, count, 'top-outline');
        if (top !== 'missing') expect(top).toBe('top');
      }
    }
  });

  it('the spot is stable per post and varies between posts', () => {
    const c = choice('verhaal', 3);
    const spots = (seed: string) => [0, 1, 2].map((i) => build(c, i, { seed }).postOverlay?.spot);
    expect(spots('post-1')).toEqual(spots('post-1'));
    const many = new Set(Array.from({ length: 20 }, (_, n) => spots(`post-${n}`).join(',')));
    expect(many.size).toBeGreaterThan(1);
  });

  it('asks for a product big enough to see: about half the width alone, a fifth when held', () => {
    const alone = build({ ...choice('meme', 2), productShot: 'display' }, 1).positive;
    expect(alone).toContain('fills about half of the frame width');
    const held = build(choice('persoon_vraag', 2), 1).positive;
    expect(held).toContain('at least a fifth of the frame width');
  });

  it('sends product photos only to slides that show the product', () => {
    const c = choice('meme', 2);
    expect(build(c, 0).references.filter((r) => r.role === 'PRODUCT_REFERENCE')).toHaveLength(0);
    expect(build(c, 1).references.filter((r) => r.role === 'PRODUCT_REFERENCE').length).toBeGreaterThan(0);
  });

  it('makes slide 2 of probleem_oplossing an edit of slide 1 (first reference)', () => {
    const spec = build(choice('probleem_oplossing', 2), 1);
    expect(spec.references[0]).toEqual({ role: 'EDIT_SOURCE', imageId: 'post-slide-1' });
  });

  it('draws chat slides in code; the corner label never shows a price or discount', () => {
    const chat = build(choice('whatsapp', 3), 1);
    expect(chat.rendered).toBe('chat');
    expect(chat.postOverlay?.chat?.messages.length).toBeGreaterThanOrEqual(4);
    const percent = build(choice('whatsapp', 3), 2, { offer: { price: { kind: 'percent', percent: 20 } } });
    expect(percent.postOverlay?.offer).toBeUndefined();
    const bundle = build(choice('whatsapp', 3), 2, { offer: { price: { kind: 'percent', percent: 20 }, bundle: { buy: 1, free: 1 }, freeShipping: true } });
    expect(bundle.postOverlay?.offer).toEqual({ bundle: expect.any(String), shipping: expect.any(String) });
  });

  it('has the image model make a chat attachment as a photo of the product alone, Ellie draws the chat around it', () => {
    const c = choice('whatsapp', 2);
    const plan = samplePostPlan(c, product);
    plan.slides[0]!.tekst = ['A: Kijk wat ik net binnen heb 😍', 'A: [bijlage] de jas op mijn bed', 'B: Waar heb je die vandaan?'];
    const spec = build(c, 0, { plan });
    expect(spec.rendered).toBeUndefined();
    expect(spec.positive).toContain('on its own');
    expect(spec.positive).toContain('No people, no hands');
    expect(spec.negative).toContain('people');
    expect(spec.references.some((r) => r.role === 'PRODUCT_REFERENCE')).toBe(true);
    expect(spec.postOverlay?.chat?.messages[1]).toMatchObject({ attachment: true });
  });

  it('keeps every slide of persoon_vraag a phone photo (no cartoon on the last slide)', () => {
    const spec = build(choice('persoon_vraag', 3), 2);
    expect(spec.positive).toContain('A real phone photo');
    expect(spec.positive).not.toContain('cartoon illustration');
  });

  it('makes real photos look like creators\' posts: no studio or stock look, ordinary people', () => {
    const spec = build(choice('persoon_vraag', 3), 0);
    expect(spec.positive).toContain('not a stock photo');
    expect(spec.positive).toContain('ordinary people');
    expect(spec.negative).toContain('stock photo');
    // An ad keeps its own polished look.
    const ad = build(choice('meme', 2), 1).positive;
    expect(ad).not.toContain('A real phone photo');
  });

  it('names how the photo was taken, fitting the text spot', () => {
    const c: PostChoice = { ...choice('persoon_vraag', 3), productShot: 'woman' };
    for (let n = 0; n < 40; n++) {
      const seed = `post-${n}`;
      for (let i = 0; i < 3; i++) {
        const post = { plan: samplePostPlan(c, product), choice: c, index: i, language: 'nl' as const, seed };
        const capture = postCapture(post, postTextSpot(post));
        const positive = build(c, i, { seed }).positive;
        if (capture) expect(positive).toContain(CAPTURE_LINE[capture]);
        if (postTextSpot(post) === 'under-chin' && capture) expect(capture).toBe('selfie');
      }
    }
  });

  it('gives every post its own ordinary person, the same on each of its slides', () => {
    const c: PostChoice = { ...choice('verhaal', 3), productShot: 'woman' };
    const personOf = (seed: string, i: number) => /The main person is ([^.]+)\./.exec(build(c, i, { seed }).positive)?.[1] ?? null;
    // The post's shot is a woman: she is named as one.
    expect(personOf('a', 1)).toMatch(/^a woman in her /);
    const people = new Set(Array.from({ length: 30 }, (_, n) => personOf(`p${n}`, 1)));
    expect(people.size).toBeGreaterThan(20);
    // Every slide of one post: the same person, gender included (slides 2–3 copy slide 1's face).
    expect(personOf('a', 0)).toBe(personOf('a', 1));
    const traits = (text: string | null) => /in (?:her|his|their) (\w+ \w+) with ([^,]+), (\S+)/.exec(text ?? '')?.slice(1).join('|');
    const slides = [0, 1, 2].map((i) => personOf('a', i)).filter(Boolean);
    expect(slides.length).toBeGreaterThan(1);
    expect(new Set(slides.map(traits)).size).toBe(1);
  });

  it('names no gender where the slide has no product shot', () => {
    const c: PostChoice = { ...choice('persoon_vraag', 3), productShot: 'display' };
    for (let i = 0; i < 3; i++) expect(build(c, i, { seed: 'x' }).positive).not.toMatch(/The main person is a (woman|man) /);
  });

  it('describes the wearer, not the giver, in a gift shot, and leaves a saved avatar alone', () => {
    const gift: PostChoice = { ...choice('verhaal', 3), productShot: 'man', audience: 'women' };
    expect(build(gift, 1).positive).toMatch(/The main person is a woman in her /);
  });

  it('adds the season\'s look only when the job has one', () => {
    const c = choice('persoon_vraag', 3);
    expect(build(c, 0, { season: 'christmas' }).positive).toContain('Christmas season');
    expect(build(c, 0).positive).not.toContain('Christmas');
  });

  it('never shows underwear or swimwear worn', () => {
    const c: PostChoice = { ...choice('persoon_vraag', 3), productShot: 'display', intimate: true };
    const spec = build(c, 2);
    expect(spec.positive).toContain('Nobody wears the product');
    expect(spec.negative).toContain('underwear model');
  });

  it('draws the bad queue angry and sold out in red, the good one handing over the product in green and gold', () => {
    const spec = build(choice('slechte_goede_rij', 2), 0);
    expect(spec.positive).toContain('red accents');
    expect(spec.positive).toContain('sold out');
    expect(spec.positive).toContain('green and gold accents');
    expect(spec.positive).toContain('happily hands the product');
    expect(spec.references.some((r) => r.role === 'PRODUCT_REFERENCE')).toBe(true);
  });

  it("shows a women's product only on a woman (a man may give it as a gift)", () => {
    const c = { ...choice('verhaal', 2), productShot: 'man' as const, audience: 'women' as const };
    const spec = build(c, 1);
    expect(spec.positive).toContain('This is a product for women');
    expect(spec.positive).toContain('A man hands the product to his girlfriend as a gift');
    expect(build(choice('meme', 2), 1).positive).not.toContain('product for women');
  });
});

describe('postCapture (how a photo slide was taken)', () => {
  it('is stable per post and slide, and varies between posts', () => {
    const c: PostChoice = { ...choice('verhaal', 3), productShot: 'woman' };
    const product = { name: 'Fleece longsleeve', brand: 'Cosy', description: null, priceCents: null, referenceImageIds: [] };
    const plan = samplePostPlan(c, product);
    const at = (seed: string, index: number) => {
      const post = { plan, choice: c, index, language: 'nl' as const, seed };
      return postCapture(post, postTextSpot(post));
    };
    expect(at('a', 1)).toBe(at('a', 1));
    const seen = new Set(Array.from({ length: 40 }, (_, n) => at(`p${n}`, 1)));
    expect(seen.size).toBeGreaterThan(1);
  });

  it('leaves slides alone that keep their own look: edits of slide 1, memes, ads, cartoons', () => {
    const product = { name: 'Lamp', brand: '', description: null, priceCents: null, referenceImageIds: [] };
    for (const id of POST_TEMPLATE_IDS) {
      for (const count of [2, 3] as const) {
        const c = choice(id, count);
        const plan = samplePostPlan(c, product);
        postSlideShapes(id, count).forEach((shape, index) => {
          const post = { plan, choice: c, index, language: 'nl' as const, seed: 's' };
          const capture = postCapture(post, postTextSpot(post));
          const ownLook = (index > 0 && shape.chain === 'edit') || ['meme', 'ad', 'cartoon', 'chat'].includes(shape.image);
          if (ownLook) expect(capture, `${id}/${count}/${index}`).toBeNull();
        });
      }
    }
  });

  it('uses product-only shots when nobody is with the product', () => {
    const c: PostChoice = { ...choice('persoon_vraag', 3), productShot: 'display' };
    const product = { name: 'Lamp', brand: '', description: null, priceCents: null, referenceImageIds: [] };
    for (let n = 0; n < 30; n++) {
      const post = { plan: samplePostPlan(c, product), choice: c, index: 2, language: 'nl' as const, seed: `d${n}` };
      const capture = postCapture(post, postTextSpot(post));
      if (capture) expect(['in-hand', 'table', 'flat-lay']).toContain(capture);
    }
  });
});

describe('underwear, swimwear and the season', () => {
  it('recognises underwear and swimwear by whole words only', () => {
    for (const name of ['Strapless BH zwart', 'Bikini set 2-delig', 'Heren boxershorts 3 stuks', 'Naadloze lingerie', 'Badpak met open rug', 'Soutien-gorge sans armature'])
      expect(isIntimateWear({ name }), name).toBe(true);
    for (const name of ['Ontharingsset voor de bikinilijn', 'Anti-slip badmat', 'LED-lichtsnoer', 'Brabantse kaas', 'Fleece longsleeve'])
      expect(isIntimateWear({ name }), name).toBe(false);
    expect(isIntimateWear({ name: 'Set', description: 'Kanten bh en slipje' })).toBe(true);
  });

  it('always shows underwear and swimwear on their own, keeping the other choices', () => {
    const rngA = rngFrom(9);
    const rngB = rngFrom(9);
    for (let i = 0; i < 200; i++) {
      const plain = choosePost({ active: ALL, audience: 'women', rng: rngA });
      const intimate = choosePost({ active: ALL, audience: 'women', intimate: true, rng: rngB });
      expect(intimate.productShot).toBe('display');
      expect(intimate.intimate).toBe(true);
      expect({ ...intimate, productShot: plain.productShot, intimate: undefined }).toEqual({ ...plain, intimate: undefined });
    }
    expect(choosePost({ active: ALL, intimate: true, requested: { productShot: 'woman' }, rng: rngFrom(1) }).productShot).toBe('display');
  });

  it('is Christmas from 1 to 26 December only', () => {
    expect(seasonFor(new Date('2026-12-01T00:00:00Z'))).toBe('christmas');
    expect(seasonFor(new Date('2026-12-26T23:00:00Z'))).toBe('christmas');
    expect(seasonFor(new Date('2026-12-27T00:00:00Z'))).toBeNull();
    expect(seasonFor(new Date('2026-11-30T12:00:00Z'))).toBeNull();
  });
});
