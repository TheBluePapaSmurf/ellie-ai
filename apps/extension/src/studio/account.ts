import { normalizeHandle } from '@ellie/mod-post-scheduler/contracts/extension';
import { STUDIO } from './selectors';

/**
 * Who is logged in to TikTok in this Chrome: the @handle (and display name) as TikTok Studio knows
 * it. Read-only, from the user's own signed-in page. ALL knowledge of where TikTok keeps it lives
 * here; each source is tried in turn and the first usable answer wins.
 */
export interface TikTokAccount {
  handle: string;
  displayName: string | null;
}

export type AccountRead = { ok: true; account: TikTokAccount } | { ok: false; error: string };

/**
 * TikTok's passport endpoint, also called by TikTok's own pages (same origin, the user's cookies).
 * VERIFY: field names as TikTok's web pages use them (`data.username`, `data.screen_name`).
 */
export const ACCOUNT_INFO_URL = '/passport/web/account/info/?aid=1988';

export async function readTikTokAccount(): Promise<AccountRead> {
  const fromPage = accountFromPageData(document) ?? accountFromDom(document);
  if (fromPage) return { ok: true, account: fromPage };
  try {
    const response = await fetch(ACCOUNT_INFO_URL, { credentials: 'include', headers: { accept: 'application/json' } });
    if (response.ok) {
      const account = parseAccountInfo(await response.json());
      if (account) return { ok: true, account };
    }
  } catch {
    // Falls through to the error below.
  }
  return { ok: false, error: 'TikTok Studio doesn’t show which account is logged in' };
}

/** A handle as TikTok allows them (letters, digits, "_" and "."), normalised; null when it isn't one. */
export function cleanHandle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const handle = normalizeHandle(value);
  return /^[a-z0-9._]{2,30}$/.test(handle) ? handle : null;
}

function cleanName(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 100) : null;
}

/** `{ data: { username, screen_name } }` from the passport endpoint. */
export function parseAccountInfo(json: unknown): TikTokAccount | null {
  const data = (json as { data?: Record<string, unknown> } | null)?.data;
  const handle = cleanHandle(data?.username ?? data?.unique_id);
  return handle ? { handle, displayName: cleanName(data?.screen_name ?? data?.nickname) } : null;
}

/**
 * TikTok's rehydration JSON (`__UNIVERSAL_DATA_FOR_REHYDRATION__`), when the page has it:
 * `__DEFAULT_SCOPE__["webapp.app-context"].user.{uniqueId, nickName}`. VERIFY on TikTok Studio.
 */
export function accountFromPageData(root: Document): TikTokAccount | null {
  const script = root.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
  if (!script?.textContent) return null;
  try {
    const data = JSON.parse(script.textContent) as { __DEFAULT_SCOPE__?: Record<string, { user?: Record<string, unknown> }> };
    const user = data.__DEFAULT_SCOPE__?.['webapp.app-context']?.user;
    const handle = cleanHandle(user?.uniqueId);
    return handle ? { handle, displayName: cleanName(user?.nickName) } : null;
  } catch {
    return null;
  }
}

/** Studio's own account display (header / profile menu), when it shows an @handle. */
export function accountFromDom(root: ParentNode): TikTokAccount | null {
  for (const el of Array.from(root.querySelectorAll(STUDIO.accountHandle))) {
    const text = (el.getAttribute('data-unique-id') ?? el.textContent ?? '').trim();
    const match = text.match(/@([A-Za-z0-9._]{2,30})/) ?? (el.hasAttribute('data-unique-id') ? [text, text] : null);
    const handle = cleanHandle(match?.[1]);
    if (!handle) continue;
    const name = root.querySelector(STUDIO.accountName)?.textContent;
    return { handle, displayName: cleanName(name) };
  }
  return null;
}
