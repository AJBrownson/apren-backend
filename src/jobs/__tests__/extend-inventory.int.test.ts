import { afterEach, describe, expect, it } from 'vitest';
import { addStayDays, clock, parseStayDate, toStayDateString } from '../../lib/time.js';
import {
  inventoryRange,
  roomType,
  stayListing,
} from '../../../test/factories/index.js';
import { createTestContext } from '../../../test/helpers/app.js';
import { createJobDefinitions } from '../definitions.js';
import { EXTEND_INVENTORY_DAYS } from '../extend-inventory.job.js';

const ctx = createTestContext();

afterEach(() => {
  clock.reset();
});

function extendInventoryJob() {
  const definitions = createJobDefinitions({
    prisma: ctx.prisma,
    providers: ctx.providers,
    audit: ctx.services.audit,
    model: 'test-model',
  });
  const job = definitions.find((definition) => definition.name === 'extend-inventory');
  if (job === undefined) {
    throw new Error('extend-inventory is not registered');
  }
  return job;
}

describe('extend-inventory job', () => {
  it('materializes 365 days ahead in Africa/Lagos from the RoomType defaults', async () => {
    clock.setTime('2026-12-01T10:00:00.000Z');
    const listing = await stayListing({ status: 'APPROVED' });
    const rt = await roomType({
      listing,
      totalUnits: 6,
      basePriceKobo: 5_500_000n,
    });

    const job = extendInventoryJob();
    await job.handler({});

    const rows = await ctx.prisma.roomInventory.findMany({
      where: { roomTypeId: rt.id },
      orderBy: { date: 'asc' },
    });

    expect(rows).toHaveLength(EXTEND_INVENTORY_DAYS);
    expect(toStayDateString(rows[0]!.date)).toBe('2026-12-01');
    expect(toStayDateString(rows[rows.length - 1]!.date)).toBe(
      addStayDays('2026-12-01', EXTEND_INVENTORY_DAYS - 1),
    );
    expect(rows[0]).toMatchObject({
      totalUnits: 6,
      bookedUnits: 0,
      priceKobo: 5_500_000n,
      closed: false,
    });
  });

  it('creates missing days only and never overwrites partner edits even when run twice or in parallel', async () => {
    clock.setTime('2026-12-01T10:00:00.000Z');
    const listing = await stayListing({ status: 'APPROVED' });
    const rt = await roomType({
      listing,
      totalUnits: 5,
      basePriceKobo: 4_000_000n,
    });

    // Partner customizes Dec 05 (price, units, bookedUnits, closed)
    await inventoryRange({
      roomType: rt,
      from: '2026-12-05',
      to: '2026-12-05',
      totalUnits: 2,
      bookedUnits: 1,
      priceKobo: 9_900_000n,
      closed: true,
    });

    const job = extendInventoryJob();
    await Promise.all([job.handler(undefined), job.handler({ roomTypeId: rt.id })]);

    const count = await ctx.prisma.roomInventory.count({
      where: { roomTypeId: rt.id },
    });
    expect(count).toBe(EXTEND_INVENTORY_DAYS);

    const customized = await ctx.prisma.roomInventory.findUniqueOrThrow({
      where: {
        roomTypeId_date: {
          roomTypeId: rt.id,
          date: parseStayDate('2026-12-05'),
        },
      },
    });
    expect(customized).toMatchObject({
      totalUnits: 2,
      bookedUnits: 1,
      priceKobo: 9_900_000n,
      closed: true,
    });
  });

  it('skips inactive room types and soft-deleted listings and rejects invalid payloads', async () => {
    clock.setTime('2026-12-01T10:00:00.000Z');
    const activeListing = await stayListing({ status: 'APPROVED' });
    const deletedListing = await stayListing({
      status: 'DRAFT',
      deletedAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    const inactiveRt = await roomType({ listing: activeListing, isActive: false });
    const deletedListingRt = await roomType({ listing: deletedListing, isActive: true });

    const job = extendInventoryJob();
    await job.handler({});

    expect(
      await ctx.prisma.roomInventory.count({
        where: { roomTypeId: { in: [inactiveRt.id, deletedListingRt.id] } },
      }),
    ).toBe(0);

    await expect(job.handler({ roomTypeId: 'not-a-uuid' })).rejects.toThrow();
  });
});
