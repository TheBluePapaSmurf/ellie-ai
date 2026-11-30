import 'server-only';
import { headers } from 'next/headers';
import { cache } from 'react';
import { SessionUser } from '@ellie/mod-auth/contracts';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';

/**
 * Resolves the signed-in user on the server by forwarding the request cookies to the API.
 * Wrapped in React `cache`, so layouts and pages in one request share a single lookup.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const cookie = (await headers()).get('cookie');
  if (!cookie) return null;
  const response = await fetch(`${API_URL}/api/me`, { headers: { cookie }, cache: 'no-store' });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`Session lookup failed with ${response.status}`);
  return SessionUser.parse(await response.json());
});
