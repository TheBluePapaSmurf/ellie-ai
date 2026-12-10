'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { adminCustomPlanPath, adminUserPlatformFeePath, type AdminCustomPlanDto, type AssignCustomPlanInput, type PlatformFeeInput } from '@ellie/mod-custom-plans/contracts';
import { ApiError, Button, FormError, apiFetch, cn } from '@ellie/ui';
import { ADMIN_OVERCHARGE_API, ADMIN_USERS_API, OVERCHARGE_SINCE, type AdminUserDto, type AdminUsersPageDto, type OverchargeReportDto } from '../contracts';

const USERS_KEY = ['admin', 'users'] as const;

/** Admin → Users: find a registered user and give them (or take away) the custom plan. */
export function AdminUsers() {
  const t = useTranslations('admin.users');
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  // Search as you type, without a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const users = useInfiniteQuery({
    queryKey: [...USERS_KEY, query],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      if (pageParam) params.set('cursor', pageParam);
      return apiFetch<AdminUsersPageDto>(`${ADMIN_USERS_API}?${params.toString()}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = users.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-3xl text-ink-muted">{t('intro')}</p>
      <OverchargeCheck />
      <label className="flex max-w-md flex-col gap-1 text-sm">
        <span className="text-ink-muted">{t('search')}</span>
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('searchPlaceholder')}
          className="h-10 rounded-[var(--radius-control)] bg-surface px-3 ring-1 ring-line ring-inset"
        />
      </label>
      {users.isError ? <FormError message={users.error instanceof ApiError ? users.error.message : String(users.error)} /> : null}
      <ul className="flex flex-col gap-3">
        {rows.map((user) => (
          <UserRow key={user.id} user={user} />
        ))}
      </ul>
      {users.isSuccess && rows.length === 0 ? <p className="text-sm text-ink-muted">{t('empty')}</p> : null}
      {users.hasNextPage ? (
        <Button variant="secondary" size="sm" className="self-start" disabled={users.isFetchingNextPage} onClick={() => void users.fetchNextPage()}>
          {t('more')}
        </Button>
      ) : null}
    </div>
  );
}

/** Custom-plan customers: what they were charged since OVERCHARGE_SINCE versus their tokens. */
function OverchargeCheck() {
  const t = useTranslations('admin.users.overcharge');
  const format = useFormatter();
  const [open, setOpen] = useState(false);
  const report = useQuery({
    queryKey: ['admin', 'overcharge'],
    queryFn: () => apiFetch<OverchargeReportDto>(ADMIN_OVERCHARGE_API),
    enabled: open,
  });
  const since = format.dateTime(new Date(`${OVERCHARGE_SINCE}T00:00:00Z`), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const eur = (value: number) => format.number(value, { style: 'currency', currency: 'EUR' });
  const rows = report.data?.rows ?? [];
  const sum = (pick: (r: (typeof rows)[number]) => number) => Math.round(rows.reduce((s, r) => s + pick(r), 0) * 100) / 100;

  return (
    <section className="flex flex-col gap-3">
      <Button size="sm" variant="secondary" className="self-start" onClick={() => setOpen(!open)}>
        {open ? t('hide') : t('show', { since })}
      </Button>
      {open ? (
        <div className="flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-4 ring-1 ring-line">
          <p className="max-w-3xl text-sm text-ink-muted">{t('intro', { since })}</p>
          {report.isError ? <FormError message={report.error instanceof ApiError ? report.error.message : String(report.error)} /> : null}
          {report.isSuccess && rows.length === 0 ? <p className="text-sm text-ink-muted">{t('none', { since })}</p> : null}
          {rows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead className="text-left text-ink-muted">
                  <tr>
                    <th className="py-2 pr-4 font-medium">{t('customer')}</th>
                    <th className="py-2 pr-4 text-right font-medium">{t('images')}</th>
                    <th className="py-2 pr-4 text-right font-medium">{t('charged')}</th>
                    <th className="py-2 pr-4 text-right font-medium">{t('fair')}</th>
                    <th className="py-2 text-right font-medium">{t('difference')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.userId} className="border-t border-line align-top">
                      <td className="py-2 pr-4">
                        <span className="block font-medium">{row.name ?? row.userId}</span>
                        {row.email ? <span className="block text-ink-muted">{row.email}</span> : null}
                        {row.estimatedImages > 0 ? <span className="block text-xs text-ink-muted">{t('estimated', { count: row.estimatedImages })}</span> : null}
                      </td>
                      <td className="py-2 pr-4 text-right">{row.images}</td>
                      <td className="py-2 pr-4 text-right">{eur(row.chargedEur)}</td>
                      <td className="py-2 pr-4 text-right">{eur(row.fairEur)}</td>
                      <td className={cn('py-2 text-right font-medium', row.differenceEur > 0 && 'text-danger')}>{eur(row.differenceEur)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line font-medium">
                    <td className="py-2 pr-4">{t('total')}</td>
                    <td className="py-2 pr-4 text-right">{rows.reduce((s, r) => s + r.images, 0)}</td>
                    <td className="py-2 pr-4 text-right">{eur(sum((r) => r.chargedEur))}</td>
                    <td className="py-2 pr-4 text-right">{eur(sum((r) => r.fairEur))}</td>
                    <td className="py-2 text-right">{eur(sum((r) => r.differenceEur))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function UserRow({ user }: { user: AdminUserDto }) {
  const t = useTranslations('admin.users');
  const format = useFormatter();
  const [editing, setEditing] = useState(false);
  const plan = user.customPlan;
  const activeSubscription = user.subscription && ['active', 'trialing', 'past_due'].includes(user.subscription.status);

  return (
    <li className="flex flex-col gap-3 rounded-[var(--radius-panel)] bg-surface p-4 ring-1 ring-line">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">
            {user.name}
            {user.role === 'admin' ? <span className="ml-2 text-xs text-ink-muted">{t('admin')}</span> : null}
          </span>
          <span className="truncate text-sm text-ink-muted">{user.email}</span>
        </div>
        <span className={cn('rounded-full px-2.5 py-1 text-xs font-medium', plan ? 'bg-cyc-soft text-cyc-strong' : 'bg-backdrop text-ink-muted')}>
          {plan ? t('custom') : user.subscription?.planKey ? t('subscription', { plan: user.subscription.planKey }) : t('credits')}
        </span>
        {plan ? (
          <span className="text-sm text-ink-muted tabular-nums">
            {t('terms', {
              spent: format.number(plan.monthSpentEur, { style: 'currency', currency: 'EUR' }),
              cap: plan.monthlyCapEur === null ? t('noCap') : format.number(plan.monthlyCapEur, { style: 'currency', currency: 'EUR' }),
            })}
          </span>
        ) : null}
        <Button size="sm" variant={editing ? 'ghost' : 'secondary'} onClick={() => setEditing(!editing)}>
          {editing ? t('close') : plan ? t('edit') : t('give')}
        </Button>
      </div>
      {editing ? <CustomPlanEditor userId={user.id} plan={plan} warnSubscription={Boolean(activeSubscription)} onDone={() => setEditing(false)} /> : null}
    </li>
  );
}

/** Next UTC month, e.g. "January 2027" (platform fee changes apply from then). */
function nextMonthLabel(format: ReturnType<typeof useFormatter>): string {
  const now = new Date();
  return format.dateTime(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)), { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function CustomPlanEditor(props: { userId: string; plan: AdminCustomPlanDto | null; warnSubscription: boolean; onDone: () => void }) {
  const t = useTranslations('admin.users');
  const format = useFormatter();
  const queryClient = useQueryClient();
  const [cap, setCap] = useState(props.plan?.monthlyCapEur == null ? '' : String(props.plan.monthlyCapEur));
  const fee = props.plan?.platformFee;
  const initialFee = fee?.customNext ? String(fee.nextEur) : '';
  const [feeDraft, setFeeDraft] = useState(initialFee);
  const eur = (amount: number) => format.number(amount, { style: 'currency', currency: 'EUR' });
  const nextMonth = nextMonthLabel(format);
  const [error, setError] = useState<string | null>(null);
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: USERS_KEY });
    props.onDone();
  };
  const onError = (e: unknown) => setError(e instanceof ApiError ? e.message : String(e));
  const save = useMutation({
    mutationFn: async (input: { plan: AssignCustomPlanInput; fee: PlatformFeeInput | null }) => {
      await apiFetch<AdminCustomPlanDto>(adminCustomPlanPath(props.userId), { method: 'PUT', json: input.plan });
      if (input.fee) await apiFetch<void>(adminUserPlatformFeePath(props.userId), { method: 'PUT', json: input.fee });
    },
    onSuccess: done,
    onError,
  });
  const remove = useMutation({
    mutationFn: () => apiFetch<void>(adminCustomPlanPath(props.userId), { method: 'DELETE' }),
    onSuccess: done,
    onError,
  });

  const submit = () => {
    setError(null);
    const capEur = cap.trim() === '' ? null : Number(cap.replace(',', '.'));
    if (capEur !== null && (!Number.isFinite(capEur) || capEur <= 0)) return setError(t('invalidCap'));
    const feeEur = feeDraft.trim() === '' ? null : Number(feeDraft.replace(',', '.'));
    if (feeEur !== null && (!Number.isFinite(feeEur) || feeEur < 0)) return setError(t('invalidFee'));
    save.mutate({ plan: { monthlyCapEur: capEur }, fee: feeDraft.trim() === initialFee ? null : { amountEur: feeEur } });
  };
  const busy = save.isPending || remove.isPending;

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      <p className="text-sm text-ink-muted">{t('explain')}</p>
      <div className="flex flex-wrap gap-4">
        <label className="flex w-48 flex-col gap-1 text-sm">
          <span className="text-ink-muted">{t('cap')}</span>
          <input inputMode="decimal" value={cap} placeholder={t('noCap')} onChange={(e) => setCap(e.target.value)} className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset tabular-nums" />
        </label>
        <label className="flex w-64 flex-col gap-1 text-sm">
          <span className="text-ink-muted">{t('platformFee', { month: nextMonth })}</span>
          <input inputMode="decimal" value={feeDraft} placeholder={t('platformFeeDefault')} onChange={(e) => setFeeDraft(e.target.value)} className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset tabular-nums" />
        </label>
      </div>
      {fee ? (
        <p className="text-xs text-ink-muted tabular-nums">
          {t('platformFeeNow', { current: eur(fee.currentEur), month: nextMonth, next: eur(fee.nextEur), own: String(fee.customNext) })}
        </p>
      ) : null}
      <p className="text-xs text-ink-muted">{t('platformFeeExplain')}</p>
      {props.warnSubscription ? <p className="text-sm text-danger">{t('subscriptionWarning')}</p> : null}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={submit}>
          {props.plan ? t('save') : t('give')}
        </Button>
        {props.plan ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => remove.mutate()}>
            {t('remove')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
