import { namesPrice, type CarouselPlan, type ChatScript, type OfferText, type PostPlan, type ProductSnapshot } from '../contracts';

/**
 * Cheap, deterministic checks on copy a text model wrote. They return review notes (English,
 * addressed to the model) that drive ONE rewrite; they never block a result on their own, because
 * a rule of thumb can be wrong for a specific product.
 */
type CopySource = Pick<ProductSnapshot, 'name' | 'brand' | 'description'>;

const MAX_NOTES = 6;
const MAX_LINE_WORDS = 12;
const MAX_HEADLINE_WORDS = 10;

/** Praise that fits any product. Matched case-insensitively anywhere in a line. */
const EMPTY_PRAISE = [
  'high quality', 'best quality', 'premium quality', 'top quality', 'easy to use', 'game changer', 'game-changer', 'must-have', 'must have',
  'hoge kwaliteit', 'beste kwaliteit', 'topkwaliteit', 'top kwaliteit', 'makkelijk te gebruiken', 'eenvoudig te gebruiken', 'gebruiksvriendelijk', 'gamechanger',
  'hohe qualität', 'beste qualität', 'top qualität', 'einfach zu benutzen', 'einfach zu verwenden', 'benutzerfreundlich',
  'haute qualité', 'meilleure qualité', 'qualité supérieure', 'facile à utiliser',
];

/** A bare label instead of a hook on the first slide ("The problem:"). */
const BARE_PROBLEM_LABEL = /^(the problem|het probleem|das problem|le probl[eè]me)[\s:.!…-]*$/i;
const EMOJI_OR_HASHTAG = /#\p{L}|\p{Extended_Pictographic}/u;

/**
 * Time limits and scarcity (en/nl/de/fr). Ellie never knows when a deal ends or how much stock is
 * left, so copy that claims either is invented, unless the seller's direction says so.
 */
const URGENCY = [
  /\b(only|just) today\b|\btoday only\b|\bwhile (the )?(deal|offer|sale|stocks?|supplies) lasts?\b|\blimited[- ]time\b|\blast chance\b|\b(ends|ending) (soon|today|tonight)\b|\balmost (gone|sold out)\b|\bselling fast\b|\bonly \d+ left\b|\blimited stock\b/i,
  /\b(alleen|slechts|enkel) (vandaag|deze week|dit weekend)\b|\bzolang (de |het )?(deal|actie|aanbieding|voorraad|korting)\w* (loopt|strekt|duurt|geldt)\b|\bop\s*=\s*op\b|\blaatste kans\b|\b(bijna|snel) uitverkocht\b|\bbeperkte (tijd|voorraad|oplage)\b|\bnog maar \d+\b|\bwees er snel bij\b|\bnu of nooit\b/i,
  /\bnur (heute|diese woche)\b|\bsolange (der )?vorrat reicht\b|\bsolange (die )?aktion läuft|\bletzte chance\b|\bfast ausverkauft\b|\bbegrenzte? (zeit|stückzahl)\b|\bnur noch \d+\b/i,
  /\baujourd'hui seulement\b|\bdans la limite des stocks\b|\btant que l'offre dure\b|\bderni[eè]re chance\b|\bpresque [ée]puis[ée]|\bdur[ée]e limit[ée]e|\bstocks? limit[ée]s?/i,
];
/** A seller direction that names a deadline or an event with an end (then urgency is theirs to claim). */
const TIME_BOUND = /black friday|cyber monday|singles'? day|11\.11|deadline|\buntil\b|\bt\/m\b|tot en met|\bbis\b|jusqu|\d{1,2}[./-]\d{1,2}|vandaag|today|heute|aujourd'hui/i;

export function reviewCarouselPlan(plan: CarouselPlan, product: CopySource, direction?: string): string[] {
  const notes: string[] = [];
  const problemCopy = [plan.problem.headline, ...plan.problem.captions];
  const lines = [...plan.problem.captions, ...plan.solution.lines];
  const all = [...problemCopy, plan.solution.headline, ...plan.solution.lines, plan.conversion.title, ...plan.conversion.benefits.map((b) => b.label), plan.conversion.claim, plan.conversion.cta];

  if (BARE_PROBLEM_LABEL.test(plan.problem.headline.trim())) {
    notes.push(`The slide 1 headline "${plan.problem.headline}" is a label, not a hook. Name the specific moment or feeling in the buyer's words and leave a question open that slide 2 answers.`);
  }
  const named = problemCopy.find((text) => mentions(text, product));
  if (named) notes.push(`Slide 1 copy "${named}" names the product or brand. Slide 1 is only about the problem; the product appears from slide 2.`);
  notes.push(...emptyPraise(all));
  notes.push(...tooLong(lines, MAX_LINE_WORDS));
  // Slide 1 shows the situation without the product, so a number there describes the moment
  // ("battery at 3%"), never a product claim: only slides 2 and 3 are checked for invented numbers.
  const productCopy = all.filter((text) => !problemCopy.includes(text));
  notes.push(...inventedNumbers(productCopy, product));
  if (knownNumbers(product.description ?? '').size > 0 && all.every((text) => copyNumbers(text).size === 0)) {
    notes.push('The product information has concrete figures, but the copy uses none. Use one where it makes the solution or a benefit specific.');
  }
  notes.push(...inventedUrgency(all, direction));
  notes.push(...emojis(all));
  return notes.slice(0, MAX_NOTES);
}

export function reviewHeadlines(headlines: readonly string[], product: CopySource, direction?: string): string[] {
  const notes: string[] = [];
  const branded = headlines.find((h) => product.brand.trim().length >= 3 && includesWord(h, product.brand));
  if (branded) notes.push(`"${branded}" uses the brand name. Leave the brand out.`);
  const statement = headlines.find((h) => !h.trim().endsWith('?'));
  if (statement) notes.push(`"${statement}" is not a question. Each headline is one question ending with a question mark.`);
  notes.push(...emptyPraise(headlines));
  notes.push(...tooLong(headlines, MAX_HEADLINE_WORDS));
  notes.push(...inventedNumbers(headlines, product));
  notes.push(...inventedUrgency(headlines, direction));
  notes.push(...emojis(headlines));
  return notes.slice(0, MAX_NOTES);
}

const MAX_CHAT_WORDS = 16;
const EMOJI = /\p{Extended_Pictographic}/gu;

/**
 * A chat between friends may use an emoji now and then (it looks real), but no hashtags, no more
 * than one emoji per message, and only the numbers from the product information or the offer.
 */
export function reviewChatScript(script: ChatScript, product: CopySource, offer: OfferText | null, direction?: string): string[] {
  const notes: string[] = [];
  const messages = [...script.before, ...script.after].map((m) => m.text);
  const all = [...messages, script.card.title, script.card.subtitle];
  const last = script.after.at(-1);
  if (last?.from !== 'me') notes.push('The last message must be from "me", telling the friend to tap the shopping cart below.');
  if (!script.before.some((m) => m.from === 'me')) notes.push('In "before", "me" never answers. Let "me" share the deal before sending the product card.');
  notes.push(...emptyPraise(all));
  notes.push(...tooLong(messages, MAX_CHAT_WORDS));
  const offerWords = offer ? Object.values(offer).join(' ') : '';
  notes.push(...inventedNumbers(all, { ...product, description: `${product.description ?? ''} ${offerWords}` }));
  if (!offer) {
    const priced = all.find((text) => /[€$£]|\beuros?\b/i.test(text));
    if (priced) notes.push(`"${priced}" mentions a price, but there is no price to show. Leave prices out.`);
  }
  notes.push(...inventedUrgency(all, direction));
  const hashtag = all.find((text) => /#\p{L}/u.test(text));
  if (hashtag) notes.push(`"${hashtag}" contains a hashtag. Friends don't text hashtags.`);
  const emojiHeavy = messages.find((text) => (text.match(EMOJI)?.length ?? 0) > 1);
  if (emojiHeavy) notes.push(`"${emojiHeavy}" has more than one emoji. Use one at most per message.`);
  return notes.slice(0, MAX_NOTES);
}

/** Deadlines and scarcity nobody told us about ("Alleen zolang de deal loopt"). */
function inventedUrgency(texts: readonly string[], direction: string | undefined): string[] {
  if (direction && (TIME_BOUND.test(direction) || URGENCY.some((re) => re.test(direction)))) return [];
  return texts
    .filter((text) => URGENCY.some((re) => re.test(text)))
    .map((text) => `"${text}" claims a time limit or scarcity that nobody stated. We don't know when the deal ends or how much stock there is: say why it is worth buying now (the benefit, the value) without a deadline or stock claim.`);
}

function emptyPraise(texts: readonly string[]): string[] {
  return texts
    .filter((text) => EMPTY_PRAISE.some((phrase) => includesWord(text, phrase)))
    .map((text) => `"${text}" is empty praise that fits any product. Replace it with a concrete benefit of this product.`);
}

/**
 * Absolute promises about comfort, pain or the body ("nul pijn", "geen blaren meer", "ultiem
 * comfort"): nobody can guarantee them for every buyer, and they read as false claims.
 */
const COMFORT_PROMISE =
  /\b(nul|geen|zonder|nooit\s+meer|niet\s+meer)\s+(\w+\s+)?(pijn|pijnlijke|blaren|blaar|knellen|knelt|drukplekken|rugpijn|hoofdpijn|klachten)\b|\bpijn(vrij|loos)\b|\b(ultiem|100\s*%|totaal|perfect)\s+(comfort|comfortabel)|\b(no|zero|without)\s+(more\s+)?(pain|blisters)\b|\bpain[-\s]?free\b|\b(kein|keine|ohne)\s+(schmerz|schmerzen|blasen)\b|\bschmerzfrei\b|\b(sans|aucune?|zéro)\s+(douleur|ampoules?)\b/i;

export function promisedComfort(texts: readonly string[]): string[] {
  return texts
    .filter((text) => COMFORT_PROMISE.test(text))
    .map((text) => `"${text}" promises comfort or no pain. Nobody can guarantee that for every buyer: describe what the product has (a block heel, a soft lining) and how it looks, without promising how it feels.`);
}

function tooLong(texts: readonly string[], max: number): string[] {
  return texts
    .filter((text) => text.split(/\s+/).filter(Boolean).length > max)
    .map((text) => `"${text}" is too long to read at a glance. Say it in ${max} words or fewer.`);
}

/** Numbers in the copy that the product information doesn't contain: likely invented claims. */
function inventedNumbers(texts: readonly string[], product: CopySource): string[] {
  const known = knownNumbers(`${product.name} ${product.brand} ${product.description ?? ''}`);
  const notes: string[] = [];
  for (const text of texts) {
    const unknown = [...copyNumbers(text)].filter((n) => !known.has(n));
    if (unknown.length) notes.push(`"${text}" uses ${unknown.join(', ')}, which the product information doesn't mention. Only use numbers from the product information.`);
  }
  return notes;
}

function emojis(texts: readonly string[]): string[] {
  const found = texts.find((text) => EMOJI_OR_HASHTAG.test(text));
  return found ? [`"${found}" contains an emoji or hashtag. Use plain words only.`] : [];
}

function numbersIn(text: string): Set<string> {
  return new Set([...text.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => m[0].replace(',', '.')));
}

/**
 * Written-out numbers in en/nl/de/fr ("six blades" allows "6 mesjes"). Words that double as an
 * article (een, ein, un) are left out: they would make almost any "1" look known.
 */
const NUMBER_WORDS: Record<string, string> = Object.fromEntries(
  [
    ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'],
    ['', 'twee', 'drie', 'vier', 'vijf', 'zes', 'zeven', 'acht', 'negen', 'tien', 'elf', 'twaalf', 'dertien', 'veertien', 'vijftien', 'zestien', 'zeventien', 'achttien', 'negentien', 'twintig'],
    ['eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn', 'zwanzig'],
    ['', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf', 'vingt'],
  ].flatMap((words) => words.map((word, i) => [word, String(i + 1)] as const).filter(([word]) => word)),
);
Object.assign(NUMBER_WORDS, { één: '1', thirty: '30', fifty: '50', hundred: '100', dertig: '30', vijftig: '50', honderd: '100', dreißig: '30', fünfzig: '50', hundert: '100', trente: '30', cinquante: '50', cent: '100' });

/** Numbers the product information contains, as digits or written out. */
function knownNumbers(text: string): Set<string> {
  return withNumberWords(numbersIn(text), text, new Set());
}

/**
 * Words that are a number but often mean something else in copy ("the one you love", nl "vier de zomer",
 * nl "onze" = our, fr "neuf" = new, nl/de "acht" = attention): they
 * count as known in the product information, but never flag copy.
 */
const NOT_A_CLAIM = new Set(['one', 'elf', 'cent', 'vier', 'onze', 'neuf', 'acht']);

/** Numbers in copy, as digits or written out ("met één druk" is a claim about one press). */
function copyNumbers(text: string): Set<string> {
  return withNumberWords(numbersIn(text), text, NOT_A_CLAIM);
}

function withNumberWords(numbers: Set<string>, text: string, skip: ReadonlySet<string>): Set<string> {
  for (const word of text.toLowerCase().split(/[^\p{L}-]+/u)) {
    const value = NUMBER_WORDS[word];
    if (value && !skip.has(word)) numbers.add(value);
  }
  return numbers;
}

function mentions(text: string, product: CopySource): boolean {
  return [product.name, product.brand].some((name) => name.trim().length >= 3 && includesWord(text, name));
}

/** Case-insensitive match on word boundaries, so "Lumi" doesn't match "illuminate". */
function includesWord(text: string, phrase: string): boolean {
  const escaped = phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
}

const DEAL_WORDS = /\b(korting|actie|aanbieding|sale|uitverkoop|discount|deal|rabatt|angebot|promo|soldes|réduction)\b|%|\d\s*\+\s*\d\s*(gratis|free|offert)/i;
const MAX_POST_EMOJIS = 3;

/**
 * Post plans (the seven post templates): soft checks that drive ONE rewrite. Hard rules (slide
 * count, roles, product on the last slide) are `checkPostPlan`'s job.
 */
export function reviewPostPlan(
  plan: PostPlan,
  input: { product: CopySource; offer: OfferText | null; price: string | null; recentHooks: readonly string[]; direction?: string },
): string[] {
  const notes: string[] = [];
  const texts = (slide: PostPlan['slides'][number]) => [...slide.tekst, ...(slide.oproep ? [slide.oproep] : [])];
  const all = plan.slides.flatMap(texts);
  const chats = new Set(plan.slides.filter((s) => s.rol === 'chat' || s.tekst.some((t) => /^\s*[AB]\s*:/.test(t))).flatMap((s) => s.tekst));
  // The hook slide and chats may joke with numbers ("saldo € 3,12"); product slides may not invent them.
  const productCopy = plan.slides.slice(1).flatMap(texts).filter((t) => !chats.has(t));
  const known = `${input.offer ? Object.values(input.offer).join(' ') : ''} ${input.price ?? ''}`;
  notes.push(...inventedNumbers(productCopy, { ...input.product, description: `${input.product.description ?? ''} ${known}` }));
  notes.push(...inventedUrgency([...all, plan.caption], input.direction));
  if (!input.offer) {
    const deal = [...all, plan.caption].find((t) => DEAL_WORDS.test(t));
    if (deal) notes.push(`"${deal}" mentions a deal or discount, but there is no offer. Leave deals and discounts out.`);
  }
  // Posts never name a price (TikTok Shop prices change; a wrong one is a false price claim).
  const priced = [...all, plan.caption].find(namesPrice);
  if (priced) notes.push(`"${priced}" names a price or discount. Never name one: tease instead ("voor bijna niks", "nu voordelig via TikTok Shop").`);
  plan.slides.forEach((slide, i) => {
    const count = texts(slide).join(' ').match(EMOJI)?.length ?? 0;
    if (count > MAX_POST_EMOJIS) notes.push(`Slide ${i + 1} has ${count} emojis. Use ${MAX_POST_EMOJIS} at most per slide.`);
  });
  const twin = input.recentHooks.find((h) => similarHook(h, plan.hook));
  if (twin) notes.push(`The hook "${plan.hook}" is too close to a recent hook ("${twin}"). Pick a different opening, angle and joke.`);
  notes.push(...emptyPraise(all));
  notes.push(...promisedComfort([...all, plan.caption]));
  notes.push(...boardLabels(plan));
  const filler = plan.caption.match(FILLER_TAG)?.[0];
  if (filler) notes.push(`"${filler}" says nothing about the product. Use hashtags for the kind of product, its use and its category instead.`);
  return notes.slice(0, MAX_NOTES);
}

/** Hashtags that fit every post and so help nobody find this product. */
const FILLER_TAG = /#(tiktokshop\p{L}*|tiktok|fyp|foryou|foryoupage|voorjou|fy|viral|trending)(?![\p{L}\p{N}_])/iu;
/** The two-queues setup named on a sign instead of who stands there ("Lange rij", "De goede keuze"). */
const BOARD_LABEL = /\b(korte|lange|slechte|goede|dure|goedkope|short|long|bad|good)\s+(rij|wachtrij|keuze|queue|line|choice)\b|\bwachtrij\b/i;

/**
 * The signs of slechte_goede_rij say WHO stands in each queue, filled in for the product
 * ("Ik die mijn creatine in de winkel haal"). A sign that only names the setup isn't a joke.
 */
function boardLabels(plan: PostPlan): string[] {
  if (plan.template !== 'slechte_goede_rij') return [];
  const label = (plan.slides[0]?.tekst ?? []).find((text) => BOARD_LABEL.test(text));
  return label ? [`The sign "${label}" only names the queue. Write who stands there as an "Ik die ..." line about this kind of product.`] : [];
}

/** Two hooks feel the same when they open with the same three words or share most of their words. */
export function similarHook(a: string, b: string): boolean {
  const tokens = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const x = tokens(a);
  const y = tokens(b);
  if (x.length === 0 || y.length === 0) return false;
  if (x.length >= 3 && y.length >= 3 && x.slice(0, 3).join(' ') === y.slice(0, 3).join(' ')) return true;
  const setX = new Set(x);
  const setY = new Set(y);
  const shared = [...setX].filter((w) => setY.has(w)).length;
  return shared / new Set([...setX, ...setY]).size >= 0.6;
}
