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

/** Account → custom plan: this month's usage at cost, the cap and the price per image per model. */
export function CustomPlanUsage() {
  const t = useTranslations('customPlan');
  const format = useFormatter();
  const usage = useCustomPlanUsage();
  const data = usage.data;
  if (!data) return null;

  const eur = (value: number, precise = false) =>
    format.number(value, { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: precise ? 4 : 2 });
  const used = data.spentEur + data.heldEur;
  const share = data.monthlyCapEur ? Math.min(1, used / data.monthlyCapEur) : null;
  const month = format.dateTime(new Date(`${data.month}-01T00:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <section className="flex flex-col gap-6 rounded-[var(--radius-panel)] bg-surface p-6 ring-1 ring-line">
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-semibold text-cyc">{t('title')}</p>
        <p className="font-display text-3xl font-semibold tabular-nums">{t('spent', { amount: eur(data.spentEur), month })}</p>
        <p className="text-sm text-ink-muted">
          {t('images', { count: data.images })}
          {data.heldEur > 0 ? ` · ${t('held', { amount: eur(data.heldEur) })}` : ''}
        </p>
        <p className="max-w-2xl text-sm text-ink-muted">{t('explain', { margin: data.marginPct })}</p>
      </div>

      {data.monthlyCapEur !== null && share !== null ? (
        <div className="flex flex-col gap-1.5">
          <div className="h-2 overflow-hidden rounded-full bg-backdrop" role="meter" aria-valuemin={0} aria-valuemax={data.monthlyCapEur} aria-valuenow={used} aria-label={t('capLabel')}>
            <div className={share >= 0.9 ? 'h-full bg-danger' : 'h-full bg-cyc'} style={{ width: `${share * 100}%` }} />
          </div>
          <p className="text-sm text-ink-muted tabular-nums">{t('cap', { used: eur(used), cap: eur(data.monthlyCapEur) })}</p>
        </div>
      ) : (
        <p className="text-sm text-ink-muted">{t('noCap')}</p>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t('byModel')}</h2>
          {data.byModel.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('nothingYet')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line text-sm">
              {data.byModel.map((row) => (
                <li key={row.modelKey} className="flex justify-between gap-4 py-1.5 tabular-nums">
                  <span>
                    {row.displayName} <span className="text-ink-muted">· {t('images', { count: row.images })}</span>
                  </span>
                  <span>{eur(row.eur)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-2">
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
      </div>
    </section>
  );
}
