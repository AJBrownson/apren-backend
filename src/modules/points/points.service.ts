import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Prisma, type PointsLedger, type PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { toApiKobo } from '../../lib/money.js';
import { buildPage, decodeCursor, parseLimit, type Page } from '../../lib/pagination.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import type { AdminActor } from '../auth/auth.types.js';
import type { SettingsService } from '../settings/settings.service.js';
import type { AdminPointsAdjustmentInput, PointsLedgerQuery } from './points.schemas.js';
import type {
  AdminPointsAdjustmentDto,
  ApplyPointsInput,
  EarnPointsInput,
  EarnPointsResult,
  ForfeitDepositInput,
  ForfeitDepositResult,
  GuestPointsOverviewDto,
  HoldDepositInput,
  PointsDbClient,
  PointsLedgerItemDto,
  PointsMutationResult,
  ReleasePointsInput,
  ReturnDepositInput,
  SignupBonusResult,
} from './points.types.js';

export type { SignupBonusResult } from './points.types.js';

interface LockedGuestRow {
  readonly id: string;
  readonly pointsBalance: number;
  readonly emailVerifiedAt: Date | null;
  readonly deletedAt: Date | null;
}

/**
 * Pure earn calculation (ARCHITECTURE.md 7, PRD PT-3):
 * `earned = floor(cashAmountKobo * earnRateBps / 10000 / pointValueKobo)`
 * Uses exact BigInt integer division and the booking's snapshotted `pointValueKobo`.
 */
export function computeEarnedPoints(params: {
  readonly cashAmountKobo: bigint;
  readonly earnRateBps: number;
  readonly pointValueKobo: bigint;
}): number {
  if (
    params.cashAmountKobo <= 0n ||
    params.earnRateBps <= 0 ||
    params.pointValueKobo <= 0n
  ) {
    return 0;
  }
  const earned =
    (params.cashAmountKobo * BigInt(params.earnRateBps)) /
    (10_000n * params.pointValueKobo);
  return Number(earned);
}

function toLedgerItemDto(row: PointsLedger): PointsLedgerItemDto {
  return {
    id: row.id,
    guestId: row.guestId,
    delta: row.delta,
    reason: row.reason,
    bookingId: row.bookingId,
    pointValueKobo: row.pointValueKobo === null ? null : toApiKobo(row.pointValueKobo),
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

function resolveIdempotencyKey(
  explicitKey: string | undefined,
  bookingId: string | null | undefined,
  suffix: string,
): string {
  const trimmed = explicitKey?.trim() ?? '';
  if (trimmed !== '') {
    return trimmed;
  }
  if (bookingId !== undefined && bookingId !== null && bookingId.trim() !== '') {
    return `booking:${bookingId}:${suffix}`;
  }
  throw new AppError('VALIDATION_ERROR', 400, {
    reason: 'idempotency_key_required',
  });
}

function assertPositivePoints(points: number): void {
  if (!Number.isSafeInteger(points) || points <= 0) {
    throw new AppError('VALIDATION_ERROR', 400, {
      reason: 'invalid_points_amount',
    });
  }
}

function assertNonNegativePoints(points: number): void {
  if (!Number.isSafeInteger(points) || points < 0) {
    throw new AppError('VALIDATION_ERROR', 400, {
      reason: 'invalid_points_amount',
    });
  }
}

/**
 * Points module (ARCHITECTURE.md 4, 7; PRD PT-1 to PT-6).
 * Owns `PointsLedger` and updates `Guest.pointsBalance` atomically in the same
 * transaction (AGENTS.md rule 10). All ledger mutations lock the `Guest` row with
 * `FOR UPDATE` so parallel redemptions and duplicate idempotency keys serialize
 * cleanly without poisoning caller-provided transactions.
 */
export class PointsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly settings: SettingsService,
    private readonly audit?: AuditService,
  ) {}

  /**
   * Grants the signup bonus once per verified guest (`idempotencyKey = signup:{guestId}`).
   * Refuses unverified guests (`emailVerifiedAt === null`) per PRD AC-4 and TESTING.md 6.
   */
  async grantSignupBonus(
    guestId: string,
    tx?: PointsDbClient,
  ): Promise<SignupBonusResult> {
    const points = await this.settings.get('signupBonusPoints');
    if (points <= 0) {
      return { granted: false, points: 0 };
    }

    const pointValueKobo = BigInt(await this.settings.get('pointValueKobo'));
    const idempotencyKey = `signup:${guestId}`;

    return this.withTx(tx, async (client) => {
      const guest = await this.lockGuest(client, guestId);
      if (guest.emailVerifiedAt === null) {
        return { granted: false, points: 0 };
      }

      const existing = await client.pointsLedger.findUnique({
        where: { idempotencyKey },
      });
      if (existing !== null) {
        return { granted: false, points: existing.delta };
      }

      await client.pointsLedger.create({
        data: {
          guestId,
          delta: points,
          reason: 'SIGNUP_BONUS',
          pointValueKobo,
          idempotencyKey,
          note: 'Signup bonus',
        },
      });
      await client.guest.update({
        where: { id: guestId },
        data: { pointsBalance: { increment: points } },
      });

      return { granted: true, points };
    });
  }

  /**
   * Holds/redeems points on a stay or experience booking (`POINTS_APPLIED`, negative delta).
   * Throws `INSUFFICIENT_POINTS` if the guest's balance is below `input.points`.
   */
  async applyPoints(
    input: ApplyPointsInput,
    tx?: PointsDbClient,
  ): Promise<PointsMutationResult> {
    assertPositivePoints(input.points);
    const idempotencyKey = resolveIdempotencyKey(
      input.idempotencyKey,
      input.bookingId,
      'apply',
    );
    const pointValueKobo =
      input.pointValueKobo ?? BigInt(await this.settings.get('pointValueKobo'));

    return this.withTx(tx, async (client) => {
      const guest = await this.lockGuest(client, input.guestId);

      const existing = await client.pointsLedger.findUnique({
        where: { idempotencyKey },
      });
      if (existing !== null) {
        return {
          applied: false,
          points: Math.abs(existing.delta),
          balance: guest.pointsBalance,
          ledger: existing,
        };
      }

      if (guest.pointsBalance < input.points) {
        throw new AppError('INSUFFICIENT_POINTS', 409, {
          reason: 'insufficient_points',
          balance: guest.pointsBalance,
          required: input.points,
        });
      }

      const ledger = await client.pointsLedger.create({
        data: {
          guestId: input.guestId,
          delta: -input.points,
          reason: 'POINTS_APPLIED',
          bookingId: input.bookingId ?? null,
          pointValueKobo,
          idempotencyKey,
          note: input.note ?? 'Points applied to booking',
        },
      });

      const updated = await client.guest.update({
        where: { id: input.guestId },
        data: { pointsBalance: { decrement: input.points } },
        select: { pointsBalance: true },
      });

      return {
        applied: true,
        points: input.points,
        balance: updated.pointsBalance,
        ledger,
      };
    });
  }

  /**
   * Releases previously applied points on booking expiry, partner decline, or
   * cancellation (`POINTS_RELEASED`, positive delta).
   */
  async releasePoints(
    input: ReleasePointsInput,
    tx?: PointsDbClient,
  ): Promise<PointsMutationResult> {
    assertNonNegativePoints(input.points);
    const idempotencyKey = input.idempotencyKey.trim();
    if (idempotencyKey === '') {
      throw new AppError('VALIDATION_ERROR', 400, {
        reason: 'idempotency_key_required',
      });
    }

    const defaultPointValueKobo =
      input.pointValueKobo ?? BigInt(await this.settings.get('pointValueKobo'));

    return this.withTx(tx, async (client) => {
      const guest = await this.lockGuest(client, input.guestId);
      if (input.points === 0) {
        return {
          applied: false,
          points: 0,
          balance: guest.pointsBalance,
          ledger: null,
        };
      }

      const existing = await client.pointsLedger.findUnique({
        where: { idempotencyKey },
      });
      if (existing !== null) {
        return {
          applied: false,
          points: existing.delta,
          balance: guest.pointsBalance,
          ledger: existing,
        };
      }

      let resolvedPointValueKobo = defaultPointValueKobo;
      if (input.bookingId !== undefined && input.bookingId !== null) {
        const bookingRows = await client.pointsLedger.findMany({
          where: {
            guestId: input.guestId,
            bookingId: input.bookingId,
            reason: { in: ['POINTS_APPLIED', 'POINTS_RELEASED'] },
          },
        });
        const totalApplied = bookingRows
          .filter((r) => r.reason === 'POINTS_APPLIED')
          .reduce((sum, r) => sum + Math.abs(r.delta), 0);
        const alreadyReleased = bookingRows
          .filter((r) => r.reason === 'POINTS_RELEASED')
          .reduce((sum, r) => sum + r.delta, 0);

        if (alreadyReleased + input.points > totalApplied) {
          throw new AppError('CONFLICT', 409, {
            reason: 'release_exceeds_applied',
            totalApplied,
            alreadyReleased,
            requestedRelease: input.points,
          });
        }

        const appliedRow = bookingRows.find(
          (r) => r.reason === 'POINTS_APPLIED' && r.pointValueKobo !== null,
        );
        if (
          input.pointValueKobo === undefined &&
          appliedRow?.pointValueKobo !== undefined &&
          appliedRow.pointValueKobo !== null
        ) {
          resolvedPointValueKobo = appliedRow.pointValueKobo;
        }
      }

      const ledger = await client.pointsLedger.create({
        data: {
          guestId: input.guestId,
          delta: input.points,
          reason: 'POINTS_RELEASED',
          bookingId: input.bookingId ?? null,
          pointValueKobo: resolvedPointValueKobo,
          idempotencyKey,
          note: input.note ?? 'Points released from booking',
        },
      });

      const updated = await client.guest.update({
        where: { id: input.guestId },
        data: { pointsBalance: { increment: input.points } },
        select: { pointsBalance: true },
      });

      return {
        applied: true,
        points: input.points,
        balance: updated.pointsBalance,
        ledger,
      };
    });
  }

  /**
   * Credits earned points when a stay or experience booking completes (`EARN_COMPLETED`).
   * Uses the booking's snapshotted `pointValueKobo` so future setting changes never
   * alter historical bookings (ARCHITECTURE.md 7, TESTING.md 6).
   */
  async earnOnCompletion(
    input: EarnPointsInput,
    tx?: PointsDbClient,
  ): Promise<EarnPointsResult> {
    if (input.pointValueKobo <= 0n) {
      throw new AppError('VALIDATION_ERROR', 400, {
        reason: 'invalid_point_value',
      });
    }

    const earnRateBps =
      input.earnRateBps ?? (await this.settings.get('earnRateBps'));
    const points = computeEarnedPoints({
      cashAmountKobo: input.cashAmountKobo,
      earnRateBps,
      pointValueKobo: input.pointValueKobo,
    });

    const idempotencyKey =
      points > 0
        ? resolveIdempotencyKey(input.idempotencyKey, input.bookingId, 'earn')
        : '';

    return this.withTx(tx, async (client) => {
      const guest = await this.lockGuest(client, input.guestId);
      if (points <= 0) {
        return {
          granted: false,
          points: 0,
          balance: guest.pointsBalance,
          ledger: null,
        };
      }

      const existing = await client.pointsLedger.findUnique({
        where: { idempotencyKey },
      });
      if (existing !== null) {
        return {
          granted: false,
          points: existing.delta,
          balance: guest.pointsBalance,
          ledger: existing,
        };
      }

      const ledger = await client.pointsLedger.create({
        data: {
          guestId: input.guestId,
          delta: points,
          reason: 'EARN_COMPLETED',
          bookingId: input.bookingId ?? null,
          pointValueKobo: input.pointValueKobo,
          idempotencyKey,
          note: input.note ?? 'Points earned on booking completion',
        },
      });

      const updated = await client.guest.update({
        where: { id: input.guestId },
        data: { pointsBalance: { increment: points } },
        select: { pointsBalance: true },
      });

      return {
        granted: true,
        points,
        balance: updated.pointsBalance,
        ledger,
      };
    });
  }

  /**
   * Holds a dining reservation deposit (`DEPOSIT_HELD`, negative delta).
   */
  async holdDeposit(
    input: HoldDepositInput,
    tx?: PointsDbClient,
  ): Promise<PointsMutationResult> {
    assertNonNegativePoints(input.points);
    const idempotencyKey =
      input.points > 0
        ? resolveIdempotencyKey(
            input.idempotencyKey,
            input.bookingId,
            'deposit-hold',
          )
        : '';
    const pointValueKobo =
      input.pointValueKobo ?? BigInt(await this.settings.get('pointValueKobo'));

    return this.withTx(tx, async (client) => {
      const guest = await this.lockGuest(client, input.guestId);
      if (input.points === 0) {
        return {
          applied: false,
          points: 0,
          balance: guest.pointsBalance,
          ledger: null,
        };
      }

      const existing = await client.pointsLedger.findUnique({
        where: { idempotencyKey },
      });
      if (existing !== null) {
        return {
          applied: false,
          points: Math.abs(existing.delta),
          balance: guest.pointsBalance,
          ledger: existing,
        };
      }

      if (guest.pointsBalance < input.points) {
        throw new AppError('INSUFFICIENT_POINTS', 409, {
          reason: 'insufficient_points',
          balance: guest.pointsBalance,
          required: input.points,
        });
      }

      const ledger = await client.pointsLedger.create({
        data: {
          guestId: input.guestId,
          delta: -input.points,
          reason: 'DEPOSIT_HELD',
          bookingId: input.bookingId ?? null,
          pointValueKobo,
          idempotencyKey,
          note: input.note ?? 'Dining reservation points deposit held',
        },
      });

      const updated = await client.guest.update({
        where: { id: input.guestId },
        data: { pointsBalance: { decrement: input.points } },
        select: { pointsBalance: true },
      });

      return {
        applied: true,
        points: input.points,
        balance: updated.pointsBalance,
        ledger,
      };
    });
  }

  /**
   * Returns a held dining deposit (`DEPOSIT_RETURNED`, positive delta) on attendance
   * (when `diningPointsRefundOnAttend` is true), timely guest cancellation, or
   * partner decline/cancel.
   */
  async returnDeposit(
    input: ReturnDepositInput,
    tx?: PointsDbClient,
  ): Promise<PointsMutationResult> {
    assertNonNegativePoints(input.points);

    if (input.reason === 'ATTENDED') {
      const refundOnAttend = await this.settings.get('diningPointsRefundOnAttend');
      if (!refundOnAttend) {
        return this.withTx(tx, async (client) => {
          const guest = await this.lockGuest(client, input.guestId);
          return {
            applied: false,
            points: 0,
            balance: guest.pointsBalance,
            ledger: null,
          };
        });
      }
    }

    const idempotencyKey =
      input.points > 0
        ? resolveIdempotencyKey(
            input.idempotencyKey,
            input.bookingId,
            'deposit-return',
          )
        : '';
    const defaultPointValueKobo =
      input.pointValueKobo ?? BigInt(await this.settings.get('pointValueKobo'));

    return this.withTx(tx, async (client) => {
      const guest = await this.lockGuest(client, input.guestId);
      if (input.points === 0) {
        return {
          applied: false,
          points: 0,
          balance: guest.pointsBalance,
          ledger: null,
        };
      }

      const existing = await client.pointsLedger.findUnique({
        where: { idempotencyKey },
      });
      if (existing !== null) {
        return {
          applied: false,
          points: existing.delta,
          balance: guest.pointsBalance,
          ledger: existing,
        };
      }

      let resolvedPointValueKobo = defaultPointValueKobo;
      if (input.bookingId !== undefined && input.bookingId !== null) {
        const depositRows = await client.pointsLedger.findMany({
          where: {
            guestId: input.guestId,
            bookingId: input.bookingId,
            reason: { in: ['DEPOSIT_HELD', 'DEPOSIT_RETURNED'] },
          },
        });
        const totalHeld = depositRows
          .filter((r) => r.reason === 'DEPOSIT_HELD')
          .reduce((sum, r) => sum + Math.abs(r.delta), 0);
        const alreadyReturned = depositRows
          .filter((r) => r.reason === 'DEPOSIT_RETURNED')
          .reduce((sum, r) => sum + r.delta, 0);

        if (alreadyReturned + input.points > totalHeld) {
          throw new AppError('CONFLICT', 409, {
            reason: 'return_exceeds_held',
            totalHeld,
            alreadyReturned,
            requestedReturn: input.points,
          });
        }

        const heldRow = depositRows.find(
          (r) => r.reason === 'DEPOSIT_HELD' && r.pointValueKobo !== null,
        );
        if (
          input.pointValueKobo === undefined &&
          heldRow?.pointValueKobo !== undefined &&
          heldRow.pointValueKobo !== null
        ) {
          resolvedPointValueKobo = heldRow.pointValueKobo;
        }
      }

      const ledger = await client.pointsLedger.create({
        data: {
          guestId: input.guestId,
          delta: input.points,
          reason: 'DEPOSIT_RETURNED',
          bookingId: input.bookingId ?? null,
          pointValueKobo: resolvedPointValueKobo,
          idempotencyKey,
          note: input.note ?? 'Dining reservation points deposit returned',
        },
      });

      const updated = await client.guest.update({
        where: { id: input.guestId },
        data: { pointsBalance: { increment: input.points } },
        select: { pointsBalance: true },
      });

      return {
        applied: true,
        points: input.points,
        balance: updated.pointsBalance,
        ledger,
      };
    });
  }

  /**
   * Forfeits a held dining deposit on late cancellation or no-show (ARCHITECTURE.md 7,
   * PRD PT-4). Because `DEPOSIT_HELD` already deducted the points, forfeiting leaves
   * `Guest.pointsBalance` and `PointsLedger` unchanged while guarding against forfeiting
   * an already-returned deposit.
   */
  async forfeitDeposit(
    input: ForfeitDepositInput,
    tx?: PointsDbClient,
  ): Promise<ForfeitDepositResult> {
    assertNonNegativePoints(input.points);

    return this.withTx(tx, async (client) => {
      const guest = await this.lockGuest(client, input.guestId);

      if (input.bookingId !== undefined && input.bookingId !== null) {
        const returnedCount = await client.pointsLedger.count({
          where: {
            guestId: input.guestId,
            bookingId: input.bookingId,
            reason: 'DEPOSIT_RETURNED',
          },
        });
        if (returnedCount > 0) {
          throw new AppError('CONFLICT', 409, {
            reason: 'deposit_already_returned',
          });
        }
      }

      return {
        forfeited: input.points > 0,
        points: input.points,
        balance: guest.pointsBalance,
      };
    });
  }

  /**
   * `POST /v1/admin/guests/:id/points-adjustment` (API.md, PRD PT-5, PT-6):
   * Appends an `ADMIN_ADJUSTMENT` ledger row, updates `Guest.pointsBalance`
   * (rejecting if it would go negative), and writes `points.adjusted` to `AuditLog`.
   */
  async adjustPoints(
    actor: AdminActor,
    guestId: string,
    input: AdminPointsAdjustmentInput,
    context: AuditContext = {},
    tx?: PointsDbClient,
  ): Promise<AdminPointsAdjustmentDto> {
    const idempotencyKey =
      input.idempotencyKey?.trim() || `admin:${actor.admin.id}:${randomUUID()}`;
    const pointValueKobo = BigInt(await this.settings.get('pointValueKobo'));

    return this.withTx(tx, async (client) => {
      const guest = await this.lockGuest(client, guestId);

      const existing = await client.pointsLedger.findUnique({
        where: { idempotencyKey },
      });
      if (existing !== null) {
        if (existing.guestId !== guestId || existing.reason !== 'ADMIN_ADJUSTMENT') {
          throw new AppError('CONFLICT', 409, {
            reason: 'idempotency_key_conflict',
          });
        }
        return {
          guestId,
          pointsBalance: guest.pointsBalance,
          ledgerEntry: {
            id: existing.id,
            guestId: existing.guestId,
            delta: existing.delta,
            reason: existing.reason,
            bookingId: existing.bookingId,
            pointValueKobo:
              existing.pointValueKobo === null
                ? null
                : toApiKobo(existing.pointValueKobo),
            idempotencyKey: existing.idempotencyKey,
            note: existing.note,
            createdByAdminId: existing.createdByAdminId,
            createdAt: existing.createdAt.toISOString(),
          },
        };
      }

      if (guest.pointsBalance + input.delta < 0) {
        throw new AppError('INSUFFICIENT_POINTS', 409, {
          reason: 'insufficient_points',
          balance: guest.pointsBalance,
          required: Math.abs(input.delta),
        });
      }

      const ledger = await client.pointsLedger.create({
        data: {
          guestId,
          delta: input.delta,
          reason: 'ADMIN_ADJUSTMENT',
          pointValueKobo,
          idempotencyKey,
          note: input.note,
          createdByAdminId: actor.admin.id,
        },
      });

      const updated = await client.guest.update({
        where: { id: guestId },
        data: { pointsBalance: { increment: input.delta } },
        select: { pointsBalance: true },
      });

      if (this.audit !== undefined) {
        await this.audit.record(
          {
            actor,
            action: 'points.adjusted',
            entityType: 'Guest',
            entityId: guestId,
            diff: {
              delta: input.delta,
              note: input.note,
              beforeBalance: guest.pointsBalance,
              afterBalance: updated.pointsBalance,
              ledgerId: ledger.id,
            },
            context,
          },
          client,
        );
      }

      return {
        guestId,
        pointsBalance: updated.pointsBalance,
        ledgerEntry: {
          id: ledger.id,
          guestId: ledger.guestId,
          delta: ledger.delta,
          reason: ledger.reason,
          bookingId: ledger.bookingId,
          pointValueKobo:
            ledger.pointValueKobo === null
              ? null
              : toApiKobo(ledger.pointValueKobo),
          idempotencyKey: ledger.idempotencyKey,
          note: ledger.note,
          createdByAdminId: ledger.createdByAdminId,
          createdAt: ledger.createdAt.toISOString(),
        },
      };
    });
  }

  /** `GET /v1/points`: guest balance, point value in kobo, and active points rules. */
  async getGuestPointsOverview(guestId: string): Promise<GuestPointsOverviewDto> {
    const guest = await this.prisma.guest.findFirst({
      where: { id: guestId, deletedAt: null },
      select: { id: true, pointsBalance: true },
    });
    if (guest === null) {
      throw new AppError('NOT_FOUND', 404, { reason: 'guest_not_found' });
    }

    const settings = await this.settings.getAll();
    const {
      pointValueKobo,
      signupBonusPoints,
      earnRateBps,
      defaultMaxPointsPercent,
      minCashKobo,
      diningPointsRefundOnAttend,
    } = settings;

    const balanceValueKobo = toApiKobo(
      BigInt(guest.pointsBalance) * BigInt(pointValueKobo),
    );

    return {
      guestId: guest.id,
      pointsBalance: guest.pointsBalance,
      pointValueKobo,
      balanceValueKobo,
      rules: {
        pointValueKobo,
        signupBonusPoints,
        earnRateBps,
        defaultMaxPointsPercent,
        minCashKobo,
        diningPointsRefundOnAttend,
      },
    };
  }

  /** `GET /v1/points/ledger`: cursor-paginated ledger history for a guest, newest first. */
  async listGuestPointsLedger(
    guestId: string,
    query: PointsLedgerQuery = {},
  ): Promise<Page<PointsLedgerItemDto>> {
    const limit = parseLimit(query.limit);
    const cursorFilter = this.buildLedgerCursorFilter(query.cursor);

    const rows = await this.prisma.pointsLedger.findMany({
      where: {
        guestId,
        ...(query.reason === undefined ? {} : { reason: query.reason }),
        ...cursorFilter,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const page = buildPage(rows, limit, (row) => ({
      k: row.createdAt.toISOString(),
      id: row.id,
    }));

    return {
      data: page.data.map(toLedgerItemDto),
      nextCursor: page.nextCursor,
    };
  }

  private buildLedgerCursorFilter(
    rawCursor: string | undefined,
  ): Prisma.PointsLedgerWhereInput {
    if (rawCursor === undefined) {
      return {};
    }

    const decoded = decodeCursor(rawCursor);
    const createdAt = new Date(String(decoded.k));
    if (
      Number.isNaN(createdAt.getTime()) ||
      !z.uuid().safeParse(decoded.id).success
    ) {
      throw new AppError('VALIDATION_ERROR', 400, { parameter: 'cursor' });
    }

    return {
      OR: [
        { createdAt: { lt: createdAt } },
        { createdAt, id: { lt: decoded.id } },
      ],
    };
  }

  private async lockGuest(
    client: PointsDbClient,
    guestId: string,
  ): Promise<LockedGuestRow> {
    const rows = await client.$queryRaw<LockedGuestRow[]>(Prisma.sql`
      SELECT "id", "pointsBalance", "emailVerifiedAt", "deletedAt"
      FROM "Guest"
      WHERE "id" = ${guestId}::uuid
      FOR UPDATE
    `);
    const guest = rows[0];
    if (guest === undefined || guest.deletedAt !== null) {
      throw new AppError('NOT_FOUND', 404, { reason: 'guest_not_found' });
    }
    return guest;
  }

  private async withTx<T>(
    tx: PointsDbClient | undefined,
    fn: (client: PointsDbClient) => Promise<T>,
  ): Promise<T> {
    if (tx !== undefined) {
      return fn(tx);
    }
    return this.prisma.$transaction((innerTx) => fn(innerTx));
  }
}
