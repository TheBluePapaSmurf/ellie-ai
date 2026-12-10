import type { UsageCloudDayDto, UsageCostsDto, UsageDayDto, UsageFigures, UsageKind, UsageKindRow, UsageModelRow, UsageReportDto } from '../contracts';
import { USAGE_KINDS } from '../contracts';

export interface UsageModelInfo {
  name: string;
  order: number;
}

/** A booked cloud day (custom plans), micro-euros. */
export interface CloudDayCost {
  day: string;
  storageGibDays: number;
  egressGib: number;
  computeSeconds: number;
  storageMicros: number;
  egressMicros: number;
  computeMicros: number;
}

/** What custom-plans booked for the month besides images. */
export interface MonthCosts {
  cloud: readonly CloudDayCost[];
  platform: { priceMicros: number; days: number; daysInMonth: number } | null;
  monthlyCapEur: number | null;
  heldMicros: number;
}

/** One generation item as the usage report sees it. */
export interface UsageItem {
  id: string;
  createdAt: Date;
  /** Item status (queued … succeeded | failed | cancelled). */
  status: string;
  jobType: string;
  purpose: string;
  isRevision: boolean;
  modelKey: string;
  /** Tenths of a credit: the hold, or what a credit user really paid once it succeeded. */
  creditTenths: number;
  inputTokens: number;
  outputTokens: number;
  /** Priced at an estimate (no token counts from the provider). */
  estimated: boolean;
}

/** "2026-12" → [first day of the month, first day of the next month), both UTC. */
export function monthRange(month: string): { from: Date; to: Date } {
  const [year, m] = month.split('-').map(Number) as [number, number];
  return { from: new Date(Date.UTC(year, m - 1, 1)), to: new Date(Date.UTC(year, m, 1)) };
}

export const monthOf = (at: Date): string => at.toISOString().slice(0, 7);
const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

export function usageKind(item: Pick<UsageItem, 'isRevision' | 'purpose' | 'jobType'>): UsageKind {
  if (item.isRevision) return 'revision';
  if (item.purpose === 'avatar') return 'avatar';
  if (item.purpose === 'daily') return 'daily';
  return (USAGE_KINDS as readonly string[]).includes(item.jobType) ? (item.jobType as UsageKind) : 'single';
}

const emptyFigures = (): UsageFigures => ({ images: 0, failed: 0, inProgress: 0, credits: 0, eur: 0, inputTokens: 0, outputTokens: 0, estimated: 0 });

/** Money stays in micro-euros while adding up; rounded to cents only for display. */
interface Tally extends UsageFigures {
  eurMicros: number;
}

const emptyTally = (): Tally => ({ ...emptyFigures(), eurMicros: 0 });

function add(tally: Tally, item: UsageItem, chargeMicros: number | undefined): void {
  tally.inputTokens += item.inputTokens;
  tally.outputTokens += item.outputTokens;
  if (item.status === 'succeeded') {
    tally.images += 1;
    if (item.estimated) tally.estimated += 1;
    // A custom-plan item has a usage charge (billed in euros); every other item was paid in credits.
    if (chargeMicros !== undefined) tally.eurMicros += chargeMicros;
    else tally.credits = Math.round(tally.credits * 10 + item.creditTenths) / 10;
  } else if (item.status === 'failed') {
    tally.failed += 1;
  } else if (item.status !== 'cancelled') {
    tally.inProgress += 1;
  }
}

const cents = (micros: number): number => Math.round(micros / 10_000) / 100;

function figures(tally: Tally): UsageFigures {
  const { eurMicros, ...rest } = tally;
  return { ...rest, eur: cents(eurMicros) };
}

class Breakdown {
  readonly total = emptyTally();
  private readonly kinds = new Map<UsageKind, Tally>();
  private readonly models = new Map<string, Tally>();

  add(item: UsageItem, chargeMicros: number | undefined): void {
    add(this.total, item, chargeMicros);
    const kind = usageKind(item);
    add(this.entry(this.kinds, kind), item, chargeMicros);
    add(this.entry(this.models, item.modelKey), item, chargeMicros);
  }

  private entry<K>(map: Map<K, Tally>, key: K): Tally {
    let tally = map.get(key);
    if (!tally) map.set(key, (tally = emptyTally()));
    return tally;
  }

  byKind(): UsageKindRow[] {
    // Fixed order, so rows don't jump between days.
    return USAGE_KINDS.flatMap((kind) => {
      const tally = this.kinds.get(kind);
      return tally ? [{ kind, ...figures(tally) }] : [];
    });
  }

  byModel(models: ReadonlyMap<string, UsageModelInfo>): UsageModelRow[] {
    return [...this.models.entries()]
      .map(([modelKey, tally]) => {
        const info = models.get(modelKey);
        return { modelKey, displayName: info?.name ?? modelKey, order: info?.order ?? models.size, ...figures(tally) };
      })
      .sort((a, b) => b.images - a.images || a.displayName.localeCompare(b.displayName));
  }
}

export interface UsageReportInput {
  month: string;
  now: Date;
  items: readonly UsageItem[];
  /** Item id → captured usage charge in micro-euros (custom plan). */
  charges: ReadonlyMap<string, number>;
  /** Display name and registry position per model key. */
  models: ReadonlyMap<string, UsageModelInfo>;
  /** The user pays per use right now (shows the euro column even in an empty month). */
  customPlan: boolean;
  firstMonth: string | null;
  /** Custom plans: cloud days, platform fee and cap (null/absent = credits only). */
  costs?: MonthCosts | null;
}

const round = (value: number, digits: number): number => Math.round(value * 10 ** digits) / 10 ** digits;

function cloudDay(row: CloudDayCost): UsageCloudDayDto {
  return {
    storageGib: round(row.storageGibDays, 3),
    storageEur: cents(row.storageMicros),
    egressGib: round(row.egressGib, 3),
    egressEur: cents(row.egressMicros),
    computeMinutes: round(row.computeSeconds / 60, 1),
    computeEur: cents(row.computeMicros),
  };
}

/** Month totals per kind; summed in micro-euros, rounded once. */
function monthCosts(costs: MonthCosts, aiMicros: number, current: boolean): UsageCostsDto {
  const sum = (pick: (row: CloudDayCost) => number) => costs.cloud.reduce((total, row) => total + pick(row), 0);
  const storage = sum((r) => r.storageMicros);
  const egress = sum((r) => r.egressMicros);
  const compute = sum((r) => r.computeMicros);
  const platform = costs.platform?.priceMicros ?? 0;
  const total = aiMicros + storage + egress + compute + platform;
  const cap = costs.monthlyCapEur;
  return {
    aiEur: cents(aiMicros),
    storageEur: cents(storage),
    egressEur: cents(egress),
    computeEur: cents(compute),
    cloudEur: cents(storage + egress + compute),
    platform: costs.platform ? { eur: cents(platform), days: costs.platform.days, daysInMonth: costs.platform.daysInMonth } : null,
    totalEur: cents(total),
    heldEur: cents(costs.heldMicros),
    monthlyCapEur: cap,
    remainingEur: current && cap !== null ? Math.max(0, cents(cap * 1_000_000 - total - costs.heldMicros)) : null,
  };
}

/**
 * Per UTC day of `month`: images made, failed and in progress, what they cost (credits or euros)
 * and the tokens behind them, with a breakdown by kind and by model. Days run up to today for the
 * current month, so every day shows up, also the ones without images.
 */
export function buildUsageReport(input: UsageReportInput): UsageReportDto {
  const { from, to } = monthRange(input.month);
  const month = new Breakdown();
  const days = new Map<string, Breakdown>();
  for (const item of input.items) {
    const charge = input.charges.get(item.id);
    month.add(item, charge);
    const day = dayOf(item.createdAt);
    let breakdown = days.get(day);
    if (!breakdown) days.set(day, (breakdown = new Breakdown()));
    breakdown.add(item, charge);
  }

  const last = input.now < to ? input.now : new Date(to.getTime() - 1);
  const cloudDays = new Map((input.costs?.cloud ?? []).map((row) => [row.day, row]));
  const dayRows: UsageDayDto[] = [];
  for (let at = from; at <= last; at = new Date(at.getTime() + 86_400_000)) {
    const key = dayOf(at);
    const breakdown = days.get(key);
    const row: UsageDayDto = breakdown
      ? { day: key, ...figures(breakdown.total), byKind: breakdown.byKind(), byModel: breakdown.byModel(input.models) }
      : { day: key, ...emptyFigures(), byKind: [], byModel: [] };
    const cloud = cloudDays.get(key);
    dayRows.push(cloud ? { ...row, cloud: cloudDay(cloud) } : row);
  }

  const totals = figures(month.total);
  const currencies: UsageReportDto['currencies'] = [];
  if (totals.credits > 0 || !input.customPlan) currencies.push('credits');
  if (month.total.eurMicros > 0 || input.customPlan) currencies.push('eur');

  return {
    month: input.month,
    days: dayRows,
    totals,
    byKind: month.byKind(),
    byModel: month.byModel(input.models),
    currencies,
    firstMonth: input.firstMonth,
    ...(input.costs ? { costs: monthCosts(input.costs, month.total.eurMicros, input.now >= from && input.now < to) } : {}),
  };
}
