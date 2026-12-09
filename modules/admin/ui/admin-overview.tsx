'use client';

import { useQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { StackedBarChart, apiFetch, cn } from '@ellie/ui';
import { ADMIN_API, type AdminOverviewDto } from '../contracts';

/** Chart colours validated for colour-vision deficiency and contrast (dataviz validator). */
const SERIES = { succeeded: '#0D9488', failed: '#B42318' } as const;

export function AdminOverview() {
  const t = useTranslations('admin.overview');
  const format = useFormatter();
  const [days, setDays] = useState(7);
  const overview = useQuery({ queryKey: ['admin', 'overview', days], queryFn: () => apiFetch<AdminOverviewDto>(`${ADMIN_API}/overview?days=${days}`) });
  const data = overview.data;
  const pct = (v: number | null) => (v === null ? '—' : format.number(v, { style: 'percent', maximumFractionDigits: 1 }));
  const secs = (ms: number | null) => (ms === null ? '—' : `${format.number(ms / 1000, { maximumFractionDigits: 1 })} s`);
  const usd = (v: number | null) => (v === null ? '—' : format.number(v, { style: 'currency', currency: 'USD' }));

  return (
    <div className="flex flex-col gap-10">
      <label className="flex items-center gap-2 self-start text-sm">
        <span className="text-ink-muted">{t('period')}</span>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-9 rounded-full bg-surface px-3 ring-1 ring-line">
          {[7, 30, 90].map((d) => (
            <option key={d} value={d}>
              {t('days', { days: d })}
            </option>
          ))}
        </select>
      </label>

      {data ? (
        <>
          <section className="grid gap-px overflow-hidden rounded-[var(--radius-panel)] bg-line ring-1 ring-line sm:grid-cols-2 lg:grid-cols-4">
            <Tile label={t('tiles.images')} value={format.number(data.images.succeeded)} />
            <Tile label={t('tiles.failed')} value={format.number(data.images.failed)} />
            <Tile label={t('tiles.successRate')} value={pct(data.images.successRate)} note={data.uncertainAttempts > 0 ? t('tiles.uncertain', { count: data.uncertainAttempts }) : undefined} />
            <Tile label={t('tiles.p95')} value={secs(data.images.p95Ms)} />
            <Tile label={t('tiles.cost')} value={usd(data.estimatedProviderCostUsd)} note={data.estimatedProviderCostUsd === null ? t('tiles.costHint') : undefined} />
            <Tile label={t('tiles.credits')} value={format.number(data.credits.captured)} />
            <Tile
              label={t('tiles.mrr')}
              value={data.mrr.length ? data.mrr.map((m) => format.number(m.cents / 100, { style: 'currency', currency: m.currency.toUpperCase() })).join(' + ') : '—'}
            />
            <Tile label={t('tiles.users')} value={format.number(data.users.total)} note={t('tiles.newUsers', { count: data.users.new })} />
          </section>

          <DailyChart data={data} />

          <section className="flex flex-col gap-3">
            <h2 className="font-display text-lg font-semibold">{t('models')}</h2>
            <Table
              head={[t('columns.model'), t('columns.attempts'), t('columns.success'), t('columns.uncertain'), t('columns.avg'), t('columns.p95'), t('columns.cost')]}
              rows={data.models.map((m) => [m.displayName, format.number(m.attempts), pct(m.successRate), format.number(m.uncertain), secs(m.avgDurationMs), secs(m.p95DurationMs), usd(m.estimatedCostUsd)])}
              empty={t('noData')}
            />
          </section>

          <div className="grid gap-10 md:grid-cols-2">
            <section className="flex flex-col gap-3">
              <h2 className="font-display text-lg font-semibold">{t('errors')}</h2>
              <Table head={[t('columns.code'), t('columns.count')]} rows={data.errors.map((e) => [e.code, format.number(e.count)])} empty="—" />
            </section>
            <section className="flex flex-col gap-3">
              <h2 className="font-display text-lg font-semibold">{t('subscriptions')}</h2>
              <Table
                head={[t('columns.plan'), t('columns.status'), t('columns.count')]}
                rows={data.subscriptions.map((s) => [s.planKey ?? '—', s.status, format.number(s.count)])}
                empty={t('noSubscriptions')}
              />
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col gap-1 bg-surface p-5">
      <span className="text-sm text-ink-muted">{label}</span>
      <span className="font-display text-2xl font-semibold tabular-nums">{value}</span>
      {note ? <span className="text-xs text-ink-muted">{note}</span> : null}
    </div>
  );
}

/** Stacked daily bars (succeeded + failed) with tooltip, legend and table view (`StackedBarChart`). */
function DailyChart({ data }: { data: AdminOverviewDto }) {
  const t = useTranslations('admin.overview');
  return (
    <StackedBarChart
      title={t('daily')}
      barHeading={t('columns.day')}
      emptyText={t('noData')}
      series={[
        { key: 'succeeded', label: t('succeeded'), color: SERIES.succeeded },
        { key: 'failed', label: t('failed'), color: SERIES.failed },
      ]}
      bars={data.daily.map((d) => ({ key: d.day, label: d.day, values: { succeeded: d.succeeded, failed: d.failed } }))}
    />
  );
}

export function Table({ head, rows, empty }: { head: string[]; rows: (string | number)[][]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-ink-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-ink-muted">
            {head.map((h, i) => (
              <th key={h} className={cn('px-4 py-2.5 font-medium', i > 0 && 'text-right')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-b border-line last:border-0">
              {row.map((cell, i) => (
                <td key={i} className={cn('px-4 py-2.5 tabular-nums', i > 0 && 'text-right')}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
