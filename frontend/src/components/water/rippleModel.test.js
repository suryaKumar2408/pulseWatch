import { describe, expect, it } from 'vitest';
import {
  addRipple,
  pruneExpired,
  shouldSpawnPointerRipple,
  speedToStrength,
} from './rippleModel.js';

describe('ripple model', () => {
  it('keeps the newest 24 ripples when the ring buffer overflows', () => {
    const ripples = Array.from({ length: 24 }, (_, id) => ({ id }));
    const next = addRipple(ripples, { id: 24 });

    expect(next).toHaveLength(24);
    expect(next[0].id).toBe(1);
    expect(next[23].id).toBe(24);
    expect(ripples[0].id).toBe(0);
  });

  it('prunes ripples after their lifetime while retaining active ripples', () => {
    const ripples = [
      { id: 'expired', startTime: 0 },
      { id: 'active', startTime: 400 },
    ];

    expect(pruneExpired(ripples, 2100, 2000).map(({ id }) => id)).toEqual(['active']);
  });

  it('requires both the pointer interval and distance thresholds', () => {
    const previous = { x: 10, y: 10, time: 100 };

    expect(shouldSpawnPointerRipple(previous, { x: 34, y: 10, time: 159 })).toBe(false);
    expect(shouldSpawnPointerRipple(previous, { x: 33, y: 10, time: 160 })).toBe(false);
    expect(shouldSpawnPointerRipple(previous, { x: 34, y: 10, time: 160 })).toBe(true);
  });

  it('clamps pointer speed to the configured ripple strength range', () => {
    expect(speedToStrength(-2)).toBe(0.12);
    expect(speedToStrength(100)).toBe(0.65);
  });
});
