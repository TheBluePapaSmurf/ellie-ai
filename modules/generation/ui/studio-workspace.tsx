'use client';

import { Clapperboard, GalleryHorizontalEnd, Image as ImageIcon, Layers, MessageCircle, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { cn } from '@ellie/ui';

const TOOLS = [
  { key: 'image', href: '/studio/image', icon: ImageIcon, available: true },
  { key: 'carousel', href: '/studio/carousel', icon: GalleryHorizontalEnd, available: true },
  { key: 'chat', href: '/studio/chat', icon: MessageCircle, available: true },
  { key: 'bulk', href: '/studio/bulk', icon: Layers, available: true },
  { key: 'avatar', href: '/studio/avatar', icon: UserRound, available: true },
  { key: 'video', href: '/studio/video', icon: Clapperboard, available: false },
] as const;

/**
 * Studio layout: settings on the left, the generation large in the middle, the prompt bar at
 * the bottom. On large screens it fills the window below the top bar and only the panel and the
 * stage scroll; on small screens everything stacks.
 */
export function StudioWorkspace({ title, panel, stage, promptBar }: { title: string; panel: ReactNode; stage: ReactNode; promptBar: ReactNode }) {
  return (
    <div className="flex flex-col gap-8 lg:fixed lg:inset-x-0 lg:top-16 lg:bottom-0 lg:grid lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)] lg:gap-0">
      <aside aria-label={title} className="flex flex-col gap-5 lg:overflow-y-auto lg:border-r lg:border-line lg:bg-surface lg:px-5 lg:py-6">
        <h1 className="font-display text-2xl font-semibold tracking-[-0.02em]">{title}</h1>
        <StudioToolTabs />
        {panel}
      </aside>
      <section className="flex min-h-0 flex-col gap-4 lg:px-6 lg:pt-6 lg:pb-5">
        <div className="min-h-[50vh] flex-1 lg:min-h-0">{stage}</div>
        <div className="sticky bottom-3 z-10 mx-auto w-full max-w-3xl lg:static">{promptBar}</div>
      </section>
    </div>
  );
}

function StudioToolTabs() {
  const t = useTranslations('generation.studio.tools');
  const pathname = usePathname();
  return (
    <nav aria-label={t('label')} className="grid grid-cols-3 gap-2">
      {TOOLS.map(({ key, href, icon: Icon, available }) => {
        const active = pathname === href;
        const className = cn(
          'flex h-10 items-center justify-center gap-1.5 rounded-[var(--radius-control)] px-1 text-sm font-medium ring-1 transition-colors',
          active ? 'bg-cyc-soft text-ink ring-2 ring-cyc' : 'text-ink-muted ring-line hover:text-ink hover:ring-ink-muted/50',
          !available && 'cursor-not-allowed opacity-60 hover:text-ink-muted hover:ring-line',
        );
        return available ? (
          <Link key={key} href={href} aria-current={active ? 'page' : undefined} className={className}>
            <Icon aria-hidden className="size-4" />
            {t(key)}
          </Link>
        ) : (
          <span key={key} aria-disabled className={className} title={t('soon')}>
            <Icon aria-hidden className="size-4" />
            {t(key)}
          </span>
        );
      })}
    </nav>
  );
}
