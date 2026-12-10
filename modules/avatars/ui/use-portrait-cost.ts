'use client';

import { useQuery } from '@tanstack/react-query';
import { CREDIT_PRICES_API, CREDIT_PRICES_QUERY_KEY, type CreditPriceDto } from '@ellie/mod-credits/contracts';
import { apiFetch } from '@ellie/ui';

/** Portraits are made in this format (generation's avatar portrait job). */
const PORTRAIT_ASPECT_RATIO = '3:4';

/**
 * Estimated credits for one portrait with this model: the same estimate the API holds (recent
 * token costs + headroom); the real cost is charged afterwards, never more. Off on a custom plan.
 */
export function usePortraitCost(modelKey: string | undefined, enabled: boolean): number {
  const prices = useQuery({
    queryKey: CREDIT_PRICES_QUERY_KEY,
    queryFn: () => apiFetch<CreditPriceDto[]>(CREDIT_PRICES_API),
    enabled,
    staleTime: 60_000,
  });
  const price = prices.data?.find((p) => p.modelKey === modelKey);
  return price?.byAspectRatio[PORTRAIT_ASPECT_RATIO]?.direct ?? price?.direct ?? 0;
}
