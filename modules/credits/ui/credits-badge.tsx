'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { apiFetch } from '@ellie/ui';
import { CREDITS_API, CREDITS_QUERY_KEY, type CreditBalanceDto } from '../contracts';

export const creditKeys = { balance: CREDITS_QUERY_KEY };

/** Shared balance query: the badge and the Studio cost summary read the same cache entry. */
export function useCredits() {
  return useQuery({
    queryKey: creditKeys.balance,
    queryFn: () => apiFetch<CreditBalanceDto>(CREDITS_API),
    staleTime: 15_000,
  });
}

export function CreditsBadge() {
  const t = useTranslations('credits');
  const credits = useCredits();
  if (!credits.data) return null;
  return (
    <Link
      href="/account"
      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-backdrop px-3 text-sm font-medium tabular-nums hover:bg-line"
      title={credits.data.funding === 'custom' ? t('customTooltip') : t('tooltip', { reserved: credits.data.reserved })}
    >
      <span aria-hidden className="size-2 rounded-full bg-softbox" />
      {credits.data.funding === 'custom' ? t('custom') : t('available', { count: credits.data.available })}
    </Link>
  );
}
