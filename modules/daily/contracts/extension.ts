/**
 * Zod-free part of the daily contract for the Chrome extension (small bundles).
 * Once the extension is connected it starts the day's drop itself, AFTER it checked the showcase,
 * so new or changed products are in it. The worker's hourly start then leaves this user alone.
 */

export const DAILY_EXTENSION_API = '/api/daily/extension';

/** Who starts a user's drop. */
export type DailyStartBy = 'hour' | 'extension';

/**
 * started: today's drop is being made now; already: today's drop exists (made earlier);
 * disabled: Daily Drops are switched off; not-set-up: no Daily Drop settings saved yet;
 * waiting: too early, the drop starts from the schedule's run hour ("Ready from");
 * due (status only): the run hour has passed and today's drop can be started.
 */
export interface DailyExtensionStartDto {
  state: 'started' | 'already' | 'disabled' | 'not-set-up' | 'waiting' | 'due';
  /** Local date (YYYY-MM-DD) of the drop, in the schedule's time zone. */
  runDate: string | null;
  /** The schedule's run hour (0–23, its own time zone), when set up. */
  runHour?: number;
}
