import { afterEach, describe, expect, it } from 'vitest';
import { clock } from '../time.js';

describe('clock', () => {
  afterEach(() => {
    clock.reset();
  });

  it('returns the wall clock by default', () => {
    const before = Date.now();
    const now = clock.now().getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });

  it('freezes time when a test sets it', () => {
    clock.setTime('2026-12-01T12:00:00.000Z');
    expect(clock.nowIso()).toBe('2026-12-01T12:00:00.000Z');
    expect(clock.nowIso()).toBe('2026-12-01T12:00:00.000Z');
  });

  it('advances frozen time instead of sleeping', () => {
    clock.setTime('2026-12-01T12:00:00.000Z');
    clock.advance(15 * 60 * 1000);
    expect(clock.nowIso()).toBe('2026-12-01T12:15:00.000Z');
  });

  it('returns to the real wall clock on reset', () => {
    clock.setTime('2020-01-01T00:00:00.000Z');
    clock.reset();
    expect(clock.now().getUTCFullYear()).toBeGreaterThan(2020);
  });

  it('accepts a Date or epoch milliseconds', () => {
    clock.setTime(new Date('2026-01-01T00:00:00.000Z'));
    expect(clock.nowIso()).toBe('2026-01-01T00:00:00.000Z');

    clock.setTime(Date.parse('2026-02-01T00:00:00.000Z'));
    expect(clock.nowIso()).toBe('2026-02-01T00:00:00.000Z');
  });

  it('advances from the wall clock when time is not frozen', () => {
    const before = Date.now();
    clock.advance(1_000);
    expect(clock.now().getTime()).toBeGreaterThanOrEqual(before + 1_000);
  });

  it('rejects an invalid instant', () => {
    expect(() => {
      clock.setTime('not-a-date');
    }).toThrow(TypeError);
  });
});
