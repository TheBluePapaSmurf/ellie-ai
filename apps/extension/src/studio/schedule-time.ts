/** Pure helpers for TikTok Studio's date and time pickers (browser local time). */

export interface LocalSlot {
  year: number;
  /** 0–11 */
  month: number;
  day: number;
  hour: string;
  minute: string;
}

/** The scheduled moment in the browser's own time zone (Studio shows "Local Time"). */
export function localSlot(iso: string): LocalSlot {
  const at = new Date(iso);
  return {
    year: at.getFullYear(),
    month: at.getMonth(),
    day: at.getDate(),
    hour: String(at.getHours()).padStart(2, '0'),
    minute: String(at.getMinutes()).padStart(2, '0'),
  };
}

/** Months to move the calendar: positive = forward. */
export function monthSteps(shown: { year: number; month: number }, target: { year: number; month: number }): number {
  return (target.year - shown.year) * 12 + (target.month - shown.month);
}

/** Month names by language (first letters are enough: English and Dutch). */
const MONTH_NAMES: readonly (readonly string[])[] = [
  ['jan'], ['feb'], ['mar', 'maa', 'mrt'], ['apr'], ['may', 'mei'], ['jun'], ['jul'], ['aug'], ['sep'], ['oct', 'okt'], ['nov'], ['dec'],
];

function monthIndex(name: string): number {
  const word = name.trim().toLowerCase().replace(/\.$/, '');
  if (word.length < 3 || !/^\p{L}+$/u.test(word)) return -1;
  return MONTH_NAMES.findIndex((names) => names.some((n) => word.startsWith(n)));
}

/** "December" / "december" + "2026" → { year, month }, or null for an unknown language. */
export function parseCalendarTitle(month: string, year: string): { year: number; month: number } | null {
  const index = monthIndex(month);
  return index >= 0 && /^\d{4}$/.test(year.trim()) ? { year: Number(year.trim()), month: index } : null;
}

/**
 * Index of the target day among the calendar's cells. The grid starts and ends with days of the
 * neighbouring months, so the shown month runs from the first "1" up to the next "1".
 */
export function dayCellIndex(cellTexts: readonly string[], day: number): number {
  const first = cellTexts.findIndex((t) => t.trim() === '1');
  if (first < 0) return -1;
  for (let i = first; i < cellTexts.length; i++) {
    if (i > first && cellTexts[i]!.trim() === '1') break;
    if (Number(cellTexts[i]!.trim()) === day) return i;
  }
  return -1;
}

/**
 * Does the date picker's label show the target day? Reads "Dec 7, 2026" and "7 dec. 2026" (any
 * order of day, month and year); labels it can't read pass.
 */
export function dateLabelMatches(label: string, slot: LocalSlot): boolean {
  const parts = label.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
  const year = parts.find((p) => /^\d{4}$/.test(p));
  const day = parts.find((p) => /^\d{1,2}$/.test(p));
  const month = parts.map(monthIndex).find((m) => m >= 0);
  if (!year || !day || month === undefined || parts.length !== 3) return true;
  return Number(year) === slot.year && month === slot.month && Number(day) === slot.day;
}
