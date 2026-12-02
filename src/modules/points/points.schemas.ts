import { z } from 'zod';
import { POINTS_REASONS } from './points.types.js';

export const pointsReasonSchema = z.enum(POINTS_REASONS);

export const guestIdParamSchema = z.uuid();

/** `GET /v1/points/ledger` query parameters. */
export const pointsLedgerQuerySchema = z
  .object({
    reason: pointsReasonSchema.optional(),
    limit: z.union([z.string(), z.number()]).optional(),
    cursor: z.string().trim().min(1).optional(),
  })
  .strict();

export type PointsLedgerQuery = z.infer<typeof pointsLedgerQuerySchema>;

/** `POST /v1/admin/guests/:id/points-adjustment` body (API.md, PRD PT-5). */
export const adminPointsAdjustmentSchema = z
  .object({
    delta: z
      .number()
      .int()
      .min(-10_000_000)
      .max(10_000_000)
      .refine((value) => value !== 0, {
        message: 'delta must not be zero',
      }),
    note: z.string().trim().min(3).max(500),
    idempotencyKey: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export type AdminPointsAdjustmentInput = z.infer<typeof adminPointsAdjustmentSchema>;

// ---------- Response Schemas (for contract tests) ----------

export const guestPointsOverviewSchema = z.object({
  guestId: z.uuid(),
  pointsBalance: z.number().int().min(0),
  pointValueKobo: z.number().int().min(1),
  balanceValueKobo: z.number().int().min(0),
  rules: z.object({
    pointValueKobo: z.number().int().min(1),
    signupBonusPoints: z.number().int().min(0),
    earnRateBps: z.number().int().min(0),
    defaultMaxPointsPercent: z.number().int().min(0).max(100),
    minCashKobo: z.number().int().min(0),
    diningPointsRefundOnAttend: z.boolean(),
  }),
});

export const guestPointsOverviewResponseSchema = z.object({
  data: guestPointsOverviewSchema,
});

export const pointsLedgerItemSchema = z.object({
  id: z.uuid(),
  guestId: z.uuid(),
  delta: z.number().int(),
  reason: pointsReasonSchema,
  bookingId: z.uuid().nullable(),
  pointValueKobo: z.number().int().min(0).nullable(),
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export const pointsLedgerListResponseSchema = z.object({
  data: z.array(pointsLedgerItemSchema),
  nextCursor: z.string().nullable(),
});

export const adminPointsAdjustmentResponseSchema = z.object({
  data: z.object({
    guestId: z.uuid(),
    pointsBalance: z.number().int().min(0),
    ledgerEntry: z.object({
      id: z.uuid(),
      guestId: z.uuid(),
      delta: z.number().int(),
      reason: z.literal('ADMIN_ADJUSTMENT'),
      bookingId: z.uuid().nullable(),
      pointValueKobo: z.number().int().min(0).nullable(),
      idempotencyKey: z.string().min(1),
      note: z.string().min(1),
      createdByAdminId: z.uuid().nullable(),
      createdAt: z.iso.datetime(),
    }),
  }),
});
