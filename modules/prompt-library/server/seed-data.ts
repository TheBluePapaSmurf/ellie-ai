import { z } from 'zod';
import { PromptPreset } from '../contracts';
import avatars from '../seed/avatars.json';
import camera from '../seed/camera.json';
import composition from '../seed/composition.json';
import environments from '../seed/environments.json';
import lenses from '../seed/lenses.json';
import lighting from '../seed/lighting.json';
import negativePrompts from '../seed/negative-prompts.json';
import poses from '../seed/poses.json';
import postTemplates from '../seed/post-templates.json';
import safeAreas from '../seed/safe-areas.json';
import styles from '../seed/styles.json';
import typography from '../seed/typography.json';

/** All version-controlled presets, validated. The JSON files are the source of truth for seeding. */
export function loadSeedPresets(): PromptPreset[] {
  return z
    .array(PromptPreset)
    .parse([
      ...styles,
      ...lighting,
      ...camera,
      ...lenses,
      ...composition,
      ...environments,
      ...poses,
      ...avatars,
      ...typography,
      ...safeAreas,
      ...negativePrompts,
      ...postTemplates,
    ]);
}
