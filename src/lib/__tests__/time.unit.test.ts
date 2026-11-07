import { afterEach, describe, expect, it } from 'vitest';
import {
  addStayDays,
  clock,
  diffStayDays,
  isValidStayDate,
  lagosDayBounds,
  parseStayDate,
  stayDatesInclusive,
  todayInLagos,
  toStayDateString,
} from '../time.js';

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

describe('stay dates (Africa/Lagos)', () => {
  afterEach(() => {
    clock.reset();
  });

  it('parses and formats valid YYYY-MM-DD calendar dates', () => {
    const parsed = parseStayDate('2026-12-20');
    expect(parsed.toISOString()).toBe('2026-12-20T00:00:00.000Z');
    expect(toStayDateString(parsed)).toBe('2026-12-20');
    expect(isValidStayDate('2026-12-20')).toBe(true);
  });

  it('rejects malformed or impossible calendar dates', () => {
    expect(() => parseStayDate('2026/12/20')).toThrow(RangeError);
    expect(() => parseStayDate('2026-02-30')).toThrow(RangeError);
    expect(() => parseStayDate('2026-13-01')).toThrow(RangeError);
    expect(isValidStayDate('2026-02-30')).toBe(false);
    expect(isValidStayDate('not-a-date')).toBe(false);
  });

  it('resolves today in Africa/Lagos (UTC+1)', () => {
    // 23:30Z on Dec 19 is 00:30 WAT on Dec 20 in Lagos.
    clock.setTime('2026-12-19T23:30:00.000Z');
    expect(todayInLagos()).toBe('2026-12-20');
  });

  it('adds days, diffs days, and lists inclusive stay dates', () => {
    expect(addStayDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(diffStayDays('2026-12-20', '2026-12-23')).toBe(3);
    expect(stayDatesInclusive('2026-12-20', '2026-12-22').map(toStayDateString)).toEqual([
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
    ]);
    expect(() => stayDatesInclusive('2026-12-22', '2026-12-20')).toThrow(RangeError);
  });

  it('computes UTC bounds for a Lagos calendar day or range', () => {
    const single = lagosDayBounds('2026-12-20');
    expect(single.start.toISOString()).toBe('2026-12-19T23:00:00.000Z');
    expect(single.end.toISOString()).toBe('2026-12-20T22:59:59.999Z');

    const range = lagosDayBounds('2026-12-20', '2026-12-22');
    expect(range.start.toISOString()).toBe('2026-12-19T23:00:00.000Z');
    expect(range.end.toISOString()).toBe('2026-12-22T22:59:59.999Z');
  });
});

