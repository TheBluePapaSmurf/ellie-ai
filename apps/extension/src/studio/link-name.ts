/**
 * The product name for TikTok's product link (Add link → Products → name), cleaned up from the shop
 * title (pure, tested). TikTok refuses names with emoji, symbols and other odd characters, and the
 * field is short. Every attempt starts from the ORIGINAL title.
 *
 * - emoji, icons, ®, ™, symbols and quotes go; - / & line breaks, hidden characters and loose dots or
 *   commas become a space; fancy letters and accents become plain letters (é → e); letters of other
 *   alphabets go;
 * - a name in (nearly) all capitals is written normally ("HEREN SHIRT XL" → "Heren shirt XL"), and
 *   in a mixed title a shouting word of 5+ letters too ("OORBELLEN Goud" → "Oorbellen Goud");
 * - at most `maxLength` characters (30 unless the field says less), cut at a whole word;
 *   nothing left → "Product".
 * `strict` (second try after TikTok refused the name): only letters, digits and single spaces; a
 * decimal number ("1,5 cm") is dropped there, because "1 5 cm" would be wrong.
 */

/** Our own limit; not confirmed by TikTok: the field's maxlength wins when it is smaller. */
export const LINK_NAME_MAX = 30;
export const LINK_NAME_FALLBACK = 'Product';

/** Latin letters NFKD doesn't split into a base letter. */
const LETTERS: Record<string, string> = { ß: 'ss', æ: 'ae', Æ: 'Ae', ø: 'o', Ø: 'O', œ: 'oe', Œ: 'Oe', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', þ: 'th', Þ: 'Th', ı: 'i' };

/** Stand-in for a decimal number during the clean-up (letters only, so nothing removes it). */
const DECIMAL = 'qxdecimalxq';

/** Clothing sizes stay in capitals when a shouting title is written normally. */
const SIZE = /^(?:\d*X{0,4}[SML]|XXS|\d*XL)$/;

export function cleanLinkName(title: string, options: { strict?: boolean; maxLength?: number } = {}): string {
  const max = Math.max(1, Math.min(LINK_NAME_MAX, options.maxLength && options.maxLength > 0 ? options.maxLength : LINK_NAME_MAX));
  let text = title
    // Marks first: NFKD would turn ™ into "TM".
    .replace(/[®™©℠]/g, '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[ßæÆøØœŒłŁđĐþÞı]/g, (c) => LETTERS[c] ?? '')
    // Quotes and apostrophes (also curly ones) and ®/™ disappear without a space ("Men's" → "Mens").
    .replace(/['"‘’‚‛“”„‟`´®™©℠]/g, '');

  // Decimal numbers ("1,5" / "2.5"): dropped on the strict try ("1 5 cm" would be wrong); on the
  // first try parked as a letters-and-digits token that the clean-up below leaves alone.
  const decimals: string[] = [];
  text = options.strict
    ? text.replace(/\d+[.,]\d+/g, ' ')
    : text.replace(/\d+[.,]\d+/g, (number) => `${DECIMAL}${decimals.push(number) - 1}${DECIMAL}`);

  // Everything that isn't a plain Latin letter or a digit becomes a space (other alphabets, emoji,
  // symbols, - / &, line breaks, hidden characters, loose dots and commas).
  text = text
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .replace(/ +/g, ' ')
    .trim();

  text = calmCapitals(text);
  // Back to the decimal number as written ("1,5"); the token holds a digit, so calmCapitals kept it.
  text = text.replace(new RegExp(`${DECIMAL}([0-9]+)${DECIMAL}`, 'g'), (_token, i: string) => decimals[Number(i)] ?? ' ');
  text = text.replace(/ +/g, ' ').trim();
  return cutAtWord(text, max) || LINK_NAME_FALLBACK;
}

/** "HEREN SHIRT XL" → "Heren shirt XL": only for names in (nearly) all capitals. */
function calmCapitals(text: string): string {
  const letters = text.split(DECIMAL).join('').replace(/[^A-Za-z]/g, '');
  if (letters.length < 4) return text;
  const upper = letters.replace(/[^A-Z]/g, '').length;
  // A mixed title: only shouting words of 5+ letters calm down ("OORBELLEN Goud"); short ones
  // (LED, HDMI, XXL) are usually abbreviations or sizes.
  if (upper / letters.length < 0.8) return text.split(' ').map((word) => (/^[A-Z]{5,}$/.test(word) ? word.charAt(0) + word.slice(1).toLowerCase() : word)).join(' ');
  return text
    .split(' ')
    .map((word, i) => {
      if (SIZE.test(word) || /\d/.test(word)) return word;
      const lower = word.toLowerCase();
      return i === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(' ');
}

function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : text.slice(0, max)).trim();
}
