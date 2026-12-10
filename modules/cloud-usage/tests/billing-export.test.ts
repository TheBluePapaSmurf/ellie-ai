import { describe, expect, it } from 'vitest';
import { DEFAULT_CLOUD_PRICES, fixedCostsEur, workerJobsEur } from '../contracts';
import { billGroup, groupBill, invoiceMonth, isTableId, rowEur, type BillRow } from '../domain/billing-export';

const row = (service: string, cost: number, ellieService: string | null = null, currency = 'EUR'): BillRow => ({ service, ellieService, cost, currency, usdRate: currency === 'USD' ? 1 : 0.92 });

describe('billing export', () => {
  it('groups services; Cloud Run by our ellie-service label', () => {
    expect(billGroup(row('Cloud SQL', 1))).toBe('database');
    expect(billGroup(row('Cloud Memorystore for Redis', 1))).toBe('redis');
    expect(billGroup(row('Cloud Run', 1, 'worker'))).toBe('worker');
    expect(billGroup(row('Cloud Run', 1, 'api'))).toBe('api');
    expect(billGroup(row('Cloud Run', 1, null))).toBe('other');
    expect(billGroup(row('Cloud Storage', 1))).toBe('storage');
    expect(billGroup(row('Networking', 1))).toBe('network');
    expect(billGroup(row('Secret Manager', 1))).toBe('other');
  });

  it('converts to euros: EUR as is, others via USD at our rate', () => {
    expect(rowEur(row('x', 10), 0.9)).toBe(10);
    expect(rowEur(row('x', 10, null, 'USD'), 0.9)).toBe(9);
    expect(rowEur({ cost: 15, currency: 'GBP', usdRate: 0.75 }, 0.9)).toBeCloseTo(18);
  });

  it('sums per group with the services seen (credits are already netted in by the query)', () => {
    const groups = groupBill([row('Cloud SQL', 20), row('Cloud SQL', -2), row('Cloud Run', 30, 'worker'), row('Secret Manager', 0.5), row('Artifact Registry', 0.25)], 1);
    expect(groups.get('database')?.eur).toBe(18);
    expect([...groups.get('other')!.services]).toEqual(['Secret Manager', 'Artifact Registry']);
  });

  it('fixed costs exclude variable groups and the worker time already charged per use', () => {
    const bill = [
      { group: 'database' as const, costEur: 20, services: [] },
      { group: 'worker' as const, costEur: 40, services: [] },
      { group: 'api' as const, costEur: 5, services: [] },
      { group: 'storage' as const, costEur: 3, services: [] },
    ];
    expect(fixedCostsEur(bill, 10)).toBe(50);
    expect(fixedCostsEur(bill, 100)).toBe(0);
    // 1,000,000 s of worker jobs: 1 vCPU × $0.000018 + 2 GiB × $0.000002 = $0.000022/s → $22 → €20.24.
    expect(workerJobsEur(1_000_000_000, DEFAULT_CLOUD_PRICES, 0.92)).toBeCloseTo(20.24);
  });

  it('table ids and invoice months', () => {
    expect(isTableId('ellie-app-production.billing_export.gcp_billing_export_v1_01AB_CD')).toBe(true);
    expect(isTableId('x.y.z`; DROP')).toBe(false);
    expect(invoiceMonth('2026-12')).toBe('202612');
  });
});
