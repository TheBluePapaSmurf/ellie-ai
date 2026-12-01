import { SafeAreaData, type PromptPreset } from '@ellie/mod-prompt-library/contracts';
import type { LayerContext, PromptDraft, PromptLayer } from '../prompt-draft';

/** Picks the safe-area preset for the platform + aspect ratio (falls back to any platform). */
export function findSafeArea(context: LayerContext): { preset: PromptPreset; data: SafeAreaData } | null {
  const platform = context.input.platform ?? 'tiktok';
  const candidates = context.presets
    .list('safe-areas')
    .map((preset) => ({ preset, data: SafeAreaData.safeParse(preset.data) }))
    .filter((c) => c.data.success && c.data.data.aspectRatio === context.input.aspectRatio)
    .map((c) => ({ preset: c.preset, data: c.data.data! }));
  return candidates.find((c) => c.data.platform === platform) ?? candidates[0] ?? null;
}

/** Keeps product, faces and text out of the zones where the platform draws its interface. */
export class SafeAreaLayer implements PromptLayer {
  readonly name = 'safe-area';

  apply(context: LayerContext, draft: PromptDraft): void {
    // Portraits are references, not posts: platform UI zones don't apply.
    if (context.template.subject === 'avatar-portrait') return;
    const safeArea = findSafeArea(context);
    if (safeArea) draft.usePreset('safe-area', this.name, safeArea.preset);
  }
}
