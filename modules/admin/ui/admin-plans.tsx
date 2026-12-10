'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { MIN_PLAN_MARGIN, planMargin, type AdminPlanDto, type UpdatePlanInput } from '@ellie/mod-billing/contracts';
import { ADMIN_CLOUD_PRICES_API, CLOUD_PRICE_SOURCES, DEFAULT_CLOUD_PRICES, type CloudPrices, type CloudPricesDto } from '@ellie/mod-cloud-usage/contracts';
import { ADMIN_PLATFORM_FEE_API, type AdminPlatformFeeDto, type PlatformFeeInput } from '@ellie/mod-custom-plans/contracts';
import { ADMIN_CREDIT_SETTINGS_API, CREDIT_PRICES_QUERY_KEY, type CreditSettingsDto, type CreditSettingsInput } from '@ellie/mod-credits/contracts';
import { ApiError, Button, FormError, apiFetch, cn } from '@ellie/ui';

const API = '/api/admin/plans';

export function AdminPlans() {
  const t = useTranslations('admin.plans');
  const plans = useQuery({ queryKey: ['admin', 'plans'], queryFn: () => apiFetch<AdminPlanDto[]>(API) });
  return (
    <div className="flex flex-col gap-6">
      <CreditValueEditor plans={plans.data ?? []} />
      <CloudPricesEditor />
      <PlatformFeeEditor />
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

const CLOUD_PRICE_FIELDS = [
  'storageUsdPerGibMonth',
  'egressUsdPerGib',
  'apiUsdPerVcpuSecond',
  'apiUsdPerGibSecond',
  'workerUsdPerVcpuSecond',
  'workerUsdPerGibSecond',
] as const satisfies readonly (keyof CloudPrices)[];

/**
 * Unit prices (USD) custom-plan customers' cloud usage is booked at, per finished day. Defaults =
 * Google Cloud list prices for europe-west4. A change applies to days not booked yet.
 */
function CloudPricesEditor() {
  const t = useTranslations('admin.plans.cloudPrices');
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: ['admin', 'cloud-prices'],
    queryFn: () => apiFetch<CloudPricesDto>(ADMIN_CLOUD_PRICES_API),
  });
  const [draft, setDraft] = useState<Record<keyof CloudPrices, string> | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    if (settings.data) setDraft(Object.fromEntries(CLOUD_PRICE_FIELDS.map((k) => [k, String(settings.data[k])])) as Record<keyof CloudPrices, string>);
  }, [settings.data]);
  const save = useMutation({
    mutationFn: (input: CloudPrices) => apiFetch<CloudPricesDto>(ADMIN_CLOUD_PRICES_API, { method: 'PATCH', json: input }),
    onSuccess: () => {
      setStatus(t('saved'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'cloud-prices'] });
    },
    onError: (e) => setStatus(e instanceof ApiError ? e.message : String(e)),
  });
  const parsed = draft ? (Object.fromEntries(CLOUD_PRICE_FIELDS.map((k) => [k, Number(draft[k])])) as unknown as CloudPrices) : null;
  const valid = parsed !== null && CLOUD_PRICE_FIELDS.every((k) => draft![k] !== '' && Number.isFinite(parsed[k]) && parsed[k] >= 0 && parsed[k] <= 10);

  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line">
      <h2 className="font-display text-lg font-semibold">{t('title')}</h2>
      <p className="text-sm text-ink-muted">{t('explain')}</p>
      {draft ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {CLOUD_PRICE_FIELDS.map((key) => (
            <label key={key} className="flex flex-col gap-1 text-sm">
              <span className="text-ink-muted">{t(`fields.${key}`)}</span>
              <input
                type="number"
                min={0}
                step="any"
                value={draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset tabular-nums"
              />
              <span className="text-xs text-ink-muted">{t('default', { value: String(DEFAULT_CLOUD_PRICES[key]) })}</span>
            </label>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={!valid || save.isPending} onClick={() => parsed && save.mutate(parsed)}>
          {t('save')}
        </Button>
        {status === t('saved') ? (
          <span role="status" className="text-sm text-cyc">
            {status}
          </span>
        ) : (
          <FormError message={status} />
        )}
      </div>
      <p className="text-xs text-ink-muted">
        {t('sources')}{' '}
        {CLOUD_PRICE_SOURCES.map((url, i) => (
          <span key={url}>
            {i > 0 ? ' · ' : null}
            <a href={url} target="_blank" rel="noreferrer" className="underline">
              {url.replace('https://', '')}
            </a>
          </span>
        ))}
      </p>
    </section>
  );
}

const monthLabel = (format: ReturnType<typeof useFormatter>, month: string): string =>
  format.dateTime(new Date(`${month}-01T00:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });

function PlatformFeeEditor() {
  const t = useTranslations('admin.plans.platformFee');
  const format = useFormatter();
  const queryClient = useQueryClient();
  const fee = useQuery({ queryKey: ['admin', 'platform-fee'], queryFn: () => apiFetch<AdminPlatformFeeDto>(ADMIN_PLATFORM_FEE_API) });
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (fee.data) setDraft(String(fee.data.nextEur));
  }, [fee.data]);
  const save = useMutation({
    mutationFn: (input: PlatformFeeInput) => apiFetch<AdminPlatformFeeDto>(ADMIN_PLATFORM_FEE_API, { method: 'PUT', json: input }),
    onSuccess: (data) => {
      queryClient.setQueryData(['admin', 'platform-fee'], data);
      setStatus({ ok: true, text: t('saved', { month: monthLabel(format, data.nextMonth) }) });
    },
    onError: (e) => setStatus({ ok: false, text: e instanceof ApiError ? e.message : String(e) }),
  });
  const data = fee.data;
  if (!data || draft === null) return null;
  const eur = (amount: number) => format.number(amount, { style: 'currency', currency: 'EUR' });
  const amount = Number(draft.replace(',', '.'));
  const valid = draft.trim() !== '' && Number.isFinite(amount) && amount >= 0 && amount <= 10_000;
  const next = monthLabel(format, data.nextMonth);
  const s = data.suggestion;
  const from = monthLabel(format, s.month);

  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line">
      <h2 className="font-display text-lg font-semibold">{t('title')}</h2>
      <p className="text-sm text-ink-muted">{t('explain')}</p>
      <p className="text-sm tabular-nums">{t('current', { month: monthLabel(format, data.month), amount: eur(data.currentEur) })}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex w-48 flex-col gap-1 text-sm">
          <span className="text-ink-muted">{t('next', { month: next })}</span>
          <input
            inputMode="decimal"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset tabular-nums"
          />
        </label>
        <Button size="sm" disabled={!valid || save.isPending} onClick={() => save.mutate({ amountEur: amount })}>
          {t('save', { month: next })}
        </Button>
        {status?.ok ? (
          <span role="status" className="text-sm text-cyc">
            {status.text}
          </span>
        ) : (
          <FormError message={status && !status.ok ? status.text : draft.trim() !== '' && !valid ? t('invalid') : null} />
        )}
      </div>
      <div className="flex flex-col gap-2 rounded-[var(--radius-control)] bg-backdrop p-4 text-sm">
        <h3 className="font-medium">{t('suggestion.title', { month: from })}</h3>
        {!s.exportConfigured ? (
          <p className="text-ink-muted">{t('suggestion.noExport')}</p>
        ) : s.fixedEur === null ? (
          <p className="text-ink-muted">{t('suggestion.noData', { month: from })}</p>
        ) : (
          <>
            <dl className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 tabular-nums">
              {s.groups.map((g) => (
                <div key={g.group} className="contents">
                  <dt className="text-ink-muted" title={g.services.join(', ')}>
                    {t(`suggestion.groups.${g.group}` as 'suggestion.groups.other')}
                  </dt>
                  <dd className="text-right">{eur(g.costEur)}</dd>
                </div>
              ))}
              <dt className="text-ink-muted">{t('suggestion.workerJobs')}</dt>
              <dd className="text-right">−{eur(s.workerJobsEur)}</dd>
              <dt className="font-medium">{t('suggestion.fixed')}</dt>
              <dd className="text-right font-medium">{eur(s.fixedEur)}</dd>
            </dl>
            <p className="text-ink-muted">{t('suggestion.activeUsers', { count: s.activeUsers })}</p>
            {s.perUserEur === null ? (
              <p className="text-ink-muted">{t('suggestion.noUsers')}</p>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-medium tabular-nums">
                  {t('suggestion.perUser')}: {eur(s.perUserEur)}
                </span>
                <Button size="sm" variant="secondary" disabled={save.isPending} onClick={() => setDraft(String(s.perUserEur))}>
                  {t('suggestion.use', { amount: eur(s.perUserEur), month: next })}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
