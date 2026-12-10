'use client';

import { useQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ApiError, FormError, apiFetch } from '@ellie/ui';
import { ADMIN_CLOUD_CHECK_API, CLOUD_CHECK_TOLERANCE, type CloudCheckDto } from '../contracts';

/** The last 12 UTC months, newest first ("2026-12"). */
function recentMonths(now = new Date()): string[] {
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    return d.toISOString().slice(0, 7);
  });
}

/** Admin → Cloud: a month's calculated cloud costs against Google's bill (read-only). */
export function AdminCloudCheck() {
  const t = useTranslations('admin.cloud.check');
  const format = useFormatter();
  const months = useMemo(() => recentMonths(), []);
  const [month, setMonth] = useState(months[1] ?? months[0]!);
  const check = useQuery({ queryKey: ['admin', 'cloud-check', month], queryFn: () => apiFetch<CloudCheckDto>(`${ADMIN_CLOUD_CHECK_API}?month=${month}`) });
  const data = check.data;
  const eur = (v: number | null) => (v === null ? '—' : format.number(v, { style: 'currency', currency: 'EUR' }));
  const pct = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${format.number(v, { style: 'percent', maximumFractionDigits: 0 })}`);
  const amount = (v: number, digits = 1) => format.number(v, { maximumFractionDigits: v < 1 ? 3 : digits });
  const monthName = (m: string) => format.dateTime(new Date(`${m}-01T00:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const alerts = data?.services.filter((s) => s.alert) ?? [];

  return (
    <section className="flex flex-col gap-4" aria-labelledby="cloud-check-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-3xl">
          <h2 id="cloud-check-title" className="text-lg font-semibold">
            {t('title')}
          </h2>
          <p className="text-sm text-ink-muted">{t('intro', { tolerance: CLOUD_CHECK_TOLERANCE * 100 })}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-ink-muted">{t('month')}</span>
          <select value={month} onChange={(e) => setMonth(e.target.value)} className="h-9 rounded-full bg-surface px-3 ring-1 ring-line">
            {months.map((m) => (
              <option key={m} value={m}>
                {monthName(m)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {check.isError ? <FormError message={check.error instanceof ApiError ? check.error.message : String(check.error)} /> : null}

      {data ? (
        <>
          {data.notice === 'no-export' ? (
            <div role="note" className="max-w-3xl rounded-[var(--radius-panel)] bg-surface p-4 text-sm ring-1 ring-line">
              <p className="font-medium">{t('noExport.title')}</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-muted">
                {(['1', '2', '3', '4', '5'] as const).map((step) => (
                  <li key={step}>{t(`noExport.steps.${step}`)}</li>
                ))}
              </ol>
            </div>
          ) : null}
          {data.notice === 'no-bill' ? <p className="max-w-3xl text-sm text-ink-muted">{t('noBill', { month: monthName(data.month) })}</p> : null}
          {data.notice === null && !data.settled ? <p className="max-w-3xl text-sm text-ink-muted">{t('notSettled')}</p> : null}

          {alerts.map((s) => (
            <p key={s.group} role="alert" className="max-w-3xl rounded-[var(--radius-panel)] bg-danger/10 px-4 py-3 text-sm text-danger ring-1 ring-danger/30">
              {t(`alert.${s.alert!}`, { group: t(`groups.${s.group}`), difference: format.number(Math.abs(s.difference ?? 0), { style: 'percent', maximumFractionDigits: 0 }), tolerance: CLOUD_CHECK_TOLERANCE * 100 })}{' '}
              <Link href="/admin/plans" className="font-medium underline">
                {t('alert.adjust')}
              </Link>
            </p>
          ))}

          <div className="overflow-x-auto rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
            <table className="w-full min-w-[44rem] text-sm tabular-nums">
              <caption className="sr-only">{t('services.caption')}</caption>
              <thead className="text-left text-xs text-ink-muted">
                <tr className="border-b border-line">
                  <th scope="col" className="px-3 py-2 font-medium">{t('services.group')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('services.bill')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('services.calculated')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('services.difference')}</th>
                  <th scope="col" className="px-3 py-2 font-medium">{t('services.compared')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.services.map((s) => (
                  <tr key={s.group}>
                    <td className="px-3 py-2">
                      <span className="block font-medium">{t(`groups.${s.group}`)}</span>
                      {s.services.length > 0 ? <span className="block text-xs text-ink-muted">{s.services.join(', ')}</span> : null}
                    </td>
                    <td className="px-3 py-2 text-right">{eur(s.billEur)}</td>
                    <td className="px-3 py-2 text-right">{eur(s.calculatedEur)}</td>
                    <td className={`px-3 py-2 text-right ${s.alert ? 'font-medium text-danger' : ''}`}>{pct(s.difference)}</td>
                    <td className="px-3 py-2 text-xs text-ink-muted">{t(`kinds.${s.kind}`)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-line font-medium">
                <tr>
                  <th scope="row" className="px-3 py-2 text-left">{t('services.total')}</th>
                  <td className="px-3 py-2 text-right">{data.notice ? '—' : eur(data.totals.billEur)}</td>
                  <td className="px-3 py-2 text-right">{eur(data.totals.calculatedEur)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>

          <h3 className="mt-2 font-semibold">{t('userGroups.title')}</h3>
          <div className="overflow-x-auto rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
            <table className="w-full min-w-[40rem] text-sm tabular-nums">
              <thead className="text-left text-xs text-ink-muted">
                <tr className="border-b border-line">
                  <th scope="col" className="px-3 py-2 font-medium">{t('userGroups.group')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('userGroups.users')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('usage.storage')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('usage.egress')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('usage.compute')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('usage.calculated')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.groups.map((g) => (
                  <tr key={g.group}>
                    <th scope="row" className="px-3 py-2 text-left font-medium">{t(`userGroups.${g.group}`)}</th>
                    <td className="px-3 py-2 text-right">{g.users}</td>
                    <td className="px-3 py-2 text-right">{amount(g.storageGibDays)}</td>
                    <td className="px-3 py-2 text-right">{amount(g.egressGib)}</td>
                    <td className="px-3 py-2 text-right">{amount(g.computeMinutes)}</td>
                    <td className="px-3 py-2 text-right">{eur(g.calculatedEur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="mt-2 font-semibold">{t('customers.title')}</h3>
          {data.customers.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('customers.none')}</p>
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
              <table className="w-full min-w-[52rem] text-sm tabular-nums">
                <thead className="text-left text-xs text-ink-muted">
                  <tr className="border-b border-line">
                    <th scope="col" className="px-3 py-2 font-medium">{t('customers.customer')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('usage.storage')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('usage.egress')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('usage.compute')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('usage.calculated')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('customers.charged')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('customers.platform')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.customers.map((c) => (
                    <tr key={c.userId}>
                      <td className="px-3 py-2">
                        <span className="block font-medium">{c.name ?? c.userId}</span>
                        {c.email ? <span className="block text-xs text-ink-muted">{c.email}</span> : null}
                      </td>
                      <td className="px-3 py-2 text-right">{amount(c.storageGibDays)}</td>
                      <td className="px-3 py-2 text-right">{amount(c.egressGib)}</td>
                      <td className="px-3 py-2 text-right">{amount(c.computeMinutes)}</td>
                      <td className="px-3 py-2 text-right">{eur(c.calculatedEur)}</td>
                      <td className="px-3 py-2 text-right">{eur(c.chargedCloudEur)}</td>
                      <td className="px-3 py-2 text-right">{eur(c.platformEur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-ink-muted">{t('note')}</p>
        </>
      ) : null}
    </section>
  );
}
