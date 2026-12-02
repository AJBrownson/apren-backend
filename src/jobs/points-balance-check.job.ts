import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import { logger } from '../lib/logger.js';
import type { AuditService } from '../modules/admin/audit.service.js';
import type { JobDefinition } from './registry.js';

export const POINTS_BALANCE_CHECK_CRON = '30 2 * * *';

export interface PointsBalanceCheckDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
}

export interface PointsDriftRow {
  readonly guestId: string;
  readonly cachedBalance: number;
  readonly ledgerSum: number;
}

/**
 * Nightly job (`30 2 * * *` Africa/Lagos) that compares every guest's cached
 * `Guest.pointsBalance` with the sum of their `PointsLedger.delta` rows
 * (ARCHITECTURE.md 7, 11, 14). Logs an error-level alert and writes an audit entry
 * if any drift is found.
 */
export function createPointsBalanceCheckJob(
  deps: PointsBalanceCheckDeps,
): JobDefinition {
  return {
    name: 'points-balance-check',
    schedule: POINTS_BALANCE_CHECK_CRON,
    handler: async () => {
      const drifts = await deps.prisma.$queryRaw<PointsDriftRow[]>(Prisma.sql`
        SELECT
          g."id" AS "guestId",
          g."pointsBalance" AS "cachedBalance",
          COALESCE(SUM(pl."delta"), 0)::int AS "ledgerSum"
        FROM "Guest" g
        LEFT JOIN "PointsLedger" pl ON pl."guestId" = g."id"
        GROUP BY g."id", g."pointsBalance"
        HAVING g."pointsBalance" <> COALESCE(SUM(pl."delta"), 0)::int
        ORDER BY g."id" ASC
      `);

      if (drifts.length === 0) {
        logger.info(
          { driftCount: 0 },
          'points-balance-check completed with zero drift',
        );
        return;
      }

      logger.error(
        {
          alert: 'points_balance_drift',
          driftCount: drifts.length,
          drifts,
        },
        'points-balance-check detected balance drift',
      );

      for (const drift of drifts) {
        await deps.audit.record({
          actor: 'SYSTEM',
          action: 'points.drift_detected',
          entityType: 'Guest',
          entityId: drift.guestId,
          diff: {
            cachedBalance: drift.cachedBalance,
            ledgerSum: drift.ledgerSum,
            delta: drift.cachedBalance - drift.ledgerSum,
          },
        });
      }
    },
  };
}
