import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseStayDate } from '../../../lib/time.js';
import {
  addPartnerStaff,
  diningListing,
  diningSlot,
  experienceListing,
  experienceSession,
  guest,
  inventoryRange,
  partnerStaff,
  roomType,
  stayListing,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import {
  bulkRoomInventoryResponseSchema,
  diningSlotListResponseSchema,
  diningSlotResponseSchema,
  experienceSessionListResponseSchema,
  experienceSessionResponseSchema,
  partnerCalendarResponseSchema,
  roomTypeListResponseSchema,
  roomTypeResponseSchema,
} from '../inventory.schemas.js';

const ctx = createTestContext();

beforeEach(() => {
  ctx.jobs.clear();
});

describe('partner inventory routes', () => {
  describe('room types and bulk inventory', () => {
    it('creates, updates, lists and soft-deletes room types with translations, enqueuing extend-inventory', async () => {
      const owner = await partnerStaff();
      const manager = await addPartnerStaff(owner.partner, { staffRole: 'MANAGER' });
      const listing = await stayListing({ partner: owner.partner, status: 'APPROVED' });

      const createRes = await request(ctx.app)
        .post(`/v1/partner/listings/${listing.id}/room-types`)
        .set(owner.actor.header)
        .send({
          name: 'Deluxe Ocean View',
          description: 'King bed with balcony over the Atlantic.',
          maxGuests: 2,
          totalUnits: 6,
          basePriceKobo: 6_500_000,
          translations: {
            pcm: {
              name: 'Clean Ocean Room',
              description: 'Big bed wey get balcony near water.',
            },
          },
        });

      expect(createRes.status).toBe(201);
      const created = roomTypeResponseSchema.parse(createRes.body).data;
      expect(created).toMatchObject({
        listingId: listing.id,
        name: 'Deluxe Ocean View',
        maxGuests: 2,
        totalUnits: 6,
        basePriceKobo: 6_500_000,
        isActive: true,
        translations: {
          en: {
            name: 'Deluxe Ocean View',
            description: 'King bed with balcony over the Atlantic.',
          },
          pcm: {
            name: 'Clean Ocean Room',
            description: 'Big bed wey get balcony near water.',
          },
        },
      });
      expect(ctx.jobs.jobs).toEqual([
        { name: 'extend-inventory', data: { roomTypeId: created.id } },
      ]);

      const updateRes = await request(ctx.app)
        .patch(`/v1/partner/listings/${listing.id}/room-types/${created.id}`)
        .set(manager.actor.header)
        .send({
          maxGuests: 3,
          totalUnits: 8,
          basePriceKobo: 7_000_000,
          translations: {
            en: {
              name: 'Grand Ocean Suite',
              description: null,
            },
            pcm: {
              name: 'Grand Ocean Room',
              description: 'Updated Pidgin text.',
            },
          },
        });

      expect(updateRes.status).toBe(200);
      const updated = roomTypeResponseSchema.parse(updateRes.body).data;
      expect(updated).toMatchObject({
        name: 'Grand Ocean Suite',
        description: null,
        maxGuests: 3,
        totalUnits: 8,
        basePriceKobo: 7_000_000,
        translations: {
          en: { name: 'Grand Ocean Suite', description: null },
          pcm: { name: 'Grand Ocean Room', description: 'Updated Pidgin text.' },
        },
      });

      const listRes = await request(ctx.app)
        .get(`/v1/partner/listings/${listing.id}/room-types`)
        .set(owner.actor.header);
      expect(listRes.status).toBe(200);
      expect(roomTypeListResponseSchema.parse(listRes.body).data).toHaveLength(1);

      const deleteRes = await request(ctx.app)
        .delete(`/v1/partner/listings/${listing.id}/room-types/${created.id}`)
        .set(owner.actor.header);
      expect(deleteRes.status).toBe(204);

      const activeList = await request(ctx.app)
        .get(`/v1/partner/listings/${listing.id}/room-types`)
        .set(owner.actor.header);
      expect(roomTypeListResponseSchema.parse(activeList.body).data).toHaveLength(0);

      const allList = await request(ctx.app)
        .get(`/v1/partner/listings/${listing.id}/room-types?includeInactive=true`)
        .set(owner.actor.header);
      expect(roomTypeListResponseSchema.parse(allList.body).data).toMatchObject([
        { id: created.id, isActive: false },
      ]);

      const audits = await ctx.prisma.auditLog.findMany({
        where: { entityType: 'RoomType', entityId: created.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(audits.map((row) => row.action)).toEqual([
        'inventory.room_type_created',
        'inventory.room_type_updated',
        'inventory.room_type_deleted',
      ]);
    });

    it('bulk updates a date range while preserving existing overrides and rejecting totalUnits below bookedUnits', async () => {
      const owner = await partnerStaff();
      const listing = await stayListing({ partner: owner.partner, status: 'APPROVED' });
      const rt = await roomType({
        listing,
        totalUnits: 5,
        basePriceKobo: 4_500_000n,
      });

      // Seed Dec 20 with 2 booked units and a custom price
      await inventoryRange({
        roomType: rt,
        from: '2026-12-20',
        to: '2026-12-20',
        totalUnits: 5,
        bookedUnits: 2,
        priceKobo: 5_200_000n,
      });

      // Bulk update Dec 20..22 setting totalUnits=4 (preserves Dec 20 priceKobo=5_200_000 and bookedUnits=2, creates Dec 21..22 with basePriceKobo=4_500_000)
      const bulkRes = await request(ctx.app)
        .put(`/v1/partner/room-types/${rt.id}/inventory`)
        .set(owner.actor.header)
        .send({
          from: '2026-12-20',
          to: '2026-12-22',
          totalUnits: 4,
        });

      expect(bulkRes.status).toBe(200);
      const bulk = bulkRoomInventoryResponseSchema.parse(bulkRes.body).data;
      expect(bulk.daysUpdated).toBe(3);
      expect(bulk.days).toEqual([
        {
          date: '2026-12-20',
          totalUnits: 4,
          bookedUnits: 2,
          availableUnits: 2,
          priceKobo: 5_200_000,
          closed: false,
          available: true,
        },
        {
          date: '2026-12-21',
          totalUnits: 4,
          bookedUnits: 0,
          availableUnits: 4,
          priceKobo: 4_500_000,
          closed: false,
          available: true,
        },
        {
          date: '2026-12-22',
          totalUnits: 4,
          bookedUnits: 0,
          availableUnits: 4,
          priceKobo: 4_500_000,
          closed: false,
          available: true,
        },
      ]);

      // Setting totalUnits=1 (< bookedUnits=2 on Dec 20) fails with 409 total_units_below_booked
      const conflictRes = await request(ctx.app)
        .put(`/v1/partner/room-types/${rt.id}/inventory`)
        .set(owner.actor.header)
        .send({
          from: '2026-12-20',
          to: '2026-12-21',
          totalUnits: 1,
        });

      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.error).toMatchObject({
        code: 'CONFLICT',
        details: {
          reason: 'total_units_below_booked',
          date: '2026-12-20',
          bookedUnits: 2,
        },
      });
    });

    it('enforces partner ownership, suspended listing rules, vertical checks and staff role limits', async () => {
      const partnerA = await partnerStaff();
      const frontDesk = await addPartnerStaff(partnerA.partner, { staffRole: 'FRONT_DESK' });
      const partnerB = await partnerStaff();

      const stayA = await stayListing({ partner: partnerA.partner, status: 'DRAFT' });
      const suspendedStay = await stayListing({
        partner: partnerA.partner,
        status: 'SUSPENDED',
      });
      const diningA = await diningListing({ partner: partnerA.partner, status: 'DRAFT' });
      const rtA = await roomType({ listing: stayA });
      const rtSuspended = await roomType({ listing: suspendedStay });

      // Partner B gets 404 on Partner A's listing and room type
      const otherList = await request(ctx.app)
        .get(`/v1/partner/listings/${stayA.id}/room-types`)
        .set(partnerB.actor.header);
      expect(otherList.status).toBe(404);
      expect(otherList.body.error.details).toEqual({ reason: 'listing_not_found' });

      const otherBulk = await request(ctx.app)
        .put(`/v1/partner/room-types/${rtA.id}/inventory`)
        .set(partnerB.actor.header)
        .send({ from: '2026-12-20', to: '2026-12-21', closed: true });
      expect(otherBulk.status).toBe(404);
      expect(otherBulk.body.error.details).toEqual({ reason: 'room_type_not_found' });

      // FRONT_DESK cannot manage room types or inventory
      const fdCreate = await request(ctx.app)
        .post(`/v1/partner/listings/${stayA.id}/room-types`)
        .set(frontDesk.actor.header)
        .send({
          name: 'Blocked Room',
          maxGuests: 2,
          totalUnits: 2,
          basePriceKobo: 3_000_000,
        });
      expect(fdCreate.status).toBe(403);
      expect(fdCreate.body.error.details).toEqual({ reason: 'wrong_staff_role' });

      // Wrong vertical (DINING listing on room-types route) -> 400 vertical_mismatch
      const wrongVertical = await request(ctx.app)
        .get(`/v1/partner/listings/${diningA.id}/room-types`)
        .set(partnerA.actor.header);
      expect(wrongVertical.status).toBe(400);
      expect(wrongVertical.body.error.details).toMatchObject({
        reason: 'vertical_mismatch',
        expected: 'STAY',
        actual: 'DINING',
      });

      // Suspended listing rejects mutations with 409 listing_suspended
      const suspendedMut = await request(ctx.app)
        .put(`/v1/partner/room-types/${rtSuspended.id}/inventory`)
        .set(partnerA.actor.header)
        .send({ from: '2026-12-20', to: '2026-12-21', closed: true });
      expect(suspendedMut.status).toBe(409);
      expect(suspendedMut.body.error.details).toEqual({ reason: 'listing_suspended' });

      const suspendedRtCreate = await request(ctx.app)
        .post(`/v1/partner/listings/${suspendedStay.id}/room-types`)
        .set(partnerA.actor.header)
        .send({
          name: 'Suspended Room',
          maxGuests: 2,
          totalUnits: 2,
          basePriceKobo: 3_000_000,
        });
      expect(suspendedRtCreate.status).toBe(409);
      expect(suspendedRtCreate.body.error.details).toEqual({ reason: 'listing_suspended' });

      // Unknown roomTypeId -> 404 room_type_not_found
      const missingRtPatch = await request(ctx.app)
        .patch(`/v1/partner/listings/${stayA.id}/room-types/${randomUUID()}`)
        .set(partnerA.actor.header)
        .send({ maxGuests: 4 });
      expect(missingRtPatch.status).toBe(404);
      expect(missingRtPatch.body.error.details).toEqual({ reason: 'room_type_not_found' });
    });
  });

  describe('dining slots CRUD', () => {
    it('creates, lists, updates and deletes dining slots and guards duplicate times and active covers', async () => {
      const owner = await partnerStaff();
      const listing = await diningListing({ partner: owner.partner, status: 'APPROVED' });

      const createRes = await request(ctx.app)
        .post(`/v1/partner/listings/${listing.id}/dining-slots`)
        .set(owner.actor.header)
        .send({
          startsAt: '2026-12-20T18:30:00.000Z',
          durationMins: 90,
          capacity: 20,
        });

      expect(createRes.status).toBe(201);
      const slot = diningSlotResponseSchema.parse(createRes.body).data;
      expect(slot).toMatchObject({
        listingId: listing.id,
        startsAt: '2026-12-20T18:30:00.000Z',
        durationMins: 90,
        capacity: 20,
        bookedCovers: 0,
        availableCovers: 20,
        closed: false,
        available: true,
      });

      // Duplicate startsAt on the same listing -> 409 duplicate_slot
      const dupRes = await request(ctx.app)
        .post(`/v1/partner/listings/${listing.id}/dining-slots`)
        .set(owner.actor.header)
        .send({
          startsAt: '2026-12-20T18:30:00.000Z',
          capacity: 10,
        });
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.error.details).toEqual({ reason: 'duplicate_slot' });

      // Simulate 6 booked covers and verify capacity cannot drop below 6
      await ctx.services.inventory.reserveDining({ slotId: slot.id, partySize: 6 });

      const lowCapRes = await request(ctx.app)
        .patch(`/v1/partner/listings/${listing.id}/dining-slots/${slot.id}`)
        .set(owner.actor.header)
        .send({ capacity: 4 });
      expect(lowCapRes.status).toBe(409);
      expect(lowCapRes.body.error.details).toMatchObject({
        reason: 'capacity_below_booked',
        bookedCovers: 6,
      });

      // Cannot delete while bookedCovers > 0
      const blockedDelete = await request(ctx.app)
        .delete(`/v1/partner/listings/${listing.id}/dining-slots/${slot.id}`)
        .set(owner.actor.header);
      expect(blockedDelete.status).toBe(409);
      expect(blockedDelete.body.error.details).toEqual({ reason: 'slot_has_bookings' });

      // Update capacity to 16 and close slot
      const updateRes = await request(ctx.app)
        .patch(`/v1/partner/listings/${listing.id}/dining-slots/${slot.id}`)
        .set(owner.actor.header)
        .send({ capacity: 16, closed: true });
      expect(updateRes.status).toBe(200);
      expect(diningSlotResponseSchema.parse(updateRes.body).data).toMatchObject({
        capacity: 16,
        bookedCovers: 6,
        availableCovers: 0,
        closed: true,
        available: false,
      });

      const listRes = await request(ctx.app)
        .get(
          `/v1/partner/listings/${listing.id}/dining-slots?from=2026-12-20&to=2026-12-20`,
        )
        .set(owner.actor.header);
      expect(listRes.status).toBe(200);
      expect(diningSlotListResponseSchema.parse(listRes.body).data).toHaveLength(1);

      // Release covers and delete slot
      await ctx.services.inventory.releaseDining({ slotId: slot.id, partySize: 6 });
      const deleteRes = await request(ctx.app)
        .delete(`/v1/partner/listings/${listing.id}/dining-slots/${slot.id}`)
        .set(owner.actor.header);
      expect(deleteRes.status).toBe(204);

      // Unknown slotId -> 404 dining_slot_not_found
      const missingSlotRes = await request(ctx.app)
        .patch(`/v1/partner/listings/${listing.id}/dining-slots/${randomUUID()}`)
        .set(owner.actor.header)
        .send({ closed: true });
      expect(missingSlotRes.status).toBe(404);
      expect(missingSlotRes.body.error.details).toEqual({
        reason: 'dining_slot_not_found',
      });

      // Duplicate startsAt on PATCH -> 409 duplicate_slot
      const slotA = await diningSlot({
        listing,
        startsAt: '2026-12-22T18:00:00.000Z',
      });
      const slotB = await diningSlot({
        listing,
        startsAt: '2026-12-22T20:00:00.000Z',
      });
      const patchDupSlot = await request(ctx.app)
        .patch(`/v1/partner/listings/${listing.id}/dining-slots/${slotB.id}`)
        .set(owner.actor.header)
        .send({ startsAt: slotA.startsAt.toISOString(), durationMins: 120 });
      expect(patchDupSlot.status).toBe(409);
      expect(patchDupSlot.body.error.details).toEqual({ reason: 'duplicate_slot' });
    });
  });

  describe('experience sessions CRUD', () => {
    it('creates sessions (computing endsAt from listing durationMins when omitted), updates, lists and deletes', async () => {
      const owner = await partnerStaff();
      const listing = await experienceListing({
        partner: owner.partner,
        status: 'APPROVED',
        durationMins: 150,
      });

      const createRes = await request(ctx.app)
        .post(`/v1/partner/listings/${listing.id}/sessions`)
        .set(owner.actor.header)
        .send({
          startsAt: '2026-12-20T09:00:00.000Z',
          capacity: 12,
          priceKobo: 3_000_000,
        });

      expect(createRes.status).toBe(201);
      const session = experienceSessionResponseSchema.parse(createRes.body).data;
      expect(session).toMatchObject({
        listingId: listing.id,
        startsAt: '2026-12-20T09:00:00.000Z',
        endsAt: '2026-12-20T11:30:00.000Z',
        capacity: 12,
        bookedSeats: 0,
        availableSeats: 12,
        priceKobo: 3_000_000,
        closed: false,
        available: true,
      });

      // Duplicate startsAt -> 409 duplicate_session
      const dupRes = await request(ctx.app)
        .post(`/v1/partner/listings/${listing.id}/sessions`)
        .set(owner.actor.header)
        .send({
          startsAt: '2026-12-20T09:00:00.000Z',
          capacity: 10,
          priceKobo: 2_500_000,
        });
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.error.details).toEqual({ reason: 'duplicate_session' });

      // Invalid endsAt <= startsAt on PATCH -> 400 invalid_time_range
      const badTimeRes = await request(ctx.app)
        .patch(`/v1/partner/listings/${listing.id}/sessions/${session.id}`)
        .set(owner.actor.header)
        .send({ endsAt: '2026-12-20T08:00:00.000Z' });
      expect(badTimeRes.status).toBe(400);
      expect(badTimeRes.body.error.details).toEqual({ reason: 'invalid_time_range' });

      // Reserve 5 seats, verify capacity cannot drop below 5 and delete is blocked
      await ctx.services.inventory.reserveExperience({ sessionId: session.id, guests: 5 });

      const lowCapRes = await request(ctx.app)
        .patch(`/v1/partner/listings/${listing.id}/sessions/${session.id}`)
        .set(owner.actor.header)
        .send({ capacity: 3 });
      expect(lowCapRes.status).toBe(409);
      expect(lowCapRes.body.error.details).toMatchObject({
        reason: 'capacity_below_booked',
        bookedSeats: 5,
      });

      const blockedDelete = await request(ctx.app)
        .delete(`/v1/partner/listings/${listing.id}/sessions/${session.id}`)
        .set(owner.actor.header);
      expect(blockedDelete.status).toBe(409);
      expect(blockedDelete.body.error.details).toEqual({ reason: 'session_has_bookings' });

      const updateRes = await request(ctx.app)
        .patch(`/v1/partner/listings/${listing.id}/sessions/${session.id}`)
        .set(owner.actor.header)
        .send({ priceKobo: 3_500_000, capacity: 15 });
      expect(updateRes.status).toBe(200);
      expect(experienceSessionResponseSchema.parse(updateRes.body).data).toMatchObject({
        capacity: 15,
        bookedSeats: 5,
        availableSeats: 10,
        priceKobo: 3_500_000,
      });

      const listRes = await request(ctx.app)
        .get(`/v1/partner/listings/${listing.id}/sessions?from=2026-12-20&to=2026-12-20`)
        .set(owner.actor.header);
      expect(listRes.status).toBe(200);
      expect(experienceSessionListResponseSchema.parse(listRes.body).data).toHaveLength(1);

      await ctx.services.inventory.releaseExperience({ sessionId: session.id, guests: 5 });
      const deleteRes = await request(ctx.app)
        .delete(`/v1/partner/listings/${listing.id}/sessions/${session.id}`)
        .set(owner.actor.header);
      expect(deleteRes.status).toBe(204);

      // Unknown sessionId -> 404 session_not_found
      const missingSessionRes = await request(ctx.app)
        .patch(`/v1/partner/listings/${listing.id}/sessions/${randomUUID()}`)
        .set(owner.actor.header)
        .send({ closed: true });
      expect(missingSessionRes.status).toBe(404);
      expect(missingSessionRes.body.error.details).toEqual({ reason: 'session_not_found' });

      // Explicit endsAt on create and duplicate startsAt on PATCH -> 409 duplicate_session
      const sessionA = await experienceSession({
        listing,
        startsAt: '2026-12-23T09:00:00.000Z',
        endsAt: '2026-12-23T11:00:00.000Z',
      });
      const sessionBRes = await request(ctx.app)
        .post(`/v1/partner/listings/${listing.id}/sessions`)
        .set(owner.actor.header)
        .send({
          startsAt: '2026-12-23T14:00:00.000Z',
          endsAt: '2026-12-23T16:00:00.000Z',
          capacity: 10,
          priceKobo: 2_500_000,
          closed: true,
        });
      expect(sessionBRes.status).toBe(201);
      const sessionB = experienceSessionResponseSchema.parse(sessionBRes.body).data;
      expect(sessionB.closed).toBe(true);
      expect(sessionB.available).toBe(false);

      const patchDupSession = await request(ctx.app)
        .patch(`/v1/partner/listings/${listing.id}/sessions/${sessionB.id}`)
        .set(owner.actor.header)
        .send({
          startsAt: sessionA.startsAt.toISOString(),
          closed: false,
        });
      expect(patchDupSession.status).toBe(409);
      expect(patchDupSession.body.error.details).toEqual({ reason: 'duplicate_session' });
    });
  });

  describe('partner calendar', () => {
    it('returns inventory and overlapping active bookings and allows FRONT_DESK staff to read it', async () => {
      const owner = await partnerStaff();
      const frontDesk = await addPartnerStaff(owner.partner, { staffRole: 'FRONT_DESK' });
      const stay = await stayListing({ partner: owner.partner, status: 'APPROVED' });
      const rt = await roomType({ listing: stay, name: 'Standard Queen', totalUnits: 3 });
      await inventoryRange({
        roomType: rt,
        from: '2026-12-20',
        to: '2026-12-22',
        totalUnits: 3,
        bookedUnits: 1,
        priceKobo: 4_000_000n,
      });

      const { guest: bookingGuest } = await guest({ fullName: 'Chidi Okeke' });
      const confirmedBooking = await ctx.prisma.booking.create({
        data: {
          reference: `7EV-${randomUUID().slice(0, 8)}`,
          guestId: bookingGuest.id,
          listingId: stay.id,
          vertical: 'STAY',
          mode: 'REQUEST',
          status: 'CONFIRMED',
          checkInDate: parseStayDate('2026-12-20'),
          checkOutDate: parseStayDate('2026-12-22'),
          nightsCount: 2,
          roomsCount: 1,
          guestsCount: 2,
          subtotalKobo: 8_000_000n,
          cashAmountKobo: 8_000_000n,
          commissionBps: 1500,
          commissionKobo: 1_200_000n,
          partnerNetKobo: 6_800_000n,
          pointValueKobo: 100n,
          idempotencyKey: randomUUID(),
          items: {
            create: {
              roomTypeId: rt.id,
              quantity: 1,
              unitPriceKobo: 4_000_000n,
              totalKobo: 8_000_000n,
            },
          },
        },
      });

      // Cancelled booking should not appear on the active calendar
      await ctx.prisma.booking.create({
        data: {
          reference: `7EV-${randomUUID().slice(0, 8)}`,
          guestId: bookingGuest.id,
          listingId: stay.id,
          vertical: 'STAY',
          mode: 'REQUEST',
          status: 'CANCELLED_BY_GUEST',
          checkInDate: parseStayDate('2026-12-20'),
          checkOutDate: parseStayDate('2026-12-22'),
          nightsCount: 2,
          roomsCount: 1,
          guestsCount: 1,
          subtotalKobo: 8_000_000n,
          cashAmountKobo: 8_000_000n,
          commissionBps: 1500,
          commissionKobo: 1_200_000n,
          partnerNetKobo: 6_800_000n,
          pointValueKobo: 100n,
          idempotencyKey: randomUUID(),
        },
      });

      const res = await request(ctx.app)
        .get(`/v1/partner/listings/${stay.id}/calendar?from=2026-12-20&to=2026-12-22`)
        .set(frontDesk.actor.header);

      expect(res.status).toBe(200);
      const calendar = partnerCalendarResponseSchema.parse(res.body).data;
      expect(calendar.vertical).toBe('STAY');
      expect(calendar.roomTypes).toHaveLength(1);
      expect(calendar.roomTypes[0]?.days).toHaveLength(3);
      expect(calendar.bookings).toEqual([
        {
          id: confirmedBooking.id,
          reference: confirmedBooking.reference,
          status: 'CONFIRMED',
          source: 'ONLINE',
          guestName: 'Chidi Okeke',
          guestsCount: 2,
          checkInDate: '2026-12-20',
          checkOutDate: '2026-12-22',
          items: [
            {
              roomTypeId: rt.id,
              diningSlotId: null,
              experienceSessionId: null,
              quantity: 1,
            },
          ],
        },
      ]);

      // Also verify DINING and EXPERIENCE calendar shapes
      const dining = await diningListing({ partner: owner.partner, status: 'APPROVED' });
      await diningSlot({ listing: dining, startsAt: '2026-12-20T19:00:00.000Z' });
      const diningCal = await request(ctx.app)
        .get(`/v1/partner/listings/${dining.id}/calendar?from=2026-12-20&to=2026-12-20`)
        .set(frontDesk.actor.header);
      expect(diningCal.status).toBe(200);
      expect(partnerCalendarResponseSchema.parse(diningCal.body).data.diningSlots).toHaveLength(
        1,
      );

      const exp = await experienceListing({ partner: owner.partner, status: 'APPROVED' });
      await experienceSession({ listing: exp, startsAt: '2026-12-20T10:00:00.000Z' });
      const expCal = await request(ctx.app)
        .get(`/v1/partner/listings/${exp.id}/calendar?from=2026-12-20&to=2026-12-20`)
        .set(frontDesk.actor.header);
      expect(expCal.status).toBe(200);
      expect(partnerCalendarResponseSchema.parse(expCal.body).data.sessions).toHaveLength(1);
    });
  });
});
