import { describe, expect, it } from 'vitest';
import { MAX_DESCRIPTION, postDescription, postHashtags } from '../contracts';
import { nextFreeSlot, planSlots, zonedTime, type SlotRules } from '../domain/slots';
import { afterFailure, shownStatus } from '../domain/tasks';

const rules: SlotRules = { timeZone: 'Europe/Amsterdam', startHour: 7, endHour: 23, gapMinutes: 20, stepMinutes: 5, leadMinutes: 20, maxDays: 10 };
const MIN = 60_000;

/** Local "HH:MM" and date in Amsterdam. */
function local(at: Date) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', year: 'numeric', month: '2-digit', day: '2-digit', hourCycle: 'h23' });
  const parts = Object.fromEntries(f.formatToParts(at).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute) };
}

function expectValid(slots: Date[], now: Date) {
  for (const [i, slot] of slots.entries()) {
    const { hour, minute } = local(slot);
    expect(hour * 60 + minute).toBeGreaterThanOrEqual(7 * 60);
    expect(hour * 60 + minute).toBeLessThanOrEqual(23 * 60);
    expect(minute % 5).toBe(0);
    expect(slot.getTime()).toBeGreaterThanOrEqual(now.getTime() + 20 * MIN);
    if (i > 0) expect(slot.getTime() - slots[i - 1]!.getTime()).toBeGreaterThanOrEqual(20 * MIN);
  }
}

describe('planSlots', () => {
  it('spreads a morning drop over the day between 07:00 and 23:00, at least 20 minutes apart', () => {
    const now = new Date('2026-12-07T05:30:00Z'); // 06:30 in Amsterdam
    const slots = planSlots(10, now, 'run-a', rules);
    expect(slots).toHaveLength(10);
    expectValid(slots, now);
    expect(new Set(slots.map((s) => local(s).date))).toEqual(new Set(['2026-12-07']));
  });

  it('is the same for the same drop and differs between drops', () => {
    const now = new Date('2026-12-07T05:30:00Z');
    expect(planSlots(8, now, 'run-a', rules)).toEqual(planSlots(8, now, 'run-a', rules));
    expect(planSlots(8, now, 'run-a', rules)).not.toEqual(planSlots(8, now, 'run-b', rules));
  });

  it('passes what doesn’t fit today on to the next day', () => {
    const now = new Date('2026-12-07T20:00:00Z'); // 21:00: room for 6 posts (21:20 … 23:00)
    const slots = planSlots(8, now, 'late', rules);
    expectValid(slots, now);
    expect(slots.filter((s) => local(s).date === '2026-12-07')).toHaveLength(6);
    expect(slots.filter((s) => local(s).date === '2026-12-08')).toHaveLength(2);
  });

  it('fits a 50-product drop (48 per day) and keeps local hours across a DST switch', () => {
    const now = new Date('2026-03-28T05:00:00Z'); // the night after has the summer-time switch
    const slots = planSlots(50, now, 'big', rules);
    expect(slots).toHaveLength(50);
    expectValid(slots, now);
  });

  it('plans a whole drop on the next local day when asked, also for a late-evening drop', () => {
    const tomorrow = { ...rules, startDay: 1 };
    for (const now of [new Date('2026-12-07T05:30:00Z'), new Date('2026-12-07T22:50:00Z')]) {
      const slots = planSlots(10, now, 'next-day', tomorrow);
      expect(slots).toHaveLength(10);
      expectValid(slots, now);
      expect(new Set(slots.map((s) => local(s).date))).toEqual(new Set(['2026-12-08']));
    }
  });

  it('moves what doesn’t fit tomorrow to the day after, never later than TikTok allows', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    const slots = planSlots(50, now, 'big-next', { ...rules, startDay: 1 });
    expect(slots.filter((s) => local(s).date === '2026-12-08')).toHaveLength(49);
    expect(slots.filter((s) => local(s).date === '2026-12-09')).toHaveLength(1);
    expect(() => planSlots(49 * 9 + 1, now, 'too-many', { ...rules, startDay: 1 })).toThrow();
  });

  it('converts local wall-clock times in winter and summer', () => {
    expect(zonedTime('2026-12-07', 7, 0, 'Europe/Amsterdam').toISOString()).toBe('2026-12-07T06:00:00.000Z');
    expect(zonedTime('2026-07-07', 7, 0, 'Europe/Amsterdam').toISOString()).toBe('2026-07-07T05:00:00.000Z');
  });
});

describe('nextFreeSlot', () => {
  it('takes the earliest time that keeps the gap to the other posts', () => {
    const now = new Date('2026-12-07T09:00:00Z'); // 10:00 local → earliest 10:20
    const taken = [new Date('2026-12-07T09:20:00Z'), new Date('2026-12-07T09:45:00Z')];
    const slot = nextFreeSlot(taken, now, rules)!;
    expect(slot.toISOString()).toBe('2026-12-07T10:05:00.000Z');
  });
});

describe('tasks and post text', () => {
  it('shows unscheduled tasks of an expired drop as expired', () => {
    const now = new Date('2026-12-08T10:00:00Z');
    expect(shownStatus('waiting', new Date('2026-12-08T09:00:00Z'), now)).toBe('expired');
    expect(shownStatus('scheduled', new Date('2026-12-08T09:00:00Z'), now)).toBe('scheduled');
    expect(afterFailure(3, 3)).toBe('failed');
    expect(afterFailure(1, 3)).toBe('waiting');
  });

  it('never hands out a post whose last click may have saved it (unconfirmed)', () => {
    expect(afterFailure(1, 3, 'unconfirmed')).toBe('unconfirmed');
    expect(afterFailure(3, 3, 'unconfirmed')).toBe('unconfirmed');
    expect(afterFailure(1, 3, 'upload')).toBe('waiting');
  });

  it('writes the description as caption + clean hashtags, within TikTok’s limit', () => {
    expect(postDescription('Zo fijn!', ['#glow', 'skin care', 'huid'])).toBe('Zo fijn!\n\n#glow #huid');
    expect(postDescription('x'.repeat(5000), [])).toHaveLength(MAX_DESCRIPTION);
  });

  it('puts at most 3 hashtags in a post, also for posts written with more', () => {
    expect(postHashtags(['#a', 'b', '#a', 'c', 'd', 'e'])).toEqual(['#a', '#b', '#c']);
    expect(postDescription('Hoi', ['a', 'b', 'c', 'd'])).toBe('Hoi\n\n#a #b #c');
  });
});
