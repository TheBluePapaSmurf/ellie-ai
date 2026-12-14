import { DAILY_EXTENSION_API, type DailyExtensionStartDto } from '@ellie/mod-daily/contracts/extension';
import { POST_SCHEDULER_API, SCHEDULER_ACCOUNT_API, type ClaimResultDto, type DropOverviewDto, type SchedulerAccountDto, type SchedulerStatusDto, type TaskResult } from '@ellie/mod-post-scheduler/contracts/extension';
import { PRODUCTS_API, type ShopImportDto, type ShopImportOverviewDto, type ShowcaseBatch, type ShowcaseBatchResultDto } from '@ellie/mod-products/contracts/extension';
import { SHOP_CONNECTIONS_API, type ShopConnectionsDto } from '@ellie/mod-shop-connections/contracts/extension';
import { appUrl, loadSettings } from './settings';

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: { method: string; body?: unknown }): Promise<T> {
  const { token } = await loadSettings();
  if (!token) throw new ApiFailure(401, 'Not connected');
  const response = await fetch(`${await appUrl()}${path}`, {
    method: init.method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new ApiFailure(response.status, body?.error?.message ?? `Ellie answered ${response.status}`);
  }
  return (await response.json()) as T;
}

export const ellie = {
  dailyStatus: () => call<DailyExtensionStartDto>(`${DAILY_EXTENSION_API}/status`, { method: 'GET' }),
  startDaily: () => call<DailyExtensionStartDto>(`${DAILY_EXTENSION_API}/start`, { method: 'POST' }),
  claim: (options: { now?: boolean; retry?: boolean } = {}) => call<ClaimResultDto>(`${POST_SCHEDULER_API}/claim`, { method: 'POST', body: options }),
  report: (taskId: string, result: TaskResult) => call<unknown>(`${POST_SCHEDULER_API}/tasks/${taskId}/result`, { method: 'POST', body: { ...result, extensionVersion: chrome.runtime.getManifest().version } }),
  account: () => call<SchedulerAccountDto>(SCHEDULER_ACCOUNT_API, { method: 'GET' }),
  linkAccount: (handle: string, displayName: string | null) => call<SchedulerAccountDto>(SCHEDULER_ACCOUNT_API, { method: 'PUT', body: { handle, displayName } }),
  unlinkAccount: () => call<SchedulerAccountDto>(SCHEDULER_ACCOUNT_API, { method: 'DELETE' }),
  overview: () => call<DropOverviewDto>(`${POST_SCHEDULER_API}/overview`, { method: 'GET' }),
  status: () => call<SchedulerStatusDto>(`${POST_SCHEDULER_API}/status`, { method: 'GET' }),
  shopConnections: () => call<ShopConnectionsDto>(SHOP_CONNECTIONS_API, { method: 'GET' }),
  latestShopImport: () => call<ShopImportOverviewDto>(`${PRODUCTS_API}/shop-import`, { method: 'GET' }),
  sendShowcase: (batch: ShowcaseBatch) => call<ShowcaseBatchResultDto>(`${PRODUCTS_API}/showcase`, { method: 'POST', body: batch }),
  startShopImport: () => call<ShopImportDto>(`${PRODUCTS_API}/shop-import`, { method: 'POST' }),
};
