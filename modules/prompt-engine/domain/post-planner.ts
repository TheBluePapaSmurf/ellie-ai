import { z } from 'zod';
import { CONTENT_RULES_TEXT } from './content-rules';
import { ValidationError } from '@ellie/core';
import {
  CART_CLICK,
  CHAT_MESSAGES,
  LAYOUT_TEXTS,
  POST_LIMITS,
  PostPlan,
  checkPostPlan,
  namesCart,
  postLanguage,
  postSlideShapes,
  type CarouselLanguage,
  type PlannerRequest,
  type PostChoice,
  type PostPlanInput,
  type PostPlanner,
  type PostSlideShape,
  type ProductAudience,
  type ProductShot,
} from '../contracts';
import { postSafeZone } from '@ellie/mod-prompt-library/contracts';
import { reviewPostPlan } from './copy-check';
import { feedbackBlock } from './copy-principles';
import { angleBlock } from './post-angles';

const LANGUAGE_NL: Record<CarouselLanguage, string> = { nl: 'Nederlands', en: 'Engels', de: 'Duits', fr: 'Frans' };
const SHOT_NL: Record<ProductShot, string> = { woman: 'vrouw met product', man: 'man met product', display: 'display (het product alleen, mooi neergezet)' };
const AUDIENCE_NL: Record<Exclude<ProductAudience, 'all'>, { for: string; user: string; other: string; gift: string }> = {
  women: { for: 'vrouwen', user: 'een vrouw', other: 'een man', gift: 'een man die het aan zijn vriendin of vrouw cadeau geeft' },
  men: { for: 'mannen', user: 'een man', other: 'een vrouw', gift: 'een vrouw die het aan haar vriend of man cadeau geeft' },
};

/** The audience rule for the planner: who may wear or use the product on every slide. */
export function audienceRule(audience: ProductAudience | null | undefined): string | null {
  if (!audience || audience === 'all') return null;
  const a = AUDIENCE_NL[audience];
  return `Doelgroep: dit product is voor ${a.for}. Op ELKE slide (ook het probleem en de hook) draagt of gebruikt alleen ${a.user} dit product of iets vergelijkbaars. ${capitalise(a.other)} mag alleen in beeld als iemand anders (vriend, partner, collega) of als ${a.gift}; nooit draagt of gebruikt ${a.other} het zelf.`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The model first writes five hook ideas (hidden, dropped when parsing): JSON is written in schema
 * order, so it picks the best one only after thinking of several.
 */
const PlanOutput = z.object({
  hook_ideeen: z.array(z.string()).describe('Vijf verschillende hooks; kies daarna de leukste als "hook".'),
  ...PostPlan.shape,
});
const RESPONSE_SCHEMA = z.toJSONSchema(PlanOutput, { target: 'draft-7', unrepresentable: 'any' }) as Record<string, unknown>;

/**
 * Writes one post of a post template (2 or 3 slides) from the general brief plus the template's
 * own brief (prompt library `post-templates/<id>`). The code has already chosen the template,
 * the slide count and the product shot; the model writes the texts and image descriptions.
 * Ellie's editor sets every text afterwards: the images are text-free.
 */
export class PostPlannerV1 implements PostPlanner {
  readonly version = 'post-planner-1.11.0';

  request(input: PostPlanInput, feedback?: readonly string[]): PlannerRequest {
    const { choice } = input;
    const language = postLanguage(choice.templateId, input.language);
    const system = [
      'Je maakt een TikTok Shop-carousel voor één product.',
      [
        'OPBOUW',
        '- Slide 1 is de hook. Die wekt nieuwsgierigheid, zodat mensen verder swipen.',
        '- Daarna komt het product duidelijk en mooi in beeld, uiterlijk op de laatste slide.',
        '- De slides vormen samen één verhaallijn. Elke slide reageert op de vorige.',
        '- De laatste slide eindigt met een oproep in het veld "oproep" (maximaal 6 woorden) die mensen naar het winkelmandje stuurt, zoals "Klik op het winkelmandje 🛒" of "Tik snel op het winkelmandje". Het winkelmandje is de belangrijkste klik: noem het altijd, nooit "shop hier" of "scoor jouw ...". Ellie zet het als gewone tekst op de slide en zet er zelf 👇👇 achter, dus schrijf geen pijlen.',
      ].join('\n'),
      [
        'TEKST',
        `- Schrijf alle tekst op de slides in het ${LANGUAGE_NL[language]}, los en grappig, zoals vrienden met elkaar praten.`,
        `- Houd het kort: maximaal ${POST_LIMITS.wordsPerText} woorden per tekstvlak en maximaal ${POST_LIMITS.textsPerSlide} tekstvlakken per slide. Chats en advertentiebeelden volgen hun eigen template.`,
        `- Gebruik 0 tot ${POST_LIMITS.emojisPerSlide} emoji's per slide.`,
        '- De tekst is het belangrijkste onderdeel. Bedenk eerst 5 verschillende hooks in "hook_ideeen" en kies de leukste als "hook".',
        '- Een hook draait om een mens: een situatie, een gevoel of een reactie. Beschrijf op slide 1 nooit het product zelf.',
        '- Schrijf zoals iemand het typt: korte zinnen, hoofdletters of uitgerekte woorden voor nadruk ("NEEE", "DIE prijs") en emoji\'s alleen als emotie (😭 🥹 😳 👇).',
        '- Voorbeelden in het template laten alleen de stijl zien. Neem ze niet letterlijk over.',
        '- Gebruik geen hook, openingszin of grap die lijkt op de recent gebruikte hooks.',
        '- Zet geen tekst in "beeldprompt": Ellie zet alle tekst, chatschermen, borden en pijlen zelf over het beeld.',
      ].join('\n'),
      [
        'BEELD',
        '- Foto\'s lijken met een telefoon gemaakt: warm licht, een echt huis of een echte straat, geen studio. Alleen waar het template dat zegt, maak je een cartoon, meme of advertentiebeeld.',
        '- Het product ziet er precies zo uit als op de productfoto\'s: zelfde vorm, kleur en logo.',
        '- Maak het productbeeld volgens de instelling, tenzij het template iets anders voorschrijft.',
        '- Staat er een doelgroep bij de instellingen, dan draagt of gebruikt alleen iemand uit die doelgroep het product, op elke slide. Een vrouw draagt geen mannenproduct en een man geen vrouwenproduct (hakken, make-up, jurken); de ander mag het wel cadeau geven.',
        formatLine(input.aspectRatio),
        '- Schrijf elke "beeldprompt" in het Engels: wat de camera ziet (plek, persoon, actie, licht, sfeer), in één tot drie zinnen, zonder tekst, borden met woorden of logo\'s van andere merken.',
        '- Zet "toont_product" op true als het product op dat beeld te zien is.',
      ].join('\n'),
      [
        'PRIJS',
        '- Noem NOOIT een prijs, bedrag, oude prijs of kortingspercentage: niet op de slides, niet in een chat, niet in de caption. Prijzen in TikTok Shop veranderen steeds en een verkeerde prijs geldt als valse prijsopgave.',
        '- Maak mensen in plaats daarvan nieuwsgierig met een plagende zin, zoals "en dat voor bijna niks", "nu voordelig via TikTok Shop", "in TikTok Shop is hij veel voordeliger", "zo goedkoop was hij nog nooit" of "dit moet wel een prijsfout zijn". Wissel deze zinnen af en bedenk ook eigen varianten.',
      ].join('\n'),
      [
        'FEITEN',
        '- Gebruik alleen eigenschappen uit de productgegevens.',
        '- Noem een korting, actie of "alleen vandaag" alleen als dat letterlijk in Aanbieding staat.',
        '- Verzin geen reviews, resultaten of vergelijkingen met bestaande merken.',
        '- Beloof bij supplementen en cosmetica geen effect op gezondheid, lichaam of prestaties, ook niet in een chat of grap.',
        '- Beloof nooit hoe iets voelt: geen "nul pijn", "geen blaren meer", "pijnvrij", "ultiem comfort" of "de hele dag zonder klachten". Beschrijf wat het product heeft (blokhak, zachte voering, bandje) en hoe het eruitziet.',
      ].join('\n'),
      [
        'CAPTION',
        '- De caption is één korte zin die zegt wat dit product is en één concreet ding uit de productgegevens noemt (wat het is, waarvoor het is of wat erbij zit). Wie alleen de caption leest, weet om welk soort product het gaat. Geen vage zinnen die bij elk product passen, zoals "een klein extraatje voor je routine".',
        '- Sluit af met precies 3 hashtags die bij DIT product horen: eerst het soort product (#creatine, #airfryer, #toner), dan het gebruik of de niche (#krachttraining, #koreaanseskincare), dan één brede categorie (#fitness, #skincare).',
        '- Geen #tiktokshop, #tiktok, #fyp, #voorjou of #viral: die zeggen niets over het product. Geen merknamen, geen winkelnamen en geen lange samenstellingen.',
      ].join('\n'),
      [
        'UITVOER',
        'Geef alleen JSON terug volgens het schema: "template", "hook", "slides" (elk met "nummer", "rol", "tekst", optioneel "iconen" en "oproep", "beeldprompt", "toont_product") en "caption" (de caption met daarachter de 3 hashtags; zie CAPTION).',
      ].join('\n'),
      ['TEMPLATE', input.templatePrompt.trim()].join('\n'),
      angleBlock(choice.angle),
      slidesBlock(choice, language),
      CONTENT_RULES_TEXT,
    ]
      .filter(Boolean)
      .join('\n\n');

    const prompt = [productBlock(input), settingsBlock(input), feedbackBlock(feedback)].filter(Boolean).join('\n\n');
    return { system, prompt, responseSchema: RESPONSE_SCHEMA };
  }

  parse(output: unknown, input: PostPlanInput): PostPlan {
    const result = PostPlan.safeParse(repair(output));
    if (!result.success) throw new ValidationError(`The post plan was incomplete (${result.error.issues[0]?.path.join('.') ?? 'unknown'}). Try again.`);
    const errors = checkPostPlan(result.data, input.choice);
    if (errors.length > 0) throw new ValidationError(`The post plan doesn't fit the template: ${errors.slice(0, 3).join('; ')}.`);
    return withCartClick(result.data, input.choice, postLanguage(input.choice.templateId, input.language));
  }

  review(plan: PostPlan, input: PostPlanInput): string[] {
    return reviewPostPlan(plan, { product: input.product, offer: input.offer, price: input.price, recentHooks: input.recentHooks, direction: input.direction });
  }
}

/** The offer in words WITHOUT amounts: the planner may say there is a deal, never what it costs. */
function offerWords(offer: PostPlanInput['offer']): string {
  if (!offer) return '';
  const priced = Boolean(offer.price || offer.wasPrice || offer.deal);
  return [priced ? 'er loopt nu een prijsactie (noem geen bedrag of percentage)' : null, offer.bundle, offer.shipping].filter(Boolean).join(', ');
}

/** The last slide's call to action always names the shopping cart (added or replaced when the model didn't). */
export function withCartClick(plan: PostPlan, choice: PostChoice, language: CarouselLanguage): PostPlan {
  const shapes = postSlideShapes(choice.templateId, choice.slideCount);
  const lastIndex = plan.slides.length - 1;
  const last = plan.slides[lastIndex];
  if (!last || shapes[lastIndex]?.cta === 'none' || (last.oproep && namesCart(last.oproep, language))) return plan;
  return { ...plan, slides: plan.slides.map((slide, i) => (i === lastIndex ? { ...slide, oproep: CART_CLICK[language] } : slide)) };
}

function productBlock(input: PostPlanInput): string {
  const offer = offerWords(input.offer);
  return [
    'PRODUCT',
    `Naam: ${input.product.name}`,
    `Merk: ${input.product.brand || '(geen)'}`,
    `Omschrijving: ${input.product.description?.trim() || '(geen; leid het af uit de naam en de foto\'s)'}`,
    `Aanbieding: ${offer} (leeg als er geen aanbieding is)`,
    `Productfoto's: ${input.photoCount} bijgevoegd`,
  ].join('\n');
}

function settingsBlock(input: PostPlanInput): string {
  const { choice } = input;
  return [
    'INSTELLINGEN VOOR DEZE POST',
    `Template: ${choice.templateId}${choice.variant ? ` (variant ${choice.variant})` : ''}`,
    `Aantal slides: ${choice.slideCount} (2 of 3, nooit 1 en nooit meer dan 3)`,
    `Productbeeld: ${shotNl(choice)}`,
    choice.angle ? `Invalshoek: ${choice.angle}` : null,
    audienceRule(choice.audience),
    choice.intimate ? 'Ondergoed of badkleding: op GEEN enkele slide draagt iemand dit product. Laat het product alleen zien (opgevouwen, plat neergelegd of op een hanger); mensen mogen wel in beeld, maar zonder het product aan.' : null,
    `Recent gebruikte hooks: ${input.recentHooks.length ? input.recentHooks.map((h) => `"${h}"`).join('; ') : '(nog geen)'}`,
    input.avatar ? `De persoon op de slides moet zijn: ${input.avatar}` : null,
    input.direction?.trim() ? `Extra richting van de verkoper: ${input.direction.trim()}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/** The slides' format and the strip TikTok covers with its caption (3:4 leaves far more room than 9:16). */
function formatLine(aspectRatio: string | undefined): string {
  const ratio = aspectRatio === '3:4' ? '3:4' : '9:16';
  const bottom = Math.round(postSafeZone(ratio).bottom * 100);
  return `- Beeldformaat is ${ratio} voor alle slides. Laat ruimte voor tekst: houd gezichten en het product uit de onderste ${bottom}%.`;
}

/** The product shot in words; a shot of the other gender (chosen by the user) becomes a gift. */
function shotNl(choice: PostChoice): string {
  const audience = choice.audience;
  if (audience === 'women' && choice.productShot === 'man') return `man die het product aan zijn vriendin geeft (zij draagt of gebruikt het)`;
  if (audience === 'men' && choice.productShot === 'woman') return `vrouw die het product aan haar vriend geeft (hij draagt of gebruikt het)`;
  return SHOT_NL[choice.productShot];
}

/** What each slide must contain, generated from the template's shape so the model and the checks agree. */
function slidesBlock(choice: PostChoice, language: CarouselLanguage): string {
  const shapes = postSlideShapes(choice.templateId, choice.slideCount);
  const lines = shapes.map((shape, i) => `- Slide ${i + 1}: rol "${shape.role}"; ${textRule(shape, choice)}; ${productRule(shape)}; ${ctaRule(shape)}.`);
  return [
    `SLIDES VAN DEZE POST (precies ${choice.slideCount}, "nummer" 1 tot ${choice.slideCount})`,
    ...lines,
    language === 'en' ? 'All on-slide text is English.' : null,
  ]
    .filter(Boolean)
    .join('\n');
}

function textRule(shape: PostSlideShape, choice: PostChoice): string {
  if (shape.layout === 'chat') {
    const limits = CHAT_MESSAGES[choice.variant ?? 'A'];
    return `"tekst" is de chat: ${limits.min} tot ${limits.max} berichten, elk als apart item dat begint met "A: " of "B: " (een foto als bijlage schrijf je als "A: [bijlage] korte omschrijving"; een bijlage is altijd een gewone foto van alleen het product, zonder mensen en zonder tekst, dus laat de chat daarover gaan, bijvoorbeeld iemand die laat zien wat ze net binnen heeft; hooguit één bijlage per chat, Ellie laat die foto maken en zet hem in de chat), maximaal ${POST_LIMITS.textChars} tekens per bericht; "beeldprompt" beschrijft alleen de sfeer, Ellie tekent het chatscherm`;
  }
  const limits = LAYOUT_TEXTS[shape.layout as Exclude<typeof shape.layout, 'chat'>];
  const count = limits.min === limits.max ? `precies ${limits.min}` : `${limits.min} tot ${limits.max}`;
  switch (shape.layout) {
    case 'two-boards':
      return `"tekst" = precies 2 items: [bord links, bord rechts], elk een ik-zin over dit soort product van maximaal ${POST_LIMITS.boardWords} woorden`;
    case 'ad-benefits':
      return `"tekst" = ${count} korte voordelen, met in "iconen" per voordeel een passend icoon`;
    case 'yellow-caps':
      return '"tekst" = precies 1 zin (Ellie zet hem in grote gele hoofdletters)';
    case 'top-outline':
      return `"tekst" = ${count} items: een overdreven reactie, eventueel met een kleine grappige tweede zin`;
    case 'collage-labels':
      return `"tekst" = 1 korte tekst bij één foto, of 3 labels van maximaal ${POST_LIMITS.collageLabelWords} woorden bij een collage van 3 foto's (geheel, varianten, detail)`;
    case 'corner-label':
      return `"tekst" = ${count} item; Ellie zet een eventuele aanbieding zelf in een label in de hoek`;
    default:
      return limits.max >= 2
        ? `"tekst" = ${count} tekstvlakken: de eerste is de tekst, een eventuele tweede is een korte toevoeging die Ellie kleiner eronder zet`
        : `"tekst" = ${count} tekstvlakken`;
  }
}

function productRule(shape: PostSlideShape): string {
  if (shape.product === 'yes') return 'het product is te zien ("toont_product": true)';
  if (shape.product === 'no') return 'het product is nog niet te zien ("toont_product": false)';
  return '"toont_product" naar keuze';
}

function ctaRule(shape: PostSlideShape): string {
  if (shape.cta === 'required') return 'met "oproep"';
  if (shape.cta === 'optional') return '"oproep" mag';
  return 'geen "oproep"';
}

/** Shortens over-long strings at a word, numbers the slides in order and drops the hidden hook ideas. */
function repair(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { hook_ideeen: _ideas, ...plan } = value as Record<string, unknown>;
  const cut = (text: unknown, max: number) => {
    if (typeof text !== 'string') return text;
    const t = text.trim();
    if (t.length <= max) return t;
    const slice = t.slice(0, max);
    const space = slice.lastIndexOf(' ');
    return (space > max * 0.6 ? slice.slice(0, space) : slice).replace(/[\s,;:–-]+$/, '');
  };
  const slides = Array.isArray(plan.slides)
    ? plan.slides.map((slide, i) => {
        if (!slide || typeof slide !== 'object') return slide;
        const s = slide as Record<string, unknown>;
        const oproep = typeof s.oproep === 'string' && s.oproep.trim() === '' ? undefined : cut(s.oproep, 40);
        return {
          ...s,
          nummer: i + 1,
          tekst: Array.isArray(s.tekst) ? s.tekst.filter((t) => typeof t === 'string' && t.trim()).map((t) => cut(t, POST_LIMITS.textChars)) : s.tekst,
          ...(oproep === undefined ? { oproep: undefined } : { oproep }),
          beeldprompt: cut(s.beeldprompt, 700),
        };
      })
    : plan.slides;
  return { ...plan, hook: cut(plan.hook, POST_LIMITS.hookChars), caption: cut(plan.caption, POST_LIMITS.captionChars), slides };
}

/** A valid plan for a choice: fake text models and tests (no network, no cost). */
export function samplePostPlan(choice: PostChoice, product: { name: string }, language: CarouselLanguage = 'nl'): PostPlan {
  const name = product.name.slice(0, 40);
  const en = postLanguage(choice.templateId, language) === 'en';
  const shapes = postSlideShapes(choice.templateId, choice.slideCount);
  const slides = shapes.map((shape, i) => ({
    nummer: i + 1,
    rol: shape.role,
    tekst: sampleTexts(shape, choice, name, en),
    ...(shape.layout === 'ad-benefits' ? { iconen: ['sparkle', 'heart', 'check'].slice(0, 2) as ('sparkle' | 'heart' | 'check')[] } : {}),
    ...(shape.cta === 'required' ? { oproep: en ? CART_CLICK.en : CART_CLICK.nl } : {}),
    beeldprompt: shape.product === 'no' ? 'A cosy living room in warm evening lamp light, a person looking at the camera with a curious expression.' : `${name} shown clearly in a warm, real home, natural phone-photo light.`,
    toont_product: shape.product !== 'no',
  }));
  return {
    template: choice.templateId,
    hook: `${choice.templateId}: ${slides[0]!.tekst[0] ?? name}`.slice(0, POST_LIMITS.hookChars),
    slides,
    caption: `${en ? 'You need this' : 'Deze moet je zien'} 👀 #cadeautip #wonen #musthave`,
  };
}

function sampleTexts(shape: PostSlideShape, choice: PostChoice, name: string, en: boolean): string[] {
  switch (shape.layout) {
    case 'chat':
      return choice.variant === 'B'
        ? ['A: Heb je even?', 'B: Altijd, wat is er?', `A: Ik heb ${name} gevonden`, 'B: Stuur de link 😂']
        : ['A: Ik kan dit niet betalen 😂', `B: Maar ${name} is echt de moeite`];
    case 'two-boards':
      return ['Ik die dit in de winkel haal', 'Ik die het hier haal'];
    case 'ad-benefits':
      return en ? ['Looks great', 'Feels great'] : ['Ziet er top uit', 'Voelt heerlijk'];
    case 'yellow-caps':
      return ['What do you mean you won\'t buy me this'];
    case 'top-outline':
      return en ? ['It\'s so CUTEEEE', '(I even sent the link)'] : ['Hoe leuk is deze 😍'];
    case 'corner-label':
      return [];
    case 'caption-bottom':
      return shape.role === 'hook' ? [en ? 'Okay wait, look at this' : 'Oké wacht, kijk nou'] : [en ? 'Made for every day' : 'Gemaakt voor elke dag'];
    default:
      return [shape.role === 'hook' ? (en ? 'Who else has this?' : 'Wie herkent dit?') : en ? 'This one, right here' : 'Deze dus 👌'];
  }
}

/** Fake text model answer for a post-planner request: reads the choice back from the request. */
export function fakePostPlanAnswer(request: { system?: string; prompt: string }): unknown {
  const templateId = /^Template: (\w+)/m.exec(request.prompt)?.[1] as PostChoice['templateId'] | undefined;
  const slideCount = Number(/^Aantal slides: (\d)/m.exec(request.prompt)?.[1] ?? 2) === 3 ? 3 : 2;
  const name = /^Naam: (.+)$/m.exec(request.prompt)?.[1] ?? 'Your product';
  const id = templateId ?? 'verhaal';
  const choice: PostChoice = { templateId: id, slideCount, productShot: 'display', variant: id === 'whatsapp' ? (slideCount === 2 ? 'A' : 'B') : null };
  return { hook_ideeen: ['een', 'twee', 'drie', 'vier', 'vijf'], ...samplePostPlan(choice, { name }) };
}
