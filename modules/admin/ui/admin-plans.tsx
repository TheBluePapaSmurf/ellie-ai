'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { MIN_PLAN_MARGIN, planMargin, type AdminPlanDto, type UpdatePlanInput } from '@ellie/mod-billing/contracts';
import { ADMIN_CREDIT_SETTINGS_API, CREDIT_PRICES_QUERY_KEY, type CreditSettingsDto, type CreditSettingsInput } from '@ellie/mod-credits/contracts';
import { ApiError, Button, FormError, apiFetch, cn } from '@ellie/ui';

const API = '/api/admin/plans';

export function AdminPlans() {
  const t = useTranslations('admin.plans');
  const plans = useQuery({ queryKey: ['admin', 'plans'], queryFn: () => apiFetch<AdminPlanDto[]>(API) });
  return (
    <div className="flex flex-col gap-6">
      <CreditValueEditor plans={plans.data ?? []} />
      <p className="text-ink-muted">{t('intro')}</p>
      <div className="grid gap-4 md:grid-cols-3">{plans.data?.map((plan) => <PlanEditor key={plan.key} plan={plan} />)}</div>
    </div>
  );
}

function PlanEditor({ plan }: { plan: AdminPlanDto }) {
  const t = useTranslations('admin.plans');
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState({ price: plan.priceCents / 100, credits: plan.monthlyCredits, enabled: plan.enabled });
  const [status, setStatus] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (input: UpdatePlanInput) => apiFetch<AdminPlanDto>(`${API}/${plan.key}`, { method: 'PATCH', json: input }),
    onSuccess: () => {
      setStatus(t('saved'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'plans'] });
      void queryClient.invalidateQueries({ queryKey: ['billing'] });
    },
    onError: (e) => setStatus(e instanceof ApiError ? e.message : String(e)),
  });

  return (
    <article className="flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line">
      <h2 className="font-display text-lg font-semibold">{plan.name}</h2>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-ink-muted">{t('price')}</span>
        <input type="number" min={1} step={1} value={draft.price} onChange={(e) => setDraft({ ...draft, price: Number(e.target.value) })} className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset tabular-nums" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-ink-muted">{t('credits')}</span>
        <input type="number" min={1} value={draft.credits} onChange={(e) => setDraft({ ...draft, credits: Number(e.target.value) })} className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset tabular-nums" />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} className="size-4 accent-cyc" />
        {t('enabled')}
      </label>
      <p className="text-xs break-all text-ink-muted">
        {t('stripe')}: {plan.stripePriceId ?? t('notSynced')}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() => save.mutate({ priceCents: Math.round(draft.price * 100), monthlyCredits: draft.credits, enabled: draft.enabled })}
        >
          {t('save')}
        </Button>
        {status === t('saved') ? <span role="status" className="text-sm text-cyc">{status}</span> : <FormError message={status} />}
      </div>
    </article>
  );
}

/**
 * What one credit is worth in euros of AI cost (credits = token cost / this value), with the margin
 * each enabled plan keeps at the value typed in. Below 30% shows red.
 */
function CreditValueEditor({ plans }: { plans: AdminPlanDto[] }) {
  const t = useTranslations('admin.plans.creditValue');
  const format = useFormatter();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ['admin', 'credit-settings'], queryFn: () => apiFetch<CreditSettingsDto>(ADMIN_CREDIT_SETTINGS_API) });
  const [value, setValue] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    if (settings.data) setValue(String(settings.data.creditValueEur));
  }, [settings.data]);
  const save = useMutation({
    mutationFn: (input: CreditSettingsInput) => apiFetch<CreditSettingsDto>(ADMIN_CREDIT_SETTINGS_API, { method: 'PATCH', json: input }),
    onSuccess: () => {
      setStatus(t('saved'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'credit-settings'] });
      void queryClient.invalidateQueries({ queryKey: CREDIT_PRICES_QUERY_KEY });
    },
    onError: (e) => setStatus(e instanceof ApiError ? e.message : String(e)),
  });
  const parsed = Number(value);
  const valid = Number.isFinite(parsed) && parsed > 0 && parsed <= 1;
  const pct = (n: number) => format.number(n, { style: 'percent', maximumFractionDigits: 1 });

  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line">
      <h2 className="font-display text-lg font-semibold">{t('title')}</h2>
      <p className="text-sm text-ink-muted">{t('explain')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">{t('label')}</span>
          <input
            type="number"
            min={0.0001}
            step={0.0001}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="h-10 w-40 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset tabular-nums"
          />
        </label>
        <Button size="sm" disabled={!valid || save.isPending} onClick={() => save.mutate({ creditValueEur: parsed })}>
          {t('save')}
        </Button>
        {status === t('saved') ? <span role="status" className="text-sm text-cyc">{status}</span> : <FormError message={status} />}
      </div>
      {valid ? (
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
          {plans
            .filter((plan) => plan.enabled)
            .map((plan) => {
              const margin = planMargin(plan.priceCents, plan.monthlyCredits, parsed);
              return (
                <li key={plan.key} className={cn(margin < MIN_PLAN_MARGIN ? 'font-semibold text-danger' : 'text-ink-muted')}>
                  {t('margin', { plan: plan.name, margin: pct(margin) })}
                </li>
              );
            })}
        </ul>
      ) : null}
      {settings.data ? <p className="text-xs text-ink-muted">{t('fx', { rate: settings.data.fxRate })}</p> : null}
    </section>
  );
}
