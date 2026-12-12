import type { PromptInput } from '../contracts';

type Post = NonNullable<PromptInput['post']>;

/**
 * Who appears in a post. Without this the image model falls back on the same few model faces in
 * every post (the phase 3 test run: a dark-haired woman with a bun, a man with stubble), so the
 * code draws an ordinary person per post, seeded by the post: every slide of one post describes the
 * same person, other posts get someone else. Adults only (20s–40s, see CONTENT_RULES_IMAGE).
 *
 * Gender (with hairstyle and beard) is named on every slide of a post whose shot is a person (the
 * wearer): slides 2–3 copy slide 1's face, so slide 1 needs the whole description. Posts with the
 * product on its own name only the traits that fit anyone (age, skin, hair colour, build, glasses).
 */
const AGES = ['early twenties', 'mid twenties', 'late twenties', 'early thirties', 'mid thirties', 'late thirties', 'early forties', 'mid forties'] as const;
const SKIN = ['fair skin', 'fair skin with freckles', 'light olive skin', 'olive skin', 'warm medium-brown skin', 'brown skin', 'deep brown skin'] as const;
const HAIR_COLOUR = ['black', 'dark brown', 'chestnut brown', 'light brown', 'dark blonde', 'blonde', 'auburn', 'ginger'] as const;
const DARK_HAIR = ['black', 'black', 'dark brown'] as const satisfies readonly (typeof HAIR_COLOUR)[number][];
const BUILD = ['a slim build', 'an average build', 'an average build', 'a fuller build'] as const;
const WOMAN_HAIR = ['long straight hair', 'shoulder-length wavy hair', 'a short bob', 'curly hair worn loose', 'hair in a loose ponytail', 'long braided hair', 'a pixie cut', 'hair in a messy bun'] as const;
const MAN_HAIR = ['short cropped hair', 'a buzz cut', 'medium-length messy hair', 'short curly hair', 'hair combed back', 'a short fade'] as const;
const MAN_FACE = ['clean-shaven', 'clean-shaven', 'light stubble', 'a short trimmed beard', 'a full beard'] as const;
const GLASSES = ['thin metal glasses', 'dark-rimmed glasses'] as const;

export interface PostPerson {
  age: (typeof AGES)[number];
  skin: (typeof SKIN)[number];
  hairColour: (typeof HAIR_COLOUR)[number];
  build: (typeof BUILD)[number];
  womanHair: (typeof WOMAN_HAIR)[number];
  manHair: (typeof MAN_HAIR)[number];
  manFace: (typeof MAN_FACE)[number];
  glasses: (typeof GLASSES)[number] | null;
}

/** The post's person (the same for every slide of the post). */
export function postPerson(post: Pick<Post, 'seed'>): PostPerson {
  const rng = seeded(`${post.seed}:person`);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rng() * list.length)]!;
  const age = pick(AGES);
  const skin = pick(SKIN);
  // Hair colours that are common with the skin tone (red or blonde hair on deep brown skin looked odd).
  const darker = skin === 'warm medium-brown skin' || skin === 'brown skin' || skin === 'deep brown skin';
  return {
    age,
    skin,
    hairColour: pick(darker ? DARK_HAIR : HAIR_COLOUR),
    build: pick(BUILD),
    womanHair: pick(WOMAN_HAIR),
    manHair: pick(MAN_HAIR),
    manFace: pick(MAN_FACE),
    glasses: rng() < 0.3 ? pick(GLASSES) : null,
  };
}

/** The person in words; `gender` only where the slide's shot fixes who it is. */
export function describePostPerson(person: PostPerson, gender: 'woman' | 'man' | null): string {
  const glasses = person.glasses ? `, wearing ${person.glasses}` : '';
  if (gender === 'woman') return `a woman in her ${person.age} with ${person.skin}, ${person.hairColour} ${hairWith(person.womanHair)} and ${person.build}${glasses}`;
  if (gender === 'man') return `a man in his ${person.age} with ${person.skin}, ${person.hairColour} ${hairWith(person.manHair)}, ${person.manFace} and ${person.build}${glasses}`;
  return `someone in their ${person.age} with ${person.skin}, ${person.hairColour} hair and ${person.build}${glasses}`;
}

/** "long straight hair" → "long straight hair"; "a short bob" → "hair in a short bob" (the colour goes before "hair"). */
function hairWith(style: string): string {
  if (style.startsWith('a ')) return `hair in ${style}`;
  return style;
}

/** FNV-1a + mulberry32 (same as the spot and capture seeds). */
function seeded(seed: string): () => number {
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
