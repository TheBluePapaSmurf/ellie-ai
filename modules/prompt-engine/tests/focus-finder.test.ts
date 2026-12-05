import { describe, expect, it } from 'vitest';
import { fakeTextModelAnswer } from '../domain/fake-answers';
import { FocusFinderV1, fakeFocusAnswer } from '../domain/focus-finder';

const finder = new FocusFinderV1();

describe('focus finder', () => {
  it('asks for positions only, never who someone is', () => {
    const request = finder.request();
    expect(request.system).toContain('Do not identify or describe who a person is');
    expect(JSON.stringify(request.responseSchema)).toContain('ymin');
  });

  it('turns the 0–1000 grid into clamped fractions and drops tiny or swapped boxes', () => {
    const areas = finder.parse({
      boxes: [
        { label: 'head', ymin: 100, xmin: 400, ymax: 300, xmax: 600 },
        { label: 'inset', ymin: 900, xmin: 1200, ymax: 500, xmax: 800 },
        { label: 'other', ymin: 10, xmin: 10, ymax: 15, xmax: 15 },
      ],
    });
    expect(areas).toHaveLength(2);
    expect(areas![0]).toMatchObject({ label: 'head', x: 0.4, y: 0.1 });
    expect(areas![0]!.w).toBeCloseTo(0.2);
    expect(areas![1]).toMatchObject({ label: 'inset', x: 0.8, y: 0.5 });
    expect(areas![1]!.w).toBeCloseTo(0.2);
    expect(areas![1]!.h).toBeCloseTo(0.4);
  });

  it('answers null for unusable output, and the fake text model answers focus requests', () => {
    expect(finder.parse({ nope: true })).toBeNull();
    expect(finder.parse({ boxes: [] })).toBeNull();
    expect(finder.parse({ boxes: [{ label: 'face of someone', ymin: 0, xmin: 0, ymax: 500, xmax: 500 }] })).toBeNull();
    expect(fakeTextModelAnswer(finder.request())).toEqual(fakeFocusAnswer());
  });
});
