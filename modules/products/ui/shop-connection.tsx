'use client';

import { CheckCircle2, Loader2, Store } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, FormError, apiFetch, cn } from '@ellie/ui';
import { SHOP_CONNECTIONS_API, type ConnectRedirectDto, type ShopConnectionsDto } from '@ellie/mod-shop-connections/contracts';

export const CONNECTIONS_KEY = ['shop-connections'] as const;

/** The seller's shop connections (shared cache: the products page and the product form). */
export function useShopConnections() {
  return useQuery({
    queryKey: CONNECTIONS_KEY,
    queryFn: () => apiFetch<ShopConnectionsDto>(SHOP_CONNECTIONS_API),
    staleTime: 60_000,
  });
}

/**
 * The seller's TikTok Shop connection: with it, a link to one of their own products gives the exact
 * standard price and all photos. TikTok's consent screen comes back to this page with ?shop=….
 */
export function ShopConnection({ hints }: { hints?: { connect: string; connected: string } } = {}) {
  const t = useTranslations('products.import.shop');
  const queryClient = useQueryClient();
  const [result, setResult] = useState<string | null>(null);
  const overview = useShopConnections();
  const connect = useMutation({
    mutationFn: () =>
      apiFetch<ConnectRedirectDto>(`${SHOP_CONNECTIONS_API}/tiktok-shop/connect`, {
        method: 'POST',
        json: { returnTo: window.location.pathname },
      }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const disconnect = useMutation({
    mutationFn: () => apiFetch<void>(`${SHOP_CONNECTIONS_API}/tiktok-shop`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: CONNECTIONS_KEY }),
  });

  // Coming back from TikTok's consent screen: show the outcome once and clean up the URL.
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get('shop');
    if (!outcome) return;
    if (['connected', 'cancelled', 'no-shop', 'failed'].includes(outcome)) setResult(outcome);
    url.searchParams.delete('shop');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, []);

  const shop = overview.data?.tiktokShop;
  if (!shop?.available) return null;
  const connection = shop.connection;
  const failed = connect.isError || disconnect.isError;

  return (
    <div className="flex flex-col gap-2 rounded-lg bg-backdrop px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        {connection && !connection.needsReconnect ? (
          <CheckCircle2 aria-hidden className="size-5 shrink-0 text-cyc" />
        ) : (
          <Store aria-hidden className="size-5 shrink-0 text-ink-muted" />
        )}
        <p className="flex-1 text-sm">
          {connection ? (
            <>
              <span className="font-medium">{t('connected', { shop: connection.shopName })}</span>
              <span className="block text-ink-muted">{connection.needsReconnect ? t('expired') : (hints?.connected ?? t('connectedHint'))}</span>
            </>
          ) : (
            <>
              <span className="font-medium">{t('connectTitle')}</span>
              <span className="block text-ink-muted">{hints?.connect ?? t('connectHint')}</span>
            </>
          )}
          {shop.demo ? <span className="block text-xs text-ink-muted">{t('demo')}</span> : null}
        </p>
        {!connection || connection.needsReconnect ? (
          <Button type="button" variant="secondary" onClick={() => connect.mutate()} disabled={connect.isPending}>
            {connect.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
            {connection ? t('reconnect') : t('connect')}
          </Button>
        ) : (
          <Button type="button" variant="ghost" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>
            {t('disconnect')}
          </Button>
        )}
      </div>
      {result ? (
        <p role="status" className={cn('text-sm', result === 'connected' ? 'text-cyc' : 'text-ink-muted')}>
          {t(`result.${result as 'connected' | 'cancelled' | 'no-shop' | 'failed'}`)}
        </p>
      ) : null}
      {failed ? <FormError message={t('actionFailed')} /> : null}
    </div>
  );
}
