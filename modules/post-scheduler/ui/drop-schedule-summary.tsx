'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { entryInProgress, type DailyRunDto } from '@ellie/mod-daily/contracts';
import { SCHEDULE_DAY_OFFSET } from '../contracts';
import { useSchedulerStatus } from './scheduled-post-status';

/**
 * One line above the drop: how many posts are ready, which day they go to, how many are in TikTok
 * ("Today’s drop: 25 posts ready · for Wed 10 Dec · 0 of 25 scheduled"). The same numbers as the
 * extension's popup.
 */
export function DropScheduleSummary({ run }: { run: DailyRunDto }) {
  const t = useTranslations('postScheduler.summary');
  const format = useFormatter();
  const status = useSchedulerStatus();
  if (run.status === 'skipped' || run.entries.length === 0) return null;
  const total = run.entries.filter((e) => e.status !== 'failed' && e.status !== 'skipped').length;
  const making = run.entries.filter(entryInProgress).length;
  const posts = status.data?.runId === run.id ? status.data.posts : [];
  const inTikTok = posts.filter((p) => p.status === 'scheduled' || p.status === 'draft').length;
  const needsCheck = posts.filter((p) => p.status === 'failed' || p.status === 'unconfirmed').length;
  // Noon UTC of the drop's date + offset: the calendar day, whatever the viewer's time zone.
  const [y, m, d] = run.runDate.split('-').map(Number) as [number, number, number];
  const planDay = format.dateTime(new Date(Date.UTC(y, m - 1, d + SCHEDULE_DAY_OFFSET, 12)), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <p className="rounded-[var(--radius-control)] bg-backdrop px-4 py-3 text-sm">
      <span className="font-medium">{making > 0 ? t('making', { ready: total - making, total }) : t('ready', { total })}</span>
      {' · '}
      {t('planDay', { day: planDay })}
      {' · '}
      {t('inTikTok', { done: inTikTok, total })}
      {needsCheck > 0 ? <span className="text-danger"> · {t('needsCheck', { count: needsCheck })}</span> : null}
    </p>
  );
}
