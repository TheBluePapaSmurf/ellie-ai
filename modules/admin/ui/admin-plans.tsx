'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { type AdminPlanDto, type UpdatePlanInput } from '@ellie/mod-billing/contracts';
import { ApiError, Button, FormError, apiFetch } from '@ellie/ui';

const API = '/api/admin/plans';

export function AdminPlans() {
  const t = useTranslations('admin.plans');
  const plans = useQuery({ queryKey: ['admin', 'plans'], queryFn: () => apiFetch<AdminPlanDto[]>(API) });
  return (
    <div className="flex flex-col gap-6">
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
