'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@ellie/ui';

const TABS = [
  { key: 'overview', href: '/admin' },
  { key: 'models', href: '/admin/models' },
  { key: 'prompts', href: '/admin/prompts' },
  { key: 'plans', href: '/admin/plans' },
  { key: 'users', href: '/admin/users' },
  { key: 'margin', href: '/admin/margin' },
  { key: 'cloud', href: '/admin/cloud' },
  { key: 'extension', href: '/admin/extension' },
] as const;

export function AdminTabs() {
  const t = useTranslations('admin');
  const pathname = usePathname();
  return (
    <nav aria-label={t('title')} className="flex flex-wrap gap-1 border-b border-line">
      {TABS.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={cn('-mb-px border-b-2 px-3 py-2.5 text-sm font-medium', active ? 'border-cyc text-ink' : 'border-transparent text-ink-muted hover:text-ink')}
          >
            {t(`tabs.${tab.key}`)}
          </Link>
        );
      })}
    </nav>
  );
}
