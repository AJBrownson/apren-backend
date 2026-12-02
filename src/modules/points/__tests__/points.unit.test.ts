import { describe, expect, it } from 'vitest';
import {
  adminPointsAdjustmentSchema,
  pointsLedgerQuerySchema,
} from '../points.schemas.js';
import { computeEarnedPoints } from '../points.service.js';

describe('computeEarnedPoints (ARCHITECTURE.md 7, PRD PT-3)', () => {
  it('computes floor(cashAmountKobo * earnRateBps / 10000 / pointValueKobo) using integer math', () => {
    // 35,000 NGN = 3,500,000 kobo; 2% (200 bps); 1 point = 100 kobo => 700 points
    expect(
      computeEarnedPoints({
        cashAmountKobo: 3_500_000n,
        earnRateBps: 200,
        pointValueKobo: 100n,
      }),
    ).toBe(700);

    // Odd amount floors down without floating-point drift:
    // 149,999 kobo * 200 / (10000 * 100) = 29,999,800 / 1,000,000 = 29 points
    expect(
      computeEarnedPoints({
        cashAmountKobo: 149_999n,
        earnRateBps: 200,
        pointValueKobo: 100n,
      }),
    ).toBe(29);
  });

  it('uses the snapshotted pointValueKobo rather than assuming 100 kobo', () => {
    // At snapshotted 100 kobo/point: 5,000,000 kobo at 200 bps => 1000 points
    expect(
      computeEarnedPoints({
        cashAmountKobo: 5_000_000n,
        earnRateBps: 200,
        pointValueKobo: 100n,
      }),
    ).toBe(1000);

    // At snapshotted 250 kobo/point: 5,000,000 kobo at 200 bps => 400 points
    expect(
      computeEarnedPoints({
        cashAmountKobo: 5_000_000n,
        earnRateBps: 200,
        pointValueKobo: 250n,
      }),
    ).toBe(400);
  });

  it('returns 0 when cash, rate, or pointValueKobo is zero or negative', () => {
    expect(
      computeEarnedPoints({
        cashAmountKobo: 0n,
        earnRateBps: 200,
        pointValueKobo: 100n,
      }),
    ).toBe(0);
    expect(
      computeEarnedPoints({
        cashAmountKobo: 5_000_000n,
        earnRateBps: 0,
        pointValueKobo: 100n,
      }),
    ).toBe(0);
    expect(
      computeEarnedPoints({
        cashAmountKobo: 5_000_000n,
        earnRateBps: 200,
        pointValueKobo: 0n,
      }),
    ).toBe(0);
  });
});

describe('points schemas', () => {
  it('validates pointsLedgerQuerySchema and rejects unknown fields', () => {
    expect(
      pointsLedgerQuerySchema.parse({
        reason: 'SIGNUP_BONUS',
        limit: '10',
      }),
    ).toEqual({
      reason: 'SIGNUP_BONUS',
      limit: '10',
    });

    expect(
      pointsLedgerQuerySchema.safeParse({ reason: 'UNKNOWN_REASON' }).success,
    ).toBe(false);
    expect(
      pointsLedgerQuerySchema.safeParse({ extraField: '1' }).success,
    ).toBe(false);
  });

  it('validates adminPointsAdjustmentSchema and rejects zero delta, short note or unknown fields', () => {
    expect(
      adminPointsAdjustmentSchema.parse({
        delta: -250,
        note: '  Manual correction for duplicate grant  ',
        idempotencyKey: 'adj-1',
      }),
    ).toEqual({
      delta: -250,
      note: 'Manual correction for duplicate grant',
      idempotencyKey: 'adj-1',
    });

    expect(
      adminPointsAdjustmentSchema.safeParse({ delta: 0, note: 'Zero delta' })
        .success,
    ).toBe(false);
    expect(
      adminPointsAdjustmentSchema.safeParse({ delta: 100, note: 'ab' }).success,
    ).toBe(false);
    expect(
      adminPointsAdjustmentSchema.safeParse({
        delta: 100,
        note: 'Valid note',
        extra: true,
      }).success,
    ).toBe(false);
  });
});
