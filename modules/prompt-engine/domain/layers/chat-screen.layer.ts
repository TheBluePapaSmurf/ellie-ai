import { CHAT_UI_WORDS, type ChatMessage, type ChatScript, type OfferText } from '../../contracts';
import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';

/** The first message's time; each next message is a minute later (a believable evening chat). */
const START_MINUTES = 21 * 60 + 14;

/**
 * A WhatsApp-style chat screenshot, drawn entirely by the image model: the app's interface, the
 * approved conversation word for word, and the product card "me" sends (a product photo, title,
 * line and the offer's prices). Replaces the subject and text layers for this template.
 */
export class ChatScreenLayer implements PromptLayer {
  readonly name = 'chat-screen';

  apply(context: LayerContext, draft: PromptDraft): void {
    const { input, texts } = context;
    if (!input.chat || !input.product) return;
    const { script } = input.chat;
    const words = CHAT_UI_WORDS[script.language];
    const product = `the ${input.product.brand} ${input.product.name}`.replace(/\s+/g, ' ');
    const messages = timeline(script);
    const lastTime = messages.at(-1)!.time;

    draft.add(
      'subject',
      this.name,
      'A realistic, full-screen smartphone screenshot of a one-to-one chat in a WhatsApp-style messaging app, used as a TikTok Shop ad. ' +
        'It must look exactly like a real screenshot: a flat, pixel-sharp app interface filling the whole image, straight on, with the system font of the phone, no phone frame, no hands, no perspective, no reflections.',
    );
    draft.add(
      'composition',
      this.name,
      `From top to bottom: the phone status bar (time "${statusTime(lastTime)}", signal, wifi and battery icons); ` +
        `the chat header with a back arrow, a round profile picture with the initial "${initial(script.contactName)}", the name "${script.contactName}" in bold with "${words.online}" below it, and video-call and phone icons on the right; ` +
        'the chat area on the classic beige chat wallpaper with a faint doodle pattern; ' +
        `at the bottom the message bar with a "${words.message}" field, an emoji icon and a round green microphone button.`,
    );
    draft.add(
      'text',
      this.name,
      `The conversation, top to bottom. First a small centred date chip reading "${words.today}". ` +
        `Messages from ${script.contactName} are white bubbles on the left; my messages are light-green bubbles on the right with two small blue check marks. ` +
        'Every bubble has its time in small grey digits in its lower-right corner. Consecutive messages from the same sender sit close together.\n' +
        messages.map((m, i) => `${i + 1}. ${describe(m, script, texts, product)}`).join('\n'),
    );
    draft.add(
      'text',
      this.name,
      `These are the ONLY messages, in exactly this order, each shown once. Every word, emoji and punctuation mark is spelled exactly as written (keep the accents), fully legible on a phone. ` +
        'Add no other messages, captions, stickers, logos or watermarks, and no app name.',
    );
    draft.addNegative('phone bezel, hands holding a phone, tilted or angled screen, perspective, screen glare, WhatsApp logo, app logo');
    draft.addNegative('misspelled text, extra messages, duplicated messages, garbled letters, cut-off bubbles');
  }
}

type Timed = ({ kind: 'text' } & ChatMessage | { kind: 'card'; from: 'me' }) & { time: string };

/** The messages in screen order, the product card between "before" and "after", each with its time. */
function timeline(script: ChatScript): Timed[] {
  const items: ({ kind: 'text' } & ChatMessage | { kind: 'card'; from: 'me' })[] = [
    ...script.before.map((m) => ({ kind: 'text' as const, ...m })),
    { kind: 'card' as const, from: 'me' as const },
    ...script.after.map((m) => ({ kind: 'text' as const, ...m })),
  ];
  return items.map((item, i) => ({ ...item, time: clock(START_MINUTES + i) }));
}

function describe(message: Timed, script: ChatScript, offer: OfferText, product: string): string {
  const side = message.from === 'me' ? 'Right, light-green bubble' : 'Left, white bubble';
  if (message.kind === 'text') return `${side} (${message.time}): "${message.text}"`;
  return (
    `${side} (${message.time}): a product card message. On top a wide photo with rounded corners: ${trimEnd(script.card.scene)}, showing ${product} exactly as in the product reference photos. ` +
    `Under the photo, in the bubble, the title "${script.card.title}" in bold, then the line "${script.card.subtitle}"${priceLine(offer)}.`
  );
}

/** The card's price row: the old price small and crossed out, the price in an orange pill (nothing without a price). */
function priceLine(offer: OfferText): string {
  const parts: string[] = [];
  if (offer.price && offer.wasPrice) {
    parts.push(`the old price "${offer.wasPrice}" small, grey and crossed out with one clean line, next to the price "${offer.price}" in large bold white digits on a rounded orange pill`);
  } else if (offer.price) {
    parts.push(`the price "${offer.price}" in large bold white digits on a rounded orange pill`);
  }
  const badges = [offer.deal, offer.bundle, offer.shipping].filter((t): t is string => Boolean(t));
  if (badges.length) parts.push(`${badges.length === 1 ? 'a small orange label' : 'small orange labels'} reading ${badges.map((b) => `"${b}"`).join(' and ')}`);
  return parts.length ? `, and below it ${parts.join(', and ')}` : '';
}

function clock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** The screenshot is taken a couple of minutes after the last message. */
function statusTime(lastTime: string): string {
  const [h, m] = lastTime.split(':').map(Number);
  return clock(h! * 60 + m! + 2);
}

const initial = (name: string) => name.trim().charAt(0).toUpperCase();
const trimEnd = (text: string) => text.trim().replace(/[.\s]+$/, '');
