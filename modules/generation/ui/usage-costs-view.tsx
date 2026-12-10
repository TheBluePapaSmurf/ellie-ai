'use client';

import { Info } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { cn } from '@ellie/ui';
import type { UsageCostsDto, UsageDayDto } from '../contracts';
import { costCards, dayCostLines, type CostCard, type CostLine } from './usage-costs';

type ExplainKey = 'ai' | 'storage' | 'egress' | 'compute' | 'platform';

/** An "i" that opens a short explanation (click or keyboard; the text stays in the page for screen readers). */
export function InfoTip(props: { topic: ExplainKey; label: string }) {
  const t = useTranslations('generation.usage.costs');
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-label={t('explainLabel', { kind: props.label })}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        onBlur={() => setOpen(false)}
        className="inline-flex size-5 items-center justify-center rounded-full text-ink-muted hover:text-ink focus-visible:text-ink"
      >
        <Info aria-hidden className="size-3.5" />
      </button>
      <span
        id={id}
        role="note"
        className={cn(
          'absolute top-6 left-1/2 z-10 w-60 -translate-x-1/2 rounded-[var(--radius-control)] bg-ink px-3 py-2 text-xs font-normal text-surface shadow-lg',
          !open && 'sr-only',
        )}
      >
        {t(`explain.${props.topic}`)}
      </span>
    </span>
  );
}

/** The four cards on top of a custom plan's account page. */
export function CostCards(props: { costs: UsageCostsDto; month: string }) {
  const t = useTranslations('generation.usage.costs');
  const format = useFormatter();
  const eur = (value: number) => format.number(value, { style: 'currency', currency: 'EUR' });

  const body = (card: CostCard) => {
    switch (card.key) {
      case 'ai':
        return card.heldEur > 0 ? t('cards.held', { amount: eur(card.heldEur) }) : t('cards.aiNote');
      case 'cloud':
        return null;
      case 'platform':
        return card.eur === null ? t('cards.platformNone') : card.days < card.daysInMonth ? t('cards.platformProrated', { days: card.days, total: card.daysInMonth }) : t('cards.platformNote');
      case 'total':
        return card.capEur === null
          ? t('cards.noCap')
          : card.remainingEur === null
            ? t('cards.cap', { cap: eur(card.capEur) })
            : t('cards.remaining', { remaining: eur(card.remainingEur), cap: eur(card.capEur) });
    }
  };
  const topic: Record<CostCard['key'], ExplainKey | null> = { ai: 'ai', cloud: null, platform: 'platform', total: null };

  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {costCards(props.costs).map((card) => {
        const title = t(`cards.${card.key}`, { month: props.month });
        const explain = topic[card.key];
        return (
          <li key={card.key} className={cn('flex flex-col gap-1.5 rounded-[var(--radius-panel)] bg-surface p-4 ring-1 ring-line', card.key === 'total' && 'ring-2 ring-cyc/40')}>
            <span className="flex items-center gap-1 text-sm font-semibold text-ink-muted">
              {title}
              {explain ? <InfoTip topic={explain} label={title} /> : null}
            </span>
            <span className="font-display text-2xl font-semibold tabular-nums">{card.eur === null ? '–' : eur(card.eur)}</span>
            {card.key === 'total' && card.share !== null ? (
              <span className="h-1.5 overflow-hidden rounded-full bg-backdrop" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(card.share * 100)} aria-label={t('cards.capLabel')}>
                <span className={cn('block h-full', card.share >= 0.9 ? 'bg-danger' : 'bg-cyc')} style={{ width: `${card.share * 100}%` }} />
              </span>
            ) : null}
            {card.key === 'cloud' ? (
              <ul className="flex flex-col text-xs text-ink-muted tabular-nums">
                {card.parts.map((part) => (
                  <li key={part.kind} className="flex items-center justify-between gap-2">
                    <span className="flex items-center">
                      {t(`kinds.${part.kind}`)}
                      <InfoTip topic={part.kind} label={t(`kinds.${part.kind}`)} />
                    </span>
                    <span>{eur(part.eur)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-xs text-ink-muted tabular-nums">{body(card)}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A day's costs per kind: usage and amount, then the day's total. */
export function DayCosts(props: { day: UsageDayDto }) {
  const t = useTranslations('generation.usage.costs');
  const format = useFormatter();
  const eur = (value: number) => format.number(value, { style: 'currency', currency: 'EUR' });
  const gb = (value: number) => format.number(value, { maximumFractionDigits: value < 0.1 ? 3 : 1 });
  const { lines, totalEur } = dayCostLines(props.day);
  if (lines.length === 0) return null;
  const usage = (line: CostLine) => {
    switch (line.kind) {
      case 'ai':
        return `${t('images', { count: line.images })}, ${t('tokens', { count: line.inputTokens + line.outputTokens })}`;
      case 'storage':
      case 'egress':
        return t('gb', { value: gb(line.gib) });
      case 'compute':
        return t('minutes', { value: format.number(line.minutes, { maximumFractionDigits: line.minutes < 10 ? 1 : 0 }) });
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs font-semibold text-ink-muted">{t('dayTitle')}</h3>
      <ul className="flex flex-col divide-y divide-line">
        {lines.map((line) => (
          <li key={line.kind} className="flex flex-wrap items-center justify-between gap-x-4 py-1.5">
            <span className="flex items-center gap-1">
              {t(`kinds.${line.kind}`)}
              <InfoTip topic={line.kind} label={t(`kinds.${line.kind}`)} />
              <span className="text-ink-muted">· {usage(line)}</span>
            </span>
            <span>{eur(line.eur)}</span>
          </li>
        ))}
        <li className="flex justify-between gap-4 py-1.5 font-semibold">
          <span>{t('dayTotal')}</span>
          <span>{eur(totalEur)}</span>
        </li>
      </ul>
    </div>
  );
}
