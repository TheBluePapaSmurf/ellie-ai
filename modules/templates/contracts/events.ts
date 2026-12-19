/**
 * Commercial events a user's own template can be meant for (Daily Drops only uses such a template
 * in the days before one). Each event is a RULE, so every year works out by itself; nothing is
 * stored per year except the moon-calendar table. Dates are local calendar days ("2027-12-25").
 */

export type EventRule =
  /** Same day every year; `sundayShift` moves it when it falls on a Sunday (King's Day → the 26th). */
  | { kind: 'fixed'; month: number; day: number; sundayShift?: number }
  /** The n-th weekday of a month (0 = Sunday), plus `offset` days (Black Friday = 4th Thursday + 1). */
  | { kind: 'nthWeekday'; month: number; weekday: number; n: number; offset?: number }
  /** Easter Sunday plus `offset` days (Carnival, Ascension, Pentecost). */
  | { kind: 'easter'; offset: number }
  /** Moon calendar: the date per year ("MM-DD"). A year not in the table has no date. */
  | { kind: 'table'; dates: Readonly<Record<number, string>> };

export interface CommercialEvent {
  key: string;
  name: string;
  emoji: string;
  rule: EventRule;
  /** How many days before the event a template for it joins Daily Drops (up to the day itself). */
  leadDays: number;
}

const fixed = (month: number, day: number, extra: { sundayShift?: number } = {}): EventRule => ({ kind: 'fixed', month, day, ...extra });

/** In calendar order. Moon dates (sources checked 2026-12-19) can move a day with the sighting. */
export const COMMERCIAL_EVENTS = [
  { key: 'new-year', name: 'New Year', emoji: '🎆', rule: fixed(1, 1), leadDays: 30 },
  { key: 'blue-monday', name: 'Blue Monday', emoji: '💙', rule: { kind: 'nthWeekday', month: 1, weekday: 1, n: 3 }, leadDays: 14 },
  {
    key: 'chinese-new-year',
    name: 'Chinese New Year',
    emoji: '🧧',
    rule: { kind: 'table', dates: { 2027: '02-06', 2028: '01-26', 2029: '02-13', 2030: '02-03' } },
    leadDays: 21,
  },
  { key: 'valentines-day', name: "Valentine's Day", emoji: '❤️', rule: fixed(2, 14), leadDays: 30 },
  { key: 'carnival', name: 'Carnival', emoji: '🎭', rule: { kind: 'easter', offset: -49 }, leadDays: 30 },
  { key: 'womens-day', name: "International Women's Day", emoji: '💐', rule: fixed(3, 8), leadDays: 14 },
  {
    key: 'eid-al-fitr',
    name: 'Eid al-Fitr',
    emoji: '🌙',
    rule: { kind: 'table', dates: { 2027: '03-09', 2028: '02-26', 2029: '02-14', 2030: '02-04' } },
    leadDays: 30,
  },
  { key: 'easter', name: 'Easter', emoji: '🐣', rule: { kind: 'easter', offset: 0 }, leadDays: 30 },
  { key: 'kings-day', name: "King's Day", emoji: '👑', rule: fixed(4, 27, { sundayShift: -1 }), leadDays: 30 },
  { key: 'mothers-day', name: "Mother's Day", emoji: '🌷', rule: { kind: 'nthWeekday', month: 5, weekday: 0, n: 2 }, leadDays: 30 },
  { key: 'ascension', name: 'Ascension Day', emoji: '🌤️', rule: { kind: 'easter', offset: 39 }, leadDays: 14 },
  {
    key: 'eid-al-adha',
    name: 'Eid al-Adha',
    emoji: '🕌',
    rule: { kind: 'table', dates: { 2027: '05-16', 2028: '05-05', 2029: '04-24', 2030: '04-14' } },
    leadDays: 21,
  },
  { key: 'pentecost', name: 'Pentecost', emoji: '🕊️', rule: { kind: 'easter', offset: 49 }, leadDays: 14 },
  { key: 'graduation', name: 'Graduation', emoji: '🎓', rule: fixed(6, 15), leadDays: 30 },
  { key: 'fathers-day', name: "Father's Day", emoji: '👔', rule: { kind: 'nthWeekday', month: 6, weekday: 0, n: 3 }, leadDays: 30 },
  { key: 'summer-holiday', name: 'Summer holiday', emoji: '☀️', rule: fixed(7, 15), leadDays: 45 },
  { key: 'pride', name: 'Pride', emoji: '🏳️‍🌈', rule: { kind: 'nthWeekday', month: 8, weekday: 6, n: 1 }, leadDays: 21 },
  { key: 'back-to-school', name: 'Back to school', emoji: '🎒', rule: fixed(9, 1), leadDays: 30 },
  { key: 'animal-day', name: 'World Animal Day', emoji: '🐾', rule: fixed(10, 4), leadDays: 14 },
  { key: 'teachers-day', name: "Teachers' Day", emoji: '🍎', rule: fixed(10, 5), leadDays: 14 },
  { key: 'halloween', name: 'Halloween', emoji: '🎃', rule: fixed(10, 31), leadDays: 21 },
  { key: 'singles-day', name: "Singles' Day (11.11)", emoji: '🛍️', rule: fixed(11, 11), leadDays: 14 },
  { key: 'black-friday', name: 'Black Friday', emoji: '🏷️', rule: { kind: 'nthWeekday', month: 11, weekday: 4, n: 4, offset: 1 }, leadDays: 21 },
  { key: 'cyber-monday', name: 'Cyber Monday', emoji: '💻', rule: { kind: 'nthWeekday', month: 11, weekday: 4, n: 4, offset: 4 }, leadDays: 14 },
  { key: 'sinterklaas', name: 'Sinterklaas', emoji: '🎁', rule: fixed(12, 5), leadDays: 45 },
  { key: 'double-twelve', name: '12.12 sale', emoji: '🛒', rule: fixed(12, 12), leadDays: 14 },
  { key: 'christmas', name: 'Christmas', emoji: '🎄', rule: fixed(12, 25), leadDays: 60 },
  { key: 'new-years-eve', name: "New Year's Eve", emoji: '🥂', rule: fixed(12, 31), leadDays: 30 },
] as const satisfies readonly CommercialEvent[];

export type CommercialEventKey = (typeof COMMERCIAL_EVENTS)[number]['key'];
export const COMMERCIAL_EVENT_KEYS = COMMERCIAL_EVENTS.map((event) => event.key) as [CommercialEventKey, ...CommercialEventKey[]];

/**
 * Daily Drop posts go online the day after the run (the TikTok scheduler plans the next local
 * day), so event templates are judged by that day: a run on 25 December posts on Boxing Day.
 */
export const POST_DAY_OFFSET_DAYS = 1;

/** A template's own lead time (overrides every chosen event's default). */
export const EVENT_LEAD_DAYS = { min: 7, max: 90 } as const;

const BY_KEY = new Map<string, CommercialEvent>(COMMERCIAL_EVENTS.map((event) => [event.key, event]));

export function commercialEvent(key: string): CommercialEvent | undefined {
  return BY_KEY.get(key);
}

export function isCommercialEventKey(key: string): key is CommercialEventKey {
  return BY_KEY.has(key);
}

const DAY_MS = 86_400_000;
const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day));
const iso = (date: Date) => date.toISOString().slice(0, 10);
const parse = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return utc(y!, m!, d!);
};

/** "2027-12-25" + n days. */
export function addDays(day: string, days: number): string {
  return iso(new Date(parse(day).getTime() + days * DAY_MS));
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((parse(to).getTime() - parse(from).getTime()) / DAY_MS);
}

/** Easter Sunday (Gregorian, anonymous algorithm). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(utc(year, month, day));
}

/** The event's date in a year, or null (a moon date not in the table). */
export function eventDate(event: CommercialEvent, year: number): string | null {
  const rule = event.rule;
  switch (rule.kind) {
    case 'fixed': {
      const date = utc(year, rule.month, rule.day);
      return iso(rule.sundayShift && date.getUTCDay() === 0 ? new Date(date.getTime() + rule.sundayShift * DAY_MS) : date);
    }
    case 'nthWeekday': {
      const first = utc(year, rule.month, 1);
      const day = 1 + ((rule.weekday - first.getUTCDay() + 7) % 7) + (rule.n - 1) * 7;
      return addDays(iso(utc(year, rule.month, day)), rule.offset ?? 0);
    }
    case 'easter':
      return addDays(easterSunday(year), rule.offset);
    case 'table': {
      const date = rule.dates[year];
      return date ? `${year}-${date}` : null;
    }
  }
}

/** The event's first date on or after `day`, or null when the table has none. */
export function nextOccurrence(event: CommercialEvent, day: string): string | null {
  const year = Number(day.slice(0, 4));
  for (const y of [year, year + 1]) {
    const date = eventDate(event, y);
    if (date && date >= day) return date;
  }
  return null;
}

export interface EventWindow {
  key: string;
  /** The event's next date. */
  date: string;
  /** First day a template for it joins Daily Drops. */
  from: string;
  /** `day` lies in [from, date]. */
  active: boolean;
}

/**
 * Where a template with these events stands on `day` (the day its posts go online): the soonest
 * ACTIVE event (the nearest date wins when windows overlap), else the event whose window opens
 * first. null = no events (always on) or none has a known next date. `leadDays` = the template's
 * own lead time (null = each event's default).
 */
export function eventWindow(events: readonly string[], leadDays: number | null, day: string): EventWindow | null {
  const windows: EventWindow[] = [];
  for (const key of events) {
    const event = commercialEvent(key);
    if (!event) continue;
    const date = nextOccurrence(event, day);
    if (!date) continue;
    const from = addDays(date, -(leadDays ?? event.leadDays));
    windows.push({ key, date, from, active: from <= day });
  }
  const active = windows.filter((w) => w.active).sort((a, b) => a.date.localeCompare(b.date));
  if (active.length > 0) return active[0]!;
  return windows.sort((a, b) => a.from.localeCompare(b.from))[0] ?? null;
}

/** Today in the browser's own time zone ("2026-12-19"). */
export function localToday(now = new Date()): string {
  return now.toLocaleDateString('en-CA');
}

/** The day a Daily Drop made today goes online: event templates are judged by it. */
export function postDay(now = new Date()): string {
  return addDays(localToday(now), POST_DAY_OFFSET_DAYS);
}

/** "2027-12-25" → "25 Dec 2027" (the year only when it isn't this year). */
export function formatEventDay(day: string, today = localToday()): string {
  const date = new Date(`${day}T00:00:00Z`);
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
}
