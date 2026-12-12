import type { PostAngle } from '../contracts';

/**
 * What each hook angle asks of the post planner (Dutch, like the rest of the post brief). The
 * angles come from what scores on TikTok Shop carousels (docs/research/tiktok-carousel-patterns.md);
 * the wording is our own. The template still decides how the slides look; the angle decides why
 * someone swipes. Every general rule (no amounts, no invented results, no scarcity) still applies.
 */
export const ANGLE_BRIEFS: Record<PostAngle, string> = {
  kleingeld: [
    'Invalshoek "kleingeld": het gaat om geld en budget. Iemand heeft bijna niks meer (bijna lege rekening, laatste zakgeld, net de huur betaald) en wil het toch; iemand anders reageert dat het via TikTok Shop letterlijk kleingeld is.',
    'Maak het voordeel voelbaar met een vergelijking zonder bedrag, zoals "minder dan een pizza", "zakgeld toch", "kost je één keer uit eten minder".',
    'Een saldo of bankscherm mag alleen als verzonnen, merkloos beeld zonder echt bedrag in de tekst.',
  ].join(' '),
  vriendentip: [
    'Invalshoek "vriendentip": iemand roept haar of zijn vrienden enthousiast op, alsof het in de groepsapp staat. Spreektaal met uitgerekte woorden mag, zoals "MEIDENNN", "JONGENSSS" of "MANNENNN", gevolgd door waarom ze dit moeten hebben.',
    'De reden is wat het product doet of hoe voordelig het in TikTok Shop is, nooit een verzonnen deadline of "bijna uitverkocht".',
  ].join(' '),
  prijsreactie: [
    'Invalshoek "prijsreactie": slide 1 is een echte, overdreven reactie op hoe voordelig het is, zonder het bedrag te noemen.',
    'Denk aan iemand die geschrokken of ongelovig naar de telefoon kijkt, met "ik toen ik zag wat hij kost", "kijk niet naar de prijs", "dit moet een prijsfout zijn". Een verzonnen persoon, nooit een bekend gezicht of bestaande meme.',
  ].join(' '),
  cadeau: [
    'Invalshoek "cadeau": voor wie is het (papa, mama, oma, beste vriendin, partner, zus) en welke reactie verwacht je ("ze gaat huilen 🥹", "papa verdient dit").',
    'Begin met de ontvanger of het moment van geven, met warme, emotionele beelden (kerst, verjaardag, thuis). Het product is het cadeau, niet de verteller.',
  ].join(' '),
  relatie: [
    'Invalshoek "relatie": een moment tussen partners, daters of vrienden. Bijvoorbeeld iemand die blij overdreven reageert omdat de ander dit voor haar of hem kocht, een hint naar de partner, of het eerste berichtje na een date.',
    'Speels en herkenbaar, nooit suggestief. Het product speelt een rol in dat moment.',
  ].join(' '),
  herkenning: [
    'Invalshoek "herkenning": een alledaags moment of irritatie die de koper meteen herkent, in de woorden van de koper zelf (niet "het probleem", maar wat er gebeurt).',
    'Laat het product pas zien als het antwoord op dat moment, en alleen met wat het volgens de productgegevens echt doet.',
  ].join(' '),
};

/** The angle block of the planner's system prompt, or null when the post has no angle. */
export function angleBlock(angle: PostAngle | null | undefined): string | null {
  if (!angle) return null;
  return [
    'INVALSHOEK',
    ANGLE_BRIEFS[angle],
    '- De invalshoek bepaalt de hook en de verhaallijn; het template bepaalt hoe de slides eruitzien. Combineer ze, ook in de hook-ideeën.',
  ].join('\n');
}
