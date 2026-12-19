import { describe, expect, it } from 'vitest';
import { MAX_DESCRIPTION, postDescription, postHashtags } from '../contracts';
import { freePlannedSlot, nextFreeSlot, planSlots, spreadPick, zonedTime, type SlotRules } from '../domain/slots';
import { afterFailure, shownStatus } from '../domain/tasks';

const rules: SlotRules = { timeZone: 'Europe/Amsterdam', startMinute: 5 * 60, endMinute: 23 * 60 + 55, gapMinutes: 20, stepMinutes: 5, leadMinutes: 20, maxDays: 10 };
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
    expect(hour * 60 + minute).toBeGreaterThanOrEqual(5 * 60);
    expect(hour * 60 + minute).toBeLessThanOrEqual(23 * 60 + 55);
    expect(minute % 5).toBe(0);
    expect(slot.getTime()).toBeGreaterThanOrEqual(now.getTime() + 20 * MIN);
    if (i > 0) expect(slot.getTime() - slots[i - 1]!.getTime()).toBeGreaterThanOrEqual(20 * MIN);
  }
}

describe('planSlots', () => {
  it('spreads a morning drop over the rest of the day between 05:00 and 23:55, at least 20 minutes apart', () => {
    const now = new Date('2026-12-07T05:30:00Z'); // 06:30 in Amsterdam
    const slots = planSlots(10, now, 'run-a', rules);
    expect(slots).toHaveLength(10);
    expectValid(slots, now);
    expect(new Set(slots.map((s) => local(s).date))).toEqual(new Set(['2026-12-07']));
  });

  it('spreads 25 posts evenly over the whole day: about 45 minutes apart, never closer than 20', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    for (const seed of ['a', 'b', 'c', 'd']) {
      const slots = planSlots(25, now, seed, { ...rules, startDay: 1 });
      expectValid(slots, now);
      const gaps = slots.slice(1).map((s, i) => (s.getTime() - slots[i]!.getTime()) / MIN);
      const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      expect(mean).toBeGreaterThan(40);
      expect(mean).toBeLessThan(48);
      expect(Math.max(...gaps)).toBeLessThan(75); // no long empty stretch
      const first = local(slots[0]!);
      const last = local(slots.at(-1)!);
      expect(first.hour * 60 + first.minute).toBeLessThan(6 * 60);
      expect(last.hour * 60 + last.minute).toBeGreaterThan(23 * 60);
    }
  });

  it('is the same for the same drop and differs between drops', () => {
    const now = new Date('2026-12-07T05:30:00Z');
    expect(planSlots(8, now, 'run-a', rules)).toEqual(planSlots(8, now, 'run-a', rules));
    expect(planSlots(8, now, 'run-a', rules)).not.toEqual(planSlots(8, now, 'run-b', rules));
  });

  it('passes what doesn’t fit today on to the next day', () => {
    const now = new Date('2026-12-07T20:00:00Z'); // 21:00: room for 8 posts (21:20 … 23:55)
    const slots = planSlots(10, now, 'late', rules);
    expectValid(slots, now);
    expect(slots.filter((s) => local(s).date === '2026-12-07')).toHaveLength(8);
    expect(slots.filter((s) => local(s).date === '2026-12-08')).toHaveLength(2);
  });

  it('fits a 50-product drop in one day and keeps local hours across a DST switch', () => {
    const now = new Date('2026-03-28T03:00:00Z'); // the night after has the summer-time switch
    const slots = planSlots(50, now, 'big', { ...rules, startDay: 1 });
    expect(slots).toHaveLength(50);
    expectValid(slots, now);
    expect(new Set(slots.map((s) => local(s).date))).toEqual(new Set(['2026-03-29']));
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
    const slots = planSlots(60, now, 'big-next', { ...rules, startDay: 1 });
    expect(slots.filter((s) => local(s).date === '2026-12-08')).toHaveLength(57);
    expect(slots.filter((s) => local(s).date === '2026-12-09')).toHaveLength(3);
    expect(() => planSlots(57 * 9 + 1, now, 'too-many', { ...rules, startDay: 1 })).toThrow();
  });

  it('converts local wall-clock times in winter and summer', () => {
    expect(zonedTime('2026-12-07', 7, 0, 'Europe/Amsterdam').toISOString()).toBe('2026-12-07T06:00:00.000Z');
    expect(zonedTime('2026-07-07', 7, 0, 'Europe/Amsterdam').toISOString()).toBe('2026-07-07T05:00:00.000Z');
  });
});

describe('nextFreeSlot', () => {
  it('takes the roomiest free time of the day, not the first one', () => {
    const now = new Date('2026-12-07T09:00:00Z'); // 10:00 local → earliest 10:20
    const taken = [new Date('2026-12-07T09:20:00Z'), new Date('2026-12-07T09:45:00Z')]; // 10:20, 10:45
    const slot = nextFreeSlot(taken, now, rules)!;
    expect(local(slot)).toMatchObject({ hour: 17, minute: 20 }); // halfway the free stretch 10:45 … 23:55
  });

  it('fills the widest gap between planned posts (of any drop)', () => {
    const now = new Date('2026-12-07T04:00:00Z'); // 05:00 local
    const day = (h: number, m = 0) => zonedTime('2026-12-07', h, m, 'Europe/Amsterdam');
    const taken = [day(5, 30), day(6, 0), day(9, 0), day(9, 30), day(23, 0)];
    const slot = nextFreeSlot(taken, now, rules)!;
    expect(local(slot)).toMatchObject({ hour: 16, minute: 15 }); // middle of 09:30 … 23:00
  });

  it('says so when there is no room at all', () => {
    expect(nextFreeSlot([], new Date('2026-12-07T10:00:00Z'), { ...rules, maxDays: 0 })).toBeNull();
  });
});

describe('a drop’s full plan', () => {
  const now = new Date('2026-12-07T10:00:00Z');
  const plan = planSlots(10, now, 'drop', { ...rules, startDay: 1 });

  it('spreads the first finished posts over the whole plan', () => {
    const picked = spreadPick(plan, 3);
    expect(picked).toEqual([plan[1], plan[5], plan[8]]);
    expect(spreadPick(plan, 12)).toEqual(plan);
  });

  it('gives a later post the first planned time that is still free', () => {
    const taken = spreadPick(plan, 3);
    expect(freePlannedSlot(plan, taken, now, rules)).toEqual(plan[0]);
    expect(freePlannedSlot(plan, [...plan], now, rules)).toBeNull();
    // A time of another drop too close to a planned one takes that one out.
    const other = new Date(plan[0]!.getTime() + 5 * MIN);
    expect(freePlannedSlot(plan, [...taken, other], now, rules)).toEqual(plan[2]);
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

  it('puts at most 5 hashtags in a post (own templates add theirs), also for posts written with more', () => {
    expect(postHashtags(['#a', 'b', '#a', 'c', 'd', 'e', 'f', 'g'])).toEqual(['#a', '#b', '#c', '#d', '#e']);
    expect(postDescription('Hoi', ['a', 'b', 'c', 'd', 'e', 'f'])).toBe('Hoi\n\n#a #b #c #d #e');
  });
});
