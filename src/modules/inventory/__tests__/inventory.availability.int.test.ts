import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  diningListing,
  diningSlot,
  experienceListing,
  experienceSession,
  inventoryRange,
  partner,
  roomType,
  stayListing,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { publicAvailabilityResponseSchema } from '../inventory.schemas.js';

const ctx = createTestContext();

describe('public availability endpoint GET /v1/listings/:id/availability', () => {
  it('returns per-date availability, prices and localized roomType translation for STAY listings', async () => {
    const verifiedPartner = await partner({ status: 'VERIFIED' });
    const listing = await stayListing({ partner: verifiedPartner, status: 'APPROVED' });
    const rt = await roomType({
      listing,
      totalUnits: 3,
      basePriceKobo: 4_500_000n,
      translations: [
        { locale: 'en', name: 'Lagoon Suite', description: 'Calm lagoon view.' },
        { locale: 'pcm', name: 'Water Side Room', description: 'Fine room near lagoon.' },
      ],
    });

    await inventoryRange({
      roomType: rt,
      from: '2026-12-20',
      to: '2026-12-20',
      totalUnits: 3,
      bookedUnits: 1,
      priceKobo: 4_500_000n,
      closed: false,
    });
    await inventoryRange({
      roomType: rt,
      from: '2026-12-21',
      to: '2026-12-21',
      totalUnits: 3,
      bookedUnits: 3,
      priceKobo: 5_000_000n,
      closed: false,
    });
    await inventoryRange({
      roomType: rt,
      from: '2026-12-22',
      to: '2026-12-22',
      totalUnits: 3,
      bookedUnits: 0,
      priceKobo: 4_500_000n,
      closed: true,
    });

    const res = await request(ctx.app).get(
      `/v1/listings/${listing.id}/availability?roomTypeId=${rt.id}&from=2026-12-20&to=2026-12-22&lang=pcm`,
    );

    expect(res.status).toBe(200);
    const data = publicAvailabilityResponseSchema.parse(res.body).data;
    expect(data).toEqual({
      listingId: listing.id,
      vertical: 'STAY',
      roomTypeId: rt.id,
      roomType: {
        id: rt.id,
        maxGuests: 2,
        totalUnits: 3,
        basePriceKobo: 4_500_000,
        translation: {
          locale: 'pcm',
          name: 'Water Side Room',
          description: 'Fine room near lagoon.',
          isFallback: false,
        },
      },
      from: '2026-12-20',
      to: '2026-12-22',
      dates: [
        {
          date: '2026-12-20',
          totalUnits: 3,
          bookedUnits: 1,
          availableUnits: 2,
          priceKobo: 4_500_000,
          closed: false,
          available: true,
        },
        {
          date: '2026-12-21',
          totalUnits: 3,
          bookedUnits: 3,
          availableUnits: 0,
          priceKobo: 5_000_000,
          closed: false,
          available: false,
        },
        {
          date: '2026-12-22',
          totalUnits: 3,
          bookedUnits: 0,
          availableUnits: 0,
          priceKobo: 4_500_000,
          closed: true,
          available: false,
        },
      ],
    });
  });

  it('falls back to English with isFallback=true when Pidgin translation is missing on the room type', async () => {
    const verifiedPartner = await partner({ status: 'VERIFIED' });
    const listing = await stayListing({ partner: verifiedPartner, status: 'APPROVED' });
    const rt = await roomType({
      listing,
      translations: [{ locale: 'en', name: 'English Only Room', description: 'Clean room.' }],
    });
    await inventoryRange({ roomType: rt, from: '2026-12-20', to: '2026-12-20' });

    const res = await request(ctx.app)
      .get(
        `/v1/listings/${listing.id}/availability?roomTypeId=${rt.id}&from=2026-12-20&to=2026-12-20`,
      )
      .set('Accept-Language', 'pcm');

    expect(res.status).toBe(200);
    const data = publicAvailabilityResponseSchema.parse(res.body).data;
    if (data.vertical !== 'STAY') {
      throw new Error('Expected STAY availability');
    }
    expect(data.roomType.translation).toEqual({
      locale: 'en',
      name: 'English Only Room',
      description: 'Clean room.',
      isFallback: true,
    });
  });

  it('returns slots for DINING on a Lagos calendar date and sessions for EXPERIENCE across a date range', async () => {
    const verifiedPartner = await partner({ status: 'VERIFIED' });
    const dining = await diningListing({ partner: verifiedPartner, status: 'APPROVED' });
    // 2026-12-20T18:00Z is 19:00 in Africa/Lagos (on 2026-12-20)
    await diningSlot({
      listing: dining,
      startsAt: '2026-12-20T18:00:00.000Z',
      capacity: 10,
      bookedCovers: 4,
    });
    // Next day slot should not appear on 2026-12-20
    await diningSlot({
      listing: dining,
      startsAt: '2026-12-21T18:00:00.000Z',
      capacity: 10,
      bookedCovers: 0,
    });

    const diningRes = await request(ctx.app).get(
      `/v1/listings/${dining.id}/availability?date=2026-12-20`,
    );
    expect(diningRes.status).toBe(200);
    const diningData = publicAvailabilityResponseSchema.parse(diningRes.body).data;
    if (diningData.vertical !== 'DINING') {
      throw new Error('Expected DINING availability');
    }
    expect(diningData.slots).toHaveLength(1);
    expect(diningData.slots[0]).toMatchObject({
      capacity: 10,
      bookedCovers: 4,
      availableCovers: 6,
      available: true,
    });

    const experience = await experienceListing({
      partner: verifiedPartner,
      status: 'APPROVED',
    });
    await experienceSession({
      listing: experience,
      startsAt: '2026-12-20T09:00:00.000Z',
      endsAt: '2026-12-20T11:00:00.000Z',
      capacity: 8,
      bookedSeats: 8,
      priceKobo: 2_500_000n,
    });

    const expRes = await request(ctx.app).get(
      `/v1/listings/${experience.id}/availability?from=2026-12-20&to=2026-12-21`,
    );
    expect(expRes.status).toBe(200);
    const expData = publicAvailabilityResponseSchema.parse(expRes.body).data;
    if (expData.vertical !== 'EXPERIENCE') {
      throw new Error('Expected EXPERIENCE availability');
    }
    expect(expData.sessions).toHaveLength(1);
    expect(expData.sessions[0]).toMatchObject({
      capacity: 8,
      bookedSeats: 8,
      availableSeats: 0,
      priceKobo: 2_500_000,
      available: false,
    });
  });

  it('hides non-approved listings, unverified partners, inactive room types and validates required query parameters', async () => {
    const draft = await stayListing({ status: 'DRAFT' });
    const unverifiedPartner = await partner({ status: 'PENDING_REVIEW' });
    const unverifiedListing = await stayListing({
      partner: unverifiedPartner,
      status: 'APPROVED',
    });
    const approved = await stayListing({ status: 'APPROVED' });
    const inactiveRt = await roomType({ listing: approved, isActive: false });
    const approvedDining = await diningListing({ status: 'APPROVED' });
    const approvedExp = await experienceListing({ status: 'APPROVED' });

    const draftRes = await request(ctx.app).get(
      `/v1/listings/${draft.id}/availability?from=2026-12-20&to=2026-12-21`,
    );
    expect(draftRes.status).toBe(404);

    const unverifiedRes = await request(ctx.app).get(
      `/v1/listings/${unverifiedListing.id}/availability?from=2026-12-20&to=2026-12-21`,
    );
    expect(unverifiedRes.status).toBe(404);

    const inactiveRtRes = await request(ctx.app).get(
      `/v1/listings/${approved.id}/availability?roomTypeId=${inactiveRt.id}&from=2026-12-20&to=2026-12-21`,
    );
    expect(inactiveRtRes.status).toBe(404);
    expect(inactiveRtRes.body.error.details).toEqual({ reason: 'room_type_not_found' });

    const missingStayParams = await request(ctx.app).get(
      `/v1/listings/${approved.id}/availability?from=2026-12-20`,
    );
    expect(missingStayParams.status).toBe(400);
    expect(missingStayParams.body.error.details).toEqual({
      reason: 'missing_stay_availability_params',
    });

    const missingDiningParams = await request(ctx.app).get(
      `/v1/listings/${approvedDining.id}/availability`,
    );
    expect(missingDiningParams.status).toBe(400);
    expect(missingDiningParams.body.error.details).toEqual({
      reason: 'missing_dining_availability_params',
    });

    const missingExpParams = await request(ctx.app).get(
      `/v1/listings/${approvedExp.id}/availability?from=2026-12-20`,
    );
    expect(missingExpParams.status).toBe(400);
    expect(missingExpParams.body.error.details).toEqual({
      reason: 'missing_experience_availability_params',
    });

    const invertedRange = await request(ctx.app).get(
      `/v1/listings/${approvedExp.id}/availability?from=2026-12-25&to=2026-12-20`,
    );
    expect(invertedRange.status).toBe(400);
    expect(invertedRange.body.error.details).toEqual({
      reason: 'invalid_date_range',
    });
  });
});
