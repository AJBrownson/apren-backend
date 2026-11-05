import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS,
  SETTING_KEYS,
  cancellationPolicySchema,
  isSettingKey,
  type SettingKey,
} from '../settings.registry.js';

describe('settings registry', () => {
  it('has a default for every key and every default validates', () => {
    expect(SETTING_KEYS).toHaveLength(Object.keys(SETTINGS).length);
    for (const key of SETTING_KEYS) {
      const parsed = SETTINGS[key].schema.safeParse(DEFAULT_SETTINGS[key]);
      expect(parsed.success, `default for ${key} must validate`).toBe(true);
    }
  });

  it('uses the documented defaults from ARCHITECTURE.md 15', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      commissionBps: 1500,
      pointValueKobo: 100,
      signupBonusPoints: 500,
      earnRateBps: 200,
      holdMinutes: 15,
      partnerResponseHours: 4,
      minCashKobo: 10_000,
      defaultMaxPointsPercent: 20,
      diningPointsRefundOnAttend: true,
    });
  });

  it('rejects unknown keys and unknown setting fields', () => {
    expect(isSettingKey('commissionBps')).toBe(true);
    expect(isSettingKey('retiredKey')).toBe(false);
    expect(SETTINGS.holdMinutes.schema.safeParse(15.5).success).toBe(false);
  });

  it('rejects percentages outside 0 to 100 and negative money values', () => {
    expect(SETTINGS.commissionBps.schema.safeParse(10_001).success).toBe(false);
    expect(SETTINGS.defaultMaxPointsPercent.schema.safeParse(101).success).toBe(false);
    expect(SETTINGS.pointValueKobo.schema.safeParse(0).success).toBe(false);
    expect(SETTINGS.minCashKobo.schema.safeParse(-1).success).toBe(false);
  });

  it('allows zero for the signup bonus so it can be switched off', () => {
    expect(SETTINGS.signupBonusPoints.schema.safeParse(0).success).toBe(true);
  });

  it('accepts the placeholder cancellation policy and rejects unordered tiers', () => {
    const policy = DEFAULT_SETTINGS.cancellationPolicy;
    expect(cancellationPolicySchema.safeParse(policy).success).toBe(true);

    const unordered = {
      ...policy,
      stayOrExperienceTiers: [
        { hoursBeforeStart: 24, cashRefundPercent: 50, pointsRefundPercent: 50 },
        { hoursBeforeStart: 48, cashRefundPercent: 100, pointsRefundPercent: 100 },
      ],
    };
    expect(cancellationPolicySchema.safeParse(unordered).success).toBe(false);
  });

  it('rejects unknown fields inside the cancellation policy', () => {
    const withExtra = {
      ...DEFAULT_SETTINGS.cancellationPolicy,
      extra: true,
    };
    expect(cancellationPolicySchema.safeParse(withExtra).success).toBe(false);
  });

  it('exposes a typed key union', () => {
    const key: SettingKey = 'commissionBps';
    expect(SETTING_KEYS).toContain(key);
  });
});
