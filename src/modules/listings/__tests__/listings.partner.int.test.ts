import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addPartnerStaff,
  diningListing,
  experienceListing,
  location,
  partnerStaff,
  stayListing,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import {
  partnerListingDetailResponseSchema,
  partnerListingListResponseSchema,
  listingTranslationResponseSchema,
  listingPointsSettingsResponseSchema,
} from '../listings.schemas.js';

const ctx = createTestContext();

beforeEach(() => {
  ctx.jobs.clear();
});

function stayBody(state: string, city: string, overrides: Record<string, unknown> = {}) {
  return {
    vertical: 'STAY',
    name: 'Ada Garden Suites',
    description: 'A quiet garden stay a short drive from the airport.',
    state,
    city,
    addressLine: '14 Garden Avenue',
    amenities: ['WiFi', 'Pool'],
    stayDetails: { propertyType: 'Hotel', checkInTime: '14:00', checkOutTime: '11:00' },
    ...overrides,
  };
}

describe('POST /v1/partner/listings', () => {
  it('creates a STAY draft with an English translation, details and default points cap', async () => {
    const { partner, actor } = await partnerStaff();
    const place = await location();

    const response = await request(ctx.app)
      .post('/v1/partner/listings')
      .set(actor.header)
      .send(stayBody(place.state, place.city));

    expect(response.status).toBe(201);
    const listing = partnerListingDetailResponseSchema.parse(response.body).data;
    expect(listing).toMatchObject({
      vertical: 'STAY',
      status: 'DRAFT',
      bookingMode: 'REQUEST',
      state: place.state,
      city: place.city,
      acceptsPoints: false,
      maxPointsPercent: 20,
      ratingAvg: 0,
      ratingCount: 0,
      translations: {
        en: {
          name: 'Ada Garden Suites',
          isMachineTranslated: false,
          reviewedAt: null,
        },
        pcm: null,
      },
    });
    expect(listing.details).toMatchObject({
      propertyType: 'Hotel',
      checkInTime: '14:00',
      checkOutTime: '11:00',
    });
    expect(listing.slug).toMatch(/^ada-garden-suites-[0-9a-f]{8}$/);

    const row = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
    expect(row.partnerId).toBe(partner.id);
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'listing.created', entityId: listing.id },
    });
    expect(audit).not.toBeNull();
  });

  it('creates a DINING draft and applies the dining defaults', async () => {
    const { actor } = await partnerStaff();
    const place = await location();

    const response = await request(ctx.app)
      .post('/v1/partner/listings')
      .set(actor.header)
      .send({
        vertical: 'DINING',
        name: 'Mama Nkechi Kitchen',
        description: 'Home-style Nigerian cooking served in a leafy courtyard.',
        state: place.state,
        city: place.city,
        addressLine: '2 Palm Close',
        diningDetails: { cuisine: ['Nigerian', 'Nigerian', 'West African'] },
      });

    expect(response.status).toBe(201);
    const listing = partnerListingDetailResponseSchema.parse(response.body).data;
    expect(listing.details).toMatchObject({
      cuisine: ['Nigerian', 'West African'],
      maxPartySize: 8,
      reservationPointsCost: 0,
      priceRange: null,
    });
  });

  it('creates an EXPERIENCE draft', async () => {
    const { actor } = await partnerStaff();
    const place = await location();

    const response = await request(ctx.app)
      .post('/v1/partner/listings')
      .set(actor.header)
      .send({
        vertical: 'EXPERIENCE',
        name: 'Lagos Island Food Walk',
        description: 'A guided walk through the markets and kitchens of Lagos Island.',
        state: place.state,
        city: place.city,
        addressLine: 'Marina Road',
        experienceDetails: {
          category: 'Food',
          durationMins: 180,
          meetingPoint: 'Marina Car Park',
        },
      });

    expect(response.status).toBe(201);
    const listing = partnerListingDetailResponseSchema.parse(response.body).data;
    expect(listing.details).toMatchObject({
      category: 'Food',
      durationMins: 180,
      meetingPoint: 'Marina Car Park',
      minAge: null,
    });
  });

  it('rejects a state/city pair that is not in the maintained list', async () => {
    const { actor } = await partnerStaff();

    const response = await request(ctx.app)
      .post('/v1/partner/listings')
      .set(actor.header)
      .send(stayBody('Atlantis', 'Lost City'));

    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { reason: 'unknown_location' },
    });
  });

  it('rejects a single coordinate and unknown fields', async () => {
    const { actor } = await partnerStaff();
    const place = await location();

    const oneCoordinate = await request(ctx.app)
      .post('/v1/partner/listings')
      .set(actor.header)
      .send(stayBody(place.state, place.city, { latitude: 6.5 }));

    expect(oneCoordinate.status).toBe(400);
    expect(oneCoordinate.body.error.code).toBe('VALIDATION_ERROR');

    const unknownField = await request(ctx.app)
      .post('/v1/partner/listings')
      .set(actor.header)
      .send(stayBody(place.state, place.city, { priceKobo: 1000 }));

    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('GET /v1/partner/listings', () => {
  it('lists only the caller business, with status and vertical filters', async () => {
    const { partner, actor } = await partnerStaff();
    const other = await partnerStaff();
    await stayListing({ partner, name: 'Stay One' });
    await diningListing({ partner, name: 'Dining One', status: 'PENDING_REVIEW' });
    await stayListing({ partner: other.partner, name: 'Other Stay' });

    const all = await request(ctx.app).get('/v1/partner/listings').set(actor.header);
    expect(all.status).toBe(200);
    expect(partnerListingListResponseSchema.parse(all.body).data).toHaveLength(2);

    const filtered = await request(ctx.app)
      .get('/v1/partner/listings?status=PENDING_REVIEW')
      .set(actor.header);
    const filteredBody = partnerListingListResponseSchema.parse(filtered.body);
    expect(filteredBody.data).toHaveLength(1);
    expect(filteredBody.data[0]).toMatchObject({ vertical: 'DINING', status: 'PENDING_REVIEW' });
  });

  it('paginates with an opaque cursor', async () => {
    const { partner, actor } = await partnerStaff();
    await stayListing({ partner, name: 'A Stay' });
    await stayListing({ partner, name: 'B Stay' });
    await stayListing({ partner, name: 'C Stay' });

    const first = await request(ctx.app)
      .get('/v1/partner/listings?limit=2')
      .set(actor.header);
    const firstPage = partnerListingListResponseSchema.parse(first.body);
    expect(firstPage.data).toHaveLength(2);
    expect(firstPage.nextCursor).not.toBeNull();

    const second = await request(ctx.app)
      .get(`/v1/partner/listings?limit=2&cursor=${firstPage.nextCursor ?? ''}`)
      .set(actor.header);
    const secondPage = partnerListingListResponseSchema.parse(second.body);
    expect(secondPage.data).toHaveLength(1);
    expect(secondPage.nextCursor).toBeNull();
  });

  it('rejects front-desk staff with wrong_staff_role', async () => {
    const { partner } = await partnerStaff();
    const frontDesk = await addPartnerStaff(partner, { staffRole: 'FRONT_DESK' });

    const response = await request(ctx.app)
      .get('/v1/partner/listings')
      .set(frontDesk.actor.header);

    expect(response.status).toBe(403);
    expect(response.body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { reason: 'wrong_staff_role' },
    });
  });
});

describe('GET /v1/partner/listings/:id', () => {
  it('returns the full listing to its partner', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({
      partner,
      status: 'APPROVED',
      images: [{ url: 'https://cdn.test/one.jpg', altText: 'Pool' }],
    });

    const response = await request(ctx.app)
      .get(`/v1/partner/listings/${listing.id}`)
      .set(actor.header);

    expect(response.status).toBe(200);
    const body = partnerListingDetailResponseSchema.parse(response.body).data;
    expect(body.id).toBe(listing.id);
    expect(body.coverImageUrl).toBe('https://cdn.test/one.jpg');
    expect(body.images).toHaveLength(1);
  });

  it('hides another partner listing behind 404', async () => {
    const { actor } = await partnerStaff();
    const other = await partnerStaff();
    const listing = await stayListing({ partner: other.partner });

    const response = await request(ctx.app)
      .get(`/v1/partner/listings/${listing.id}`)
      .set(actor.header);

    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({
      code: 'NOT_FOUND',
      details: { reason: 'listing_not_found' },
    });
  });
});

describe('PATCH /v1/partner/listings/:id', () => {
  it('updates fields and vertical details without changing the status', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'APPROVED' });

    const response = await request(ctx.app)
      .patch(`/v1/partner/listings/${listing.id}`)
      .set(actor.header)
      .send({
        amenities: ['WiFi', 'Parking'],
        stayDetails: { checkInTime: '15:00' },
        area: 'Victoria Island',
      });

    expect(response.status).toBe(200);
    const body = partnerListingDetailResponseSchema.parse(response.body).data;
    expect(body.status).toBe('APPROVED');
    expect(body.amenities).toEqual(['WiFi', 'Parking']);
    expect(body.area).toBe('Victoria Island');
    expect(body.details).toMatchObject({ checkInTime: '15:00', checkOutTime: '11:00' });

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'listing.updated', entityId: listing.id },
    });
    expect(audit).not.toBeNull();
  });

  it('rejects details that belong to a different vertical', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner });

    const response = await request(ctx.app)
      .patch(`/v1/partner/listings/${listing.id}`)
      .set(actor.header)
      .send({ diningDetails: { maxPartySize: 4 } });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { reason: 'vertical_details_mismatch' },
    });
  });

  it('blocks writes to a suspended listing', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'SUSPENDED' });

    const response = await request(ctx.app)
      .patch(`/v1/partner/listings/${listing.id}`)
      .set(actor.header)
      .send({ area: 'Ikoyi' });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'listing_suspended' },
    });
  });
});

describe('translations', () => {
  it('stores a partner-written Pidgin translation as human text', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'DRAFT' });

    const response = await request(ctx.app)
      .put(`/v1/partner/listings/${listing.id}/translations/pcm`)
      .set(actor.header)
      .send({ name: 'Beta Stay', description: 'Na beta place for rest.' });

    expect(response.status).toBe(200);
    expect(listingTranslationResponseSchema.parse(response.body).data).toMatchObject({
      name: 'Beta Stay',
      isMachineTranslated: false,
      reviewedAt: null,
    });
    expect(ctx.jobs.jobs).toHaveLength(0);
  });

  it('resubmits an approved listing when the English text changes', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'APPROVED' });

    const response = await request(ctx.app)
      .put(`/v1/partner/listings/${listing.id}/translations/en`)
      .set(actor.header)
      .send({
        name: 'Renamed Suite',
        description: 'A renamed suite with a longer, updated description.',
      });

    expect(response.status).toBe(200);
    const row = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
    expect(row.status).toBe('PENDING_REVIEW');
    expect(row.reviewedAt).toBeNull();
    expect(ctx.jobs.jobs).toHaveLength(1);
    expect(ctx.jobs.jobs[0]?.name).toBe('translate-listing');
  });

  it('keeps an approved listing live when only the Pidgin text changes', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'APPROVED' });

    const response = await request(ctx.app)
      .put(`/v1/partner/listings/${listing.id}/translations/pcm`)
      .set(actor.header)
      .send({ name: 'Live Stay', description: 'Dis place still dey live for guests.' });

    expect(response.status).toBe(200);
    const row = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
    expect(row.status).toBe('APPROVED');
    expect(ctx.jobs.jobs).toHaveLength(0);
  });
});

describe('POST /v1/partner/listings/:id/submit', () => {
  it('moves a draft to PENDING_REVIEW and enqueues the Pidgin draft', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'DRAFT' });

    const response = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/submit`)
      .set(actor.header);

    expect(response.status).toBe(200);
    expect(partnerListingDetailResponseSchema.parse(response.body).data.status).toBe(
      'PENDING_REVIEW',
    );
    expect(ctx.jobs.jobs).toHaveLength(1);
    expect(ctx.jobs.jobs[0]?.data).toEqual({ listingId: listing.id });

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'listing.submitted', entityId: listing.id },
    });
    expect(audit).not.toBeNull();
  });

  it('is idempotent while the listing is already pending', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'PENDING_REVIEW' });

    const response = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/submit`)
      .set(actor.header);

    expect(response.status).toBe(200);
    expect(ctx.jobs.jobs).toHaveLength(1);
  });

  it('refuses to submit without English text', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, translations: [] });

    const response = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/submit`)
      .set(actor.header);

    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'english_required' },
    });
  });

  it('refuses to submit an already approved listing', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'APPROVED' });

    const response = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/submit`)
      .set(actor.header);

    expect(response.status).toBe(409);
    expect(response.body.error.details.reason).toBe('invalid_status');
  });
});

describe('PATCH /v1/partner/listings/:id/points-settings', () => {
  it('uses the default cap when points are first enabled', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, acceptsPoints: false, maxPointsPercent: 20 });

    const response = await request(ctx.app)
      .patch(`/v1/partner/listings/${listing.id}/points-settings`)
      .set(actor.header)
      .send({ acceptsPoints: true });

    expect(response.status).toBe(200);
    expect(listingPointsSettingsResponseSchema.parse(response.body).data).toEqual({
      acceptsPoints: true,
      maxPointsPercent: 20,
    });
  });

  it('accepts an explicit cap and resets it to zero when points are disabled', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, acceptsPoints: true, maxPointsPercent: 35 });

    const enabled = await request(ctx.app)
      .patch(`/v1/partner/listings/${listing.id}/points-settings`)
      .set(actor.header)
      .send({ acceptsPoints: true, maxPointsPercent: 40 });
    expect(listingPointsSettingsResponseSchema.parse(enabled.body).data.maxPointsPercent).toBe(40);

    const disabled = await request(ctx.app)
      .patch(`/v1/partner/listings/${listing.id}/points-settings`)
      .set(actor.header)
      .send({ acceptsPoints: false });
    expect(listingPointsSettingsResponseSchema.parse(disabled.body).data).toEqual({
      acceptsPoints: false,
      maxPointsPercent: 0,
    });
  });
});

describe('DELETE /v1/partner/listings/:id', () => {
  it('soft deletes a draft and removes it from the partner list', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'DRAFT' });

    const response = await request(ctx.app)
      .delete(`/v1/partner/listings/${listing.id}`)
      .set(actor.header);
    expect(response.status).toBe(204);

    const row = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
    expect(row.deletedAt).not.toBeNull();
    const list = await request(ctx.app).get('/v1/partner/listings').set(actor.header);
    expect(partnerListingListResponseSchema.parse(list.body).data).toHaveLength(0);
  });

  it('archives an approved listing without soft deleting it', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'APPROVED' });

    const response = await request(ctx.app)
      .delete(`/v1/partner/listings/${listing.id}`)
      .set(actor.header);
    expect(response.status).toBe(204);

    const row = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
    expect(row.status).toBe('ARCHIVED');
    expect(row.deletedAt).toBeNull();
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'listing.archived', entityId: listing.id },
    });
    expect(audit).not.toBeNull();
  });

  it('refuses to delete a listing under review', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'PENDING_REVIEW' });

    const response = await request(ctx.app)
      .delete(`/v1/partner/listings/${listing.id}`)
      .set(actor.header);

    expect(response.status).toBe(409);
    expect(response.body.error.details.reason).toBe('invalid_status');
  });
});

describe('managed listing verticals', () => {
  it('rejects a stay body with dining details', async () => {
    const { actor } = await partnerStaff();
    const place = await location();

    const response = await request(ctx.app)
      .post('/v1/partner/listings')
      .set(actor.header)
      .send({
        ...stayBody(place.state, place.city),
        diningDetails: { cuisine: ['Nigerian'] },
      });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates an experience listing that can be read back', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await experienceListing({ partner, name: 'Sunset Cruise' });

    const response = await request(ctx.app)
      .get(`/v1/partner/listings/${listing.id}`)
      .set(actor.header);

    expect(response.status).toBe(200);
    expect(partnerListingDetailResponseSchema.parse(response.body).data.details).toMatchObject({
      category: 'Culture',
      durationMins: 120,
    });
  });
});
