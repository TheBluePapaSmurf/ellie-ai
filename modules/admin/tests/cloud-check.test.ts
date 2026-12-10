import { describe, expect, it } from 'vitest';
import type { CloudBillGroupDto, CloudMonthUsage } from '@ellie/mod-cloud-usage/contracts';
import { buildCloudCheck, compare, monthSettled } from '../domain/cloud-check';

const usage = (userId: string, eur: Partial<CloudMonthUsage> = {}): CloudMonthUsage => ({
  userId,
  storageGibDays: 30,
  egressGib: 2,
  apiSeconds: 600,
  workerSeconds: 1200,
  storageEur: 0,
  egressEur: 0,
  apiEur: 0,
  workerEur: 0,
  ...eur,
});

const bill = (group: CloudBillGroupDto['group'], costEur: number, services: string[] = []): CloudBillGroupDto => ({ group, costEur, services });

const AFTER = new Date('2027-01-10T00:00:00Z'); // December 2026 is settled

describe('cloud check', () => {
  it('a month is settled 5 days after it ended', () => {
    expect(monthSettled('2026-12', new Date('2027-01-05T23:59:59Z'))).toBe(false);
    expect(monthSettled('2026-12', new Date('2027-01-06T00:00:00Z'))).toBe(true);
    expect(monthSettled('2026-12', new Date('2026-12-20T00:00:00Z'))).toBe(false);
  });

  it('alerts only above 20% either way, for variable groups of a settled month', () => {
    expect(compare('variable', 10, 12, true)).toEqual({ difference: 0.2, alert: null });
    expect(compare('variable', 10, 8, true)).toEqual({ difference: -0.2, alert: null });
    expect(compare('variable', 10, 12.01, true)).toEqual({ difference: 0.201, alert: 'too-high' });
    expect(compare('variable', 10, 7.99, true)).toEqual({ difference: -0.201, alert: 'too-low' });
    expect(compare('variable', 10, 20, false).alert).toBeNull(); // month not settled
    expect(compare('worker', 10, 2, true)).toEqual({ difference: -0.8, alert: null }); // always-on worker: rest is fixed
    expect(compare('variable', null, 5, true)).toEqual({ difference: null, alert: null });
    expect(compare('variable', 0, 5, true)).toEqual({ difference: null, alert: null });
  });

  it('compares storage (incl. downloads) and API with the bill, splits usage per user group', () => {
    const check = buildCloudCheck({
      month: '2026-12',
      now: AFTER,
      exportConfigured: true,
      bill: [bill('database', 30, ['Cloud SQL']), bill('storage', 1, ['Cloud Storage']), bill('api', 4, ['Cloud Run']), bill('worker', 20, ['Cloud Run'])],
      usage: [
        usage('free1', { storageEur: 0.3, egressEur: 0.2, apiEur: 2, workerEur: 1 }),
        usage('sub1', { storageEur: 0.4, egressEur: 0.1, apiEur: 1, workerEur: 1 }),
        usage('cust1', { storageEur: 0.5, egressEur: 0.3, apiEur: 3, workerEur: 2 }),
      ],
      groupOf: (id) => (id.startsWith('cust') ? 'custom' : id.startsWith('sub') ? 'subscription' : 'free'),
      charged: [
        { userId: 'cust1', cloudMicros: 5_400_000, platformMicros: 12_500_000 },
        { userId: 'cust2', cloudMicros: 0, platformMicros: 6_050_000 }, // no usage, prorated fee only
      ],
      who: new Map([['cust1', { name: 'Klant', email: 'k@example.com' }]]),
    });
    expect(check).toMatchSnapshot();
    const by = (g: string) => check.services.find((s) => s.group === g)!;
    expect(by('storage')).toMatchObject({ calculatedEur: 1.8, difference: 0.8, alert: 'too-high' });
    expect(by('api')).toMatchObject({ calculatedEur: 6, difference: 0.5, alert: 'too-high' });
    expect(by('worker')).toMatchObject({ kind: 'worker', alert: null });
    expect(by('database')).toMatchObject({ kind: 'fixed', calculatedEur: null, difference: null, alert: null });
    expect(check.groups.map((g) => [g.group, g.users, g.calculatedEur])).toEqual([
      ['free', 1, 3.5],
      ['subscription', 1, 2.5],
      ['custom', 1, 5.8],
    ]);
    expect(check.customers.map((c) => [c.userId, c.calculatedEur, c.chargedCloudEur, c.platformEur])).toEqual([
      ['cust1', 5.8, 5.4, 12.5],
      ['cust2', 0, 0, 6.05],
    ]);
  });

  it('a month without billing data only shows a notice', () => {
    const usageOnly = { month: '2026-11', now: AFTER, bill: [], usage: [usage('u', { apiEur: 5 })], groupOf: () => 'free' as const, charged: [] };
    const none = buildCloudCheck({ ...usageOnly, exportConfigured: true });
    expect(none.notice).toBe('no-bill');
    expect(none.services.every((s) => s.billEur === null && s.alert === null)).toBe(true);
    expect(none.services.map((s) => s.group)).toEqual(['api', 'worker', 'storage']);
    expect(buildCloudCheck({ ...usageOnly, exportConfigured: false }).notice).toBe('no-export');
  });

  it('a running month never alerts', () => {
    const check = buildCloudCheck({
      month: '2026-12',
      now: new Date('2026-12-15T00:00:00Z'),
      exportConfigured: true,
      bill: [bill('api', 1)],
      usage: [usage('u', { apiEur: 10 })],
      groupOf: () => 'free',
      charged: [],
    });
    expect(check.settled).toBe(false);
    expect(check.services.find((s) => s.group === 'api')).toMatchObject({ difference: 9, alert: null });
  });
});
