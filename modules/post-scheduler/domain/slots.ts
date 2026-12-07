/**
 * Random posting times for a drop (pure). Posts fall on a 5-minute grid between the window's local
 * hours, at least `gapMinutes` apart; a day that is (nearly) over passes the rest to the next day.
 * Seeded: the same drop always gets the same times for the same moment.
 */

export interface SlotRules {
  timeZone: string;
  startHour: number;
  /** Inclusive: a post may be at exactly this hour. */
  endHour: number;
  gapMinutes: number;
  stepMinutes: number;
  leadMinutes: number;
  /** Days ahead to look at, counted from today (today = day 0); the last day is `maxDays - 1`. */
  maxDays: number;
  /** First local day that may get posts (0 = today, 1 = tomorrow). Default 0. */
  startDay?: number;
}

const MINUTE = 60_000;

/** UTC moment of a local wall-clock time in a time zone (DST-safe for daytime hours). */
export function zonedTime(date: string, hour: number, minute: number, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  const offset = offsetMinutes(new Date(guess), timeZone);
  const first = guess - offset * MINUTE;
  // Correct once more when the offset at the real moment differs (around a DST switch).
  const again = offsetMinutes(new Date(first), timeZone);
  return new Date(guess - again * MINUTE);
}

/** Minutes the time zone is ahead of UTC at a moment. */
function offsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return Math.round((local - Math.floor(at.getTime() / MINUTE) * MINUTE) / MINUTE);
}

/** Local date (YYYY-MM-DD) of a moment, `days` later. */
function localDate(at: Date, timeZone: string, days = 0): string {
  const base = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  if (days === 0) return base;
  const [y, m, d] = base.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Deterministic PRNG (mulberry32) from a string seed. */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface DayWindow {
  /** UTC moment of the window's first grid point. */
  origin: Date;
  /** First usable grid index (later on the current day). */
  first: number;
  /** Last grid index (inclusive). */
  last: number;
}

function dayWindows(now: Date, rules: SlotRules): DayWindow[] {
  const days: DayWindow[] = [];
  const earliest = now.getTime() + rules.leadMinutes * MINUTE;
  const last = ((rules.endHour - rules.startHour) * 60) / rules.stepMinutes;
  for (let day = rules.startDay ?? 0; day < rules.maxDays; day++) {
    const origin = zonedTime(localDate(now, rules.timeZone, day), rules.startHour, 0, rules.timeZone);
    const first = Math.max(0, Math.ceil((earliest - origin.getTime()) / (rules.stepMinutes * MINUTE)));
    if (first <= last) days.push({ origin, first, last });
  }
  return days;
}

/** `count` sorted times, the earliest at least `leadMinutes` from now. Throws when they don't fit. */
export function planSlots(count: number, now: Date, seed: string, rules: SlotRules): Date[] {
  if (count <= 0) return [];
  const gap = rules.gapMinutes / rules.stepMinutes;
  const random = seededRandom(seed);
  const slots: Date[] = [];
  let left = count;
  for (const day of dayWindows(now, rules)) {
    if (left === 0) break;
    const capacity = Math.floor((day.last - day.first) / gap) + 1;
    const take = Math.min(left, capacity);
    // Spread `take` posts: random offsets in the slack, sorted, then one gap apart each.
    const slack = day.last - day.first - (take - 1) * gap;
    const offsets = Array.from({ length: take }, () => Math.floor(random() * (slack + 1))).sort((a, b) => a - b);
    offsets.forEach((offset, i) => {
      const index = day.first + offset + i * gap;
      slots.push(new Date(day.origin.getTime() + index * rules.stepMinutes * MINUTE));
    });
    left -= take;
  }
  if (left > 0) throw new Error(`${count} posts don't fit in ${rules.maxDays} days`);
  return slots;
}

/**
 * The earliest free time for a post whose own time has (nearly) passed: on the grid, in the window,
 * at least `leadMinutes` from now and `gapMinutes` from every other post. null = no room.
 */
export function nextFreeSlot(taken: readonly Date[], now: Date, rules: SlotRules): Date | null {
  const gapMs = rules.gapMinutes * MINUTE;
  for (const day of dayWindows(now, rules)) {
    for (let index = day.first; index <= day.last; index++) {
      const at = new Date(day.origin.getTime() + index * rules.stepMinutes * MINUTE);
      if (taken.every((t) => Math.abs(t.getTime() - at.getTime()) >= gapMs)) return at;
    }
  }
  return null;
}
