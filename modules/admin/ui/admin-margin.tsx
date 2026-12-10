'use client';

import { useQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { ApiError, FormError, apiFetch, cn } from '@ellie/ui';
import { ADMIN_MARGIN_API, type MarginReportDto } from '../contracts';

/** Admin → Margin: per customer per UTC day, the real AI + cloud cost against what their use brought in. */
export function AdminMargin() {
  const t = useTranslations('admin.margin');
  const format = useFormatter();
  const [days, setDays] = useState(7);
  const [onlyLow, setOnlyLow] = useState(false);
  const report = useQuery({ queryKey: ['admin', 'margin', days], queryFn: () => apiFetch<MarginReportDto>(`${ADMIN_MARGIN_API}?days=${days}`) });
  const data = report.data;
  const eur = (v: number) => format.number(v, { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: v !== 0 && Math.abs(v) < 1 ? 4 : 2 });
  const pct = (v: number | null) => (v === null ? '—' : format.number(v, { style: 'percent', maximumFractionDigits: 1 }));
  const date = (day: string) => format.dateTime(new Date(`${day}T00:00:00Z`), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const rows = (data?.rows ?? []).filter((r) => !onlyLow || r.low);

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-3xl text-ink-muted">{t('intro')}</p>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-ink-muted">{t('period')}</span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-9 rounded-full bg-surface px-3 ring-1 ring-line">
            {[7, 30, 90].map((d) => (
              <option key={d} value={d}>
                {t('days', { days: d })}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} />
          {t('onlyLow')}
        </label>
        {data ? (
          <span className="tabular-nums text-ink-muted">
            {t('totals', { cost: eur(data.totals.costEur), paid: eur(data.totals.paidEur), margin: pct(data.totals.margin) })}
          </span>
        ) : null}
      </div>
      {report.isError ? <FormError message={report.error instanceof ApiError ? report.error.message : String(report.error)} /> : null}
      {data && rows.length === 0 ? <p className="text-sm text-ink-muted">{t('empty')}</p> : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
          <table className="w-full min-w-[44rem] text-sm tabular-nums">
            <thead className="text-left text-xs text-ink-muted">
              <tr className="border-b border-line">
                <th scope="col" className="px-3 py-2 font-medium">{t('columns.day')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('columns.customer')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.cost')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.paid')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.margin')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('columns.basis')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((row) => (
                <tr key={`${row.userId}-${row.day}`} className={cn(row.low && 'bg-danger/5')}>
                  <td className="px-3 py-2 whitespace-nowrap">{date(row.day)}</td>
                  <td className="px-3 py-2">
                    <span className="block font-medium">{row.name ?? row.userId}</span>
                    {row.email ? <span className="block text-xs text-ink-muted">{row.email}</span> : null}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {row.estimatedCalls > 0 ? (
                      <span title={t('estimated', { count: row.estimatedCalls, calls: row.calls })} className="mr-0.5 text-ink-muted">
                        ≈
                      </span>
                    ) : null}
                    {eur(row.costEur)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {eur(row.paidEur)}
                    {row.credits > 0 ? <span className="block text-xs text-ink-muted">{t('credits', { count: row.credits })}</span> : null}
                  </td>
                  <td className={cn('px-3 py-2 text-right font-medium', row.low && 'text-danger')}>{pct(row.margin)}</td>
                  <td className="px-3 py-2 text-ink-muted">{t(`basis.${row.basis}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="text-xs text-ink-muted">{t('note')}</p>
    </div>
  );
}
