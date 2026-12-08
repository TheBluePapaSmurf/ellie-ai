import { EXTENSION_CONNECTED_MESSAGE, EXTENSION_READY_MESSAGE, EXTENSION_TOKEN_MESSAGE } from '@ellie/mod-post-scheduler/contracts/extension';

/**
 * Content script on APP_URL/extension/connect (and the legacy /admin/extension/connect): tells the page the extension is installed and
 * passes the token the page creates to the service worker. Same-window messages only.
 */
function announce() {
  window.postMessage({ type: EXTENSION_READY_MESSAGE }, window.location.origin);
}

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data as { type?: unknown; token?: unknown; appUrl?: unknown } | null;
  if (data?.type === `${EXTENSION_READY_MESSAGE}?`) announce();
  if (data?.type === EXTENSION_TOKEN_MESSAGE && typeof data.token === 'string' && typeof data.appUrl === 'string') {
    void chrome.runtime.sendMessage({ type: 'token', token: data.token, appUrl: data.appUrl }).then((answer: { ok?: boolean } | undefined) => {
      if (answer?.ok) window.postMessage({ type: EXTENSION_CONNECTED_MESSAGE }, window.location.origin);
    });
  }
});

announce();
