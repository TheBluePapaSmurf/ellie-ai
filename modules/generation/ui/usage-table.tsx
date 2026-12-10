'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { Fragment, useState, type ReactNode } from 'react';
import { Button, StackedBarChart, apiFetch, cn, type ChartSeries } from '@ellie/ui';
import {
  USAGE_REPORT_API,
  usageReportQueryKey,
  type UsageDayDto,
  type UsageFigures,
  type UsageKindRow,
  type UsageModelRow,
  type UsageReportDto,
} from '../contracts';
import { COST_KINDS } from '../contracts';
import { COST_COLORS, costBars as costKindBars, dayTotalEur } from './usage-costs';
import { CostCards, DayCosts } from './usage-costs-view';

/** Chart colours validated for colour-vision deficiency (dataviz validator, white surface; same as the admin chart). */
const OUTCOME = { succeeded: '#0D9488', failed: '#B42318' } as const;
/**
 * Categorical slots in fixed order (dataviz reference palette, validated adjacent on white). A model
 * keeps its colour by registry position, never by rank; past eight models the rest share neutral grey.
 * Several sit below 3:1 on white: the tooltip, the legend and the table below carry the numbers.
 */
const MODEL_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'] as const;
const OTHER_COLOR = '#8a8f98';
const modelColor = (order: number) => MODEL_COLORS[order] ?? OTHER_COLOR;

const shiftMonth = (month: string, by: number): string => {
  const [year, m] = month.split('-').map(Number) as [number, number];
  const at = new Date(Date.UTC(year, m - 1 + by, 1));
  return at.toISOString().slice(0, 7);
};

/**
 * Account → usage per day of a month: images made (and failed / in progress), what they cost in
 * credits or euros and the tokens behind them. A day opens into a breakdown by kind and model.
 */
export function UsageTable() {
  const t = useTranslations('generation.usage');
  const format = useFormatter();
  const [month, setMonth] = useState<string | undefined>(undefined);
  const [open, setOpen] = useState<string | null>(null);
  const report = useQuery({
    queryKey: usageReportQueryKey(month),
    queryFn: () => apiFetch<UsageReportDto>(month ? `${USAGE_REPORT_API}?month=${month}` : USAGE_REPORT_API),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
  const data = report.data;
  if (!data) return null;

  const current = data.month;
  const thisMonth = new Date().toISOString().slice(0, 7);
  const costs = data.costs;
  const showCredits = data.currencies.includes('credits');
  const showEur = data.currencies.includes('eur');
  const label = format.dateTime(new Date(`${current}-01T00:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const eur = (value: number) => format.number(value, { style: 'currency', currency: 'EUR' });
  const num = (value: number) => format.number(value);
  const go = (by: number) => {
    setOpen(null);
    setMonth(shiftMonth(current, by));
  };
  const columns = 5 + (showCredits ? 1 : 0) + (showEur ? 1 : 0);
  const shortDate = (day: string) => format.dateTime(new Date(`${day}T00:00:00Z`), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const longDate = (day: string) => format.dateTime(new Date(`${day}T00:00:00Z`), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  // Clicking a bar opens that day in the table below.
  const select = (day: string) => {
    setOpen(day);
    requestAnimationFrame(() => document.getElementById(`usage-day-${day}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };
  const chartProps = {
    barHeading: t('columns.day'),
    totalLabel: t('chart.total'),
    legendLabel: t('chart.legend'),
    headingLevel: 'h3' as const,
    axisStart: data.days.length > 0 ? shortDate(data.days[0]!.day) : undefined,
    axisEnd: data.days.length > 0 ? shortDate(data.days.at(-1)!.day) : undefined,
    onSelect: select,
    selectedKey: open,
  };
  const models = [...data.byModel].sort((a, b) => a.order - b.order);
  const modelSeries: ChartSeries[] = models.map((m) => ({ key: m.modelKey, label: m.displayName, color: modelColor(m.order) }));
  const costBars = (pick: (row: UsageModelRow) => number) =>
    data.days.map((day: UsageDayDto) => ({
      key: day.day,
      label: longDate(day.day),
      values: Object.fromEntries(day.byModel.map((row) => [row.modelKey, pick(row)])),
    }));
  /** Euros of a row: with a custom plan's costs, the day's total over every kind (`eurOverride`). */
  const money = (f: UsageFigures, eurOverride?: number) => {
    const amount = eurOverride ?? f.eur;
    return (
      <>
        {showCredits ? <td className="px-3 py-2 text-right">{f.credits > 0 ? <Estimated count={f.estimated}>{num(f.credits)}</Estimated> : <Muted />}</td> : null}
        {showEur ? <td className="px-3 py-2 text-right">{amount > 0 ? <Estimated count={f.estimated}>{eur(amount)}</Estimated> : <Muted />}</td> : null}
      </>
    );
  };
  const tokenCells = (f: UsageFigures) => (
    <>
      <td className="px-3 py-2 text-right">{f.inputTokens > 0 ? num(f.inputTokens) : <Muted />}</td>
      <td className="px-3 py-2 text-right">{f.outputTokens > 0 ? num(f.outputTokens) : <Muted />}</td>
    </>
  );

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="font-display text-xl font-semibold">{t('title')}</h2>
          <p className="text-sm text-ink-muted">{t('intro')}</p>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="secondary"
            aria-label={t('previous')}
            disabled={!data.firstMonth || current <= data.firstMonth || report.isFetching}
            onClick={() => go(-1)}
          >
            <ChevronLeft aria-hidden className="size-4" />
          </Button>
          <span className="min-w-36 text-center text-sm font-semibold capitalize" aria-live="polite">
            {label}
          </span>
          <Button variant="secondary" aria-label={t('next')} disabled={current >= thisMonth || report.isFetching} onClick={() => go(1)}>
            <ChevronRight aria-hidden className="size-4" />
          </Button>
        </div>
      </div>

      {costs ? <CostCards costs={costs} month={label} /> : null}

      {data.byKind.length > 0 ? (
        <ul className="flex flex-wrap gap-2 text-sm">
          {data.byKind.map((row) => (
            <li key={row.kind} className="rounded-full bg-surface px-3 py-1 ring-1 ring-line tabular-nums">
              {t(`kinds.${row.kind}`)} <span className="font-semibold">{num(row.images)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <StackedBarChart
        {...chartProps}
        title={t('chart.images')}
        emptyText={t('chart.empty')}
        series={[
          { key: 'succeeded', label: t('chart.succeeded'), color: OUTCOME.succeeded },
          { key: 'failed', label: t('chart.failed'), color: OUTCOME.failed },
        ]}
        format={num}
        bars={data.days.map((day) => ({ key: day.day, label: longDate(day.day), values: { succeeded: day.images, failed: day.failed } }))}
      />
      {costs ? (
        <>
          <StackedBarChart
            {...chartProps}
            title={t('costs.chart')}
            emptyText={t('chart.noCost')}
            series={COST_KINDS.map((kind) => ({ key: kind, label: t(`costs.kinds.${kind}`), color: COST_COLORS[kind] }))}
            format={eur}
            bars={costKindBars(data.days).map((bar) => ({ ...bar, label: longDate(bar.key) }))}
          />
          <p className="-mt-2 text-sm text-ink-muted">
            {costs.platform
              ? t('costs.platformLine', { month: label, amount: eur(costs.platform.eur) })
              : t('costs.platformNone', { month: label })}
          </p>
        </>
      ) : showEur ? (
        <StackedBarChart {...chartProps} title={t('chart.eur')} emptyText={t('chart.noCost')} series={modelSeries} format={eur} bars={costBars((row) => row.eur)} />
      ) : null}
      {showCredits ? (
        <StackedBarChart
          {...chartProps}
          title={t('chart.credits')}
          emptyText={t('chart.noCost')}
          series={modelSeries}
          format={(value) => t('credits', { count: value })}
          bars={costBars((row) => row.credits)}
        />
      ) : null}

      <div className="overflow-x-auto rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
        <table className={cn('w-full min-w-[36rem] text-sm tabular-nums', report.isFetching && 'opacity-60')}>
          <thead className="text-left text-xs text-ink-muted">
            <tr className="border-b border-line">
              <th scope="col" className="px-3 py-2 font-medium">{t('columns.day')}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.images')}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.failed')}</th>
              {showCredits ? <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.credits')}</th> : null}
              {showEur ? <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.eur')}</th> : null}
              <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.tokensIn')}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.tokensOut')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {[...data.days].reverse().map((day) => {
              const active = day.images + day.failed + day.inProgress > 0 || Boolean(costs && day.cloud);
              const expanded = open === day.day;
              const date = longDate(day.day);
              return (
                <Fragment key={day.day}>
                  <tr id={`usage-day-${day.day}`} className={cn('scroll-mt-24', !active && 'text-ink-muted', expanded && 'bg-backdrop')}>
                    <td className="px-3 py-2">
                      {active ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 font-medium hover:text-cyc"
                          aria-expanded={expanded}
                          onClick={() => setOpen(expanded ? null : day.day)}
                        >
                          <ChevronDown aria-hidden className={cn('size-4 transition-transform', !expanded && '-rotate-90')} />
                          {date}
                        </button>
                      ) : (
                        <span className="pl-5.5">{date}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {day.images > 0 ? num(day.images) : <Muted />}
                      {day.inProgress > 0 ? <span className="ml-1 text-xs text-ink-muted">{t('inProgress', { count: day.inProgress })}</span> : null}
                    </td>
                    <td className="px-3 py-2 text-right">{day.failed > 0 ? num(day.failed) : <Muted />}</td>
                    {money(day, costs ? dayTotalEur(day) : undefined)}
                    {tokenCells(day)}
                  </tr>
                  {expanded ? (
                    <tr className="bg-backdrop">
                      <td colSpan={columns} className="px-3 pb-4">
                        {costs ? (
                          <div className="pb-3 pl-5.5">
                            <DayCosts day={day} />
                          </div>
                        ) : null}
                        <div className="grid gap-4 pl-5.5 md:grid-cols-2">
                          <Breakdown title={t('byKind')} rows={day.byKind.map((r) => ({ key: r.kind, name: t(`kinds.${r.kind}`), ...r }))} showCredits={showCredits} showEur={showEur} />
                          <Breakdown title={t('byModel')} rows={day.byModel.map((r) => ({ key: r.modelKey, name: r.displayName, ...r }))} showCredits={showCredits} showEur={showEur} />
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot className="border-t-2 border-line font-semibold">
            {costs?.platform ? (
              <tr className="font-normal">
                <th scope="row" className="px-3 py-2 text-left font-normal">{t('costs.kinds.platform')}</th>
                <td className="px-3 py-2" colSpan={2} />
                {showCredits ? <td className="px-3 py-2" /> : null}
                <td className="px-3 py-2 text-right">{eur(costs.platform.eur)}</td>
                <td className="px-3 py-2" colSpan={2} />
              </tr>
            ) : null}
            <tr>
              <th scope="row" className="px-3 py-2 text-left">{t('total', { month: label })}</th>
              <td className="px-3 py-2 text-right">{num(data.totals.images)}</td>
              <td className="px-3 py-2 text-right">{num(data.totals.failed)}</td>
              {money(data.totals, costs?.totalEur)}
              {tokenCells(data.totals)}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="text-xs text-ink-muted">{t('note')}</p>
    </section>
  );
}

/** "≈" before an amount when some of its images were priced at an estimate (no token counts). */
function Estimated(props: { count: number; children: ReactNode }) {
  const t = useTranslations('generation.usage');
  if (props.count === 0) return <>{props.children}</>;
  const label = t('estimated', { count: props.count });
  return (
    <span title={label}>
      <span aria-hidden className="mr-0.5 text-ink-muted">≈</span>
      <span className="sr-only">{label}: </span>
      {props.children}
    </span>
  );
}

function Muted() {
  return <span className="text-ink-muted/60">–</span>;
}

type BreakdownRow = (UsageKindRow | UsageModelRow) & { key: string; name: string };

function Breakdown(props: { title: string; rows: BreakdownRow[]; showCredits: boolean; showEur: boolean }) {
  const t = useTranslations('generation.usage');
  const format = useFormatter();
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs font-semibold text-ink-muted">{props.title}</h3>
      <ul className="flex flex-col divide-y divide-line">
        {props.rows.map((row) => (
          <li key={row.key} className="flex flex-wrap justify-between gap-x-4 py-1.5">
            <span>
              {row.name} <span className="text-ink-muted">· {t('images', { count: row.images })}</span>
              {row.failed > 0 ? <span className="text-ink-muted"> · {t('failed', { count: row.failed })}</span> : null}
            </span>
            <span className="flex gap-3">
              {props.showCredits && row.credits > 0 ? <Estimated count={row.estimated}>{t('credits', { count: row.credits })}</Estimated> : null}
              {props.showEur && row.eur > 0 ? <Estimated count={row.estimated}>{format.number(row.eur, { style: 'currency', currency: 'EUR' })}</Estimated> : null}
              {row.inputTokens + row.outputTokens > 0 ? (
                <span className="text-ink-muted">{t('tokens', { input: format.number(row.inputTokens), output: format.number(row.outputTokens) })}</span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
