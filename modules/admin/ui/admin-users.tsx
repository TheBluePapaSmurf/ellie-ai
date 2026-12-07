'use client';

import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { adminCustomPlanPath, type AdminCustomPlanDto, type AssignCustomPlanInput } from '@ellie/mod-custom-plans/contracts';
import { ApiError, Button, FormError, apiFetch, cn } from '@ellie/ui';
import { ADMIN_USERS_API, type AdminUserDto, type AdminUsersPageDto } from '../contracts';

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
              margin: plan.marginPct,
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

function CustomPlanEditor(props: { userId: string; plan: AdminCustomPlanDto | null; warnSubscription: boolean; onDone: () => void }) {
  const t = useTranslations('admin.users');
  const queryClient = useQueryClient();
  const [margin, setMargin] = useState(String(props.plan?.marginPct ?? 0));
  const [cap, setCap] = useState(props.plan?.monthlyCapEur == null ? '' : String(props.plan.monthlyCapEur));
  const [error, setError] = useState<string | null>(null);
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: USERS_KEY });
    props.onDone();
  };
  const onError = (e: unknown) => setError(e instanceof ApiError ? e.message : String(e));
  const save = useMutation({
    mutationFn: (input: AssignCustomPlanInput) => apiFetch<AdminCustomPlanDto>(adminCustomPlanPath(props.userId), { method: 'PUT', json: input }),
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
    const marginPct = Number(margin.replace(',', '.'));
    const capEur = cap.trim() === '' ? null : Number(cap.replace(',', '.'));
    if (!Number.isFinite(marginPct) || marginPct < 0 || marginPct > 100) return setError(t('invalidMargin'));
    if (capEur !== null && (!Number.isFinite(capEur) || capEur <= 0)) return setError(t('invalidCap'));
    save.mutate({ marginPct, monthlyCapEur: capEur });
  };
  const busy = save.isPending || remove.isPending;

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      <p className="text-sm text-ink-muted">{t('explain')}</p>
      <div className="flex flex-wrap gap-4">
        <label className="flex w-40 flex-col gap-1 text-sm">
          <span className="text-ink-muted">{t('margin')}</span>
          <input inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset tabular-nums" />
        </label>
        <label className="flex w-48 flex-col gap-1 text-sm">
          <span className="text-ink-muted">{t('cap')}</span>
          <input inputMode="decimal" value={cap} placeholder={t('noCap')} onChange={(e) => setCap(e.target.value)} className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset tabular-nums" />
        </label>
      </div>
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
