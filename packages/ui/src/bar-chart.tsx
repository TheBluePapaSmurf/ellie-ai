'use client';

import { useState, type ReactNode } from 'react';
import { cn } from './cn';

export interface ChartSeries {
  key: string;
  label: string;
  /** A validated categorical/status colour; identity is never colour alone (legend + tooltip + table). */
  color: string;
}

export interface ChartBar {
  key: string;
  /** Shown in the tooltip and the table view. */
  label: string;
  /** Value per series key; missing = 0. */
  values: Readonly<Record<string, number>>;
}

export interface StackedBarChartProps {
  title: string;
  /** Bottom to top. */
  series: readonly ChartSeries[];
  bars: readonly ChartBar[];
  /** Formats values in the tooltip and the table view. */
  format?: (value: number) => string;
  /** Labels under the first and the last bar (default: their `label`). */
  axisStart?: string;
  axisEnd?: string;
  /** First column of the table view (e.g. "Day"). */
  barHeading: string;
  totalLabel?: string;
  legendLabel?: string;
  emptyText?: string;
  /** Makes bars clickable (e.g. open that day below). */
  onSelect?: (key: string) => void;
  selectedKey?: string | null;
  /** Extra content on the title row, before the legend. */
  headerExtra?: ReactNode;
  /** Heading level of the title (h3 inside a section that has its own h2). */
  headingLevel?: 'h2' | 'h3';
}

const defaultFormat = (value: number) => String(value);

/**
 * Stacked bars with a 2px gap between segments, a rounded top, a hover tooltip, a legend and an
 * accessible table view. One scale; values are what the series measure (never a second axis).
 */
export function StackedBarChart({
  title,
  series,
  bars,
  format = defaultFormat,
  axisStart,
  axisEnd,
  barHeading,
  totalLabel = 'Total',
  legendLabel = 'Legend',
  emptyText,
  onSelect,
  selectedKey = null,
  headerExtra,
  headingLevel: Heading = 'h2',
}: StackedBarChartProps) {
  const [hover, setHover] = useState<number | null>(null);
  const total = (bar: ChartBar) => series.reduce((sum, s) => sum + (bar.values[s.key] ?? 0), 0);
  const max = Math.max(0, ...bars.map(total));
  const focus = hover ?? (selectedKey ? bars.findIndex((b) => b.key === selectedKey) : -1);
  const shown = focus >= 0 ? bars[focus] : undefined;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Heading className="font-display text-lg font-semibold">{title}</Heading>
        <div className="flex flex-wrap items-center gap-4">
          {headerExtra}
          {series.length > 1 ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-muted" aria-label={legendLabel}>
              {series.map((s) => (
                <li key={s.key} className="flex items-center gap-1.5">
                  <span aria-hidden className="size-2.5 rounded-sm" style={{ background: s.color }} />
                  {s.label}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      {bars.length === 0 || max === 0 ? (
        <p className="rounded-[var(--radius-panel)] bg-surface p-5 text-sm text-ink-muted ring-1 ring-line">{emptyText}</p>
      ) : (
        <div className="relative rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line">
          <div aria-hidden className="flex h-48 items-end gap-0.5 border-b border-line">
            {bars.map((bar, i) => {
              const parts = series.filter((s) => (bar.values[s.key] ?? 0) > 0);
              return (
                <div
                  key={bar.key}
                  className={cn('flex h-full min-w-0 flex-1 flex-col justify-end', onSelect && total(bar) > 0 ? 'cursor-pointer' : 'cursor-default')}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onClick={onSelect && total(bar) > 0 ? () => onSelect(bar.key) : undefined}
                >
                  <div
                    className={cn('mx-auto flex w-full max-w-6 flex-col-reverse gap-0.5', focus >= 0 && focus !== i && 'opacity-50')}
                    style={{ height: `${(total(bar) / max) * 100}%` }}
                  >
                    {parts.map((s, j) => (
                      <div
                        key={s.key}
                        className={cn('min-h-px', j === parts.length - 1 && 'rounded-t-[4px]')}
                        style={{ background: s.color, flexGrow: bar.values[s.key] }}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <div aria-hidden className="mt-2 flex justify-between text-xs text-ink-muted tabular-nums">
            <span>{axisStart ?? bars[0]!.label}</span>
            <span>{axisEnd ?? bars.at(-1)!.label}</span>
          </div>
          {shown ? (
            <div
              role="tooltip"
              className={cn('pointer-events-none absolute top-3 rounded-md bg-ink px-3 py-2 text-xs text-white tabular-nums', focus >= bars.length / 2 ? 'left-4' : 'right-4')}
            >
              <div className="font-medium">{shown.label}</div>
              {series.map((s) =>
                series.length <= 2 || (shown.values[s.key] ?? 0) > 0 ? (
                  <div key={s.key} className="flex items-center gap-1.5">
                    <span aria-hidden className="size-2 rounded-sm" style={{ background: s.color }} />
                    {s.label}: {format(shown.values[s.key] ?? 0)}
                  </div>
                ) : null,
              )}
              {series.length > 2 ? (
                <div className="mt-1 border-t border-white/20 pt-1 font-medium">
                  {totalLabel}: {format(total(shown))}
                </div>
              ) : null}
            </div>
          ) : null}
          <table className="sr-only">
            <caption>{title}</caption>
            <thead>
              <tr>
                <th>{barHeading}</th>
                {series.map((s) => (
                  <th key={s.key}>{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bars.map((bar) => (
                <tr key={bar.key}>
                  <td>{bar.label}</td>
                  {series.map((s) => (
                    <td key={s.key}>{format(bar.values[s.key] ?? 0)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
