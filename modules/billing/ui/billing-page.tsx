'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CREDITS_API, CREDITS_QUERY_KEY, type CreditBalanceDto } from '@ellie/mod-credits/contracts';
import { ApiError, Button, FormError, apiFetch, cn } from '@ellie/ui';
import { ACTIVE_STATUSES, BILLING_API, USAGE_INVOICES_API, type BillingOverviewDto, type PlanDto, type RedirectDto, type UsageInvoiceDto } from '../contracts';

export interface BillingPageProps {
  /** Usage card of a custom plan (custom-plans module, plugged in by the page); shown instead of credits and plans. */
  customPlan?: ReactNode;
  /** Extra account sections plugged in by the page (e.g. the Chrome extension download); shown for every funding type. */
  extras?: ReactNode;
  /** Usage per day (generation module, plugged in by the page); shown for every funding type. */
  usage?: ReactNode;
}

/** Account → plan and credits. Payments happen on Stripe's hosted pages (Checkout, Customer Portal). */
export function BillingPage({ customPlan, extras, usage }: BillingPageProps = {}) {
  const t = useTranslations('billing');
  const format = useFormatter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const returnedFromCheckout = params.get('checkout');

  const overview = useQuery({
    queryKey: ['billing'],
    queryFn: () => apiFetch<BillingOverviewDto>(BILLING_API),
    // After checkout, credits arrive by webhook: poll briefly until the plan shows up.
    refetchInterval: (q) => (returnedFromCheckout === 'success' && q.state.data?.subscription.status === 'none' ? 2000 : false),
  });
  const credits = useQuery({
    queryKey: CREDITS_QUERY_KEY,
    queryFn: () => apiFetch<CreditBalanceDto>(CREDITS_API),
    refetchInterval: returnedFromCheckout === 'success' ? 3000 : false,
  });
  const [error, setError] = useState<string | null>(null);

  // Back from Stripe Checkout: confirm the session now, so plan and credits show at once (the webhook
  // remains the fallback, e.g. when the tab was closed before the redirect).
  const sessionId = returnedFromCheckout === 'success' ? params.get('session_id') : null;
  const confirm = useMutation({
    mutationFn: (id: string) => apiFetch<BillingOverviewDto>(`${BILLING_API}/checkout/confirm`, { method: 'POST', json: { sessionId: id } }),
    onSuccess: (data) => {
      queryClient.setQueryData(['billing'], data);
      void queryClient.invalidateQueries({ queryKey: CREDITS_QUERY_KEY });
    },
  });
  const confirmedSession = useRef<string | null>(null);
  useEffect(() => {
    if (!sessionId || confirmedSession.current === sessionId) return;
    confirmedSession.current = sessionId;
    confirm.mutate(sessionId);
  }, [sessionId, confirm]);
  const active = Boolean(overview.data && ACTIVE_STATUSES.includes(overview.data.subscription.status));
  const successMessage = active ? t('checkoutSuccess') : confirm.isPending ? t('checkoutConfirming') : t('checkoutPending');

  useEffect(() => {
    if (overview.data && ACTIVE_STATUSES.includes(overview.data.subscription.status)) {
      void queryClient.invalidateQueries({ queryKey: CREDITS_QUERY_KEY });
    }
  }, [overview.data, queryClient]);

  const redirect = useMutation({
    mutationFn: (request: { path: 'checkout' | 'portal'; planKey?: string }) =>
      apiFetch<RedirectDto>(`${BILLING_API}/${request.path}`, { method: 'POST', json: request.planKey ? { planKey: request.planKey } : {} }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (e) => setError(e instanceof ApiError ? e.message : String(e)),
  });

  const data = overview.data;
  const sub = data?.subscription;
  const currentPlan = data?.plans.find((p) => p.key === sub?.planKey);
  const subscribed = Boolean(sub && ['active', 'trialing', 'past_due'].includes(sub.status));
  const renewDate = sub?.currentPeriodEnd ? format.dateTime(new Date(sub.currentPeriodEnd), { dateStyle: 'medium' }) : null;

  if (credits.data?.funding === 'custom') {
    return (
      <div className="flex max-w-5xl flex-col gap-10">
        <header className="flex flex-col gap-2">
          <h1 className="font-display text-[clamp(2rem,4vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em]">{t('customTitle')}</h1>
        </header>
        {usage}
        {customPlan}
        {extras}
        <UsageInvoices />
        {subscribed ? <Banner tone="warning">{t('customWithSubscription')}</Banner> : null}
      </div>
    );
  }

  return (
    <div className="flex max-w-5xl flex-col gap-10">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-[clamp(2rem,4vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em]">{t('title')}</h1>
        <p className="text-ink-muted">{t('intro')}</p>
      </header>

      {returnedFromCheckout === 'success' ? <Banner tone="success">{successMessage}</Banner> : null}
      {returnedFromCheckout === 'cancelled' ? <Banner tone="neutral">{t('checkoutCancelled')}</Banner> : null}
      {data && !data.configured ? <Banner tone="neutral">{t('notConfigured')}</Banner> : null}
      {sub?.status === 'past_due' ? <Banner tone="warning">{t('current.pastDue')}</Banner> : null}
      <FormError message={error} />

      <section className="grid gap-6 rounded-[var(--radius-panel)] bg-surface p-6 ring-1 ring-line sm:grid-cols-[1fr_auto] sm:items-center">
        <div className="flex flex-col gap-1.5">
          <p className="font-display text-3xl font-semibold tabular-nums">{t('credits.available', { count: credits.data?.available ?? 0 })}</p>
          {credits.data && credits.data.fromSubscription > 0 ? (
            <p className="text-sm text-ink-muted">
              {renewDate
                ? t('credits.fromSubscription', { count: credits.data.fromSubscription, date: renewDate })
                : t('credits.fromSubscriptionNoDate', { count: credits.data.fromSubscription })}
            </p>
          ) : null}
          {credits.data && credits.data.reserved > 0 ? <p className="text-sm text-ink-muted">{t('credits.held', { count: credits.data.reserved })}</p> : null}
          <p className="text-sm">
            {!sub || sub.status === 'none'
              ? t('current.none')
              : sub.status === 'canceled'
                ? t('current.canceled')
                : sub.cancelAtPeriodEnd && renewDate
                  ? t('current.cancelling', { plan: currentPlan?.name ?? '', date: renewDate })
                  : t('current.active', { plan: currentPlan?.name ?? '' })}
          </p>
        </div>
        {subscribed ? (
          <div className="flex flex-col items-start gap-1.5 sm:items-end">
            <Button variant="secondary" disabled={!data?.configured || redirect.isPending} onClick={() => redirect.mutate({ path: 'portal' })}>
              {t('manage')}
              <ExternalLink aria-hidden className="size-4" />
            </Button>
            <span className="text-xs text-ink-muted">{t('manageHint')}</span>
          </div>
        ) : null}
      </section>

      <p className="-mt-6 text-sm text-ink-muted">{t('credits.expiryNote')}</p>

      {usage}
      {extras}

      <section className="grid gap-4 md:grid-cols-3">
        {data?.plans.map((plan) => (
          <PlanCard
            key={plan.key}
            plan={plan}
            current={subscribed && plan.key === sub?.planKey}
            subscribed={subscribed}
            disabled={!data.configured || redirect.isPending}
            onChoose={() => redirect.mutate(subscribed ? { path: 'portal' } : { path: 'checkout', planKey: plan.key })}
          />
        ))}
      </section>
      {redirect.isPending ? <p role="status" className="text-sm text-ink-muted">{t('redirecting')}</p> : null}
    </div>
  );
}

function PlanCard(props: { plan: PlanDto; current: boolean; subscribed: boolean; disabled: boolean; onChoose: () => void }) {
  const t = useTranslations('billing.plans');
  const format = useFormatter();
  const { plan } = props;
  return (
    <article className={cn('flex flex-col gap-4 rounded-[var(--radius-panel)] bg-surface p-6 ring-1', props.current ? 'ring-2 ring-cyc' : 'ring-line')}>
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-xl font-semibold">{plan.name}</h2>
        <p className="text-sm text-ink-muted">{plan.description}</p>
      </div>
      <p className="flex items-baseline gap-1">
        <span className="font-display text-4xl font-semibold tabular-nums">
          {format.number(plan.priceCents / 100, { style: 'currency', currency: plan.currency.toUpperCase(), maximumFractionDigits: 0 })}
        </span>
        <span className="text-sm text-ink-muted">{t('perMonth')}</span>
      </p>
      <p className="flex items-center gap-2 text-sm">
        <Check aria-hidden className="size-4 text-cyc" />
        {t('credits', { count: format.number(plan.monthlyCredits) })}
      </p>
      <Button className="mt-auto" variant={props.current ? 'secondary' : 'primary'} disabled={props.disabled || props.current} onClick={props.onChoose}>
        {props.current ? t('current') : props.subscribed ? t('change') : t('choose', { plan: plan.name })}
      </Button>
    </article>
  );
}

function Banner({ tone, children }: { tone: 'success' | 'neutral' | 'warning'; children: React.ReactNode }) {
  return (
    <p
      role="status"
      className={cn(
        'rounded-[var(--radius-control)] px-4 py-3 text-sm',
        tone === 'success' && 'bg-cyc-soft text-cyc-strong',
        tone === 'neutral' && 'bg-surface text-ink-muted ring-1 ring-line',
        tone === 'warning' && 'bg-softbox/25 text-ink',
      )}
    >
      {children}
    </p>
  );
}

/** Monthly invoices of a custom plan (newest first), linking to Stripe's hosted invoice. */
function UsageInvoices() {
  const t = useTranslations('billing.usageInvoices');
  const format = useFormatter();
  const invoices = useQuery({ queryKey: ['billing', 'usage-invoices'], queryFn: () => apiFetch<UsageInvoiceDto[]>(USAGE_INVOICES_API) });
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-display text-xl font-semibold">{t('title')}</h2>
      {invoices.data && invoices.data.length === 0 ? <p className="text-sm text-ink-muted">{t('none')}</p> : null}
      <ul className="flex flex-col divide-y divide-line rounded-[var(--radius-panel)] bg-surface px-5 ring-1 ring-line empty:hidden">
        {invoices.data?.map((invoice) => {
          const month = format.dateTime(new Date(new Date(invoice.periodEnd).getTime() - 1), { month: 'long', year: 'numeric', timeZone: 'UTC' });
          return (
            <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm tabular-nums">
              <span className="font-medium">{month}</span>
              <span className="text-ink-muted">{t('images', { count: invoice.images })}</span>
              <span>{format.number(invoice.amountCents / 100, { style: 'currency', currency: 'EUR' })}</span>
              <span className={invoice.status === 'paid' ? 'text-cyc' : 'text-ink-muted'}>{t(`status.${invoice.status}`)}</span>
              {invoice.hostedUrl ? (
                <a href={invoice.hostedUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-cyc hover:underline">
                  {t('open')}
                  <ExternalLink aria-hidden className="size-3.5" />
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-ink-muted">{t('note')}</p>
    </section>
  );
}
