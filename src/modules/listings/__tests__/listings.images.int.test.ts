import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { partnerStaff, stayListing } from '../../../../test/factories/index.js';
import { createTestContext } from '../../../../test/helpers/app.js';
import {
  imageUploadUrlResponseSchema,
  listingImageResponseSchema,
  partnerListingDetailResponseSchema,
} from '../listings.schemas.js';

const ctx = createTestContext();

beforeEach(() => {
  ctx.jobs.clear();
});

async function uploadUrl(
  actorHeader: { readonly authorization: string },
  listingId: string,
  contentType = 'image/jpeg',
): Promise<{ path: string; publicUrl: string }> {
  const response = await request(ctx.app)
    .post(`/v1/partner/listings/${listingId}/images/upload-url`)
    .set(actorHeader)
    .send({ fileName: 'photo.jpg', contentType });
  expect(response.status).toBe(200);
  return imageUploadUrlResponseSchema.parse(response.body).data;
}

describe('listing images', () => {
  it('issues a signed upload URL under the listing prefix', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner });

    const response = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/images/upload-url`)
      .set(actor.header)
      .send({ fileName: 'pool.jpg', contentType: 'image/jpeg' });

    expect(response.status).toBe(200);
    const upload = imageUploadUrlResponseSchema.parse(response.body).data;
    expect(upload.path).toMatch(
      new RegExp(`^listings/${listing.id}/[0-9a-f-]{36}\\.jpg$`, 'i'),
    );
    expect(upload.signedUrl).toContain('/storage/v1/object/upload/sign/listing-images/');
    expect(upload.publicUrl).toBe(
      `https://supabase.test/storage/v1/object/public/listing-images/${upload.path}`,
    );
    expect(upload.token).toContain(upload.path);
  });

  it('rejects an unsupported content type', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner });

    const response = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/images/upload-url`)
      .set(actor.header)
      .send({ fileName: 'anim.gif', contentType: 'image/gif' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('adds an uploaded image and makes the first image the cover', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner });
    const upload = await uploadUrl(actor.header, listing.id);

    const response = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/images`)
      .set(actor.header)
      .send({ path: upload.path, altText: 'Pool at dusk' });

    expect(response.status).toBe(201);
    const image = listingImageResponseSchema.parse(response.body).data;
    expect(image.url).toBe(upload.publicUrl);
    expect(image.altText).toBe('Pool at dusk');
    expect(image.sortOrder).toBe(0);

    const row = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
    expect(row.coverImageUrl).toBe(upload.publicUrl);
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: 'listing.image_added', entityId: image.id },
    });
    expect(audit).not.toBeNull();
  });

  it('reorders images and recomputes the cover after update and delete', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner });
    const firstUpload = await uploadUrl(actor.header, listing.id, 'image/jpeg');
    const secondUpload = await uploadUrl(actor.header, listing.id, 'image/png');

    const first = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/images`)
      .set(actor.header)
      .send({ path: firstUpload.path, altText: 'First' });
    const second = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/images`)
      .set(actor.header)
      .send({ path: secondUpload.path, altText: 'Second' });
    const firstImage = listingImageResponseSchema.parse(first.body).data;
    const secondImage = listingImageResponseSchema.parse(second.body).data;

    const moved = await request(ctx.app)
      .patch(`/v1/partner/listings/${listing.id}/images/${firstImage.id}`)
      .set(actor.header)
      .send({ sortOrder: 2 });
    expect(moved.status).toBe(200);
    expect(listingImageResponseSchema.parse(moved.body).data.sortOrder).toBe(2);

    const promoted = await request(ctx.app)
      .patch(`/v1/partner/listings/${listing.id}/images/${secondImage.id}`)
      .set(actor.header)
      .send({ sortOrder: 0 });
    expect(promoted.status).toBe(200);
    expect(listingImageResponseSchema.parse(promoted.body).data.sortOrder).toBe(0);

    const afterMove = await request(ctx.app)
      .get(`/v1/partner/listings/${listing.id}`)
      .set(actor.header);
    expect(partnerListingDetailResponseSchema.parse(afterMove.body).data.coverImageUrl).toBe(
      secondImage.url,
    );

    const removed = await request(ctx.app)
      .delete(`/v1/partner/listings/${listing.id}/images/${secondImage.id}`)
      .set(actor.header);
    expect(removed.status).toBe(204);

    const afterDelete = await request(ctx.app)
      .get(`/v1/partner/listings/${listing.id}`)
      .set(actor.header);
    const detail = partnerListingDetailResponseSchema.parse(afterDelete.body).data;
    expect(detail.coverImageUrl).toBe(firstImage.url);
    expect(detail.images).toHaveLength(1);
  });

  it('refuses a path that belongs to another listing', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner });
    const other = await stayListing({ partner });

    const response = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/images`)
      .set(actor.header)
      .send({ path: `listings/${other.id}/${randomUUID()}.jpg` });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { reason: 'image_path_invalid' },
    });
  });

  it('returns 404 for an image that does not belong to the listing', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner });

    const response = await request(ctx.app)
      .patch(`/v1/partner/listings/${listing.id}/images/${randomUUID()}`)
      .set(actor.header)
      .send({ altText: 'Missing' });

    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({
      code: 'NOT_FOUND',
      details: { reason: 'image_not_found' },
    });
  });

  it('blocks image changes on a suspended listing', async () => {
    const { partner, actor } = await partnerStaff();
    const listing = await stayListing({ partner, status: 'SUSPENDED' });

    const upload = await request(ctx.app)
      .post(`/v1/partner/listings/${listing.id}/images/upload-url`)
      .set(actor.header)
      .send({ fileName: 'x.jpg', contentType: 'image/jpeg' });

    expect(upload.status).toBe(409);
    expect(upload.body.error.details.reason).toBe('listing_suspended');
  });
});
