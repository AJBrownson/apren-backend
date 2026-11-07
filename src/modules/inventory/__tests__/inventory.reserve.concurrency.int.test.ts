import { describe, expect, it } from 'vitest';
import { AppError } from '../../../lib/errors.js';
import {
  diningSlot,
  experienceSession,
  inventoryRange,
  roomType,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';

const ctx = createTestContext();

describe('inventory atomic reserve and release (concurrency & invariants)', () => {
  it('never oversells the last room unit under 10 parallel reservations across multiple nights', async () => {
    const rt = await roomType({ totalUnits: 1, basePriceKobo: 5_000_000n });
    await inventoryRange({
      roomType: rt,
      from: '2026-12-20',
      to: '2026-12-21',
      totalUnits: 1,
      bookedUnits: 0,
      priceKobo: 5_000_000n,
    });

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        ctx.services.inventory.reserveStay({
          roomTypeId: rt.id,
          checkIn: '2026-12-20',
          checkOut: '2026-12-22',
          rooms: 1,
        }),
      ),
    );

    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof ctx.services.inventory.reserveStay>>> =>
        result.status === 'fulfilled',
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(1);
    expect(fulfilled[0]!.value).toHaveLength(2);
    expect(fulfilled[0]!.value.map((night) => night.date)).toEqual([
      '2026-12-20',
      '2026-12-21',
    ]);
    expect(rejected).toHaveLength(9);
    for (const failure of rejected) {
      expect(failure.reason).toBeInstanceOf(AppError);
      expect((failure.reason as AppError).code).toBe('ROOM_UNAVAILABLE');
    }

    const rows = await ctx.prisma.roomInventory.findMany({
      where: { roomTypeId: rt.id },
      orderBy: { date: 'asc' },
    });
    expect(rows.map((row) => row.bookedUnits)).toEqual([1, 1]);
    expect(rows.every((row) => row.bookedUnits <= row.totalUnits)).toBe(true);
  });

  it('rolls back all nights when one night in a multi-night stay is full, closed, or missing', async () => {
    const rt = await roomType({ totalUnits: 2, basePriceKobo: 4_000_000n });
    // Night 1 (Dec 20): 2 available
    await inventoryRange({
      roomType: rt,
      from: '2026-12-20',
      to: '2026-12-20',
      totalUnits: 2,
      bookedUnits: 0,
    });
    // Night 2 (Dec 21): full (bookedUnits = 2)
    await inventoryRange({
      roomType: rt,
      from: '2026-12-21',
      to: '2026-12-21',
      totalUnits: 2,
      bookedUnits: 2,
    });
    // Night 3 (Dec 22): closed
    await inventoryRange({
      roomType: rt,
      from: '2026-12-22',
      to: '2026-12-22',
      totalUnits: 2,
      bookedUnits: 0,
      closed: true,
    });
    // Night 4 (Dec 23): missing row altogether

    // 1. Multi-night where second night is full -> rolls back night 1
    await expect(
      ctx.services.inventory.reserveStay({
        roomTypeId: rt.id,
        checkIn: '2026-12-20',
        checkOut: '2026-12-22',
        rooms: 1,
      }),
    ).rejects.toMatchObject({ code: 'ROOM_UNAVAILABLE' });

    const afterFull = await ctx.prisma.roomInventory.findMany({
      where: { roomTypeId: rt.id },
      orderBy: { date: 'asc' },
    });
    expect(afterFull.map((row) => row.bookedUnits)).toEqual([0, 2, 0]);

    // 2. Closed date rejects
    await expect(
      ctx.services.inventory.reserveStay({
        roomTypeId: rt.id,
        checkIn: '2026-12-22',
        checkOut: '2026-12-23',
        rooms: 1,
      }),
    ).rejects.toMatchObject({ code: 'ROOM_UNAVAILABLE' });

    // 3. Missing inventory row rejects and rolls back Dec 20
    await ctx.prisma.roomInventory.updateMany({
      where: { roomTypeId: rt.id },
      data: { bookedUnits: 0, closed: false },
    });

    await expect(
      ctx.services.inventory.reserveStay({
        roomTypeId: rt.id,
        checkIn: '2026-12-20',
        checkOut: '2026-12-24',
        rooms: 1,
      }),
    ).rejects.toMatchObject({ code: 'ROOM_UNAVAILABLE' });

    const afterMissing = await ctx.prisma.roomInventory.findMany({
      where: { roomTypeId: rt.id },
      orderBy: { date: 'asc' },
    });
    expect(afterMissing.map((row) => row.bookedUnits)).toEqual([0, 0, 0]);
  });

  it('releases reserved stay units by night rows or by date range and guards against over-release', async () => {
    const rt = await roomType({ totalUnits: 4, basePriceKobo: 4_500_000n });
    await inventoryRange({
      roomType: rt,
      from: '2026-12-20',
      to: '2026-12-21',
      totalUnits: 4,
      bookedUnits: 0,
    });

    const reserved = await ctx.services.inventory.reserveStay({
      roomTypeId: rt.id,
      checkIn: '2026-12-20',
      checkOut: '2026-12-22',
      rooms: 2,
    });

    // Release via BookingNight-style night entries
    await ctx.services.inventory.releaseStay({
      nights: reserved.map((night) => ({
        roomInventoryId: night.roomInventoryId,
        quantity: 1,
      })),
    });

    let rows = await ctx.prisma.roomInventory.findMany({
      where: { roomTypeId: rt.id },
      orderBy: { date: 'asc' },
    });
    expect(rows.map((row) => row.bookedUnits)).toEqual([1, 1]);

    // Release remaining 1 unit via range
    await ctx.services.inventory.releaseStay({
      roomTypeId: rt.id,
      checkIn: '2026-12-20',
      checkOut: '2026-12-22',
      rooms: 1,
    });

    rows = await ctx.prisma.roomInventory.findMany({
      where: { roomTypeId: rt.id },
      orderBy: { date: 'asc' },
    });
    expect(rows.map((row) => row.bookedUnits)).toEqual([0, 0]);

    // Over-release when bookedUnits is 0 fails with 409 inventory_release_mismatch
    await expect(
      ctx.services.inventory.releaseStay({
        roomTypeId: rt.id,
        checkIn: '2026-12-20',
        checkOut: '2026-12-22',
        rooms: 1,
      }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'inventory_release_mismatch' },
    });
  });

  it('never oversells dining covers under parallel load and restores counters on release', async () => {
    const slot = await diningSlot({ capacity: 4, bookedCovers: 0 });

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        ctx.services.inventory.reserveDining({
          slotId: slot.id,
          partySize: 4,
        }),
      ),
    );

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(9);
    for (const failure of rejected) {
      expect((failure.reason as AppError).code).toBe('SLOT_UNAVAILABLE');
    }

    const afterReserve = await ctx.prisma.diningSlot.findUniqueOrThrow({
      where: { id: slot.id },
    });
    expect(afterReserve.bookedCovers).toBe(4);

    await ctx.services.inventory.releaseDining({ slotId: slot.id, partySize: 4 });
    const afterRelease = await ctx.prisma.diningSlot.findUniqueOrThrow({
      where: { id: slot.id },
    });
    expect(afterRelease.bookedCovers).toBe(0);
  });

  it('never oversells experience seats under parallel load and restores counters on release', async () => {
    const session = await experienceSession({ capacity: 3, bookedSeats: 0 });

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        ctx.services.inventory.reserveExperience({
          sessionId: session.id,
          guests: 3,
        }),
      ),
    );

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(9);
    for (const failure of rejected) {
      expect((failure.reason as AppError).code).toBe('SESSION_UNAVAILABLE');
    }

    const afterReserve = await ctx.prisma.experienceSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(afterReserve.bookedSeats).toBe(3);

    await ctx.services.inventory.releaseExperience({ sessionId: session.id, guests: 3 });
    const afterRelease = await ctx.prisma.experienceSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(afterRelease.bookedSeats).toBe(0);
  });

  it('enforces database CHECK constraints on manual attempts to oversell or go negative', async () => {
    const rt = await roomType({ totalUnits: 2 });
    const [inv] = await inventoryRange({
      roomType: rt,
      from: '2026-12-20',
      to: '2026-12-20',
      totalUnits: 2,
      bookedUnits: 0,
    });
    const slot = await diningSlot({ capacity: 4, bookedCovers: 0 });
    const session = await experienceSession({ capacity: 5, bookedSeats: 0 });

    // RoomInventory: bookedUnits > totalUnits and bookedUnits < 0
    await expect(
      ctx.prisma.$executeRaw`
        UPDATE "RoomInventory" SET "bookedUnits" = 3 WHERE "id" = ${inv!.id}
      `,
    ).rejects.toThrow();
    await expect(
      ctx.prisma.$executeRaw`
        UPDATE "RoomInventory" SET "bookedUnits" = -1 WHERE "id" = ${inv!.id}
      `,
    ).rejects.toThrow();

    // DiningSlot: bookedCovers > capacity and bookedCovers < 0
    await expect(
      ctx.prisma.$executeRaw`
        UPDATE "DiningSlot" SET "bookedCovers" = 5 WHERE "id" = ${slot.id}
      `,
    ).rejects.toThrow();
    await expect(
      ctx.prisma.$executeRaw`
        UPDATE "DiningSlot" SET "bookedCovers" = -1 WHERE "id" = ${slot.id}
      `,
    ).rejects.toThrow();

    // ExperienceSession: bookedSeats > capacity and bookedSeats < 0
    await expect(
      ctx.prisma.$executeRaw`
        UPDATE "ExperienceSession" SET "bookedSeats" = 6 WHERE "id" = ${session.id}
      `,
    ).rejects.toThrow();
    await expect(
      ctx.prisma.$executeRaw`
        UPDATE "ExperienceSession" SET "bookedSeats" = -1 WHERE "id" = ${session.id}
      `,
    ).rejects.toThrow();
  });

  it('supports caller-supplied transactions and validates positive quantities and release guards across all verticals', async () => {
    const rt = await roomType({ totalUnits: 3 });
    await inventoryRange({
      roomType: rt,
      from: '2026-12-20',
      to: '2026-12-20',
      totalUnits: 3,
      bookedUnits: 0,
    });
    const slot = await diningSlot({ capacity: 6, bookedCovers: 0 });
    const session = await experienceSession({ capacity: 6, bookedSeats: 0 });

    // Caller-provided transaction client
    await ctx.prisma.$transaction(async (tx) => {
      const nights = await ctx.services.inventory.reserveStay(
        {
          roomTypeId: rt.id,
          checkIn: '2026-12-20',
          checkOut: '2026-12-21',
          rooms: 1,
        },
        tx,
      );
      await ctx.services.inventory.releaseStay({ nights: [{ roomInventoryId: nights[0]!.roomInventoryId, quantity: 1 }] }, tx);

      await ctx.services.inventory.reserveDining({ slotId: slot.id, partySize: 2 }, tx);
      await ctx.services.inventory.releaseDining({ slotId: slot.id, partySize: 2 }, tx);

      await ctx.services.inventory.reserveExperience({ sessionId: session.id, guests: 2 }, tx);
      await ctx.services.inventory.releaseExperience({ sessionId: session.id, guests: 2 }, tx);
    });

    // Validation & release mismatch guards
    await expect(
      ctx.services.inventory.reserveStay({
        roomTypeId: rt.id,
        checkIn: '2026-12-20',
        checkOut: '2026-12-21',
        rooms: 0,
      }),
    ).rejects.toMatchObject({ details: { reason: 'invalid_rooms' } });

    await expect(
      ctx.services.inventory.reserveStay({
        roomTypeId: rt.id,
        checkIn: '2026-12-20',
        checkOut: '2026-12-20',
        rooms: 1,
      }),
    ).rejects.toMatchObject({ details: { reason: 'invalid_stay_dates' } });

    await expect(
      ctx.services.inventory.releaseStay({ nights: [] }),
    ).rejects.toMatchObject({ details: { reason: 'empty_release_nights' } });

    await expect(
      ctx.services.inventory.releaseStay({
        nights: [{ roomInventoryId: '00000000-0000-4000-8000-000000000000', quantity: 1 }],
      }),
    ).rejects.toMatchObject({ details: { reason: 'inventory_release_mismatch' } });

    await expect(
      ctx.services.inventory.releaseStay({
        roomTypeId: rt.id,
        checkIn: '2026-12-20',
        checkOut: '2026-12-20',
        rooms: 1,
      }),
    ).rejects.toMatchObject({ details: { reason: 'invalid_stay_dates' } });

    await expect(
      ctx.services.inventory.reserveDining({ slotId: slot.id, partySize: 0 }),
    ).rejects.toMatchObject({ details: { reason: 'invalid_party_size' } });

    await expect(
      ctx.services.inventory.releaseDining({ slotId: slot.id, partySize: 1 }),
    ).rejects.toMatchObject({ details: { reason: 'inventory_release_mismatch' } });

    await expect(
      ctx.services.inventory.reserveExperience({ sessionId: session.id, guests: 0 }),
    ).rejects.toMatchObject({ details: { reason: 'invalid_guests' } });

    await expect(
      ctx.services.inventory.releaseExperience({ sessionId: session.id, guests: 1 }),
    ).rejects.toMatchObject({ details: { reason: 'inventory_release_mismatch' } });
  });
});
