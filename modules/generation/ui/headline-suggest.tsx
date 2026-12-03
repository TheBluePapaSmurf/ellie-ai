'use client';

import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Loader2, Sparkles } from 'lucide-react';
import type { CarouselLanguage } from '@ellie/mod-prompt-engine/contracts';
import { ApiError, Button, apiFetch } from '@ellie/ui';
import { HEADLINES_API, type HeadlineSuggestionsDto } from '../contracts';

/**
 * "Write a headline for me": the AI reads the product description and suggests a few short
 * problem-question headlines; a click puts one in the headline field (still editable).
 */
export function HeadlineSuggest({ productId, language, onPick }: { productId: string | null; language: CarouselLanguage; onPick: (headline: string) => void }) {
  const t = useTranslations('generation.studio.text');
  const suggest = useMutation({
    mutationFn: () => apiFetch<HeadlineSuggestionsDto>(HEADLINES_API, { method: 'POST', json: { productId, language } }),
  });
  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        disabled={!productId || suggest.isPending}
        title={productId ? undefined : t('suggestNeedsProduct')}
        onClick={() => suggest.mutate()}
      >
        {suggest.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Sparkles aria-hidden className="size-4" />}
        {suggest.isPending ? t('suggesting') : suggest.data ? t('suggestAgain') : t('suggest')}
      </Button>
      {suggest.error ? <p className="text-sm text-danger">{suggest.error instanceof ApiError && suggest.error.code === 'RATE_LIMITED' ? t('suggestRateLimited') : suggest.error.message}</p> : null}
      {suggest.data ? (
        <ul className="flex flex-col gap-1.5" aria-label={t('suggestions')}>
          {suggest.data.headlines.map((headline) => (
            <li key={headline}>
              <button
                type="button"
                onClick={() => onPick(headline)}
                className="w-full rounded-[var(--radius-control)] bg-backdrop px-3 py-2 text-left text-sm text-ink ring-1 ring-line ring-inset hover:ring-cyc"
              >
                {headline}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
