'use client';

import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { SessionUser } from '@ellie/mod-auth/contracts';
import { signOutAndLeave } from '@ellie/mod-auth/ui';
import { CreditsBadge } from '@ellie/mod-credits/ui';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, cn } from '@ellie/ui';
import { Wordmark } from './wordmark';

const STUDIO_TOOLS = [
  { key: 'image', href: '/studio/image', available: true },
  { key: 'carousel', href: '/studio/carousel', available: true },
  { key: 'chat', href: '/studio/chat', available: true },
  { key: 'bulk', href: '/studio/bulk', available: true },
  { key: 'avatar', href: '/studio/avatar', available: true },
  { key: 'video', href: '/studio/video', available: false },
] as const;

const LINKS = [
  { key: 'products', href: '/products' },
  { key: 'templates', href: '/templates' },
  { key: 'daily', href: '/daily' },
  { key: 'media', href: '/media' },
] as const;

const navItemClass = (active: boolean) =>
  cn(
    'inline-flex h-9 items-center gap-1 rounded-[var(--radius-control)] px-3 text-sm font-medium transition-colors',
    active ? 'bg-backdrop text-ink' : 'text-ink-muted hover:text-ink',
  );

/** `showDaily`: Daily Drops is for admins and custom-plan customers only. */
export function TopBar({ user, showDaily }: { user: SessionUser; showDaily: boolean }) {
  const t = useTranslations('shell');
  const pathname = usePathname();
  const router = useRouter();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Wordmark />

        <nav aria-label={t('nav.main')} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          <Link href="/dashboard" className={navItemClass(isActive('/dashboard'))}>
            {t('nav.dashboard')}
          </Link>

          <Menu>
            <MenuTrigger className={navItemClass(isActive('/studio'))} aria-label={t('nav.openStudioMenu')}>
              {t('nav.studio')}
              <ChevronDown aria-hidden className="size-4" />
            </MenuTrigger>
            <MenuContent align="start" className="w-72">
              {STUDIO_TOOLS.map((tool) => (
                <MenuItem
                  key={tool.key}
                  disabled={!tool.available}
                  onSelect={() => router.push(tool.href)}
                  className="flex-col gap-0.5"
                >
                  <span className="flex w-full items-center justify-between font-medium">
                    {t(`studio.${tool.key}.title`)}
                    {!tool.available ? (
                      <span className="rounded-full bg-softbox/25 px-2 py-0.5 text-xs font-medium text-ink">
                        {t('studio.comingSoon')}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-ink-muted">{t(`studio.${tool.key}.body`)}</span>
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>

          {LINKS.filter((link) => link.key !== 'daily' || showDaily).map((link) => (
            <Link key={link.key} href={link.href} className={navItemClass(isActive(link.href))}>
              {t(`nav.${link.key}`)}
            </Link>
          ))}

          {user.role === 'admin' ? (
            <Link href="/admin" className={navItemClass(isActive('/admin'))}>
              {t('nav.admin')}
            </Link>
          ) : null}
        </nav>

        <CreditsBadge />

        <Menu>
          <MenuTrigger
            aria-label={t('nav.accountMenu')}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-cyc-soft font-display text-sm font-semibold text-cyc-strong"
          >
            {initials(user.name)}
          </MenuTrigger>
          <MenuContent align="end">
            <MenuLabel>
              <span className="block font-medium">{user.name}</span>
              <span className="block text-ink-muted">{user.email}</span>
            </MenuLabel>
            <MenuSeparator />
            <MenuItem onSelect={() => router.push('/account')}>{t('nav.account')}</MenuItem>
            <MenuItem onSelect={() => void signOutAndLeave()}>{t('nav.signOut')}</MenuItem>
          </MenuContent>
        </Menu>
      </div>
    </header>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')).toUpperCase() || '?';
}
