'use client';

import { useQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { apiFetch, cn } from '@ellie/ui';
import { POST_SCHEDULER_API, type ScheduledPostDto, type SchedulerStatusDto } from '../contracts';

export const SCHEDULER_STATUS_KEY = ['post-scheduler', 'status'] as const;

/** The scheduler's view of the current drop (refreshes while the extension works through it). */
export function useSchedulerStatus() {
  return useQuery({
    queryKey: SCHEDULER_STATUS_KEY,
    queryFn: () => apiFetch<SchedulerStatusDto>(`${POST_SCHEDULER_API}/status`),
    refetchInterval: (query) => (query.state.data?.posts.some((p) => p.status === 'waiting' || p.status === 'claimed') ? 15_000 : 60_000),
  });
}

/** One Daily Drop post's TikTok status: scheduled at…, being scheduled, or why it wasn't. */
export function ScheduledPostStatus({ entryId }: { entryId: string }) {
  const t = useTranslations('postScheduler.status');
  const format = useFormatter();
  const status = useSchedulerStatus();
  const post: ScheduledPostDto | undefined = status.data?.posts.find((p) => p.entryId === entryId);
  if (!post) return null;
  const time = format.dateTime(new Date(post.scheduledAt), { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const tone = post.status === 'scheduled' ? 'bg-cyc/15 text-cyc-strong' : post.status === 'draft' ? 'bg-backdrop text-ink' : post.status === 'unconfirmed' ? 'bg-danger-soft text-ink' : post.status === 'failed' || post.status === 'expired' ? 'bg-danger/10 text-danger' : 'bg-backdrop text-ink-muted';
  return (
    <div className="flex flex-col gap-1">
      <span className={cn('self-start rounded-full px-2.5 py-0.5 text-xs font-medium', tone)}>
        {t(post.status, { time })}
        {post.status === 'scheduled' && post.productLinked === false ? ` · ${t('noProductLink')}` : ''}
      </span>
      {(post.status === 'failed' || post.status === 'skipped' || post.status === 'waiting' || post.status === 'draft' || post.status === 'unconfirmed') && post.error ? (
        <span className="text-xs text-ink-muted">{post.error}</span>
      ) : null}
      {(post.status === 'scheduled' || post.status === 'draft') && post.music ? <span className="text-xs text-ink-muted">♪ {post.music}</span> : null}
    </div>
  );
}
