import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { SessionUser } from '@ellie/mod-auth/contracts';
import { Button, Frame916 } from '@ellie/ui';

const STEPS = [
  { key: 'product', href: '/products' },
  { key: 'template', href: '/studio/image' },
  { key: 'generate', href: '/media' },
] as const;

/** Dashboard landing. Data-driven panels (credits, real recent items) plug in during later phases. */
export function DashboardPage({ user }: { user: Pick<SessionUser, 'name'> }) {
  const t = useTranslations('dashboard');
  const firstName = user.name.split(' ')[0] ?? user.name;

  return (
    <div className="flex flex-col gap-14">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-[clamp(2rem,4vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em]">
          {t('greeting', { name: firstName })}
        </h1>
        <p className="text-lg text-ink-muted">{t('intro')}</p>
      </header>

      <section aria-labelledby="getting-started" className="flex flex-col gap-6">
        <h2 id="getting-started" className="font-display text-xl font-semibold">
          {t('gettingStarted.title')}
        </h2>
        <ol className="grid gap-px overflow-hidden rounded-[var(--radius-panel)] bg-line ring-1 ring-line md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.key} className="flex flex-col gap-3 bg-surface p-6">
              <span className="font-display text-3xl font-semibold text-cyc" aria-hidden>
                {index + 1}
              </span>
              <h3 className="font-semibold">{t(`gettingStarted.steps.${step.key}.title`)}</h3>
              <p className="flex-1 text-sm text-ink-muted">{t(`gettingStarted.steps.${step.key}.body`)}</p>
              <Button asChild variant={index === 0 ? 'primary' : 'secondary'} size="sm" className="self-start">
                <Link href={step.href}>{t(`gettingStarted.steps.${step.key}.cta`)}</Link>
              </Button>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="recent" className="flex flex-col gap-6">
        <h2 id="recent" className="font-display text-xl font-semibold">
          {t('recent.title')}
        </h2>
        <div className="flex items-end gap-4">
          {[0, 1, 2, 3].map((i) => (
            <Frame916
              key={i}
              guides={i === 0}
              className="w-28 border border-dashed border-ink-muted/40 bg-transparent ring-0 sm:w-32"
            />
          ))}
          <p className="ml-2 max-w-xs self-center text-sm text-ink-muted">{t('recent.empty')}</p>
        </div>
      </section>
    </div>
  );
}
