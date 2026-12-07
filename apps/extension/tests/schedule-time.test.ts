import { describe, expect, it } from 'vitest';
import { dateLabelMatches, dayCellIndex, monthSteps, parseCalendarTitle } from '../src/studio/schedule-time';

describe('TikTok Studio date picker helpers', () => {
  // December 2026 as Studio shows it: Sun-first, with 29–30 Nov before and 1–2 Jan after.
  const december = ['29', '30', ...Array.from({ length: 31 }, (_, i) => String(i + 1)), '1', '2'];

  it('finds a day of the shown month, not of the neighbouring months', () => {
    expect(dayCellIndex(december, 1)).toBe(2);
    expect(dayCellIndex(december, 30)).toBe(31);
    expect(dayCellIndex(december, 31)).toBe(32);
    expect(dayCellIndex(['30', '31'], 1)).toBe(-1);
  });

  it('counts the months to move the calendar', () => {
    expect(monthSteps({ year: 2026, month: 11 }, { year: 2027, month: 0 })).toBe(1);
    expect(monthSteps({ year: 2026, month: 11 }, { year: 2026, month: 11 })).toBe(0);
  });

  it('reads the calendar title and the date label', () => {
    expect(parseCalendarTitle('December', '2026')).toEqual({ year: 2026, month: 11 });
    expect(parseCalendarTitle('', '')).toBeNull();
    const slot = { year: 2026, month: 11, day: 7, hour: '09', minute: '05' };
    expect(dateLabelMatches('Dec 7, 2026', slot)).toBe(true);
    expect(dateLabelMatches('Dec 8, 2026', slot)).toBe(false);
    expect(dateLabelMatches('morgen', slot)).toBe(true);
  });

  it('reads Dutch calendars too', () => {
    expect(parseCalendarTitle('december', '2026')).toEqual({ year: 2026, month: 11 });
    expect(parseCalendarTitle('maart', '2027')).toEqual({ year: 2027, month: 2 });
    expect(parseCalendarTitle('mei', '2027')).toEqual({ year: 2027, month: 4 });
    expect(parseCalendarTitle('oktober', '2027')).toEqual({ year: 2027, month: 9 });
    expect(parseCalendarTitle('2026', '12')).toBeNull();
    const slot = { year: 2026, month: 11, day: 7, hour: '09', minute: '05' };
    expect(dateLabelMatches('7 dec. 2026', slot)).toBe(true);
    expect(dateLabelMatches('8 dec 2026', slot)).toBe(false);
    expect(dateLabelMatches('7 jan 2026', slot)).toBe(false);
  });
});
