import { TypographyData, type TextRole } from '@ellie/mod-prompt-library/contracts';
import { promptFragment } from '../preset-index';
import { CRISP_TEXT, CRISP_TEXT_NEGATIVE, brandLook } from '../brand-look';
import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';

const ROLE_WORDS = { headline: 'headline', price: 'price badge', cta: 'call-to-action button' } as const;

/** Offer texts have no typography preset of their own: they follow the price style and add these directions. */
const OLD_PRICE = (value: string, next: string | undefined) =>
  `"${value}" as the old price: smaller, in a muted colour and crossed out with one clean strike-through line${next ? `, placed right next to the new price "${next}"` : ''}`;
const DEAL = (value: string) => `"${value}" as a bold, eye-catching deal badge (a sticker or burst shape that clearly stands out)`;
const SECOND_DEAL = (value: string) => `"${value}" as a second deal badge right next to the first, in the same bold sticker style`;
const SHIPPING = (value: string) => `"${value}" as a small, clean label with a delivery-truck icon, close to the price`;

/** Text roles in reading order; deal badges, old price and free shipping sit with the price. */
const ROLES = ['headline', 'deal', 'bundle', 'wasPrice', 'price', 'shipping', 'cta'] as const;
const STYLE_ROLE: Record<(typeof ROLES)[number], TextRole> = {
  headline: 'headline',
  deal: 'price',
  bundle: 'price',
  wasPrice: 'price',
  price: 'price',
  shipping: 'price',
  cta: 'cta',
};

const POSITION_WORDS: Record<TypographyData['position'], string> = {
  top: 'top',
  'upper-third': 'upper third',
  center: 'centre',
  'lower-safe': 'lower part (above the caption area)',
};

/**
 * Text handling per mode:
 * - none: no added text at all.
 * - in-model: the model renders the exact text, styled by typography presets, inside the safe area.
 * - overlay: the model leaves clean space; Ellie's editor adds editable text afterwards.
 */
export class TextLayer implements PromptLayer {
  readonly name = 'text';

  apply(context: LayerContext, draft: PromptDraft): void {
    const { input, presets, provider } = context;
    if (input.slide || input.chat || input.post) return; // carousel slides and chats lay out their own copy (CarouselSlideLayer, ChatScreenLayer)
    const noText = presets.find('negative-prompts', 'no-text');

    if (input.text.mode === 'none') {
      if (noText) draft.useNegativePreset(noText);
      return;
    }

    const content = context.texts;
    const typography = presets
      .list('typography')
      .map((preset) => ({ preset, data: TypographyData.safeParse(preset.data) }))
      .filter((t) => t.data.success)
      .map((t) => ({ preset: t.preset, data: t.data.data! }));
    const styleFor = (role: TextRole) => typography.find((t) => t.data.role === role);

    if (input.text.mode === 'overlay') {
      const positions = ROLES.filter((role) => content[role]).map((role) => POSITION_WORDS[styleFor(STYLE_ROLE[role])?.data.position ?? 'upper-third']);
      const where = [...new Set(positions)].join(' and ') || 'upper third';
      draft.add(
        'text',
        this.name,
        `Leave a calm, uncluttered area in the ${where} of the frame where text will be added later. Do not render any text yourself.`,
      );
      if (noText) draft.useNegativePreset(noText);
      return;
    }

    // With a house style the brand decides the lettering and colours; otherwise the typography presets.
    const brand = input.product?.brandStyle ?? null;
    const lines: string[] = [];
    for (const role of ROLES) {
      const value = content[role];
      if (!value) continue;
      if (role === 'wasPrice') {
        lines.push(OLD_PRICE(value, content.price));
        continue;
      }
      if (role === 'deal' || role === 'bundle') {
        lines.push(role === 'bundle' && content.deal ? SECOND_DEAL(value) : DEAL(value));
        continue;
      }
      if (role === 'shipping') {
        lines.push(SHIPPING(value));
        continue;
      }
      if (brand) {
        lines.push(`"${value}" as the ${ROLE_WORDS[role]}`);
        continue;
      }
      const style = styleFor(role);
      if (style) draft.presetVersions[`typography/${style.preset.key}`] = style.preset.version;
      const look = style ? promptFragment(style.preset, provider) : `the ${role}`;
      lines.push(`"${value}" as ${look}`);
    }
    draft.add(
      'text',
      this.name,
      `Add this text to the image, spelled exactly as written and fully legible: ${lines.join('; ')}. All text stays inside the safe area. Add no other text.` +
        (brand ? ` ${brandLook(brand)}` : '') +
        ` ${CRISP_TEXT}`,
    );
    draft.addNegative('misspelled text, extra words, duplicated text');
    draft.addNegative(CRISP_TEXT_NEGATIVE);
  }
}
