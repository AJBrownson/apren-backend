import { z } from 'zod';
import type { PrismaClient } from '../generated/prisma/client.js';
import { logger } from '../lib/logger.js';
import { addStayDays, clock, stayDatesInclusive, todayInLagos } from '../lib/time.js';
import type { JobDefinition } from './registry.js';

export const EXTEND_INVENTORY_DAYS = 365;
export const EXTEND_INVENTORY_CRON = '0 2 * * *';

export interface ExtendInventoryDeps {
  readonly prisma: PrismaClient;
}

const payloadSchema = z
  .object({
    roomTypeId: z.uuid().optional(),
  })
  .strict();

function parsePayload(raw: unknown): { readonly roomTypeId?: string } {
  if (raw === undefined || raw === null) {
    return {};
  }
  return payloadSchema.parse(raw);
}

/**
 * Nightly job (and on-demand when a room type is created) that ensures 365 days of
 * `RoomInventory` rows exist starting from today in `Africa/Lagos` (ARCHITECTURE.md 5.4).
 *
 * Uses `createMany({ skipDuplicates: true })` so existing rows — including partner
 * overrides to `totalUnits`, `priceKobo`, `closed`, and `bookedUnits` — are never
 * overwritten.
 */
export function createExtendInventoryJob(deps: ExtendInventoryDeps): JobDefinition {
  return {
    name: 'extend-inventory',
    schedule: EXTEND_INVENTORY_CRON,
    handler: async (raw: unknown) => {
      const { roomTypeId } = parsePayload(raw);
      const from = todayInLagos(clock.now());
      const to = addStayDays(from, EXTEND_INVENTORY_DAYS - 1);
      const dates = stayDatesInclusive(from, to);

      const roomTypes = await deps.prisma.roomType.findMany({
        where: {
          isActive: true,
          ...(roomTypeId === undefined ? {} : { id: roomTypeId }),
          listing: {
            deletedAt: null,
            vertical: 'STAY',
          },
        },
        select: {
          id: true,
          totalUnits: true,
          basePriceKobo: true,
        },
      });

      let rowsCreated = 0;
      for (const roomType of roomTypes) {
        const result = await deps.prisma.roomInventory.createMany({
          data: dates.map((date) => ({
            roomTypeId: roomType.id,
            date,
            totalUnits: roomType.totalUnits,
            bookedUnits: 0,
            priceKobo: roomType.basePriceKobo,
            closed: false,
          })),
          skipDuplicates: true,
        });
        rowsCreated += result.count;
      }

      logger.info(
        {
          roomTypeCount: roomTypes.length,
          rowsCreated,
          from,
          to,
        },
        'extend-inventory completed',
      );
    },
  };
}
