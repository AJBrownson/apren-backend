import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  diningListing,
  partner,
  stayListing,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import { publicListingResponseSchema } from '../listings.schemas.js';

const ctx = createTestContext();

const english = {
  locale: 'en' as const,
  name: 'Ada Garden Suites',
  description: 'A quiet garden stay a short drive from the airport.',
};

const pidgin = {
  locale: 'pcm' as const,
  name: 'Ada Garden Suites',
  description: 'Na quiet garden place wey dey near airport.',
};

describe('GET /v1/listings/:slug', () => {
  it('returns an approved listing in English by default', async () => {
    const listing = await stayListing({
      status: 'APPROVED',
      translations: [english, pidgin],
      images: [
        { url: 'https://cdn.test/cover.jpg', altText: 'Garden', sortOrder: 0 },
        { url: 'https://cdn.test/pool.jpg', altText: 'Pool', sortOrder: 1 },
      ],
      amenities: ['WiFi', 'Pool'],
    });

    const response = await request(ctx.app).get(`/v1/listings/${listing.slug}`);

    expect(response.status).toBe(200);
    const body = publicListingResponseSchema.parse(response.body).data;
    expect(body).toMatchObject({
      id: listing.id,
      slug: listing.slug,
      vertical: 'STAY',
      coverImageUrl: 'https://cdn.test/cover.jpg',
      translation: {
        locale: 'en',
        name: english.name,
        description: english.description,
        isFallback: false,
      },
      partner: { businessName: 'Test Partner' },
    });
    expect(body.images).toHaveLength(2);
    expect(body.details).toMatchObject({ propertyType: 'Hotel' });
    expect(response.body.data).not.toHaveProperty('status');
    expect(response.body.data).not.toHaveProperty('rejectionReason');
  });

  it('serves the Pidgin translation when asked for it', async () => {
    const listing = await stayListing({
      status: 'APPROVED',
      translations: [english, pidgin],
    });

    const response = await request(ctx.app).get(`/v1/listings/${listing.slug}?lang=pcm`);

    expect(response.status).toBe(200);
    const body = publicListingResponseSchema.parse(response.body).data;
    expect(body.translation).toMatchObject({
      locale: 'pcm',
      description: pidgin.description,
      isFallback: false,
    });
  });

  it('falls back to English when Pidgin is missing', async () => {
    const listing = await stayListing({ status: 'APPROVED', translations: [english] });

    const response = await request(ctx.app).get(`/v1/listings/${listing.slug}?lang=pcm`);

    expect(response.status).toBe(200);
    const body = publicListingResponseSchema.parse(response.body).data;
    expect(body.translation).toMatchObject({
      locale: 'en',
      description: english.description,
      isFallback: true,
    });
  });

  it('reads Accept-Language when ?lang= is absent', async () => {
    const listing = await stayListing({
      status: 'APPROVED',
      translations: [english, pidgin],
    });

    const response = await request(ctx.app)
      .get(`/v1/listings/${listing.slug}`)
      .set('accept-language', 'ig-NG, pcm;q=0.9, en;q=0.8');

    expect(response.status).toBe(200);
    expect(publicListingResponseSchema.parse(response.body).data.translation.locale).toBe('pcm');
  });

  it('hides every status that is not approved', async () => {
    const cases = await Promise.all([
      stayListing({ status: 'DRAFT' }),
      stayListing({ status: 'PENDING_REVIEW' }),
      stayListing({ status: 'REJECTED' }),
      stayListing({ status: 'SUSPENDED' }),
      stayListing({ status: 'ARCHIVED' }),
      stayListing({ status: 'APPROVED', deletedAt: new Date() }),
    ]);

    for (const listing of cases) {
      const response = await request(ctx.app).get(`/v1/listings/${listing.slug}`);
      expect(response.status, `${listing.status} ${listing.slug}`).toBe(404);
      expect(response.body.error).toMatchObject({
        code: 'NOT_FOUND',
        details: { reason: 'listing_not_found' },
      });
    }
  });

  it('hides an approved listing whose partner is not verified', async () => {
    const business = await partner({ status: 'PENDING_REVIEW' });
    const listing = await stayListing({ partner: business, status: 'APPROVED' });

    const response = await request(ctx.app).get(`/v1/listings/${listing.slug}`);

    expect(response.status).toBe(404);
  });

  it('hides an approved listing from a suspended partner', async () => {
    const business = await partner({ status: 'SUSPENDED' });
    const listing = await stayListing({ partner: business, status: 'APPROVED' });

    const response = await request(ctx.app).get(`/v1/listings/${listing.slug}`);

    expect(response.status).toBe(404);
  });

  it('returns 404 for an unknown slug', async () => {
    const response = await request(ctx.app).get('/v1/listings/not-a-real-slug');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('serves dining listings with their own detail shape', async () => {
    const listing = await diningListing({
      status: 'APPROVED',
      name: 'Mama Nkechi Kitchen',
      cuisine: ['Nigerian', 'West African'],
      maxPartySize: 12,
    });

    const response = await request(ctx.app).get(`/v1/listings/${listing.slug}`);

    expect(response.status).toBe(200);
    expect(publicListingResponseSchema.parse(response.body).data.details).toMatchObject({
      cuisine: ['Nigerian', 'West African'],
      maxPartySize: 12,
    });
  });
});
