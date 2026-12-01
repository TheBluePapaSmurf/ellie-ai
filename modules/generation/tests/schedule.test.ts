import { describe, expect, it } from 'vitest';
import { staggerOffsetsMs } from '../domain/schedule';

describe('staggerOffsetsMs', () => {
  it('starts a burst immediately and spaces the rest at the model rate', () => {
    // 60 rpm, 4 concurrent: 4 now, then one per second.
    expect(staggerOffsetsMs(7, 60, 4)).toEqual([0, 0, 0, 0, 1000, 2000, 3000]);
  });

  it('never bursts more than the rate allows and handles tiny batches', () => {
    expect(staggerOffsetsMs(3, 2, 8)).toEqual([0, 0, 30_000]);
    expect(staggerOffsetsMs(1, 60, 4)).toEqual([0]);
  });
});
