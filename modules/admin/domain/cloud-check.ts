import { CLOUD_BILL_GROUPS, type CloudBillGroup, type CloudBillGroupDto, type CloudMonthUsage } from '@ellie/mod-cloud-usage/contracts';
import { CLOUD_CHECK_TOLERANCE, type CloudCheckDto, type CloudCheckGroupDto, type CloudCheckKind, type CloudCheckServiceDto, type CloudCheckUsage, type CloudUserGroup } from '../contracts';

/** Days after a month's end in which Google may still correct its bill (the importer reads it again meanwhile). */
export const BILL_SETTLE_DAYS = 5;

const USER_GROUPS: readonly CloudUserGroup[] = ['free', 'subscription', 'custom'];

export interface CloudCheckInput {
  month: string;
  now: Date;
  exportConfigured: boolean;
  bill: readonly CloudBillGroupDto[];
  usage: readonly CloudMonthUsage[];
  /** Which group a user belongs to (custom plan > active subscription > free). */
  groupOf: (userId: string) => CloudUserGroup;
  /** Booked charges of custom-plan customers for the month. */
  charged: readonly { userId: string; cloudMicros: number; platformMicros: number }[];
  who?: ReadonlyMap<string, { name: string | null; email: string | null }>;
}

/** Whether the bill of `month` is final: the month ended at least BILL_SETTLE_DAYS ago. */
export function monthSettled(month: string, now: Date): boolean {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return now.getTime() >= Date.UTC(y, m, 1 + BILL_SETTLE_DAYS);
}

/** How each bill group is compared with what we calculate from usage. */
export function checkKind(group: CloudBillGroup): CloudCheckKind {
  if (group === 'storage' || group === 'api') return 'variable';
  if (group === 'worker') return 'worker';
  return 'fixed';
}

/** Our calculated cost of a bill group; null where we calculate nothing (fixed groups). Downloads are billed under Cloud Storage. */
function calculatedFor(group: CloudBillGroup, usage: readonly CloudMonthUsage[]): number | null {
  const sum = (pick: (u: CloudMonthUsage) => number) => usage.reduce((total, u) => total + pick(u), 0);
  if (group === 'storage') return sum((u) => u.storageEur + u.egressEur);
  if (group === 'api') return sum((u) => u.apiEur);
  if (group === 'worker') return sum((u) => u.workerEur);
  return null;
}

/**
 * (calculated − bill) / bill and, for a variable group of a settled month, an alert when it is
 * MORE than the tolerance either way (exactly 20% is still fine).
 */
export function compare(kind: CloudCheckKind, billEur: number | null, calculatedEur: number | null, settled: boolean): Pick<CloudCheckServiceDto, 'difference' | 'alert'> {
  if (billEur === null || calculatedEur === null || billEur <= 0) return { difference: null, alert: null };
  const difference = (calculatedEur - billEur) / billEur;
  // Rounded to 4 decimals first, so a difference of exactly 20% isn't pushed over by float noise.
  const rounded = Math.round(difference * 10_000) / 10_000;
  const alert = kind !== 'variable' || !settled || Math.abs(rounded) <= CLOUD_CHECK_TOLERANCE ? null : rounded > 0 ? 'too-high' : 'too-low';
  return { difference: rounded, alert };
}

const cents = (eur: number) => Math.round(eur * 100) / 100;
const totalEur = (u: CloudMonthUsage) => u.storageEur + u.egressEur + u.apiEur + u.workerEur;

function tally(rows: readonly CloudMonthUsage[]): CloudCheckUsage {
  return {
    users: rows.length,
    storageGibDays: Math.round(rows.reduce((s, u) => s + u.storageGibDays, 0) * 1000) / 1000,
    egressGib: Math.round(rows.reduce((s, u) => s + u.egressGib, 0) * 1000) / 1000,
    computeMinutes: Math.round(rows.reduce((s, u) => s + u.apiSeconds + u.workerSeconds, 0) / 6) / 10,
    calculatedEur: cents(rows.reduce((s, u) => s + totalEur(u), 0)),
  };
}

/** The admin's monthly cloud check: bill vs calculated per service, usage per user group and per custom-plan customer. Pure. */
export function buildCloudCheck(input: CloudCheckInput): CloudCheckDto {
  const settled = monthSettled(input.month, input.now);
  const billBy = new Map(input.bill.map((g) => [g.group, g]));
  const notice = !input.exportConfigured ? 'no-export' : input.bill.length === 0 ? 'no-bill' : null;

  // Every group on the bill, plus the ones we calculate even when the bill lacks them.
  const services = CLOUD_BILL_GROUPS.filter((group) => billBy.has(group) || checkKind(group) !== 'fixed').map((group): CloudCheckServiceDto => {
    const kind = checkKind(group);
    const bill = billBy.get(group);
    const billEur = bill ? cents(bill.costEur) : null;
    const calculated = calculatedFor(group, input.usage);
    const calculatedEur = calculated === null ? null : cents(calculated);
    return { group, kind, billEur, calculatedEur, ...compare(kind, billEur, calculatedEur, settled), services: bill?.services ?? [] };
  });

  const byGroup = new Map<CloudUserGroup, CloudMonthUsage[]>(USER_GROUPS.map((g) => [g, []]));
  for (const u of input.usage) byGroup.get(input.groupOf(u.userId))!.push(u);
  const groups: CloudCheckGroupDto[] = USER_GROUPS.map((group) => ({ group, ...tally(byGroup.get(group)!) }));

  const usageBy = new Map(input.usage.map((u) => [u.userId, u]));
  const chargedBy = new Map(input.charged.map((c) => [c.userId, c]));
  const customerIds = [...new Set([...byGroup.get('custom')!.map((u) => u.userId), ...input.charged.map((c) => c.userId)])].sort();
  const customers = customerIds.map((userId) => {
    const usage = usageBy.get(userId);
    const { users: _users, ...figures } = tally(usage ? [usage] : []);
    const charged = chargedBy.get(userId);
    return {
      userId,
      name: input.who?.get(userId)?.name ?? null,
      email: input.who?.get(userId)?.email ?? null,
      ...figures,
      chargedCloudEur: cents((charged?.cloudMicros ?? 0) / 1_000_000),
      platformEur: cents((charged?.platformMicros ?? 0) / 1_000_000),
    };
  });

  return {
    month: input.month,
    settled,
    notice,
    services,
    totals: {
      billEur: cents(input.bill.reduce((s, g) => s + g.costEur, 0)),
      calculatedEur: cents(input.usage.reduce((s, u) => s + totalEur(u), 0)),
    },
    groups,
    customers,
  };
}
