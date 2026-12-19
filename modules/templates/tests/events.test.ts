import { describe, expect, it } from 'vitest';
import { COMMERCIAL_EVENTS, SaveCustomTemplateInput, commercialEvent, easterSunday, eventDate, eventWindow, nextOccurrence } from '../contracts';

const date = (key: string, year: number) => eventDate(commercialEvent(key)!, year);

describe('commercial event dates', () => {
  it('computes Easter and the days that hang on it', () => {
    expect(easterSunday(2027)).toBe('2027-03-28');
    expect(easterSunday(2028)).toBe('2028-04-16');
    expect(easterSunday(2029)).toBe('2029-04-01');
    expect(date('carnival', 2027)).toBe('2027-02-07');
    expect(date('ascension', 2027)).toBe('2027-05-06');
    expect(date('pentecost', 2027)).toBe('2027-05-16');
  });

  it('finds the n-th weekday of a month', () => {
    expect(date('mothers-day', 2027)).toBe('2027-05-09');
    expect(date('fathers-day', 2027)).toBe('2027-06-20');
    expect(date('blue-monday', 2027)).toBe('2027-01-18');
    expect(date('black-friday', 2027)).toBe('2027-11-26');
    expect(date('cyber-monday', 2027)).toBe('2027-11-29');
    expect(date('black-friday', 2026)).toBe('2026-11-27');
  });

  it("moves King's Day to the 26th when the 27th is a Sunday", () => {
    expect(date('kings-day', 2027)).toBe('2027-04-27');
    expect(date('kings-day', 2031)).toBe('2031-04-26');
  });

  it('reads moon dates from the table and has none outside it', () => {
    expect(date('chinese-new-year', 2028)).toBe('2028-01-26');
    expect(date('eid-al-fitr', 2031)).toBeNull();
  });

  it('every event has a date in 2027–2030', () => {
    for (const event of COMMERCIAL_EVENTS) for (const year of [2027, 2028, 2029, 2030]) expect(eventDate(event, year), `${event.key} ${year}`).not.toBeNull();
  });

  it('next occurrence: this year until the day itself, then next year', () => {
    const christmas = commercialEvent('christmas')!;
    expect(nextOccurrence(christmas, '2026-12-25')).toBe('2026-12-25');
    expect(nextOccurrence(christmas, '2026-12-26')).toBe('2027-12-25');
  });
});

describe('eventWindow', () => {
  it('is active from lead days before the event up to the day itself', () => {
    expect(eventWindow(['christmas'], null, '2027-10-25')).toMatchObject({ active: false, from: '2027-10-26', date: '2027-12-25' });
    expect(eventWindow(['christmas'], null, '2027-10-26')).toMatchObject({ active: true });
    expect(eventWindow(['christmas'], null, '2027-12-25')).toMatchObject({ active: true });
    // After the day: rests until next year's window.
    expect(eventWindow(['christmas'], null, '2027-12-26')).toMatchObject({ active: false, from: '2028-10-26' });
  });

  it("uses the template's own lead time for every event", () => {
    expect(eventWindow(['valentines-day'], 10, '2027-02-03')).toMatchObject({ active: false, from: '2027-02-04' });
    expect(eventWindow(['valentines-day'], null, '2027-02-03')).toMatchObject({ active: true });
  });

  it('the nearest active event wins when windows overlap', () => {
    expect(eventWindow(['christmas', 'sinterklaas'], null, '2027-11-20')).toMatchObject({ key: 'sinterklaas', active: true });
    expect(eventWindow(['christmas', 'sinterklaas'], null, '2027-12-06')).toMatchObject({ key: 'christmas', active: true });
  });

  it('no events = null (always on)', () => {
    expect(eventWindow([], null, '2027-01-01')).toBeNull();
  });
});

describe('SaveCustomTemplateInput events', () => {
  const base = { name: 'X', positivePrompt: 'A candid photo of {product} on a table.', scene: {}, productIds: ['0198c8d2-1111-7000-8000-000000000001'], aspectRatio: '3:4', standardNegatives: false, safeArea: false };

  it('defaults to no events and accepts known keys once', () => {
    expect(SaveCustomTemplateInput.parse(base)).toMatchObject({ events: [], eventLeadDays: null });
    expect(SaveCustomTemplateInput.parse({ ...base, events: ['christmas', 'christmas'] }).events).toEqual(['christmas']);
  });

  it('refuses unknown events and lead days out of range', () => {
    expect(SaveCustomTemplateInput.safeParse({ ...base, events: ['birthday'] }).success).toBe(false);
    expect(SaveCustomTemplateInput.safeParse({ ...base, events: ['christmas'], eventLeadDays: 3 }).success).toBe(false);
  });

  it('allows a 10,000-character prompt', () => {
    expect(SaveCustomTemplateInput.safeParse({ ...base, positivePrompt: `{product} ${'x'.repeat(9_980)}` }).success).toBe(true);
    expect(SaveCustomTemplateInput.safeParse({ ...base, positivePrompt: 'x'.repeat(10_001) }).success).toBe(false);
  });
});
