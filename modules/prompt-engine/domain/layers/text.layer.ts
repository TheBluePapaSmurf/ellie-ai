import { TypographyData, type TextRole } from '@ellie/mod-prompt-library/contracts';
import { promptFragment } from '../preset-index';
import { brandLook } from '../brand-look';
import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';

const ROLE_WORDS = { headline: 'headline', price: 'price badge', cta: 'call-to-action button' } as const;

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
    if (input.slide) return; // carousel slides lay out their own copy (CarouselSlideLayer)
    const noText = presets.find('negative-prompts', 'no-text');

    if (input.text.mode === 'none') {
      if (noText) draft.useNegativePreset(noText);
      return;
    }

    const content = input.text.content ?? {};
    const typography = presets
      .list('typography')
      .map((preset) => ({ preset, data: TypographyData.safeParse(preset.data) }))
      .filter((t) => t.data.success)
      .map((t) => ({ preset: t.preset, data: t.data.data! }));
    const styleFor = (role: TextRole) => typography.find((t) => t.data.role === role);

    if (input.text.mode === 'overlay') {
      const positions = (['headline', 'price', 'cta'] as const)
        .filter((role) => content[role])
        .map((role) => POSITION_WORDS[styleFor(role)?.data.position ?? 'upper-third']);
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
    for (const role of ['headline', 'price', 'cta'] as const) {
      const value = content[role];
      if (!value) continue;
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
        (brand ? ` ${brandLook(brand)}` : ''),
    );
    draft.addNegative('misspelled text, extra words, duplicated text');
  }
}
