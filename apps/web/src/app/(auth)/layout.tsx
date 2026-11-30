import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Frame916 } from '@ellie/ui';
import { Wordmark } from '@/components/wordmark';
import { getSessionUser } from '@/lib/session';

export default async function AuthLayout({ children }: { children: ReactNode }) {
  if (await getSessionUser()) redirect('/dashboard');
  const t = await getTranslations('shell.auth');

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Wordmark href="/login" />
        <main className="flex flex-1 items-center py-12">{children}</main>
      </div>

      {/* The studio: a seamless paper sweep with three frames, the middle one "on set". */}
      <aside
        aria-hidden
        className="relative hidden overflow-hidden bg-gradient-to-b from-surface via-surface to-backdrop lg:flex lg:flex-col lg:items-center lg:justify-center lg:gap-10"
      >
        <div className="flex items-end gap-6">
          <Frame916 className="w-36 opacity-60" />
          <Frame916 guides className="w-56 shadow-[0_30px_60px_-30px_rgba(27,29,42,0.35)]">
            <ProductSilhouette />
          </Frame916>
          <Frame916 className="w-36 opacity-60" />
        </div>
        <p className="max-w-xs text-center text-sm text-ink-muted">{t('heroCaption')}</p>
      </aside>
    </div>
  );
}

/** A serum bottle on a plinth, the kind of product sellers shoot every day. */
function ProductSilhouette() {
  return (
    <svg viewBox="0 0 90 160" className="absolute inset-0 m-auto h-[62%]">
      <ellipse cx="45" cy="150" rx="34" ry="5" fill="#1b1d2a" opacity="0.12" />
      <rect x="31" y="22" width="28" height="14" rx="3" fill="#1b1d2a" />
      <rect x="38" y="6" width="14" height="18" rx="4" fill="#1b1d2a" />
      <rect x="20" y="34" width="50" height="114" rx="12" fill="#0f766e" />
      <rect x="28" y="70" width="34" height="40" rx="3" fill="#d7eeeb" />
      <rect x="25" y="40" width="5" height="96" rx="2.5" fill="#ffffff" opacity="0.35" />
    </svg>
  );
}
