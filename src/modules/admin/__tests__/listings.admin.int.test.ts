import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  admin,
  diningListing,
  partner,
  stayListing,
} from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import {
  adminListingDetailResponseSchema,
  adminListingListResponseSchema,
  listingTranslationResponseSchema,
} from '../../listings/listings.schemas.js';

const ctx = createTestContext();

const english = {
  locale: 'en' as const,
  name: 'Ada Garden Suites',
  description: 'A quiet garden stay a short drive from the airport.',
};

describe('GET /v1/admin/listings', () => {
  it('lists the review queue with partner and subaccount context', async () => {
    const business = await partner({ paystackSubaccountCode: 'ACCT_test_queue' });
    const stay = await stayListing({
      partner: business,
      status: 'PENDING_REVIEW',
      name: 'Pending Stay',
    });
    await diningListing({ status: 'APPROVED', name: 'Live Dining' });

    const response = await request(ctx.app)
      .get('/v1/admin/listings?status=PENDING_REVIEW&vertical=STAY')
      .set((await admin()).actor.header);

    expect(response.status).toBe(200);
    const page = adminListingListResponseSchema.parse(response.body);
    expect(page.data).toHaveLength(1);
    expect(page.data[0]).toMatchObject({
      id: stay.id,
      status: 'PENDING_REVIEW',
      name: 'Pending Stay',
      partner: {
        id: business.id,
        status: 'VERIFIED',
        hasSubaccount: true,
      },
    });
  });

  it('filters by partner and excludes soft-deleted listings', async () => {
    const first = await partner();
    const second = await partner();
    await stayListing({ partner: first, status: 'PENDING_REVIEW' });
    await stayListing({ partner: second, status: 'PENDING_REVIEW' });
    await stayListing({ partner: first, status: 'DRAFT', deletedAt: new Date() });

    const response = await request(ctx.app)
      .get(`/v1/admin/listings?partnerId=${first.id}`)
      .set((await admin()).actor.header);

    expect(response.status).toBe(200);
    const page = adminListingListResponseSchema.parse(response.body);
    expect(page.data).toHaveLength(1);
    expect(page.data[0]?.partner.id).toBe(first.id);
  });
});

describe('GET /v1/admin/listings/:id', () => {
  it('returns both languages, images, details and partner contact fields', async () => {
    const listing = await stayListing({
      status: 'PENDING_REVIEW',
      translations: [
        english,
        {
          locale: 'pcm',
          name: 'Ada Garden Suites',
          description: 'Na quiet garden place wey dey near airport.',
          isMachineTranslated: true,
        },
      ],
      images: [{ url: 'https://cdn.test/cover.jpg' }],
    });

    const response = await request(ctx.app)
      .get(`/v1/admin/listings/${listing.id}`)
      .set((await admin()).actor.header);

    expect(response.status).toBe(200);
    const body = adminListingDetailResponseSchema.parse(response.body).data;
    expect(body.translations.en?.name).toBe(english.name);
    expect(body.translations.pcm?.isMachineTranslated).toBe(true);
    expect(body.images).toHaveLength(1);
    expect(body.partner.contactEmail).toContain('@example.test');
    expect(body.details).toMatchObject({ propertyType: 'Hotel' });
  });
});

describe('PUT /v1/admin/listings/:id/translations/:locale', () => {
  it('marks an edited machine draft as human text and stamps the review time', async () => {
    const listing = await stayListing({
      status: 'PENDING_REVIEW',
      translations: [
        english,
        {
          locale: 'pcm',
          name: 'Machine name',
          description: 'Machine draft description that is long enough.',
          isMachineTranslated: true,
        },
      ],
    });

    const response = await request(ctx.app)
      .put(`/v1/admin/listings/${listing.id}/translations/pcm`)
      .set((await admin()).actor.header)
      .send({
        name: 'Human name',
        description: 'Human written Pidgin description for the listing.',
      });

    expect(response.status).toBe(200);
    const body = listingTranslationResponseSchema.parse(response.body).data;
    expect(body).toMatchObject({ name: 'Human name', isMachineTranslated: false });
    expect(body.reviewedAt).not.toBeNull();

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'listing.translation_updated', entityId: listing.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).not.toBeNull();
  });

  it('keeps the machine flag when the admin accepts the draft unchanged', async () => {
    const listing = await stayListing({
      status: 'PENDING_REVIEW',
      translations: [
        english,
        {
          locale: 'pcm',
          name: 'Machine name',
          description: 'Machine draft description that is long enough.',
          isMachineTranslated: true,
        },
      ],
    });

    const response = await request(ctx.app)
      .put(`/v1/admin/listings/${listing.id}/translations/pcm`)
      .set((await admin()).actor.header)
      .send({
        name: 'Machine name',
        description: 'Machine draft description that is long enough.',
      });

    expect(response.status).toBe(200);
    const body = listingTranslationResponseSchema.parse(response.body).data;
    expect(body.isMachineTranslated).toBe(true);
    expect(body.reviewedAt).not.toBeNull();
  });
});

describe('POST /v1/admin/listings/:id/approve', () => {
  it('approves a dining listing without a Paystack subaccount', async () => {
    const listing = await diningListing({ status: 'PENDING_REVIEW' });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/approve`)
      .set((await admin()).actor.header);

    expect(response.status).toBe(200);
    const body = adminListingDetailResponseSchema.parse(response.body).data;
    expect(body.status).toBe('APPROVED');
    expect(body.reviewedAt).not.toBeNull();
    expect(body.translations.en?.reviewedAt).not.toBeNull();

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'listing.approved', entityId: listing.id },
    });
    expect(audit).not.toBeNull();

    const publicResponse = await request(ctx.app).get(`/v1/listings/${listing.slug}`);
    expect(publicResponse.status).toBe(200);
  });

  it('refuses to approve a stay without a Paystack subaccount', async () => {
    const listing = await stayListing({ status: 'PENDING_REVIEW' });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/approve`)
      .set((await admin()).actor.header);

    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({ code: 'SUBACCOUNT_MISSING' });
  });

  it('approves a stay once the partner has a Paystack subaccount', async () => {
    const business = await partner({ paystackSubaccountCode: 'ACCT_test_approve' });
    const listing = await stayListing({ partner: business, status: 'PENDING_REVIEW' });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/approve`)
      .set((await admin()).actor.header);

    expect(response.status).toBe(200);
    expect(adminListingDetailResponseSchema.parse(response.body).data.status).toBe('APPROVED');
  });

  it('refuses to approve when the partner is not verified', async () => {
    const business = await partner({ status: 'PENDING_REVIEW' });
    const listing = await diningListing({ partner: business, status: 'PENDING_REVIEW' });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/approve`)
      .set((await admin()).actor.header);

    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({ code: 'PARTNER_NOT_VERIFIED' });
  });

  it('refuses to approve without English text', async () => {
    const listing = await diningListing({ status: 'PENDING_REVIEW', translations: [] });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/approve`)
      .set((await admin()).actor.header);

    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'english_required' },
    });
  });

  it('reinstates a suspended listing', async () => {
    const listing = await diningListing({ status: 'SUSPENDED' });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/approve`)
      .set((await admin()).actor.header);

    expect(response.status).toBe(200);
    const body = adminListingDetailResponseSchema.parse(response.body).data;
    expect(body.status).toBe('APPROVED');
    expect(body.rejectionReason).toBeNull();
  });

  it('refuses to approve a draft', async () => {
    const listing = await diningListing({ status: 'DRAFT' });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/approve`)
      .set((await admin()).actor.header);

    expect(response.status).toBe(409);
    expect(response.body.error.details.reason).toBe('invalid_status');
  });

  it('lets a REVIEWER approve but keeps SUPPORT read-only', async () => {
    const reviewerListing = await diningListing({ status: 'PENDING_REVIEW' });
    const reviewer = await admin({ role: 'REVIEWER' });

    const allowed = await request(ctx.app)
      .post(`/v1/admin/listings/${reviewerListing.id}/approve`)
      .set(reviewer.actor.header);
    expect(allowed.status).toBe(200);

    const supportListing = await diningListing({ status: 'PENDING_REVIEW' });
    const support = await admin({ role: 'SUPPORT' });
    const denied = await request(ctx.app)
      .post(`/v1/admin/listings/${supportListing.id}/approve`)
      .set(support.actor.header);
    expect(denied.status).toBe(403);
    expect(denied.body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { reason: 'wrong_admin_role' },
    });
  });
});

describe('POST /v1/admin/listings/:id/reject', () => {
  it('rejects a pending listing with a reason', async () => {
    const listing = await diningListing({ status: 'PENDING_REVIEW' });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/reject`)
      .set((await admin()).actor.header)
      .send({ reason: 'Photos do not match the address.' });

    expect(response.status).toBe(200);
    const body = adminListingDetailResponseSchema.parse(response.body).data;
    expect(body.status).toBe('REJECTED');
    expect(body.rejectionReason).toBe('Photos do not match the address.');
  });

  it('refuses to reject a draft', async () => {
    const listing = await diningListing({ status: 'DRAFT' });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/reject`)
      .set((await admin()).actor.header)
      .send({ reason: 'Not ready.' });

    expect(response.status).toBe(409);
  });
});

describe('POST /v1/admin/listings/:id/suspend', () => {
  it('suspends an approved listing and removes it from public view', async () => {
    const listing = await diningListing({ status: 'APPROVED' });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/suspend`)
      .set((await admin()).actor.header)
      .send({ reason: 'Guest safety complaint.' });

    expect(response.status).toBe(200);
    const body = adminListingDetailResponseSchema.parse(response.body).data;
    expect(body.status).toBe('SUSPENDED');
    expect(body.rejectionReason).toBe('Guest safety complaint.');

    const publicResponse = await request(ctx.app).get(`/v1/listings/${listing.slug}`);
    expect(publicResponse.status).toBe(404);
  });

  it('refuses to suspend a listing that is not approved', async () => {
    const listing = await diningListing({ status: 'PENDING_REVIEW' });

    const response = await request(ctx.app)
      .post(`/v1/admin/listings/${listing.id}/suspend`)
      .set((await admin()).actor.header)
      .send({ reason: 'Not live.' });

    expect(response.status).toBe(409);
  });
});
