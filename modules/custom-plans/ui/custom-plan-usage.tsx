'use client';

import { useQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { apiFetch } from '@ellie/ui';
import { CUSTOM_PLAN_API, CUSTOM_PLAN_QUERY_KEY, type CustomPlanUsageDto } from '../contracts';

export function useCustomPlanUsage(enabled = true) {
  return useQuery({
    queryKey: CUSTOM_PLAN_QUERY_KEY,
    queryFn: () => apiFetch<CustomPlanUsageDto>(CUSTOM_PLAN_API),
    enabled,
    staleTime: 15_000,
  });
}

/**
 * Account → custom plan: what's charged and the price per image per model. This month's costs per
 * kind, the cap and what's left are the usage overview's cards (generation `UsageTable`).
 */
export function CustomPlanUsage() {
  const t = useTranslations('customPlan');
  const format = useFormatter();
  const usage = useCustomPlanUsage();
  const data = usage.data;
  if (!data) return null;

  const eur = (value: number, precise = false) =>
    format.number(value, { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: precise ? 4 : 2 });

  return (
    <section className="flex flex-col gap-4 rounded-[var(--radius-panel)] bg-surface p-6 ring-1 ring-line">
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-semibold text-cyc">{t('title')}</p>
        <p className="max-w-2xl text-sm text-ink-muted">{t('explain')}</p>
      </div>
      <div className="flex max-w-xl flex-col gap-2">
        <h2 className="text-sm font-semibold">{t('prices')}</h2>
        <ul className="flex flex-col divide-y divide-line text-sm">
          {data.prices.map((price) => (
            <li key={price.modelKey} className="flex justify-between gap-4 py-1.5 tabular-nums">
              <span>{price.displayName}</span>
              <span>
                {eur(price.directEur, true)} <span className="text-ink-muted">· {t('batch', { amount: eur(price.batchEur, true) })}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-ink-muted">{t('pricesNote')}</p>
      </div>
    </section>
  );
}
