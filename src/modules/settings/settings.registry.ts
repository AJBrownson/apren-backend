import { z } from 'zod';

/**
 * Typed runtime settings (ARCHITECTURE.md 15). Every value is validated on write and
 * again on read, so a hand-edited row can never reach business logic unvalidated.
 * `pointValueKobo` and `minCashKobo` are integers here; money code converts them to
 * `bigint` kobo before doing any arithmetic (AGENTS.md rule 5).
 */

const percent = z.number().int().min(0).max(100);

const cancellationTierSchema = z
  .object({
    /** Hours before the start instant at which this tier applies. */
    hoursBeforeStart: z.number().int().min(0).max(8_760),
    cashRefundPercent: percent,
    pointsRefundPercent: percent,
  })
  .strict();

/**
 * Placeholder shape for the platform-wide policy in ARCHITECTURE.md 6.5. Phase 6
 * consumes it; the owner can change values without a deploy.
 */
export const cancellationPolicySchema = z
  .object({
    stayOrExperienceTiers: z.array(cancellationTierSchema).min(1),
    partnerCancelled: z
      .object({ cashRefundPercent: percent, pointsRefundPercent: percent })
      .strict(),
    dining: z.object({ cancelHoursBeforeSlot: z.number().int().min(0).max(168) }).strict(),
  })
  .strict()
  .refine(
    (policy) =>
      policy.stayOrExperienceTiers.every(
        (tier, index, tiers) => index === 0 || (tiers[index - 1]?.hoursBeforeStart ?? 0) > tier.hoursBeforeStart,
      ),
    { message: 'stayOrExperienceTiers must be in strictly descending order of hoursBeforeStart' },
  );

export type CancellationPolicy = z.infer<typeof cancellationPolicySchema>;

interface SettingDefinition<T> {
  readonly schema: z.ZodType<T>;
  readonly defaultValue: T;
}

function defineSetting<T>(definition: SettingDefinition<T>): SettingDefinition<T> {
  return definition;
}

export const SETTINGS = {
  commissionBps: defineSetting({
    schema: z.number().int().min(0).max(10_000),
    defaultValue: 1500,
  }),
  pointValueKobo: defineSetting({
    schema: z.number().int().min(1).max(1_000_000),
    defaultValue: 100,
  }),
  signupBonusPoints: defineSetting({
    schema: z.number().int().min(0).max(1_000_000),
    defaultValue: 500,
  }),
  earnRateBps: defineSetting({
    schema: z.number().int().min(0).max(10_000),
    defaultValue: 200,
  }),
  holdMinutes: defineSetting({
    schema: z.number().int().min(1).max(1_440),
    defaultValue: 15,
  }),
  partnerResponseHours: defineSetting({
    schema: z.number().int().min(1).max(168),
    defaultValue: 4,
  }),
  minCashKobo: defineSetting({
    schema: z.number().int().min(0).max(100_000_000),
    defaultValue: 10_000,
  }),
  defaultMaxPointsPercent: defineSetting({
    schema: z.number().int().min(0).max(100),
    defaultValue: 20,
  }),
  diningPointsRefundOnAttend: defineSetting({
    schema: z.boolean(),
    defaultValue: true,
  }),
  cancellationPolicy: defineSetting({
    schema: cancellationPolicySchema,
    defaultValue: {
      stayOrExperienceTiers: [
        { hoursBeforeStart: 48, cashRefundPercent: 100, pointsRefundPercent: 100 },
        { hoursBeforeStart: 24, cashRefundPercent: 50, pointsRefundPercent: 50 },
        { hoursBeforeStart: 0, cashRefundPercent: 0, pointsRefundPercent: 0 },
      ],
      partnerCancelled: { cashRefundPercent: 100, pointsRefundPercent: 100 },
      dining: { cancelHoursBeforeSlot: 2 },
    },
  }),
} as const;

export type SettingKey = keyof typeof SETTINGS;

export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]['schema']>;

export type SettingsMap = { readonly [K in SettingKey]: SettingValue<K> };

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export const DEFAULT_SETTINGS: SettingsMap = {
  commissionBps: SETTINGS.commissionBps.defaultValue,
  pointValueKobo: SETTINGS.pointValueKobo.defaultValue,
  signupBonusPoints: SETTINGS.signupBonusPoints.defaultValue,
  earnRateBps: SETTINGS.earnRateBps.defaultValue,
  holdMinutes: SETTINGS.holdMinutes.defaultValue,
  partnerResponseHours: SETTINGS.partnerResponseHours.defaultValue,
  minCashKobo: SETTINGS.minCashKobo.defaultValue,
  defaultMaxPointsPercent: SETTINGS.defaultMaxPointsPercent.defaultValue,
  diningPointsRefundOnAttend: SETTINGS.diningPointsRefundOnAttend.defaultValue,
  cancellationPolicy: SETTINGS.cancellationPolicy.defaultValue,
};

export function isSettingKey(value: string): value is SettingKey {
  return Object.hasOwn(SETTINGS, value);
}
