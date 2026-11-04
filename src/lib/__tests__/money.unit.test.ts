import { describe, expect, it } from 'vitest';
import { fromApiKobo, MAX_SAFE_KOBO, sumKobo, toApiKobo } from '../money.js';

describe('money helpers', () => {
  it('serializes kobo as a safe integer', () => {
    expect(toApiKobo(4_500_000n)).toBe(4_500_000);
    expect(toApiKobo(0n)).toBe(0);
  });

  it('refuses to serialize kobo beyond the safe integer range', () => {
    expect(() => toApiKobo(MAX_SAFE_KOBO + 1n)).toThrow(RangeError);
    expect(() => toApiKobo(-MAX_SAFE_KOBO - 1n)).toThrow(RangeError);
  });

  it('parses kobo from the API boundary into bigint', () => {
    expect(fromApiKobo(10_000)).toBe(10_000n);
    expect(fromApiKobo(0)).toBe(0n);
  });

  it('rejects fractional and negative kobo at the API boundary', () => {
    expect(() => fromApiKobo(10.5)).toThrow(RangeError);
    expect(() => fromApiKobo(-1)).toThrow(RangeError);
    expect(() => fromApiKobo(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('sums kobo without going through number', () => {
    expect(sumKobo([1n, 2n, 3n])).toBe(6n);
    expect(sumKobo([])).toBe(0n);
    expect(sumKobo([MAX_SAFE_KOBO, 1n])).toBe(MAX_SAFE_KOBO + 1n);
  });
});
