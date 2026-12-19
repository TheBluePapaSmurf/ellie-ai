'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { EXTENSION_TOKENS_API, type CreatedExtensionTokenDto } from '@ellie/mod-auth/contracts';
import { ApiError, Button, apiFetch } from '@ellie/ui';
import { EXTENSION_CONNECTED_MESSAGE, EXTENSION_READY_MESSAGE, EXTENSION_TOKEN_MESSAGE, extensionBrowserFor } from '../contracts';

type State = 'waiting' | 'ready' | 'connecting' | 'connected' | 'error';

/**
 * APP_URL/extension/connect: the extension's content script announces itself here; one click creates
 * an access token and hands it over through a same-window message (never in a URL).
 */
export function ExtensionConnect() {
  const t = useTranslations('postScheduler.connect');
  const [state, setState] = useState<State>('waiting');
  const [error, setError] = useState<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const type = (event.data as { type?: unknown } | null)?.type;
      if (type === EXTENSION_READY_MESSAGE && stateRef.current === 'waiting') setState('ready');
      if (type === EXTENSION_CONNECTED_MESSAGE) setState('connected');
    }
    window.addEventListener('message', onMessage);
    // Ask again in case the content script loaded first.
    window.postMessage({ type: `${EXTENSION_READY_MESSAGE}?` }, window.location.origin);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  async function connect() {
    setState('connecting');
    setError(null);
    try {
      const created = await apiFetch<CreatedExtensionTokenDto>(EXTENSION_TOKENS_API, {
        method: 'POST',
        json: { name: t('tokenName', { browser: extensionBrowserFor(navigator.userAgent) === 'firefox' ? 'Firefox' : 'Chrome' }) },
      });
      window.postMessage({ type: EXTENSION_TOKEN_MESSAGE, token: created.token, appUrl: window.location.origin }, window.location.origin);
    } catch (e) {
      setState('error');
      setError(e instanceof ApiError ? e.message : String(e));
    }
  }

  return (
    <div className="flex max-w-xl flex-col gap-5">
      <h1 className="font-display text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em]">{t('title')}</h1>
      <p className="text-ink-muted">{t('intro')}</p>
      {state === 'waiting' ? <p className="rounded-[var(--radius-panel)] bg-softbox/20 p-4">{t('notInstalled')}</p> : null}
      {state === 'ready' || state === 'connecting' || state === 'error' ? (
        <Button className="self-start" onClick={() => void connect()} disabled={state === 'connecting'}>
          {state === 'connecting' ? t('connecting') : t('connect')}
        </Button>
      ) : null}
      {state === 'connected' ? <p className="rounded-[var(--radius-panel)] bg-cyc/15 p-4 font-medium">{t('connected')}</p> : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
