import type { CloudBillGroup } from '../contracts';

/** One aggregated row of the Cloud Billing export (standard usage cost table). */
export interface BillRow {
  /** `service.description`, e.g. "Cloud SQL". */
  service: string;
  /** Our own `ellie-service` label on Cloud Run services (api | worker | web), set by deploy.sh. */
  ellieService: string | null;
  /** Cost + credits (credits are negative), in the billing account's currency. */
  cost: number;
  currency: string;
  /** Units of `currency` per USD (the export's `currency_conversion_rate`). */
  usdRate: number;
}

/** Which group a bill row belongs to. */
export function billGroup(row: Pick<BillRow, 'service' | 'ellieService'>): CloudBillGroup {
  const service = row.service.toLowerCase();
  if (service === 'cloud run') {
    const label = row.ellieService?.toLowerCase();
    return label === 'api' || label === 'worker' || label === 'web' ? label : 'other';
  }
  if (service === 'cloud sql') return 'database';
  if (service.includes('memorystore') || service.includes('redis')) return 'redis';
  if (service === 'cloud storage') return 'storage';
  if (service === 'networking' || service.includes('network') || service.includes('vpc')) return 'network';
  return 'other';
}

/** A row's cost in euros: EUR as is, otherwise via USD (`usdRate`) at our USD→EUR rate. */
export function rowEur(row: Pick<BillRow, 'cost' | 'currency' | 'usdRate'>, usdEurRate: number): number {
  if (row.currency === 'EUR') return row.cost;
  const usd = row.currency === 'USD' ? row.cost : row.cost / (row.usdRate || 1);
  return usd * usdEurRate;
}

/** Sums rows per group with the services seen. */
export function groupBill(rows: readonly BillRow[], usdEurRate: number): Map<CloudBillGroup, { eur: number; services: Set<string> }> {
  const groups = new Map<CloudBillGroup, { eur: number; services: Set<string> }>();
  for (const row of rows) {
    const group = billGroup(row);
    const g = groups.get(group) ?? { eur: 0, services: new Set<string>() };
    g.eur += rowEur(row, usdEurRate);
    g.services.add(row.service);
    groups.set(group, g);
  }
  return groups;
}

/** "2026-12" → the export's `invoice.month` ("202612"). */
export const invoiceMonth = (month: string): string => month.replace('-', '');

/** A BigQuery table id we accept: project.dataset.table (letters, digits, -, _). */
export const isTableId = (value: string): boolean => /^[a-z0-9-]+\.[A-Za-z0-9_]+\.[A-Za-z0-9_]+$/.test(value);
