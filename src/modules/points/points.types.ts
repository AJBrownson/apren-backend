import type { PointsLedger, PointsReason, Prisma, PrismaClient } from '../../generated/prisma/client.js';

export type PointsDbClient = PrismaClient | Prisma.TransactionClient;

export const POINTS_REASONS = [
  'SIGNUP_BONUS',
  'POINTS_APPLIED',
  'POINTS_RELEASED',
  'EARN_COMPLETED',
  'DEPOSIT_HELD',
  'DEPOSIT_RETURNED',
  'ADMIN_ADJUSTMENT',
] as const satisfies readonly PointsReason[];

export interface SignupBonusResult {
  readonly granted: boolean;
  readonly points: number;
}

export interface ApplyPointsInput {
  readonly guestId: string;
  readonly points: number;
  readonly bookingId?: string | null;
  readonly pointValueKobo?: bigint;
  readonly idempotencyKey?: string;
  readonly note?: string | null;
}

export interface ReleasePointsInput {
  readonly guestId: string;
  readonly points: number;
  readonly bookingId?: string | null;
  readonly pointValueKobo?: bigint;
  readonly idempotencyKey: string;
  readonly note?: string | null;
}

export interface EarnPointsInput {
  readonly guestId: string;
  readonly cashAmountKobo: bigint;
  /** Snapshotted pointValueKobo from the booking (ARCHITECTURE.md 7). */
  readonly pointValueKobo: bigint;
  readonly bookingId?: string | null;
  readonly earnRateBps?: number;
  readonly idempotencyKey?: string;
  readonly note?: string | null;
}

export interface HoldDepositInput {
  readonly guestId: string;
  readonly points: number;
  readonly bookingId?: string | null;
  readonly pointValueKobo?: bigint;
  readonly idempotencyKey?: string;
  readonly note?: string | null;
}

export type DepositReturnReason = 'ATTENDED' | 'CANCELLED' | 'DECLINED' | 'EXPIRED';

export interface ReturnDepositInput {
  readonly guestId: string;
  readonly points: number;
  readonly bookingId?: string | null;
  readonly pointValueKobo?: bigint;
  readonly idempotencyKey?: string;
  readonly reason?: DepositReturnReason;
  readonly note?: string | null;
}

export interface ForfeitDepositInput {
  readonly guestId: string;
  readonly points: number;
  readonly bookingId?: string | null;
}

export interface PointsMutationResult {
  readonly applied: boolean;
  readonly points: number;
  readonly balance: number;
  readonly ledger: PointsLedger | null;
}

export interface EarnPointsResult {
  readonly granted: boolean;
  readonly points: number;
  readonly balance: number;
  readonly ledger: PointsLedger | null;
}

export interface ForfeitDepositResult {
  readonly forfeited: boolean;
  readonly points: number;
  readonly balance: number;
}

export interface GuestPointsOverviewDto {
  readonly guestId: string;
  readonly pointsBalance: number;
  readonly pointValueKobo: number;
  readonly balanceValueKobo: number;
  readonly rules: {
    readonly pointValueKobo: number;
    readonly signupBonusPoints: number;
    readonly earnRateBps: number;
    readonly defaultMaxPointsPercent: number;
    readonly minCashKobo: number;
    readonly diningPointsRefundOnAttend: boolean;
  };
}

export interface PointsLedgerItemDto {
  readonly id: string;
  readonly guestId: string;
  readonly delta: number;
  readonly reason: PointsReason;
  readonly bookingId: string | null;
  readonly pointValueKobo: number | null;
  readonly note: string | null;
  readonly createdAt: string;
}

export interface AdminPointsAdjustmentDto {
  readonly guestId: string;
  readonly pointsBalance: number;
  readonly ledgerEntry: {
    readonly id: string;
    readonly guestId: string;
    readonly delta: number;
    readonly reason: PointsReason;
    readonly bookingId: string | null;
    readonly pointValueKobo: number | null;
    readonly idempotencyKey: string;
    readonly note: string | null;
    readonly createdByAdminId: string | null;
    readonly createdAt: string;
  };
}
