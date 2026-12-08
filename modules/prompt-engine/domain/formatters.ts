import type { ModelProvider } from '@ellie/mod-models/contracts';
import type { ReferenceRole } from '@ellie/mod-models/contracts';
import type { PromptReference } from '../contracts';
import type { PromptDraft, SectionKind } from './prompt-draft';

export interface FormattedPrompt {
  positive: string;
  negative: string;
}

/** Provider-specific phrasing and ordering. One implementation per provider (strategy). */
export interface PromptFormatter {
  readonly provider: ModelProvider;
  format(draft: PromptDraft): FormattedPrompt;
}

const ROLE_TEXT: Record<ReferenceRole, string> = {
  PRODUCT_REFERENCE: 'the product (reproduce it exactly)',
  AVATAR_IDENTITY_REFERENCE: "the person's identity (same face and features)",
  COMPOSITION_REFERENCE: 'the desired composition and framing only',
  EDIT_SOURCE: 'the image to edit',
};

/** "Images 1–2 show …; image 3 shows …" — references are passed to the model in this order. */
export function describeReferences(references: readonly PromptReference[]): string | null {
  if (references.length === 0) return null;
  const groups: { role: ReferenceRole; from: number; to: number }[] = [];
  references.forEach((ref, i) => {
    const last = groups.at(-1);
    if (last && last.role === ref.role && last.to === i) last.to = i + 1;
    else groups.push({ role: ref.role, from: i + 1, to: i + 1 });
  });
  return groups
    .map((g) =>
      g.from === g.to ? `image ${g.from} shows ${ROLE_TEXT[g.role]}` : `images ${g.from}–${g.to} show ${ROLE_TEXT[g.role]}`,
    )
    .join('; ');
}

function paragraphs(draft: PromptDraft, order: SectionKind[], extra: Partial<Record<SectionKind, string | null>>): string {
  return order
    .map((kind) => [extra[kind], ...draft.sectionsOf(kind)].filter(Boolean).join(' '))
    .filter(Boolean)
    .join('\n\n');
}

/** OpenAI image models: instruction-style, subject and references up front, constraints after. */
export class OpenAIPromptFormatter implements PromptFormatter {
  readonly provider = 'openai' as const;

  format(draft: PromptDraft): FormattedPrompt {
    const refs = describeReferences(draft.references);
    const body = paragraphs(draft, ['subject', 'references', 'consistency', 'composition', 'scene', 'brief', 'safe-area', 'text', 'variation', 'rules'], {
      references: refs ? `Reference images: ${refs}.` : null,
    });
    const negative = draft.negatives.join(', ');
    return { positive: negative ? `${body}\n\nAvoid: ${negative}.` : body, negative };
  }
}

/** Gemini image models: narrative scene description first, then references and hard constraints. */
export class GooglePromptFormatter implements PromptFormatter {
  readonly provider = 'google' as const;

  format(draft: PromptDraft): FormattedPrompt {
    const refs = describeReferences(draft.references);
    const body = paragraphs(draft, ['subject', 'scene', 'composition', 'brief', 'references', 'consistency', 'safe-area', 'text', 'variation', 'rules'], {
      references: refs ? `Use the attached images as references: ${refs}.` : null,
    });
    const negative = draft.negatives.join(', ');
    return { positive: negative ? `${body}\n\nDo not include: ${negative}.` : body, negative };
  }
}
