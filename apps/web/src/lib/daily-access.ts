import 'server-only';
import { headers } from 'next/headers';
import { cache } from 'react';
import { DAILY_ACCESS_API, type DailyAccessDto } from '@ellie/mod-daily/contracts';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';

/**
 * Whether the signed-in user may use Daily Drops (admins and custom-plan customers). Asked once
 * per request (React `cache`) by the layout (menu item) and the Daily page; the API enforces it.
 */
export const canUseDailyDrops = cache(async (): Promise<boolean> => {
  const cookie = (await headers()).get('cookie');
  if (!cookie) return false;
  const response = await fetch(`${API_URL}${DAILY_ACCESS_API}`, { headers: { cookie }, cache: 'no-store' });
  if (!response.ok) return false;
  return ((await response.json()) as DailyAccessDto).allowed;
});
